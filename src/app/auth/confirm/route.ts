// src/app/auth/confirm/route.ts
//
// Opens a set-password link from /api/admin/set-password-link. Verifies the
// one-time token on the server (so it works on any phone, not only the one
// that asked for it), sets the session cookies, and goes to Set New Password.
import { NextRequest, NextResponse } from 'next/server';
import { createServerClient } from '@supabase/ssr';

export async function GET(request: NextRequest) {
  const { searchParams, origin } = new URL(request.url);
  const tokenHash = searchParams.get('token_hash');
  const type = searchParams.get('type');
  if (!tokenHash || type !== 'recovery') return NextResponse.redirect(`${origin}/`);

  const response = NextResponse.redirect(`${origin}/auth/reset-password`);
  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() { return request.cookies.getAll(); },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value, options }) => {
            request.cookies.set(name, value);
            response.cookies.set(name, value, options);
          });
        },
      },
    },
  );

  const { error } = await supabase.auth.verifyOtp({ token_hash: tokenHash, type: 'recovery' });
  if (error) {
    console.error('Auth confirm error:', error.message);
    // Reset page explains the link expired and offers a way back.
    return NextResponse.redirect(`${origin}/auth/reset-password?expired=1`);
  }
  return response;
}
