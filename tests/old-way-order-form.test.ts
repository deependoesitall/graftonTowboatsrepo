import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument } from 'pdf-lib';
import {
  generateOldWayOrderFormPdf,
  formSize,
  formatFormPrice,
  type OrderFormItem,
} from '@/lib/old-way-order-form';

const contact = {
  phone: '(618) 556-0290',
  email: 'GraftonTowboatServices@gmail.com',
  street: '25 Dagget Hollow',
  cityStateZip: 'Grafton, IL 62037',
};

function item(p: Partial<OrderFormItem>): OrderFormItem {
  return {
    form_seq: 1,
    form_section: 'Meat',
    form_subsection: 'Beef',
    upc: null,
    description: 'ITEM',
    pkg_size: null,
    uom: null,
    price: 1,
    regular_price: null,
    sale_start_date: null,
    sale_finish_date: null,
    ...p,
  };
}

test('size column: pack size, with the unit only when it adds something', () => {
  assert.equal(formSize('3#', 'EA'), '3#');
  assert.equal(formSize('24 ct', 'EACH'), '24 ct');
  assert.equal(formSize('EA', 'PACK'), 'PACK');
  assert.equal(formSize('1', 'PER LB'), '1 PER LB');
  assert.equal(formSize('16 OZ', null), '16 OZ');
  assert.equal(formSize(null, 'BOX'), 'BOX');
});

test('price formatting', () => {
  assert.equal(formatFormPrice(17.97), '$17.97');
  assert.equal(formatFormPrice(3), '$3.00');
});

test('builds a multi-page PDF with blank qty and line totals (no $0.00)', async () => {
  const items: OrderFormItem[] = [];
  for (let i = 1; i <= 400; i++) {
    items.push(
      item({
        form_seq: i,
        form_section: i < 100 ? 'Meat' : 'Grocery',
        form_subsection: i < 50 ? 'Beef' : i < 100 ? 'Pork' : 'Cereal',
        upc: `000${i}`,
        description: i === 1 ? 'GROUND CHUCK 80% LEAN' : `ITEM ${i}`,
        pkg_size: '3#',
        uom: 'EA',
        price: i === 1 ? 17.97 : 2.5,
      }),
    );
  }
  // Live sale: price is the sale price, regular_price the shelf price.
  items.push(
    item({
      form_seq: 401,
      form_section: 'Grocery',
      form_subsection: 'Cereal',
      description: 'SALE ITEM',
      price: 7.49,
      regular_price: 8.45,
      sale_start_date: '2026-10-05',
      sale_finish_date: '2026-12-27',
    }),
  );
  // Expired sale: falls back to the shelf price.
  items.push(
    item({
      form_seq: 402,
      form_section: 'Grocery',
      form_subsection: 'Cereal',
      description: 'EXPIRED SALE ITEM',
      price: 1.99,
      regular_price: 2.99,
      sale_start_date: '2026-10-05',
      sale_finish_date: '2026-11-01',
    }),
  );

  const bytes = await generateOldWayOrderFormPdf(items, contact, {
    today: '2026-12-08',
    priceDateLabel: 'December 8, 2026',
  });
  const pdf = await PDFDocument.load(bytes);
  assert.ok(pdf.getPageCount() > 3);

  // Pull the text out with pdfjs-free check: decode content streams.
  const { execFileSync } = await import('node:child_process');
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'form-')), 'f.pdf');
  fs.writeFileSync(file, bytes);
  let text = '';
  try {
    text = execFileSync('pdftotext', ['-layout', file, '-'], { encoding: 'utf8' });
  } catch {
    return; // pdftotext not installed; page-count check above still ran
  }
  assert.match(text, /GRAFTON TOWBOAT SERVICES/);
  assert.match(text, /\(618\) 556-0290/);
  assert.match(text, /Qty\s+Line total/);
  assert.match(text, /GROUND CHUCK 80% LEAN\s+3#\s+\$17\.97\s*$/m);
  assert.match(text, /SALE ITEM\s+\$7\.49/);
  assert.match(text, /EXPIRED SALE ITEM\s+\$2\.99/);
  assert.doesNotMatch(text, /\$0\.00/);
  assert.doesNotMatch(text, /#NAME\?/);
  assert.match(text, /ORDER TOTAL/);
});
