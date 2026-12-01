/**
 * `dsh-client-modules` hands the page document-relative references
 * (`plugins/…`), meant to resolve under the mount that served the page. The
 * Paperclip UI is a SPA served from the site root on every route, so on
 * `/ESS/issues` the browser would fetch `/ESS/plugins/…`, which answers the
 * HTML shell. These resolve them against the site root instead.
 */

/**
 * @param reference - a bundle or asset reference from the module system.
 * @param origin - the page's origin.
 * @returns the absolute URL of `reference` under the site root; rooted and
 * absolute references keep their meaning.
 */
export function fromSiteRoot(reference: string, origin: string): string {
  return new URL(reference, `${origin}/`).href;
}

/**
 * Bundle transport for the module system: the same script element as its
 * default transport, loaded from the site root.
 */
export function loadBundleFromSiteRoot(url: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.async = true;
    script.src = fromSiteRoot(url, window.location.origin);
    script.addEventListener(
      "load",
      () => {
        script.remove();
        resolve();
      },
      { once: true },
    );
    script.addEventListener(
      "error",
      () => {
        script.remove();
        reject(new Error(`microvac: bundle script ${url} failed to load`));
      },
      { once: true },
    );
    document.head.append(script);
  });
}
