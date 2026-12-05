// src/app/api/admin/website-enquiries/route.ts
//
// What people typed into the website contact form (contact_submissions).
// Grafton Towboat Services staff only: names, emails and phone numbers of
// people who wrote in. Sinclair's roles get a 403.
//
// GET   → newest first. Each row says whether it is spam (parked by the form,
//         or something today's filter would park), so the page can hide those.
// PATCH { id, handled } → tick or untick "handled", recording who and when.
//
// Migration 068 already creates handled / handled_at / handled_by. If a
// database is somehow missing them, GET still lists enquiries (handled_supported
// false) and PATCH answers with a plain message instead of crashing.
import { NextRequest, NextResponse } from 'next/server';
import { createServiceClient } from '@/lib/supabase/server';
import { requireAdmin } from '@/lib/admin-auth-server';
import { isSpamRow } from '@/lib/contact-spam';

export const dynamic = 'force-dynamic';

const LIMIT = 500;
const BASE_COLS = 'id, name, email, phone, vessel, message, emailed_at, email_error, created_at';
const HANDLED_COLS = 'handled, handled_at, handled_by';

type Row = {
  id: string; name: string; email: string | null; phone: string | null; vessel: string | null;
  message: string; emailed_at: string | null; email_error: string | null; created_at: string;
  handled?: boolean; handled_at?: string | null; handled_by?: string | null;
};

const isMissingColumn = (e: { code?: string; message?: string } | null) =>
  !!e && (e.code === '42703' || /column .*handled/i.test(e.message || ''));

export async function GET(req: NextRequest) {
  const session = requireAdmin(req, { gtsOnly: true });
  if (session instanceof NextResponse) return session;
  const supabase = createServiceClient();

  let handledSupported = true;
  let data: unknown;
  let error: { code?: string; message?: string } | null;
  ({ data, error } = await supabase
    .from('contact_submissions')
    .select(`${BASE_COLS}, ${HANDLED_COLS}`)
    .order('created_at', { ascending: false })
    .limit(LIMIT));
  if (isMissingColumn(error)) {
    handledSupported = false;
    ({ data, error } = await supabase
      .from('contact_submissions')
      .select(BASE_COLS)
      .order('created_at', { ascending: false })
      .limit(LIMIT));
  }
  if (error) return NextResponse.json({ error: 'Could not load website enquiries.' }, { status: 500 });

  const enquiries = ((data || []) as unknown as Row[]).map(r => ({
    id: r.id,
    name: r.name,
    email: r.email,
    phone: r.phone,
    vessel: r.vessel,
    message: r.message,
    created_at: r.created_at,
    // Saved but the notification email failed: Jen should know she never got it.
    email_failed: !!r.email_error && !r.email_error.startsWith('parked:'),
    is_spam: isSpamRow(r),
    handled: handledSupported ? !!r.handled : false,
    handled_at: handledSupported ? r.handled_at ?? null : null,
    handled_by: handledSupported ? r.handled_by ?? null : null,
  }));

  return NextResponse.json({ enquiries, handled_supported: handledSupported });
}

export async function PATCH(req: NextRequest) {
  const session = requireAdmin(req, { gtsOnly: true });
  if (session instanceof NextResponse) return session;

  const body = await req.json().catch(() => ({}));
  const id = String(body.id || '').trim();
  if (!id || typeof body.handled !== 'boolean') {
    return NextResponse.json({ error: 'Which enquiry, and handled or not, are both needed.' }, { status: 400 });
  }
  const handled: boolean = body.handled;

  const supabase = createServiceClient();
  const { data, error } = await supabase
    .from('contact_submissions')
    .update(
      handled
        ? { handled: true, handled_at: new Date().toISOString(), handled_by: session.display_name || session.username }
        : { handled: false, handled_at: null, handled_by: null },
    )
    .eq('id', id)
    .select('id, handled, handled_at, handled_by')
    .maybeSingle();

  if (isMissingColumn(error)) {
    return NextResponse.json(
      { error: "Ticking enquiries off isn't switched on yet. Ask Deepen to finish the setup." },
      { status: 409 },
    );
  }
  if (error) return NextResponse.json({ error: 'Could not save that. Please try again.' }, { status: 500 });
  if (!data) return NextResponse.json({ error: 'That enquiry was not found.' }, { status: 404 });
  return NextResponse.json({ enquiry: data });
}
