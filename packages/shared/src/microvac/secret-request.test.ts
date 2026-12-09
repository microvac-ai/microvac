import { describe, expect, it } from "vitest";
import {
  createIssueThreadInteractionSchema,
  fulfilSecretRequestSchema,
  ISSUE_THREAD_INTERACTION_KINDS,
  respondAnyIssueThreadInteractionSchema,
  SECRET_REQUEST_MAX_VALUE_BYTES,
  secretRequestEnvKey,
  secretRequestPayloadSchema,
} from "../index.js";

const request = {
  kind: "request_secret" as const,
  payload: { name: "openai/api-key", justification: "The research task calls the OpenAI API." },
};

describe("secret request contract (ADR 0019)", () => {
  it("is an interaction kind", () => {
    expect(ISSUE_THREAD_INTERACTION_KINDS).toContain("request_secret");
  });

  it("defaults the environment variable and the scope, and never takes a value or a requester from the agent", () => {
    const parsed = createIssueThreadInteractionSchema.parse({
      ...request,
      payload: { ...request.payload, value: "sk-leak", requesterAgentId: "11111111-1111-4111-8111-111111111111" },
    });
    expect(parsed.payload).toEqual({
      name: "openai/api-key",
      description: null,
      justification: "The research task calls the OpenAI API.",
      suggestedScope: { kind: "requester" },
      envKey: "OPENAI_API_KEY",
      requesterAgentId: null,
      // Ordinary request cards carry no vault unlock; only the server posts one (ADR 0023).
      vaultUnlock: null,
    });
    expect(secretRequestPayloadSchema.parse(parsed.payload)).not.toHaveProperty("value");
  });

  it("refuses a bad name, a bad environment variable or an empty agent list", () => {
    expect(createIssueThreadInteractionSchema.safeParse({ ...request, payload: { ...request.payload, name: "a//b" } }).success).toBe(false);
    expect(createIssueThreadInteractionSchema.safeParse({ ...request, payload: { ...request.payload, envKey: "1BAD" } }).success).toBe(false);
    expect(createIssueThreadInteractionSchema.safeParse({
      ...request, payload: { ...request.payload, suggestedScope: { kind: "agents", agentIds: [] } },
    }).success).toBe(false);
  });

  it("maps names to environment variables", () => {
    expect(secretRequestEnvKey("github/token")).toBe("GITHUB_TOKEN");
    expect(secretRequestEnvKey("2fa seed")).toBe("_2FA_SEED");
  });

  it("caps the value at 64 KB of UTF-8", () => {
    expect(fulfilSecretRequestSchema.safeParse({ value: "é".repeat(SECRET_REQUEST_MAX_VALUE_BYTES / 2), scope: { kind: "all" } }).success).toBe(true);
    expect(fulfilSecretRequestSchema.safeParse({ value: "é".repeat(SECRET_REQUEST_MAX_VALUE_BYTES / 2 + 1), scope: { kind: "all" } }).success).toBe(false);
    expect(fulfilSecretRequestSchema.safeParse({ value: "", scope: { kind: "all" } }).success).toBe(false);
  });

  it("has no generic /respond body: values only travel through the fulfil route", () => {
    expect(respondAnyIssueThreadInteractionSchema.safeParse({ value: "sk", scope: { kind: "all" } }).success).toBe(false);
  });
});
