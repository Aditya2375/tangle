// browser end-to-end: serve docs/, drive the real page, assert the engine runs in-browser
// and the interactive flows work. needs @playwright/test.
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { join, extname } from "node:path";
import { chromium } from "@playwright/test";

const root = new URL("..", import.meta.url).pathname;
const docs = join(root, "docs");
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml" };
const server = createServer((req, res) => {
  const path = join(docs, req.url === "/" ? "index.html" : decodeURIComponent(req.url.split("?")[0]));
  let body;
  try { body = readFileSync(path); } catch { res.writeHead(404); res.end("nope"); return; }
  res.writeHead(200, { "content-type": MIME[extname(path)] || "application/octet-stream" });
  res.end(body);
});
await new Promise((r) => server.listen(0, r));
const base = `http://127.0.0.1:${server.address().port}/`;

let failed = 0;
function ok(cond, name) { if (cond) console.log("ok - " + name); else { failed++; console.error("FAIL " + name); } }

const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(base);
  await page.waitForSelector("#cols .col li");
  ok(errors.length === 0, "page loads with no JS errors" + (errors.length ? ": " + errors[0] : ""));
  ok((await page.$$eval("#cols .col", (c) => c.length)) === 3, "three selector columns render");
  ok((await page.$$eval("#cols .col li", (c) => c.length)) === 18, "each column lists six passages");

  // regression: null children once rendered as the literal text "null" in the meta chips
  const metaText = await page.$eval("#q-meta", (e) => e.textContent);
  ok(!/null|undefined/.test(metaText) && metaText.includes("gold passages"), "a question without a bridge shows no stray null in its meta line: " + metaText);

  // deep link to a multi-hop question: gold badges mark the evidence in BM25 column
  const d = await browser.newPage();
  const derr = []; d.on("pageerror", (e) => derr.push(String(e)));
  await d.goto(base + "#ask/dev/m01");
  await d.waitForSelector("#cols .col li");
  ok((await d.$eval("#q-select", (e) => e.value)) === "m01" && derr.length === 0, "deep link /#ask/dev/m01 selects the question");
  ok((await d.$eval("#q-meta", (e) => e.textContent)).includes("Dov Castellan"), "multi-hop question shows its bridge entity");
  const goldCount = await d.$$eval("#cols .col:first-child li.gold", (l) => l.length);
  ok(goldCount === 2, "BM25 column marks both gold passages for m01, got " + goldCount);
  await d.goto(base + "#ask/dev/m02");
  await d.waitForSelector("#cols .col li");
  const g2 = await d.$$eval("#cols .col:first-child li.gold", (l) => l.length);
  ok(g2 === 1, "BM25 column finds only one of the two gold passages for m02 (a locked failure), got " + g2);
  await d.close();

  // switching corpus resets the question list
  await page.selectOption("#set-select", "heldout");
  ok((await page.$$eval("#q-select option", (o) => o.length)) === 19, "held-out corpus offers its 19 questions");
  ok((await page.$eval("#q-select", (e) => e.value)) === "k01", "switching corpus selects its first question");

  // custom question: unscored, text only, still ranks
  await page.fill("#q-text", "Who surveyed Tern Island?");
  ok((await page.$eval("#q-meta", (e) => e.textContent)).includes("not scored"), "custom question is marked not scored");
  ok((await page.$eval("#cols .col:nth-child(2) li .pid", (e) => e.textContent)).startsWith("h"), "custom question ranks passages from the chosen corpus");
  // markup in a custom question stays text
  await page.fill("#q-text", "<img src=x onerror=window.__pwn=1> Marit Solberg");
  ok((await page.evaluate(() => window.__pwn)) === undefined && (await page.$$eval("#tab-ask img", (i) => i.length)) === 0, "markup in a question is inert");

  // leaderboard: three corpora, four methods each, losses link back
  await page.click('[data-tab="leaderboard"]');
  await page.waitForSelector("#tab-leaderboard:not(.hidden) #agg-dev tbody tr");
  ok((await page.$$eval("#boards tbody tr", (r) => r.length)) === 12, "leaderboard has 4 methods for each of 3 corpora");
  const comm = await page.$eval("#agg-heldout tr[data-method=community] td:nth-child(4)", (e) => e.textContent);
  ok(comm === "100.0%", "held-out community global shows the locked 100.0%, got " + comm);
  const bm = await page.$eval("#agg-dev tr[data-method=bm25] td:nth-child(3)", (e) => e.textContent);
  ok(bm === "81.3%", "dev BM25 multi-hop shows the locked 81.3%, got " + bm);
  await page.waitForSelector("#losses tbody tr");
  await page.click("#losses tbody tr:first-child a");
  await page.waitForSelector("#tab-ask:not(.hidden) #cols .col li");
  ok(/^#ask\//.test(await page.evaluate(() => location.hash)), "loss link opens the question in the Ask tab");

  // graph tab
  await page.click('[data-tab="graph"]');
  await page.waitForSelector("#g-host svg circle");
  ok((await page.$$eval("#g-host circle", (c) => c.length)) === 27, "dev graph draws its 27 entities");
  ok((await page.$$eval("#g-list .comm", (c) => c.length)) === 4, "dev graph lists its 4 communities");
  await page.selectOption("#g-set", "noisy");
  ok((await page.$$eval("#g-host circle", (c) => c.length)) === 60, "noisy graph draws its 60 entities");

  await page.click('[data-tab="method"]');
  ok((await page.textContent("#tab-method")).includes("No language model"), "method tab states there is no language model");
} finally {
  await browser.close();
  server.close();
}
console.log(failed ? `browser: ${failed} FAILURES` : "browser: all flows pass");
process.exit(failed ? 1 : 0);
