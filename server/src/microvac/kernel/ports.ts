import { Context, Service } from "@deepseek-ai/cordis";

declare module "@deepseek-ai/cordis" {
  interface Context {
    microvacPorts: MicrovacPorts;
  }
}

/** Builds a port in the context of the plugin that opens it; the port's effects stop with that plugin. */
export type PortFactory = (owner: Context) => unknown;

/**
 * Kernel registry of the server sides plugins open (MON-1837). The kernel
 * declares each port without starting it; a plugin opens its port in its own
 * context, so the port starts and stops with the plugin and never shows as a
 * separate built-in.
 */
export class MicrovacPorts extends Service {
  constructor(
    ctx: Context,
    private readonly factories: Readonly<Record<string, PortFactory>>,
  ) {
    super(ctx, "microvacPorts");
  }

  /** Opens `name` for the calling plugin. */
  open<T = unknown>(name: string): T {
    const factory = Object.hasOwn(this.factories, name) ? this.factories[name] : undefined;
    if (!factory) throw new Error(`Microvac has no port named "${name}"`);
    return factory(this.ctx) as T;
  }
}

export function microvacPortsPlugin(factories: Record<string, PortFactory>) {
  return {
    name: "microvac/ports",
    apply(ctx: Context) {
      ctx.plugin(MicrovacPorts, factories);
    },
  };
}
