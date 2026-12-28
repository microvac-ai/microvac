/** Types of the host face (`index.js`), for TypeScript callers such as the server's core port tests. */
export declare const name: string;
export declare const inject: string[];
export declare function apply(ctx: {
  microvacPorts: { open(name: "corePort"): { connect(needs: { secrets: readonly string[] }): unknown; serve(routes: never): () => void } };
  effect(start: () => () => void, label?: string): unknown;
}): void;
