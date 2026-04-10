import type { Hms, Ymd } from "./csvParse.js";

export function shiftStartEnd(shiftDate: Ymd, startTime: Hms, endTime: Hms): { start: Date; end: Date } {
  const { y, m, d } = shiftDate;
  const start = new Date(y, m - 1, d, startTime.h, startTime.min, startTime.s, 0);
  let end = new Date(y, m - 1, d, endTime.h, endTime.min, endTime.s, 0);
  if (end.getTime() <= start.getTime()) {
    end = new Date(end.getTime() + 86400000);
  }
  return { start, end };
}

export function formatIso(dt: Date): string {
  const y = dt.getFullYear();
  const mo = String(dt.getMonth() + 1).padStart(2, "0");
  const d = String(dt.getDate()).padStart(2, "0");
  const h = String(dt.getHours()).padStart(2, "0");
  const min = String(dt.getMinutes()).padStart(2, "0");
  const s = String(dt.getSeconds()).padStart(2, "0");
  return `${y}-${mo}-${d}T${h}:${min}:${s}`;
}

export function ymdKey(ymd: Ymd): string {
  return `${ymd.y}-${String(ymd.m).padStart(2, "0")}-${String(ymd.d).padStart(2, "0")}`;
}
