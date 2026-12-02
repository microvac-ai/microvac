/**
 * Trust levels of a plugin (ADR 0011). Every install popup and every row of
 * Settings > Plugins shows one. Internal and official levels confirm with
 * Install/Cancel; community and custom levels require a checkbox.
 */

export const MICROVAC_TRUST_LEVELS = [
  "internal",
  "official-microvac",
  "official-dsh",
  "official-paperclip",
  "community-microvac",
  "community-dsh",
  "community-paperclip",
  "custom",
] as const;

export type MicrovacTrustLevel = (typeof MICROVAC_TRUST_LEVELS)[number];

export const MICROVAC_TRUST_LEVEL_LABELS: Record<MicrovacTrustLevel, string> = {
  internal: "Internal",
  "official-microvac": "Official Microvac",
  "official-dsh": "Official DSH",
  "official-paperclip": "Official Paperclip",
  "community-microvac": "Microvac community",
  "community-dsh": "DSH community",
  "community-paperclip": "Paperclip community",
  custom: "Custom",
};

/** Ecosystem a package comes from: the marketplace source that listed it, or its npm keywords. */
export type MicrovacPluginEcosystem = "microvac" | "dsh" | "paperclip" | "custom";

/** GitHub organisation an official Microvac package must be built from (npm provenance). */
export const MICROVAC_PROVENANCE_ORG = "github.com/microvac-ai";

export interface TrustInput {
  packageName: string;
  ecosystem: MicrovacPluginEcosystem;
  /** Shipped with Microvac (kernel built-in or bundled package). */
  internal?: boolean;
  /** The registry's npm provenance attestation points at `github.com/microvac-ai`. */
  microvacProvenance?: boolean;
}

/**
 * Trust level of a package. "Official Microvac" needs the `@microvac` scope
 * and a provenance attestation from Microvac's GitHub organisation; the DSH
 * and Paperclip official levels rest on the npm scope only (their packages
 * carry no provenance).
 */
export function classifyTrust({ packageName, ecosystem, internal, microvacProvenance }: TrustInput): MicrovacTrustLevel {
  if (internal) return "internal";
  if (packageName.startsWith("@microvac/") && microvacProvenance) return "official-microvac";
  if (packageName.startsWith("@deepseek-ai/")) return "official-dsh";
  if (packageName.startsWith("@paperclipai/")) return "official-paperclip";
  switch (ecosystem) {
    case "microvac":
      return "community-microvac";
    case "dsh":
      return "community-dsh";
    case "paperclip":
      return "community-paperclip";
    default:
      return "custom";
  }
}

/** True when installing at this level requires ticking the rights checkbox. */
export function trustNeedsConsent(level: MicrovacTrustLevel): boolean {
  return level.startsWith("community-") || level === "custom";
}

/** Ecosystem declared by a package's own metadata (`keywords`, the DSH `dsh` field). */
export function ecosystemFromPackage(pkg: { keywords?: unknown; dsh?: unknown }): MicrovacPluginEcosystem {
  const keywords = Array.isArray(pkg.keywords) ? pkg.keywords.filter((k): k is string => typeof k === "string") : [];
  if (keywords.includes("microvac-plugin")) return "microvac";
  if (keywords.includes("dsh-plugin") || (pkg.dsh !== undefined && pkg.dsh !== null)) return "dsh";
  if (keywords.includes("paperclip-plugin") || keywords.includes("paperclip-adapter")) return "paperclip";
  return "custom";
}

/**
 * Readable name of a plugin package: scope, `cordis:` prefix and a leading
 * `plugin-` dropped, words capitalised once. `@microvac/plugin-issue-defaults`
 * reads "Issue defaults".
 */
export function pluginDisplayName(name: string): string {
  const base = name.replace(/^cordis:/, "").split("/").at(-1) ?? name;
  const words = base
    .replace(/^(?:paperclip-|dsh-|microvac-)?plugin-/, "")
    .split(/[-_.]+/)
    .filter(Boolean);
  if (words.length === 0) return name;
  const text = words.join(" ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}
