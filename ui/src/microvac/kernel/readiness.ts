/**
 * Whether the page's browser kernel has finished starting its client plugins.
 * Routes whose page a plugin may provide wait for it, so they do not flash the
 * upstream page before the plugin's page replaces it. A page not served by a
 * kernel (tests, Vite dev without the server) is settled from the start.
 */

type Listener = () => void;

/** A kernel that takes longer than this is not waited for; its pages appear when it is ready. */
export const KERNEL_WAIT_MS = 5000;

let settled = true;
let timer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<Listener>();

function set(next: boolean) {
  if (settled === next) return;
  settled = next;
  for (const listener of [...listeners]) listener();
}

/** Marks the kernel as starting; it settles by itself after `waitMs`. */
export function markKernelStarting(waitMs = KERNEL_WAIT_MS): void {
  clearTimeout(timer);
  timer = setTimeout(markKernelSettled, waitMs);
  set(false);
}

/** Marks the kernel as started (or failed to start: the upstream pages apply). */
export function markKernelSettled(): void {
  clearTimeout(timer);
  timer = undefined;
  set(true);
}

export function isKernelSettled(): boolean {
  return settled;
}

export function subscribeKernelReadiness(listener: Listener): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
