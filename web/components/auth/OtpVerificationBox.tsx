"use client";

import React, { useEffect, useState } from "react";
import { CheckCircle2, Loader2, Mail, MessageSquare, RefreshCw, ShieldCheck } from "lucide-react";

interface OtpVerificationBoxProps {
  email: string;
  phone: string;
  name?: string;
  verificationToken: string | null;
  verifiedChannel: "whatsapp" | "email" | null;
  onVerified: (token: string, channel: "whatsapp" | "email") => void;
  onResetVerification: () => void;
  externalError?: string | null;
}

export default function OtpVerificationBox({
  email,
  phone,
  name,
  verificationToken,
  verifiedChannel,
  onVerified,
  onResetVerification,
  externalError,
}: OtpVerificationBoxProps) {
  const [sending, setSending] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [otpSent, setOtpSent] = useState(false);
  const [otpChannel, setOtpChannel] = useState<"whatsapp" | "email" | null>(null);
  const [whatsappExists, setWhatsappExists] = useState<boolean | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const [otpCode, setOtpCode] = useState("");
  const [cooldown, setCooldown] = useState(0);

  const normalizedEmail = email.trim().toLowerCase();
  const normalizedPhoneDigits = phone.replace(/\D/g, "");

  useEffect(() => {
    setOtpSent(false);
    setOtpChannel(null);
    setWhatsappExists(null);
    setStatusMessage(null);
    setLocalError(null);
    setOtpCode("");
    setCooldown(0);
    if (verificationToken) {
      onResetVerification();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [normalizedEmail, normalizedPhoneDigits]);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setInterval(() => {
      setCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => clearInterval(timer);
  }, [cooldown]);

  const handleSendOtp = async () => {
    setLocalError(null);

    if (!normalizedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
      setLocalError("Please enter a valid email address first.");
      return;
    }
    const checkDigits = normalizedPhoneDigits.length === 10 ? `91${normalizedPhoneDigits}` : normalizedPhoneDigits;
    if (checkDigits.length < 11 || checkDigits.length > 15) {
      setLocalError("Please enter a valid 10-digit Indian or international mobile number.");
      return;
    }

    setSending(true);
    try {
      const res = await fetch("/api/auth/otp/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: normalizedEmail,
          phone: checkDigits,
          name: name?.trim() || "",
        }),
      });
      const data: any = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (typeof data.retryAfter === "number") {
          setCooldown(data.retryAfter);
        }
        setLocalError(data.error || "Unable to send OTP right now.");
        return;
      }

      const channel = data.channel === "whatsapp" ? "whatsapp" : "email";
      setOtpSent(true);
      setOtpChannel(channel);
      setWhatsappExists(Boolean(data.whatsappExists));
      setStatusMessage(data.message || null);
      setOtpCode("");
      setCooldown(30);
    } catch {
      setLocalError("Network error while requesting verification code.");
    } finally {
      setSending(false);
    }
  };

  const handleVerifyOtp = async () => {
    setLocalError(null);
    const digits = otpCode.replace(/\D/g, "");
    if (digits.length !== 6) {
      setLocalError("Please enter the 6-digit verification code.");
      return;
    }

    const checkDigits = normalizedPhoneDigits.length === 10 ? `91${normalizedPhoneDigits}` : normalizedPhoneDigits;
    setVerifying(true);
    try {
      const res = await fetch("/api/auth/otp/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: normalizedEmail,
          phone: checkDigits,
          otp: digits,
        }),
      });
      const data: any = await res.json().catch(() => ({}));
      if (!res.ok || !data.verified || !data.verificationToken) {
        setLocalError(data.error || "Invalid verification code. Please try again.");
        return;
      }
      const channel = data.channel === "whatsapp" ? "whatsapp" : "email";
      onVerified(data.verificationToken, channel);
    } catch {
      setLocalError("Network error while verifying code.");
    } finally {
      setVerifying(false);
    }
  };

  if (verificationToken) {
    return (
      <div className="p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 text-emerald-900">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          <div className="text-xs font-sans leading-snug">
            <span className="font-semibold block">
              {verifiedChannel === "whatsapp"
                ? "WhatsApp Number Verified"
                : "Email Address Verified"}
            </span>
            <span className="text-[11px] text-emerald-700">
              {verifiedChannel === "whatsapp"
                ? "Confirmed via WhatsApp 6-digit OTP."
                : "Number not on WhatsApp — email verified via 6-digit OTP."}
            </span>
          </div>
        </div>
        <button
          type="button"
          onClick={onResetVerification}
          className="text-[11px] font-sans text-emerald-800 hover:underline shrink-0"
        >
          Change
        </button>
      </div>
    );
  }

  const shownError = localError || externalError;

  return (
    <div className="p-4 rounded-2xl bg-[#FAF9F6] border border-[#DDD6CA] space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-copper shrink-0" />
          <div>
            <p className="text-xs font-sans font-semibold text-charcoal">
              Phone / Email OTP Verification
            </p>
            <p className="text-[11px] font-sans text-stone-500">
              Checks WhatsApp first; if unavailable, sends code to your email.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={handleSendOtp}
          disabled={sending || cooldown > 0}
          className="px-3.5 py-2 rounded-xl bg-charcoal hover:bg-copper disabled:bg-stone-300 disabled:text-stone-600 text-white text-[11px] font-sans font-medium tracking-wide inline-flex items-center gap-1.5 transition-colors shrink-0"
        >
          {sending ? (
            <>
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              <span>Checking...</span>
            </>
          ) : cooldown > 0 ? (
            <>
              <RefreshCw className="w-3 h-3" />
              <span>Resend in {cooldown}s</span>
            </>
          ) : otpSent ? (
            <>
              <RefreshCw className="w-3 h-3" />
              <span>Resend OTP</span>
            </>
          ) : (
            <span>Send OTP</span>
          )}
        </button>
      </div>

      {otpSent && statusMessage && (
        <div
          className={`p-2.5 rounded-xl border text-[11px] font-sans flex items-start gap-2 ${
            otpChannel === "whatsapp"
              ? "bg-emerald-50 border-emerald-200 text-emerald-900"
              : "bg-amber-50 border-amber-200 text-amber-900"
          }`}
        >
          {otpChannel === "whatsapp" ? (
            <MessageSquare className="w-3.5 h-3.5 text-emerald-700 mt-0.5 shrink-0" />
          ) : (
            <Mail className="w-3.5 h-3.5 text-amber-700 mt-0.5 shrink-0" />
          )}
          <div>
            <span className="font-semibold block">
              {otpChannel === "whatsapp"
                ? "WhatsApp Verified Active"
                : whatsappExists === false
                  ? "No WhatsApp Found — Email Verification Sent"
                  : "Email Verification Sent"}
            </span>
            <span>{statusMessage}</span>
          </div>
        </div>
      )}

      {otpSent && (
        <div className="flex flex-col sm:flex-row gap-2">
          <input
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            value={otpCode}
            onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                handleVerifyOtp();
              }
            }}
            placeholder="Enter 6-digit OTP"
            aria-label="Enter 6-digit verification code"
            className="flex-1 border border-[#DDD6CA] focus:border-charcoal px-3.5 py-2.5 text-sm tracking-[0.25em] font-mono text-charcoal outline-none bg-white rounded-xl"
          />
          <button
            type="button"
            onClick={handleVerifyOtp}
            disabled={verifying || otpCode.length !== 6}
            className="px-4 py-2.5 rounded-xl bg-copper hover:bg-copper-hover disabled:bg-stone-300 disabled:text-stone-600 text-white text-xs font-sans font-medium inline-flex items-center justify-center gap-1.5 transition-colors shrink-0"
          >
            {verifying ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>Verifying...</span>
              </>
            ) : (
              <span>Verify Code</span>
            )}
          </button>
        </div>
      )}

      {shownError && (
        <p className="text-[11px] text-red-600 font-sans">{shownError}</p>
      )}
    </div>
  );
}
