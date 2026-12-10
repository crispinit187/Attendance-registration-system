// Excel workbooks share one structure: a Summary sheet first, then the data sheets, each with a bold header row.
import { download } from './format';

type Cell = string | number | null;
export interface Sheet { name: string; head: string[]; rows: Cell[][]; widths?: number[] }

const clean = (s: string) => s.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31) || 'Sheet1';

/** The first sheet: what this file is, what it covers and when it was made. */
export function summarySheet(pairs: [string, Cell][]): Sheet {
  return { name: 'Summary', head: ['Item', 'Value'], rows: pairs.map(([k, v]) => [k, v]), widths: [34, 70] };
}

export async function bookBlob(sheets: Sheet[]): Promise<Blob> {
  const { default: writeXlsxFile } = await import('write-excel-file/browser');
  return writeXlsxFile(sheets.map((s) => ({
    sheet: clean(s.name),
    data: [s.head.map((h) => ({ value: h, fontWeight: 'bold' as const })), ...s.rows.map((r) => r.map((c) => (c === null || c === '' ? null : { value: c })))] as never,
    columns: (s.widths ?? s.head.map((h) => (h === 'Name' ? 28 : h === '#' ? 5 : 16))).map((width) => ({ width })),
    stickyRowsCount: 1,
  }))).toBlob();
}

export async function saveBook(file: string, sheets: Sheet[]) {
  download(await bookBlob(sheets), file);
}
