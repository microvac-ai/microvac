import { describe, expect, it } from "vitest";
import { apply, name, PLUGIN_SETTINGS_SLOT, SettingsOccupant } from "../src/client.js";
import { TaskRoutingSettingsPanel } from "../src/settings-panel.js";

/**
 * The page's slot registry (`dsh-client-ui-slots`) refuses a list slot entry
 * without an id; Microvac declares the plugin settings slot as a list.
 */
function listSlots() {
  const registered: { name: string; id?: string }[] = [];
  return {
    registered,
    register(options: { name: string; id?: string }) {
      if (options.name !== PLUGIN_SETTINGS_SLOT) throw new Error(`slot "${options.name}" is not declared`);
      if (options.id === undefined) throw new Error(`list slot "${options.name}" requires options.id`);
      registered.push(options);
      return () => {};
    },
  };
}

describe("client face", () => {
  it("puts its panel in the plugin settings list slot under its own id", () => {
    const slots = listSlots();
    apply({ slots, effect: (start) => start() });
    expect(slots.registered).toEqual([{ name: PLUGIN_SETTINGS_SLOT, id: name }]);
  });

  // The renderer spreads the outlet owner's props on the occupant
  // (`<Comp {...ownerProps} />`); the settings page passes `{ context: { pluginName } }`.
  it("shows the panel under its own plugin entry only", () => {
    const rendered = SettingsOccupant({ context: { pluginName: name } }) as { type?: unknown } | null;
    expect(rendered?.type).toBe(TaskRoutingSettingsPanel);
    expect(SettingsOccupant({ context: { pluginName: "@microvac/plugin-blocked" } })).toBeNull();
    expect(SettingsOccupant({})).toBeNull();
  });
});
