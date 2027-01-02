/**
 * Client face of the `home-overview` plugin (MON-1843, ADR 0040): the macro
 * overview home page, which gets the view by subject (ADR 0047), and the same page's All
 * companies block (`home` slot, ADR 0026). Enabled by default; its page
 * slot's fallback (`App.tsx`, `MicrovacCompanyOutlet.tsx`) is the classic
 * Dashboard, so `/home` and `/ALL-COMPANIES/home` stay reachable while the
 * plugin is off. It also shows the subject of a task on the task page (ADR 0048).
 */
import { upstream } from "@microvac/ui";
import { SubjectHome } from "./SubjectHome.js";
import { SubjectPicker, type TaskSlotProps } from "./SubjectPicker.js";

export const name = "@microvac/plugin-home-overview";
export const inject = ["pages", "slots"];

/** `paperclipSlotKey("taskDetailView")` in `ui/src/microvac/kernel/paperclip-slots.tsx`. */
const TASK_DETAIL_VIEW_SLOT = "paperclip.taskDetailView";

interface PagesContext {
  pages: {
    provide(slot: string, occupant: { id: string; component: unknown }): () => void;
  };
  slots: { register(options: { name: string; id: string }, component: (props: TaskSlotProps) => unknown): () => void };
  effect(start: () => () => void, label?: string): unknown;
}

export function apply(ctx: PagesContext) {
  ctx.pages.provide("home", { id: name, component: () => <upstream.HomePage SubjectsView={SubjectHome} /> });
  ctx.pages.provide("home-all-companies", { id: name, component: () => <upstream.AllCompaniesHomePage SubjectsView={SubjectHome} /> });
  ctx.effect(() => ctx.slots.register({ name: TASK_DETAIL_VIEW_SLOT, id: name }, SubjectPicker), "home-overview: subject of a task");
}
