/**
 * Client plugins the browser kernel could not start, with the reason (a
 * failed import, a missing service, a Microvac UI version the page cannot
 * satisfy). The plugin settings screen shows them next to each plugin.
 */

type Listener = () => void;

let failures: ReadonlyMap<string, string> = new Map();
const listeners = new Set<Listener>();

/** Replaces the recorded failures, keyed by plugin (package) name. */
export function recordClientPluginFailures(next: Iterable<{ name: string; reason: string }>): void {
  failures = new Map([...next].map(({ name, reason }) => [name, reason]));
  for (const listener of [...listeners]) listener();
}

/** Why the client face of `name` did not start in this page, or `undefined`. */
export function clientPluginFailure(name: string): string | undefined {
  return failures.get(name);
}

/** The failures map; a new object after each change (for `useSyncExternalStore`). */
export function clientPluginFailures(): ReadonlyMap<string, string> {
  return failures;
}

export function subscribeClientPluginFailures(listener: Listener): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
