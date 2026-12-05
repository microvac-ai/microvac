import { t as T } from "@/i18n";
import type { AgentConfigurationDocument } from "@paperclipai/shared";
import { chatEndpointsApi } from "../../api/chatEndpoints";
import { equal, type AgentConfigurationSnapshot } from "./load";
import { requireItem, requireExplicitFields, unique, type AddConfigurationStep } from "./steps";

export function planChannelChanges(snapshot: AgentConfigurationSnapshot, document: AgentConfigurationDocument, add: AddConfigurationStep) {
  const { id: agentId, companyId } = snapshot.agent;
  const before = snapshot.document.spec.channels!;
  const next = document.spec.channels;
  if (next) {
    unique(next.map(row => row.id), "channels");
    for (const row of next) {
      const previous = requireItem(before, channel => channel.id === row.id, T("lib.agentConfiguration.channels.channelId", { id: row.id }));
      if (row.provider !== previous.provider) throw new Error(T("lib.agentConfiguration.channels.aChannelProviderCannot"));
      unique(row.resources.map(resource => resource.id), `channels.${row.id}.resources`);
      for (const resource of row.resources) {
        const existing = requireItem(previous.resources, value => value.id === resource.id, T("lib.agentConfiguration.channels.channelResourceId", { id: resource.id }));
        requireExplicitFields(existing, resource, `channels.${row.id}.resources.${resource.id}`);
      }
      if (!equal(previous.settings, row.settings)) {
        requireExplicitFields(previous.settings, row.settings, `channels.${row.id}.settings`);
        const changes = Object.fromEntries(Object.entries(row.settings).filter(([key, value]) =>
          !equal(value, previous.settings[key as keyof typeof previous.settings])));
        add(T("lib.agentConfiguration.channels.channelSettingsId", { id: row.id }), () => chatEndpointsApi.update(row.id, changes));
      }
      const resources = previous.resources.map(resource => row.resources.find(value => value.id === resource.id) ?? { ...resource, enabled: false });
      if (!equal(previous.resources, resources)) {
        add(T("lib.agentConfiguration.channels.channelResourcesId", { id: row.id }), () => chatEndpointsApi.updateResources(row.id, resources));
      }
    }
    for (const previous of before) if (!next.some(row => row.id === previous.id)) {
      add(T("lib.agentConfiguration.channels.removeChannelId", { id: previous.id }), () => chatEndpointsApi.setup(previous.id, { action: "remove" }));
    }
  }
  const operations = document.spec.channelOperations;
  if (!operations) return;
  unique(operations.setup.map(row => row.id), "channelOperations.setup");
  for (const input of operations.create) add(T("lib.agentConfiguration.channels.createProviderChannel", { provider: input.provider }), () => chatEndpointsApi.create(companyId, { ...input, assignedAgentId: agentId }));
  for (const operation of operations.setup) {
    const previous = requireItem(before, channel => channel.id === operation.id, T("lib.agentConfiguration.channels.channelId", { id: operation.id }));
    if (operation.input.action === "remove" && next && !equal(next.find(row => row.id === operation.id), previous)) throw new Error(T("lib.agentConfiguration.channels.channelIdCannotBe", { id: operation.id }));
    if (next && !next.some(row => row.id === operation.id)) throw new Error(T("lib.agentConfiguration.channels.channelIdIsBoth", { id: operation.id }));
    add(T("lib.agentConfiguration.channels.channelActionId", { action: operation.input.action, id: operation.id }), () => chatEndpointsApi.setup(operation.id, operation.input));
  }
  unique(operations.revokeIdentityLinks.map(row => `${row.endpointId}/${row.principalId}`), "channelOperations.revokeIdentityLinks");
  for (const operation of operations.revokeIdentityLinks) {
    if ((next && !next.some(row => row.id === operation.endpointId)) || operations.setup.some(row => row.id === operation.endpointId && row.input.action === "remove")) throw new Error(T("lib.agentConfiguration.channels.channelEndpointidCannotBe", { endpointId: operation.endpointId }));
    const channel = requireItem(snapshot.channels, row => row.detail.id === operation.endpointId, T("lib.agentConfiguration.channels.channelEndpointid", { endpointId: operation.endpointId }));
    requireItem(channel.principals, row => row.principalId === operation.principalId, T("lib.agentConfiguration.channels.identityPrincipalid", { principalId: operation.principalId }));
    add(T("lib.agentConfiguration.channels.revokeChannelIdentityPrincipalid", { principalId: operation.principalId }), () => chatEndpointsApi.revokeLink(operation.endpointId, operation.principalId));
  }
}
