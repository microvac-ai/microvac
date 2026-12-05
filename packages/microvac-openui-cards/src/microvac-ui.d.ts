/**
 * The part of Microvac UI (`ui/src/microvac/ui-module`) this plugin uses; the
 * page provides the module at run time. `tsconfig.json` maps `@microvac/ui`
 * here for type checking; the build keeps it external.
 */
import type { ComponentType, ReactNode } from "react";

type AnyComponent = ComponentType<any>;

export declare const version: string;

export type PluginMessages = { [key: string]: string | PluginMessages };
export type PluginTranslate = (key: string, values?: Record<string, unknown>) => string;
export declare const i18n: {
  register(namespace: string, messages: Record<string, PluginMessages>): PluginTranslate;
  useTranslation(namespace: string): { t: PluginTranslate; language: string };
  language(): string;
};

export declare function requireVersion(range: string, plugin?: string): void;

export declare const Button: AnyComponent;
export declare const Badge: AnyComponent;
export declare const MarkdownBody: ComponentType<{
  children: string;
  className?: string;
  mediaMode?: "render" | "reference" | "omit";
}>;
export declare const Input: AnyComponent;
export declare const Textarea: AnyComponent;
export declare const Checkbox: AnyComponent;
export declare const Label: AnyComponent;
export declare const Tabs: AnyComponent;
export declare const TabsList: AnyComponent;
export declare const TabsTrigger: AnyComponent;
export declare const TabsContent: AnyComponent;
export declare const Collapsible: AnyComponent;
export declare const CollapsibleTrigger: AnyComponent;
export declare const CollapsibleContent: AnyComponent;
export declare function cn(...classes: unknown[]): string;

export interface PluginCardView {
  id: string;
  issueId: string;
  companyId: string;
  title: string;
  plugin: string;
  type: string;
  body: string;
  actions: string[];
  presentation: boolean;
  status: string;
  result: { actionId: string | null; values: Record<string, unknown>; note: string | null; summaryMarkdown: string | null } | null;
}

export interface PluginCardAnswer {
  actionId: string | null;
  values?: Record<string, unknown>;
  note?: string | null;
}

export interface CardRendererProps {
  card: PluginCardView;
  answerable: boolean;
  answer(input: PluginCardAnswer): Promise<void>;
}

export declare const cards: {
  register(plugin: string, type: string, renderer: ComponentType<CardRendererProps>): () => void;
};

export type { ReactNode };
