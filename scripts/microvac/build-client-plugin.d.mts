export declare const PLATFORM_MODULES: readonly string[];
export declare function clientEntryOf(packageDir: string): string;
export declare function wrapForModuleLoader(id: string, code: string, uiRange?: string): string;
export declare function buildClientPlugin(options: {
  packageDir: string;
  entry?: string;
  outfile?: string;
  write?: boolean;
  minify?: boolean;
}): Promise<{ id: string; code: string; outfile: string }>;
