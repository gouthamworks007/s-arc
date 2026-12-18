import { NextRequest, NextResponse } from "next/server";
import { createOtpVerificationToken } from "@/lib/jwt";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function normalizePhoneDigits(raw: string): string {
  const digits = String(raw || "").replace(/\D/g, "");
  if (digits.length === 10) return `91${digits}`;
  return digits;
}

export async function POST(req: NextRequest) {
  const clientIp = getClientIp(req.headers);
  const ipLimit = checkRateLimit(`otp:verify:${clientIp}`, 20, 60 * 1000);
  if (!ipLimit.allowed) {
    return NextResponse.json(
      { error: `Too many verification attempts. Please wait ${ipLimit.retryAfterSeconds} seconds.` },
      { status: 429, headers: { "Retry-After": String(ipLimit.retryAfterSeconds) } }
    );
  }

  try {
    const body: any = await req.json().catch(() => ({}));
    const cleanEmail = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    const phoneDigits = normalizePhoneDigits(typeof body.phone === "string" ? body.phone : "");
    const cleanOtp = typeof body.otp === "string" ? body.otp.replace(/\D/g, "") : "";

    if (!cleanEmail || !EMAIL_REGEX.test(cleanEmail)) {
      return NextResponse.json({ error: "Valid email address is required." }, { status: 400 });
    }
    if (cleanOtp.length !== 6) {
      return NextResponse.json({ error: "Please enter the 6-digit verification code." }, { status: 400 });
    }

    const upstreamBase = (process.env.OTP_UPSTREAM_URL || "https://southernarchitecture.in").replace(/\/+$/, "");
    const upstreamResp = await fetch(`${upstreamBase}/api/auth/otp/verify`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        email: cleanEmail,
        phone: phoneDigits,
        otp: cleanOtp,
      }),
      signal: AbortSignal.timeout(15000),
    });

    const data: any = await upstreamResp.json().catch(() => ({
      error: "Unexpected response from OTP verification service.",
    }));

    if (!upstreamResp.ok || !data.verified) {
      return NextResponse.json(data, { status: upstreamResp.status });
    }

    const localToken = await createOtpVerificationToken({
      email: cleanEmail,
      phone: phoneDigits,
      channel: data.channel === "whatsapp" ? "whatsapp" : "email",
      whatsappExists: Boolean(data.whatsappExists),
    });

    return NextResponse.json({
      verified: true,
      verificationToken: localToken,
      channel: data.channel === "whatsapp" ? "whatsapp" : "email",
      whatsappExists: Boolean(data.whatsappExists),
    });
  } catch (err: any) {
    console.error("Local OTP verify proxy error:", err?.message || err);
    return NextResponse.json(
      { error: "Unable to verify OTP right now. Please try again." },
      { status: 502 }
    );
  }
}
