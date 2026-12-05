// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { i18n, t } from "@/i18n";
import { LocaleRemount } from "./LocaleGate";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function PlainText() {
  return <p>{t("app.noCompanies.newCompany")}</p>;
}

describe("LocaleRemount", () => {
  afterEach(async () => {
    await act(async () => {
      await i18n.changeLanguage("en");
    });
  });

  it("renders text read with the plain t function again in the new language", async () => {
    await act(async () => {
      await i18n.changeLanguage("en");
    });
    const container = document.createElement("div");
    const root = createRoot(container);
    await act(async () => root.render(<LocaleRemount><PlainText /></LocaleRemount>));
    const english = container.textContent;

    await act(async () => {
      await i18n.changeLanguage("fr");
    });

    expect(container.textContent).toBe(i18n.getFixedT("fr")("app.noCompanies.newCompany"));
    expect(container.textContent).not.toBe(english);
    await act(async () => root.unmount());
  });
});
