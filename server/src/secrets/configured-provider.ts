import { isBuiltinSecretProvider, type SecretProvider } from "@paperclipai/shared";

export function getConfiguredSecretProvider(): SecretProvider {
  const configuredProvider = process.env.PAPERCLIP_SECRETS_PROVIDER;
  return configuredProvider && isBuiltinSecretProvider(configuredProvider)
    ? configuredProvider
    : "local_encrypted";
}
