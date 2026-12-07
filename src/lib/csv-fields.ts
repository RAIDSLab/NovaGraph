/**
 * Minimal CSV splitting that agrees with how Kùzu's `COPY` / `LOAD FROM` read
 * a file with the default options (`,` delimiter, `"` quote, `""` escape).
 * Raw fields keep their quotes so a rewritten file reads back the same way.
 */

/** Split CSV text into records. Line breaks inside quoted fields stay in the record. */
export function splitCsvRecords(text: string): string[] {
  const records: string[] = [];
  let start = 0;
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') {
      quoted = !quoted;
    } else if (ch === "\n" && !quoted) {
      records.push(stripCarriageReturn(text.slice(start, i)));
      start = i + 1;
    }
  }
  if (start < text.length) {
    records.push(stripCarriageReturn(text.slice(start)));
  }
  return records;
}

function stripCarriageReturn(record: string): string {
  return record.endsWith("\r") ? record.slice(0, -1) : record;
}

/** Split one record into raw fields. Commas inside quotes do not split; quotes are kept. */
export function splitCsvFields(record: string): string[] {
  const fields: string[] = [];
  let start = 0;
  let quoted = false;
  for (let i = 0; i < record.length; i++) {
    const ch = record[i];
    if (ch === '"') {
      quoted = !quoted;
    } else if (ch === "," && !quoted) {
      fields.push(record.slice(start, i));
      start = i + 1;
    }
  }
  fields.push(record.slice(start));
  return fields;
}

/**
 * The value Kùzu reads from a raw field: a quoted field loses its quotes and
 * `""` becomes `"`; an unquoted field is kept as written, spaces included.
 */
export function csvFieldValue(raw: string): string {
  if (raw.length >= 2 && raw.startsWith('"') && raw.endsWith('"')) {
    return raw.slice(1, -1).replace(/""/g, '"');
  }
  return raw;
}
