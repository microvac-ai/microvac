/**
 * Client face of the `archify` plugin (MON-1484): the Archify page and its
 * sidebar entry, given to the `archify` page slot (the report list, and one
 * report full screen, MON-1803), and the project page's latest report
 * shortcut (`paperclip.toolbarButton` kernel slot, MON-1803).
 */
import { t } from "./i18n.js";
import { ArchifyIcon } from "./icon.js";
import { ArchifyPage } from "./page.js";
import { ProjectShortcut } from "./project-shortcut.js";
import { LicenseSettings } from "./license-settings.js";

export const name = "@microvac/plugin-archify";
export const inject = ["pages", "slots"];

/** `paperclipSlotKey("toolbarButton")` in `ui/src/microvac/kernel/paperclip-slots.tsx`. */
export const TOOLBAR_BUTTON_SLOT = "paperclip.toolbarButton";

interface ArchifyContext {
  pages: {
    provide(
      slot: string,
      occupant: { id: string; component: unknown; navigation?: { label: string | (() => string); icon: unknown; to: string } },
    ): () => void;
  };
  slots: {
    register(options: { name: string; id: string }, component: (props: never) => unknown): () => void;
  };
  effect(start: () => () => void, label?: string): unknown;
}

function SettingsOccupant(props: { context?: { pluginName?: string } }) {
  return props.context?.pluginName === name ? <LicenseSettings /> : null;
}

export function apply(ctx: ArchifyContext) {
  ctx.pages.provide("archify", {
    id: name,
    component: ArchifyPage,
    navigation: { label: () => t("nav.archify"), icon: ArchifyIcon, to: "/archify" },
  });
  ctx.effect(() => ctx.slots.register({ name: TOOLBAR_BUTTON_SLOT, id: name }, ProjectShortcut), "archify: project page shortcut");
  ctx.effect(() => ctx.slots.register({ name: "microvac.plugin-settings", id: name }, SettingsOccupant), "archify: license information");
}
