// unit tests for the pieces of docs/core.js, on tiny inputs where the right answer is known by hand.
import * as core from "../docs/core.js";
import { readFileSync } from "node:fs";

let failed = 0;
function ok(c, name) { if (!c) { failed++; console.error("FAIL " + name); } }
const eq = (a, b, name) => ok(JSON.stringify(a) === JSON.stringify(b), `${name}: got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`);
const load = (f) => JSON.parse(readFileSync(new URL(`../data/${f}.json`, import.meta.url), "utf8"));

// tokens: lower case, stop words dropped, simple plural stem
eq(core.tokens("The Bridges are closed"), ["bridge", "closed"], "tokens stem and stop");
eq(core.tokens("glass"), ["glass"], "tokens keep double s");

// BM25: the passage with the rare matching word wins, ties break by id
const idx = core.buildBM25([{ id: "a", text: "bridge repair crew" }, { id: "b", text: "market soup wind" }, { id: "c", text: "bridge bridge soup" }]);
eq(core.rankBM25(idx, "repair").map((x) => x.id), ["a", "b", "c"], "bm25 rare word first, zero scores tie-break by id");
ok(core.rankBM25(idx, "bridge")[0].id === "c", "bm25 term frequency counts");

// mentions: runs, ampersand, possessive, sentence-initial skip
const lower = new Set(["the", "heavy", "offers"]);
eq(core.mentionsOf("Heavy rain hit Mara Venn's house.", lower), ["Mara Venn"], "mentions skip initial lowercase-able word and strip possessive");
eq(core.mentionsOf("Offers came from Hale & Sons today.", lower), ["Hale & Sons"], "mentions keep ampersand names");
eq(core.mentionsOf("He left on Monday.", lower), [], "mentions skip a sentence-initial stop word");
eq(core.mentionsOf("Farmers met Ann Bell.", lower), ["Farmers", "Ann Bell"], "known weakness: a sentence-initial plural noun is taken for an entity");
eq(core.extract([{ id: "p", text: "He left. Mara Venn smiled." }]).perPassage[0], ["Mara Venn"], "extract drops stop-word sentence starts");

// alias: unique surname resolves, ambiguous one does not
const ex = core.extract([{ id: "a", text: "Dov Castellan arrived. Castellan left." }, { id: "b", text: "Hale & Sons and Lucan Hale agreed. Hale spoke." }]);
eq(ex.alias.get("Castellan"), "Dov Castellan", "unique alias resolves");
ok(!ex.alias.has("Hale"), "ambiguous alias (Hale) stays unresolved");

// graph weights: same sentence 2, same passage only 1
const g = core.buildGraph(core.extract([{ id: "a", text: "Ann Bell met Carl Dunn. Edna Fox waved." }]));
eq(g.adj.get("Ann Bell").get("Carl Dunn"), 2, "same-sentence edge weight");
eq(g.adj.get("Ann Bell").get("Edna Fox"), 1, "same-passage edge weight");

// louvain on two cliques joined by one edge: exactly two communities, and the bridge does not merge them
const mk = (edges) => { const nodes = [...new Set(edges.flatMap((e) => [e[0], e[1]]))].sort(); const adj = new Map(nodes.map((n) => [n, new Map()])); for (const [a, b, w] of edges) { adj.get(a).set(b, w); adj.get(b).set(a, w); } const deg = new Map(nodes.map((n) => [n, [...adj.get(n).values()].reduce((s, x) => s + x, 0)])); return { nodes, adj, deg, total: [...deg.values()].reduce((s, x) => s + x, 0) / 2 }; };
const two = mk([["a1", "a2", 1], ["a1", "a3", 1], ["a2", "a3", 1], ["b1", "b2", 1], ["b1", "b3", 1], ["b2", "b3", 1], ["a3", "b1", 1]]);
const comm = core.louvain(two);
eq(new Set(comm.values()).size, 2, "louvain finds two cliques");
ok(comm.get("a1") === comm.get("a2") && comm.get("b2") === comm.get("b3") && comm.get("a1") !== comm.get("b1"), "louvain groups each clique");
ok(core.modularity(two, comm) > 0.35, "modularity of the clique split is high");
// regression: a three-level aggregation once collapsed everything into one community with modularity 0
const kb = core.build(load("corpus"));
ok(kb.communities.length >= 4 && kb.modularity > 0.2, `dev corpus keeps several communities (${kb.communities.length}, Q ${kb.modularity.toFixed(3)})`);
// determinism: two builds give identical communities and rankings
const kb2 = core.build(load("corpus"));
eq([...kb.comm], [...kb2.comm], "louvain is deterministic");
eq(core.selectGraphLocal(kb, "Who is Priya Raman?").ids, core.selectGraphLocal(kb2, "Who is Priya Raman?").ids, "graph-local is deterministic");

// linking: longest name first, alias, possessive; unknown names ignored
eq(core.link(kb, "What did Venn say about the Water Board?"), ["Water Board", "Mara Venn"], "link resolves alias and multiword names");
eq(core.link(kb, "Who is Zorro Quimby?"), [], "link ignores unknown names");

// selectors always return k unique passage ids
for (const fn of [core.selectBM25, (k, q) => core.selectGraphLocal(k, q).ids, (k, q) => core.selectCommunityGlobal(k, q).ids, (k, q) => core.selectAuto(k, q).ids]) {
  const ids = fn(kb, "What happened to Saltgate Bridge?");
  ok(ids.length === core.CFG.k && new Set(ids).size === ids.length && ids.every((i) => kb.byId.has(i)), "selector returns k unique known ids");
}
// a nonsense question must not crash any selector
for (const q of ["", "???", "zzzz qqqq"]) for (const m of Object.values(core.METHODS)) { try { m(kb, q); } catch (e) { ok(false, `selector crashed on ${JSON.stringify(q)}: ${e.message}`); } }

// metrics: hand-computed
eq(core.evidenceScore(["x", "g1", "y"], ["g1", "g2"]), { recall: 0.5, mrr: 0.5 }, "evidence recall and mrr");
eq(core.evidenceScore(["x"], ["g1"]), { recall: 0, mrr: 0 }, "evidence miss is zero");
const tc = core.themeScore(kb, ["g01", "g09", "g17"], ["water", "bridge", "festival"]);
ok(Math.abs(tc.coverage - 2 / 3) < 1e-9 && Math.abs(tc.precision - 2 / 3) < 1e-9, "theme coverage and precision");

// the engine is not an oracle: a wrong gold set scores zero (the metric can fail)
ok(core.scoreQuestion(kb, { class: "local", gold_passages: ["g34"] }, core.selectBM25(kb, "Saltgate Bridge cracked supports")).main === 0, "scoring can return zero");

// data hygiene: every question's gold ids exist, every themed passage has a known theme
for (const f of [["corpus", "questions"], ["heldout-corpus", "heldout-questions"]]) {
  const c = load(f[0]), qs = load(f[1]).questions; const ids = new Set(c.passages.map((p) => p.id));
  ok(qs.every((q) => (q.gold_passages || []).every((g) => ids.has(g))), `${f[0]}: gold passages exist`);
  ok(qs.every((q) => q.class !== "global" || (q.gold_themes || []).every((t) => c.passages.some((p) => p.theme === t))), `${f[0]}: gold themes exist`);
  ok(new Set(qs.map((q) => q.id)).size === qs.length, `${f[1]}: ids unique`);
}
const noisy = load("noisy-corpus");
ok(noisy.passages.length === load("corpus").passages.length && noisy.passages.some((p, i) => p.text !== load("corpus").passages[i].text), "noisy corpus differs from dev corpus");

console.log(failed ? `unit: ${failed} FAILURES` : "unit: all pass");
process.exit(failed ? 1 : 0);
