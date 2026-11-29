// builds data/noisy-corpus.json: the dev corpus after extraction damage that a real pipeline would cause.
// seeded, so the output is identical on every run. damage: a mention loses a letter (15% of capitalised
// words), or a passage is cut after its first sentence (10% of passages).
import { readFileSync, writeFileSync } from "node:fs";
const src = JSON.parse(readFileSync(new URL("../data/corpus.json", import.meta.url), "utf8"));
let s = 20261129;
const rnd = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
const dropOne = (w) => { const i = 1 + Math.floor(rnd() * (w.length - 2)); return w.slice(0, i) + w.slice(i + 1); };
const passages = src.passages.map((p) => {
  let text = p.text;
  if (rnd() < 0.1) text = text.split(/(?<=[.!?])\s+/)[0];
  text = text.replace(/\b[A-Z][a-z]{3,}\b/g, (w) => (rnd() < 0.15 ? dropOne(w) : w));
  return { ...p, text };
});
writeFileSync(new URL("../data/noisy-corpus.json", import.meta.url), JSON.stringify({ meta: { name: "The Harrow Fen Chronicle, damaged", note: "dev corpus with seeded typos and truncated passages; same gold" }, passages }, null, 1));
console.log("noisy corpus:", passages.filter((p, i) => p.text !== src.passages[i].text).length, "of", passages.length, "passages changed");
