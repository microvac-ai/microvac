/**
 * Shape of the kernel context this plugin needs (MON-1842). Declared locally
 * so the plugin never imports server runtime code directly; it only receives
 * `ctx` at `apply(ctx)` time, matching the other bundled `microvac-*` plugins.
 */
export interface SecretRequestPort {
  applyScopeEnv(value: unknown, context: unknown): Promise<unknown>;
}

export interface HookRegistry {
  register(name: string, handler: (...args: unknown[]) => unknown): void;
}

export interface MicrovacPorts {
  open(name: "secretRequestPort"): SecretRequestPort;
}

export interface HostContext {
  hooks: HookRegistry;
  microvacPorts: MicrovacPorts;
}

export declare const inject: string[];
export declare function apply(ctx: HostContext): void;
