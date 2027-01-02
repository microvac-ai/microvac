// Runs the cases of one behaviour in its own process: node runner.mjs <bundle> <request.json> <result.json>
import { readFileSync, writeFileSync } from "node:fs";
import { mock } from "node:test";
import { pathToFileURL } from "node:url";
import { read, write } from "./values.mjs";

const [bundle, requestFile, resultFile] = process.argv.slice(2);
const { functions, cases, now } = JSON.parse(readFileSync(requestFile, "utf8"));
// Both versions see the same clock.
mock.timers.enable({ apis: ["Date"], now: new Date(now) });

async function call(target, args) {
  try {
    return write(await target(...read(args)));
  } catch (error) {
    if (error?.code === "EVIDENCE_MISSING_PACKAGE") throw error;
    return { $threw: error instanceof Error ? error.message : String(error) };
  }
}

async function runAll(module) {
  const results = [];
  for (const args of cases) {
    if (functions.length === 1) results.push(await call(module[functions[0]], args));
    else {
      const result = {};
      for (const name of functions) result[name] = await call(module[name], args);
      results.push(result);
    }
  }
  return results;
}

async function main() {
  const module = await import(pathToFileURL(bundle).href);
  const wrong = functions.find((name) => typeof module[name] !== "function");
  if (wrong) return { status: "not_run", reason: `"${wrong}" is not a function.` };
  let results;
  try {
    results = await runAll(module);
  } catch (error) {
    return { status: "not_run", reason: error.message };
  }
  if (JSON.stringify(results) !== JSON.stringify(await runAll(module))) {
    return { status: "not_run", reason: "the same cases give other results the second time." };
  }
  return { status: "run", results };
}

const result = await main().catch((error) => ({ status: "not_run", reason: `the module does not load: ${error.message}` }));
writeFileSync(resultFile, JSON.stringify(result));
// An imported module can keep a timer or a connection open.
process.exit(0);
