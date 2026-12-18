import { Buffer } from "node:buffer";
import { desc, eq, sql } from "drizzle-orm";
import type { openDatabase } from "./db";
import type { AgentRunEvent, AgentRunHistory, AnalysisResponse, DetectedItem, HistoryPage, Stats } from "../src/types";
import { HISTORY_PAGE_SIZE, HistoryQueryError, historyQuery } from "./history";
import { AGENT_INSTRUCTIONS, analyzeFrame, AnalysisError } from "./agent";
import { appStats, frames, frameRuns, items, scanSessions } from "./db/schema";
import { fingerprintSimilarity, normalizeFingerprint } from "./normalize";

const MAX_FRAME_BYTES = 2_500_000;

export type Env = {
  db: ReturnType<typeof openDatabase>;
  apiKey: string;
  model: string;
  analyze?: typeof analyzeFrame;
};

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    try {
      if (request.method === "GET" && url.pathname === "/api/health") {
        return Response.json({ ok: true, model: env.model, configured: Boolean(env.apiKey) });
      }

      if (request.method === "GET" && url.pathname === "/api/stats") {
        return Response.json(getStats(env));
      }

      if (request.method === "GET" && url.pathname === "/api/items") {
        return Response.json(await getItems(env, url.searchParams));
      }

      if (request.method === "DELETE" && url.pathname === "/api/items") {
        return Response.json(await deleteAllItems(env));
      }

      if (request.method === "DELETE" && url.pathname.startsWith("/api/items/")) {
        const itemId = decodeURIComponent(url.pathname.slice("/api/items/".length));
        if (!itemId || itemId.includes("/")) throw new HttpError(400, "Invalid item id.");
        return Response.json(await deleteItem(env, itemId));
      }

      if (request.method === "GET" && url.pathname.startsWith("/api/agent-runs/by-item/")) {
        const itemId = decodeURIComponent(url.pathname.slice("/api/agent-runs/by-item/".length));
        if (!itemId || itemId.includes("/")) throw new HttpError(400, "Invalid item id.");
        return Response.json(await getAgentRunForItem(env, itemId));
      }

      if (request.method === "GET" && url.pathname.startsWith("/api/items/")) {
        const itemId = decodeURIComponent(url.pathname.slice("/api/items/".length));
        if (!itemId || itemId.includes("/")) throw new HttpError(400, "Invalid item id.");
        return Response.json(await getFrameItems(env, itemId));
      }

      if (request.method === "POST" && url.pathname === "/api/sessions") {
        return await createSession(request, env);
      }

      if (request.method === "POST" && url.pathname === "/api/analyze") {
        return await analyzeRequest(request, env);
      }

      if (request.method === "GET" && url.pathname.startsWith("/api/thumbnails/")) {
        return serveThumbnail(url, env);
      }

      return Response.json({ error: "Not found" }, { status: 404 });
    } catch (error) {
      const status = error instanceof HttpError ? error.status : error instanceof HistoryQueryError || error instanceof URIError ? 400 : error instanceof AnalysisError ? 502 : 500;
      const message = status === 500 ? "Internal server error" : error instanceof Error ? error.message : "Request failed";
      console.error("Request failed", request.method, status, message);
      return Response.json({ error: message }, { status });
    }
  },
};

async function createSession(request: Request, env: Env): Promise<Response> {
  const body = await request.json().catch(() => null);
  if (!isRecord(body) || typeof body.id !== "string" || !body.id || body.id.length > 128) {
    throw new HttpError(400, "A session id is required.");
  }

  const sourceType = body.sourceType === "video" || body.sourceType === "image" ? body.sourceType : "camera";
  const sourceName = typeof body.sourceName === "string" ? body.sourceName.slice(0, 240) : null;
  const startedAt = new Date().toISOString();
  const { db } = env;

  await db
    .insert(scanSessions)
    .values({ id: body.id, sourceType, sourceName, startedAt })
    .onConflictDoNothing();

  return Response.json({ id: body.id, sourceType, sourceName, startedAt }, { status: 201 });
}

async function analyzeRequest(request: Request, env: Env): Promise<Response> {
  if (!env.apiKey) throw new HttpError(503, "Set the OpenRouter key on the server to enable scanning.");

  const started = Date.now();
  const form = await request.formData().catch(() => { throw new HttpError(400, "Invalid form data."); });
  const image = form.get("image");
  const sessionId = form.get("sessionId");
  const capturedAtValue = form.get("capturedAt");
  const findCriteriaValue = form.get("findCriteria");

  if (!(image instanceof File) || !["image/jpeg", "image/webp"].includes(image.type) || !image.size) {
    throw new HttpError(400, "A JPEG or WebP frame is required.");
  }
  if (image.size > MAX_FRAME_BYTES) {
    throw new HttpError(413, "Frame exceeds the 2.5 MB limit.");
  }
  if (typeof sessionId !== "string" || !sessionId || sessionId.length > 128) {
    throw new HttpError(400, "A session id is required.");
  }
  if (findCriteriaValue !== null && typeof findCriteriaValue !== "string") {
    throw new HttpError(400, "Find criteria must be text.");
  }
  const findCriteria = (findCriteriaValue ?? "").slice(0, 1000);

  const capturedAt =
    typeof capturedAtValue === "string" && !Number.isNaN(Date.parse(capturedAtValue))
      ? new Date(capturedAtValue).toISOString()
      : new Date().toISOString();
  const frameId = crypto.randomUUID();
  const extension = image.type === "image/webp" ? "webp" : "jpg";
  const thumbnailKey = `frames/${frameId}.${extension}`;
  const bytes = await image.arrayBuffer();
  const imageDataUrl = `data:${image.type};base64,${Buffer.from(bytes).toString("base64")}`;
  const { db } = env;

  await db
    .insert(scanSessions)
    .values({ id: sessionId, sourceType: "camera", sourceName: null, startedAt: capturedAt })
    .onConflictDoNothing();
  const result = await (env.analyze ?? analyzeFrame)({
    apiKey: env.apiKey, model: env.model, imageDataUrl, findCriteria,
  });
  return db.transaction((tx) => {
    const detectedItems: DetectedItem[] = [];
    const knownFingerprints = tx
      .select({ id: items.id, fingerprint: items.fingerprint })
      .from(items)
      .orderBy(desc(items.lastSeenAt))
      .limit(250).all();

    for (const candidate of result.analysis.items) {
      const proposedFingerprint = normalizeFingerprint(candidate.fingerprint || candidate.name);
      if (!proposedFingerprint) continue;
      const fingerprintFallback = knownFingerprints
        .map((known) => ({ ...known, score: fingerprintSimilarity(proposedFingerprint, known.fingerprint) }))
        .filter((known) => known.score >= 0.72)
        .sort((left, right) => right.score - left.score)[0];
      const fingerprint = fingerprintFallback?.fingerprint ?? proposedFingerprint;
      const id = crypto.randomUUID();
      const { boundingBox, ...details } = candidate;
      const values = {
        ...details, fingerprint, scanSessionId: sessionId, currency: "AUD",
        thumbnailKey, lastSeenAt: capturedAt, rawJson: JSON.stringify(candidate),
        boxXMin: boundingBox.xMin, boxYMin: boundingBox.yMin, boxXMax: boundingBox.xMax, boxYMax: boundingBox.yMax,
      };
      const saved = tx.insert(items)
        .values({ ...values, id, firstSeenAt: capturedAt, seenCount: 1 })
        .onConflictDoUpdate({
          target: items.fingerprint,
          set: { ...values, seenCount: sql`${items.seenCount} + 1` },
        }).returning().get();
      if (saved.id === id) knownFingerprints.push({ id, fingerprint });
      detectedItems.push(toItem(saved));
    }

    if (detectedItems.length) {
      tx.insert(frames).values({ key: thumbnailKey, bytes: Buffer.from(bytes), mime: image.type }).run();
    }
    const latencyMs = Date.now() - started;
    const completedAt = new Date().toISOString();
    tx.insert(frameRuns).values({
      id: frameId, scanSessionId: sessionId, thumbnailKey, capturedAt, completedAt, latencyMs,
      itemCount: detectedItems.length, modelCalls: 1, searchesPerformed: 0, model: env.model,
      instructions: AGENT_INSTRUCTIONS,
      inputJson: JSON.stringify(result.input),
      eventsJson: JSON.stringify([{ sequence: 0, type: "analysis", title: "OpenRouter", data: { provider: result.provider } }]),
      rawResponsesJson: "[]",
      outputJson: JSON.stringify(result.analysis),
      usageJson: JSON.stringify(result.usage ?? null),
      status: "completed",
    }).run();
    tx.insert(appStats).values({
      id: 1, framesProcessed: 1, itemsIdentified: detectedItems.length, modelCalls: 1, lastUpdated: completedAt,
    }).onConflictDoUpdate({
      target: appStats.id,
      set: {
        framesProcessed: sql`${appStats.framesProcessed} + 1`,
        itemsIdentified: sql`${appStats.itemsIdentified} + ${detectedItems.length}`,
        modelCalls: sql`${appStats.modelCalls} + 1`, lastUpdated: completedAt,
      },
    }).run();
    const response: AnalysisResponse = {
      frameId, items: detectedItems, stats: getStats(env),
      run: { latencyMs, modelCalls: 1, searchesPerformed: 0 },
    };
    return Response.json(response);
  });
}

async function getItems(env: Env, params: URLSearchParams): Promise<HistoryPage> {
  const { db } = env;
  const rows = await historyQuery(db, params);
  const page = rows.slice(0, HISTORY_PAGE_SIZE);
  const last = page.at(-1);
  return {
    items: page.map(toItem),
    nextCursor: rows.length > HISTORY_PAGE_SIZE && last
      ? JSON.stringify({ lastSeenAt: last.lastSeenAt, id: last.id })
      : null,
  };
}

async function deleteItem(env: Env, itemId: string): Promise<{ deletedId: string }> {
  const { db } = env;
  const deleted = db.delete(items).where(eq(items.id, itemId)).returning({ id: items.id }).get();
  if (!deleted) throw new HttpError(404, "Find not found.");
  return { deletedId: itemId };
}

async function deleteAllItems(env: Env): Promise<{ deleted: number }> {
  return env.db.transaction((tx) => {
    const deleted = tx.delete(items).returning({ id: items.id }).all().length;
    tx.delete(frameRuns).run();
    return { deleted };
  });
}

async function getFrameItems(env: Env, itemId: string): Promise<DetectedItem[]> {
  const { db } = env;
  const selected = await db.select().from(items).where(eq(items.id, itemId)).limit(1).then((rows) => rows[0]);
  if (!selected) throw new HttpError(404, "Find not found.");
  const rows = await db
    .select()
    .from(items)
    .where(eq(items.thumbnailKey, selected.thumbnailKey))
    .orderBy(desc(items.lastSeenAt));
  return rows.map(toItem);
}

async function getAgentRunForItem(env: Env, itemId: string): Promise<AgentRunHistory> {
  const { db } = env;
  const selected = await db
    .select({ thumbnailKey: items.thumbnailKey })
    .from(items)
    .where(eq(items.id, itemId))
    .limit(1)
    .then((rows) => rows[0]);
  if (!selected) throw new HttpError(404, "Find not found.");

  const run = await db
    .select()
    .from(frameRuns)
    .where(eq(frameRuns.thumbnailKey, selected.thumbnailKey))
    .orderBy(desc(frameRuns.capturedAt))
    .limit(1)
    .then((rows) => rows[0]);
  if (!run || !run.instructions) {
    throw new HttpError(404, "Agent activity was not recorded for this older find.");
  }

  return {
    frameId: run.id,
    scanSessionId: run.scanSessionId,
    thumbnailUrl: `/api/thumbnails/${selected.thumbnailKey}`,
    capturedAt: run.capturedAt,
    completedAt: run.completedAt,
    latencyMs: run.latencyMs,
    itemCount: run.itemCount,
    modelCalls: run.modelCalls,
    searchesPerformed: run.searchesPerformed,
    model: run.model ?? "Unknown model",
    status: run.status,
    error: run.error,
    instructions: run.instructions,
    input: parseJson(run.inputJson, null),
    events: parseJson<AgentRunEvent[]>(run.eventsJson, []),
    rawResponses: parseJson<unknown[]>(run.rawResponsesJson, []),
    output: parseJson(run.outputJson, null),
    usage: parseJson(run.usageJson, null),
  };
}

function toItem(row: typeof items.$inferSelect): DetectedItem {
  return {
    id: row.id,
    scanSessionId: row.scanSessionId,
    fingerprint: row.fingerprint,
    name: row.name,
    category: row.category,
    brand: row.brand,
    model: row.model,
    description: row.description,
    condition: row.condition,
    confidence: row.confidence,
    observedPriceCents: row.observedPriceCents,
    currency: row.currency,
    estimatedLowCents: row.estimatedLowCents,
    estimatedHighCents: row.estimatedHighCents,
    retailPriceCents: row.retailPriceCents,
    activePriceCents: row.activePriceCents,
    soldPriceCents: row.soldPriceCents,
    valueSummary: row.valueSummary,
    thumbnailUrl: `/api/thumbnails/${row.thumbnailKey}`,
    boundingBox:
      row.boxXMin === null || row.boxYMin === null || row.boxXMax === null || row.boxYMax === null
        ? null
        : { xMin: row.boxXMin, yMin: row.boxYMin, xMax: row.boxXMax, yMax: row.boxYMax },
    firstSeenAt: row.firstSeenAt,
    lastSeenAt: row.lastSeenAt,
    seenCount: row.seenCount,
    duplicate: row.seenCount > 1,
    comparables: [],
  };
}

function serveThumbnail(url: URL, env: Env): Response {
  const key = decodeURIComponent(url.pathname.slice("/api/thumbnails/".length));
  const frame = env.db.select().from(frames).where(eq(frames.key, key)).get();
  if (!frame) throw new HttpError(404, "Thumbnail not found.");
  return new Response(new Uint8Array(frame.bytes), {
    headers: { "Content-Type": frame.mime, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" },
  });
}

function getStats(env: Env): Stats {
  const row = env.db.select().from(appStats).where(eq(appStats.id, 1)).get();
  return {
    framesProcessed: row?.framesProcessed ?? 0,
    itemsIdentified: row?.itemsIdentified ?? 0,
    searchesPerformed: row?.searchesPerformed ?? 0,
    modelCalls: row?.modelCalls ?? 0,
    lastUpdated: row?.lastUpdated ?? null,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function parseJson<T>(value: string | null, fallback: T): T {
  if (!value) return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}
