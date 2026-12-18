import { expect, test } from "bun:test";
import { score } from "./score";
import { parseAnalysis } from "../worker/agent";

test("recognition, location, and false positives are scored separately", () => {
  const analysis = parseAnalysis(JSON.stringify({ items: [{
    name: "Desk lamp", category: "Lighting", fingerprint: "lamp", confidence: 0.9,
    brand: null, model: null, condition: "Used", valueSummary: "", description: "",
    observedPriceCents: null, estimatedLowCents: null, estimatedHighCents: null, retailPriceCents: null,
    boundingBox: { xMin: 10, xMax: 100, yMin: 0, yMax: 100 },
  }] }));
  expect(score([], analysis).falsePositivesOnSign).toBe(1);
  const off = score([{ pattern: "lamp", box: [300, 300, 400, 400] }], analysis);
  expect(off.hits).toHaveLength(1);
  expect(off.located).toHaveLength(0);
  const target = { pattern: "lamp", box: [0, 0, 100, 100] };
  expect(score([target, target], analysis).located).toHaveLength(1);
});
