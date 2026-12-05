import { t as T } from "@/i18n";
import animatedHero from "../../../announcements/examples/animated/assets/78bafb6adbfd9da899cdbb5d934b4c0b9df5d419d6f0a5104a87a7b25dcc6bd8.html?raw";
import type { Announcement } from "@paperclipai/shared";

/** Design guide / Storybook only. Never a runtime feed fallback. */
export const announcementPreview: Announcement = {
  id: "preview-work-together",
  get eyebrow() { return T("lib.announcementPreview.newInProduct", { product: "Paperclip" }); },
  get title() { return T("lib.announcementPreview.giveYourNextIdea"); },
  get description() { return T("lib.announcementPreview.bringAgentsProjectsAnd", { product: "Paperclip" }); },
  image: { path: `assets/${"0".repeat(64)}.png`, get alt() { return T("lib.announcementPreview.productIdeasBecomeWork", { product: "Paperclip" }); } },
  secondaryLink: { kind: "external", get label() { return T("lib.announcementPreview.learnMore"); }, url: "https://paperclip.ing" },
  primaryAction: { kind: "route", get label() { return T("lib.announcementPreview.exploreYourProjects"); }, path: "/projects" },
};

export const announcementAnimationPreview: Announcement = {
  ...announcementPreview,
  animation: { path: "assets/78bafb6adbfd9da899cdbb5d934b4c0b9df5d419d6f0a5104a87a7b25dcc6bd8.html", get alt() { return T("lib.announcementPreview.agentsPlanBuildAnd"); } },
};
export const announcementAnimationPreviewSrc = `data:text/html;charset=utf-8,${encodeURIComponent(animatedHero)}`;
