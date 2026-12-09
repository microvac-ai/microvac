/** Types of the host face (`index.js`), for TypeScript callers such as the server tests. */
export declare const name: string;
export declare const inject: string[];
export declare function apply(
  ctx: {
    secretProviders: { provide(provider: any): () => void; host: unknown; errors: unknown };
    effect(start: () => () => void, label?: string): unknown;
  },
  config?: { bwPath?: string | null; download?: boolean },
): void;
