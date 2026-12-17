// The one look for every PDF in the system: Times for headings and prose, Helvetica for figures and tables,
// black on white with a single deep blue, numbered sections, hairline tables, thin flat charts.
// Every export builds its document through this file so they cannot drift apart.
import type { jsPDF } from 'jspdf';
import { fmtDateTime } from './format';

type RGB = [number, number, number];
export const INK: RGB = [17, 17, 17], GREY: RGB = [91, 100, 112], RULE: RGB = [191, 197, 205], HAIR: RGB = [221, 224, 228];
export const BLUE: RGB = [31, 78, 158], BLUE_LIGHT: RGB = [157, 179, 214], NAVY: RGB = [14, 42, 87];
const SEGMENTS: RGB[] = [BLUE_LIGHT, BLUE, NAVY, GREY];

export interface Fig { value: string; label: string }
export interface BarRow { label: string; value: number; of?: number; text?: string }
type Cell = string | number | null;
export interface TableSpec {
  title?: string; head: string[]; rows: Cell[][]; foot?: Cell[];
  /** Column numbers (0-based) that hold numbers and line up on the right. */
  right?: number[];
  /** Columns that show a tick when the cell has text (the text is the time), a dash when empty. 'Yes' shows a tick alone. */
  ticks?: number[];
}
export interface DocOptions { kicker: string; title: string; subtitle?: string; landscape?: boolean; footer?: string }

export class ReportDoc {
  y = 0; private n = 0;
  constructor(readonly doc: jsPDF, private auto: typeof import('jspdf-autotable').default, readonly o: DocOptions,
    readonly W: number, readonly H: number, readonly M: number) {}
  get R() { return this.W - this.M; }
  private ink(c: RGB) { this.doc.setTextColor(c[0], c[1], c[2]); }
  private stroke(c: RGB, w = 0.5) { this.doc.setDrawColor(c[0], c[1], c[2]); this.doc.setLineWidth(w); }
  private fill(c: RGB) { this.doc.setFillColor(c[0], c[1], c[2]); }
  private text(s: string, x: number, y: number, font: 'times' | 'helvetica', style: 'normal' | 'bold' | 'italic', size: number, c: RGB, align: 'left' | 'right' | 'center' = 'left') {
    this.doc.setFont(font, style); this.doc.setFontSize(size); this.ink(c); this.doc.text(s, x, y, { align });
  }
  private hline(y: number, c: RGB, w = 0.5, x0 = this.M, x1 = this.R) { this.stroke(c, w); this.doc.line(x0, y, x1, y); }
  need(h: number) { if (this.y + h > this.H - 60) { this.doc.addPage(); this.y = 80; } }
  gap(n: number) { this.y += n; }

  /** Small blue label, serif title, italic subtitle and a rule. */
  titleBlock() {
    const { doc, M, R, o } = this;
    doc.setFont('helvetica', 'bold'); doc.setFontSize(8); this.ink(BLUE); doc.setCharSpace(1.6); doc.text(o.kicker.toUpperCase(), M, 70); doc.setCharSpace(0);
    const size = o.title.length > 26 ? 24 : 32;
    doc.setFont('times', 'normal'); doc.setFontSize(size);
    const lines = doc.splitTextToSize(o.title, R - M) as string[];
    this.ink(INK); doc.text(lines, M, 104, { lineHeightFactor: 1.1 });
    let y = 104 + (lines.length - 1) * size * 1.1;
    if (o.subtitle) { this.text(o.subtitle, M, y + 20, 'times', 'italic', 11.5, GREY); y += 20; }
    this.hline(y + 14, INK, 1.2); this.y = y + 42;
  }
  /** A short paragraph in the serif face, used for the generated summary sentence. */
  summary(s: string) {
    const lines = this.doc.splitTextToSize(s, this.R - this.M) as string[];
    this.doc.setFont('times', 'normal'); this.doc.setFontSize(12.5); this.ink(INK);
    for (const l of lines) { this.need(18); this.doc.text(l, this.M, this.y); this.y += 17; }
    this.y += 14;
  }
  caption(s: string) {
    this.doc.setFont('times', 'italic'); this.doc.setFontSize(8.5); this.ink(GREY);
    for (const l of this.doc.splitTextToSize(s, this.R - this.M) as string[]) { this.need(12); this.doc.text(l, this.M, this.y); this.y += 11; }
    this.y += 10;
  }
  /** A numbered section heading with a rule under it. */
  section(title: string, note?: string, room = 90) {
    this.y += 10; this.need(room); this.n += 1;
    this.text(`${this.n}.`, this.M, this.y, 'times', 'bold', 13, BLUE);
    this.text(title, this.M + 20, this.y, 'times', 'bold', 13, INK);
    if (note) this.text(note, this.R, this.y, 'times', 'italic', 9, GREY, 'right');
    this.hline(this.y + 7, INK, 0.8); this.y += 28;
  }
  /** Large numbers with small labels, separated by hairlines. */
  figures(items: Fig[]) {
    const { doc, M, R } = this;
    const cols = items.length <= 5 ? Math.max(1, items.length) : 4, cw = (R - M) / cols;
    for (let r = 0; r * cols < items.length; r++) {
      this.need(64);
      const top = this.y; if (r) this.hline(top - 10, HAIR);
      items.slice(r * cols, r * cols + cols).forEach((f, i) => {
        const x = M + i * cw, size = f.value.length > 8 ? 15 : f.value.length > 5 ? 22 : 30;
        this.text(f.value, x, top + 24, 'times', 'normal', size, INK);
        doc.setFont('helvetica', 'normal'); doc.setFontSize(8); this.ink(GREY);
        doc.text((doc.splitTextToSize(f.label, cw - 16) as string[]).slice(0, 2), x, top + 40);
        if (i) { this.stroke(HAIR); doc.line(x - 10, top - 4, x - 10, top + 46); }
      });
      this.y += 66;
    }
    this.y += 4;
  }
  /** Thin horizontal bars with the name on the left and the count and share on the right. */
  bars(rows: BarRow[], o: { title?: string; total?: number } = {}) {
    if (!rows.length) return;
    const { doc, M, R } = this;
    if (o.title) { this.need(50); this.text(o.title, M, this.y, 'times', 'italic', 10.5, GREY); this.y += 20; }
    doc.setFont('helvetica', 'normal'); doc.setFontSize(9);
    const lw = Math.min(170, Math.max(96, ...rows.map((r) => doc.getTextWidth(r.label) + 12)));
    const right = Math.max(54, ...rows.map((r) => (r.text ? doc.getTextWidth(r.text) + 8 : 70)));
    const bx = M + lw, bw = R - bx - right, mx = Math.max(1, ...rows.map((r) => r.of ?? r.value));
    for (const r of rows) {
      this.need(22);
      const label = (doc.splitTextToSize(r.label, lw - 10) as string[])[0]!;
      this.text(label, M, this.y, 'helvetica', 'normal', 9, INK);
      this.fill(BLUE); doc.rect(bx, this.y - 6, Math.max(1, bw * Math.min(1, r.value / mx)), 5.5, 'F');
      if (r.text) this.text(r.text, R, this.y, 'helvetica', 'bold', 9, INK, 'right');
      else { this.text(String(r.value), R, this.y, 'helvetica', 'bold', 9, INK, 'right'); if (o.total) this.text(`${(Math.round((10000 * r.value) / o.total) / 100).toFixed(2)}%`, R - 24, this.y, 'helvetica', 'normal', 9, GREY, 'right'); }
      this.y += 19;
    }
    this.y += 10;
  }
  /** Flat vertical columns with a light grid. */
  columns(rows: { label: string; value: number }[], o: { height?: number } = {}) {
    if (!rows.length) return;
    const { doc, M, R } = this, h = o.height ?? 130;
    this.need(h + 56);
    const mx = Math.max(4, Math.ceil(Math.max(...rows.map((r) => r.value)) / 4) * 4), base = this.y + h + 6, gx = M + 24;
    for (let g = 0; g <= 4; g++) {
      const gy = base - (h * g) / 4;
      this.hline(gy, g ? HAIR : RULE, 0.4, gx, R);
      this.text(String(Math.round((mx * g) / 4)), gx - 6, gy + 3, 'helvetica', 'normal', 7.5, GREY, 'right');
    }
    const slot = (R - gx) / rows.length, bw = Math.min(60, slot * 0.6);
    rows.forEach((r, i) => {
      const x = gx + i * slot + (slot - bw) / 2, hh = (h * r.value) / mx;
      this.fill(BLUE); doc.rect(x, base - hh, bw, hh, 'F');
      this.text(String(r.value), x + bw / 2, base - hh - 5, 'helvetica', 'bold', 9, INK, 'center');
      this.text(r.label, x + bw / 2, base + 13, 'helvetica', 'normal', rows.length > 8 ? 7 : 8.5, GREY, 'center');
    });
    this.y = base + 34;
  }
  /** One bar split into parts, with a legend underneath. */
  segmented(parts: { label: string; value: number }[]) {
    const items = parts.filter((p) => p.value > 0), total = items.reduce((s, p) => s + p.value, 0);
    if (!total) return;
    const { doc, M, R } = this; this.need(64);
    let x = M;
    items.forEach((p, i) => { const w = ((R - M) * p.value) / total; this.fill(SEGMENTS[i % SEGMENTS.length]!); doc.rect(x, this.y - 4, w, 14, 'F'); x += w; });
    const cw = (R - M) / items.length; x = M;
    items.forEach((p, i) => {
      this.fill(SEGMENTS[i % SEGMENTS.length]!); doc.rect(x, this.y + 20, 8, 8, 'F');
      const lead = `${p.label}: `; this.text(lead, x + 13, this.y + 27, 'helvetica', 'normal', 8.5, INK);
      this.text(`${p.value} (${(Math.round((10000 * p.value) / total) / 100).toFixed(2)}%)`, x + 13 + doc.getTextWidth(lead), this.y + 27, 'helvetica', 'bold', 8.5, INK); x += cw;
    });
    this.y += 56;
  }
  /** Hairline table: bold header with a rule, no fills, numbers on the right, ticks with the time marked. */
  table(t: TableSpec) {
    if (!t.rows.length) return;
    const { doc, M } = this;
    if (t.title) { this.need(60); this.text(t.title, M, this.y, 'times', 'italic', 10.5, GREY); this.y += 12; }
    const right = new Set(t.right ?? []), ticks = new Set(t.ticks ?? []);
    const str = (c: Cell) => String(c ?? '');
    const colStyles = Object.fromEntries(t.head.map((_, i) => [i, right.has(i) ? { halign: 'right' } : {}]));
    this.auto(doc, {
      startY: this.y, margin: { left: M, right: M, top: 64, bottom: 58 },
      head: [t.head], body: t.rows.map((r) => r.map(str)), foot: t.foot ? [t.foot.map(str)] : undefined, showFoot: 'lastPage',
      theme: 'plain',
      styles: { font: 'helvetica', fontSize: 8.5, cellPadding: { top: 5.5, bottom: 5.5, left: 4, right: 4 }, textColor: INK, lineColor: HAIR, lineWidth: { bottom: 0.4 }, overflow: 'linebreak' },
      headStyles: { fontStyle: 'bold', fontSize: 8, textColor: INK, lineColor: INK, lineWidth: { bottom: 0.8 } },
      footStyles: { fontStyle: 'bold', textColor: INK, lineColor: INK, lineWidth: { top: 0.8 } },
      columnStyles: colStyles as never,
      didParseCell: (d) => {
        if (d.section === 'head' && right.has(d.column.index)) d.cell.styles.halign = 'right';
        if (d.section === 'body' && t.head[d.column.index] === 'Name') d.cell.styles.fontStyle = 'bold';
        if (d.section === 'body' && d.column.index === 0 && /^#?$/.test(t.head[0] ?? '')) d.cell.styles.textColor = GREY;
        if (ticks.has(d.column.index) && d.section !== 'head') {
          const raw = d.section === 'body' ? str(t.rows[d.row.index]?.[d.column.index]) : str(t.foot?.[d.column.index] ?? '');
          if (d.section === 'body') {
            d.cell.styles.cellPadding = { top: 5.5, bottom: 5.5, left: 16, right: 4 };
            if (raw === '') { d.cell.text = ['–']; d.cell.styles.textColor = RULE; } else if (raw === 'Yes') d.cell.text = [''];
            else d.cell.styles.textColor = GREY;
          } else d.cell.styles.cellPadding = { top: 5.5, bottom: 5.5, left: 16, right: 4 };
        }
      },
      didDrawCell: (d) => {
        if (d.section !== 'body' || !ticks.has(d.column.index)) return;
        if (str(t.rows[d.row.index]?.[d.column.index] ?? '') === '') return;
        const x = d.cell.x + 5, cy = d.cell.y + d.cell.height / 2;
        this.stroke(BLUE, 1.3); doc.setLineCap('round'); doc.setLineJoin('round');
        doc.lines([[2.6, 3], [5, -7]], x, cy, [1, 1], 'S', false); this.stroke(HAIR, 0.4);
      },
    });
    this.y = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? this.y + 40) + 26;
  }
  /** Numbered notes in the serif face. */
  notes(list: string[]) {
    const { doc, M, R } = this;
    list.forEach((s, i) => {
      doc.setFont('times', 'normal'); doc.setFontSize(10.5);
      const lines = doc.splitTextToSize(s, R - M - 18) as string[];
      this.need(lines.length * 14 + 4);
      this.text(`${i + 1}.`, M, this.y, 'times', 'normal', 10, GREY);
      this.ink(INK); doc.setFont('times', 'normal'); doc.setFontSize(10.5); doc.text(lines, M + 18, this.y);
      this.y += lines.length * 14 + 3;
    });
  }
  save(file: string) {
    const { doc, M, R, W, H, o } = this, n = doc.getNumberOfPages();
    const stamp = o.footer ?? `Created ${fmtDateTime(new Date().toISOString())}  ·  Times in Lusaka time`;
    for (let i = 1; i <= n; i++) {
      doc.setPage(i);
      if (i > 1) { this.text(o.title, M, 38, 'times', 'italic', 9, GREY); this.text(o.kicker[0] + o.kicker.slice(1).toLowerCase(), R, 38, 'helvetica', 'normal', 8, GREY, 'right'); this.hline(46, HAIR); }
      this.hline(H - 46, HAIR);
      doc.setFont('helvetica', 'normal'); doc.setFontSize(7.5); this.ink(GREY); doc.text(stamp, M, H - 32, { maxWidth: W - 2 * M - 40 });
      this.text(`${i}`, R, H - 32, 'times', 'normal', 9, INK, 'right');
    }
    doc.save(file);
  }
}

export async function newReport(o: DocOptions): Promise<ReportDoc> {
  const [{ jsPDF }, { default: auto }] = await Promise.all([import('jspdf'), import('jspdf-autotable')]);
  const doc = new jsPDF({ orientation: o.landscape ? 'landscape' : 'portrait', unit: 'pt', format: 'a4' });
  doc.setProperties({ title: o.title, subject: o.kicker });
  const r = new ReportDoc(doc, auto, o, doc.internal.pageSize.getWidth(), doc.internal.pageSize.getHeight(), o.landscape ? 48 : 58);
  r.titleBlock();
  return r;
}
