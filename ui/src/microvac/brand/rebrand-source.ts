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
 * Replaces the upstream product name with `brand` inside string literals,
 * the fixed parts of template literals and JSX text of one module. Code,
 * identifiers, imports, object keys, comments and URLs are left untouched.
 */
export function rebrandSource(code: string, fileName: string, brand: string): string {
  if (!code.includes(UPSTREAM_PRODUCT_NAME) || brand === UPSTREAM_PRODUCT_NAME) return code;
  const { program, errors } = parseSync(fileName, code, { lang: langFor(fileName) });
  if (errors.length > 0) return code;
  const ranges = collectTextRanges(program as unknown as AstNode);

  let result = "";
  let cursor = 0;
  for (const { start, end } of ranges) {
    const text = code.slice(start, end);
    if (!text.includes(UPSTREAM_PRODUCT_NAME)) continue;
    result += code.slice(cursor, start) + text.replace(PRODUCT_NAME_PATTERN, brand);
    cursor = end;
  }
  return result + code.slice(cursor);
}
