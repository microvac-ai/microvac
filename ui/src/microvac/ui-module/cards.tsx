import { useState, useSyncExternalStore, type ComponentType } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { IssueThreadInteraction, PluginCardInteraction } from "@paperclipai/shared";
import { api, ApiError } from "@/api/client";
import { Button } from "@/components/ui/button";
import { MarkdownBody } from "@/components/MarkdownBody";
import { invalidateInteractionRecordViews } from "@/lib/attention-record-views";
import { t, useTranslation } from "@/i18n";

/**
 * Card body registry of Microvac UI (ADR 0015, since 1.3.0): a client plugin
 * registers the renderer of its plugin card types; the host frame
 * (`PluginCard`) draws a `plugin_card` interaction with it, on the Decisions
 * page, in the thread and in the answer session. A card whose renderer is not
 * registered shows its title and « Plugin X disabled »: there is no fallback
 * drawing of the body.
 */

/** What a renderer receives of the card. `body` is opaque: only its plugin reads it. */
export interface PluginCardView {
  id: string;
  issueId: string;
  companyId: string;
  title: string;
  plugin: string;
  type: string;
  body: string;
  /** Actions the plugin declared when the card was created; empty for a presentation card. */
  actions: string[];
  presentation: boolean;
  status: string;
  result: { actionId: string | null; values: Record<string, unknown>; note: string | null; summaryMarkdown: string | null } | null;
}

/** An answer to a card: one of its declared actions and the values of its inputs. */
export interface PluginCardAnswer {
  actionId: string | null;
  values?: Record<string, unknown>;
  note?: string | null;
}

export interface CardRendererProps {
  card: PluginCardView;
  /** True while the card waits for an answer and none is being sent. */
  answerable: boolean;
  /** Sends the answer; rejects with the server's message (shown by the frame as well). */
  answer(input: PluginCardAnswer): Promise<void>;
}

export type CardRenderer = ComponentType<CardRendererProps>;

const ANY_TYPE = "*";
const renderers = new Map<string, CardRenderer>();
const listeners = new Set<() => void>();
let revision = 0;

function key(plugin: string, type: string) {
  return `${plugin}\u0000${type}`;
}

function changed() {
  revision += 1;
  for (const listener of listeners) listener();
}

/**
 * Registers the renderer of a plugin's cards: one `type`, or `"*"` for every
 * type of the plugin. Returns the function that removes it (call it when the
 * plugin stops). A later registration of the same key replaces the earlier one.
 */
function register(plugin: string, type: string, renderer: CardRenderer): () => void {
  const entry = key(plugin, type);
  renderers.set(entry, renderer);
  changed();
  return () => {
    if (renderers.get(entry) !== renderer) return;
    renderers.delete(entry);
    changed();
  };
}

/** The renderer for a card, the exact type first, then the plugin's `"*"`; `null` when its plugin is not running. */
function lookup(plugin: string, type: string): CardRenderer | null {
  return renderers.get(key(plugin, type)) ?? renderers.get(key(plugin, ANY_TYPE)) ?? null;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** `lookup` as a hook: the component draws again when a plugin starts or stops. */
function useRenderer(plugin: string, type: string): CardRenderer | null {
  useSyncExternalStore(subscribe, () => revision, () => revision);
  return lookup(plugin, type);
}

/** `POST /issues/:issueId/interactions/:id/respond` with a plugin card answer. */
function respond(issueId: string, interactionId: string, input: PluginCardAnswer) {
  return api.post<IssueThreadInteraction>(`/issues/${issueId}/interactions/${interactionId}/respond`, {
    pluginCard: { actionId: input.actionId, values: input.values ?? {}, ...(input.note ? { note: input.note } : {}) },
  });
}

export function toPluginCardView(interaction: PluginCardInteraction): PluginCardView {
  const actions = interaction.payload.actions ?? [];
  const result = interaction.result;
  return {
    id: interaction.id,
    issueId: interaction.issueId,
    companyId: interaction.companyId,
    title: interaction.title ?? t("microvac.cards.card"),
    plugin: interaction.payload.plugin,
    type: interaction.payload.type,
    body: interaction.payload.body,
    actions,
    presentation: actions.length === 0,
    status: interaction.status,
    result: result && !result.outcome
      ? { actionId: result.actionId ?? null, values: result.values ?? {}, note: result.note ?? null, summaryMarkdown: result.summaryMarkdown ?? null }
      : null,
  };
}

function errorMessage(error: unknown) {
  if (error instanceof ApiError) return error.message;
  return error instanceof Error ? error.message : t("microvac.cards.notSent");
}

/**
 * The host frame of a plugin card: its title, the body drawn by the plugin's
 * renderer (or « Plugin X disabled »), « Seen » on a pending presentation card,
 * the answer's summary once answered, and the error of a refused answer.
 */
export function PluginCard({ interaction }: { interaction: PluginCardInteraction }) {
  const { t } = useTranslation();
  const card = toPluginCardView(interaction);
  const Renderer = useRenderer(card.plugin, card.type);
  const queryClient = useQueryClient();
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pending = card.status === "pending";

  async function answer(input: PluginCardAnswer) {
    setSending(true);
    setError(null);
    try {
      const resolved = await respond(card.issueId, card.id, input);
      invalidateInteractionRecordViews(queryClient, card.companyId, resolved);
    } catch (cause) {
      setError(errorMessage(cause));
      throw cause;
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="grid min-w-0 gap-2" data-plugin-card={card.plugin} data-plugin-card-type={card.type}>
      <p className="text-sm font-medium text-foreground">{card.title}</p>
      {Renderer ? (
        <div className="min-w-0">
          <Renderer card={card} answerable={pending && !sending} answer={answer} />
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">{t("microvac.cards.pluginDisabled", { plugin: card.plugin })}</p>
      )}
      {card.result?.summaryMarkdown ? (
        <MarkdownBody className="text-sm text-muted-foreground">{card.result.summaryMarkdown}</MarkdownBody>
      ) : null}
      {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
      {pending && card.presentation ? (
        <div className="flex justify-end">
          <Button size="sm" variant="outline" disabled={sending} onClick={() => void answer({ actionId: null }).catch(() => {})}>
            {t("microvac.cards.seen")}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

/**
 * First-class interaction kind registry (ADR 0019, MON-1853): unlike
 * `register`/`lookup` (a `plugin_card` interaction's `payload.plugin` and
 * `payload.type`), this is keyed directly by `interaction.kind` — for a kind
 * baked into the schema (e.g. `request_secret`) whose body a plugin supplies.
 * A kind with no registered renderer draws nothing: the interaction
 * disappears cleanly when its plugin is off, instead of a disabled notice.
 */
export type KindRenderer = ComponentType<{ interaction: IssueThreadInteraction }>;

const kindRenderers = new Map<string, KindRenderer>();
const kindListeners = new Set<() => void>();
let kindRevision = 0;

function kindChanged() {
  kindRevision += 1;
  for (const listener of kindListeners) listener();
}

/** Registers the renderer of a first-class interaction `kind`. Returns the function that removes it. */
function registerKind(kind: string, renderer: KindRenderer): () => void {
  kindRenderers.set(kind, renderer);
  kindChanged();
  return () => {
    if (kindRenderers.get(kind) !== renderer) return;
    kindRenderers.delete(kind);
    kindChanged();
  };
}

/** The renderer for a `kind`, `null` when its plugin is not running. */
function lookupKind(kind: string): KindRenderer | null {
  return kindRenderers.get(kind) ?? null;
}

function subscribeKind(listener: () => void) {
  kindListeners.add(listener);
  return () => void kindListeners.delete(listener);
}

/** `lookupKind` as a hook: the component draws again when the owning plugin starts or stops. */
function useKindRenderer(kind: string): KindRenderer | null {
  useSyncExternalStore(subscribeKind, () => kindRevision, () => kindRevision);
  return lookupKind(kind);
}

export const cards = Object.freeze({ register, lookup, useRenderer, respond, PluginCard, registerKind, lookupKind, useKindRenderer });
