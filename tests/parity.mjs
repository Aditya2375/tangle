// behaviour locks. these pin the numbers the README and the Leaderboard tab quote,
// and the failures we chose to keep, so a change that moves them has to say so here.
import { readFileSync } from "node:fs";
import * as core from "../docs/core.js";

const load = (f) => JSON.parse(readFileSync(new URL(`../data/${f}.json`, import.meta.url), "utf8"));
const SETS = {
  dev: [load("corpus"), load("questions")],
  noisy: [load("noisy-corpus"), load("questions")],
  heldout: [load("heldout-corpus"), load("heldout-questions")],
};
let failed = 0;
function ok(c, name) { if (!c) { failed++; console.error("FAIL " + name); } }
const r4 = (x) => Math.round(x * 1e4) / 1e4;

const LOCK = {
  dev:     { bm25: [0.9583, 0.8125, 0.7917, 0.8542], graph: [0.9583, 0.6875, 0.7917, 0.8125], community: [0.2917, 0.25, 0.8472, 0.463],  auto: [0.8333, 0.5, 0.8472, 0.7269] },
  noisy:   { bm25: [0.7917, 0.8125, 0.75, 0.7847],   graph: [0.7917, 0.625, 0.8056, 0.7407],  community: [0.375, 0.375, 0.8194, 0.5231], auto: [0.6667, 0.5, 0.8194, 0.662] },
  heldout: { bm25: [1, 1, 0.875, 0.9583],            graph: [1, 1, 0.875, 0.9583],            community: [0.4375, 0.5, 1, 0.6458],      auto: [0.875, 0.7143, 1, 0.8631] },
};
const GP = { dev: { bm25: 0.8056, graph: 0.75, community: 0.8889, auto: 0.8889 }, noisy: { bm25: 0.8333, graph: 0.8333, community: 0.6944, auto: 0.6944 }, heldout: { bm25: 0.8333, graph: 0.6667, community: 0.75, auto: 0.75 } };
const KEYS = ["local", "multihop", "global", "macro"];
const run = {};
for (const [set, [corpus, qs]] of Object.entries(SETS)) {
  const kb = core.build(corpus);
  const res = core.evaluate(kb, qs.questions);
  run[set] = { kb, res };
  for (const m of Object.keys(LOCK[set])) {
    const got = core.byClass(res[m]);
    ok(r4(got.globalPrecision) === GP[set][m], `lock ${set}/${m}/globalPrecision: got ${r4(got.globalPrecision)}, want ${GP[set][m]}`);
    KEYS.forEach((k, i) => {
      ok(r4(got[k]) === LOCK[set][m][i], `lock ${set}/${m}/${k}: got ${r4(got[k])}, want ${LOCK[set][m][i]}`);
      console.log(`parity: ${set} ${m} ${k}=${r4(got[k])}`);
    });
  }
}

// structure locks
const STRUCT = { dev: [27, 4, 0.2699, 0.6333], noisy: [60, 8, 0.556, 0.5], heldout: [19, 4, 0.3449, 0.6364] };
for (const [set, want] of Object.entries(STRUCT)) {
  const { kb } = run[set];
  const got = [kb.graph.nodes.length, kb.communities.length, r4(kb.modularity), r4(core.communityPurity(kb).purity)];
  ok(JSON.stringify(got) === JSON.stringify(want), `structure ${set}: got ${got}, want ${want}`);
}
const ex = core.extractionScore(run.dev.kb);
ok(r4(ex.precision) === 0.9569 && r4(ex.recall) === 0.9911 && ex.tp === 111 && ex.fp === 5 && ex.fn === 1, `dev extraction P/R: ${r4(ex.precision)} ${r4(ex.recall)} tp ${ex.tp} fp ${ex.fp} fn ${ex.fn}`);

// the claims the README makes, each stated as a comparison that can fail
for (const set of Object.keys(SETS)) {
  const g = (m) => core.byClass(run[set].res[m]);
  ok(g("community").global > g("bm25").global, `${set}: community selection beats BM25 on global questions`);
  ok(g("bm25").local >= g("auto").local, `${set}: the auto router does not beat BM25 on local questions`);
  ok(g("bm25").multihop >= g("graph").multihop, `${set}: graph-local does not beat BM25 on multi-hop questions`);
}
// the tradeoff the README states: community raises coverage but is less precise than BM25 on two of three corpora
ok(core.byClass(run.noisy.res.community).globalPrecision < core.byClass(run.noisy.res.bm25).globalPrecision && core.byClass(run.heldout.res.community).globalPrecision < core.byClass(run.heldout.res.bm25).globalPrecision, "community global precision is below BM25 on noisy and held-out");
// documented failures kept on purpose
const lost = (set, m, cl) => run[set].res[m].filter((x, i) => x.q.class === cl && x.s.main < run[set].res.bm25[i].s.main).map((x) => x.q.id);
ok(JSON.stringify(lost("dev", "auto", "local")) === '["l03"]', "dev: auto loses local question l03 to the router");
ok(JSON.stringify(lost("dev", "graph", "multihop")) === '["m02","m04"]', "dev: graph-local loses m02 and m04 to BM25");

console.log(failed ? `parity: ${failed} FAILURES` : "parity: all locks hold");
process.exit(failed ? 1 : 0);
