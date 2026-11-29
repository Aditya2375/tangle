// tangle core: a rule-based graph-RAG pipeline with no language model.
// extract entities -> co-occurrence graph -> Louvain communities -> extractive community reports,
// then three ways to pick context for a question (plain BM25, graph-local, community-global).
// everything is deterministic: same corpus in, same graph and same rankings out.

export const CFG = {
  k: 6,            // context budget: passages handed to the "answerer"
  hops: 2,         // graph-local expansion radius
  decay: 0.5,      // weight of an entity per hop from a seed
  edgeSentence: 2, // co-occurrence in one sentence
  edgePassage: 1,  // co-occurrence in one passage, different sentences
  k1: 1.5, b: 0.75,
  lambda: 2,
};

const STOP = new Set("a an the of in on at to for from by with and or but is are was were be been it its that this these those as not no than then so if his her their he she they him them who whom which what when where why how did do does done had has have also any all one two more most into over under about after before while until because could would should can may might will shall such each other both either neither said says".split(" "));
const MONTHS = new Set("January February March April May June July August September October November December Monday Tuesday Wednesday Thursday Friday Saturday Sunday".split(" "));

// ---------- text ----------
export function tokens(text) {
  const out = [];
  for (const m of text.toLowerCase().matchAll(/[a-z0-9]+/g)) {
    let t = m[0];
    if (STOP.has(t) || t.length < 2) continue;
    if (t.length > 3 && t.endsWith("s") && !t.endsWith("ss")) t = t.slice(0, -1);
    out.push(t);
  }
  return out;
}
export function sentences(text) { return text.split(/(?<=[.!?])\s+/).filter(Boolean); }

// ---------- BM25 ----------
export function buildBM25(docs) { // docs: [{id,text}]
  const toks = docs.map((d) => tokens(d.text));
  const df = new Map();
  for (const t of toks) for (const w of new Set(t)) df.set(w, (df.get(w) || 0) + 1);
  const avg = toks.reduce((s, t) => s + t.length, 0) / (toks.length || 1);
  const tf = toks.map((t) => { const m = new Map(); for (const w of t) m.set(w, (m.get(w) || 0) + 1); return m; });
  return { docs, toks, df, avg, tf, n: docs.length };
}
export function rankBM25(idx, query) {
  const q = [...new Set(tokens(query))];
  const out = idx.docs.map((d, i) => {
    let s = 0;
    for (const w of q) {
      const f = idx.tf[i].get(w); if (!f) continue;
      const n = idx.df.get(w);
      const idf = Math.log(1 + (idx.n - n + 0.5) / (n + 0.5));
      s += idf * ((f * (CFG.k1 + 1)) / (f + CFG.k1 * (1 - CFG.b + CFG.b * (idx.toks[i].length / idx.avg))));
    }
    return { id: d.id, score: s };
  });
  return out.sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : 1));
}

// ---------- entity extraction ----------
// runs of capitalised words (and "&" between them). a sentence-initial word is skipped when the
// corpus also uses it in lower case (The, Because, Heavy): a poor man's truecasing.
export function lowerVocab(passages) {
  const s = new Set();
  for (const p of passages) for (const m of p.text.matchAll(/(?<![A-Za-z'])[a-z][a-z'-]*/g)) s.add(m[0]);
  return s;
}
export function mentionsOf(sentence, lower) {
  const words = sentence.split(/\s+/).filter(Boolean);
  const out = []; let run = [];
  const flush = () => { while (run.length && run[run.length - 1] === "&") run.pop(); if (run.length) out.push(run.join(" ")); run = []; };
  words.forEach((raw, i) => {
    const endsPunct = /[,;:.!?]$/.test(raw);
    const w = raw.replace(/[,;:.!?]+$/, "").replace(/['\u2019]s$/, "");
    const cap = /^[A-Z][A-Za-z'-]*$/.test(w) && !MONTHS.has(w);
    if (w === "&" && run.length) { run.push("&"); if (endsPunct) flush(); return; }
    if (cap) {
      if (i === 0 && (lower.has(w.toLowerCase()) || STOP.has(w.toLowerCase()))) { flush(); return; }
      run.push(w);
      if (endsPunct) flush();
    } else flush();
  });
  flush();
  return out;
}

// builds the entity layer: per-sentence and per-passage entity sets, plus the alias map.
// a one-word mention (Venn) is an alias only when exactly one longer name starts or ends with it.
export function extract(passages) {
  const lower = lowerVocab(passages);
  const raw = passages.map((p) => sentences(p.text).map((s) => mentionsOf(s, lower)));
  const all = new Set(raw.flat(2));
  const multi = [...all].filter((m) => m.includes(" "));
  const alias = new Map();
  for (const m of all) {
    if (m.includes(" ")) continue;
    const hits = multi.filter((x) => { const t = x.split(" "); return t[0] === m || t[t.length - 1] === m; });
    if (hits.length === 1) alias.set(m, hits[0]);
  }
  const canon = (m) => alias.get(m) || m;
  const perSentence = raw.map((ss) => ss.map((ms) => [...new Set(ms.map(canon))]));
  const perPassage = perSentence.map((ss) => [...new Set(ss.flat())].sort());
  return { perSentence, perPassage, alias, raw };
}

// ---------- graph ----------
const key = (a, b) => (a < b ? a + "\u0000" + b : b + "\u0000" + a);
export function buildGraph(ex) {
  const w = new Map();
  const add = (a, b, x) => { if (a !== b) w.set(key(a, b), (w.get(key(a, b)) || 0) + x); };
  ex.perSentence.forEach((ss, pi) => {
    const inSent = new Set();
    for (const es of ss) for (let i = 0; i < es.length; i++) for (let j = i + 1; j < es.length; j++) { add(es[i], es[j], CFG.edgeSentence); inSent.add(key(es[i], es[j])); }
    const pe = ex.perPassage[pi];
    for (let i = 0; i < pe.length; i++) for (let j = i + 1; j < pe.length; j++) if (!inSent.has(key(pe[i], pe[j]))) add(pe[i], pe[j], CFG.edgePassage);
  });
  const nodes = [...new Set(ex.perPassage.flat())].sort();
  const adj = new Map(nodes.map((n) => [n, new Map()]));
  for (const [k, x] of w) { const [a, b] = k.split("\u0000"); adj.get(a).set(b, x); adj.get(b).set(a, x); }
  const deg = new Map(nodes.map((n) => [n, [...adj.get(n).values()].reduce((s, x) => s + x, 0)]));
  return { nodes, adj, deg, total: [...deg.values()].reduce((s, x) => s + x, 0) / 2 };
}

// Louvain modularity optimisation, deterministic: sorted node order, ties go to the smaller community id.
export function louvain(g) {
  const m2 = g.total * 2;
  if (m2 === 0) return new Map(g.nodes.map((n, i) => [n, i]));
  const index = new Map(g.nodes.map((n, i) => [n, i]));
  let members = g.nodes.map((n) => [n]);
  let adj = g.nodes.map((n) => { const m = new Map(); for (const [b, x] of g.adj.get(n)) m.set(index.get(b), x); return m; });
  for (let level = 0; level < 10; level++) {
    const N = adj.length;
    const k = adj.map((m, i) => [...m].reduce((s, [j, x]) => s + (j === i ? 2 * x : x), 0));
    const comm = Array.from({ length: N }, (_, i) => i);
    const tot = k.slice();
    let moved = true, passes = 0;
    while (moved && passes++ < 50) {
      moved = false;
      for (let i = 0; i < N; i++) {
        const ci = comm[i];
        const links = new Map();
        for (const [j, x] of adj[i]) if (j !== i) links.set(comm[j], (links.get(comm[j]) || 0) + x);
        tot[ci] -= k[i];
        let best = ci, gain = (links.get(ci) || 0) - (tot[ci] * k[i]) / m2;
        for (const c of [...links.keys()].sort((a, b) => a - b)) {
          const gc = links.get(c) - (tot[c] * k[i]) / m2;
          if (gc > gain + 1e-12) { gain = gc; best = c; }
        }
        tot[best] += k[i];
        if (best !== ci) { comm[i] = best; moved = true; }
      }
    }
    const ids = [...new Set(comm)].sort((a, b) => a - b);
    if (ids.length === N) break;
    const remap = new Map(ids.map((c, i) => [c, i]));
    const nm = ids.map(() => []);
    comm.forEach((c, i) => nm[remap.get(c)].push(...members[i]));
    const na = ids.map(() => new Map());
    adj.forEach((m, i) => { for (const [j, x] of m) { const a = remap.get(comm[i]), b = remap.get(comm[j]); na[a].set(b, (na[a].get(b) || 0) + (i === j ? 2 * x : x)); } });
    na.forEach((m, a) => { if (m.has(a)) m.set(a, m.get(a) / 2); }); // an inside edge was visited from both ends
    members = nm; adj = na;
  }
  const groups = members.map((ms) => ms.slice().sort());
  groups.sort((a, b) => b.length - a.length || (a[0] < b[0] ? -1 : 1)); // biggest first, then alphabetical
  const out = new Map();
  groups.forEach((ms, ci) => ms.forEach((n) => out.set(n, ci)));
  return out;
}

// Q = sum over communities of (inside weight / m) - (degree sum / 2m)^2
export function modularity(g, comm) {
  const m = g.total; if (!m) return 0;
  const inside = new Map(), degSum = new Map();
  for (const a of g.nodes) {
    const c = comm.get(a);
    degSum.set(c, (degSum.get(c) || 0) + g.deg.get(a));
    for (const [b, x] of g.adj.get(a)) if (comm.get(b) === c && a < b) inside.set(c, (inside.get(c) || 0) + x);
  }
  let q = 0;
  for (const c of degSum.keys()) q += (inside.get(c) || 0) / m - Math.pow(degSum.get(c) / (2 * m), 2);
  return q;
}

// ---------- the knowledge base ----------
export function build(corpus) {
  const passages = corpus.passages;
  const ex = extract(passages);
  const graph = buildGraph(ex);
  const comm = louvain(graph);
  const nComm = new Set(comm.values()).size;
  const byId = new Map(passages.map((p, i) => [p.id, i]));
  // each passage belongs to the community most of its entities sit in
  const passComm = passages.map((p, i) => {
    const t = new Map();
    for (const e of ex.perPassage[i]) t.set(comm.get(e), (t.get(comm.get(e)) || 0) + 1);
    if (!t.size) return -1;
    return [...t].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0][0];
  });
  const communities = Array.from({ length: nComm }, (_, c) => {
    const members = graph.nodes.filter((n) => comm.get(n) === c).sort((a, b) => graph.deg.get(b) - graph.deg.get(a) || (a < b ? -1 : 1));
    const pids = passages.filter((p, i) => passComm[i] === c).map((p) => p.id);
    return { id: c, members, label: members.slice(0, 3).join(", "), passages: pids };
  });
  // extractive community report: the member list plus the text of the passages assigned to it
  for (const c of communities) c.report = c.members.join(" ") + " " + c.passages.map((id) => passages[byId.get(id)].text).join(" ");
  const bm = buildBM25(passages);
  const cbm = buildBM25(communities.map((c) => ({ id: String(c.id), text: c.report })));
  const gaz = [...new Set([...graph.nodes, ...ex.alias.keys()])].sort((a, b) => b.length - a.length || (a < b ? -1 : 1));
  return { passages, byId, ex, graph, comm, communities, passComm, bm, cbm, gaz, modularity: modularity(graph, comm) };
}

// ---------- entity linking in a question ----------
export function link(kb, question) {
  let rest = " " + question.replace(/['\u2019]s\b/g, "") + " ";
  const seeds = [];
  for (const name of kb.gaz) {
    const re = new RegExp("(?<![A-Za-z])" + name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "(?![A-Za-z])", "i");
    if (re.test(rest)) { const c = kb.ex.alias.get(name) || name; if (!seeds.includes(c)) seeds.push(c); rest = rest.replace(re, " "); }
  }
  return seeds;
}

// ---------- the context selectors; each returns passage ids, best first ----------
export function selectBM25(kb, q) { return rankBM25(kb.bm, q).slice(0, CFG.k).map((x) => x.id); }

export function bfs(kb, seed) {
  const dist = new Map([[seed, 0]]);
  let frontier = [seed];
  for (let h = 1; h <= CFG.hops; h++) {
    const next = [];
    for (const n of frontier) for (const m of kb.graph.adj.get(n).keys()) if (!dist.has(m)) { dist.set(m, h); next.push(m); }
    frontier = next;
  }
  return dist;
}

export function selectGraphLocal(kb, q) {
  let seeds = link(kb, q);
  const bmRank = rankBM25(kb.bm, q);
  const prior = new Map(bmRank.map((x, i) => [x.id, 1 / (1 + i)]));
  const weights = new Map(seeds.map((s) => [s, 1]));
  let usedFallback = false;
  if (!seeds.length) { // no entity named: seed from what plain retrieval finds
    usedFallback = true;
    bmRank.slice(0, 2).forEach((x, i) => { for (const e of kb.ex.perPassage[kb.byId.get(x.id)]) weights.set(e, (weights.get(e) || 0) + 1 / (1 + i)); });
    seeds = [...weights.keys()];
  }
  const score = new Map(), reach = new Map();
  for (const s of seeds) for (const [e, d] of bfs(kb, s)) { score.set(e, (score.get(e) || 0) + weights.get(s) * Math.pow(CFG.decay, d)); reach.set(e, (reach.get(e) || 0) + 1); }
  if (seeds.length > 1) for (const [e, r] of reach) if (r > 1 && !seeds.includes(e)) score.set(e, score.get(e) * r * r); // bridging entity: reachable from several seeds
  const bmScore = new Map(bmRank.map((x) => [x.id, x.score])), bmTop = bmRank[0].score || 1;
  const raw = kb.passages.map((p, i) => kb.ex.perPassage[i].reduce((a, e) => a + (score.get(e) || 0), 0) / Math.sqrt(Math.max(kb.ex.perPassage[i].length, 1)));
  const top = Math.max(...raw, 1e-9);
  const ranked = kb.passages.map((p, i) => {
    const es = kb.ex.perPassage[i];
    const s = es.reduce((a, e) => a + (score.get(e) || 0), 0) / Math.sqrt(Math.max(es.length, 1));
    return { id: p.id, score: s / top + CFG.lambda * (bmScore.get(p.id) || 0) / bmTop };
  }).sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : 1));
  return { ids: ranked.slice(0, CFG.k).map((x) => x.id), seeds, usedFallback };
}

export function selectCommunityGlobal(kb, q) {
  const ranked = rankBM25(kb.cbm, q);
  const any = ranked.some((x) => x.score > 0);
  const order = any ? ranked.filter((x) => x.score > 0).map((x) => Number(x.id)) : kb.communities.slice().sort((a, b) => b.passages.length - a.passages.length || a.id - b.id).map((c) => c.id);
  // inside a community, the most representative passages are those full of its high-degree entities
  const rep = new Map();
  for (const c of kb.communities) {
    const mset = new Set(c.members);
    const scored = c.passages.map((id) => {
      const es = kb.ex.perPassage[kb.byId.get(id)];
      return { id, s: es.filter((e) => mset.has(e)).reduce((a, e) => a + kb.graph.deg.get(e), 0) / Math.sqrt(Math.max(es.length, 1)) };
    }).sort((a, b) => b.s - a.s || (a.id < b.id ? -1 : 1));
    rep.set(c.id, scored.map((x) => x.id));
  }
  const ids = [], cursor = new Map(order.map((c) => [c, 0]));
  let progress = true;
  while (ids.length < CFG.k && progress) { // one passage per community per round
    progress = false;
    for (const c of order) {
      const list = rep.get(c), i = cursor.get(c);
      if (i < list.length && ids.length < CFG.k) { ids.push(list[i]); cursor.set(c, i + 1); progress = true; }
    }
  }
  return { ids, communities: order };
}

// ---------- router ----------
const GLOBAL_CUES = /\b(overview|everything|overall|across|role|involved|how well|come down|disputes?|issues?)\b/i;
export function route(kb, q) {
  return !link(kb, q).length || GLOBAL_CUES.test(q) ? "global" : "local";
}
export function selectAuto(kb, q) {
  const r = route(kb, q);
  return { route: r, ids: r === "global" ? selectCommunityGlobal(kb, q).ids : selectGraphLocal(kb, q).ids };
}

export const METHODS = {
  bm25: (kb, q) => selectBM25(kb, q),
  graph: (kb, q) => selectGraphLocal(kb, q).ids,
  community: (kb, q) => selectCommunityGlobal(kb, q).ids,
  auto: (kb, q) => selectAuto(kb, q).ids,
};

// ---------- metrics ----------
export function evidenceScore(ids, gold) {
  const hit = gold.filter((g) => ids.includes(g)).length;
  const first = ids.findIndex((x) => gold.includes(x));
  return { recall: hit / gold.length, mrr: first < 0 ? 0 : 1 / (first + 1) };
}
export function themeScore(kb, ids, goldThemes) {
  const themeOf = (id) => kb.passages[kb.byId.get(id)].theme;
  const seen = new Set(ids.map(themeOf));
  return {
    coverage: goldThemes.filter((t) => seen.has(t)).length / goldThemes.length,
    precision: ids.length ? ids.filter((id) => goldThemes.includes(themeOf(id))).length / ids.length : 0,
  };
}
// one number per question: evidence recall for local and multi-hop, theme coverage for global
export function scoreQuestion(kb, q, ids) {
  if (q.class === "global") { const t = themeScore(kb, ids, q.gold_themes); return { main: t.coverage, ...t }; }
  const e = evidenceScore(ids, q.gold_passages);
  return { main: e.recall, ...e };
}
export function evaluate(kb, questions) {
  const res = {};
  for (const [name, fn] of Object.entries(METHODS)) res[name] = questions.map((q) => { const ids = fn(kb, q.q); return { q, ids, s: scoreQuestion(kb, q, ids) }; });
  return res;
}
export function byClass(rows) {
  const out = {};
  for (const cl of ["local", "multihop", "global"]) {
    const r = rows.filter((x) => x.q.class === cl);
    out[cl] = r.length ? r.reduce((s, x) => s + x.s.main, 0) / r.length : null;
  }
  const vals = Object.values(out).filter((v) => v !== null);
  out.macro = vals.reduce((s, v) => s + v, 0) / vals.length;
  const g = rows.filter((x) => x.q.class === "global");
  out.globalPrecision = g.length ? g.reduce((s, x) => s + x.s.precision, 0) / g.length : null;
  return out;
}

// ---------- extractor and community diagnostics ----------
export function extractionScore(kb) {
  let tp = 0, fp = 0, fn = 0; const misses = [];
  kb.passages.forEach((p, i) => {
    const pred = new Set(kb.ex.perPassage[i]), gold = new Set(p.entities);
    for (const e of pred) if (gold.has(e)) tp++; else { fp++; misses.push({ id: p.id, kind: "extra", entity: e }); }
    for (const e of gold) if (!pred.has(e)) { fn++; misses.push({ id: p.id, kind: "missed", entity: e }); }
  });
  const precision = tp / (tp + fp || 1), recall = tp / (tp + fn || 1);
  return { tp, fp, fn, precision, recall, f1: (2 * precision * recall) / (precision + recall || 1), misses };
}
export function communityPurity(kb) {
  // for each community, the share of its themed passages that belong to its majority theme
  const themed = kb.passages.map((p, i) => ({ p, c: kb.passComm[i] })).filter((x) => x.p.theme !== "misc" && x.c >= 0);
  let ok = 0; const per = [];
  for (const c of kb.communities) {
    const here = themed.filter((x) => x.c === c.id); const t = new Map();
    for (const x of here) t.set(x.p.theme, (t.get(x.p.theme) || 0) + 1);
    const top = [...t].sort((a, b) => b[1] - a[1])[0];
    if (top) ok += top[1];
    per.push({ id: c.id, size: here.length, top: top ? top[0] : null, share: top ? top[1] / here.length : 0 });
  }
  return { purity: ok / themed.length, per };
}
