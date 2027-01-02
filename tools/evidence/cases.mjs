// Reads a case file and an announcement file, and refuses what they must not contain (ADR 0046).
const MAX_CASES = 5000;
const DRAWINGS = ["symbols", "curve", "table"];

function fail(where, message) {
  throw new Error(`${where}: ${message}`);
}

/** Unknown keys are refused: a case file with an "expected" result must not pass silently. */
function checkKeys(where, value, required, optional = []) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) fail(where, "must be an object.");
  for (const key of Object.keys(value)) {
    if (!required.includes(key) && !optional.includes(key)) {
      fail(where, `unknown key "${key}". A case file holds the inputs and the drawing, never a result.`);
    }
  }
  for (const key of required) if (value[key] === undefined) fail(where, `"${key}" is missing.`);
}

function checkTexts(where, values) {
  if (!Array.isArray(values) || values.length === 0 || values.some((value) => typeof value !== "string" || !value)) {
    fail(where, "must be a list of texts, not empty.");
  }
}

function checkUnique(where, values) {
  const twice = values.find((value, index) => values.indexOf(value) !== index);
  if (twice !== undefined) fail(where, `"${twice}" is there twice.`);
}

function checkDrawing(where, draw, axes) {
  checkKeys(where, draw, ["as"], ["along", "legend"]);
  if (!DRAWINGS.includes(draw.as)) fail(where, `"as" must be one of: ${DRAWINGS.join(", ")}.`);
  if (draw.as !== "table" && !axes.some((axis) => axis.name === draw.along)) fail(where, '"along" must name an axis.');
  for (const entry of draw.legend ?? []) {
    checkKeys(`${where} legend`, entry, ["symbol", "meaning", "shows"]);
    if ([...entry.symbol].length !== 1) fail(`${where} legend`, `"${entry.symbol}" must be one character.`);
  }
  checkUnique(`${where} legend`, (draw.legend ?? []).map((entry) => entry.symbol));
}

function axesOf(where, behaviour) {
  if (Boolean(behaviour.axes) === Boolean(behaviour.cases)) fail(where, 'give "axes" with "args", or "cases".');
  if (behaviour.cases) {
    if (behaviour.args) fail(where, '"args" belongs to "axes". Each case has its own "args".');
    behaviour.cases.forEach((entry, index) => {
      checkKeys(`${where} case ${index + 1}`, entry, ["label", "args"]);
      if (!Array.isArray(entry.args)) fail(`${where} case ${index + 1}`, '"args" must be a list.');
    });
    return [{ name: "case", values: behaviour.cases.map(({ label, args }) => ({ label, value: args })) }];
  }
  if (!Array.isArray(behaviour.args)) fail(where, '"args" must be a list.');
  behaviour.axes.forEach((axis) => {
    checkKeys(`${where} axis`, axis, ["name", "values"]);
    axis.values.forEach((value) => checkKeys(`${where} axis ${axis.name}`, value, ["label", "value"]));
  });
  return behaviour.axes;
}

export function parseCaseFile(file) {
  checkKeys("case file", file, ["version", "title", "behaviours"], ["now"]);
  if (file.version !== 1) fail("case file", `version ${file.version} is not supported.`);
  if (file.now !== undefined && Number.isNaN(Date.parse(file.now))) fail("case file", '"now" must be a date.');
  const behaviours = file.behaviours.map((behaviour) => {
    const where = `behaviour "${behaviour?.id}"`;
    checkKeys(where, behaviour, ["id", "title", "modules", "functions", "draw"], ["axes", "args", "cases"]);
    checkTexts(`${where} modules`, behaviour.modules);
    checkTexts(`${where} functions`, behaviour.functions);
    const axes = axesOf(where, behaviour);
    checkUnique(`${where} axes`, axes.map((axis) => axis.name));
    axes.forEach((axis) => {
      checkTexts(`${where} axis ${axis.name}`, axis.values.map((value) => value.label));
      checkUnique(`${where} axis ${axis.name}`, axis.values.map((value) => value.label));
    });
    checkDrawing(`${where} draw`, behaviour.draw, axes);
    const count = axes.reduce((total, axis) => total * axis.values.length, 1);
    if (count > MAX_CASES) fail(where, `${count} cases. The maximum is ${MAX_CASES}.`);
    return { ...behaviour, axes, args: behaviour.cases ? null : behaviour.args };
  });
  checkUnique("behaviours", behaviours.map((behaviour) => behaviour.id));
  return { title: file.title, now: file.now ?? "2026-01-15T12:00:00.000Z", behaviours };
}

/** Every combination of the axis values. The last axis changes first. */
export function positionsOf(axes) {
  return axes.reduce(
    (positions, axis) => positions.flatMap((position) => axis.values.map((value) => ({ ...position, [axis.name]: value.label }))),
    [{}],
  );
}

function fill(template, values, where) {
  if (Array.isArray(template)) return template.map((item) => fill(item, values, where));
  if (template === null || typeof template !== "object") return template;
  if ("$axis" in template) {
    if (!values.has(template.$axis)) fail(where, `"args" uses the axis "${template.$axis}", which does not exist.`);
    return values.get(template.$axis);
  }
  return Object.fromEntries(Object.entries(template).map(([key, value]) => [key, fill(value, values, where)]));
}

/** The arguments of each case, in the order of `positionsOf`. */
export function argumentsOf(behaviour) {
  return positionsOf(behaviour.axes).map((position) => {
    const values = new Map(behaviour.axes.map((axis) => [axis.name, axis.values.find((value) => value.label === position[axis.name]).value]));
    return behaviour.args === null ? values.get("case") : fill(behaviour.args, values, `behaviour "${behaviour.id}"`);
  });
}

/** An announcement says which behaviours change, and for which cases. Without "where", all the cases are concerned. */
export function parseAnnouncement(file, behaviours) {
  checkKeys("announcement", file, ["version", "source", "changes"]);
  if (file.version !== 1) fail("announcement", `version ${file.version} is not supported.`);
  const changes = file.changes.map((change) => {
    const name = `announced change "${change?.id}"`;
    checkKeys(name, change, ["id", "text", "behaviour"], ["where"]);
    if (change.behaviour === null) return { ...change, where: {} };
    const behaviour = behaviours.find((candidate) => candidate.id === change.behaviour);
    if (!behaviour) fail(name, `no behaviour "${change.behaviour}" in the case file.`);
    for (const [axisName, labels] of Object.entries(change.where ?? {})) {
      const axis = behaviour.axes.find((candidate) => candidate.name === axisName);
      if (!axis) fail(name, `no axis "${axisName}" in "${change.behaviour}".`);
      checkTexts(`${name} where ${axisName}`, labels);
      const unknown = labels.find((label) => !axis.values.some((value) => value.label === label));
      if (unknown !== undefined) fail(name, `no value "${unknown}" on the axis "${axisName}".`);
    }
    return { ...change, where: change.where ?? {} };
  });
  checkUnique("announced changes", changes.map((change) => change.id));
  return { source: file.source, changes };
}
