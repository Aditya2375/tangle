NODE ?= node

all: data test

# the noisy corpus is produced by a seeded script; data.js bundles every set for the browser
data/noisy-corpus.json: scripts/make-noisy.mjs data/corpus.json
	$(NODE) scripts/make-noisy.mjs

docs/data.js: data/corpus.json data/questions.json data/noisy-corpus.json data/heldout-corpus.json data/heldout-questions.json scripts/gen-data.mjs
	$(NODE) scripts/gen-data.mjs

data: docs/data.js

test: data
	$(NODE) tests/unit.mjs
	$(NODE) tests/parity.mjs
	$(NODE) tests/web.mjs

check-generated: data
	git diff --exit-code data docs/data.js

browser-test:
	$(NODE) tests/browser.mjs

serve:
	python3 -m http.server 8000 --directory docs

clean:
	rm -f docs/data.js

.PHONY: all data test check-generated browser-test serve clean
