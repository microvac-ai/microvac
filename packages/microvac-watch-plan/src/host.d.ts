/** Types of the host face (`index.js`), for TypeScript callers such as the server tests. */
export declare const name: string;
export declare const inject: string[];
export declare function apply(ctx: {
  microvacPorts: { open(name: "watchPlanPort"): { serve(): () => void } };
  effect(start: () => () => void, label?: string): unknown;
}): void;
