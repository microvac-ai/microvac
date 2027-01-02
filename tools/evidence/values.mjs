// JSON cannot hold a date, a bigint or a set. Case files and results write them as {"$date": "..."}, and so on.
const READERS = {
  $date: (value) => new Date(value),
  $bigint: (value) => BigInt(value),
  $number: (value) => Number(value),
  $undefined: () => undefined,
  $set: (value) => new Set(value.map(read)),
  $map: (value) => new Map(value.map(([key, item]) => [read(key), read(item)])),
};

/** A new value each time, so that one case cannot change the input of the next one. */
export function read(value) {
  if (Array.isArray(value)) return value.map(read);
  if (value === null || typeof value !== "object") return value;
  const keys = Object.keys(value);
  if (keys.length === 1 && Object.hasOwn(READERS, keys[0])) return READERS[keys[0]](value[keys[0]]);
  return Object.fromEntries(keys.map((key) => [key, read(value[key])]));
}

const WRITERS = [
  [(value) => value instanceof Date, (value) => ({ $date: Number.isNaN(value.getTime()) ? "invalid" : value.toISOString() })],
  [(value) => value instanceof Set, (value, seen) => ({ $set: [...value].map((item) => write(item, seen)) })],
  [(value) => value instanceof Map, (value, seen) => ({ $map: [...value].map(([key, item]) => [write(key, seen), write(item, seen)]) })],
  [(value) => value instanceof Error, (value) => ({ $error: value.message })],
  [(value) => value instanceof RegExp, (value) => ({ $regexp: String(value) })],
  [Array.isArray, (value, seen) => value.map((item) => write(item, seen))],
];

export function write(value, seen = []) {
  if (value === undefined) return { $undefined: true };
  if (typeof value === "bigint") return { $bigint: String(value) };
  if (typeof value === "number" && !Number.isFinite(value)) return { $number: String(value) };
  if (typeof value === "function" || typeof value === "symbol") return { $unreadable: typeof value };
  if (value === null || typeof value !== "object") return value;
  if (seen.includes(value)) return { $unreadable: "cycle" };
  const path = [...seen, value];
  const writer = WRITERS.find(([matches]) => matches(value));
  if (writer) return writer[1](value, path);
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, write(item, path)]));
}
