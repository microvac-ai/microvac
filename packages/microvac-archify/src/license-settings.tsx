import { useT } from "./i18n.js";

export function LicenseSettings() {
  const t = useT();
  return (
    <details className="text-sm">
      <summary className="cursor-pointer font-medium">ⓘ {t("page.licenses.title")}</summary>
      <p className="mt-2 text-muted-foreground">
        {t("page.licenses.summary")} {" "}
        <a href="https://github.com/microvac-ai/microvac/blob/rc/server/doc/archify-distribution/README.md" target="_blank" rel="noreferrer" className="underline">
          {t("page.licenses.link")}
        </a>
      </p>
    </details>
  );
}
