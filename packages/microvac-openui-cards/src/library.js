// @ts-check
/**
 * The card library (V1) of the `openui-cards` plugin: the components an agent
 * may write in OpenUI Lang, with their props as Zod schemas. One definition
 * serves the three halves, so they never disagree:
 * - the server validates a body against it (`validate.js`);
 * - the client draws it with its renderers (`client.tsx`);
 * - the skill is generated from it (`scripts/generate-skill.mjs`).
 *
 * In a program, positional arguments follow the key order of each props object.
 */
import { createLibrary, defineComponent } from "@openuidev/lang-core";
import { z } from "zod";

/** The plugin key cards name in `payload.plugin`, and the card type. */
export const PLUGIN_KEY = "openui-cards";
export const CARD_TYPE = "openui";
export const ROOT = "Card";

/** Components whose value goes into the answer, by their `name`. */
export const FIELD_COMPONENTS = /** @type {const} */ (["Choice", "Checkboxes", "TextField", "NumberField"]);
export const BUTTON_COMPONENT = "Button";

/** Content components a Card, a Tab or a Fold may hold. */
const LEAVES = [
  "Text",
  "List",
  "Badges",
  "Callout",
  "Table",
  "Options",
  "BarChart",
  "LineChart",
  "Choice",
  "Checkboxes",
  "TextField",
  "NumberField",
  "Actions",
];

/** The components, in the order the skill lists them. */
export const COMPONENT_NAMES = [
  ROOT,
  ...LEAVES,
  "Option",
  "Series",
  "Button",
  "Fold",
  "Tabs",
  "Tab",
];

const label = () => z.string().min(1).max(200);
const name = () =>
  z
    .string()
    .regex(/^[A-Za-z][A-Za-z0-9_-]{0,63}$/, "a name starts with a letter, then letters, digits, _ or - (64 at most)");
const markdown = () => z.string().max(20_000);
const choices = () => z.array(label()).min(1).max(30);

/**
 * @typedef {(componentName: string) => any} ChildRef
 * @typedef {{ props: z.ZodObject, description: string }} ComponentSpec
 */

/**
 * The props schema and description of each component. `child(name)` is the
 * schema of a child component: the library's `ref` for OpenUI, a node check
 * for the server's own walk (`validate.js`).
 *
 * @param {ChildRef} child
 * @returns {Record<string, () => ComponentSpec>}
 */
export function componentSpecs(child) {
  const anyOf = (/** @type {string[]} */ names) => z.union(/** @type {[any, ...any[]]} */ (names.map(child)));
  const chart = () =>
    z.object({
      labels: z.array(z.string().max(40)).min(1).max(60),
      series: z.array(child("Series")).min(1).max(6),
      title: label().optional(),
      unit: z.string().max(20).optional(),
    });
  return {
    [ROOT]: () => ({
      props: z.object({ children: z.array(anyOf([...LEAVES, "Fold", "Tabs"])).min(1).max(60) }),
      description: "The card. Every program has exactly one: `root = Card([...])`.",
    }),
    Text: () => ({
      props: z.object({ markdown: markdown() }),
      description: "Markdown text: paragraphs, **bold**, lists, links. No HTML, no images.",
    }),
    List: () => ({
      props: z.object({ items: z.array(z.string().max(2000)).min(1).max(100), ordered: z.boolean().optional() }),
      description: "A bulleted list, numbered when `ordered`.",
    }),
    Badges: () => ({
      props: z.object({ labels: z.array(label()).min(1).max(20) }),
      description: "A row of short labels (status, tags).",
    }),
    Callout: () => ({
      props: z.object({ tone: z.enum(["info", "risk"]), markdown: markdown(), title: label().optional() }),
      description: "A highlighted note: `info`, or `risk` for a warning.",
    }),
    Table: () => ({
      props: z.object({
        columns: z.array(label()).min(1).max(12),
        rows: z.array(z.array(z.union([z.string().max(500), z.number()])).max(12)).max(100),
      }),
      description: "A table: column headers, then rows of cells (text or numbers).",
    }),
    Options: () => ({
      props: z.object({ options: z.array(child("Option")).min(2).max(6) }),
      description:
        "Options side by side (stacked on a phone). Let the human pick one with a Choice or with one Button per option.",
    }),
    Option: () => ({
      props: z.object({
        title: label(),
        summary: z.string().max(2000).optional(),
        pros: z.array(z.string().max(500)).max(10).optional(),
        cons: z.array(z.string().max(500)).max(10).optional(),
        recommended: z.boolean().optional(),
      }),
      description: "One option of Options: title, short summary, pros and cons; `recommended` highlights it.",
    }),
    BarChart: () => ({
      props: chart(),
      description: "A bar chart: one label per bar group, one bar per series and label.",
    }),
    LineChart: () => ({
      props: chart(),
      description: "A line chart: labels along the x axis, one line per series.",
    }),
    Series: () => ({
      props: z.object({ name: label(), values: z.array(z.number()).min(1).max(60) }),
      description: "One data series of a chart: a name and one value per label.",
    }),
    Choice: () => ({
      props: z.object({
        name: name(),
        label: label(),
        options: choices(),
        value: z.string().optional(),
        required: z.boolean().optional(),
      }),
      description: "One choice among `options` (radio buttons). Its answer value is the chosen option.",
    }),
    Checkboxes: () => ({
      props: z.object({
        name: name(),
        label: label(),
        options: choices(),
        value: z.array(z.string()).optional(),
        required: z.boolean().optional(),
      }),
      description: "Several choices among `options`. Its answer value is the list of checked options.",
    }),
    TextField: () => ({
      props: z.object({
        name: name(),
        label: label(),
        placeholder: z.string().max(200).optional(),
        multiline: z.boolean().optional(),
        required: z.boolean().optional(),
      }),
      description: "A text input, several lines when `multiline`. Its answer value is the text.",
    }),
    NumberField: () => ({
      props: z.object({
        name: name(),
        label: label(),
        min: z.number().optional(),
        max: z.number().optional(),
        step: z.number().positive().optional(),
        value: z.number().optional(),
        required: z.boolean().optional(),
      }),
      description: "A number input, bounded by `min` and `max`. Its answer value is the number.",
    }),
    Actions: () => ({
      props: z.object({ buttons: z.array(child("Button")).min(1).max(8) }),
      description: "A row of answer buttons.",
    }),
    Button: () => ({
      props: z.object({ id: name(), label: label(), primary: z.boolean().optional() }),
      description:
        "An answer button. A click sends its `id` and every field value. `primary` marks the expected answer.",
    }),
    Fold: () => ({
      props: z.object({ title: label(), children: z.array(anyOf(LEAVES)).min(1).max(40), open: z.boolean().optional() }),
      description: "A section folded under its title, for details the human may skip; `open` unfolds it at first.",
    }),
    Tabs: () => ({
      props: z.object({ tabs: z.array(child("Tab")).min(2).max(8) }),
      description: "Tabs: one panel shown at a time.",
    }),
    Tab: () => ({
      props: z.object({ label: label(), children: z.array(anyOf([...LEAVES, "Fold"])).min(1).max(40) }),
      description: "One tab of Tabs.",
    }),
  };
}

/**
 * Builds the OpenUI library. `renderers` maps component names to the
 * client's React components; the server and the skill generator pass none.
 *
 * @template C
 * @param {Partial<Record<string, C>>} [renderers]
 */
export function createCardLibrary(renderers = {}) {
  /** @type {Map<string, import("@openuidev/lang-core").DefinedComponent<any, C>>} */
  const defined = new Map();
  // A parent's schema holds its children's `ref`, so a child is defined first.
  const specs = componentSpecs((componentName) => define(componentName).ref);
  /** @param {string} componentName */
  const define = (componentName) => {
    const existing = defined.get(componentName);
    if (existing) return existing;
    const spec = specs[componentName]();
    const component = defineComponent({
      name: componentName,
      props: spec.props,
      description: spec.description,
      component: /** @type {C} */ (renderers[componentName] ?? null),
    });
    defined.set(componentName, component);
    return component;
  };
  return createLibrary({
    root: ROOT,
    components: COMPONENT_NAMES.map((componentName) => define(componentName)),
    componentGroups: [
      { name: "Layout", components: [ROOT, "Tabs", "Tab", "Fold"] },
      { name: "Content", components: ["Text", "List", "Badges", "Callout", "Table", "Options", "Option"] },
      { name: "Charts", components: ["BarChart", "LineChart", "Series"] },
      { name: "Answer", components: ["Choice", "Checkboxes", "TextField", "NumberField", "Actions", "Button"] },
    ],
  });
}
