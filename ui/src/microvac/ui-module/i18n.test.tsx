// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { i18n } from "@/i18n";
import { microvacUi } from "./index";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const messages = {
  en: { page: { title: "Blocked", count_one: "{{count}} task", count_other: "{{count}} tasks" } },
  fr: { page: { title: "Bloquées", count_one: "{{count}} tâche", count_other: "{{count}} tâches" } },
};

let root: Root | undefined;

afterEach(async () => {
  act(() => root?.unmount());
  root = undefined;
  await i18n.changeLanguage("en");
});

describe("Microvac UI 1.5 translation", () => {
  it("returns the plugin's text in the UI language, English when a language is missing", async () => {
    const t = microvacUi.i18n.register("test-plugin", messages);
    expect(t("page.title")).toBe("Blocked");
    await i18n.changeLanguage("fr");
    expect(t("page.title")).toBe("Bloquées");
    expect(t("page.count", { count: 2 })).toBe("2 tâches");
    await i18n.changeLanguage("de");
    expect(t("page.title")).toBe("Blocked");
  });

  it("keeps plugin namespaces apart from the host's keys", () => {
    const t = microvacUi.i18n.register("other-plugin", { en: { page: { title: "Other" } } });
    expect(t("page.title")).toBe("Other");
    expect(microvacUi.i18n.register("test-plugin", messages)("page.title")).toBe("Blocked");
  });

  it("refuses messages without English and invalid namespaces", () => {
    expect(() => microvacUi.i18n.register("no-english", { fr: { a: "b" } })).toThrow(/English/);
    expect(() => microvacUi.i18n.register("bad ns", messages)).toThrow(/namespace/);
  });

  it("renders a component again when the language changes", async () => {
    microvacUi.i18n.register("test-plugin", messages);
    function Title() {
      const { t } = microvacUi.i18n.useTranslation("test-plugin");
      return <h1>{t("page.title")}</h1>;
    }
    const container = document.body.appendChild(document.createElement("div"));
    root = createRoot(container);
    act(() => root!.render(<Title />));
    expect(container.textContent).toBe("Blocked");
    await act(async () => {
      await i18n.changeLanguage("fr");
    });
    expect(container.textContent).toBe("Bloquées");
  });
});
