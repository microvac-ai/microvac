import { MICROVAC_PROVENANCE_ORG } from "@paperclipai/shared";

export type FetchLike = (url: string, init?: { signal?: AbortSignal; headers?: Record<string, string> }) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}>;

const ATTESTATION_TIMEOUT_MS = 15_000;
const SLSA_PROVENANCE = "https://slsa.dev/provenance/v1";

/** Hex of the sha512 a registry integrity (`sha512-<base64>`) carries, or null. */
function sha512Hex(integrity: string): string | null {
  const match = /^sha512-([A-Za-z0-9+/=]+)$/.exec(integrity.trim());
  return match ? Buffer.from(match[1]!, "base64").toString("hex") : null;
}

/**
 * True when the registry's SLSA provenance attestation of `name@version`
 * says the tarball with this integrity was built from a repository of
 * `github.com/microvac-ai` (ADR 0011, "official Microvac").
 *
 * It reads the statement the registry serves; it does not verify the
 * Sigstore signature again (the registry checked it at publish time, and
 * `npm audit signatures` can re-check it). Any doubt answers false: the
 * package then shows as Microvac community, which asks for explicit consent.
 */
export async function hasMicrovacProvenance(
  fetchImpl: FetchLike,
  attestationsUrl: string | null,
  name: string,
  version: string,
  integrity: string,
): Promise<boolean> {
  if (!attestationsUrl || !name.startsWith("@microvac/")) return false;
  const digest = sha512Hex(integrity);
  if (!digest) return false;
  try {
    const response = await fetchImpl(attestationsUrl, { signal: AbortSignal.timeout(ATTESTATION_TIMEOUT_MS) });
    if (!response.ok) return false;
    const body = (await response.json()) as { attestations?: unknown };
    const attestations = Array.isArray(body.attestations) ? body.attestations : [];
    return attestations.some((attestation) => provenanceMatches(attestation, `pkg:npm/${name}@${version}`, digest));
  } catch {
    return false;
  }
}

function provenanceMatches(attestation: unknown, subjectName: string, digest: string): boolean {
  const { predicateType, bundle } = (attestation ?? {}) as { predicateType?: unknown; bundle?: { dsseEnvelope?: { payload?: unknown } } };
  if (predicateType !== SLSA_PROVENANCE || typeof bundle?.dsseEnvelope?.payload !== "string") return false;
  let statement: {
    subject?: { name?: unknown; digest?: { sha512?: unknown } }[];
    predicate?: { buildDefinition?: { externalParameters?: { workflow?: { repository?: unknown } } } };
  };
  try {
    statement = JSON.parse(Buffer.from(bundle.dsseEnvelope.payload, "base64").toString("utf8"));
  } catch {
    return false;
  }
  const subject = statement.subject?.some((entry) => entry.name === subjectName && entry.digest?.sha512 === digest);
  const repository = statement.predicate?.buildDefinition?.externalParameters?.workflow?.repository;
  if (!subject || typeof repository !== "string") return false;
  let url: URL;
  try {
    url = new URL(repository);
  } catch {
    return false;
  }
  const [org] = url.pathname.split("/").filter(Boolean);
  return url.protocol === "https:" && `${url.host}/${org}`.toLowerCase() === MICROVAC_PROVENANCE_ORG;
}
