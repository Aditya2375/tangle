import { DATA } from "./data.js";
import * as core from "./core.js";

const NAMES = { bm25: "BM25", graph: "Graph-local", community: "Community-global", auto: "Auto router" };
const KBS = {}; // built lazily per corpus
const kbOf = (set) => (KBS[set] ||= core.build(DATA[set].corpus));
const evalOf = {};
const resultsOf = (set) => (evalOf[set] ||= core.evaluate(kbOf(set), DATA[set].questions));

const $ = (sel) => document.querySelector(sel);
const NS = "http://www.w3.org/2000/svg";
const pct = (x) => (x * 100).toFixed(1) + "%";
const PALETTE = ["#38bdf8", "#f472b6", "#4ade80", "#fbbf24", "#a78bfa", "#fb923c", "#94a3b8", "#2dd4bf"];

// tiny DOM builder: everything dynamic goes through textContent
function h(tag, attrs = {}, ...kids) {
  const el = tag.startsWith("svg:") ? document.createElementNS(NS, tag.slice(4)) : document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "text") el.textContent = v;
    else el.setAttribute(k, v);
  }
  for (const kid of kids.flat(9)) if (kid !== null && kid !== undefined) el.append(kid);
  return el;
}
function clear(el) { while (el.firstChild) el.removeChild(el.firstChild); }
function into(sel, ...kids) { const el = $(sel); clear(el); el.append(...kids.flat(9).filter((k) => k !== null && k !== undefined)); return el; }

// ---------- Ask ----------
const state = { set: "dev", q: DATA.dev.questions[0].id, text: "" };

function questionText() {
  if (state.text.trim()) return state.text.trim();
  return DATA[state.set].questions.find((q) => q.id === state.q).q;
}

function drawAsk() {
  const kb = kbOf(state.set);
  const q = DATA[state.set].questions.find((x) => x.id === state.q);
  const custom = !!state.text.trim();
  const text = questionText();
  $("#set-select").value = state.set;
  $("#q-select").value = state.q;
  $("#q-text").value = state.text;
  const gold = !custom && q.gold_passages ? new Set(q.gold_passages) : new Set();
  const goldThemes = !custom && q.gold_themes ? q.gold_themes : [];
  const auto = core.selectAuto(kb, text);
  $("#route-chip").textContent = `auto router chooses: ${auto.route}`;
  into("#q-meta", custom ? [h("span", { class: "chip", text: "custom question, not scored" })] : [
    h("span", { class: "chip", text: q.class }),
    q.gold_passages ? h("span", { class: "chip", text: `gold passages: ${q.gold_passages.join(", ")}` }) : h("span", { class: "chip", text: `gold themes: ${q.gold_themes.join(", ")}` }),
    q.bridge ? h("span", { class: "chip", text: `bridge: ${q.bridge}` }) : null,
  ]);
  const seeds = core.link(kb, text);
  const cols = [
    ["bm25", core.selectBM25(kb, text), ""],
    ["graph", core.selectGraphLocal(kb, text).ids, seeds.length ? `seeds: ${seeds.join(", ")}` : "no entity named, seeded from BM25 hits"],
    ["community", core.selectCommunityGlobal(kb, text).ids, ""],
  ];
  into("#cols", cols.map(([m, ids, note]) => {
    const score = custom ? null : core.scoreQuestion(kb, q, ids);
    return h("div", { class: "col" },
      h("h3", { text: NAMES[m] }),
      h("div", { class: "chips" }, score ? h("span", { class: "chip", text: `${q.class === "global" ? "theme coverage" : "evidence recall"} ${pct(score.main)}` }) : null, note ? h("span", { class: "chip", text: note }) : null),
      h("ol", { class: "rank" }, ids.map((id) => {
        const p = kb.passages[kb.byId.get(id)];
        const isGold = gold.has(id);
        return h("li", { class: isGold ? "gold" : "" },
          h("div", { class: "rank-head" }, h("span", { class: "pid", text: id }), h("span", { class: "badge theme", text: p.theme }),
            isGold ? h("span", { class: "badge ok", text: "gold" }) : (goldThemes.includes(p.theme) ? h("span", { class: "badge ok", text: "gold theme" }) : null)),
          h("p", { class: "ptext", text: p.text }));
      })));
  }));
}

function initAsk() {
  const ss = $("#set-select");
  for (const k of Object.keys(DATA)) ss.append(h("option", { value: k, text: DATA[k].title }));
  const fillQ = () => {
    const qs = $("#q-select"); clear(qs);
    for (const q of DATA[state.set].questions) qs.append(h("option", { value: q.id, text: `${q.id} (${q.class}) ${q.q}` }));
  };
  fillQ();
  ss.addEventListener("change", () => { state.set = ss.value; state.q = DATA[state.set].questions[0].id; state.text = ""; fillQ(); setHash(); drawAsk(); });
  $("#q-select").addEventListener("change", (e) => { state.q = e.target.value; state.text = ""; setHash(); drawAsk(); });
  $("#q-text").addEventListener("input", (e) => { state.text = e.target.value; drawAsk(); });
  state.fillQ = fillQ;
}

// ---------- Leaderboard ----------
function boards() {
  const out = [];
  for (const set of Object.keys(DATA)) {
    const r = resultsOf(set);
    const rows = Object.keys(NAMES).map((m) => ({ m, c: core.byClass(r[m]) }));
    const best = {};
    for (const k of ["local", "multihop", "global", "macro"]) best[k] = Math.max(...rows.map((x) => x.c[k]));
    out.push(h("h2", { text: `${DATA[set].title} (${DATA[set].questions.length} questions)` }),
      h("div", { class: "table-scroll" }, h("table", { id: `agg-${set}` },
        h("thead", {}, h("tr", {}, ["Method", "local", "multi-hop", "global", "macro mean", "global precision"].map((t) => h("th", { text: t })))),
        h("tbody", {}, rows.map(({ m, c }) => h("tr", { "data-method": m }, h("td", { text: NAMES[m] }),
          ["local", "multihop", "global", "macro"].map((k) => h("td", { class: c[k] >= best[k] - 1e-9 ? "best" : "", text: pct(c[k]) })), h("td", { text: pct(c.globalPrecision) })))))),
      h("p", { class: "fine", text: "Global precision is the share of the six selected passages that belong to a gold theme. Coverage and precision trade off, so read both." }));
  }
  into("#boards", out);
  const tb = $("#losses tbody"); clear(tb);
  for (const set of Object.keys(DATA)) {
    const r = resultsOf(set);
    r.bm25.forEach((b, i) => {
      for (const m of ["graph", "community", "auto"]) {
        const x = r[m][i];
        if (x.s.main < b.s.main - 1e-9) tb.append(h("tr", {}, h("td", {}, h("a", { href: `#ask/${set}/${x.q.id}`, text: `${x.q.id}: ${x.q.q}` })), h("td", { text: set }), h("td", { text: x.q.class }), h("td", { text: NAMES[m] }), h("td", { class: "bad", text: pct(x.s.main) }), h("td", { text: pct(b.s.main) })));
      }
    });
  }
}

// ---------- Graph ----------
function drawGraph(set) {
  const kb = kbOf(set);
  const nodes = kb.graph.nodes.slice().sort((a, b) => kb.comm.get(a) - kb.comm.get(b) || kb.graph.deg.get(b) - kb.graph.deg.get(a) || (a < b ? -1 : 1));
  const R = 118, C = 150, pos = new Map(nodes.map((n, i) => [n, [C + R * Math.cos((2 * Math.PI * i) / nodes.length), C + R * Math.sin((2 * Math.PI * i) / nodes.length)]]));
  const svg = h("svg:svg", { class: "graph-svg", viewBox: "0 0 300 300", role: "img", "aria-label": `entity graph, ${nodes.length} entities in ${kb.communities.length} communities` });
  for (const a of nodes) for (const [b, w] of kb.graph.adj.get(a)) if (a < b) svg.append(h("svg:line", { class: "edge", x1: pos.get(a)[0], y1: pos.get(a)[1], x2: pos.get(b)[0], y2: pos.get(b)[1], "stroke-width": Math.min(0.4 + w * 0.25, 2.5) }));
  nodes.forEach((n) => {
    const [x, y] = pos.get(n);
    svg.append(h("svg:circle", { cx: x, cy: y, r: 3.5 + Math.min(kb.graph.deg.get(n) / 12, 4), fill: PALETTE[kb.comm.get(n) % PALETTE.length] }, h("svg:title", { text: n })));
  });
  into("#g-host", svg);
  const pur = core.communityPurity(kb);
  $("#g-stats").textContent = `${nodes.length} entities, ${kb.communities.length} communities, modularity ${kb.modularity.toFixed(3)}, theme purity ${pct(pur.purity)}`;
  into("#g-list", kb.communities.map((c) => {
    const per = pur.per.find((x) => x.id === c.id);
    return h("div", { class: "comm" },
      h("h3", {}, h("span", { class: `sw c${c.id % PALETTE.length}` }), document.createTextNode(`Community ${c.id}`)),
      h("div", { class: "chips" }, h("span", { class: "chip", text: `${c.members.length} entities` }), h("span", { class: "chip", text: `${c.passages.length} passages` }), per ? h("span", { class: "chip", text: `top theme ${per.top} ${pct(per.share)}` }) : null),
      h("p", { class: "fine", text: c.members.join(", ") }));
  }));
}
function initGraph() {
  const s = $("#g-set");
  for (const k of Object.keys(DATA)) s.append(h("option", { value: k, text: DATA[k].title }));
  s.addEventListener("change", () => drawGraph(s.value));
}

// ---------- routing: #ask/<set>/<qid>, #leaderboard, #graph, #method ----------
function setHash() { history.replaceState(null, "", `#ask/${state.set}/${state.q}`); }
function route() {
  const [tab, a, b] = (location.hash.slice(1) || "ask").split("/");
  const name = ["ask", "leaderboard", "graph", "method"].includes(tab) ? tab : "ask";
  if (name === "ask" && DATA[a] && DATA[a].questions.some((q) => q.id === b)) { state.set = a; state.q = b; state.text = ""; state.fillQ(); }
  for (const x of document.querySelectorAll("nav .tab")) x.classList.toggle("on", x.dataset.tab === name);
  for (const s of document.querySelectorAll(".panel")) s.classList.toggle("hidden", s.id !== `tab-${name}`);
  if (name === "ask") drawAsk();
  if (name === "graph") drawGraph($("#g-set").value);
}

initAsk();
initGraph();
boards();
addEventListener("hashchange", route);
route();
