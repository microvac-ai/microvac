// Compares the results of two versions with the announced changes. Pure: no file, no clock, no process.
import { positionsOf } from "./cases.mjs";

const isPlain = (value) => value !== null && typeof value === "object" && !Array.isArray(value) && !Object.keys(value).some((key) => key.startsWith("$"));

/** The parts of a result that are different: [{ path, before, after }]. An absent part has no "before" or no "after". */
export function differences(before, after, path = "") {
  const sameList = Array.isArray(before) && Array.isArray(after) && before.length === after.length;
  if (sameList || (isPlain(before) && isPlain(after))) {
    return [...new Set([...Object.keys(before), ...Object.keys(after)])].sort((a, b) => a.localeCompare(b, "en", { numeric: true }))
      .flatMap((key) => differences(before[key], after[key], Array.isArray(before) ? `${path}[${key}]` : path ? `${path}.${key}` : key));
  }
  if (JSON.stringify(before) === JSON.stringify(after)) return [];
  return [{ path, ...(before === undefined ? {} : { before }), ...(after === undefined ? {} : { after }) }];
}

/** Joins the groups that are the same on every axis but one, one axis at a time. */
function join(groups, axes) {
  return [...axes].reverse().reduce((current, axis) => {
    const joined = new Map();
    for (const group of current) {
      const key = JSON.stringify([group.key, axes.filter((other) => other !== axis).map((other) => group.cells[other.name])]);
      const same = joined.get(key);
      if (!same) joined.set(key, { ...group, cells: { ...group.cells } });
      else {
        const labels = new Set([...same.cells[axis.name], ...group.cells[axis.name]]);
        same.cells[axis.name] = axis.values.map((value) => value.label).filter((label) => labels.has(label));
        same.size += group.size;
      }
    }
    return [...joined.values()];
  }, groups);
}

const covers = (change, position) => Object.entries(change.where).every(([axis, labels]) => labels.includes(position[axis]));

function changedGroups(behaviour, before, after, announced) {
  const positions = positionsOf(behaviour.axes);
  const single = positions.flatMap((position, index) => {
    const change = differences(before[index], after[index]);
    if (change.length === 0) return [];
    const announcedBy = announced.filter((candidate) => covers(candidate, position)).map((candidate) => candidate.id);
    // On a curve every point has its own value: the place that moved matters, not the numbers.
    const what = behaviour.draw.as === "curve" ? change.map(({ path }) => path) : change;
    const cells = Object.fromEntries(Object.entries(position).map(([axis, label]) => [axis, [label]]));
    return [{ key: JSON.stringify([announcedBy, what]), cells, size: 1, example: index, change, announcedBy }];
  });
  return join(single, behaviour.axes).map(({ key: _key, ...group }) => group).sort((a, b) => b.size - a.size || a.example - b.example);
}

const threw = (result) => result !== null && typeof result === "object" && "$threw" in result;

/** Why a version cannot be compared with the other one, or null. */
function unusable(version, other) {
  if (version.status !== "run") return version.reason;
  // An argument that moved gives an error in one version only. This is not a change of the rule.
  if (!version.results.every(threw) || (other.status === "run" && other.results.every(threw))) return null;
  return `every case gives an error (${version.results[0].$threw}). The inputs probably do not fit this version.`;
}

/**
 * `before` and `after` are { status: "run", results } or { status: "not_run", reason }.
 * A version that did not run, or that gives only errors, gives "not_compared", never "no change".
 */
export function compareBehaviour(behaviour, before, after, announced = []) {
  const own = announced.filter((change) => change.behaviour === behaviour.id);
  const cases = positionsOf(behaviour.axes).length;
  const missing = Object.entries({ before: unusable(before, after), after: unusable(after, before) }).filter(([, reason]) => reason !== null);
  if (missing.length > 0) {
    return {
      status: "not_compared", cases, reason: missing.map(([name, reason]) => `${name}: ${reason}`).join(" "),
      groups: [], surprises: [], notChecked: own.map((change) => change.id),
    };
  }
  if (before.results.length !== cases || after.results.length !== cases) throw new Error(`${behaviour.id}: the number of results is wrong.`);
  const groups = changedGroups(behaviour, before.results, after.results, own);
  const seen = new Set(groups.flatMap((group) => group.announcedBy));
  return {
    status: "compared", cases,
    changedCases: groups.reduce((total, group) => total + group.size, 0),
    threwInBoth: before.results.filter((result, index) => threw(result) && threw(after.results[index])).length,
    groups,
    surprises: [
      ...groups.flatMap((group, index) => (group.announcedBy.length === 0 ? [{ kind: "not_announced", group: index, cases: group.size }] : [])),
      ...own.filter((change) => !seen.has(change.id)).map((change) => ({ kind: "announced_without_effect", change: change.id })),
    ],
    notChecked: [],
  };
}

/** Adds up the behaviours. An announced change that no case can show is "not checked", not a surprise. */
export function summarize(compared, announced = []) {
  const total = (read) => compared.reduce((sum, behaviour) => sum + read(behaviour), 0);
  return {
    behaviours: compared.length,
    notCompared: compared.filter((behaviour) => behaviour.status !== "compared").length,
    comparedCases: total((behaviour) => (behaviour.status === "compared" ? behaviour.cases : 0)),
    changedCases: total((behaviour) => behaviour.changedCases ?? 0),
    linesToRead: total((behaviour) => behaviour.groups.length),
    surprises: total((behaviour) => behaviour.surprises.length),
    notChecked: [...announced.filter((change) => change.behaviour === null).map((change) => change.id), ...compared.flatMap((behaviour) => behaviour.notChecked)],
  };
}
