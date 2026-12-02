// Any signed-in admin can READ whether Sinclair Shop-now test mode is on,
// so the warning banner can appear on every admin page (including staff on
// Orders). Turning it off still goes through PATCH /api/admin/settings and
// stays owner-only — the same Restore path as Settings → Email.
import { NextRequest, NextResponse } from 'next/server';
import { createServiceClient } from '@/lib/supabase/server';
import { requireAdmin } from '@/lib/admin-auth-server';

export async function GET(req: NextRequest) {
  const session = requireAdmin(req);
  if (session instanceof NextResponse) return session;

  const supabase = createServiceClient();
  const { data, error } = await supabase
    .from('admin_settings')
    .select('sinclair_email_test_mode, sinclair_order_emails')
    .single();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const isOwner = session.role === 'owner';
  return NextResponse.json({
    sinclair_email_test_mode: !!data?.sinclair_email_test_mode,
    can_restore: isOwner,
    // Held store list is only needed for the owner's Restore payload.
    sinclair_order_emails: isOwner ? String(data?.sinclair_order_emails || '') : '',
  });
}
