import { mkdirSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import api from "./index";
import { openDatabase } from "./db";
import { DEFAULT_MODEL } from "./agent";

const dataDir = process.env.DATA_DIR || "./data";
mkdirSync(dataDir, { recursive: true });
const env = {
  db: openDatabase(join(dataDir, "yard-sale.sqlite")),
  model: process.env.OPENROUTER_MODEL || DEFAULT_MODEL,
  apiKey: (process.env.OPENROUTER_API_KEY_FILE
    ? readFileSync(process.env.OPENROUTER_API_KEY_FILE, "utf8")
    : process.env.OPENROUTER_API_KEY || "").trim(),
};
const assets = new Map(readdirSync("dist", { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile())
  .map((entry) => {
    const file = join(entry.parentPath, entry.name);
    return [file.slice("dist".length), Bun.file(file)];
  }));
if (!assets.has("/index.html")) throw new Error("Build the web app before starting the server.");
let pending = 0;
const server = Bun.serve({
  port: Number(process.env.PORT || 8080),
  hostname: process.env.HOST || "127.0.0.1",
  maxRequestBodySize: 2_600_000,
  idleTimeout: 150,
  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/")) {
      const origin = request.headers.get("origin");
      if (origin && origin !== url.origin && request.method !== "GET") return new Response(null, { status: 403 });
      if (url.pathname !== "/api/analyze" || request.method !== "POST") return api.fetch(request, env);
      if (pending >= 4) return Response.json({ error: "Scanner busy. Try again shortly." }, { status: 429 });
      pending++;
      try {
        return await api.fetch(request, env);
      } finally {
        pending--;
      }
    }
    if (request.method !== "GET" && request.method !== "HEAD") return new Response(null, { status: 405 });
    const asset = assets.get(url.pathname) ?? (url.pathname.includes(".") ? null : assets.get("/index.html"));
    return asset ? new Response(asset) : new Response(null, { status: 404 });
  },
});
console.log("Yard Sale Gold listening on", server.url.href, env.model);

async function shutdown() {
  await server.stop(true);
  env.db.$client.close();
  process.exit(0);
}
process.once("SIGTERM", shutdown);
process.once("SIGINT", shutdown);
