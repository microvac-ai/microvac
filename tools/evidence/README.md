# Evidence: a behaviour before and after a change

This tool runs the same cases on two commits and shows what changed (ADR 0046). It compares the changes with the announced ones and lists the surprises. CI runs it on every pull request.

```sh
node tools/evidence/evidence.mjs --cases tools/evidence/cases/budget-rules.json \
  --base 22ce445e14^ --head 22ce445e14 [--announced announced.json] [--json evidence.json]
```

It needs the history of both commits and `pnpm install`. It does not build anything and does not move your working tree. Uncommitted changes are not visible to it.

| File | What it does |
|---|---|
| `cases.mjs` | Reads the case file and the announcement, and refuses a wrong one |
| `versions.mjs`, `runner.mjs` | Extract a commit, compile the function with its imports, run it in its own process |
| `compare.mjs` | Compares the results and finds the surprises (pure) |
| `draw.mjs` | Makes the text from the JSON (pure) |
| `ci.mjs` | Runs all the cases on a pull request and writes the check run |

## On a pull request

`ci.mjs` runs all the files of `cases/` and writes the check run **business rules, before and after**. It covers the budgets and the rules that a refactor moved. It never blocks a merge.

- **Green:** nothing changed, or every change was announced.
- **Grey:** a surprise, a rule that was not compared, or a changed file of `server/src/modules/*/domain` that no case covers.

Announce the changes in the description, before you push: CI reads the description at the push.

````markdown
```evidence
[{ "id": "one-alert", "text": "No warning after a stop.", "behaviour": "stop-and-warning", "where": { "hard stop": ["on"] } }]
```
````

A refactor announces nothing, so each change is a surprise. A new file in `cases/` is used without other work. The `id` of a behaviour is unique in all the files.

## Case file

A case file holds the inputs and the drawing. It **never holds a result**: an unknown key such as `expected` is an error. The author of the code does not choose the cases.

```json
{
  "version": 1,
  "title": "Budget rules",
  "behaviours": [{
    "id": "status",
    "title": "Status of a budget",
    "modules": ["server/src/modules/budgets/domain/policy.ts"],
    "functions": ["budgetStatusFromObserved"],
    "axes": [
      { "name": "limit", "values": [{ "label": "10 USD", "value": 1000 }, { "label": "none", "value": 0 }] },
      { "name": "spend", "values": [{ "label": "0 %", "value": "0" }, { "label": "100 %", "value": "1000" }] }
    ],
    "args": [{ "$axis": "spend" }, { "$axis": "limit" }, 80],
    "draw": { "as": "symbols", "along": "spend" }
  }]
}
```

- `modules`: the path of the file. If the file moved, give both paths: each version uses the first path that it has.
- `functions`: functions of this file, exported or not. Several functions receive the same arguments, and their results are shown together.
- `axes` and `args`: the tool runs every combination of the values. Put the values of an axis in their natural order. Instead, `cases` gives a list of `{ "label", "args" }`.
- `draw.as`: `symbols` (one character for each case, along one axis), `curve` (a number along one axis) or `table`. `legend` is optional: it gives a character and a meaning to a result.
- `now`: the date that the code sees. The default is 2026-01-15.
- Values that JSON does not have: `{"$date": "2026-01-01"}`, `{"$bigint": "12"}`, `{"$number": "NaN"}`, `{"$undefined": true}`, `{"$set": []}`, `{"$map": [["key", 1]]}`.

The repository is public. Do not put private data in a case.

## Announcement

```json
{
  "version": 1,
  "source": "fix(budgets): do not warn when unpriced usage already stops the work",
  "changes": [{ "id": "one-alert", "text": "No warning after a stop.", "behaviour": "stop-and-warning", "where": { "hard stop": ["on"] } }]
}
```

`where` names the cases that must change. Without it, all the cases of the behaviour are announced, so a surprise is hidden more easily. If no case can show the change, write `"behaviour": null`: the evidence then says "not checked".

## Result

- **Line to read:** neighbour cases with the same change are one group. Four cases from 80 % to 95 % are one line.
- **Surprise:** a change that nobody announced, or an announced change that does not appear.
- **Not compared:** one version did not run, or gives an error for every case (its arguments are probably different). The reason is always given. It is never "no change".
- **Warning:** cases that give an error in both versions. Their inputs are probably wrong.

The JSON has `"format": "microvac-evidence"` and `"version": 1`. Increase the version when a reader of the old format would fail.

## Limits

- The arguments of the function must be data. A callback, a database or a screen is not possible.
- The comparison sees **which** cases change, not if the new result is the announced one. A person judges that.
- `import.meta.env` of Vite is empty.
- If a file does not load alone, the tool tries again without the imports that the functions do not use. The JSON then says `"onlyUsedImports": true`.
- Packages that are not in the workspace come from the current install, for both versions.
- The process has no secret in its environment and cannot write files. Node 24 cannot block the network.
