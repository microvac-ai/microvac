/**
 * Version of Microvac UI, the module the page hands every client plugin
 * (ADR 0010). It is a public contract: removing or changing an export is a
 * major bump, adding one a minor bump.
 */
export const MICROVAC_UI_VERSION = "1.12.0";

type Triple = [number, number, number];

function parse(version: string): Triple | null {
  const match = /^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?$/.exec(version.trim());
  if (!match) return null;
  return [Number(match[1]), Number(match[2] ?? 0), Number(match[3] ?? 0)];
}

function compare(a: Triple, b: Triple): number {
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
}

function satisfiesComparator(version: Triple, comparator: string): boolean {
  if (comparator === "*" || comparator === "x") return true;
  const match = /^(\^|~|>=|<=|>|<|=)?(.+)$/.exec(comparator);
  const base = match ? parse(match[2]!) : null;
  if (!match || !base) throw new Error(`invalid version range "${comparator}"`);
  const order = compare(version, base);
  switch (match[1]) {
    case "^": {
      if (order < 0) return false;
      // ^0.y.z allows patches only within 0.y, as npm does.
      if (base[0] === 0) return version[0] === 0 && version[1] === base[1];
      return version[0] === base[0];
    }
    case "~":
      return order >= 0 && version[0] === base[0] && version[1] === base[1];
    case ">=":
      return order >= 0;
    case "<=":
      return order <= 0;
    case ">":
      return order > 0;
    case "<":
      return order < 0;
    default:
      return order === 0;
  }
}

/**
 * Whether `version` satisfies `range`: comparators (`^1.2.0`, `~1.2.0`,
 * `>=1.0.0 <2.0.0`, `1.2.3`, `*`) joined by spaces (and) and `||` (or).
 */
export function satisfies(version: string, range: string): boolean {
  const parsed = parse(version);
  if (!parsed) throw new Error(`invalid version "${version}"`);
  return range.split("||").some((alternative) => {
    const comparators = alternative.trim().split(/\s+/).filter(Boolean);
    return comparators.length === 0 || comparators.every((comparator) => satisfiesComparator(parsed, comparator));
  });
}

/**
 * Called by a client plugin bundle before its code runs (the build adds the
 * call from the package's `microvac.ui` range). Throws when this page's
 * Microvac UI cannot satisfy the range, so the plugin does not start and the
 * kernel reports why.
 */
export function requireVersion(range: string, plugin: string): void {
  if (!satisfies(MICROVAC_UI_VERSION, range)) {
    throw new Error(`${plugin} needs Microvac UI ${range}; this page provides ${MICROVAC_UI_VERSION}`);
  }
}
