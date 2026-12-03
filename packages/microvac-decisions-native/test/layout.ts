/**
 * jsdom lays nothing out: this gives elements a height from their text, so
 * a long question overflows its folded box (4 lines, 96 px) as in a browser.
 */
const FOLDED_HEIGHT = 96;

function naturalHeight(element: HTMLElement): number {
  return (element.textContent ?? "").length > 200 ? 400 : 40;
}

function folded(element: HTMLElement): boolean {
  const state = element.getAttribute("data-microvac-fold");
  return state === "folded" || state === "overflow";
}

export function installTextLayout(): () => void {
  const proto = HTMLElement.prototype;
  const saved = {
    scrollHeight: Object.getOwnPropertyDescriptor(proto, "scrollHeight"),
    clientHeight: Object.getOwnPropertyDescriptor(proto, "clientHeight"),
  };
  Object.defineProperty(proto, "scrollHeight", {
    configurable: true,
    get(this: HTMLElement) {
      return naturalHeight(this);
    },
  });
  Object.defineProperty(proto, "clientHeight", {
    configurable: true,
    get(this: HTMLElement) {
      const height = naturalHeight(this);
      return folded(this) ? Math.min(height, FOLDED_HEIGHT) : height;
    },
  });
  return () => {
    for (const [key, descriptor] of Object.entries(saved)) {
      if (descriptor) Object.defineProperty(proto, key, descriptor);
      else delete (proto as unknown as Record<string, unknown>)[key];
    }
  };
}
