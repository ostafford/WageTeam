import { RowParseError } from "./errors.js";

export function midpointBreakSegments(
  startDt: Date,
  endDt: Date,
  breakMinutes: number,
  rowNumber: number,
): [Date, Date][] {
  if (breakMinutes < 0) {
    throw new RowParseError(rowNumber, "negative break minutes");
  }
  if (endDt.getTime() <= startDt.getTime()) {
    throw new RowParseError(rowNumber, "end must be after start");
  }
  const wallMs = endDt.getTime() - startDt.getTime();
  const breakMs = breakMinutes * 60 * 1000;

  if (breakMinutes === 0) {
    return [[startDt, endDt]];
  }

  const paidMs = wallMs - breakMs;
  if (paidMs <= 0) {
    const wallSec = Math.floor(wallMs / 1000);
    const wh = Math.floor(wallSec / 3600);
    const wm = Math.floor((wallSec % 3600) / 60);
    const ws = wallSec % 60;
    const wallStr = `${wh}:${String(wm).padStart(2, "0")}:${String(ws).padStart(2, "0")}`;
    throw new RowParseError(
      rowNumber,
      `break (${breakMinutes} min) exceeds or equals shift length (${wallStr})`,
    );
  }

  const paidSec = Math.floor(paidMs / 1000);
  const paidSec1 = Math.floor(paidSec / 2);
  const paidSec2 = paidSec - paidSec1;

  const finish1 = new Date(startDt.getTime() + paidSec1 * 1000);
  const start2 = new Date(finish1.getTime() + breakMs);
  const finish2 = new Date(start2.getTime() + paidSec2 * 1000);

  if (finish2.getTime() !== endDt.getTime()) {
    throw new RowParseError(rowNumber, "internal error: segment reconstruction mismatch");
  }

  return [
    [startDt, finish1],
    [start2, finish2],
  ];
}
