import { describe, expect, it } from "vitest";
import { employeePrefillsFromTemplate, singleTemplateDepartmentId } from "./bootstrapFromTemplate.js";
import { parseTimeCardsTemplate } from "./templateContext.js";

describe("employeePrefillsFromTemplate", () => {
  it("matches display names to template time card numbers", () => {
    const ctx = parseTimeCardsTemplate(
      `<?xml version="1.0"?><TimeCards Version="2.3">
        <TimeCard><TimeCardNo>99</TimeCardNo><EmployeeName>Jane Doe</EmployeeName>
        <Shift><ShiftHours><StartTime>2026-01-01T09:00:00</StartTime><FinishTime>2026-01-01T10:00:00</FinishTime><Department>1</Department><Job></Job></ShiftHours></Shift><TotalHours>1</TotalHours></TimeCard>
      </TimeCards>`,
    );
    const pre = employeePrefillsFromTemplate(
      [{ connecteamUserId: "u1", displayName: "Jane Doe" }],
      ctx,
    );
    expect(pre["u1"]).toBe("99");
  });
});

describe("singleTemplateDepartmentId", () => {
  it("returns the only id when template has one department", () => {
    const ctx = parseTimeCardsTemplate(
      `<?xml version="1.0"?><TimeCards Version="2.3">
        <TimeCard><TimeCardNo>1</TimeCardNo><EmployeeName>A</EmployeeName>
        <Shift><ShiftHours><StartTime>2026-01-01T09:00:00</StartTime><FinishTime>2026-01-01T10:00:00</FinishTime><Department>5</Department><Job></Job></ShiftHours></Shift><TotalHours>1</TotalHours></TimeCard>
      </TimeCards>`,
    );
    expect(singleTemplateDepartmentId(ctx)).toBe("5");
  });

  it("returns null when multiple departments", () => {
    const ctx = parseTimeCardsTemplate(
      `<?xml version="1.0"?><TimeCards Version="2.3">
        <TimeCard><TimeCardNo>1</TimeCardNo><EmployeeName>A</EmployeeName>
        <Shift><ShiftHours><StartTime>2026-01-01T09:00:00</StartTime><FinishTime>2026-01-01T10:00:00</FinishTime><Department>5</Department><Job></Job></ShiftHours>
        <ShiftHours><StartTime>2026-01-01T11:00:00</StartTime><FinishTime>2026-01-01T12:00:00</FinishTime><Department>6</Department><Job></Job></ShiftHours></Shift><TotalHours>2</TotalHours></TimeCard>
      </TimeCards>`,
    );
    expect(singleTemplateDepartmentId(ctx)).toBeNull();
  });
});
