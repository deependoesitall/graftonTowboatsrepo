// src/lib/old-way-order-form.ts
//
// The printable "old way" order form linked from the Order page.
//
// It used to be a static PDF exported from a spreadsheet (Oct 2, 2026). It had
// no Qty column, printed $0.00 on every line total, showed a broken "#NAME?"
// next to "Vessel Direction", and its prices drifted from the live catalog.
//
// This builds the same form on demand from the paper-form items in the
// catalog (products.form_seq), in paper-form order, with the price the online
// catalog charges today (effectiveCatalogPrice). Qty and Line total are left
// blank for handwriting.

import { PDFDocument, PDFFont, PDFPage, StandardFonts, rgb, RGB } from 'pdf-lib';
import { effectiveCatalogPrice, type CatalogPriceFields } from '@/lib/catalog-price';

export interface OrderFormItem extends CatalogPriceFields {
  form_seq: number | null;
  form_section: string | null;
  form_subsection: string | null;
  upc: string | null;
  description: string;
  pkg_size: string | null;
  uom: string | null;
}

export interface OrderFormContact {
  phone: string;
  email: string;
  street: string;
  cityStateZip: string;
}

const PAGE_W = 612;
const PAGE_H = 792;
const MARGIN = 32;
const CONTENT_W = PAGE_W - MARGIN * 2;
const BOTTOM = 44;

const DARK_GREEN = rgb(0x1e / 255, 0x3d / 255, 0x1e / 255);
const LIME = rgb(0xd9 / 255, 0xe8 / 255, 0x4a / 255);
const SECTION_BG = rgb(0.86, 0.9, 0.84);
const SUBSECTION_BG = rgb(0.95, 0.95, 0.9);
const HEAD_BG = rgb(0.93, 0.93, 0.93);
const LINE = rgb(0.6, 0.6, 0.6);
const WRITE_LINE = rgb(0.75, 0.75, 0.75);
const TEXT = rgb(0.1, 0.1, 0.1);
const MUTED = rgb(0.4, 0.4, 0.4);

const ROW_H = 15;
const HEAD_H = 17;

// Columns: UPC | Item | Size | Price | Qty | Line total
const COLS = (() => {
  const widths = [72, 246, 62, 56, 44, 68];
  const xs: number[] = [];
  let x = MARGIN;
  for (const w of widths) {
    xs.push(x);
    x += w;
  }
  return { widths, xs, right: x };
})();
const COL_LABELS = ['UPC', 'Item', 'Size', 'Price', 'Qty', 'Line total'];

/** Standard PDF fonts only cover WinAnsi; swap common typographic characters. */
function winAnsi(s: string): string {
  return s
    .replace(/[\u2018\u2019\u02BC]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/\u00A0/g, ' ')
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, '');
}

function clean(s: string | null | undefined): string {
  return winAnsi(String(s ?? '').replace(/\s+/g, ' ').trim());
}

export function formatFormPrice(n: number): string {
  return `$${n.toFixed(2)}`;
}

/** Size shown on the form: pack size, plus the unit when it adds something (e.g. "1 PER LB"). */
export function formSize(pkg: string | null | undefined, uom: string | null | undefined): string {
  const p = clean(pkg);
  const u = clean(uom);
  if (!u) return p;
  if (!p) return u;
  if (p.toLowerCase() === u.toLowerCase()) return p;
  if (/^(ea|each)$/i.test(u)) return p;
  if (/^(ea|each)$/i.test(p)) return u;
  return `${p} ${u}`;
}

function fitText(font: PDFFont, text: string, size: number, maxW: number): string {
  if (font.widthOfTextAtSize(text, size) <= maxW) return text;
  let t = text;
  while (t.length > 1 && font.widthOfTextAtSize(t + '...', size) > maxW) t = t.slice(0, -1);
  return t.trimEnd() + '...';
}

interface Fonts {
  body: PDFFont;
  bold: PDFFont;
}

class FormDoc {
  pdf: PDFDocument;
  fonts: Fonts;
  page!: PDFPage;
  y = 0;
  pages: PDFPage[] = [];

  constructor(pdf: PDFDocument, fonts: Fonts) {
    this.pdf = pdf;
    this.fonts = fonts;
  }

  newPage(withColumnHead: boolean) {
    this.page = this.pdf.addPage([PAGE_W, PAGE_H]);
    this.pages.push(this.page);
    this.y = PAGE_H - MARGIN;
    if (withColumnHead) this.columnHead();
  }

  ensure(height: number) {
    if (this.y - height < BOTTOM) this.newPage(true);
  }

  rect(x: number, yTop: number, w: number, h: number, color: RGB) {
    this.page.drawRectangle({ x, y: yTop - h, width: w, height: h, color });
  }

  text(s: string, x: number, yBaseline: number, size: number, font: PDFFont, color: RGB = TEXT) {
    this.page.drawText(s, { x, y: yBaseline, size, font, color });
  }

  textRight(s: string, xRight: number, yBaseline: number, size: number, font: PDFFont, color: RGB = TEXT) {
    this.text(s, xRight - font.widthOfTextAtSize(s, size), yBaseline, size, font, color);
  }

  columnHead() {
    this.rect(MARGIN, this.y, CONTENT_W, HEAD_H, HEAD_BG);
    const base = this.y - HEAD_H + 5;
    COL_LABELS.forEach((label, i) => {
      const x = COLS.xs[i];
      const w = COLS.widths[i];
      if (i === 3 || i === 5) {
        this.textRight(label, x + w - 5, base, 8.5, this.fonts.bold);
      } else if (i === 4) {
        const tw = this.fonts.bold.widthOfTextAtSize(label, 8.5);
        this.text(label, x + (w - tw) / 2, base, 8.5, this.fonts.bold);
      } else {
        this.text(label, x + 4, base, 8.5, this.fonts.bold);
      }
    });
    this.page.drawLine({
      start: { x: MARGIN, y: this.y - HEAD_H },
      end: { x: MARGIN + CONTENT_W, y: this.y - HEAD_H },
      thickness: 0.8,
      color: LINE,
    });
    this.y -= HEAD_H;
  }

  band(label: string, kind: 'section' | 'subsection') {
    const h = kind === 'section' ? 18 : 14;
    // Keep a band with at least two rows under it.
    this.ensure(h + ROW_H * 2);
    this.rect(MARGIN, this.y, CONTENT_W, h, kind === 'section' ? SECTION_BG : SUBSECTION_BG);
    this.text(
      label.toUpperCase(),
      MARGIN + 4,
      this.y - h + (kind === 'section' ? 5 : 4),
      kind === 'section' ? 10 : 8.5,
      this.fonts.bold,
      kind === 'section' ? DARK_GREEN : TEXT,
    );
    this.y -= h;
  }

  itemRow(item: OrderFormItem, today: string, shade: boolean) {
    this.ensure(ROW_H);
    const top = this.y;
    const base = top - ROW_H + 4.5;
    if (shade) this.rect(MARGIN, top, CONTENT_W, ROW_H, rgb(0.975, 0.975, 0.975));

    const size = 8.5;
    const upc = clean(item.upc);
    this.text(fitText(this.fonts.body, upc, 7.5, COLS.widths[0] - 8), COLS.xs[0] + 4, base, 7.5, this.fonts.body, MUTED);

    const desc = clean(item.description);
    this.text(fitText(this.fonts.body, desc, size, COLS.widths[1] - 8), COLS.xs[1] + 4, base, size, this.fonts.body);

    const sz = formSize(item.pkg_size, item.uom);
    this.text(fitText(this.fonts.body, sz, size, COLS.widths[2] - 8), COLS.xs[2] + 4, base, size, this.fonts.body);

    const eff = effectiveCatalogPrice(item, today);
    if (eff.price > 0) {
      this.textRight(formatFormPrice(eff.price), COLS.xs[3] + COLS.widths[3] - 5, base, size, this.fonts.body);
    }

    // Qty and Line total stay blank for handwriting.

    // Column separators and row line.
    for (let i = 1; i < COLS.xs.length; i++) {
      this.page.drawLine({
        start: { x: COLS.xs[i], y: top },
        end: { x: COLS.xs[i], y: top - ROW_H },
        thickness: 0.4,
        color: LINE,
      });
    }
    this.page.drawLine({
      start: { x: MARGIN, y: top - ROW_H },
      end: { x: MARGIN + CONTENT_W, y: top - ROW_H },
      thickness: 0.4,
      color: LINE,
    });
    this.y -= ROW_H;
  }

  blankRow(label: string) {
    this.ensure(ROW_H + 3);
    const top = this.y;
    const h = ROW_H + 3;
    this.text(label, COLS.xs[0] + 4, top - h + 5, 8, this.fonts.body, MUTED);
    for (let i = 1; i < COLS.xs.length; i++) {
      this.page.drawLine({
        start: { x: COLS.xs[i], y: top },
        end: { x: COLS.xs[i], y: top - h },
        thickness: 0.4,
        color: LINE,
      });
    }
    this.page.drawLine({
      start: { x: MARGIN, y: top - h },
      end: { x: MARGIN + CONTENT_W, y: top - h },
      thickness: 0.4,
      color: LINE,
    });
    this.y -= h;
  }
}

function drawFirstPageHeader(f: FormDoc, contact: OrderFormContact, priceDate: string) {
  const { bold, body } = f.fonts;

  // GTS banner
  const bannerH = 50;
  f.rect(MARGIN, f.y, CONTENT_W, bannerH, DARK_GREEN);
  f.text('GRAFTON TOWBOAT SERVICES', MARGIN + 12, f.y - 22, 17, bold, LIME);
  f.text("Sinclair's Foods Order Form (printable)", MARGIN + 12, f.y - 39, 10.5, body, rgb(1, 1, 1));
  const contactLines = [
    `Phone: ${contact.phone}`,
    `Email: ${contact.email}`,
    `${contact.street}, ${contact.cityStateZip}`,
  ];
  contactLines.forEach((line, i) => {
    f.textRight(line, MARGIN + CONTENT_W - 12, f.y - 16 - i * 13, 9, body, rgb(1, 1, 1));
  });
  f.y -= bannerH + 10;

  // Order details: blank lines to fill in by hand.
  const rows: Array<[string, string]> = [
    ['Company name:', 'Order date:'],
    ['Vessel name:', 'Vessel ETA:'],
    ['Vessel phone:', 'Customer PO#:'],
  ];
  const mid = MARGIN + CONTENT_W / 2 + 10;
  for (const [left, right] of rows) {
    const base = f.y - 12;
    f.text(left, MARGIN, base, 9.5, bold);
    f.page.drawLine({
      start: { x: MARGIN + bold.widthOfTextAtSize(left, 9.5) + 6, y: base - 2 },
      end: { x: mid - 16, y: base - 2 },
      thickness: 0.6,
      color: WRITE_LINE,
    });
    f.text(right, mid, base, 9.5, bold);
    f.page.drawLine({
      start: { x: mid + bold.widthOfTextAtSize(right, 9.5) + 6, y: base - 2 },
      end: { x: MARGIN + CONTENT_W, y: base - 2 },
      thickness: 0.6,
      color: WRITE_LINE,
    });
    f.y -= 20;
  }
  f.y -= 2;
  f.text(
    `Prices are from the current Sinclair's catalog as of ${priceDate}. Write the quantity in the Qty column.`,
    MARGIN,
    f.y - 9,
    8,
    body,
    MUTED,
  );
  f.y -= 18;
}

function drawFooters(f: FormDoc, contact: OrderFormContact, priceDate: string) {
  const total = f.pages.length;
  f.pages.forEach((page, i) => {
    const y = 26;
    page.drawLine({
      start: { x: MARGIN, y: y + 10 },
      end: { x: MARGIN + CONTENT_W, y: y + 10 },
      thickness: 0.5,
      color: rgb(0.85, 0.85, 0.85),
    });
    page.drawText(
      winAnsi(`Grafton Towboat Services  |  ${contact.phone}  |  ${contact.email}  |  Prices as of ${priceDate}`),
      { x: MARGIN, y, size: 7.5, font: f.fonts.body, color: MUTED },
    );
    const label = `Page ${i + 1} of ${total}`;
    page.drawText(label, {
      x: MARGIN + CONTENT_W - f.fonts.body.widthOfTextAtSize(label, 7.5),
      y,
      size: 7.5,
      font: f.fonts.body,
      color: MUTED,
    });
  });
}

export async function generateOldWayOrderFormPdf(
  items: OrderFormItem[],
  contact: OrderFormContact,
  opts: { today: string; priceDateLabel: string },
): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.setTitle("Sinclair's Foods Order Form - Grafton Towboat Services");
  pdf.setAuthor('Grafton Towboat Services');
  const fonts: Fonts = {
    body: await pdf.embedFont(StandardFonts.Helvetica),
    bold: await pdf.embedFont(StandardFonts.HelveticaBold),
  };
  const f = new FormDoc(pdf, fonts);
  f.newPage(false);
  drawFirstPageHeader(f, contact, opts.priceDateLabel);

  const sorted = [...items].sort((a, b) => (a.form_seq ?? 1e9) - (b.form_seq ?? 1e9));

  f.columnHead();
  let section = '';
  let subsection = '';
  let shade = false;
  for (const item of sorted) {
    const sec = clean(item.form_section);
    const sub = clean(item.form_subsection);
    if (sec && sec !== section) {
      section = sec;
      subsection = '';
      f.band(sec, 'section');
      shade = false;
    }
    if (sub && sub !== subsection) {
      subsection = sub;
      f.band(sub, 'subsection');
      shade = false;
    }
    f.itemRow(item, opts.today, shade);
    shade = !shade;
  }

  // Write-in items and a blank order total.
  f.band('Write-in items', 'section');
  for (let i = 1; i <= 8; i++) f.blankRow(String(i));

  f.ensure(26);
  const totalW = COLS.widths[4] + COLS.widths[5];
  const totalX = COLS.xs[4];
  f.page.drawRectangle({
    x: totalX,
    y: f.y - 24,
    width: totalW,
    height: 24,
    borderColor: LINE,
    borderWidth: 0.8,
  });
  f.page.drawLine({
    start: { x: COLS.xs[5], y: f.y },
    end: { x: COLS.xs[5], y: f.y - 24 },
    thickness: 0.4,
    color: LINE,
  });
  f.textRight('ORDER TOTAL', totalX - 8, f.y - 16, 10, fonts.bold, DARK_GREEN);

  drawFooters(f, contact, opts.priceDateLabel);
  return pdf.save();
}
