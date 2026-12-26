// Measures the frozen functions in lines, not only in number (README.md, "Measure the debt").
// It reports and blocks nobody. Usage: pnpm check:debt [git ref to compare with]
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ESLint } from "eslint";
import tseslint from "typescript-eslint";

const here = dirname(fileURLToPath(import.meta.url));
const SOURCES = ["server/src", "ui/src"];
const LONG = "max-lines-per-function";
const COMPLEX = "sonarjs/cognitive-complexity";

/** Lines that hold code: like max-lines-per-function, blank and comment lines do not count. */
function codeLines(code, tokens) {
  const text = code.split(/\r\n|[\r\n\u2028\u2029]/u);
  const lines = new Set();
  for (const { loc } of tokens)
    for (let line = loc.start.line; line <= loc.end.line; line++) if (text[line - 1].trim()) lines.add(line);
  return lines;
}

function findFunctions(ast, visitorKeys) {
  const found = [];
  const visit = (node, parent) => {
    if (/^(FunctionDeclaration|FunctionExpression|ArrowFunctionExpression)$/.test(node.type)) {
      // The name of a method is on its parent node.
      const method = parent.value === node && (parent.type === "MethodDefinition" || parent.method || /^[gs]et$/.test(parent.kind));
      found.push({ node, loc: (method ? parent : node).loc });
    }
    for (const key of visitorKeys[node.type] ?? [])
      for (const child of [node[key]].flat()) if (child) visit(child, node);
  };
  visit(ast, {});
  return found;
}

/** ESLint reports the head of a function. The end of the head is inside the function that it names. */
function functionAt(functions, { endLine, endColumn }) {
  const before = (a, b) => a.line < b.line || (a.line === b.line && a.column <= b.column);
  const head = { line: endLine, column: endColumn - 1 };
  const around = functions.filter(({ node }) => before(node.loc.start, head) && before(head, node.loc.end));
  if (!around.length) throw new Error(`No function at line ${endLine}`);
  return around.reduce((a, b) => (b.node.range[0] >= a.node.range[0] ? b : a));
}

/** Count and lines of the functions that each rule reports. A line inside two of them counts once. */
export function measureFile(code, filePath, messages) {
  const { ast, visitorKeys } = tseslint.parser.parseForESLint(code, { filePath, range: true, loc: true, tokens: true, comment: true, ecmaFeatures: { jsx: filePath.endsWith("x") } });
  const lines = codeLines(code, ast.tokens);
  const functions = findFunctions(ast, visitorKeys);
  const measure = (rule) => {
    const reported = messages.filter((m) => m.ruleId === rule);
    const covered = new Set();
    for (const message of reported) {
      const { loc } = functionAt(functions, message);
      for (let line = loc.start.line; line <= loc.end.line; line++) if (lines.has(line)) covered.add(line);
    }
    return { count: reported.length, lines: covered.size };
  };
  return { long: measure(LONG), complex: measure(COMPLEX), code: lines.size };
}

async function measureTree(cwd) {
  const eslint = new ESLint({ cwd, overrideConfigFile: join(here, "eslint.config.mjs"), allowInlineConfig: false, concurrency: 4 });
  const total = { long: { count: 0, lines: 0 }, complex: { count: 0, lines: 0 }, code: 0 };
  for (const { filePath, messages } of await eslint.lintFiles(SOURCES)) {
    const fatal = messages.find((m) => m.fatal);
    if (fatal) throw new Error(`${filePath}: ${fatal.message}`);
    const file = measureFile(readFileSync(filePath, "utf8"), filePath, messages);
    for (const kind of ["long", "complex"])
      for (const unit of ["count", "lines"]) total[kind][unit] += file[kind][unit];
    total.code += file.code;
  }
  return total;
}

async function measureRef(root, ref) {
  const dir = mkdtempSync(join(tmpdir(), "microvac-debt-"));
  try {
    const archive = join(dir, "source.tar");
    execFileSync("git", ["archive", "-o", archive, ref, ...SOURCES], { cwd: root });
    execFileSync("tar", ["-xf", archive, "-C", dir]);
    return await measureTree(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function table(before, after) {
  const number = (value) => value.toLocaleString("en-US");
  const share = (lines, { code }) => `${number(lines)} (${((100 * lines) / code).toFixed(1)}%)`;
  const rows = [
    ["Functions too long", (d) => d.long.count],
    ["Lines in these functions", (d) => d.long.lines, share],
    ["Functions too complex", (d) => d.complex.count],
    ["Lines in these functions", (d) => d.complex.lines, share],
    ["All lines of code", (d) => d.code],
  ];
  const head = before ? ["Debt", "Before", "After", "Change"] : ["Debt", "Now"];
  const body = rows.map(([label, read, show = number]) => {
    if (!before) return [label, show(read(after), after)];
    const change = read(after) - read(before);
    return [label, show(read(before), before), show(read(after), after), `${change > 0 ? "+" : ""}${number(change)}`];
  });
  return [head, head.map(() => "---"), ...body].map((cells) => `| ${cells.join(" | ")} |`).join("\n");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = join(here, "../..");
  const ref = process.argv[2];
  const before = ref && (await measureRef(root, ref));
  console.log(table(before, await measureTree(root)));
}
