// @ts-check

/**
 * @param {string} companyId
 * @param {string} issueId
 * @param {import('./types.js').PrCiCredentialSources} sources
 * @returns {Promise<import('./types.js').PrCiCredential | null>}
 */
export async function resolvePrCiCredential(companyId, issueId, sources) {
  const issue = await sources.issue(companyId, issueId);
  const managed = await sources.managed(companyId, {
    issueId, responsibleUserId: issue?.responsibleUserId ?? null, agentId: issue?.assigneeAgentId ?? null,
  }).catch(() => ({ configured: false, credential: undefined }));
  if (managed.configured && managed.credential?.token) {
    return { token: managed.credential.token, source: "managed_connection" };
  }
  return sources.legacy(companyId);
}
