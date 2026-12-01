/**
 * Browser stand-in for the Node built-ins `@deepseek-ai/cordis-plugin-loader`
 * imports. In the browser kernel the loader always imports through the module
 * system (`loader.internal`), so these paths only run on a misconfiguration
 * and fail loudly.
 */
function unavailable(name: string): never {
  throw new Error(`microvac: ${name} is not available in the browser kernel`);
}

export function createRequire(): never {
  return unavailable("node:module createRequire");
}

const nodeBuiltin = new Proxy(
  {},
  {
    get: (_target, property) => (typeof property === "string" ? () => unavailable(`node built-in ${property}`) : undefined),
  },
);

export default nodeBuiltin;
