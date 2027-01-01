// Draws the evidence as text for a person. Pure: it reads the JSON of evidence.mjs and nothing else.
import { positionsOf } from "./cases.mjs";

const MAX_LINES = 8;
const MAX_TEXT = 90;
const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const CURVE_HEIGHT = 8;

function short(value) {
  const text = value === undefined ? "(absent)" : value?.$threw !== undefined ? `error: ${value.$threw}` : typeof value === "string" ? value : JSON.stringify(value);
  const line = text.replaceAll("\n", " ");
  return line.length > MAX_TEXT ? `${line.slice(0, MAX_TEXT - 3)}...` : line || '""';
}

/** ["80 %", "85 %", "90 %"] is "80 % to 90 %" when the values follow each other. */
export function range(axis, labels) {
  const all = axis.values.map((value) => value.label);
  if (labels.length === all.length) return null;
  const runs = [];
  for (const label of labels) {
    const last = runs.at(-1);
    if (last && all.indexOf(label) === all.indexOf(last.at(-1)) + 1) last.push(label);
    else runs.push([label]);
  }
  return runs.map((run) => (run.length > 2 ? `${run[0]} to ${run.at(-1)}` : run.join(", "))).join(", ");
}

const place = (behaviour, cells) => {
  const parts = behaviour.axes.flatMap((axis) => {
    const text = range(axis, cells[axis.name]);
    return text === null ? [] : [`${axis.name}: ${text}`];
  });
  return parts.length > 0 ? parts.join("; ") : "every case";
};

const changeText = (change) => change.map(({ path, before, after }) => `${path ? `${path} ` : ""}${short(before)} -> ${short(after)}`).join("; ");

function groupText(behaviour, group) {
  const where = place(behaviour, group.cells);
  if (behaviour.draw.as !== "curve" || group.size === 1) return `${group.size} case(s): ${where}: ${changeText(group.change)}`;
  return `${group.size} case(s): ${where}: for example ${changeText(group.change)}`;
}

/** The case indexes of one drawn line: all the values of the "along" axis, with the other axes fixed. */
function linesOf(behaviour) {
  const { along } = behaviour.draw;
  const lines = new Map();
  positionsOf(behaviour.axes).forEach((position, index) => {
    const name = behaviour.axes.filter((axis) => axis.name !== along).map((axis) => `${axis.name}: ${position[axis.name]}`).join("; ");
    lines.set(name, [...(lines.get(name) ?? []), index]);
  });
  return [...lines].map(([name, indexes]) => ({ name, indexes }));
}

function symbolsOf(behaviour) {
  const known = new Map((behaviour.draw.legend ?? []).map((entry) => [JSON.stringify(entry.shows), entry]));
  const free = [...LETTERS].filter((letter) => ![...known.values()].some((entry) => entry.symbol === letter));
  const used = new Map();
  for (const version of [behaviour.before, behaviour.after]) {
    for (const result of version.results ?? []) {
      const key = JSON.stringify(result);
      if (!used.has(key)) used.set(key, known.get(key) ?? { symbol: free.shift(), meaning: short(result) });
    }
  }
  return used;
}

function drawSymbols(behaviour, line, symbols) {
  const row = (version) => (version.status === "run" ? line.indexes.map((index) => symbols.get(JSON.stringify(version.results[index])).symbol).join("") : "(not run)");
  return [`before  ${row(behaviour.before)}`, `after   ${row(behaviour.after)}`];
}

function drawCurve(behaviour, line) {
  const read = (version) => (version.status === "run" ? line.indexes.map((index) => version.results[index]) : []);
  const [before, after] = [read(behaviour.before), read(behaviour.after)];
  const numbers = [...before, ...after].filter((value) => typeof value === "number");
  if (numbers.length === 0) return ["(no number to draw)"];
  const [low, high] = [Math.min(...numbers), Math.max(...numbers)];
  const level = (value) => (typeof value !== "number" ? -1 : high === low ? 0 : Math.round(((value - low) / (high - low)) * (CURVE_HEIGHT - 1)));
  const width = Math.max(String(low).length, String(high).length);
  const rows = Array.from({ length: CURVE_HEIGHT }, (_, row) => {
    const at = CURVE_HEIGHT - 1 - row;
    const points = line.indexes.map((_index, x) => {
      const [old, now] = [level(before[x]) === at, level(after[x]) === at];
      return old && now ? "#" : old ? "o" : now ? "x" : " ";
    });
    const scale = at === CURVE_HEIGHT - 1 ? String(high) : at === 0 ? String(low) : "";
    return `${scale.padStart(width)} |${points.join(" ")}`.trimEnd();
  });
  return [...rows, "o = before, x = after, # = both"];
}

function drawTable(behaviour) {
  const positions = positionsOf(behaviour.axes);
  const examples = behaviour.groups.length > 0 ? behaviour.groups.map((group) => group.example) : positions.map((_, index) => index);
  const value = (version, index) => (version.status === "run" ? short(version.results[index]) : "(not run)");
  const rows = examples.slice(0, MAX_LINES).flatMap((index) => [
    Object.entries(positions[index]).map(([axis, label]) => (axis === "case" ? label : `${axis}: ${label}`)).join("; "),
    `  before  ${value(behaviour.before, index)}`,
    `  after   ${value(behaviour.after, index)}`,
  ]);
  return examples.length > MAX_LINES ? [...rows, `(${examples.length - MAX_LINES} more in the JSON)`] : rows;
}

function picture(behaviour) {
  const symbols = behaviour.draw.as === "symbols" ? symbolsOf(behaviour) : null;
  if (behaviour.draw.as === "table" || (symbols && [...symbols.values()].some((entry) => entry.symbol === undefined))) return drawTable(behaviour);
  const all = linesOf(behaviour);
  const changed = all.filter((line) => line.indexes.some((index) => isChanged(behaviour, index)));
  const lines = changed.length > 0 ? changed : all;
  const drawn = lines.slice(0, MAX_LINES);
  const axis = behaviour.axes.find((candidate) => candidate.name === behaviour.draw.along);
  return [
    `${axis.name}, from left to right: ${axis.values[0].label} to ${axis.values.at(-1).label}`,
    ...drawn.flatMap((line) => [...(line.name ? [line.name] : []), ...(symbols ? drawSymbols(behaviour, line, symbols) : drawCurve(behaviour, line)).map((text) => `  ${text}`)]),
    ...(lines.length > MAX_LINES ? [`(${lines.length - MAX_LINES} more in the JSON)`] : []),
    ...(symbols ? [...symbols.values()].map((entry) => `${entry.symbol} = ${entry.meaning}`) : []),
  ];
}

const isChanged = (behaviour, index) => behaviour.before.status === "run" && behaviour.after.status === "run"
  && JSON.stringify(behaviour.before.results[index]) !== JSON.stringify(behaviour.after.results[index]);

function surpriseText(evidence, behaviour, surprise) {
  if (surprise.kind === "not_announced") return `SURPRISE, not announced. ${groupText(behaviour, behaviour.groups[surprise.group])}`;
  return `SURPRISE, announced but not visible: ${evidence.announcement.changes.find((change) => change.id === surprise.change).text}`;
}

function drawBehaviour(evidence, behaviour) {
  const lines = [behaviour.title];
  if (behaviour.status === "not_compared") lines.push(`  NOT COMPARED. ${behaviour.reason}`);
  else {
    lines.push(`  ${behaviour.cases} cases, ${behaviour.changedCases} changed.`);
    if (behaviour.threwInBoth > 0) lines.push(`  WARNING: ${behaviour.threwInBoth} cases give an error in both versions. Their inputs can be wrong.`);
    lines.push(...behaviour.surprises.map((surprise) => `  ${surpriseText(evidence, behaviour, surprise)}`));
    lines.push(...behaviour.groups.filter((group) => group.announcedBy.length > 0).map((group) => `  Announced (${group.announcedBy.join(", ")}). ${groupText(behaviour, group)}`));
  }
  const ran = behaviour.before.status === "run" || behaviour.after.status === "run";
  return [...lines, "", ...(ran ? picture(behaviour).map((line) => `    ${line}`.trimEnd()) : []), ""];
}

export function drawEvidence(evidence) {
  const { summary } = evidence;
  const notChecked = summary.notChecked.map((id) => evidence.announcement.changes.find((change) => change.id === id));
  return [
    evidence.title,
    `before ${evidence.base.slice(0, 10)}, after ${evidence.head.slice(0, 10)}`,
    `${summary.comparedCases} cases compared, ${summary.changedCases} changed, ${summary.linesToRead} line(s) to read, ${summary.surprises} surprise(s).`,
    ...(summary.notCompared > 0 ? [`${summary.notCompared} of ${summary.behaviours} behaviour(s) not compared.`] : []),
    ...notChecked.map((change) => `NOT CHECKED, no case shows it: ${change.text}`),
    "",
    ...evidence.behaviours.flatMap((behaviour) => drawBehaviour(evidence, behaviour)),
  ].join("\n").trimEnd().concat("\n");
}
