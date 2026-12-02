import { describe, expect, it, vi } from "vitest";
import { hasMicrovacProvenance, type FetchLike } from "./provenance.js";

const integrity = `sha512-${Buffer.from("tarball-digest").toString("base64")}`;
const digest = Buffer.from("tarball-digest").toString("hex");

function attestation(repository: string, subject = "pkg:npm/@microvac/plugin-ci@1.0.0", sha512 = digest) {
  const statement = {
    subject: [{ name: subject, digest: { sha512 } }],
    predicate: { buildDefinition: { externalParameters: { workflow: { repository, path: ".github/workflows/release.yml" } } } },
  };
  return {
    predicateType: "https://slsa.dev/provenance/v1",
    bundle: { dsseEnvelope: { payload: Buffer.from(JSON.stringify(statement)).toString("base64") } },
  };
}

function registry(...attestations: unknown[]): FetchLike {
  return vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ attestations }) }));
}

const url = "https://registry.npmjs.org/-/npm/v1/attestations/@microvac/plugin-ci@1.0.0";

describe("hasMicrovacProvenance", () => {
  it("accepts a provenance built from a microvac-ai repository for this exact tarball", async () => {
    expect(await hasMicrovacProvenance(registry(attestation("https://github.com/microvac-ai/plugins")), url, "@microvac/plugin-ci", "1.0.0", integrity)).toBe(true);
  });

  it("refuses another org, even one whose name starts the same", async () => {
    expect(await hasMicrovacProvenance(registry(attestation("https://github.com/someone/plugins")), url, "@microvac/plugin-ci", "1.0.0", integrity)).toBe(false);
    expect(await hasMicrovacProvenance(registry(attestation("https://github.com/microvac-ai-fork/plugins")), url, "@microvac/plugin-ci", "1.0.0", integrity)).toBe(false);
  });

  it("refuses a statement about another version or another tarball", async () => {
    const repo = "https://github.com/microvac-ai/plugins";
    expect(await hasMicrovacProvenance(registry(attestation(repo, "pkg:npm/@microvac/plugin-ci@0.9.0")), url, "@microvac/plugin-ci", "1.0.0", integrity)).toBe(false);
    expect(await hasMicrovacProvenance(registry(attestation(repo, undefined, "00ff")), url, "@microvac/plugin-ci", "1.0.0", integrity)).toBe(false);
  });

  it("never asks the registry for a package outside @microvac or without attestations", async () => {
    const fetchImpl = registry(attestation("https://github.com/microvac-ai/plugins"));
    expect(await hasMicrovacProvenance(fetchImpl, url, "microvac-plugin-ci", "1.0.0", integrity)).toBe(false);
    expect(await hasMicrovacProvenance(fetchImpl, null, "@microvac/plugin-ci", "1.0.0", integrity)).toBe(false);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("answers false when the registry fails", async () => {
    const failing: FetchLike = async () => {
      throw new Error("offline");
    };
    expect(await hasMicrovacProvenance(failing, url, "@microvac/plugin-ci", "1.0.0", integrity)).toBe(false);
    const notFound: FetchLike = async () => ({ ok: false, status: 404, json: async () => ({}) });
    expect(await hasMicrovacProvenance(notFound, url, "@microvac/plugin-ci", "1.0.0", integrity)).toBe(false);
  });
});
