import type { UnmappedEmployeeInfo } from "./auditMappings.js";
import type { TemplateContext } from "./templateContext.js";
import { templateNameToTimeCardMap } from "./templateContext.js";

/**
 * Suggest WageEasy time card numbers for unmapped Connecteam keys when the display name
 * exactly matches (after trim + lowercase collapse) an employee row from the template XML.
 */
export function employeePrefillsFromTemplate(
  unmapped: UnmappedEmployeeInfo[],
  ctx: TemplateContext,
): Record<string, string> {
  const m = templateNameToTimeCardMap(ctx);
  const out: Record<string, string> = {};
  for (const u of unmapped) {
    const key = u.displayName
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .join(" ");
    const tcn = m.get(key);
    if (tcn) {
      out[u.connecteamUserId] = tcn;
    }
  }
  return out;
}

/** When the template uses only one department id, offer it as a default for new mappings. */
export function singleTemplateDepartmentId(ctx: TemplateContext): string | null {
  return ctx.departmentIds.length === 1 ? ctx.departmentIds[0]! : null;
}
