import { t as T } from "@/i18n";
const MINUTE = 60;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const WEEK = 7 * DAY;
const MONTH = 30 * DAY;

export function timeAgo(date: Date | string): string {
  const now = Date.now();
  const then = new Date(date).getTime();
  const seconds = Math.round((now - then) / 1000);

  if (seconds < MINUTE) return "just now";
  if (seconds < HOUR) {
    const m = Math.floor(seconds / MINUTE);
    return T("lib.timeAgo.mMAgo", { m });
  }
  if (seconds < DAY) {
    const h = Math.floor(seconds / HOUR);
    return T("lib.timeAgo.hHAgo", { h });
  }
  if (seconds < WEEK) {
    const d = Math.floor(seconds / DAY);
    return T("lib.timeAgo.dDAgo", { d });
  }
  if (seconds < MONTH) {
    const w = Math.floor(seconds / WEEK);
    return T("lib.timeAgo.wWAgo", { w });
  }
  const mo = Math.floor(seconds / MONTH);
  return T("lib.timeAgo.moMoAgo", { mo });
}
