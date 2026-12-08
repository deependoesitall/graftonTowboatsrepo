// src/app/sinclair-order-form.pdf/route.ts
//
// Serves the printable "old way" order form at the same address the static
// file used to live at (/sinclair-order-form.pdf), built fresh from the
// paper-form items in the catalog so prices match what the online catalog
// charges today.

import { NextResponse } from 'next/server';
import { createServiceClient } from '@/lib/supabase/server';
import { chicagoCalendarDate } from '@/lib/catalog-price';
import { generateOldWayOrderFormPdf, type OrderFormItem } from '@/lib/old-way-order-form';
import { BUSINESS } from '@/app/site/content';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const COLUMNS =
  'form_seq, form_section, form_subsection, upc, description, pkg_size, uom, price, regular_price, sale_start_date, sale_finish_date';

const PAGE_SIZE = 1000;

async function loadFormItems(): Promise<OrderFormItem[]> {
  const supabase = createServiceClient();
  const rows: OrderFormItem[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await supabase
      .from('products')
      .select(COLUMNS)
      .eq('store_only', false)
      .eq('is_active', true)
      .not('form_seq', 'is', null)
      .order('form_seq', { ascending: true })
      .range(from, from + PAGE_SIZE - 1);
    if (error) throw new Error(error.message);
    if (!data || data.length === 0) break;
    rows.push(...(data as unknown as OrderFormItem[]));
    if (data.length < PAGE_SIZE) break;
  }
  return rows;
}

export async function GET() {
  let items: OrderFormItem[];
  try {
    items = await loadFormItems();
  } catch (err) {
    console.error('order form error:', err);
    return NextResponse.json({ error: 'Could not build the order form.' }, { status: 500 });
  }

  const today = chicagoCalendarDate();
  const priceDateLabel = new Date(`${today}T12:00:00Z`).toLocaleDateString('en-US', {
    month: 'long',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });

  const pdf = await generateOldWayOrderFormPdf(
    items,
    {
      phone: BUSINESS.phone,
      email: BUSINESS.email,
      street: BUSINESS.street,
      cityStateZip: BUSINESS.cityStateZip,
    },
    { today, priceDateLabel },
  );

  return new NextResponse(Buffer.from(pdf), {
    status: 200,
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': 'inline; filename="sinclair-order-form.pdf"',
      // Always fresh prices: rebuild on every request.
      'Cache-Control': 'no-store, max-age=0',
    },
  });
}
