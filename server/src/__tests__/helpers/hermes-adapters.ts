import { hermesServerAdapters } from "@paperclipai/hermes-paperclip-adapter/cordis";
import { provideBuiltinServerAdapter } from "../../adapters/registry.js";

/**
 * Microvac: in the server the kernel's Hermes plugin provides hermes_local and
 * hermes_gateway. Tests that run server modules without the kernel and need
 * those adapters provide them the same way. Returns a function that removes them.
 */
export function provideHermesAdapters(): () => void {
  const removers = hermesServerAdapters().map((adapter) => provideBuiltinServerAdapter(adapter));
  return () => {
    for (const remove of removers.reverse()) remove();
  };
}
