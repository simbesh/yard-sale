import type { FrameAnalysis } from "../worker/agent";

export function score(targets: { pattern: string; box: number[] }[], analysis: FrameAnalysis) {
  const remaining = new Set(analysis.items);
  const hits: string[] = [];
  const located: string[] = [];
  for (const { pattern, box: [x, y, right, bottom] } of targets) {
    const matches = [...remaining].filter((item) => new RegExp(pattern, "i").test(item.name));
    const ranked = matches.map((item) => {
      const { xMin, yMin, xMax, yMax } = item.boundingBox;
      const area = (xMax - xMin) * (yMax - yMin);
      const intersection = Math.max(0, Math.min(right, xMax) - Math.max(x, xMin))
        * Math.max(0, Math.min(bottom, yMax) - Math.max(y, yMin));
      return { item, overlap: intersection / (area + (right - x) * (bottom - y) - intersection) };
    }).sort((a, b) => b.overlap - a.overlap);
    if (!ranked.length) continue;
    remaining.delete(ranked[0].item);
    hits.push(pattern);
    if (ranked[0].overlap >= 0.3) located.push(pattern);
  }
  return {
    hits, located,
    falsePositivesOnSign: targets.length === 0 ? analysis.items.length : 0,
    tagsToReview: analysis.items.filter((item) => item.observedPriceCents !== null).length,
  };
}
