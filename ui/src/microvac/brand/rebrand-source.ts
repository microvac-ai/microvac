import { parseSync } from "vite";

/** The upstream product name that Microvac replaces in user-facing text. */
export const UPSTREAM_PRODUCT_NAME = "Paperclip";

// Whole word, exact case, and not part of a URL, path, package scope or
// compound identifier ("github.com/Paperclip", "@Paperclip", "PaperclipAI").
const PRODUCT_NAME_PATTERN = /(?<![\w./@:-])Paperclip(?![\w/@-])/g;

const EQUALITY_OPERATORS = new Set(["===", "!==", "==", "!="]);

const KEY_OWNERS = new Set([
  "Property",
  "PropertyDefinition",
  "MethodDefinition",
  "AccessorProperty",
  "TSPropertySignature",
  "TSMethodSignature",
  "TSEnumMember",
]);

const MODULE_SOURCE_OWNERS = new Set([
  "ImportDeclaration",
  "ExportNamedDeclaration",
  "ExportAllDeclaration",
  "ImportExpression",
  "TSImportType",
  "TSExternalModuleReference",
]);

type AstNode = { type: string; start: number; end: number; [key: string]: unknown };
type TextRange = { start: number; end: number };

function isAstNode(value: unknown): value is AstNode {
  return typeof value === "object" && value !== null && typeof (value as AstNode).type === "string";
}

function langFor(fileName: string): "ts" | "tsx" | "js" | "jsx" {
  if (fileName.endsWith(".tsx")) return "tsx";
  if (fileName.endsWith(".jsx")) return "jsx";
  if (fileName.endsWith(".js") || fileName.endsWith(".mjs")) return "js";
  return "ts";
}

/**
 * A string is user-facing text unless the program uses it as a name or
 * compares it with a runtime value: module specifiers, property names,
 * literal types and equality/`case` operands keep the upstream spelling.
 */
function isUserFacingString(node: AstNode, parent: AstNode | undefined): boolean {
  if (!parent) return true;
  if (MODULE_SOURCE_OWNERS.has(parent.type)) return false;
  if (parent.type === "TSLiteralType") return false;
  if (parent.type === "SwitchCase" && parent.test === node) return false;
  if (parent.type === "BinaryExpression" && EQUALITY_OPERATORS.has(String(parent.operator))) return false;
  if (KEY_OWNERS.has(parent.type) && (parent.key === node || parent.id === node)) return false;
  if (parent.type === "MemberExpression" && parent.property === node) return false;
  if (parent.type === "CallExpression") {
    const callee = parent.callee;
    if (isAstNode(callee) && callee.type === "Identifier" && callee.name === "require") return false;
  }
  return true;
}

function collectTextRanges(program: AstNode): TextRange[] {
  const ranges: TextRange[] = [];
  const visit = (node: AstNode, parent: AstNode | undefined) => {
    if (node.type === "Literal" && typeof node.value === "string") {
      if (isUserFacingString(node, parent)) ranges.push({ start: node.start, end: node.end });
      return;
    }
    if (node.type === "TemplateElement" || node.type === "JSXText") {
      if (parent?.type !== "TSTemplateLiteralType") ranges.push({ start: node.start, end: node.end });
      return;
    }
    for (const [key, value] of Object.entries(node)) {
      if (key === "parent") continue;
      if (Array.isArray(value)) {
        for (const child of value) if (isAstNode(child)) visit(child, node);
      } else if (isAstNode(value)) {
        visit(value, node);
      }
    }
  };
  visit(program, undefined);
  return ranges.sort((a, b) => a.start - b.start);
}

/**
 * Replaces every match of `pattern` with `replacement` inside the user-facing
 * text of one module: string literals, the fixed parts of template literals
 * and JSX text. Code, identifiers, imports, object keys, comments and strings
 * compared with runtime values are left untouched. `needle` is a cheap
 * pre-check: modules that do not contain it are returned as is.
 */
export function rewriteUserFacingText(
  code: string,
  fileName: string,
  needle: string,
  pattern: RegExp,
  replacement: string,
): string {
  if (!code.includes(needle)) return code;
  const ranges = userFacingTextRanges(code, fileName);
  if (!ranges) return code;

  let result = "";
  let cursor = 0;
  for (const { start, end } of ranges) {
    const text = code.slice(start, end);
    if (!text.includes(needle)) continue;
    result += code.slice(cursor, start) + text.replace(pattern, replacement);
    cursor = end;
  }
  return result + code.slice(cursor);
}

/** User-facing text of one module that matches `pattern`, for audits and tests. */
export function findUserFacingText(code: string, fileName: string, pattern: RegExp): string[] {
  const ranges = userFacingTextRanges(code, fileName) ?? [];
  // `search` ignores the global flag and `lastIndex`, so one pattern serves every text.
  return ranges.map(({ start, end }) => code.slice(start, end)).filter((text) => text.search(pattern) !== -1);
}

function userFacingTextRanges(code: string, fileName: string): TextRange[] | null {
  const { program, errors } = parseSync(fileName, code, { lang: langFor(fileName) });
  if (errors.length > 0) return null;
  return collectTextRanges(program as unknown as AstNode);
}

/**
 * Replaces the upstream product name with `brand` inside string literals,
 * the fixed parts of template literals and JSX text of one module. Code,
 * identifiers, imports, object keys, comments and URLs are left untouched.
 */
export function rebrandSource(code: string, fileName: string, brand: string): string {
  if (brand === UPSTREAM_PRODUCT_NAME) return code;
  return rewriteUserFacingText(code, fileName, UPSTREAM_PRODUCT_NAME, PRODUCT_NAME_PATTERN, brand);
}
