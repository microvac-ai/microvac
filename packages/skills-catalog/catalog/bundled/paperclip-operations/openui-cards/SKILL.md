---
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
---

# OpenUI cards

A card is an issue interaction of kind `plugin_card` whose body is a small
program in **OpenUI Lang**. Microvac draws it in the issue thread, on the
Decisions page and in agent chat, on a phone as well as on a desktop. Use a
card when a decision needs more than one question: options to compare, numbers
to see, a few fields to fill. For a plain yes/no or a single question, the
usual interaction kinds are enough.

The `openui-cards` Microvac plugin must be active. If the server answers
`422 plugin_card_plugin_inactive`, ask the board in a comment instead.

## Post a card

```
POST /api/issues/{issueId}/interactions
{
  "kind": "plugin_card",
  "title": "<the question, short>",
  "summary": "<one line, optional>",
  "payload": {
    "plugin": "openui-cards",
    "type": "openui",
    "body": "<the OpenUI Lang program, 64 KB at most>"
  }
}
```

- **Decision card**: the body has at least one `Button`. The issue waits on
  the board until a human presses one; then you are woken.
- **Presentation card**: no `Button`. The card shows a report; the human
  marks it seen. Nothing waits on it and you are not woken.

The server parses the body before it stores the card. On a mistake it answers
`422 plugin_card_invalid` with `details.errors`: one sentence per problem,
naming the statement. Fix those lines and post again.

## Read the answer

When the card is answered, the interaction's `result` holds:

- `actionId`: the `id` of the pressed `Button`;
- `values`: each field's value by its `name` (`Choice`: the chosen option;
  `Checkboxes`: the checked options; `TextField`: the text; `NumberField`:
  the number); empty fields are absent;
- `note`: an optional free note from the human;
- `summaryMarkdown`: a readable line, `Button label · name = value`.

## Write the card answer-first

The human often reads on a phone, about 400 px wide. Help them answer fast:

1. Start with one short `Text` saying what you need, then put the answer
   controls (`Options`, `Choice`, `Actions`) right after it.
2. Mark the answer you recommend: `recommended` on its `Option`, `primary`
   on its `Button`.
3. Put supporting detail (tables, charts, long reasoning) after the answer
   controls, inside a `Fold` or `Tabs`.
4. Keep labels short. Two to four buttons, one action each, with ids that
   say what happens (`approve`, `defer`, `option-b`).
5. Every field needs a `name`, unique in the card. Mark the ones you cannot
   do without `required`.

A card has no state of its own and calls nothing: no `$variables`, no
`Query`, `Mutation` or `@` functions. Text is Markdown without HTML or
images. Write the values literally.

# OpenUI Lang reference (generated from the card library)

## Syntax Rules

1. Each statement is on its own line: `identifier = Expression`
2. `root` is the entry point — every program must define `root = Card(...)`
3. Expressions are: strings ("..."), numbers, booleans (true/false), null, arrays ([...]), objects ({...}), or component calls TypeName(arg1, arg2, ...)
4. Use references for readability: define `name = ...` on one line, then use `name` later
5. EVERY variable (except root) MUST be referenced by at least one other variable. Unreferenced variables are silently dropped and will NOT render. Always include defined variables in their parent's children/items array.
6. Arguments are POSITIONAL (order matters, not names). Write `SomeComp([children], "row", "l")` NOT `SomeComp([children], direction: "row", gap: "l")` — colon syntax is NOT supported and silently breaks
7. Optional arguments can be omitted from the end
- Strings use double quotes with backslash escaping

## Component Signatures

Arguments marked with ? are optional. Sub-components can be inline or referenced; prefer references for better streaming.

### Layout
Card(children: (Text | List | Badges | Callout | Table | Options | BarChart | LineChart | Choice | Checkboxes | TextField | NumberField | Actions | Fold | Tabs)[]) — The card. Every program has exactly one: `root = Card([...])`.
Tabs(tabs: Tab[]) — Tabs: one panel shown at a time.
Tab(label: string, children: (Text | List | Badges | Callout | Table | Options | BarChart | LineChart | Choice | Checkboxes | TextField | NumberField | Actions | Fold)[]) — One tab of Tabs.
Fold(title: string, children: (Text | List | Badges | Callout | Table | Options | BarChart | LineChart | Choice | Checkboxes | TextField | NumberField | Actions)[], open?: boolean) — A section folded under its title, for details the human may skip; `open` unfolds it at first.

### Content
Text(markdown: string) — Markdown text: paragraphs, **bold**, lists, links. No HTML, no images.
List(items: string[], ordered?: boolean) — A bulleted list, numbered when `ordered`.
Badges(labels: string[]) — A row of short labels (status, tags).
Callout(tone: "info" | "risk", markdown: string, title?: string) — A highlighted note: `info`, or `risk` for a warning.
Table(columns: string[], rows: (string | number)[][]) — A table: column headers, then rows of cells (text or numbers).
Options(options: Option[]) — Options side by side (stacked on a phone). Let the human pick one with a Choice or with one Button per option.
Option(title: string, summary?: string, pros?: string[], cons?: string[], recommended?: boolean) — One option of Options: title, short summary, pros and cons; `recommended` highlights it.

### Charts
BarChart(labels: string[], series: Series[], title?: string, unit?: string) — A bar chart: one label per bar group, one bar per series and label.
LineChart(labels: string[], series: Series[], title?: string, unit?: string) — A line chart: labels along the x axis, one line per series.
Series(name: string, values: number[]) — One data series of a chart: a name and one value per label.

### Answer
Choice(name: string, label: string, options: string[], value?: string, required?: boolean) — One choice among `options` (radio buttons). Its answer value is the chosen option.
Checkboxes(name: string, label: string, options: string[], value?: string[], required?: boolean) — Several choices among `options`. Its answer value is the list of checked options.
TextField(name: string, label: string, placeholder?: string, multiline?: boolean, required?: boolean) — A text input, several lines when `multiline`. Its answer value is the text.
NumberField(name: string, label: string, min?: number, max?: number, step?: number, value?: number, required?: boolean) — A number input, bounded by `min` and `max`. Its answer value is the number.
Actions(buttons: Button[]) — A row of answer buttons.
Button(id: string, label: string, primary?: boolean) — An answer button. A click sends its `id` and every field value. `primary` marks the expected answer.

## Hoisting & Streaming (CRITICAL)

openui-lang supports hoisting: a reference can be used BEFORE it is defined. The parser resolves all references after the full input is parsed.

During streaming, the output is re-parsed on every chunk. Undefined references are temporarily unresolved and appear once their definitions stream in. This creates a progressive top-down reveal — structure first, then data fills in.

**Recommended statement order for optimal streaming:**
1. `root = Card(...)` — UI shell appears immediately
2. Component definitions — fill in as they stream
3. Data values — leaf content last

Always write the root = Card(...) statement first so the UI shell appears immediately, even before child data has streamed in.

## Examples

A decision card:

```
root = Card([intro, opts, pick, budget, actions, details])
intro = Text("The nightly build takes 41 minutes. Which cache should we keep?")
opts = Options([a, b])
a = Option("Remote cache", "Shared between runners.", ["Builds in ~12 min"], ["Costs ~40 €/month"], true)
b = Option("Local cache", "One per runner.", ["Free"], ["Cold runners stay slow"])
pick = Choice("cache", "Cache", ["Remote cache", "Local cache"], "Remote cache", true)
budget = NumberField("budget", "Monthly budget (€)", 0, 200, 10, 40)
actions = Actions([Button("apply", "Apply", true), Button("later", "Not now")])
details = Fold("Build times", [chart])
chart = LineChart(["Mon", "Tue", "Wed", "Thu", "Fri"], [Series("Minutes", [39, 41, 44, 40, 42])], "Nightly build", "min")
```

A presentation card:

```
root = Card([intro, status, tabs])
intro = Text("Weekly report for **checkout**: two incidents, both closed.")
status = Badges(["2 incidents", "SLO met"])
tabs = Tabs([Tab("Incidents", [incidents]), Tab("Latency", [latency])])
incidents = Table(["Date", "Impact", "Minutes"], [["Mon", "Payments slow", 14], ["Thu", "Login errors", 6]])
latency = BarChart(["p50", "p95", "p99"], [Series("ms", [120, 340, 910])], "Latency", "ms")
```

## Important Rules
- Choose components that best represent the content (tables for comparisons, charts for trends, forms for input, etc.)

## Final Verification
Before finishing, walk your output and verify:
1. root = Card(...) is the FIRST line (for optimal streaming).
2. Every referenced name is defined. Every defined name (other than root) is reachable from root.

- Use only the components listed above; any other name is refused.
- Positional arguments follow the order shown; pass `null` to skip an optional argument before a later one.
- No $variables, Query, Mutation or @ functions: a card holds literal values only.
- A card with fields needs at least one Button; a card without Button is a presentation card.
- Button ids are unique in a card, and so are field names.
