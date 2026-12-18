import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDatabase } from "./db";
import api, { type Env } from "./index";
import { analyzeFrame, DEFAULT_MODEL, parseAnalysis } from "./agent";
import type { AnalysisResponse, HistoryPage } from "../src/types";

const item = {
  name: "Desk lamp", fingerprint: "brass desk lamp", category: "Lighting",
  brand: null, model: null, description: "Small lamp", condition: "Used",
  confidence: 0.88, observedPriceCents: 500, estimatedLowCents: 1200,
  estimatedHighCents: 2500, retailPriceCents: null, valueSummary: "Surface wear",
  boundingBox: { xMin: 5, xMax: 500, yMin: 40, yMax: 600 },
};
let directory: string;
let env: Env;
let results: typeof item[];
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "yard-"));
  results = [item];
  env = {
    db: openDatabase(join(directory, "test.sqlite")),
    apiKey: "unit-test-only", model: DEFAULT_MODEL,
    analyze: (options) => analyzeFrame(options, (async (url, init) => {
      expect(url).toBe("https://openrouter.ai/api/v1/chat/completions");
      const request = JSON.parse(String(init?.body));
      expect(request.model).toBe(DEFAULT_MODEL);
      expect(request.messages[1].content[1].image_url.url).toStartWith("data:image/jpeg;base64,");
      expect(request.response_format.json_schema.strict).toBe(true);
      return Response.json({
        choices: [{ message: { content: JSON.stringify({ items: results }), reasoning: "hidden" } }],
        usage: { cost: 0.001 },
      });
    }) as typeof fetch),
  };
});
afterEach(() => {
  env.db.$client.close();
  rmSync(directory, { recursive: true });
});

function call(path: string, init?: RequestInit) {
  return api.fetch(new Request("http://localhost" + path, init), env);
}
function scan() {
  const body = new FormData();
  body.set("sessionId", "example");
  body.set("image", new File(["test frame"], "frame.jpg", { type: "image/jpeg" }));
  return call("/api/analyze", { method: "POST", body });
}

test("SQLite preserves history, counters, activity and shared images across restart", async () => {
  results.push({ ...item, name: "Boots", fingerprint: "black cowboy boots" });
  const response = await scan();
  expect(response.status).toBe(200);
  const { items } = await response.json() as AnalysisResponse;
  expect(items).toHaveLength(2);
  env.db.$client.close();
  env.db = openDatabase(join(directory, "test.sqlite"));
  const history = await (await call("/api/items?q=boots")).json() as HistoryPage;
  expect(history.items[0].currency).toBe("AUD");
  const audit = await (await call("/api/agent-runs/by-item/" + items[0].id)).text();
  expect(audit).toContain("0.001");
  for (const excluded of ["unit-test-only", "hidden", "base64"]) expect(audit).not.toContain(excluded);
  results = [item];
  const repeat = await (await scan()).json() as AnalysisResponse;
  expect(repeat.items[0].seenCount).toBe(2);
  expect(repeat.stats.framesProcessed).toBe(2);
  expect(await (await call(items[0].thumbnailUrl)).text()).toBe("test frame");
  await call("/api/items/" + items[1].id, { method: "DELETE" });
  expect((await call(items[0].thumbnailUrl)).status).toBe(404);
  expect((await call(repeat.items[0].thumbnailUrl)).status).toBe(200);
  await call("/api/items", { method: "DELETE" });
  expect((await call(repeat.items[0].thumbnailUrl)).status).toBe(404);
});

test("bad detections and missing credentials cannot populate history", async () => {
  results = [{ ...item, observedPriceCents: -1 }];
  expect((await scan()).status).toBe(502);
  env.apiKey = "";
  expect((await scan()).status).toBe(503);
  expect(await (await call("/api/items")).json()).toEqual({ items: [], nextCursor: null });
  expect(() => parseAnalysis(JSON.stringify({ items: [{ ...item, boundingBox: { ...item.boundingBox, xMax: 3 } }] }))).toThrow();
});

test("a failed frame write rolls back all detections", async () => {
  env.db.$client.exec("CREATE TRIGGER reject_image BEFORE INSERT ON frames BEGIN SELECT RAISE(ABORT, 'full'); END;");
  expect((await scan()).status).toBe(500);
  expect(await (await call("/api/items")).json()).toEqual({ items: [], nextCursor: null });
});
