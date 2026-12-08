// src/app/api/admin/set-password-link/route.ts
//
// "Email a set-password link" — the other way to give someone a login, for
// when Jen would rather not type a password for them. GTS staff only.
//
// POST { email, first_name?, boat_name? } → makes a one-time Supabase
// password-recovery link for that existing account and emails it through
// Resend, the same sender and reply-to as the welcome email. The link opens
// /auth/confirm, which signs them in and sends them to Set New Password.
// Nothing is emailed to anyone but that one login address.
import { NextRequest, NextResponse } from 'next/server';
import { Resend } from 'resend';
import { requireAdmin } from '@/lib/admin-auth-server';
import { createServiceClient } from '@/lib/supabase/server';
import { buildSetPasswordEmail } from '@/lib/customer-emails';
import { isValidEmail } from '@/lib/email-address';

export async function POST(req: NextRequest) {
  const session = requireAdmin(req, { gtsOnly: true });
  if (session instanceof NextResponse) return session;

  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) return NextResponse.json({ error: 'RESEND_API_KEY is not set.' }, { status: 500 });

  const body = await req.json().catch(() => ({}));
  const email = String(body.email || '').trim().toLowerCase();
  if (!isValidEmail(email)) return NextResponse.json({ error: 'Valid email required' }, { status: 400 });

  const supabase = createServiceClient();
  const { data, error } = await supabase.auth.admin.generateLink({ type: 'recovery', email });
  const tokenHash = data?.properties?.hashed_token;
  if (error || !tokenHash) {
    return NextResponse.json({ error: error?.message || 'Could not make the link.' }, { status: 502 });
  }
  const link = `${req.nextUrl.origin}/auth/confirm?token_hash=${encodeURIComponent(tokenHash)}&type=recovery`;

  const { subject, html } = buildSetPasswordEmail({
    firstName: String(body.first_name || ''),
    vesselName: String(body.boat_name || ''),
    loginEmail: email,
    link,
  });

  const { data: settings } = await supabase.from('admin_settings').select('business_email').maybeSingle();
  const replyTo = settings?.business_email || process.env.BUSINESS_EMAIL || 'GraftonTowboatServices@gmail.com';
  const fromAddr = process.env.EMAIL_FROM || 'onboarding@resend.dev';
  const from = fromAddr.includes('<') ? fromAddr : `Grafton Towboat Services <${fromAddr}>`;

  try {
    const result = await new Resend(apiKey).emails.send({ from, to: [email], replyTo, subject, html });
    if (result.error) return NextResponse.json({ error: result.error.message || 'Send failed' }, { status: 502 });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Send failed' }, { status: 502 });
  }
  return NextResponse.json({ ok: true, to: email });
}
