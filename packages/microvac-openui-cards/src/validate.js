// @ts-check
/**
 * Server checks of the `openui-cards` plugin: a card body is parsed with
 * `@openuidev/lang-core` against the card library and walked with the same
 * prop schemas; an answer is checked against the card's buttons and fields.
 * Errors are short sentences the agent reads to fix its card and retry.
 */
import { createParser } from "@openuidev/lang-core";
import { z } from "zod";
import { BUTTON_COMPONENT, FIELD_COMPONENTS, ROOT, componentSpecs, createCardLibrary } from "./library.js";

/** Same cap as the core (`PLUGIN_CARD_MAX_BYTES`): 64 KB of source. */
export const MAX_BODY_BYTES = 64 * 1024;
const MAX_ERRORS = 20;
const MAX_TEXT_ANSWER = 10_000;

/**
 * @typedef {{ component: (typeof FIELD_COMPONENTS)[number], name: string, label: string, props: Record<string, any> }} CardField
 * @typedef {{ id: string, label: string }} CardButton
 * @typedef {{ ok: true, buttons: CardButton[], fields: CardField[] } | { ok: false, errors: string[] }} CardCheck
 * @typedef {{ ok: true, summary: string } | { ok: false, errors: string[] }} AnswerCheck
 */

/** @type {import("@openuidev/lang-core").Parser | undefined} */
let parser;
function getParser() {
  parser ??= createParser(createCardLibrary().toJSONSchema(), ROOT);
  return parser;
}

/** Prop schemas for the walk: a child is checked as a node of the right component. */
const nodeSchemas = Object.fromEntries(
  Object.entries(
    componentSpecs((componentName) =>
      z.looseObject({ type: z.literal("element"), typeName: z.literal(componentName) }),
    ),
  ).map(([componentName, spec]) => [componentName, spec().props]),
);

const HTML_TAG = /<\/?[A-Za-z][\w-]*(\s[^<>]*)?\/?>/;
const MARKDOWN_IMAGE = /!\[[^\]]*\]\(/;

/** @param {unknown} value */
function isElement(value) {
  return typeof value === "object" && value !== null && /** @type {{ type?: unknown }} */ (value).type === "element";
}

/**
 * @param {unknown} value
 * @param {readonly PropertyKey[]} path
 * @returns {any}
 */
function valueAt(value, path) {
  return path.reduce((current, key) => (current == null ? undefined : /** @type {any} */ (current)[key]), value);
}

/** @param {readonly PropertyKey[]} path */
function formatPath(path) {
  return path.length ? path.map(String).join(".") : "props";
}

/**
 * Parses and checks a card body.
 * @param {string} body
 * @returns {CardCheck}
 */
export function checkCard(body) {
  if (Buffer.byteLength(body, "utf8") > MAX_BODY_BYTES) {
    return { ok: false, errors: [`The card exceeds ${MAX_BODY_BYTES} bytes of source.`] };
  }
  const result = getParser().parse(body);
  /** @type {string[]} */
  const errors = [];
  for (const error of result.meta.errors) {
    if (error.severity === "warning") continue;
    errors.push(error.statementId ? `${error.statementId}: ${error.message}` : error.message);
  }
  if (result.meta.incomplete) errors.push("The program is incomplete (an unclosed bracket or string).");
  for (const missing of result.meta.unresolved) errors.push(`${missing} is used but never defined.`);
  if (Object.keys(result.stateDeclarations).length > 0 || result.queryStatements.length > 0 || result.mutationStatements.length > 0) {
    errors.push("A card holds no $variables, Query or Mutation: its state is local and it calls nothing.");
  }
  if (!result.root || result.root.typeName !== ROOT) {
    errors.push(`The program needs \`root = ${ROOT}([...])\`.`);
  }

  /** @type {CardButton[]} */
  const buttons = [];
  /** @type {CardField[]} */
  const fields = [];
  /** @param {any} node */
  const walk = (node) => {
    if (!isElement(node)) return;
    const where = node.statementId ?? node.componentId ?? node.typeName;
    if (node.hasDynamicProps) {
      errors.push(`${where}: ${node.typeName} takes literal values only (no $variables, @functions or references to Query).`);
    }
    const schema = nodeSchemas[node.typeName];
    if (schema) {
      // `null` skips an optional positional argument.
      const props = Object.fromEntries(Object.entries(node.props ?? {}).filter(([, value]) => value !== null));
      const parsed = schema.safeParse(props);
      if (!parsed.success) {
        for (const issue of parsed.error.issues) {
          const misplaced = issue.code === "invalid_union" ? valueAt(props, issue.path) : undefined;
          errors.push(
            isElement(misplaced)
              ? `${where}: ${node.typeName} cannot hold ${misplaced.typeName} (${formatPath(issue.path)}).`
              : `${where}: ${node.typeName} ${formatPath(issue.path)}: ${issue.message}`,
          );
        }
      }
    }
    for (const [key, value] of Object.entries(node.props ?? {})) {
      const texts = typeof value === "string" ? [value] : Array.isArray(value) ? value.filter((item) => typeof item === "string") : [];
      for (const text of texts) {
        if (HTML_TAG.test(text)) errors.push(`${where}: ${node.typeName} ${key}: raw HTML is not drawn; write Markdown.`);
        else if (MARKDOWN_IMAGE.test(text)) errors.push(`${where}: ${node.typeName} ${key}: images are not allowed.`);
      }
    }
    if (node.typeName === BUTTON_COMPONENT && typeof node.props.id === "string") {
      buttons.push({ id: node.props.id, label: String(node.props.label ?? node.props.id) });
    }
    if (/** @type {readonly string[]} */ (FIELD_COMPONENTS).includes(node.typeName) && typeof node.props.name === "string") {
      fields.push({ component: node.typeName, name: node.props.name, label: String(node.props.label ?? node.props.name), props: node.props });
    }
    if ((node.typeName === "BarChart" || node.typeName === "LineChart") && Array.isArray(node.props.labels)) {
      for (const series of node.props.series ?? []) {
        if (isElement(series) && Array.isArray(series.props.values) && series.props.values.length !== node.props.labels.length) {
          errors.push(
            `${where}: series "${series.props.name}" has ${series.props.values.length} values for ${node.props.labels.length} labels.`,
          );
        }
      }
    }
    for (const value of Object.values(node.props ?? {})) {
      if (Array.isArray(value)) value.forEach(walk);
      else walk(value);
    }
  };
  walk(result.root);

  const duplicate = (/** @type {string[]} */ names) => names.filter((value, index) => names.indexOf(value) !== index);
  for (const id of new Set(duplicate(buttons.map((button) => button.id)))) errors.push(`Two buttons have the id "${id}".`);
  for (const name of new Set(duplicate(fields.map((field) => field.name)))) errors.push(`Two fields have the name "${name}".`);
  if (buttons.length === 0 && fields.length > 0) {
    errors.push("The card has fields but no Button: add an Actions row so the human can send the answer.");
  }

  if (errors.length > 0) {
    const shown = [...new Set(errors)];
    return {
      ok: false,
      errors: shown.length > MAX_ERRORS ? [...shown.slice(0, MAX_ERRORS), `…and ${shown.length - MAX_ERRORS} more.`] : shown,
    };
  }
  return { ok: true, buttons, fields };
}

/** @param {unknown} value */
function isEmpty(value) {
  return value === undefined || value === null || value === "" || (Array.isArray(value) && value.length === 0);
}

/**
 * The error for one field value, or null when it fits the field.
 * @param {CardField} field
 * @param {unknown} value
 * @returns {string | null}
 */
function fieldValueError(field, value) {
  const { props } = field;
  switch (field.component) {
    case "Choice":
      return typeof value === "string" && props.options.includes(value) ? null : `${field.name} must be one of its options.`;
    case "Checkboxes":
      return Array.isArray(value) && value.every((item) => props.options.includes(item)) && new Set(value).size === value.length
        ? null
        : `${field.name} must list some of its options, once each.`;
    case "TextField":
      return typeof value === "string" && value.length <= MAX_TEXT_ANSWER ? null : `${field.name} must be a text of ${MAX_TEXT_ANSWER} characters at most.`;
    case "NumberField":
      if (typeof value !== "number" || !Number.isFinite(value)) return `${field.name} must be a number.`;
      if (typeof props.min === "number" && value < props.min) return `${field.name} must be at least ${props.min}.`;
      if (typeof props.max === "number" && value > props.max) return `${field.name} must be at most ${props.max}.`;
      return null;
    default:
      return `${field.name} is not a field.`;
  }
}

/** @param {unknown} value */
function formatValue(value) {
  return Array.isArray(value) ? value.join(", ") : String(value);
}

/**
 * Checks an answer against the card's buttons and fields, and writes its
 * readable summary: « Option B · budget = 300 ».
 * @param {string} body
 * @param {{ actionId: string | null, values: Record<string, unknown>, note?: string | null }} response
 * @returns {AnswerCheck}
 */
export function checkAnswer(body, response) {
  const card = checkCard(body);
  if (!card.ok) return { ok: false, errors: ["The stored card no longer parses.", ...card.errors] };
  const button = card.buttons.find((candidate) => candidate.id === response.actionId);
  if (!button) return { ok: false, errors: [`actionId must be one of: ${card.buttons.map((candidate) => candidate.id).join(", ")}.`] };
  /** @type {string[]} */
  const errors = [];
  const byName = new Map(card.fields.map((field) => [field.name, field]));
  for (const [name, value] of Object.entries(response.values)) {
    const field = byName.get(name);
    if (!field) errors.push(`${name} is not a field of this card.`);
    else if (!isEmpty(value)) {
      const error = fieldValueError(field, value);
      if (error) errors.push(error);
    }
  }
  for (const field of card.fields) {
    if (field.props.required === true && isEmpty(response.values[field.name])) errors.push(`${field.name} is required.`);
  }
  if (errors.length > 0) return { ok: false, errors };
  const parts = [
    button.label,
    ...card.fields
      .filter((field) => !isEmpty(response.values[field.name]))
      .map((field) => `${field.name} = ${formatValue(response.values[field.name])}`),
  ];
  const note = response.note?.trim();
  return { ok: true, summary: note ? `${parts.join(" · ")}\n\n${note}` : parts.join(" · ") };
}
