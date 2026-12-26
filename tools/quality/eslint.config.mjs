// Code rules. "error" blocks, "warn" is in analysis: it reports and blocks nobody.
// Inline eslint-disable comments are ignored: declare exceptions in exceptions.json.
import { readFileSync } from "node:fs";
import checkFile from "eslint-plugin-check-file";
import sonarjs from "eslint-plugin-sonarjs";
import tseslint from "typescript-eslint";

const exceptions = JSON.parse(readFileSync(new URL("./exceptions.json", import.meta.url), "utf8"));

const AGENTS = "/^(agents|agentsTable)$/";
const LIFECYCLE_FIELDS =
  "/^(pauseReason|pausedAt|lifecycleState|lifecycleVersion|lifecycleError|lifecycleOperation|lifecycleRequiredPluginIds|lifecycleHolds|adapterType|adapterConfig|runtimeConfig|defaultEnvironmentId)$/";
const UPDATE_SET = `CallExpression[callee.property.name="set"][callee.object.callee.property.name="update"][callee.object.arguments.0.name=${AGENTS}]`;
const STATUS = ':has(Property[key.name="status"])';
const READY =
  ':has(CallExpression[callee.name="eq"][arguments.0.property.name="lifecycleState"][arguments.1.value="ready"])';
const LIFECYCLE_WHY =
  "Why: agent-lifecycle keeps the state, the verification and the audit of an agent consistent.";

const agentLifecycleWrites = (fields = LIFECYCLE_FIELDS) => [
  {
    selector: `ImportSpecifier[imported.name="agents"]:not([local.name=${AGENTS}])`,
    message: "Why: the lifecycle rules find the table by its name. Fix: import it as agents or agentsTable.",
  },
  {
    selector: `CallExpression[callee.property.name=/^(insert|delete)$/][arguments.0.name=${AGENTS}]`,
    message: `${LIFECYCLE_WHY} Fix: create or delete the agent with the commands of modules/agent-lifecycle/index.ts.`,
  },
  {
    selector: `${UPDATE_SET} Property[key.name=${fields}]`,
    message: `${LIFECYCLE_WHY} Fix: change this field with the commands of modules/agent-lifecycle/index.ts.`,
  },
  {
    selector: `CallExpression[callee.property.name="where"][callee.object.callee.property.name="set"][callee.object.callee.object.callee.property.name="update"][callee.object.callee.object.arguments.0.name=${AGENTS}]${STATUS}:not(${READY})`,
    message: 'Why: an agent that is not ready must not change execution status. Fix: add eq(agents.lifecycleState, "ready") to the where clause.',
  },
  {
    selector: `:not(MemberExpression[property.name="where"]) > ${UPDATE_SET}${STATUS}`,
    message: 'Why: an agent that is not ready must not change execution status. Fix: add a where clause with eq(agents.lifecycleState, "ready").',
  },
];

export default [
  { ignores: ["**/node_modules/**", "**/dist/**", "**/*.d.ts", "**/*.{test,spec}.{ts,tsx}", "**/__tests__/**"] },
  { linterOptions: { reportUnusedDisableDirectives: "off" } },
  {
    files: ["**/*.{ts,tsx}"],
    languageOptions: { parser: tseslint.parser },
    plugins: { sonarjs, "check-file": checkFile },
  },
  {
    files: ["server/src/**/*.ts", "server/scripts/**/*.ts", "cli/src/**/*.ts", "packages/db/src/**/*.ts"],
    ignores: ["server/src/modules/agent-lifecycle/**"],
    rules: { "no-restricted-syntax": ["error", ...agentLifecycleWrites()] },
  },
  {
    // The offline seed copy disables timers before any server can verify or run an agent.
    files: ["cli/src/commands/worktree.ts"],
    rules: {
      "no-restricted-syntax": ["error", ...agentLifecycleWrites(LIFECYCLE_FIELDS.replace("|runtimeConfig", ""))],
    },
  },
  {
    files: ["server/src/**/*.ts", "ui/src/**/*.{ts,tsx}"],
    rules: {
      "sonarjs/cognitive-complexity": ["error", 15],
      "max-lines-per-function": ["error", { max: 100, skipBlankLines: true, skipComments: true }],
      "max-lines": ["error", { max: 500, skipBlankLines: true, skipComments: true }],
    },
  },
  {
    files: ["server/src/services/*.ts"],
    rules: {
      "check-file/filename-blocklist": [
        "error",
        { "**/server/src/services/*.ts": "" },
        {
          errorMessage:
            "Why: services/ is a flat list where nobody finds the owner of a rule. Fix: put new code in server/src/modules/<feature>/ (see its README).",
        },
      ],
    },
  },
  ...exceptions.map(({ rule, files }) => ({ files, rules: { [rule]: "off" } })),
];
