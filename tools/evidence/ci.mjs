// Compares the business rules before and after a pull request, and shows the result on it (ADR 0046). See README.md.
import { execFileSync } from "node:child_process";
import { appendFileSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { drawEvidence } from "./draw.mjs";
import { collectEvidence } from "./evidence.mjs";

const CASES = join(dirname(fileURLToPath(import.meta.url)), "cases");
const RULES = /^server\/src\/modules\/[^/]+\/domain\/(?!.*\.test\.ts$).+\.ts$/;
const LONGEST_TEXT = 60_000; // GitHub refuses more than 65,535 characters.

/** All the case files as one, so that one announcement covers them. */
export function allCases(directory = CASES) {
  const files = readdirSync(directory).sort().map((name) => JSON.parse(readFileSync(join(directory, name), "utf8")));
  return { version: 1, title: "Business rules", behaviours: files.flatMap((file) => file.behaviours) };
}

/** The "evidence" block of a pull request holds the list of announced changes. Without it, nothing is announced. */
export function announcementOf({ title, body }) {
  const block = /^```evidence[ \t]*\r?\n([\s\S]*?)^```/m.exec(body ?? "")?.[1];
  if (block === undefined) return { version: 1, source: title, changes: [] };
  try {
    return { version: 1, source: title, changes: JSON.parse(block) };
  } catch (error) {
    throw new Error(`The "evidence" block is not valid JSON: ${error.message}`);
  }
}

/** What GitHub shows on the pull request. Only the behaviours that a person must read are drawn. */
export function checkOf(evidence, changedFiles, cases) {
  const { summary, behaviours } = evidence;
  const covered = new Set(cases.behaviours.flatMap(({ modules }) => modules));
  const withoutCase = changedFiles.filter((file) => RULES.test(file) && !covered.has(file));
  const toRead = behaviours.filter((one) => one.status !== "compared" || one.changedCases > 0 || one.surprises.length > 0);
  const incomplete = summary.notCompared > 0 || summary.notChecked.length > 0 || withoutCase.length > 0;
  const title = [
    summary.surprises > 0 && `${summary.surprises} surprise(s)`,
    summary.changedCases > 0 ? `${summary.changedCases} of ${summary.comparedCases} cases changed` : `no change in ${summary.comparedCases} cases`,
    incomplete && "not everything was compared",
  ].filter(Boolean).join(", ");
  const text = drawEvidence({ ...evidence, behaviours: toRead });
  return {
    conclusion: summary.surprises > 0 || incomplete ? "neutral" : "success",
    title,
    summary: [
      `Announced by: ${evidence.announcement.source}`,
      ...(withoutCase.length > 0 ? [`No case covers these changed rules: ${withoutCase.join(", ")}.`] : []),
      `Same result before and after: ${behaviours.length - toRead.length} of ${behaviours.length} behaviours.`,
    ].join("\n\n"),
    text: fenced(text.length > LONGEST_TEXT ? `${text.slice(0, LONGEST_TEXT)}\n(the rest is too long for GitHub)` : text),
  };
}

/** A longer fence than any fence in the text: a text of the pull request cannot leave the block. */
function fenced(text) {
  const longest = Math.max(2, ...[...text.matchAll(/`+/g)].map(([ticks]) => ticks.length));
  const fence = "`".repeat(longest + 1);
  return `${fence}text\n${text.trimEnd()}\n${fence}`;
}

async function compare(pullRequest) {
  const git = (...args) => execFileSync("git", args, { encoding: "utf8" });
  const cases = allCases();
  // GitHub checks out the merge commit. Its first parent is the base, without the work of other pull requests.
  const evidence = await collectEvidence({ base: "HEAD^1", head: "HEAD", caseFile: cases, announcement: announcementOf(pullRequest) });
  return checkOf(evidence, git("diff", "--name-only", "HEAD^1", "HEAD").trim().split("\n"), cases);
}

async function publish({ conclusion, title, summary, text }, sha) {
  const { GITHUB_API_URL, GITHUB_REPOSITORY, GITHUB_TOKEN } = process.env;
  const response = await fetch(`${GITHUB_API_URL}/repos/${GITHUB_REPOSITORY}/check-runs`, {
    method: "POST",
    headers: { authorization: `Bearer ${GITHUB_TOKEN}`, accept: "application/vnd.github+json" },
    body: JSON.stringify({ name: "business rules, before and after", head_sha: sha, status: "completed", conclusion, output: { title, summary, text } }),
  });
  // The token of a fork cannot write. The result is still in the summary of the run.
  if (!response.ok) console.log(`::warning::GitHub refused the check run (${response.status}). See the summary of this run.`);
}

async function main() {
  const { pull_request: pullRequest } = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, "utf8"));
  const check = await compare(pullRequest).catch((error) => ({
    conclusion: "neutral", title: "not compared", summary: "The comparison did not run. This does not mean that nothing changed.", text: fenced(error.message),
  }));
  console.log(`${check.title}\n\n${check.summary}\n\n${check.text}`);
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## Business rules: ${check.title}\n\n${check.summary}\n\n${check.text}\n`);
  await publish(check, pullRequest.head.sha);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
