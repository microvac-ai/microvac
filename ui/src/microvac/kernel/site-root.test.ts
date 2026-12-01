// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { fromSiteRoot, loadBundleFromSiteRoot } from "./site-root";

describe("fromSiteRoot", () => {
  const origin = "http://127.0.0.1:3290";

  it("resolves the document-relative references of the module system against the site root", () => {
    expect(fromSiteRoot("plugins/??@a/b/client.js,@c/d/client.js&rev=1", origin)).toBe(
      "http://127.0.0.1:3290/plugins/??@a/b/client.js,@c/d/client.js&rev=1",
    );
    expect(fromSiteRoot("plugins/@a/b/assets/icon.svg", origin)).toBe("http://127.0.0.1:3290/plugins/@a/b/assets/icon.svg");
  });

  it("keeps rooted and absolute references", () => {
    expect(fromSiteRoot("/plugins/x.js", origin)).toBe("http://127.0.0.1:3290/plugins/x.js");
    expect(fromSiteRoot("https://cdn.example/x.js", origin)).toBe("https://cdn.example/x.js");
  });
});

describe("loadBundleFromSiteRoot", () => {
  afterEach(() => {
    window.history.replaceState(null, "", "/");
    for (const script of document.head.querySelectorAll("script")) script.remove();
  });

  it("loads a bundle from the site root while the page is on a deep route", async () => {
    window.history.replaceState(null, "", "/ESS/issues");
    const loading = loadBundleFromSiteRoot("plugins/x/client.js&rev=1");
    const script = document.head.querySelector("script")!;
    expect(script.src).toBe(`${window.location.origin}/plugins/x/client.js&rev=1`);
    expect(script.async).toBe(true);
    script.dispatchEvent(new Event("load"));
    await loading;
    expect(document.head.querySelector("script")).toBeNull();
  });

  it("rejects, naming the bundle, when the script fails", async () => {
    const loading = loadBundleFromSiteRoot("plugins/y/client.js");
    document.head.querySelector("script")!.dispatchEvent(new Event("error"));
    await expect(loading).rejects.toThrow(/plugins\/y\/client\.js/);
    expect(document.head.querySelector("script")).toBeNull();
  });
});
