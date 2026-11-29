# Grammar patterns

`grammar-patterns.json` is a copy of shimen's grammar list, `backend/shimen/data/grammar_patterns.json` in the shimen
repo, with each entry's `example` left out. The copy was taken at shimen commit 43185bf (2026-11-26), and shimen's
`docs/CONTRACTS.md` describes the list under "The grammar list".

Kavita reads the list as it is. The entries and stems the book reader skips live in `../grammar.ts`, so a refresh
replaces this file and nothing else. To refresh it from a shimen checkout:

```sh
jq --indent 1 'map(del(.example))' ../shimen/backend/shimen/data/grammar_patterns.json \
  > UI/Web/src/app/reader-shared/dictionary/grammar-data/grammar-patterns.json
```

Run it from the Kavita repo root with the shimen path adjusted, then update the commit named above and run the
dictionary specs. An entry's `id` never changes in shimen, so the skip lists keep pointing at the right entries.
