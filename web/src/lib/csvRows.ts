/**
 * Parse one CSV line like Python csv.reader (handles quotes, doubled quotes).
 */
export function parseCsvLine(line: string): string[] {
  const row: string[] = [];
  let i = 0;
  while (i < line.length) {
    if (line[i] === '"') {
      let cell = "";
      i++;
      while (i < line.length) {
        if (line[i] === '"') {
          if (i + 1 < line.length && line[i + 1] === '"') {
            cell += '"';
            i += 2;
            continue;
          }
          i++;
          break;
        }
        cell += line[i]!;
        i++;
      }
      row.push(cell);
    } else {
      const start = i;
      while (i < line.length && line[i] !== ",") {
        i++;
      }
      row.push(line.slice(start, i));
    }
    if (i < line.length && line[i] === ",") {
      i++;
    }
  }
  // Trailing empty fields: line ending with comma
  if (line.endsWith(",")) {
    row.push("");
  }
  return row;
}

/** Split like Python str.splitlines() (no keepends): strip \\r, drop trailing empty segment after final \\n. */
export function splitLines(text: string): string[] {
  const normalized = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const parts = normalized.split("\n");
  if (parts.length && parts[parts.length - 1] === "") {
    parts.pop();
  }
  return parts;
}
