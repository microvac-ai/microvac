#!/usr/bin/env node
// @ts-check
/**
 * Generates the `openui-cards` skill from the card library, so the skill and
 * the components never disagree: the component signatures and syntax come
 * from OpenUI's prompt generator, the rest is written here.
 *
 * The skill ships in the app skills catalog (Microvac kernel plugins cannot
 * declare plugin-managed skills; see `docs/microvac/openui-cards.md`).
 *
 * Usage: node scripts/generate-skill.mjs   (writes the catalog's SKILL.md)
 * Then:  pnpm --filter @paperclipai/skills-catalog build:manifest
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { CARD_TYPE, PLUGIN_KEY, ROOT, createCardLibrary } from "../src/library.js";

const packageDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const SKILL_PATH = path.resolve(packageDir, "../skills-catalog/catalog/bundled/paperclip-operations/openui-cards/SKILL.md");

const FRONTMATTER = `---
name: openui-cards
description: Ask the board for a decision, or show it a report, with a rich card written in OpenUI Lang (options, charts, tables, form fields, answer buttons) instead of plain Markdown. Use when an issue needs a human answer that a plain question cannot carry well.
key: paperclipai/bundled/paperclip-operations/openui-cards
recommendedForRoles:
  - general
  - manager
tags:
  - paperclip
  - microvac
  - decisions
  - cards
  - openui
---`;

const PREAMBLE = `# OpenUI cards

A card is an issue interaction of kind \`plugin_card\` whose body is a small
program in **OpenUI Lang**. Microvac draws it in the issue thread, on the
Decisions page and in agent chat, on a phone as well as on a desktop. Use a
card when a decision needs more than one question: options to compare, numbers
to see, a few fields to fill. For a plain yes/no or a single question, the
usual interaction kinds are enough.

The \`openui-cards\` Microvac plugin must be active. If the server answers
\`422 plugin_card_plugin_inactive\`, ask the board in a comment instead.

## Post a card

\`\`\`
POST /api/issues/{issueId}/interactions
{
  "kind": "plugin_card",
  "title": "<the question, short>",
  "summary": "<one line, optional>",
  "payload": {
    "plugin": "${PLUGIN_KEY}",
    "type": "${CARD_TYPE}",
    "body": "<the OpenUI Lang program, 64 KB at most>"
  }
}
\`\`\`

- **Decision card**: the body has at least one \`Button\`. The issue waits on
  the board until a human presses one; then you are woken.
- **Presentation card**: no \`Button\`. The card shows a report; the human
  marks it seen. Nothing waits on it and you are not woken.

The server parses the body before it stores the card. On a mistake it answers
\`422 plugin_card_invalid\` with \`details.errors\`: one sentence per problem,
naming the statement. Fix those lines and post again.

## Read the answer

When the card is answered, the interaction's \`result\` holds:

- \`actionId\`: the \`id\` of the pressed \`Button\`;
- \`values\`: each field's value by its \`name\` (\`Choice\`: the chosen option;
  \`Checkboxes\`: the checked options; \`TextField\`: the text; \`NumberField\`:
  the number); empty fields are absent;
- \`note\`: an optional free note from the human;
- \`summaryMarkdown\`: a readable line, \`Button label · name = value\`.

## Write the card answer-first

The human often reads on a phone, about 400 px wide. Help them answer fast:

1. Start with one short \`Text\` saying what you need, then put the answer
   controls (\`Options\`, \`Choice\`, \`Actions\`) right after it.
2. Mark the answer you recommend: \`recommended\` on its \`Option\`, \`primary\`
   on its \`Button\`.
3. Put supporting detail (tables, charts, long reasoning) after the answer
   controls, inside a \`Fold\` or \`Tabs\`.
4. Keep labels short. Two to four buttons, one action each, with ids that
   say what happens (\`approve\`, \`defer\`, \`option-b\`).
5. Every field needs a \`name\`, unique in the card. Mark the ones you cannot
   do without \`required\`.

A card has no state of its own and calls nothing: no \`$variables\`, no
\`Query\`, \`Mutation\` or \`@\` functions. Text is Markdown without HTML or
images. Write the values literally.`;

const EXAMPLE_DECISION = `root = ${ROOT}([intro, opts, pick, budget, actions, details])
intro = Text("The nightly build takes 41 minutes. Which cache should we keep?")
opts = Options([a, b])
a = Option("Remote cache", "Shared between runners.", ["Builds in ~12 min"], ["Costs ~40 €/month"], true)
b = Option("Local cache", "One per runner.", ["Free"], ["Cold runners stay slow"])
pick = Choice("cache", "Cache", ["Remote cache", "Local cache"], "Remote cache", true)
budget = NumberField("budget", "Monthly budget (€)", 0, 200, 10, 40)
actions = Actions([Button("apply", "Apply", true), Button("later", "Not now")])
details = Fold("Build times", [chart])
chart = LineChart(["Mon", "Tue", "Wed", "Thu", "Fri"], [Series("Minutes", [39, 41, 44, 40, 42])], "Nightly build", "min")`;

const EXAMPLE_PRESENTATION = `root = ${ROOT}([intro, status, tabs])
intro = Text("Weekly report for **checkout**: two incidents, both closed.")
status = Badges(["2 incidents", "SLO met"])
tabs = Tabs([Tab("Incidents", [incidents]), Tab("Latency", [latency])])
incidents = Table(["Date", "Impact", "Minutes"], [["Mon", "Payments slow", 14], ["Thu", "Login errors", 6]])
latency = BarChart(["p50", "p95", "p99"], [Series("ms", [120, 340, 910])], "Latency", "ms")`;

const RULES = [
  "Use only the components listed above; any other name is refused.",
  "Positional arguments follow the order shown; pass `null` to skip an optional argument before a later one.",
  "No $variables, Query, Mutation or @ functions: a card holds literal values only.",
  "A card with fields needs at least one Button; a card without Button is a presentation card.",
  "Button ids are unique in a card, and so are field names.",
];

/** The skill's Markdown. */
export function renderSkill() {
  const prompt = createCardLibrary().prompt({
    toolCalls: false,
    bindings: false,
    builtinFunctions: false,
    preamble: `${PREAMBLE}\n\n# OpenUI Lang reference (generated from the card library)`,
    examples: [
      `A decision card:\n\n\`\`\`\n${EXAMPLE_DECISION}\n\`\`\``,
      `A presentation card:\n\n\`\`\`\n${EXAMPLE_PRESENTATION}\n\`\`\``,
    ],
    additionalRules: RULES,
  });
  return `${FRONTMATTER}\n\n${prompt.trim()}\n`;
}

export const EXAMPLES = { decision: EXAMPLE_DECISION, presentation: EXAMPLE_PRESENTATION };

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const next = renderSkill();
  let current = null;
  try {
    current = readFileSync(SKILL_PATH, "utf8");
  } catch {}
  if (current === next) {
    console.log(`${path.relative(process.cwd(), SKILL_PATH)} is up to date`);
  } else {
    mkdirSync(path.dirname(SKILL_PATH), { recursive: true });
    writeFileSync(SKILL_PATH, next);
    console.log(`wrote ${path.relative(process.cwd(), SKILL_PATH)}`);
  }
}
