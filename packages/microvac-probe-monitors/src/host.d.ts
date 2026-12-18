export const name: "@microvac/plugin-probe-monitors";
export const inject: readonly ["microvacPorts"];
export function apply(ctx: {
  microvacPorts: { open<T>(name: string): T };
  effect(start: () => () => void, label?: string): unknown;
}): void;
