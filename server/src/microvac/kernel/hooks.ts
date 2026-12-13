import { Context, Service } from "@deepseek-ai/cordis";

/**
 * Hook points the legacy Paperclip server exposes to Cordis plugins.
 *
 * Each entry maps a hook point name to the value it transforms and the
 * read-only context passed alongside. Plugins augment this interface:
 *
 *     declare module "../kernel/hooks.js" {
 *       interface HookPoints {
 *         "issue/create-input": { value: CreateIssueInput; context: { companyId: string } };
 *       }
 *     }
 */
export interface HookPoints {}

export type HookName = keyof HookPoints & string;
type HookValue<K extends HookName> = HookPoints[K] extends { value: infer V } ? V : never;
type HookContext<K extends HookName> = HookPoints[K] extends { context: infer C } ? C : never;

export type HookHandler<K extends HookName> = (
  value: HookValue<K>,
  context: HookContext<K>,
) => HookValue<K> | Promise<HookValue<K>>;

export interface HookOptions {
  /** Lower runs first. Handlers with the same priority run in registration order. Default 0. */
  priority?: number;
}

type RegisteredHandler = { handler: HookHandler<HookName>; priority: number; order: number };

declare module "@deepseek-ai/cordis" {
  interface Context {
    hooks: HookRegistry;
  }
}

let activeRegistry: HookRegistry | null = null;

/**
 * Kernel service behind every hook point. A handler belongs to the plugin
 * that registered it and is removed when that plugin stops.
 */
export class HookRegistry extends Service {
  private readonly handlers = new Map<string, RegisteredHandler[]>();
  private counter = 0;

  constructor(ctx: Context) {
    super(ctx, "hooks");
    ctx.effect(() => {
      activeRegistry = this;
      return () => {
        if (activeRegistry === this) activeRegistry = null;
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

  /** Whether a plugin fills `name`. */
  has(name: HookName): boolean {
    return (this.handlers.get(name)?.length ?? 0) > 0;
  }

  /** Runs the handlers of `name` in order, each receiving the previous result. */
  async apply<K extends HookName>(name: K, value: HookValue<K>, context: HookContext<K>): Promise<HookValue<K>> {
    let current = value;
    for (const { handler } of [...(this.handlers.get(name) ?? [])]) {
      current = (await handler(current as never, context as never)) as HookValue<K>;
    }
    return current;
  }
}

/**
 * Entry point for upstream code: applies a hook point through the running
 * kernel, or returns `value` unchanged when no kernel is running (tests,
 * scripts that import server modules directly).
 */
export function applyHook<K extends HookName>(name: K, value: HookValue<K>, context: HookContext<K>): Promise<HookValue<K>> {
  return activeRegistry ? activeRegistry.apply(name, value, context) : Promise.resolve(value);
}

/** Whether a running plugin fills `name`; false when no kernel is running. */
export function hasHook(name: HookName): boolean {
  return activeRegistry ? activeRegistry.has(name) : false;
}
