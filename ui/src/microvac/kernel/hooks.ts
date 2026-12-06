import { Context, Service } from "@deepseek-ai/cordis";

/**
 * Hook points the Paperclip UI exposes to client plugins: the browser twin of
 * the server kernel's `hooks` service (`server/src/microvac/kernel/hooks.ts`).
 * UI code runs inside React renders and effects, so handlers are synchronous.
 *
 * Each entry maps a hook point name to the value it transforms and the
 * read-only context passed alongside. Tests and future hook points augment
 * this interface.
 */
export interface HookPoints {
  /**
   * Assignee a new issue starts with when nothing explicit (a page's prefill,
   * a restored draft) chose one. Values are assignee selection values
   * (`agent:<id>`, `user:<id>`, or `""` for no assignee); the value is
   * Paperclip's choice, the last used assignee or else `primary`.
   */
  "issue/default-assignee": {
    value: string;
    context: {
      /** Most recent assignee still selectable in this company, `""` when none. */
      recent: string;
      /** The company's primary agent (else its CEO, else its first agent), `""` when none. */
      primary: string;
    };
  };
  /**
   * Status a new issue starts with when nothing explicit (a page's prefill, a
   * restored draft) chose one. The value is Paperclip's choice, `"todo"`.
   */
  "issue/default-status": {
    value: string;
    context: Record<string, never>;
  };
}

export type HookName = keyof HookPoints & string;
type HookValue<K extends HookName> = HookPoints[K] extends { value: infer V } ? V : never;
type HookContext<K extends HookName> = HookPoints[K] extends { context: infer C } ? C : never;

export type HookHandler<K extends HookName> = (value: HookValue<K>, context: HookContext<K>) => HookValue<K>;

export interface HookOptions {
  /** Lower runs first. Handlers with the same priority run in registration order. Default 0. */
  priority?: number;
}

type RegisteredHandler = { handler: HookHandler<HookName>; priority: number; order: number };

declare module "@deepseek-ai/cordis" {
  interface Context {
    hooks: BrowserHooks;
  }
}

let activeHooks: BrowserHooks | null = null;

/**
 * Kernel service behind every UI hook point. A handler belongs to the plugin
 * that registered it and is removed when that plugin stops.
 */
export class BrowserHooks extends Service {
  private readonly handlers = new Map<string, RegisteredHandler[]>();
  private counter = 0;

  constructor(ctx: Context) {
    super(ctx, "hooks");
    ctx.effect(() => {
      activeHooks = this;
      return () => {
        if (activeHooks === this) activeHooks = null;
        this.handlers.clear();
      };
    }, "microvac/hooks");
  }

  /** Adds a handler owned by the calling plugin; returns a function that removes it. */
  register<K extends HookName>(name: K, handler: HookHandler<K>, options: HookOptions = {}): () => void {
    const entry: RegisteredHandler = {
      handler: handler as unknown as HookHandler<HookName>,
      priority: options.priority ?? 0,
      order: this.counter++,
    };
    const dispose = this.ctx.effect(() => {
      const list = this.handlers.get(name) ?? [];
      list.push(entry);
      list.sort((a, b) => a.priority - b.priority || a.order - b.order);
      this.handlers.set(name, list);
      return () => {
        const current = this.handlers.get(name);
        if (!current) return;
        const index = current.indexOf(entry);
        if (index >= 0) current.splice(index, 1);
        if (current.length === 0) this.handlers.delete(name);
      };
    }, `hooks/${name}`);
    return () => void dispose();
  }

  /**
   * Runs the handlers of `name` in order, each receiving the previous result.
   * A handler that throws is reported and skipped: a broken plugin must not
   * break the page it hooks into.
   */
  apply<K extends HookName>(name: K, value: HookValue<K>, context: HookContext<K>): HookValue<K> {
    let current = value;
    for (const { handler } of [...(this.handlers.get(name) ?? [])]) {
      try {
        current = handler(current as never, context as never) as HookValue<K>;
      } catch (error) {
        console.error("microvac: hook handler failed", name, error);
      }
    }
    return current;
  }
}

/**
 * Entry point for Paperclip UI code: applies a hook point through the page's
 * browser kernel, or returns `value` unchanged when no kernel runs (tests, a
 * page not served by the server kernel).
 */
export function applyHook<K extends HookName>(name: K, value: HookValue<K>, context: HookContext<K>): HookValue<K> {
  return activeHooks ? activeHooks.apply(name, value, context) : value;
}
