/** Strip UTF-8 BOM and NUL (parity with Python utf-8-sig + CSV hygiene). */
export function normalizeCsvText(raw: string): string {
  let s = raw;
  if (s.charCodeAt(0) === 0xfeff) {
    s = s.slice(1);
  }
  return s.replaceAll("\x00", "");
}
