# Quality gates

`pnpm check` runs the blocking rules. Run it before you say that a change is done. The pre-push hook and CI run the same command.

| Tool | What it checks | Configuration |
|---|---|---|
| dependency-cruiser | Which file may import which file | `dependency-cruiser.cjs` |
| ESLint, `eslint-plugin-sonarjs` | Code rules | `eslint.config.mjs` |
| jscpd | Duplicated code (analysis only) | `jscpd.json` |
| Semgrep | Security, on new code (CI only) | `.github/workflows/quality-release.yml` |

`quality.test.mjs` proves that each blocking rule fails on a violation. Add a case when you add a blocking rule.

Install the pre-push hook with `pnpm check:hook`. Git shares hooks between the worktrees of a clone.

The tools are installed here, apart from the workspace, because typescript-eslint does not support TypeScript 7 yet.

## Life of a rule

1. **Analysis.** Add the rule as `warn`, in `eslint.config.mjs` or `dependency-cruiser.analysis.cjs`. `pnpm check:analysis` lists the problems. Nobody is blocked.
2. **Proposal.** Give the number of problems and of false alarms. Antoine decides.
3. **Blocking.** Set the rule to `error`, or move it to `dependency-cruiser.cjs`. Freeze the old problems first: `eslint --suppress-rule <rule>` (see "Frozen problems") or `depcruise --baseline`. New problems then fail the check.

Every message says why the rule exists and how to correct the code.

## Frozen problems

`eslint-suppressions.json` holds the number of old problems for each file and each rule. ESLint writes this file. Do not add a problem to it.

- **A check fails on a file with frozen problems.** ESLint shows all the problems of that file and rule, old and new. Correct the one that you added.
- **You corrected a problem.** The check fails until the count is correct. Run `pnpm --dir tools/quality run prune` and commit the file. The counts only go down.
- **You move or rename a file.** Move its entry to the new path in the same PR. Do not increase a count.
- **You merge `rc` and get a conflict in this file.** Keep the lower count of each entry, then run the prune command.

The count does not see a function that was already too long and that becomes longer. Do not make it worse. `pnpm check:debt` shows it (see "Measure the debt").

To see all the problems, frozen or not, run `pnpm check:analysis`.

In a PR, CI compares the counts with the base (`suppressions-not-raised.jq`). If a count of a file or the total of a rule increases, the PR waits for the approval of Antoine, as for an exception. A PR that only decreases or moves counts does not wait.

## Measure the debt

`pnpm check:debt origin/rc` compares your files with `origin/rc`. Without a reference, it measures your files only. It blocks nobody.

It gives the number of functions that are too long or too complex, and the number of lines in them. The number of functions almost does not change when a very large function becomes smaller. The number of lines does. Give both when you report a cleanup.

- Blank lines and comments do not count, as in the rule.
- A line in two nested functions counts once.
- A function can be too long and too complex. Do not add the two numbers of lines.

## Exceptions

Correct the code first. If the rule is wrong for a file, ask Antoine **before** you change a rule or an exception:

1. Ask in the discussion where you do the work. On a Microvac task, post a `request_confirmation` decision card. In a chat, ask the question there.
2. Give the rule, the file, the reason, and what the correction of the code would cost.
3. Wait for the answer. No answer is not an approval. If the answer is no, correct the code.
4. After a yes, make the change and put the link to the decision in the PR.

An exception is an entry in `exceptions.json`:

```json
[{ "rule": "max-lines", "files": ["server/src/example.ts"], "reason": "Why the rule is wrong here" }]
```

`eslint-disable` comments have no effect. For an import rule, add the file to the `pathNot` of the rule with a comment. A PR that changes a rule or an exception waits for the approval of Antoine in the `quality-exception` environment. An agent must not approve it.
