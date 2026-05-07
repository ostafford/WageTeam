import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { parseTimeCardsTemplate, templateNameToTimeCardMap } from "./templateContext.js";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, "..", "..", "..");

describe("parseTimeCardsTemplate", () => {
  it("parses fixture and lists employees and department ids", () => {
    const xml = readFileSync(join(repoRoot, "5D6_20260316-20260322.xml"), "utf-8");
    const ctx = parseTimeCardsTemplate(xml);
    expect(ctx.version).toBe("2.3");
    expect(ctx.employees.length).toBeGreaterThan(10);
    expect(ctx.departmentIds).toContain("11");
    expect(ctx.departmentIds).toContain("789");
  });

  it("rejects non-TimeCards XML", () => {
    expect(() => parseTimeCardsTemplate("<foo/>")).toThrow(/TimeCards/);
  });

  it("rejects wrong version", () => {
    expect(() =>
      parseTimeCardsTemplate('<?xml version="1.0"?><TimeCards Version="2.0"></TimeCards>'),
    ).toThrow(/2\.3/);
  });
});

describe("templateNameToTimeCardMap", () => {
  it("maps normalized names to time card numbers", () => {
    const xml = readFileSync(join(repoRoot, "5D6_20260316-20260322.xml"), "utf-8");
    const ctx = parseTimeCardsTemplate(xml);
    const m = templateNameToTimeCardMap(ctx);
    expect(m.get("akira kotagama")).toBe("614");
  });
});
