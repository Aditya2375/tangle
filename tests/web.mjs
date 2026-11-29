// static integrity: the site must reference exactly what ships, the generated
// bundle must be fresh, and no private or absolute paths leak into docs/.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

let failed = 0;
function ok(cond, name) { if (!cond) { failed++; console.error("FAIL " + name); } }

const root = new URL("..", import.meta.url).pathname;
const html = readFileSync(join(root, "docs/index.html"), "utf8");

const refs = [...html.matchAll(/(?:src|href)="([^"#]+)"/g)].map((m) => m[1])
  .filter((u) => !u.startsWith("http") && !u.startsWith("mailto"));
for (const r of refs) {
  try { statSync(join(root, "docs", r)); } catch { ok(false, `missing asset referenced by index.html: ${r}`); }
}
ok(refs.includes("app.js") && refs.includes("style.css") && refs.includes("icon.svg"), "core assets referenced");

const gen = readFileSync(join(root, "docs/data.js"), "utf8");
ok(gen.startsWith("// GENERATED"), "data.js carries the generated banner");
const load = (f) => JSON.parse(readFileSync(join(root, "data/" + f + ".json"), "utf8"));
const want = `export const DATA = ${JSON.stringify({ dev: { title: "Dev: Harrow Fen Chronicle", corpus: load("corpus"), questions: load("questions").questions }, noisy: { title: "Noisy: the dev corpus with typos and cut passages", corpus: load("noisy-corpus"), questions: load("questions").questions }, heldout: { title: "Held-out: Calder Dock Papers", corpus: load("heldout-corpus"), questions: load("heldout-questions").questions } }, null, 2)};\n`;
ok(gen.replace(/^\/\/ GENERATED[^\n]*\n/, "") === want, "data.js is in sync with data/*.json (run make data)");

for (const f of readdirSync(join(root, "docs"))) {
  const body = readFileSync(join(root, "docs", f), "utf8");
  ok(!/(\/home\/|\/tmp\/|users\.noreply|BEGIN [A-Z ]*PRIVATE KEY)/i.test(body), `no private paths or secrets in docs/${f}`);
}

ok(html.includes('type="module" src="app.js"'), "app.js loaded as a module");
const app = readFileSync(join(root, "docs/app.js"), "utf8");
ok(app.includes('from "./data.js"') && app.includes('from "./core.js"'), "app.js imports data and core");

console.log(failed ? `web: ${failed} FAILURES` : "web: static integrity holds");
process.exit(failed ? 1 : 0);
