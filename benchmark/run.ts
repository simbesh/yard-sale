import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, existsSync, writeFileSync, appendFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { analyzeFrame, AnalysisError, DEFAULT_MODEL } from "../worker/agent";
import fixtures from "./fixtures.json";
import { score } from "./score";

const [action, ...selection] = process.argv.slice(2);
const models = selection.length ? [...new Set(selection)] : ["openai/gpt-6-luna", DEFAULT_MODEL];
if (action !== "--prepare" && action !== "--run") {
  console.log("Use --prepare to download and check the public photos, or --run [model IDs] for paid requests.");
  process.exit(0);
}
mkdirSync("benchmark/images", { recursive: true });
const frames = [];
for (const [i, fixture] of fixtures.entries()) {
  const path = "benchmark/images/" + i + ".jpg";
  if (!existsSync(path)) {
    if (action !== "--prepare") throw new Error("Run --prepare first");
    const response = await fetch(fixture.url, { headers: { "user-agent": "YardSaleBenchmark/1.0 (https://github.com/simbesh/yard-sale)" } });
    if (!response.ok) throw new Error("Download failed for image " + i + " (HTTP " + response.status + ")");
    writeFileSync(path, new Uint8Array(await response.arrayBuffer()));
    await Bun.sleep(1000);
  }
  const digest = createHash("sha256").update(readFileSync(path)).digest("hex");
  if (digest !== fixture.sha256) throw new Error("Unexpected photo content for " + path);
  const bytes = execFileSync("magick", [path, "-auto-orient", "-resize", "960x>", "-strip", "-quality", "82", "jpeg:-"]);
  frames.push({ fixture, i, bytes });
}
const total = fixtures.reduce((n, f) => n + f.targets.length, 0);
console.log(frames.length, "verified photos,", total, "labelled targets.");
if (action === "--prepare") process.exit(0);

const apiKey = process.env.OPENROUTER_API_KEY_FILE
  ? readFileSync(process.env.OPENROUTER_API_KEY_FILE, "utf8").trim()
  : process.env.OPENROUTER_API_KEY;
if (!apiKey) throw new Error("OpenRouter key required");
mkdirSync("benchmark/results", { recursive: true });
const file = "benchmark/results/" + Date.now() + ".jsonl";
console.log(models.length * frames.length, "requests planned. Writing", file);
for (const model of models) {
  const summary = { model, valid: 0, targets: total, hits: 0, located: 0, falsePositivesOnSign: 0,
    tagsToReview: 0, reportedUSD: 0, unpriced: 0, medianMs: 0 };
  const times: number[] = [];
  for (const { fixture, i, bytes } of frames) {
    const start = performance.now();
    let result;
    try {
      result = await analyzeFrame({ apiKey, model, imageDataUrl: "data:image/jpeg;base64," + bytes.toString("base64"), findCriteria: "" });
    } catch (error) {
      if (!(error instanceof AnalysisError)) throw error;
      appendFileSync(file, JSON.stringify({ model, i, error: error.message, ms: performance.now() - start, cost: error.cost }) + "\n");
      console.error(model, i, error.message);
      if (error.cost === undefined) summary.unpriced++;
      else summary.reportedUSD += error.cost;
      process.exitCode = 1;
      if (/HTTP (401|402|403|429)/.test(error.message)) process.exit(1);
      continue;
    }
    const ms = Math.round(performance.now() - start);
    const metrics = score(fixture.targets, result.analysis);
    times.push(ms);
    summary.valid++;
    summary.hits += metrics.hits.length;
    summary.located += metrics.located.length;
    summary.falsePositivesOnSign += metrics.falsePositivesOnSign;
    summary.tagsToReview += metrics.tagsToReview;
    if (result.usage?.cost === undefined) summary.unpriced++;
    else summary.reportedUSD += result.usage.cost;
    appendFileSync(file, JSON.stringify({ model, i, ms, metrics, ...result }) + "\n");
  }
  times.sort((a, b) => a - b);
  const mid = Math.floor(times.length / 2);
  summary.medianMs = !times.length ? 0 : times.length % 2 ? times[mid] : (times[mid - 1] + times[mid]) / 2;
  console.log(summary);
  appendFileSync(file, JSON.stringify({ summary }) + "\n");
}
