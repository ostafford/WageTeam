import { describe, expect, it } from "vitest";
import { RowParseError } from "./errors.js";
import {
  buildExplicitTimesheetHeaderMap,
  isRecognizedTimesheetHeaderRow,
  iterSourceRows,
  parseDate,
  parseTime,
  validateTimesheetHeaderMap,
} from "./csvParse.js";

const JS_STYLE_DATE =
  "Sun Apr 12 2026 10:00:00 GMT+1000 (Australian Eastern Standard Time)";

describe("parseDate", () => {
  it("accepts JavaScript Date-style string prefix", () => {
    expect(parseDate(JS_STYLE_DATE, 3)).toEqual({ y: 2026, m: 4, d: 12 });
  });
});

describe("parseTime", () => {
  it("accepts 12-hour times with AM/PM", () => {
    expect(parseTime("06:00 AM", 1)).toEqual({ h: 6, min: 0, s: 0 });
    expect(parseTime("6:00 am", 1)).toEqual({ h: 6, min: 0, s: 0 });
    expect(parseTime("06:00 PM", 1)).toEqual({ h: 18, min: 0, s: 0 });
    expect(parseTime("12:00 AM", 1)).toEqual({ h: 0, min: 0, s: 0 });
    expect(parseTime("12:00 PM", 1)).toEqual({ h: 12, min: 0, s: 0 });
    expect(parseTime("12:30:45 PM", 1)).toEqual({ h: 12, min: 30, s: 45 });
  });
});

describe("iterSourceRows", () => {
  it("parses First name / Last name / Start Date / In / Out without User ID (name surrogate)", () => {
    const csv =
      "First name,Last name,Start Date,In,Out,Title,Start - location\n" +
      "Jane,Smith,2026-03-18,09:00,12:00,Public Bar,Downtown\n";
    const rows = iterSourceRows(csv);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.connecteamUserId).toBe("Jane Smith");
    expect(rows[0]!.employeeName).toBe("Jane Smith");
    expect(rows[0]!.job).toBe("Public Bar");
    expect(rows[0]!.location).toBe("Downtown");
  });

  it("skips blank spacer data rows between real shifts", () => {
    const csv =
      "User ID,Employee Name,Date,Start Time,End Time,Total Break Time,Job,Location\n" +
      "614,Akira Kotagama,2026-01-01,09:00,10:00,0,Public Bar,\n" +
      ",,,,,,,\n" +
      "614,Akira Kotagama,2026-01-02,09:00,10:00,0,Public Bar,\n";
    const rows = iterSourceRows(csv);
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.shiftDate)).toEqual([
      { y: 2026, m: 1, d: 1 },
      { y: 2026, m: 1, d: 2 },
    ]);
  });

  it("skips subtitle row with name but no date or times", () => {
    const csv =
      "User ID,Employee Name,Date,Start Time,End Time,Total Break Time,Job,Location\n" +
      "614,Akira Kotagama,2026-01-01,09:00,10:00,0,Public Bar,\n" +
      "999,Report subtitle,,,,,,\n" +
      "614,Akira Kotagama,2026-01-02,09:00,10:00,0,Public Bar,\n";
    const rows = iterSourceRows(csv);
    expect(rows).toHaveLength(2);
    expect(rows[1]!.shiftDate).toEqual({ y: 2026, m: 1, d: 2 });
  });

  it("parses JS-style datetime string in date column", () => {
    const csv =
      "User ID,Employee Name,Date,Start Time,End Time,Total Break Time,Job,Location\n" +
      `614,Akira Kotagama,${JS_STYLE_DATE},09:00,10:00,0,Public Bar,\n`;
    const rows = iterSourceRows(csv);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.shiftDate).toEqual({ y: 2026, m: 4, d: 12 });
  });

  it("parses 12-hour start and end times", () => {
    const csv =
      "User ID,Employee Name,Date,Start Time,End Time,Total Break Time,Job,Location\n" +
      "614,Akira Kotagama,2026-01-01,06:00 AM,02:00 PM,0,Public Bar,\n";
    const rows = iterSourceRows(csv);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.startTime).toEqual({ h: 6, min: 0, s: 0 });
    expect(rows[0]!.endTime).toEqual({ h: 14, min: 0, s: 0 });
  });

  it("forward-fills shift date when blank but In/Out present (merged-cell style)", () => {
    const csv =
      "User ID,Employee Name,Date,Start Time,End Time,Total Break Time,Job,Location\n" +
      "614,Akira Kotagama,2026-01-01,09:00,12:00,0,Public Bar,\n" +
      "614,Akira Kotagama,,14:00,17:00,0,Public Bar,\n";
    const rows = iterSourceRows(csv);
    expect(rows).toHaveLength(2);
    expect(rows[1]!.shiftDate).toEqual({ y: 2026, m: 1, d: 1 });
    expect(rows[1]!.startTime).toEqual({ h: 14, min: 0, s: 0 });
  });

  it("rejects first data row with empty date when times are present", () => {
    const csv =
      "User ID,Employee Name,Date,Start Time,End Time,Total Break Time,Job,Location\n" +
      "614,Akira Kotagama,,09:00,10:00,0,Public Bar,\n";
    expect(() => iterSourceRows(csv)).toThrow(RowParseError);
    try {
      iterSourceRows(csv);
    } catch (e) {
      const msg = e instanceof Error ? e.message : "";
      expect(msg).toContain("no previous row to inherit");
    }
  });

  it("rejects empty date when end time missing", () => {
    const csv =
      "User ID,Employee Name,Date,Start Time,End Time,Total Break Time,Job,Location\n" +
      "614,Akira Kotagama,2026-01-01,09:00,10:00,0,Public Bar,\n" +
      "614,Akira Kotagama,,09:00,,0,Public Bar,\n";
    expect(() => iterSourceRows(csv)).toThrow(RowParseError);
    try {
      iterSourceRows(csv);
    } catch (e) {
      const msg = e instanceof Error ? e.message : "";
      expect(msg.toLowerCase()).toContain("empty date");
    }
  });

  it("rejects when neither employee name nor first+last columns exist", () => {
    const csv = "Start Date,In,Out,Title\n2026-01-01,09:00,17:00,X\n";
    expect(() => iterSourceRows(csv)).toThrow(RowParseError);
    try {
      iterSourceRows(csv);
    } catch (e) {
      const msg = e instanceof Error ? e.message : "";
      expect(msg).toContain("employee name");
    }
  });

  it("accepts non-standard headers via explicit headerMap", () => {
    const csv =
      "My Work Day,Clock In Here,Clock Out There,Who\n" +
      "2026-01-01,09:00,17:00,Jane Smith\n";
    const rows = iterSourceRows(csv, null, {
      headerMap: {
        shift_date: "My Work Day",
        start_time: "Clock In Here",
        end_time: "Clock Out There",
        employee_name: "Who",
      },
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]!.employeeName).toBe("Jane Smith");
    expect(rows[0]!.connecteamUserId).toBe("Jane Smith");
  });

  it("applies headerMapOverrides for a non-aliased location column header", () => {
    const csv =
      "User ID,Employee Name,Date,Start Time,End Time,Total Break Time,Job,Site Name\n" +
      "614,Akira Kotagama,2026-01-01,09:00,10:00,0,Public Bar,Downtown\n";
    const rows = iterSourceRows(csv, null, { headerMapOverrides: { location: "Site Name" } });
    expect(rows[0]!.location).toBe("Downtown");
  });
});

describe("buildExplicitTimesheetHeaderMap", () => {
  it("builds a valid map for custom headers", () => {
    const fieldnames = ["My Work Day", "Clock In Here", "Clock Out There", "Who"];
    const m = buildExplicitTimesheetHeaderMap({
      fieldnames,
      shift_date: "My Work Day",
      start_time: "Clock In Here",
      end_time: "Clock Out There",
      nameMode: "single",
      employee_name: "Who",
    });
    expect(validateTimesheetHeaderMap(m, fieldnames)).toEqual([]);
    const rows = iterSourceRows(
      "My Work Day,Clock In Here,Clock Out There,Who\n2026-01-01,09:00,17:00,X\n",
      null,
      { headerMap: m },
    );
    expect(rows[0]!.employeeName).toBe("X");
  });
});

describe("isRecognizedTimesheetHeaderRow", () => {
  it("accepts standard Connecteam-style header cells", () => {
    expect(
      isRecognizedTimesheetHeaderRow([
        "User ID",
        "Employee Name",
        "Date",
        "Start Time",
        "End Time",
        "Job",
      ]),
    ).toBe(true);
  });

  it("rejects a title row that lacks time columns", () => {
    expect(isRecognizedTimesheetHeaderRow(["Timeclock shift report overview", "", "", ""])).toBe(false);
  });
});
