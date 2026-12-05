/**
 * Client face of the `openui-cards` plugin: registers the renderer of
 * `openui-cards` cards in the Microvac UI card body registry (ADR 0015). The
 * body is drawn by `@openuidev/react-lang` with the card library and the
 * renderers below, built on Microvac UI components (dark mode, 400 px wide).
 *
 * Local state only: tabs, folds and field values live in the card; the card
 * queries nothing and calls nothing. A button sends its id, the field values
 * and the optional note through the host's `answer`.
 */
import { Renderer, type ComponentRenderProps } from "@openuidev/react-lang";
import {
  Badge,
  Button,
  Checkbox,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  Input,
  Label,
  MarkdownBody,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Textarea,
  cards,
  cn,
  type CardRendererProps,
} from "@microvac/ui";
import { createContext, useContext, useEffect, useId, useMemo, useRef, useState, type FC } from "react";
import { useT } from "./i18n.js";
import { CARD_TYPE, PLUGIN_KEY, createCardLibrary } from "./library.js";
import { BarChart, LineChart, type ChartProps } from "./charts.js";

export const name = "@microvac/plugin-openui-cards";
export const inject = [];

type Values = Record<string, unknown>;
type FieldMeta = { name: string; required: boolean; initial: unknown };

interface CardState {
  answerable: boolean;
  values: Values;
  setValue(name: string, value: unknown): void;
  register(meta: FieldMeta): () => void;
  submit(actionId: string): void;
  missing: string[];
}

const CardStateContext = createContext<CardState | null>(null);

function useCardState(): CardState {
  const state = useContext(CardStateContext);
  if (!state) throw new Error("openui-cards: a card component is drawn outside its card");
  return state;
}

type Props<P> = ComponentRenderProps<P>;
type Element<P = Record<string, unknown>> = { type: "element"; typeName: string; props: P };

function isElement<P>(value: unknown): value is Element<P> {
  return typeof value === "object" && value !== null && (value as { type?: unknown }).type === "element";
}

function isEmpty(value: unknown) {
  return value === undefined || value === null || value === "" || (Array.isArray(value) && value.length === 0);
}

/** A field's value: what the human set, else the card's initial value. */
function useField(name: string, initial: unknown, required: boolean | undefined) {
  const state = useCardState();
  const { register } = state;
  useEffect(() => register({ name, required: required === true, initial }), [register, name, required, initial]);
  const value = name in state.values ? state.values[name] : initial;
  return {
    value,
    disabled: !state.answerable,
    invalid: state.missing.includes(name),
    set: (next: unknown) => state.setValue(name, next),
  };
}

function FieldLabel({ htmlFor, label, required }: { htmlFor?: string; label: string; required?: boolean | null }) {
  return (
    <Label htmlFor={htmlFor} className="text-sm font-medium">
      {label}
      {required ? <span className="text-muted-foreground"> *</span> : null}
    </Label>
  );
}

function CardRoot({ props, renderNode }: Props<{ children: unknown[] }>) {
  return <div className="grid min-w-0 gap-3">{renderNode(props.children)}</div>;
}

function Text({ props }: Props<{ markdown: string }>) {
  return (
    <MarkdownBody className="min-w-0 text-sm" mediaMode="omit">
      {props.markdown}
    </MarkdownBody>
  );
}

function List({ props }: Props<{ items: string[]; ordered?: boolean | null }>) {
  const Tag = props.ordered ? "ol" : "ul";
  return (
    <Tag className={cn("grid gap-1 pl-5 text-sm", props.ordered ? "list-decimal" : "list-disc")}>
      {props.items.map((item, index) => (
        <li key={index} className="break-words">
          {item}
        </li>
      ))}
    </Tag>
  );
}

function Badges({ props }: Props<{ labels: string[] }>) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {props.labels.map((label, index) => (
        <Badge key={index} variant="secondary">
          {label}
        </Badge>
      ))}
    </div>
  );
}

function Callout({ props }: Props<{ tone: "info" | "risk"; markdown: string; title?: string | null }>) {
  const risk = props.tone === "risk";
  return (
    <div
      role={risk ? "alert" : "note"}
      className={cn("grid gap-1 rounded-md border border-l-4 bg-muted/40 p-3", risk ? "border-l-destructive" : "border-l-primary")}
    >
      {props.title ? <p className={cn("text-sm font-medium", risk && "text-destructive")}>{props.title}</p> : null}
      <MarkdownBody className="min-w-0 text-sm" mediaMode="omit">
        {props.markdown}
      </MarkdownBody>
    </div>
  );
}

function Table({ props }: Props<{ columns: string[]; rows: (string | number)[][] }>) {
  return (
    <div className="max-w-full overflow-x-auto rounded-md border">
      <table className="w-full border-collapse text-xs">
        <thead className="bg-muted/50">
          <tr>
            {props.columns.map((column, index) => (
              <th key={index} scope="col" className="px-2 py-1.5 text-left font-medium whitespace-nowrap">
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {props.rows.map((row, rowIndex) => (
            <tr key={rowIndex} className="border-t">
              {props.columns.map((_, cellIndex) => {
                const cell = row[cellIndex];
                return (
                  <td key={cellIndex} className={cn("px-2 py-1.5 align-top", typeof cell === "number" && "text-right tabular-nums")}>
                    {cell ?? ""}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Options({ props, renderNode }: Props<{ options: unknown[] }>) {
  return <div className="grid gap-2 sm:grid-cols-2">{renderNode(props.options)}</div>;
}

type OptionProps = { title: string; summary?: string | null; pros?: string[] | null; cons?: string[] | null; recommended?: boolean | null };

function Option({ props }: Props<OptionProps>) {
  const t = useT();
  return (
    <div className={cn("grid content-start gap-1.5 rounded-md border p-3", props.recommended && "border-primary bg-primary/5")}>
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-sm font-medium">{props.title}</p>
        {props.recommended ? <Badge>{t("recommended")}</Badge> : null}
      </div>
      {props.summary ? <p className="text-sm text-muted-foreground">{props.summary}</p> : null}
      {props.pros?.length ? (
        <ul className="grid gap-0.5 text-sm" aria-label={t("pros")}>
          {props.pros.map((pro, index) => (
            <li key={index}>
              <span aria-hidden="true">+ </span>
              {pro}
            </li>
          ))}
        </ul>
      ) : null}
      {props.cons?.length ? (
        <ul className="grid gap-0.5 text-sm text-muted-foreground" aria-label={t("cons")}>
          {props.cons.map((con, index) => (
            <li key={index}>
              <span aria-hidden="true">− </span>
              {con}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

type ChartNodeProps = Omit<ChartProps, "series"> & { series: unknown[] };

function chartProps(props: ChartNodeProps): ChartProps {
  return {
    ...props,
    series: props.series.filter(isElement<{ name: string; values: number[] }>).map((series) => series.props),
  };
}

function BarChartNode({ props }: Props<ChartNodeProps>) {
  return <BarChart {...chartProps(props)} />;
}

function LineChartNode({ props }: Props<ChartNodeProps>) {
  return <LineChart {...chartProps(props)} />;
}

type ChoiceProps = { name: string; label: string; options: string[]; value?: string | null; required?: boolean | null };

function Choice({ props }: Props<ChoiceProps>) {
  const t = useT();
  const field = useField(props.name, props.value ?? undefined, props.required ?? undefined);
  const id = useId();
  return (
    <fieldset className="grid gap-1.5" aria-invalid={field.invalid || undefined}>
      <legend className="mb-1.5">
        <FieldLabel label={props.label} required={props.required} />
      </legend>
      {props.options.map((option, index) => (
        <label
          key={index}
          htmlFor={`${id}-${index}`}
          className={cn(
            "flex min-h-9 cursor-pointer items-center gap-2 rounded-md border px-3 py-1.5 text-sm",
            field.value === option && "border-primary bg-primary/5",
            field.disabled && "cursor-default opacity-70",
          )}
        >
          <input
            id={`${id}-${index}`}
            type="radio"
            name={`${id}-${props.name}`}
            className="accent-primary"
            checked={field.value === option}
            disabled={field.disabled}
            onChange={() => field.set(option)}
          />
          <span className="min-w-0 break-words">{option}</span>
        </label>
      ))}
      {field.invalid ? <p className="text-xs text-destructive">{t("required")}</p> : null}
    </fieldset>
  );
}

type CheckboxesProps = { name: string; label: string; options: string[]; value?: string[] | null; required?: boolean | null };

function Checkboxes({ props }: Props<CheckboxesProps>) {
  const t = useT();
  const field = useField(props.name, props.value ?? undefined, props.required ?? undefined);
  const id = useId();
  const checked = Array.isArray(field.value) ? (field.value as string[]) : [];
  return (
    <fieldset className="grid gap-1.5" aria-invalid={field.invalid || undefined}>
      <legend className="mb-1.5">
        <FieldLabel label={props.label} required={props.required} />
      </legend>
      {props.options.map((option, index) => (
        <div key={index} className="flex min-h-8 items-center gap-2 text-sm">
          <Checkbox
            id={`${id}-${index}`}
            checked={checked.includes(option)}
            disabled={field.disabled}
            onCheckedChange={(next: boolean | "indeterminate") =>
              field.set(next === true ? props.options.filter((item) => item === option || checked.includes(item)) : checked.filter((item) => item !== option))
            }
          />
          <label htmlFor={`${id}-${index}`} className="min-w-0 cursor-pointer break-words">
            {option}
          </label>
        </div>
      ))}
      {field.invalid ? <p className="text-xs text-destructive">{t("required")}</p> : null}
    </fieldset>
  );
}

type TextFieldProps = { name: string; label: string; placeholder?: string | null; multiline?: boolean | null; required?: boolean | null };

function TextField({ props }: Props<TextFieldProps>) {
  const field = useField(props.name, undefined, props.required ?? undefined);
  const id = useId();
  const Control = props.multiline ? Textarea : Input;
  return (
    <div className="grid gap-1.5">
      <FieldLabel htmlFor={id} label={props.label} required={props.required} />
      <Control
        id={id}
        value={typeof field.value === "string" ? field.value : ""}
        placeholder={props.placeholder ?? undefined}
        disabled={field.disabled}
        aria-invalid={field.invalid || undefined}
        onChange={(event: { target: { value: string } }) => field.set(event.target.value)}
      />
    </div>
  );
}

type NumberFieldProps = {
  name: string;
  label: string;
  min?: number | null;
  max?: number | null;
  step?: number | null;
  value?: number | null;
  required?: boolean | null;
};

function NumberField({ props }: Props<NumberFieldProps>) {
  const field = useField(props.name, props.value ?? undefined, props.required ?? undefined);
  const id = useId();
  return (
    <div className="grid gap-1.5">
      <FieldLabel htmlFor={id} label={props.label} required={props.required} />
      <Input
        id={id}
        type="number"
        inputMode="decimal"
        min={props.min ?? undefined}
        max={props.max ?? undefined}
        step={props.step ?? "any"}
        value={typeof field.value === "number" ? field.value : ""}
        disabled={field.disabled}
        aria-invalid={field.invalid || undefined}
        onChange={(event: { target: { value: string } }) =>
          field.set(event.target.value === "" ? undefined : Number(event.target.value))
        }
      />
    </div>
  );
}

function Actions({ props }: Props<{ buttons: unknown[] }>) {
  const state = useCardState();
  const buttons = props.buttons.filter(isElement<{ id: string; label: string; primary?: boolean | null }>);
  return (
    <div className="flex flex-wrap gap-2">
      {buttons.map((button) => (
        <Button
          key={button.props.id}
          type="button"
          size="sm"
          variant={button.props.primary ? "default" : "outline"}
          disabled={!state.answerable}
          onClick={() => state.submit(button.props.id)}
        >
          {button.props.label}
        </Button>
      ))}
    </div>
  );
}

function Fold({ props, renderNode }: Props<{ title: string; children: unknown[]; open?: boolean | null }>) {
  const [open, setOpen] = useState(props.open === true);
  return (
    <Collapsible open={open} onOpenChange={setOpen} className="rounded-md border">
      <CollapsibleTrigger className="flex w-full min-h-9 items-center justify-between gap-2 px-3 py-2 text-left text-sm font-medium">
        <span className="min-w-0 break-words">{props.title}</span>
        <span aria-hidden="true" className="text-muted-foreground">
          {open ? "−" : "+"}
        </span>
      </CollapsibleTrigger>
      <CollapsibleContent className="grid gap-3 border-t px-3 py-3">{renderNode(props.children)}</CollapsibleContent>
    </Collapsible>
  );
}

function TabsNode({ props, renderNode }: Props<{ tabs: unknown[] }>) {
  const tabs = props.tabs.filter(isElement<{ label: string; children: unknown[] }>);
  if (tabs.length === 0) return null;
  return (
    <Tabs defaultValue="0" className="min-w-0">
      <TabsList className="max-w-full overflow-x-auto">
        {tabs.map((tab, index) => (
          <TabsTrigger key={index} value={String(index)}>
            {tab.props.label}
          </TabsTrigger>
        ))}
      </TabsList>
      {tabs.map((tab, index) => (
        <TabsContent key={index} value={String(index)} className="grid gap-3 pt-2">
          {renderNode(tab.props.children)}
        </TabsContent>
      ))}
    </Tabs>
  );
}

/** A Tab or a Series is drawn by its parent; alone, it draws nothing. */
function DrawnByParent() {
  return null;
}

export const library = createCardLibrary<FC<Props<any>>>({
  Card: CardRoot,
  Text,
  List,
  Badges,
  Callout,
  Table,
  Options,
  Option,
  BarChart: BarChartNode,
  LineChart: LineChartNode,
  Series: DrawnByParent,
  Choice,
  Checkboxes,
  TextField,
  NumberField,
  Actions,
  Button: DrawnByParent,
  Fold,
  Tabs: TabsNode,
  Tab: DrawnByParent,
});

/** The body of an `openui-cards` card: the program, its local state and the answer. */
export function OpenUICard({ card, answerable, answer }: CardRendererProps) {
  const t = useT();
  const [values, setValues] = useState<Values>(() => ({ ...(card.result?.values ?? {}) }));
  const [missing, setMissing] = useState<string[]>([]);
  const [noteOpen, setNoteOpen] = useState(false);
  const [note, setNote] = useState("");
  const fields = useRef(new Map<string, FieldMeta>());
  const noteId = useId();
  const decision = !card.presentation;

  const state = useMemo<CardState>(
    () => ({
      answerable: answerable && decision,
      values,
      missing,
      setValue(name, value) {
        setValues((current) => ({ ...current, [name]: value }));
        setMissing((current) => current.filter((item) => item !== name));
      },
      register(meta) {
        fields.current.set(meta.name, meta);
        return () => {
          if (fields.current.get(meta.name) === meta) fields.current.delete(meta.name);
        };
      },
      submit(actionId) {
        const collected: Values = {};
        for (const meta of fields.current.values()) {
          const value = meta.name in values ? values[meta.name] : meta.initial;
          if (!isEmpty(value)) collected[meta.name] = value;
        }
        const absent = [...fields.current.values()].filter((meta) => meta.required && isEmpty(collected[meta.name])).map((meta) => meta.name);
        setMissing(absent);
        if (absent.length > 0) return;
        void answer({ actionId, values: collected, note: note.trim() || null }).catch(() => {});
      },
    }),
    [answerable, decision, values, missing, note, answer],
  );

  return (
    <CardStateContext.Provider value={state}>
      <div className="grid min-w-0 gap-3" data-openui-card={card.id}>
        <Renderer response={card.body} library={library} />
        {missing.length > 0 ? (
          <p role="alert" className="text-sm text-destructive">
            {t("missing")}
          </p>
        ) : null}
        {decision && answerable ? (
          noteOpen ? (
            <div className="grid gap-1.5">
              <Label htmlFor={noteId} className="text-sm font-medium">
                {t("note")}
              </Label>
              <Textarea id={noteId} value={note} onChange={(event: { target: { value: string } }) => setNote(event.target.value)} />
            </div>
          ) : (
            <div>
              <Button type="button" size="sm" variant="ghost" onClick={() => setNoteOpen(true)}>
                {t("addNote")}
              </Button>
            </div>
          )
        ) : null}
      </div>
    </CardStateContext.Provider>
  );
}

type ClientContext = { effect(execute: () => () => void, label?: string): unknown };

export function apply(ctx: ClientContext) {
  ctx.effect(() => cards.register(PLUGIN_KEY, CARD_TYPE, OpenUICard), "openui-cards/renderer");
}
