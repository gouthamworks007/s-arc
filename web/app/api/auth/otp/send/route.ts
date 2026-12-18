import { NextRequest, NextResponse } from "next/server";
import { d1 } from "@/lib/d1";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function normalizePhoneDigits(raw: string): string {
  const digits = String(raw || "").replace(/\D/g, "");
  if (digits.length === 10) return `91${digits}`;
  return digits;
}

export async function POST(req: NextRequest) {
  const clientIp = getClientIp(req.headers);
  const ipLimit = checkRateLimit(`otp:send:${clientIp}`, 12, 60 * 1000);
  if (!ipLimit.allowed) {
    return NextResponse.json(
      { error: `Too many OTP requests. Please wait ${ipLimit.retryAfterSeconds} seconds.` },
      { status: 429, headers: { "Retry-After": String(ipLimit.retryAfterSeconds) } }
    );
  }

  try {
    const body: any = await req.json().catch(() => ({}));
    const cleanEmail = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    const cleanName = typeof body.name === "string" ? body.name.trim() : "";
    const phoneDigits = normalizePhoneDigits(typeof body.phone === "string" ? body.phone : "");

    if (!cleanEmail || !EMAIL_REGEX.test(cleanEmail)) {
      return NextResponse.json({ error: "Please enter a valid email address first." }, { status: 400 });
    }
    if (phoneDigits.length < 11 || phoneDigits.length > 15) {
      return NextResponse.json(
        { error: "Please enter a valid 10-digit Indian or international mobile number." },
        { status: 400 }
      );
    }

    const existing = await d1.first(
      "SELECT id FROM users WHERE lower(email) = lower(?) LIMIT 1",
      [cleanEmail]
    );
    if (existing) {
      return NextResponse.json(
        { error: "An account with this email address already exists. Please sign in instead." },
        { status: 409 }
      );
    }

    const upstreamBase = (process.env.OTP_UPSTREAM_URL || "https://southernarchitecture.in").replace(/\/+$/, "");
    const upstreamResp = await fetch(`${upstreamBase}/api/auth/otp/send`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        email: cleanEmail,
        phone: phoneDigits,
        name: cleanName,
      }),
      signal: AbortSignal.timeout(20000),
    });

    const data = await upstreamResp.json().catch(() => ({
      error: "Unexpected response from OTP gateway.",
    }));
    return NextResponse.json(data, { status: upstreamResp.status });
  } catch (err: any) {
    console.error("Local OTP send proxy error:", err?.message || err);
    return NextResponse.json(
      { error: "Unable to reach OTP service right now. Please try again." },
      { status: 502 }
    );
  }
}
