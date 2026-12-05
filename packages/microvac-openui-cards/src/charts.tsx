/**
 * Bar and line charts of the card library, in plain SVG (OpenUI's react-ui
 * charts are not used: pre-1.0, d3 and zustand). They scale to the card's
 * width, use the host's chart tokens and read well on a 400 px phone.
 */
import type { ReactNode } from "react";
import { useT } from "./i18n.js";

export interface ChartSeries {
  name: string;
  values: number[];
}

export interface ChartProps {
  labels: string[];
  series: ChartSeries[];
  title?: string | null;
  unit?: string | null;
}

const WIDTH = 360;
const HEIGHT = 200;
const PAD = { top: 12, right: 8, bottom: 28, left: 40 };
const COLORS = ["var(--chart-1)", "var(--chart-2)", "var(--chart-3)", "var(--chart-4)", "var(--chart-5)", "var(--primary)"];

function color(index: number) {
  return COLORS[index % COLORS.length];
}

/** Rounded bounds and four ticks, zero included. */
export function scale(series: ChartSeries[]) {
  const all = series.flatMap((item) => item.values).filter((value) => Number.isFinite(value));
  const min = Math.min(0, ...all);
  const max = Math.max(0, ...all);
  const span = max - min || 1;
  const step = niceStep(span / 4);
  const low = Math.floor(min / step) * step;
  const high = Math.ceil(max / step) * step || step;
  const ticks: number[] = [];
  for (let tick = low; tick <= high + step / 2; tick += step) ticks.push(Number(tick.toPrecision(12)));
  return { low, high, ticks };
}

function niceStep(raw: number) {
  const power = 10 ** Math.floor(Math.log10(raw));
  const unit = raw / power;
  return (unit <= 1 ? 1 : unit <= 2 ? 2 : unit <= 5 ? 5 : 10) * power;
}

export function formatNumber(value: number) {
  const size = Math.abs(value);
  if (size >= 1e9) return `${Number((value / 1e9).toFixed(1))}G`;
  if (size >= 1e6) return `${Number((value / 1e6).toFixed(1))}M`;
  if (size >= 1e4) return `${Number((value / 1e3).toFixed(1))}k`;
  return String(Number(value.toFixed(2)));
}

function Frame({ title, unit, series, children, ticks, y }: ChartProps & { children: ReactNode; ticks: number[]; y(value: number): number }) {
  const t = useT();
  const plotWidth = WIDTH - PAD.left - PAD.right;
  return (
    <figure className="grid min-w-0 gap-1.5">
      {title ? (
        <figcaption className="text-sm font-medium">
          {title}
          {unit ? <span className="font-normal text-muted-foreground"> ({unit})</span> : null}
        </figcaption>
      ) : null}
      <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} className="h-auto w-full text-muted-foreground" role="img" aria-label={title ?? t("chart")}>
        {ticks.map((tick) => (
          <g key={tick}>
            <line x1={PAD.left} x2={PAD.left + plotWidth} y1={y(tick)} y2={y(tick)} stroke="currentColor" strokeOpacity={tick === 0 ? 0.6 : 0.2} />
            <text x={PAD.left - 4} y={y(tick)} dy="0.32em" textAnchor="end" fontSize="10" fill="currentColor">
              {formatNumber(tick)}
            </text>
          </g>
        ))}
        {children}
      </svg>
      {series.length > 1 || !title ? (
        <ul className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
          {series.map((item, index) => (
            <li key={index} className="flex items-center gap-1.5">
              <span aria-hidden="true" className="inline-block size-2.5 rounded-sm" style={{ background: color(index) }} />
              {item.name}
            </li>
          ))}
        </ul>
      ) : null}
    </figure>
  );
}

/** Up to one x label every `every` labels, so they do not overlap at 360 px. */
function labelEvery(count: number) {
  return Math.max(1, Math.ceil(count / 8));
}

function shortLabel(label: string) {
  return label.length > 10 ? `${label.slice(0, 9)}…` : label;
}

export function BarChart(props: ChartProps) {
  const { labels, series } = props;
  const { low, high, ticks } = scale(series);
  const plotWidth = WIDTH - PAD.left - PAD.right;
  const plotHeight = HEIGHT - PAD.top - PAD.bottom;
  const y = (value: number) => PAD.top + ((high - value) / (high - low)) * plotHeight;
  const group = plotWidth / labels.length;
  const bar = Math.max(1, (group * 0.8) / Math.max(1, series.length));
  const every = labelEvery(labels.length);
  return (
    <Frame {...props} ticks={ticks} y={y}>
      {labels.map((label, labelIndex) => (
        <g key={labelIndex}>
          {series.map((item, seriesIndex) => {
            const value = item.values[labelIndex] ?? 0;
            const top = y(Math.max(0, value));
            return (
              <rect
                key={seriesIndex}
                x={PAD.left + labelIndex * group + group * 0.1 + seriesIndex * bar}
                y={top}
                width={bar}
                height={Math.max(0, Math.abs(y(value) - y(0)))}
                fill={color(seriesIndex)}
              >
                <title>{`${item.name} · ${label}: ${formatNumber(value)}${props.unit ? ` ${props.unit}` : ""}`}</title>
              </rect>
            );
          })}
          {labelIndex % every === 0 ? (
            <text x={PAD.left + labelIndex * group + group / 2} y={HEIGHT - 10} textAnchor="middle" fontSize="10" fill="currentColor">
              {shortLabel(label)}
            </text>
          ) : null}
        </g>
      ))}
    </Frame>
  );
}

export function LineChart(props: ChartProps) {
  const { labels, series } = props;
  const { low, high, ticks } = scale(series);
  const plotWidth = WIDTH - PAD.left - PAD.right;
  const plotHeight = HEIGHT - PAD.top - PAD.bottom;
  const y = (value: number) => PAD.top + ((high - value) / (high - low)) * plotHeight;
  const x = (index: number) => PAD.left + (labels.length === 1 ? plotWidth / 2 : (index / (labels.length - 1)) * plotWidth);
  const every = labelEvery(labels.length);
  return (
    <Frame {...props} ticks={ticks} y={y}>
      {series.map((item, seriesIndex) => (
        <g key={seriesIndex}>
          <polyline
            fill="none"
            stroke={color(seriesIndex)}
            strokeWidth="2"
            points={item.values.map((value, index) => `${x(index)},${y(value)}`).join(" ")}
          />
          {item.values.map((value, index) => (
            <circle key={index} cx={x(index)} cy={y(value)} r="2.5" fill={color(seriesIndex)}>
              <title>{`${item.name} · ${labels[index] ?? ""}: ${formatNumber(value)}${props.unit ? ` ${props.unit}` : ""}`}</title>
            </circle>
          ))}
        </g>
      ))}
      {labels.map((label, index) =>
        index % every === 0 ? (
          <text key={index} x={x(index)} y={HEIGHT - 10} textAnchor="middle" fontSize="10" fill="currentColor">
            {shortLabel(label)}
          </text>
        ) : null,
      )}
    </Frame>
  );
}
