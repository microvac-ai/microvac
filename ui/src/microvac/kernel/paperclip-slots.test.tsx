// @vitest-environment jsdom
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Context, Service } from "@deepseek-ai/cordis";
import {
  MICROVAC_AGENT_SETTINGS_SLOT,
  MICROVAC_PLUGIN_SETTINGS_SLOT,
  MICROVAC_SECRET_DETAIL_SLOT,
  MICROVAC_TASK_MODE_TAB_SLOT,
  PLUGIN_UI_SLOT_TYPES,
} from "@paperclipai/shared";
import { QueryClient, QueryClientProvider, useQueryClient } from "@tanstack/react-query";
import { afterEach, describe, expect, it } from "vitest";
import { ToastProvider } from "@/context/ToastContext";
import { __liveUpdatesTestUtils, useCompanyLiveEvent, useTranscriptLiveStream, type CompanyLiveEventHandler } from "@/context/LiveUpdatesProvider";
import { LiveTranscriptInterests } from "@/lib/live-transcript-interests";
import { microvacUi } from "../ui-module";
import {
  KernelSlotHost,
  MicrovacSlotHost,
  PaperclipSlotsPlugin,
  paperclipSlotKey,
  type PaperclipRootProps,
} from "./paperclip-slots";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

interface Registration {
  options: { name: string; children?: Record<string, { kind: string; scope: string }> };
  component: (props: PaperclipRootProps) => ReactNode;
  disposed: boolean;
}

interface ScopeAdapter {
  current: { getSnapshot(): unknown; subscribe(fn: () => void): () => void };
  bindingSource(target: unknown): ScopeAdapter["current"];
}

class FakeSlots extends Service {
  registrations: Registration[] = [];
  scopes = new Map<string, ScopeAdapter>();
  installScope(scope: string, adapter: ScopeAdapter) {
    this.scopes.set(scope, adapter);
  }
  constructor(ctx: Context) {
    super(ctx, "slots");
  }
  register(options: Registration["options"], component: Registration["component"]) {
    const registration: Registration = { options, component, disposed: false };
    this.registrations.push(registration);
    return () => {
      registration.disposed = true;
    };
  }
}

const roots: Root[] = [];
afterEach(() => {
  act(() => {
    for (const root of roots.splice(0)) root.unmount();
  });
  document.body.innerHTML = "";
});

function mount(node: ReactNode) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  roots.push(root);
  act(() => root.render(node));
  return container;
}

async function rootRegistration() {
  const ctx = new Context();
  await ctx.plugin(FakeSlots);
  const fiber = ctx.plugin(PaperclipSlotsPlugin);
  await fiber;
  const slots = ctx.get("slots") as FakeSlots;
  return { ctx, slots, registration: slots.registrations[0]! };
}

describe("PaperclipSlotsPlugin", () => {
  it("occupies the root slot and declares one list slot per Paperclip slot type and per Microvac slot", async () => {
    const { registration } = await rootRegistration();
    expect(registration.options.name).toBe("root");
    expect(Object.keys(registration.options.children ?? {})).toEqual([
      ...PLUGIN_UI_SLOT_TYPES.map(paperclipSlotKey),
      MICROVAC_PLUGIN_SETTINGS_SLOT,
      MICROVAC_TASK_MODE_TAB_SLOT,
      MICROVAC_AGENT_SETTINGS_SLOT,
      MICROVAC_SECRET_DETAIL_SLOT,
    ]);
    for (const spec of Object.values(registration.options.children ?? {})) {
      expect(spec).toEqual({ kind: "list", scope: "root" });
    }
  });

  it("installs a session scope with no session, which the slot renderer needs to render root", async () => {
    const { slots } = await rootRegistration();
    const adapter = slots.scopes.get("session");
    expect(adapter).toBeDefined();
    const noSession = { key: undefined, hooks: {}, keyedHooks: {}, props: {} };
    expect(adapter!.current.getSnapshot()).toEqual(noSession);
    expect(adapter!.current.getSnapshot()).toBe(adapter!.current.getSnapshot());
    expect(adapter!.bindingSource(undefined).getSnapshot()).toEqual(noSession);
    const unsubscribe = adapter!.current.subscribe(() => {});
    expect(typeof unsubscribe).toBe("function");
  });

  it("gives up the root slot when it stops", async () => {
    const { ctx, registration } = await rootRegistration();
    await ctx.fiber.dispose();
    expect(registration.disposed).toBe(true);
  });

  it("renders each mounted Paperclip outlet's slot into that outlet", async () => {
    const { registration } = await rootRegistration();
    const outlet = mount(
      createElement(KernelSlotHost, { slotTypes: ["sidebar", "page"], context: { companyId: "c1" } }),
    );
    const renderSlot = (key: string, owner: { context: unknown }) =>
      createElement("span", { "data-key": key }, JSON.stringify(owner.context));
    mount(createElement(registration.component, { renderSlot }));

    const rendered = [...outlet.querySelectorAll("span")].map((node) => [node.dataset.key, node.textContent]);
    expect(rendered).toEqual([
      ["paperclip.sidebar", '{"companyId":"c1"}'],
      ["paperclip.page", '{"companyId":"c1"}'],
    ]);
  });

  it("renders a Microvac slot into its host", async () => {
    const { registration } = await rootRegistration();
    const outlet = mount(
      createElement(MicrovacSlotHost, { slotKey: MICROVAC_PLUGIN_SETTINGS_SLOT, context: { pluginName: "p" } }),
    );
    const renderSlot = (key: string, owner: { context: unknown }) =>
      createElement("span", { "data-key": key }, JSON.stringify(owner.context));
    mount(createElement(registration.component, { renderSlot }));

    const rendered = [...outlet.querySelectorAll("span")].map((node) => [node.dataset.key, node.textContent]);
    expect(rendered).toEqual([[MICROVAC_PLUGIN_SETTINGS_SLOT, '{"pluginName":"p"}']]);
  });

  it("stops rendering into an outlet once it unmounts", async () => {
    const { registration } = await rootRegistration();
    const outletRoot = createRoot(document.body.appendChild(document.createElement("div")));
    act(() => outletRoot.render(createElement(KernelSlotHost, { slotTypes: ["sidebar"], context: {} })));
    let renders = 0;
    const renderSlot = () => {
      renders += 1;
      return null;
    };
    const kernelRoot = mount(createElement(registration.component, { renderSlot }));
    expect(renders).toBe(1);
    act(() => outletRoot.unmount());
    renders = 0;
    act(() => roots[0]!.render(createElement(registration.component, { renderSlot })));
    expect(renders).toBe(0);
    expect(kernelRoot).toBeDefined();
  });

  it("shares the outlet's live subscription with the slot occupant and cleans up", async () => {
    const { registration } = await rootRegistration();
    const listeners = new Set<CompanyLiveEventHandler>();
    const subscription = {
      companyId: "company-1",
      subscribe(handler: CompanyLiveEventHandler) {
        listeners.add(handler);
        return () => { listeners.delete(handler); };
      },
    };
    const LiveContext = __liveUpdatesTestUtils.LiveEventSubscriptionContext;
    const outlet = mount(createElement(LiveContext.Provider, { value: subscription },
      createElement(KernelSlotHost, { slotTypes: ["sidebar"], context: {} })));
    function Occupant() {
      useCompanyLiveEvent(() => {});
      return null;
    }
    mount(createElement(registration.component, { renderSlot: () => createElement(Occupant) }));
    expect(listeners.size).toBe(1);
    act(() => roots[0]!.unmount());
    roots.shift();
    expect(listeners.size).toBe(0);
    expect(outlet.textContent).toBe("");
  });

  it("shares run interests with the outlet and releases them on close", async () => {
    const { registration } = await rootRegistration();
    const transcripts = new LiveTranscriptInterests();
    const sent: Array<{ runIds?: string[] }> = [];
    transcripts.open({ send: text => sent.push(JSON.parse(text)) });
    transcripts.receive({ type: "live.capabilities", version: 1, capabilities: ["run-interests"] });
    const subscription = { companyId: "company-1", transcripts, subscribe: () => () => {} };
    const LiveContext = __liveUpdatesTestUtils.LiveEventSubscriptionContext;
    mount(createElement(LiveContext.Provider, { value: subscription },
      createElement(KernelSlotHost, { slotTypes: ["sidebar"], context: {} })));
    function Occupant() {
      useTranscriptLiveStream(["run-1"], { companyId: "company-1" }, () => {});
      return null;
    }
    mount(createElement(registration.component, { renderSlot: () => createElement(Occupant) }));
    expect(sent.at(-1)?.runIds).toEqual(["run-1"]);
    act(() => roots[0]!.unmount());
    roots.shift();
    expect(sent.at(-1)?.runIds).toEqual([]);
  });

  it("gives what it renders into an outlet the page contexts around that outlet", async () => {
    const { registration } = await rootRegistration();
    const client = new QueryClient();
    const outlet = mount(
      createElement(
        QueryClientProvider,
        { client },
        createElement(ToastProvider, null, createElement(MicrovacSlotHost, { slotKey: MICROVAC_PLUGIN_SETTINGS_SLOT, context: {} })),
      ),
    );
    let seen: { client?: unknown; toast?: unknown; company?: unknown } = {};
    function Occupant() {
      seen = { client: useQueryClient(), toast: microvacUi.useToast(), company: microvacUi.useSelectedCompany() };
      return createElement("span", null, "occupant");
    }
    mount(createElement(registration.component, { renderSlot: () => createElement(Occupant) }));

    expect(outlet.textContent).toBe("occupant");
    expect(seen.client).toBe(client);
    expect(typeof seen.toast).toBe("function");
    expect(seen.company).toEqual({ companyId: null, company: null });
  });
});
