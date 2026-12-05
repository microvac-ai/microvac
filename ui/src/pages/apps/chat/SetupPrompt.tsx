import { t as T } from "@/i18n";
export { AgentSetupPrompt as SetupPrompt } from "@/components/AgentSetupPrompt";

export function buildSetupPrompt(instanceUrl: string, instructions: string) {
  let instanceOrigin: string | null = null;
  try {
    const url = new URL(instanceUrl);
    if (url.protocol === "http:" || url.protocol === "https:") instanceOrigin = url.origin;
  } catch {
    // A preview can have no configured instance. Do not substitute its own URL.
  }
  const context = instanceOrigin
    ? T("pages.apps.chat.SetupPrompt.productInstanceUrlInstanceorigin", { instanceOrigin, product: "Paperclip" })
    : T("pages.apps.chat.SetupPrompt.productInstanceUrlIs", { product: "Paperclip" });
  return `${context}\n\n${instructions}`;
}
