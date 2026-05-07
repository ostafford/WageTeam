/// <reference lib="webworker" />
import { convertFromTexts } from "./lib/convert.js";
import type { BreakPaidSplit } from "./lib/breakSplit.js";
import type { IterSourceRowsOptions } from "./lib/csvParse.js";

export interface ConvertWorkerRequest {
  timesheetCsvText: string;
  departmentsCsvText: string;
  employeesCsvText: string;
  breakPaidSplit: BreakPaidSplit;
  timesheetParse?: IterSourceRowsOptions;
}

declare const self: DedicatedWorkerGlobalScope;

self.onmessage = (ev: MessageEvent<ConvertWorkerRequest>) => {
  const { timesheetCsvText, departmentsCsvText, employeesCsvText, breakPaidSplit, timesheetParse } = ev.data;
  self.postMessage({ type: "progress", message: "Converting…", percent: 30 });
  try {
    const xml = convertFromTexts(timesheetCsvText, departmentsCsvText, employeesCsvText, {
      breakPaidSplit,
      timesheetParse,
    });
    self.postMessage({ type: "done", xml });
  } catch (e) {
    self.postMessage({
      type: "error",
      message: e instanceof Error ? e.message : String(e),
    });
  }
};
