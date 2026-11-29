# Tangle

A rule-based GraphRAG-style retrieval pipeline with no language model: an entity graph, Louvain communities, extractive community reports, and three ways to pick context for a question, scored against gold. Zero runtime dependencies, runs in the browser.

**Live:** https://aditya2375.github.io/tangle/

![status](https://github.com/Aditya2375/tangle/actions/workflows/ci.yml/badge.svg)

## What this is

[GraphRAG](https://github.com/microsoft/graphrag) (MIT, Microsoft) indexes a corpus by having a language model extract entities and relations, clusters the graph into communities, has the model write a report per community, and answers either from the neighbourhood of named entities ("local") or from the community reports ("global"). This repo builds the structural half of that with plain rules, so you can see what the graph and the communities buy you, separate from the model.

**There is no language model here, and nothing generates an answer.** The output of every method is a list of six passages, and the score is whether the right passages are in it. That says nothing about answer quality.

Pipeline:

- **Entities**: runs of capitalised words, an alias map for one-word mentions, a small list of rules for sentence-initial words.
- **Graph**: entities co-occurring in a sentence get weight 2, in a passage only weight 1.
- **Communities**: Louvain with a fixed node order (deterministic).
- **Community report**: the member list plus the passages assigned to the community. Extractive, not written.
- **Selectors**: BM25; graph-local (link question entities, spread over two hops, boost bridging entities, add BM25); community-global (rank reports, round-robin passages); and an auto router between the last two.

## Run it

Needs Node 20 or newer. No install step for the engine or the tests.

```bash
git clone https://github.com/Aditya2375/tangle && cd tangle
make test            # unit, parity locks, static checks
make serve           # http://localhost:8000
npm ci --ignore-scripts && npx playwright install chromium && make browser-test   # optional browser E2E
```

## Results

Score per question: evidence recall (share of gold passages among the six selected) for local and multi-hop questions, theme coverage for global ones. Class means, from `make test` output.

| Corpus | Method | local | multi-hop | global | macro |
|---|---|---|---|---|---|
| Dev (22 questions) | BM25 | 95.8% | 81.3% | 79.2% | 85.4% |
| | Graph-local | 95.8% | 68.8% | 79.2% | 81.3% |
| | Community-global | 29.2% | 25.0% | **84.7%** | 46.3% |
| | Auto router | 83.3% | 50.0% | **84.7%** | 72.7% |
| Noisy (same questions, damaged corpus) | BM25 | 79.2% | 81.3% | 75.0% | 78.5% |
| | Graph-local | 79.2% | 62.5% | 80.6% | 74.1% |
| | Community-global | 37.5% | 37.5% | **81.9%** | 52.3% |
| | Auto router | 66.7% | 50.0% | **81.9%** | 66.2% |
| Held-out (19 questions) | BM25 | 100% | 100% | 87.5% | 95.8% |
| | Graph-local | 100% | 100% | 87.5% | 95.8% |
| | Community-global | 43.8% | 50.0% | **100%** | 64.6% |
| | Auto router | 87.5% | 71.4% | **100%** | 86.3% |

What this says, no more:

- Selecting by community beats BM25 on global questions in all three corpora: by 5.6 points on dev, 6.9 on noisy and 12.5 on held-out. These are 6, 6 and 4 questions, so one question is 17 to 25 points of a class mean. Treat it as a direction, not an effect size.
- The cost is precision. Share of selected passages that are on a gold theme, community vs BM25: dev 88.9% vs 80.6%, noisy 69.4% vs 83.3%, held-out 75.0% vs 83.3%. Community selection covers more themes but pulls in more off-theme passages on two of three corpora.
- On local and multi-hop questions plain BM25 is as good as graph-local or better, and the auto router loses points because it sends some of these questions to the community selector. On these small corpora, where the questions name their entities, the graph adds nothing over BM25.
- Graph-local also beats BM25 on global questions in the noisy corpus (80.6% against 75.0%), and ties it on the other two. One question again.
- Extraction on the dev corpus: precision 95.7%, recall 99.1% against hand-annotated gold entities (111 correct, 5 spurious, 1 missed).
- Community structure: modularity 0.270 on dev, 0.556 on the noisy copy, 0.345 held-out. Passage-level theme purity is 63%, 50% and 64%. The communities are real but only partly line up with the hand-labelled themes.
- Damage to the corpus (typos make 60 entities out of 27) hurts local questions most, and the graph does not recover what BM25 loses.

## Failures kept on purpose

- Dev multi-hop questions m02 and m04: graph-local finds one of the two gold passages where BM25 finds both. The questions describe entities ("the contractor who repaired the bridge") instead of naming them, so there is nothing to link.
- Dev local question l03: the router sends it to the community selector because it names no known entity.
- Entity errors: plural nouns at sentence start (Farmers, Parents, Stallholders, Passengers) are read as entities, and "Hale" is ambiguous between a person and a firm.
- Each of these is locked in `tests/parity.mjs`, so a change that fixes or breaks one has to say so.

## Method in one screen

See the Method tab on the site. When a question names no known entity, graph-local seeds from the entities of the top two BM25 passages. Constants are in `CFG` at the top of `docs/core.js`.

## Process notes

- The dev set was written before the engine, then used to debug and tune it. A bug in the community aggregation (everything collapsed into one community) was found and fixed this way. It is not an unbiased test.
- The BM25 weight inside graph-local was tried at 0.5, 1 and 2 on dev and 2 was kept. A hub-damping term and a bridge-bonus term were tried and removed because they lowered the dev score. A shared-neighbour bridge ranking did not help either.
- The held-out corpus and questions were written after `docs/core.js` was frozen and scored once. They are still hand-written by the same author, in the same style, about a fictional place.
- Every corpus is invented. Nothing here uses real news, personal data or a model.

## Layout

```
docs/        site: index.html, app.js, core.js (the engine), data.js (generated), style.css
data/        corpus.json, questions.json (dev), noisy-corpus.json (generated), heldout-*.json
scripts/     make-noisy.mjs (seeded damage), gen-data.mjs (bundles data into docs/data.js)
tests/       unit.mjs, parity.mjs, web.mjs, browser.mjs
```

## License

MIT, see `LICENSE`. Inspired by Microsoft GraphRAG (MIT, Copyright Microsoft Corporation). Tangle uses none of its code or models.
