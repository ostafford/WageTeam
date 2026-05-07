/**
 * Parse WageEasy TimeCards v2.3 XML (.wtc / .xml) for onboarding: employee cards and department ids.
 */

export interface TemplateEmployee {
  timeCardNo: string;
  employeeName: string;
}

export interface TemplateContext {
  version: string;
  employees: TemplateEmployee[];
  /** Distinct `<Department>` values under `ShiftHours`, sorted lexicographically. */
  departmentIds: string[];
}

function unescapeXmlText(s: string): string {
  return s
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

function elementInner(xml: string, tag: string): string | null {
  const re = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, "m");
  const m = xml.match(re);
  if (!m) {
    return null;
  }
  return unescapeXmlText(m[1]!.trim());
}

function shiftHoursDepartmentIds(block: string): string[] {
  const ids: string[] = [];
  const re = /<ShiftHours>([\s\S]*?)<\/ShiftHours>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(block)) !== null) {
    const inner = m[1]!;
    const dep = elementInner(inner, "Department");
    if (dep !== null && dep !== "") {
      ids.push(dep);
    }
  }
  return ids;
}

/**
 * Read WageEasy TimeCards XML; throws if root or version is wrong.
 */
export function parseTimeCardsTemplate(xml: string): TemplateContext {
  const trimmed = xml.trim();
  if (!trimmed.includes("<TimeCards")) {
    throw new Error("Not a WageEasy TimeCards file (missing TimeCards root).");
  }
  const verM = trimmed.match(/<TimeCards[^>]*\bVersion="([^"]*)"/);
  const version = verM?.[1]?.trim() ?? "";
  if (version !== "2.3") {
    throw new Error(
      `Expected TimeCards Version="2.3"; got ${version ? JSON.stringify(version) : "missing version"}.`,
    );
  }

  const employees: TemplateEmployee[] = [];
  const deptSet = new Set<string>();
  const cardRe = /<TimeCard>([\s\S]*?)<\/TimeCard>/g;
  let cm: RegExpExecArray | null;
  while ((cm = cardRe.exec(trimmed)) !== null) {
    const cardBlock = cm[1]!;
    const timeCardNo = elementInner(cardBlock, "TimeCardNo") ?? "";
    const employeeName = elementInner(cardBlock, "EmployeeName") ?? "";
    if (timeCardNo || employeeName) {
      employees.push({ timeCardNo, employeeName });
    }
    for (const id of shiftHoursDepartmentIds(cardBlock)) {
      deptSet.add(id);
    }
  }

  const departmentIds = [...deptSet].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

  return {
    version,
    employees,
    departmentIds,
  };
}

/**
 * Map normalized employee display name (trim + lowercase collapse spaces) to time card no.
 * Later entries overwrite earlier (stable order from XML).
 */
export function templateNameToTimeCardMap(ctx: TemplateContext): Map<string, string> {
  const m = new Map<string, string>();
  for (const { timeCardNo, employeeName } of ctx.employees) {
    const key = employeeName
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .join(" ");
    if (!key || !timeCardNo.trim()) {
      continue;
    }
    m.set(key, timeCardNo.trim());
  }
  return m;
}
