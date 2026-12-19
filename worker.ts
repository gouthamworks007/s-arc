import { SignJWT, jwtVerify } from "jose";
import bcrypt from "bcryptjs";

export interface Env {
  DB: D1Database;
  BUCKET?: R2Bucket;
  ASSETS: Fetcher;
  EMAIL?: {
    send(message: {
      to?: string | { email: string; name: string } | Array<string | { email: string; name: string }>;
      cc?: string | { email: string; name: string } | Array<string | { email: string; name: string }>;
      bcc?: string | { email: string; name: string } | Array<string | { email: string; name: string }>;
      from: string | { email: string; name: string };
      subject: string;
      html?: string;
      text?: string;
      replyTo?: string | { email: string; name: string };
      headers?: Record<string, string>;
    }): Promise<{ messageId?: string }>;
  };
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  JWT_SECRET?: string;
  NEXT_PUBLIC_APP_URL?: string;
  RESEND_API_KEY?: string;
  BREVO_API_KEY?: string;
  WA_BOT_URL?: string;
  WA_BOT_API_KEY?: string;
  WA_ALERT_PHONE?: string;
}

const STUDIO_EMAIL = "contact@southernarchitecture.in";
const STUDIO_INBOX = "southernarchitecture1@gmail.com";
const STUDIO_SENDER = { email: STUDIO_EMAIL, name: "S-ARC | Southern Architecture" };
const RESEND_SENDER_EMAIL = "contact@email.southernarchitecture.in";
const RESEND_SENDER = `${STUDIO_SENDER.name} <${RESEND_SENDER_EMAIL}>`;

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

async function sendPlatformEmail(
  env: Env,
  payload: {
    to: string | { email: string; name: string };
    subject: string;
    html: string;
    text: string;
    replyTo?: string | { email: string; name: string };
  }
): Promise<{ ok: boolean; error?: string }> {
  const toAddr = typeof payload.to === "string" ? payload.to : payload.to.email;
  const toObj = typeof payload.to === "string" ? { email: payload.to } : payload.to;
  const replyObj = payload.replyTo
    ? typeof payload.replyTo === "string"
      ? { email: payload.replyTo }
      : payload.replyTo
    : undefined;

  if (env.RESEND_API_KEY) {
    try {
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${env.RESEND_API_KEY}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          from: RESEND_SENDER,
          to: [toAddr],
          subject: payload.subject,
          html: payload.html,
          text: payload.text,
          reply_to: replyObj ? replyObj.email : STUDIO_EMAIL,
        }),
      });
      if (!res.ok) {
        const errText = await res.text();
        console.error("Resend API error:", res.status, errText);
        return { ok: false, error: errText };
      }
      return { ok: true };
    } catch (err: any) {
      console.error("Resend fetch error:", err?.message || err);
      return { ok: false, error: err?.message || "Resend request failed" };
    }
  }

  if (env.BREVO_API_KEY) {
    try {
      const res = await fetch("https://api.brevo.com/v3/smtp/email", {
        method: "POST",
        headers: {
          "api-key": env.BREVO_API_KEY,
          Accept: "application/json",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          sender: STUDIO_SENDER,
          to: [toObj],
          subject: payload.subject,
          htmlContent: payload.html,
          textContent: payload.text,
          ...(replyObj ? { replyTo: replyObj } : {}),
        }),
      });
      if (!res.ok) {
        const errText = await res.text();
        console.error("Brevo API error:", res.status, errText);
        return { ok: false, error: errText };
      }
      return { ok: true };
    } catch (err: any) {
      console.error("Brevo fetch error:", err?.message || err);
      return { ok: false, error: err?.message || "Brevo request failed" };
    }
  }

  if (!env.EMAIL) {
    return { ok: false, error: "Email binding not configured" };
  }
  try {
    await env.EMAIL.send({
      from: STUDIO_SENDER,
      to: payload.to,
      subject: payload.subject,
      html: payload.html,
      text: payload.text,
      ...(payload.replyTo ? { replyTo: payload.replyTo } : {}),
    });
    return { ok: true };
  } catch (err: any) {
    console.error("Email Sending failed:", err?.code || "ERR", err?.message || err);
    return { ok: false, error: err?.message || "Failed to send email" };
  }
}

const DEFAULT_JWT_SECRET = "s-arc-secure-production-jwt-key-2026-south-arch";

function normalizePhoneDigits(raw: string): string {
  const digits = String(raw || "").replace(/\D/g, "");
  if (digits.length === 10) return `91${digits}`;
  return digits;
}

function maskPhoneDigits(digits: string): string {
  if (digits.length <= 4) return digits;
  const cc = digits.startsWith("91") && digits.length >= 12 ? "+91 " : "+";
  const local = digits.startsWith("91") && digits.length >= 12 ? digits.slice(2) : digits;
  return `${cc}${"•".repeat(Math.max(2, local.length - 4))}${local.slice(-4)}`;
}

function generateSixDigitOtp(): string {
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return String((buf[0] % 900000) + 100000);
}

async function hashOtpCode(email: string, otp: string, env: Env): Promise<string> {
  const secret = env.JWT_SECRET?.trim() || (env.NEXT_PUBLIC_APP_URL?.includes("localhost") ? DEFAULT_JWT_SECRET : "");
  if (!secret) {
    throw new Error("Server JWT_SECRET is not configured.");
  }
  const payload = new TextEncoder().encode(`${email}:${otp}:${secret}`);
  const digest = await crypto.subtle.digest("SHA-256", payload);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function ensureOtpTable(env: Env): Promise<void> {
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS otp_verifications (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL,
      phone TEXT NOT NULL,
      code_hash TEXT NOT NULL,
      channel TEXT NOT NULL,
      whatsapp_exists INTEGER DEFAULT 0,
      attempts INTEGER DEFAULT 0,
      expires_at INTEGER NOT NULL,
      verified_at INTEGER,
      created_at INTEGER NOT NULL
    )`
  ).run();
  await env.DB.prepare(
    `CREATE INDEX IF NOT EXISTS idx_otp_email_created ON otp_verifications(email, created_at)`
  ).run();
}

const DEFAULT_STUDIO_ALERT_WHATSAPP = "918589055868";

async function sendWhatsAppNotification(
  env: Env,
  rawPhone: string | null | undefined,
  text: string
): Promise<{ ok: boolean; error?: string }> {
  if (!env.WA_BOT_URL || !env.WA_BOT_API_KEY) {
    return { ok: false, error: "WhatsApp gateway not configured" };
  }
  const digits = normalizePhoneDigits(rawPhone || "");
  if (digits.length < 11 || digits.length > 15) {
    return { ok: false, error: "Invalid destination phone" };
  }
  try {
    const waBase = env.WA_BOT_URL.replace(/\/+$/, "");
    const res = await fetch(`${waBase}/api/send`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-API-Key": env.WA_BOT_API_KEY,
      },
      body: JSON.stringify({ to: digits, text: text.slice(0, 4000) }),
      signal: AbortSignal.timeout(12000),
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      return { ok: false, error: `HTTP ${res.status}: ${errText.slice(0, 200)}` };
    }
    return { ok: true };
  } catch (err: any) {
    return { ok: false, error: err?.message || "WhatsApp notification failed" };
  }
}

// -------------------------------------------------------------
// S-ARC LIVE SECURITY & SAFETY ENGINE
// -------------------------------------------------------------

// Whitelisted Origins for Strict CORS Enforcement (production never accepts localhost)
const PRODUCTION_ORIGINS = new Set([
  "https://southernarchitecture.in",
  "https://www.southernarchitecture.in",
]);
const DEV_ORIGINS = new Set([
  "http://localhost:3000",
  "http://127.0.0.1:3000",
]);

function isOriginAllowed(origin: string | null, request: Request): boolean {
  if (!origin) return false;
  if (PRODUCTION_ORIGINS.has(origin)) return true;
  const host = new URL(request.url).hostname;
  if ((host === "localhost" || host === "127.0.0.1") && DEV_ORIGINS.has(origin)) {
    return true;
  }
  return false;
}

function sanitizeRelativeRedirect(raw: string | null | undefined, fallback: string = "/dashboard"): string {
  const val = String(raw || "").trim();
  if (!val || !val.startsWith("/") || val.startsWith("//") || val.startsWith("/\\") || /[\r\n\0]/.test(val)) {
    return fallback;
  }
  return val;
}

function sanitizeSafeAssetUrl(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const val = raw.trim();
  if (!val) return null;
  if (val.startsWith("/") && !val.startsWith("//") && !val.startsWith("/\\") && !/[\r\n\0]/.test(val)) {
    return val;
  }
  try {
    const parsed = new URL(val);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return parsed.toString();
    }
  } catch {}
  return null;
}

const EXTENSION_TO_MIME: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".pdf": "application/pdf",
  ".dwg": "application/acad",
  ".dxf": "application/dxf",
  ".rvt": "application/octet-stream",
  ".skp": "application/octet-stream",
  ".bim": "application/octet-stream",
  ".ifc": "application/x-step",
  ".zip": "application/zip",
  ".rar": "application/vnd.rar",
  ".7z": "application/x-7z-compressed",
};

const SENSITIVE_ARCHIVE_EXTENSIONS = new Set([".dwg", ".dxf", ".rvt", ".skp", ".bim", ".ifc", ".zip", ".rar", ".7z"]);

function isValidIpLiteral(ip: string): boolean {
  const clean = ip.trim();
  const ipv4 = /^(?:\d{1,3}\.){3}\d{1,3}$/;
  const ipv6 = /^[0-9a-fA-F:]{2,45}$/;
  return ipv4.test(clean) || (clean.includes(":") && ipv6.test(clean));
}

async function checkPersistentRateLimit(
  env: Env,
  ip: string,
  action: string,
  maxRequests: number,
  windowSeconds: number
): Promise<{ allowed: boolean; retryAfter?: number }> {
  const mem = checkRateLimit(ip, action, maxRequests, windowSeconds);
  if (!mem.allowed) return mem;
  const now = Date.now();
  const key = `${ip.slice(0, 64)}:${action}`;
  const expiresAt = now + windowSeconds * 1000;
  try {
    await env.DB.prepare(
      `CREATE TABLE IF NOT EXISTS rate_limits (key TEXT PRIMARY KEY, count INTEGER NOT NULL, reset_at INTEGER NOT NULL)`
    ).run();
    const row = await env.DB.prepare("SELECT count, reset_at FROM rate_limits WHERE key = ? LIMIT 1")
      .bind(key)
      .first<{ count: number; reset_at: number }>();
    if (!row || Number(row.reset_at) < now) {
      await env.DB.prepare("INSERT OR REPLACE INTO rate_limits (key, count, reset_at) VALUES (?, 1, ?)")
        .bind(key, expiresAt)
        .run();
      return { allowed: true };
    }
    if (Number(row.count) >= maxRequests) {
      return { allowed: false, retryAfter: Math.max(1, Math.ceil((Number(row.reset_at) - now) / 1000)) };
    }
    await env.DB.prepare("UPDATE rate_limits SET count = count + 1 WHERE key = ?").bind(key).run();
    return { allowed: true };
  } catch {
    return mem;
  }
}

// Whitelisted File Upload Extensions for S-ARC
const ALLOWED_UPLOAD_EXTENSIONS = new Set([
  // Web-Safe Images (Thumbnails, Gallery, Avatars)
  ".jpg", ".jpeg", ".png", ".webp", ".avif",
  // Architectural CAD & BIM Packages
  ".dwg", ".dxf", ".rvt", ".skp", ".bim", ".ifc", ".zip", ".rar", ".7z",
  // Sanction & Deliverable Documents
  ".pdf"
]);

// Sliding-Window Edge Rate Limiting Cache
interface RateLimitEntry {
  count: number;
  resetTime: number;
}
const rateLimitCache = new Map<string, RateLimitEntry>();

function checkRateLimit(ip: string, action: string, maxRequests: number, windowSeconds: number): { allowed: boolean; retryAfter?: number } {
  const now = Date.now();
  const key = `${ip}:${action}`;

  // Periodic pruning of expired entries
  if (rateLimitCache.size > 5000) {
    for (const [k, v] of rateLimitCache.entries()) {
      if (v.resetTime < now) rateLimitCache.delete(k);
    }
  }

  const current = rateLimitCache.get(key);
  if (!current || current.resetTime < now) {
    rateLimitCache.set(key, { count: 1, resetTime: now + windowSeconds * 1000 });
    return { allowed: true };
  }

  if (current.count >= maxRequests) {
    const retryAfter = Math.ceil((current.resetTime - now) / 1000);
    return { allowed: false, retryAfter };
  }

  current.count++;
  return { allowed: true };
}

// Short-TTL edge cache for platform_settings.maintenanceMode so public HTML routes avoid a D1 read on every hit
const MAINTENANCE_CACHE_TTL_MS = 45_000;
let cachedMaintenanceState: { value: boolean; expiresAt: number } | null = null;

async function isMaintenanceModeEnabled(env: Env): Promise<boolean> {
  const now = Date.now();
  if (cachedMaintenanceState && now < cachedMaintenanceState.expiresAt) {
    return cachedMaintenanceState.value;
  }
  try {
    const row = await env.DB.prepare(
      "SELECT value FROM platform_settings WHERE key = 'maintenanceMode' LIMIT 1"
    ).first<{ value: string }>();
    let enabled = false;
    if (row?.value !== undefined) {
      try {
        enabled = Boolean(JSON.parse(row.value));
      } catch {
        enabled = row.value === "true" || row.value === "1";
      }
    }
    cachedMaintenanceState = { value: enabled, expiresAt: now + MAINTENANCE_CACHE_TTL_MS };
    return enabled;
  } catch {
    return cachedMaintenanceState?.value ?? false;
  }
}

function getCorsHeaders(request: Request): Headers {
  const headers = new Headers();
  const origin = request.headers.get("Origin");
  if (isOriginAllowed(origin, request) && origin) {
    headers.set("Access-Control-Allow-Origin", origin);
    headers.set("Access-Control-Allow-Credentials", "true");
    headers.set("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
    headers.set("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Requested-With, Cookie");
    headers.set("Access-Control-Max-Age", "86400");
    headers.set("Vary", "Origin");
  }
  return headers;
}

function applySecurityHeaders(request: Request, response: Response): Response {
  const headers = new Headers(response.headers);
  const url = new URL(request.url);

  // 1. Strict-Transport-Security (HSTS): Enforce HTTPS for 2 years with preloading
  headers.set("Strict-Transport-Security", "max-age=63072000; includeSubDomains; preload");

  // 2. Prevent MIME-Type Confusion & Drive-By Downloads
  headers.set("X-Content-Type-Options", "nosniff");

  // 3. Clickjacking Protection
  headers.set("X-Frame-Options", "SAMEORIGIN");

  // 4. Referrer Policy: Strip query parameters on cross-origin requests
  headers.set("Referrer-Policy", "strict-origin-when-cross-origin");

  // 5. Hardware & Privacy Permissions Lock-Down
  headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=(self), payment=(), usb=(), display-capture=()");

  // 6. Cross-Origin Isolation for OAuth Popups
  headers.set("Cross-Origin-Opener-Policy", "same-origin-allow-popups");

  // 7. Content-Security-Policy (CSP)
  if (url.pathname.startsWith("/uploads/")) {
    headers.set("Content-Security-Policy", "default-src 'none'; img-src 'self' data: blob:; style-src 'unsafe-inline'; sandbox");
  } else if (!url.pathname.startsWith("/api/")) {
    headers.set(
      "Content-Security-Policy",
      "default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval' https://accounts.google.com https://apis.google.com https://challenges.cloudflare.com https://static.cloudflareinsights.com; worker-src 'self' blob:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data: blob: https://images.unsplash.com https://plus.unsplash.com https://lh3.googleusercontent.com https://*.googleusercontent.com https://southernarchitecture.in https://*.southernarchitecture.in https://*.tile.openstreetmap.org https://server.arcgisonline.com https://services.arcgisonline.com https://basemaps.cartocdn.com https://*.basemaps.cartocdn.com https://api.mapbox.com https://api.maptiler.com; media-src 'self' data: blob: https://southernarchitecture.in https://*.southernarchitecture.in; connect-src 'self' https://southernarchitecture.in https://www.southernarchitecture.in https://accounts.google.com https://www.googleapis.com https://nominatim.openstreetmap.org https://*.tile.openstreetmap.org https://server.arcgisonline.com https://services.arcgisonline.com https://basemaps.cartocdn.com https://*.basemaps.cartocdn.com https://api.mapbox.com https://api.maptiler.com https://cloudflareinsights.com; frame-src 'self' https://accounts.google.com https://challenges.cloudflare.com; object-src 'none'; base-uri 'self'; form-action 'self' https://accounts.google.com; frame-ancestors 'self'; upgrade-insecure-requests;"
    );
  }

  // 8. CORS Headers for API requests
  if (url.pathname.startsWith("/api/")) {
    const origin = request.headers.get("Origin");
    if (isOriginAllowed(origin, request) && origin) {
      headers.set("Access-Control-Allow-Origin", origin);
      headers.set("Access-Control-Allow-Credentials", "true");
      headers.set("Vary", "Origin");
    }
  }

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function getJwtKey(env: Env): Uint8Array {
  const secret = env.JWT_SECRET?.trim() || (env.NEXT_PUBLIC_APP_URL?.includes("localhost") ? DEFAULT_JWT_SECRET : "");
  if (!secret) {
    throw new Error("JWT_SECRET must be configured in Worker secrets.");
  }
  return new TextEncoder().encode(secret);
}

function parseCookies(cookieHeader: string | null): Record<string, string> {
  const cookies: Record<string, string> = {};
  if (!cookieHeader) return cookies;
  for (const item of cookieHeader.split(";")) {
    const [k, v] = item.trim().split("=");
    if (k && v) {
      cookies[k] = decodeURIComponent(v);
    }
  }
  return cookies;
}

async function authenticateUser(request: Request, env: Env): Promise<any | null> {
  const cookies = parseCookies(request.headers.get("Cookie"));
  const authHeader = request.headers.get("Authorization");
  const token = authHeader?.startsWith("Bearer ") ? authHeader.split(" ")[1] : cookies["sarc_session_token"];
  if (!token) return null;
  try {
    const jwtKey = getJwtKey(env);
    const { payload } = await jwtVerify(token, jwtKey, {
      issuer: "s-arc-platform",
      audience: "s-arc-users",
    });
    if (!payload?.id) return null;
    try {
      const dbUser = await env.DB.prepare(
        "SELECT id, name, email, role, sub_role, status, studio_name, coa_number, verification_badge FROM users WHERE id = ? LIMIT 1"
      )
        .bind(payload.id)
        .first<any>();
      if (dbUser) {
        if (dbUser.status === "suspended") {
          return null;
        }
        return {
          ...payload,
          id: dbUser.id,
          name: dbUser.name || payload.name,
          email: dbUser.email || payload.email,
          role: dbUser.role === "super_admin" ? "admin" : dbUser.role,
          subRole: dbUser.sub_role || undefined,
          status: dbUser.status,
          studioName: dbUser.studio_name || undefined,
          coaNumber: dbUser.coa_number || undefined,
          verificationBadge: dbUser.verification_badge || "none",
        };
      }
    } catch {}
    return payload;
  } catch {
    return null;
  }
}

function formatProjectRow(p: any, includeSensitive: boolean = false) {
  if (!p) return null;
  let gallery: string[] = [];
  try {
    gallery = typeof p.gallery === "string" ? JSON.parse(p.gallery || "[]") : (Array.isArray(p.gallery) ? p.gallery : []);
  } catch {
    gallery = [];
  }
  let highlights: string[] = [];
  try {
    highlights = typeof p.highlights === "string" ? JSON.parse(p.highlights || "[]") : (Array.isArray(p.highlights) ? p.highlights : []);
  } catch {
    highlights = [];
  }

  const centsNum = Number(p.cents) || 10;
  const badge = p.architect_verification_badge || "none";
  const architect = (p.architect && typeof p.architect === "object") ? {
    ...p.architect,
    verificationBadge: p.architect.verificationBadge || badge,
    verified: (badge === "blue" || badge === "grey") || Boolean(p.architect.verified),
  } : {
    id: p.architect_id || "usr-arch-01",
    name: p.architect_name || "Ar. Nikhil Rajan",
    studio: p.architect_studio || "Studio Vayu",
    location: p.architect_location || "Kochi, Kerala",
    verified: badge === "blue" || badge === "grey",
    verificationBadge: badge,
    image: p.architect_avatar || "https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=400&q=80",
  };

  return {
    id: p.id,
    slug: p.slug || p.id,
    name: p.name || "Architectural Blueprint",
    style: p.style || "CONTEMPORARY",
    location: p.location || "Kerala, India",
    plotSize: p.plot_size || `${centsNum} Cents`,
    cents: centsNum,
    builtUpArea: p.built_up_area || "2,400 Sq.Ft",
    bedrooms: Number(p.bedrooms) || 3,
    floors: Number(p.floors) || 2,
    facing: p.facing || "East",
    vastuScore: Number(p.vastu_score ?? p.vastuScore) || 95,
    price: p.price || "₹35,000",
    priceNumeric: Number(p.price_numeric ?? p.priceNumeric) || 35000,
    sheetCount: Number(p.sheet_count ?? p.sheetCount) || 42,
    status: p.status || "published",
    featured: Boolean(p.featured),
    architectVerificationBadge: badge,
    image: p.image || "https://images.unsplash.com/photo-1600585154340-be6161a56a0c?auto=format&fit=crop&w=1600&q=85",
    gallery,
    floorPlanImage: p.floor_plan_image || null,
    cadFileUrl: includeSensitive ? (p.cad_file_url || null) : null,
    cadFileName: p.cad_file_name || null,
    cadFileSize: p.cad_file_size || null,
    description: p.description || "",
    highlights,
    dimensions: p.dimensions || {
      plotWidth: p.plot_width || "40 ft",
      plotLength: p.plot_length || "60 ft",
      setbacks: p.setbacks || "Front: 3.0m, Rear: 1.5m, Sides: 1.2m (KMBR)",
    },
    dwgAvailable: Boolean(p.dwg_available ?? 1),
    bimAvailable: Boolean(p.bim_available ?? 1),
    boqAvailable: Boolean(p.boq_available ?? 1),
    mepAvailable: Boolean(p.mep_available ?? 1),
    views: Number(p.views) || 0,
    inquiries: Number(p.inquiries_count ?? p.inquiries) || 0,
    architect,
    createdAt: p.created_at || new Date().toISOString(),
    updatedAt: p.updated_at || new Date().toISOString(),
  };
}

interface WorkerGeocodeResult {
  placeId: string;
  name: string;
  displayName: string;
  lat: number;
  lng: number;
  type: string;
}

const GEOCODE_CACHE = new Map<string, { timestamp: number; data: WorkerGeocodeResult[] }>();
const GEOCODE_CACHE_TTL_MS = 3_600_000;

const PRESEEDED_KERALA_LOCATIONS: WorkerGeocodeResult[] = [
  { placeId: "loc-ernakulam", name: "Ernakulam (Kochi)", displayName: "Ernakulam District, Kochi, Kerala, India", lat: 9.9816, lng: 76.2999, type: "city" },
  { placeId: "loc-trivandrum", name: "Thiruvananthapuram (Trivandrum)", displayName: "Thiruvananthapuram District, Kerala, India", lat: 8.5241, lng: 76.9366, type: "city" },
  { placeId: "loc-calicut", name: "Kozhikode (Calicut)", displayName: "Kozhikode District, Kerala, India", lat: 11.2588, lng: 75.7804, type: "city" },
  { placeId: "loc-thrissur", name: "Thrissur", displayName: "Thrissur District, Kerala, India", lat: 10.5276, lng: 76.2144, type: "city" },
  { placeId: "loc-kottayam", name: "Kottayam", displayName: "Kottayam District, Kerala, India", lat: 9.5916, lng: 76.5222, type: "city" },
  { placeId: "loc-alappuzha", name: "Alappuzha (Alleppey)", displayName: "Alappuzha District, Kerala, India", lat: 9.4981, lng: 76.3388, type: "city" },
  { placeId: "loc-kollam", name: "Kollam (Quilon)", displayName: "Kollam District, Kerala, India", lat: 8.8932, lng: 76.6141, type: "city" },
  { placeId: "loc-palakkad", name: "Palakkad", displayName: "Palakkad District, Kerala, India", lat: 10.7867, lng: 76.6548, type: "city" },
  { placeId: "loc-malappuram", name: "Malappuram", displayName: "Malappuram District, Kerala, India", lat: 11.0510, lng: 76.0711, type: "city" },
  { placeId: "loc-kannur", name: "Kannur", displayName: "Kannur District, Kerala, India", lat: 11.8745, lng: 75.3704, type: "city" },
  { placeId: "loc-kasaragod", name: "Kasaragod", displayName: "Kasaragod District, Kerala, India", lat: 12.4996, lng: 74.9869, type: "city" },
  { placeId: "loc-wayanad", name: "Wayanad (Kalpetta)", displayName: "Wayanad District, Kalpetta, Kerala, India", lat: 11.6103, lng: 76.0827, type: "city" },
  { placeId: "loc-idukki", name: "Idukki (Painavu)", displayName: "Idukki District, Kerala, India", lat: 9.8500, lng: 76.9667, type: "city" },
  { placeId: "loc-pathanamthitta", name: "Pathanamthitta", displayName: "Pathanamthitta District, Kerala, India", lat: 9.2648, lng: 76.7870, type: "city" },
  { placeId: "loc-aluva", name: "Aluva", displayName: "Aluva Municipality, Ernakulam District, Kerala", lat: 10.1076, lng: 76.3516, type: "city" },
  { placeId: "loc-angamaly", name: "Angamaly", displayName: "Angamaly, Ernakulam District, Kerala", lat: 10.1960, lng: 76.3860, type: "city" },
  { placeId: "loc-bengaluru", name: "Bengaluru", displayName: "Bengaluru, Karnataka, India", lat: 12.9716, lng: 77.5946, type: "city" },
  { placeId: "loc-coimbatore", name: "Coimbatore", displayName: "Coimbatore, Tamil Nadu, India", lat: 11.0168, lng: 76.9558, type: "city" },
];

function computePlotGeometry(coords: [number, number][], roadSideIndex = 0) {
  if (!Array.isArray(coords) || coords.length < 3) return null;
  const clean: [number, number][] = [];
  for (const pt of coords) {
    if (!Array.isArray(pt) || pt.length < 2) return null;
    const lng = Number(pt[0]);
    const lat = Number(pt[1]);
    if (!Number.isFinite(lng) || !Number.isFinite(lat) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
      return null;
    }
    clean.push([lng, lat]);
  }

  const centerLng = clean.reduce((s, p) => s + p[0], 0) / clean.length;
  const centerLat = clean.reduce((s, p) => s + p[1], 0) / clean.length;
  const latRad = (centerLat * Math.PI) / 180;
  const metersPerDegLat = 111132.92 - 559.82 * Math.cos(2 * latRad);
  const metersPerDegLng = 111412.84 * Math.cos(latRad) - 93.5 * Math.cos(3 * latRad);

  const projected = clean.map(([lng, lat]) => [
    (lng - centerLng) * metersPerDegLng,
    (lat - centerLat) * metersPerDegLat,
  ]);

  let area2 = 0;
  let perimeterMeters = 0;
  const edgeLengthsFt: number[] = [];
  for (let i = 0; i < projected.length; i++) {
    const [x1, y1] = projected[i];
    const [x2, y2] = projected[(i + 1) % projected.length];
    area2 += x1 * y2 - x2 * y1;
    const segM = Math.hypot(x2 - x1, y2 - y1);
    perimeterMeters += segM;
    edgeLengthsFt.push(segM * 3.28084);
  }

  const areaSqMeters = Math.abs(area2) / 2;
  if (areaSqMeters <= 0.1) return null;

  const areaSqFt = areaSqMeters * 10.763910417;
  const areaCents = areaSqFt / 435.6;
  const perimeterFeet = perimeterMeters * 3.28084;
  const safeRoadIdx = Math.max(0, Math.min(clean.length - 1, Math.floor(Number(roadSideIndex) || 0)));
  const frontageFeet = edgeLengthsFt[safeRoadIdx] || edgeLengthsFt[0] || 0;
  const depthFeet = frontageFeet > 0 ? areaSqFt / frontageFeet : 0;
  const closedRing = [...clean, clean[0]];

  return {
    geojson: {
      type: "Feature",
      properties: {},
      geometry: {
        type: "Polygon",
        coordinates: [closedRing],
      },
    },
    areaSqMeters,
    areaSqFt,
    areaCents,
    perimeterMeters,
    perimeterFeet,
    frontageFeet,
    depthFeet,
    aspectRatio: frontageFeet > 0 ? depthFeet / frontageFeet : 1,
    roadFacingSegmentIndex: safeRoadIdx,
    center: [centerLng, centerLat] as [number, number],
    cornersCount: clean.length,
    shapeCategory: clean.length === 4 ? "quadrilateral" : "irregular",
  };
}

async function handleRequest(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const url = new URL(request.url);

  // 1. CORS Preflight: Handle OPTIONS requests immediately for all /api/ endpoints
  if (request.method === "OPTIONS" && url.pathname.startsWith("/api/")) {
    return new Response(null, { status: 204, headers: getCorsHeaders(request) });
  }

  // 1b. Dynamic High-Performance SEO: robots.txt
  if (url.pathname === "/robots.txt" && (request.method === "GET" || request.method === "HEAD")) {
    const robots = `User-agent: *
Allow: /
Disallow: /dashboard
Disallow: /dashboard/
Disallow: /api/auth/

User-agent: Googlebot
Allow: /
Disallow: /dashboard
Disallow: /dashboard/
Disallow: /api/auth/

Sitemap: https://southernarchitecture.in/sitemap.xml
Host: https://southernarchitecture.in
`;
    return new Response(robots, {
      status: 200,
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "public, max-age=86400, s-maxage=86400",
      },
    });
  }

  // 1c. Dynamic Real-Time Google Sitemap with live D1 published projects
  if (url.pathname === "/sitemap.xml" && (request.method === "GET" || request.method === "HEAD")) {
    try {
      const { results: dbProjects } = await env.DB.prepare(
        "SELECT id, slug, updated_at, created_at FROM projects WHERE status = 'published' ORDER BY created_at DESC"
      ).all<any>();

      const now = new Date().toISOString();
      const urls: Array<{ loc: string; priority: string; freq: string; lastmod: string }> = [
        { loc: "https://southernarchitecture.in/", priority: "1.0", freq: "daily", lastmod: now },
        { loc: "https://southernarchitecture.in/designs", priority: "0.95", freq: "daily", lastmod: now },
        { loc: "https://southernarchitecture.in/plot-my-land", priority: "0.95", freq: "weekly", lastmod: now },
        { loc: "https://southernarchitecture.in/architects", priority: "0.90", freq: "weekly", lastmod: now },
        { loc: "https://southernarchitecture.in/styles", priority: "0.80", freq: "weekly", lastmod: now },
        { loc: "https://southernarchitecture.in/faq", priority: "0.70", freq: "monthly", lastmod: now },
        { loc: "https://southernarchitecture.in/licensing", priority: "0.70", freq: "monthly", lastmod: now },
        { loc: "https://southernarchitecture.in/contact", priority: "0.70", freq: "monthly", lastmod: now },
        { loc: "https://southernarchitecture.in/terms", priority: "0.50", freq: "monthly", lastmod: now },
        { loc: "https://southernarchitecture.in/privacy", priority: "0.50", freq: "monthly", lastmod: now },
        { loc: "https://southernarchitecture.in/refund-policy", priority: "0.50", freq: "monthly", lastmod: now },
      ];

      (dbProjects || []).forEach((p: any) => {
        urls.push({
          loc: `https://southernarchitecture.in/designs/${encodeURIComponent(p.id)}`,
          priority: "0.85",
          freq: "weekly",
          lastmod: p.updated_at || p.created_at || now,
        });
      });

      const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map((u) => `  <url>
    <loc>${u.loc}</loc>
    <lastmod>${u.lastmod}</lastmod>
    <changefreq>${u.freq}</changefreq>
    <priority>${u.priority}</priority>
  </url>`).join("\n")}
</urlset>`;

      return new Response(xml, {
        status: 200,
        headers: {
          "Content-Type": "application/xml; charset=utf-8",
          "Cache-Control": "public, max-age=3600, s-maxage=86400",
        },
      });
    } catch (_) {
      // Fallback to static asset fetch if DB is unreachable
    }
  }

  // 2. Serve uploaded files directly from Cloudflare R2 bucket with hardened security
  if (url.pathname.startsWith("/uploads/")) {
    const rawKey = url.pathname.replace(/^\/uploads\//, "");
    let key = rawKey;
    try {
      for (let i = 0; i < 2; i++) {
        const next = decodeURIComponent(key);
        if (next === key) break;
        key = next;
      }
    } catch {
      return new Response("Bad Request: Malformed file path", { status: 400 });
    }
    // Security Defense: Decode BEFORE checking directory traversal, null bytes, backslashes, or control chars
    if (!key || key.includes("..") || key.startsWith("/") || key.includes("\\") || /[\x00-\x1f]/.test(key)) {
      return new Response("Forbidden: Invalid file path", { status: 403 });
    }

    const dotIdx = key.lastIndexOf(".");
    const ext = dotIdx !== -1 ? key.slice(dotIdx).toLowerCase() : "";
    const isRestrictedArchive =
      key.startsWith("cad/") ||
      key.startsWith("documents/") ||
      SENSITIVE_ARCHIVE_EXTENSIONS.has(ext);

    let uploaderAuth: any = null;
    if (isRestrictedArchive) {
      uploaderAuth = await authenticateUser(request, env);
      if (!uploaderAuth) {
        return new Response("Unauthorized: Sign in required to access restricted deliverables.", { status: 401 });
      }
    }

    if (env.BUCKET) {
      try {
        const object = await env.BUCKET.get(key);
        if (object) {
          if (isRestrictedArchive) {
            const ownerId = object.customMetadata?.uploadedBy;
            const isAdmin = uploaderAuth?.role === "admin";
            const isOwner = ownerId && (ownerId === uploaderAuth?.id || ownerId === uploaderAuth?.email);
            if (!isAdmin && !isOwner) {
              return new Response("Forbidden: You do not have permission to download this deliverable.", { status: 403 });
            }
          }
          const headers = new Headers();
          object.writeHttpMetadata(headers);
          headers.set("etag", object.httpEtag);
          headers.set("Cache-Control", isRestrictedArchive ? "private, no-store" : "public, max-age=31536000, immutable");
          headers.set("X-Content-Type-Options", "nosniff");
          headers.set("Content-Security-Policy", "default-src 'none'; img-src 'self' data: blob:; style-src 'unsafe-inline'; sandbox");

          // For CAD/BIM archives, force secure attachment download
          if (SENSITIVE_ARCHIVE_EXTENSIONS.has(ext) || ext === ".pdf") {
            const safeDownloadName = (object.customMetadata?.originalName || key.split("/").pop() || "download").replace(/[^\w.-]/g, "_");
            headers.set("Content-Disposition", `attachment; filename="${safeDownloadName}"`);
          }

          return new Response(object.body, { headers });
        }
      } catch (e) {
        console.warn("R2 fetch error:", e);
      }
    }
    const staticAssetRes = await env.ASSETS.fetch(request);
    if ((staticAssetRes.headers.get("content-type") || "").includes("text/html")) {
      return new Response("Not Found", { status: 404 });
    }
    return staticAssetRes;
  }

  // 2b. Edge Maintenance Mode Gate (cached 45s from D1; returns 503 + Retry-After + X-Robots-Tag: noindex, nofollow)
  const isMaintenanceBypassPath =
    url.pathname.startsWith("/api/") ||
    url.pathname.startsWith("/_next/") ||
    url.pathname.startsWith("/uploads/") ||
    url.pathname === "/robots.txt" ||
    url.pathname === "/sitemap.xml" ||
    url.pathname === "/og-image.png" ||
    url.pathname === "/logo.png" ||
    url.pathname === "/logo-white.png" ||
    url.pathname === "/logo.svg" ||
    url.pathname === "/favicon.ico" ||
    url.pathname === "/login" ||
    url.pathname === "/login/" ||
    url.pathname === "/signup" ||
    url.pathname === "/signup/" ||
    url.pathname === "/dashboard" ||
    url.pathname === "/dashboard/" ||
    url.pathname === "/maintenance" ||
    url.pathname === "/maintenance/" ||
    /\.(?:css|js|mjs|png|jpe?g|webp|svg|ico|woff2?|ttf|json|xml|txt)$/i.test(url.pathname);

  if (!isMaintenanceBypassPath && (request.method === "GET" || request.method === "HEAD")) {
    const maintenanceActive = await isMaintenanceModeEnabled(env);
    if (maintenanceActive) {
      let isAdmin = false;
      const cookieHeader = request.headers.get("Cookie");
      if (cookieHeader && cookieHeader.includes("sarc_session_token=")) {
        const user = await authenticateUser(request, env);
        isAdmin = user?.role === "admin";
      }
      if (!isAdmin) {
        const maintUrl = new URL("/maintenance/", url.origin);
        const maintRes = await env.ASSETS.fetch(new Request(maintUrl.toString(), { method: "GET" }));
        const headers = new Headers(maintRes.headers);
        headers.set("Content-Type", "text/html; charset=utf-8");
        headers.set("Retry-After", "3600");
        headers.set("X-Robots-Tag", "noindex, nofollow");
        headers.set("Cache-Control", "no-store, no-cache, must-revalidate");
        return new Response(request.method === "HEAD" ? null : maintRes.body, {
          status: 503,
          statusText: "Service Unavailable",
          headers,
        });
      }
    }
  }

  // 3. Dynamic /designs/<id> shell fallback for newly uploaded D1 plans
  if ((request.method === "GET" || request.method === "HEAD") && url.pathname.startsWith("/designs/") && url.pathname !== "/designs/" && !url.pathname.includes(".")) {
    const assetRes = await env.ASSETS.fetch(new Request(url.toString(), { method: request.method, headers: request.headers }));
    const html = request.method === "HEAD" ? "" : await assetRes.text();
    const isSpaRootFallback = request.method !== "HEAD" && html.includes("Turn Your Land Into A Home</title>");
    if (isSpaRootFallback) {
      const fallbackUrl = new URL("/designs/ridge-house/", url.origin);
      const fallbackRes = await env.ASSETS.fetch(new Request(fallbackUrl.toString(), { method: request.method }));
      return new Response(fallbackRes.body, {
        status: fallbackRes.status,
        statusText: fallbackRes.statusText,
        headers: fallbackRes.headers,
      });
    }
    if (request.method === "HEAD") {
      return assetRes;
    }
    return new Response(html, { status: assetRes.status, statusText: assetRes.statusText, headers: assetRes.headers });
  }

  // Only intercept /api/ requests; everything else is served by Cloudflare Static Assets
  if (!url.pathname.startsWith("/api/")) {
    const staticAssetRes = await env.ASSETS.fetch(request);
    if ((staticAssetRes.headers.get("content-type") || "").includes("text/html")) {
      return new Response("Not Found", { status: 404 });
    }
    return staticAssetRes;
  }

    const host = request.headers.get("x-forwarded-host") || request.headers.get("host") || url.host;
    const protocol = request.headers.get("x-forwarded-proto") || (host.includes("localhost") ? "http" : "https");
    const isLocalhostHost = host.startsWith("localhost") || host.startsWith("127.0.0.1");
    const baseUrl = env.NEXT_PUBLIC_APP_URL || `${protocol}://${host}`;

    // -------------------------------------------------------------
    // 1. GET /api/auth/google - Initiate Google OAuth
    // -------------------------------------------------------------
    if (url.pathname === "/api/auth/google" && request.method === "GET") {
      const intent = url.searchParams.get("intent") || "login";
      const redirectTarget = sanitizeRelativeRedirect(url.searchParams.get("redirect"), "/dashboard");

      const googleClientId = env.GOOGLE_CLIENT_ID;
      const callbackUrl = `${baseUrl}/api/auth/google/callback`;

      const stateId = crypto.randomUUID ? crypto.randomUUID() : `state_${Date.now()}`;
      const statePayload = JSON.stringify({ state: stateId, intent, redirect: redirectTarget });
      const stateCookieVal = btoa(statePayload).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

      const secureCookieAttr = isLocalhostHost ? "" : "; Secure";

      if (!googleClientId) {
        if (!isLocalhostHost) {
          return Response.redirect(`${baseUrl}/login?error=google_oauth_unavailable`, 302);
        }
        // Fallback to dev chooser on localhost development only
        const devUrl = new URL(`${baseUrl}/login/google-dev`);
        devUrl.searchParams.set("intent", intent);
        devUrl.searchParams.set("redirect", redirectTarget);
        devUrl.searchParams.set("state", stateCookieVal);
        return new Response(null, {
          status: 302,
          headers: {
            Location: devUrl.toString(),
            "Set-Cookie": `sarc_google_oauth_state=${stateCookieVal}; Path=/; HttpOnly; SameSite=Lax; Max-Age=600${secureCookieAttr}`,
          },
        });
      }

      const googleAuthUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth");
      googleAuthUrl.searchParams.set("client_id", googleClientId.trim());
      googleAuthUrl.searchParams.set("redirect_uri", callbackUrl);
      googleAuthUrl.searchParams.set("response_type", "code");
      googleAuthUrl.searchParams.set("scope", "openid email profile");
      googleAuthUrl.searchParams.set("state", stateCookieVal);
      googleAuthUrl.searchParams.set("prompt", "select_account");

      return new Response(null, {
        status: 302,
        headers: {
          Location: googleAuthUrl.toString(),
          "Set-Cookie": `sarc_google_oauth_state=${stateCookieVal}; Path=/; HttpOnly; SameSite=Lax; Max-Age=600${secureCookieAttr}`,
        },
      });
    }

    // -------------------------------------------------------------
    // 2. GET /api/auth/google/callback - Google OAuth Callback
    // -------------------------------------------------------------
    if (url.pathname === "/api/auth/google/callback" && request.method === "GET") {
      const code = url.searchParams.get("code");
      const stateParam = url.searchParams.get("state");
      const error = url.searchParams.get("error");
      const simulatedParam = url.searchParams.get("simulated");

      if (error) {
        return Response.redirect(`${baseUrl}/login?error=google_cancelled`, 302);
      }

      const cookies = parseCookies(request.headers.get("Cookie"));
      const stateCookie = cookies["sarc_google_oauth_state"];

      if (!stateParam || !stateCookie || stateParam !== stateCookie) {
        return Response.redirect(`${baseUrl}/login?error=google_state_mismatch`, 302);
      }

      let decodedState: { intent?: string; redirect?: string } = {};
      try {
        decodedState = JSON.parse(atob(stateParam.replace(/-/g, "+").replace(/_/g, "/")));
      } catch (e) {
        return Response.redirect(`${baseUrl}/login?error=google_invalid_state`, 302);
      }

      const intent = decodedState.intent || "login";
      const redirectTarget = sanitizeRelativeRedirect(decodedState.redirect, "/dashboard");

      let googleUser: { email: string; name: string; picture?: string; sub?: string } | null = null;

      const googleClientId = env.GOOGLE_CLIENT_ID;
      const googleClientSecret = env.GOOGLE_CLIENT_SECRET;
      const callbackUrl = `${baseUrl}/api/auth/google/callback`;

      if (code && googleClientId && googleClientSecret) {
        try {
          const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({
              client_id: googleClientId.trim(),
              client_secret: googleClientSecret.trim(),
              code,
              grant_type: "authorization_code",
              redirect_uri: callbackUrl,
            }),
          });

          if (!tokenRes.ok) {
            console.error("Google token error:", await tokenRes.text());
            return Response.redirect(`${baseUrl}/login?error=google_token_exchange_failed`, 302);
          }

          const tokenData: any = await tokenRes.json();
          const userInfoRes = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", {
            headers: { Authorization: `Bearer ${tokenData.access_token}` },
          });

          if (!userInfoRes.ok) {
            return Response.redirect(`${baseUrl}/login?error=google_userinfo_failed`, 302);
          }

          const profile: any = await userInfoRes.json();
          googleUser = {
            email: profile.email,
            name: profile.name || profile.email.split("@")[0],
            picture: profile.picture,
            sub: profile.sub,
          };
        } catch (err) {
          console.error("OAuth token exception:", err);
          return Response.redirect(`${baseUrl}/login?error=google_auth_failed`, 302);
        }
      } else if (simulatedParam) {
        if (!isLocalhostHost || googleClientId || googleClientSecret) {
          return Response.redirect(`${baseUrl}/login?error=simulated_auth_disabled`, 302);
        }
        try {
          const parsed = JSON.parse(atob(simulatedParam.replace(/-/g, "+").replace(/_/g, "/")));
          if (parsed && parsed.email) {
            googleUser = {
              email: parsed.email,
              name: parsed.name || parsed.email.split("@")[0],
              picture: parsed.picture || "https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=400&q=80",
              sub: `sim_${Date.now()}`,
            };
          }
        } catch (e) {}
      }

      if (!googleUser || !googleUser.email) {
        return Response.redirect(`${baseUrl}/login?error=google_missing_profile`, 302);
      }

      const cleanEmail = googleUser.email.toLowerCase().trim();
      let finalUser: any = null;
      let isNewUser = false;

      try {
        // Query D1 Database
        const existingResult = await env.DB.prepare(
          "SELECT * FROM users WHERE lower(email) = lower(?) LIMIT 1"
        ).bind(cleanEmail).first<any>();

        if (existingResult) {
          if (existingResult.status === "suspended") {
            return Response.redirect(`${baseUrl}/login?error=account_suspended`, 302);
          }
          finalUser = {
            id: existingResult.id,
            name: existingResult.name,
            email: existingResult.email,
            role: existingResult.role === "admin" ? "admin" : "user",
            subRole: existingResult.sub_role || "homeowner",
            status: existingResult.status || "active",
            avatar: existingResult.avatar || googleUser.picture,
            phone: existingResult.phone,
            location: existingResult.location || "South India",
          };
        } else {
          isNewUser = true;
          const newUserId = `usr-g-${Date.now().toString().slice(-6)}`;
          const defaultAvatar = googleUser.picture || "https://images.unsplash.com/photo-1472099645785-5658abf4ff4e?auto=format&fit=crop&w=400&q=80";

          await env.DB.prepare(
            `INSERT INTO users (id, name, email, password_hash, role, sub_role, status, avatar, location, bio, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), datetime('now'))`
          ).bind(
            newUserId,
            googleUser.name.slice(0, 100),
            cleanEmail,
            "GOOGLE_OAUTH_ACCOUNT",
            "user",
            "homeowner",
            "active",
            defaultAvatar,
            "South India",
            "Registered with Google Account"
          ).run();

          finalUser = {
            id: newUserId,
            name: googleUser.name,
            email: cleanEmail,
            role: "user",
            subRole: "homeowner",
            status: "active",
            avatar: defaultAvatar,
            location: "South India",
          };
        }

        // Generate JWT Token
        const jwtKey = getJwtKey(env);
        const token = await new SignJWT({
          id: finalUser.id,
          name: finalUser.name,
          email: finalUser.email,
          role: finalUser.role,
          subRole: finalUser.subRole,
          status: finalUser.status,
        })
          .setProtectedHeader({ alg: "HS256" })
          .setIssuedAt()
          .setExpirationTime("7d")
          .setIssuer("s-arc-platform")
          .setAudience("s-arc-users")
          .sign(jwtKey);

        let destinationUrl = `${baseUrl}${sanitizeRelativeRedirect(redirectTarget, "/dashboard")}`;
        if (isNewUser && (intent === "signup" || redirectTarget.includes("/signup"))) {
          destinationUrl = `${baseUrl}/signup?step=2&google=1`;
        }

        const headers = new Headers();
        headers.set("Location", destinationUrl);
        headers.append(
          "Set-Cookie",
          `sarc_session_token=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=604800; Secure`
        );
        headers.append(
          "Set-Cookie",
          "sarc_google_oauth_state=; Path=/; HttpOnly; Max-Age=0"
        );

        return new Response(null, { status: 302, headers });
      } catch (dbErr) {
        console.error("D1 Google callback error:", dbErr);
        return Response.redirect(`${baseUrl}/login?error=google_processing_error`, 302);
      }
    }

    // -------------------------------------------------------------
    // 3. GET /api/auth/me - Validate Current Session
    // -------------------------------------------------------------
    if (url.pathname === "/api/auth/me" && (request.method === "GET" || request.method === "HEAD")) {
      const cookies = parseCookies(request.headers.get("Cookie"));
      const authHeader = request.headers.get("Authorization");
      const token = authHeader?.startsWith("Bearer ") ? authHeader.split(" ")[1] : cookies["sarc_session_token"];

      if (!token) {
        return Response.json({ authenticated: false, user: null }, { status: 200 });
      }

      try {
        const jwtKey = getJwtKey(env);
        const { payload } = await jwtVerify(token, jwtKey, {
          issuer: "s-arc-platform",
          audience: "s-arc-users",
        });

        const dbUser = await env.DB.prepare(
          "SELECT * FROM users WHERE id = ? LIMIT 1"
        ).bind(payload.id).first<any>();

        if (dbUser) {
          if (dbUser.status === "suspended") {
            return Response.json({ authenticated: false, error: "Account suspended", user: null }, { status: 403 });
          }
          return Response.json({
            authenticated: true,
            user: {
              id: dbUser.id,
              name: dbUser.name,
              email: dbUser.email,
              role: dbUser.role === "super_admin" ? "admin" : dbUser.role,
              subRole: dbUser.sub_role || undefined,
              status: dbUser.status,
              avatar: dbUser.avatar,
              phone: dbUser.phone,
              location: dbUser.location,
              studioName: dbUser.studio_name,
              coaNumber: dbUser.coa_number,
              bio: dbUser.bio,
              verificationBadge: dbUser.verification_badge || "none",
            },
          });
        }

        return Response.json({ authenticated: true, user: payload }, { status: 200 });
      } catch (err) {
        return Response.json({ authenticated: false, user: null }, { status: 200 });
      }
    }

    // -------------------------------------------------------------
    // 4. POST /api/auth/login - Email/Password Login
    // -------------------------------------------------------------
    if (url.pathname === "/api/auth/login" && request.method === "POST") {
      const clientIp = request.headers.get("cf-connecting-ip") || "anonymous";
      const rate = await checkPersistentRateLimit(env, clientIp, "login", 10, 60);
      if (!rate.allowed) {
        return Response.json(
          { success: false, message: `Too many login attempts. Please wait ${rate.retryAfter} seconds before trying again.` },
          { status: 429, headers: { "Retry-After": String(rate.retryAfter) } }
        );
      }

      try {
        const body: any = await request.json().catch(() => ({}));
        const { email, password } = body;
        if (!email || !password || typeof email !== "string" || typeof password !== "string") {
          return Response.json({ success: false, message: "Email and password required" }, { status: 400 });
        }

        const user = await env.DB.prepare(
          "SELECT * FROM users WHERE lower(email) = lower(?) LIMIT 1"
        ).bind(email.trim().toLowerCase()).first<any>();

        if (!user) {
          return Response.json({ success: false, message: "Invalid credentials" }, { status: 401 });
        }

        if (user.status === "suspended") {
          return Response.json({ success: false, message: "Account suspended. Contact contact@southernarchitecture.in." }, { status: 403 });
        }

        if (!user.password_hash || !String(user.password_hash).startsWith("$2")) {
          return Response.json({ success: false, message: "This account uses Google Sign-In. Please continue with Google." }, { status: 401 });
        }

        const isValid = bcrypt.compareSync(password, user.password_hash);
        if (!isValid) {
          return Response.json({ success: false, message: "Invalid credentials" }, { status: 401 });
        }

        const jwtKey = getJwtKey(env);
        const token = await new SignJWT({
          id: user.id,
          name: user.name,
          email: user.email,
          role: user.role === "super_admin" ? "admin" : user.role,
          subRole: user.sub_role || undefined,
          status: user.status,
        })
          .setProtectedHeader({ alg: "HS256" })
          .setIssuedAt()
          .setExpirationTime("7d")
          .setIssuer("s-arc-platform")
          .setAudience("s-arc-users")
          .sign(jwtKey);

        const headers = new Headers({ "Content-Type": "application/json" });
        headers.set(
          "Set-Cookie",
          `sarc_session_token=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=604800; Secure`
        );

        return new Response(
          JSON.stringify({
            success: true,
            user: {
              id: user.id,
              name: user.name,
              email: user.email,
              role: user.role === "super_admin" ? "admin" : user.role,
              subRole: user.sub_role,
              status: user.status,
              avatar: user.avatar,
              verificationBadge: user.verification_badge || "none",
            },
          }),
          { status: 200, headers }
        );
      } catch (err: any) {
        return Response.json({ success: false, message: err.message }, { status: 500 });
      }
    }

    // -------------------------------------------------------------
    // 5. POST /api/auth/logout
    // -------------------------------------------------------------
    if (url.pathname === "/api/auth/logout" && request.method === "POST") {
      const headers = new Headers({ "Content-Type": "application/json" });
      headers.set("Set-Cookie", "sarc_session_token=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0; Secure");
      return new Response(JSON.stringify({ success: true }), { status: 200, headers });
    }

    // -------------------------------------------------------------
    // 6. GET & POST /api/projects - Projects Feed from D1
    // -------------------------------------------------------------
    if (url.pathname === "/api/projects" && (request.method === "GET" || request.method === "HEAD")) {
      try {
        const authUser = await authenticateUser(request, env);
        const style = url.searchParams.get("style");
        const requestedStatus = url.searchParams.get("status");
        const architectId = url.searchParams.get("architectId");
        const isAdmin = authUser?.role === "admin";
        const isOwnArchitectScope = Boolean(authUser && architectId && authUser.id === architectId);

        let query = "SELECT * FROM projects WHERE 1=1";
        const params: any[] = [];
        if (isAdmin || isOwnArchitectScope) {
          if (requestedStatus && requestedStatus !== "all") {
            query += " AND status = ?";
            params.push(requestedStatus);
          }
        } else {
          query += " AND status IN ('published', 'approved')";
        }
        if (architectId) {
          query += " AND architect_id = ?";
          params.push(architectId);
        }
        if (style && style !== "All") {
          query += " AND lower(style) LIKE ?";
          params.push(`%${style.toLowerCase()}%`);
        }
        query += " ORDER BY featured DESC, created_at DESC";
        const stmt = params.length > 0 ? env.DB.prepare(query).bind(...params) : env.DB.prepare(query);
        const { results } = await stmt.all();
        const formatted = (results || []).map((row: any) => {
          const canSeeSensitive = Boolean(authUser && (isAdmin || row.architect_id === authUser.id));
          return formatProjectRow(row, canSeeSensitive);
        });
        return Response.json({ count: formatted.length, projects: formatted }, { status: 200 });
      } catch (err: any) {
        return Response.json({ projects: [], error: err.message }, { status: 200 });
      }
    }

    if (url.pathname === "/api/projects" && request.method === "POST") {
      const user = await authenticateUser(request, env);
      if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 });

      // STRICT PERMISSION: Admins CANNOT upload blueprints; only verified/active architects can.
      if (user.role === "admin") {
        return Response.json(
          { error: "Forbidden: Platform administrators are not permitted to publish designs or blueprints. Blueprint submissions are strictly reserved for architects." },
          { status: 403 }
        );
      }
      if (user.subRole !== "architect" && user.role !== "architect") {
        return Response.json(
          { error: "Forbidden: Only architect accounts (COA Qualified or Platform-Vetted Freelancers) are authorized to publish blueprints." },
          { status: 403 }
        );
      }
      if (user.status !== "active") {
        return Response.json(
          { error: "Forbidden: Your architect account must be verified and active before publishing listings." },
          { status: 403 }
        );
      }

      try {
        const body: any = await request.json().catch(() => ({}));
        const newId = `proj-${Date.now().toString().slice(-6)}`;
        const cleanName = (body.name || "Untitled Blueprint").trim().slice(0, 150);
        const baseSlug = cleanName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "") || newId;
        const existingSlug = await env.DB.prepare("SELECT id FROM projects WHERE slug = ? LIMIT 1")
          .bind(baseSlug)
          .first<any>();
        const finalSlug = existingSlug ? `${baseSlug}-${newId.slice(-4)}` : baseSlug;
        const formattedPrice = String(body.price || "₹35,000").startsWith("₹") ? String(body.price) : `₹${body.price}`;
        const priceNum = Math.max(0, parseFloat(formattedPrice.replace(/[₹,]/g, "")) || 35000);
        const rawCents = parseFloat(body.cents);
        const centsNum = Number.isFinite(rawCents) && rawCents > 0 && rawCents <= 1000 ? rawCents : 10;
        const status = body.status === "draft" ? "draft" : "published";
        const safeImage = sanitizeSafeAssetUrl(body.image) || "https://images.unsplash.com/photo-1600585154340-be6161a56a0c?auto=format&fit=crop&w=1600&q=85";
        const safeGallery = Array.isArray(body.gallery)
          ? body.gallery.map((u: unknown) => sanitizeSafeAssetUrl(u)).filter((u): u is string => Boolean(u))
          : [];
        const safeFloorPlan = sanitizeSafeAssetUrl(body.floorPlanImage);
        const safeCadUrl = sanitizeSafeAssetUrl(body.cadFileUrl);

        // Fetch architect's full profile and badge from database (JWT only stores minimal claims)
        const dbUser = await env.DB.prepare(
          "SELECT name, studio_name, location, avatar, verification_badge FROM users WHERE id = ? LIMIT 1"
        ).bind(user.id).first<any>();
        const badge = dbUser?.verification_badge || user.verificationBadge || "none";
        const archName = dbUser?.name || user.name || "Verified Architect";
        const archStudio = dbUser?.studio_name || body.architect?.studio || "Verified Studio";
        const archLocation = dbUser?.location || body.architect?.location || "South India";
        const archAvatar = dbUser?.avatar || body.architect?.image || null;

        await env.DB.prepare(
          `INSERT INTO projects (
            id, slug, name, style, location, plot_size, cents, built_up_area,
            bedrooms, floors, facing, vastu_score, price, price_numeric,
            sheet_count, status, featured, image, gallery, floor_plan_image,
            cad_file_url, cad_file_name, cad_file_size,
            description, highlights, plot_width, plot_length, setbacks,
            dwg_available, bim_available, boq_available, mep_available,
            architect_name, architect_studio, architect_location, architect_avatar, architect_id,
            architect_verification_badge
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          newId,
          finalSlug,
          cleanName,
          body.style || "CONTEMPORARY",
          body.location || "Kerala, India",
          `${centsNum} Cents`,
          centsNum,
          body.builtUpArea || "2,400 Sq.Ft",
          parseInt(body.bedrooms) || 3,
          parseInt(body.floors) || 2,
          body.facing || "East",
          parseInt(body.vastuScore) || 95,
          formattedPrice,
          priceNum,
          parseInt(body.sheetCount) || 42,
          status,
          0,
          safeImage,
          JSON.stringify(safeGallery),
          safeFloorPlan,
          safeCadUrl,
          body.cadFileName || null,
          body.cadFileSize || null,
          body.description || "Curated climate-responsive residential blueprint.",
          JSON.stringify(Array.isArray(body.highlights) ? body.highlights : []),
          body.dimensions?.plotWidth || "40 ft",
          body.dimensions?.plotLength || "60 ft",
          body.dimensions?.setbacks || "Front: 3.0m, Rear: 1.5m, Sides: 1.2m (KMBR)",
          body.dwgAvailable !== false ? 1 : 0,
          body.bimAvailable !== false ? 1 : 0,
          body.boqAvailable !== false ? 1 : 0,
          body.mepAvailable !== false ? 1 : 0,
          archName,
          archStudio,
          archLocation,
          archAvatar,
          user.id,
          badge
        ).run();

        const createdRow = await env.DB.prepare("SELECT * FROM projects WHERE id = ? LIMIT 1")
          .bind(newId)
          .first<any>();

        return Response.json(
          { success: true, id: newId, slug: finalSlug, project: createdRow ? formatProjectRow(createdRow, true) : null },
          { status: 201 }
        );
      } catch (err: any) {
        return Response.json({ error: "Failed to create project: " + err.message }, { status: 500 });
      }
    }

    // -------------------------------------------------------------
    // 7. GET/POST /api/plots + GET/DELETE /api/plots/:id - Saved Plots (Authenticated)
    // -------------------------------------------------------------
    if (url.pathname === "/api/plots" && (request.method === "GET" || request.method === "HEAD")) {
      const user = await authenticateUser(request, env);
      if (!user) {
        return Response.json({ error: "Authentication required to view saved plots." }, { status: 401 });
      }
      try {
        const sql =
          user.role === "admin"
            ? "SELECT * FROM saved_plots ORDER BY created_at DESC"
            : "SELECT * FROM saved_plots WHERE user_id = ? ORDER BY created_at DESC";
        const stmt = user.role === "admin" ? env.DB.prepare(sql) : env.DB.prepare(sql).bind(user.id);
        const { results } = await stmt.all();
        return Response.json({ plots: results || [] }, { status: 200 });
      } catch (err: any) {
        return Response.json({ error: "Failed to fetch saved plots: " + err.message }, { status: 500 });
      }
    }

    if (url.pathname === "/api/plots" && request.method === "POST") {
      const user = await authenticateUser(request, env);
      if (!user) {
        return Response.json({ error: "Sign in to save your measured plot to your account." }, { status: 401 });
      }
      try {
        const body: any = await request.json().catch(() => ({}));
        const { name, coordinates, roadSideIndex, locationName, userInputs } = body;
        const geometry = computePlotGeometry(coordinates, roadSideIndex);
        if (!geometry) {
          return Response.json({ error: "At least 3 valid coordinate pairs forming a valid boundary are required." }, { status: 400 });
        }
        const plotId = `plot-${Date.now().toString(36)}-${Math.random().toString(36).substring(2, 6)}`;
        const plotName = String(name || "My Kerala Property").trim().slice(0, 80);
        const locName = String(locationName || "South India, Kerala").trim().slice(0, 120);
        const geojsonString = JSON.stringify(geometry.geojson);
        const metadataString = JSON.stringify({
          userInputs: userInputs || {},
          aspectRatio: geometry.aspectRatio,
          shapeCategory: geometry.shapeCategory,
          cornersCount: geometry.cornersCount,
        });

        await env.DB.prepare(
          `INSERT INTO saved_plots (
            id, user_id, name, geojson, area_cents, area_sqft, area_sqm,
            perimeter_m, perimeter_ft, frontage_ft, depth_ft, road_side_index,
            location_name, center_lat, center_lng, metadata
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          plotId,
          user.id,
          plotName,
          geojsonString,
          geometry.areaCents,
          geometry.areaSqFt,
          geometry.areaSqMeters,
          geometry.perimeterMeters,
          geometry.perimeterFeet,
          geometry.frontageFeet,
          geometry.depthFeet,
          geometry.roadFacingSegmentIndex,
          locName,
          geometry.center[1],
          geometry.center[0],
          metadataString
        ).run();

        return Response.json(
          {
            success: true,
            plot: {
              id: plotId,
              user_id: user.id,
              name: plotName,
              geojson: geometry.geojson,
              area_cents: geometry.areaCents,
              area_sqft: geometry.areaSqFt,
              area_sqm: geometry.areaSqMeters,
              perimeter_m: geometry.perimeterMeters,
              perimeter_ft: geometry.perimeterFeet,
              frontage_ft: geometry.frontageFeet,
              depth_ft: geometry.depthFeet,
              road_side_index: geometry.roadFacingSegmentIndex,
              location_name: locName,
              center_lat: geometry.center[1],
              center_lng: geometry.center[0],
              created_at: new Date().toISOString(),
            },
          },
          { status: 201 }
        );
      } catch (err: any) {
        return Response.json({ error: "Failed to save plot record: " + err.message }, { status: 500 });
      }
    }

    if (url.pathname.startsWith("/api/plots/")) {
      const plotId = decodeURIComponent(url.pathname.replace("/api/plots/", ""));
      const user = await authenticateUser(request, env);
      if (!user) {
        return Response.json({ error: "Authentication required." }, { status: 401 });
      }

      if (request.method === "GET" || request.method === "HEAD") {
        try {
          const plot = await env.DB.prepare("SELECT * FROM saved_plots WHERE id = ? LIMIT 1").bind(plotId).first<any>();
          if (!plot) {
            return Response.json({ error: "Plot record not found." }, { status: 404 });
          }
          if (user.role !== "admin" && plot.user_id !== user.id) {
            return Response.json({ error: "Forbidden: You cannot access another user's plot." }, { status: 403 });
          }
          return Response.json({ plot }, { status: 200 });
        } catch (err: any) {
          return Response.json({ error: "Failed to fetch plot record: " + err.message }, { status: 500 });
        }
      }

      if (request.method === "DELETE") {
        try {
          const plot = await env.DB.prepare("SELECT id, user_id FROM saved_plots WHERE id = ? LIMIT 1").bind(plotId).first<any>();
          if (!plot) {
            return Response.json({ error: "Plot record not found." }, { status: 404 });
          }
          if (user.role !== "admin" && plot.user_id !== user.id) {
            return Response.json({ error: "Forbidden: You cannot delete another user's plot." }, { status: 403 });
          }
          await env.DB.prepare("DELETE FROM saved_plots WHERE id = ?").bind(plotId).run();
          return Response.json({ success: true, message: "Plot deleted successfully." }, { status: 200 });
        } catch (err: any) {
          return Response.json({ error: "Failed to delete plot record: " + err.message }, { status: 500 });
        }
      }
    }

    // -------------------------------------------------------------
    // 7b. GET /api/geocode & GET /api/geolocation - Place Search & Reverse Geocode
    // -------------------------------------------------------------
    if (url.pathname === "/api/geocode" && (request.method === "GET" || request.method === "HEAD")) {
      const latParam = url.searchParams.get("lat");
      const lngParam = url.searchParams.get("lng");

      if (latParam && lngParam) {
        const lat = parseFloat(latParam);
        const lng = parseFloat(lngParam);
        if (!Number.isNaN(lat) && !Number.isNaN(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) {
          try {
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), 3000);
            const revUrl = `https://nominatim.openstreetmap.org/reverse?lat=${lat}&lon=${lng}&format=json&addressdetails=1`;
            const res = await fetch(revUrl, {
              signal: controller.signal,
              headers: {
                "User-Agent": "S-ARC-SouthernArchitecture-Platform/1.0 (contact@southernarchitecture.in)",
                Accept: "application/json",
              },
            }).finally(() => clearTimeout(timer));
            if (res.ok) {
              const data: any = await res.json();
              if (!data.error) {
                const addr = data.address || {};
                const primary =
                  addr.neighbourhood ||
                  addr.suburb ||
                  addr.residential ||
                  addr.village ||
                  addr.town ||
                  addr.city_district ||
                  addr.city ||
                  addr.county ||
                  addr.state_district ||
                  "Selected Location";
                const secondary =
                  (addr.city && addr.city !== primary
                    ? addr.city
                    : addr.town && addr.town !== primary
                      ? addr.town
                      : addr.county && addr.county !== primary
                        ? addr.county
                        : addr.state_district && addr.state_district !== primary
                          ? addr.state_district
                          : addr.state) || "";
                const name = secondary ? `${primary}, ${secondary}` : primary;
                const displayName =
                  data.display_name || (addr.postcode ? `${name} ${addr.postcode}` : name);
                return Response.json(
                  { success: true, name, displayName, postcode: addr.postcode || null, lat, lng },
                  { status: 200 }
                );
              }
            }
          } catch (_) {}

          for (const loc of PRESEEDED_KERALA_LOCATIONS) {
            if (Math.abs(loc.lat - lat) < 0.05 && Math.abs(loc.lng - lng) < 0.05) {
              return Response.json(
                { success: true, name: loc.name, displayName: loc.displayName, lat, lng },
                { status: 200 }
              );
            }
          }

          return Response.json(
            {
              success: true,
              name: `Plot Location (${lat.toFixed(4)}, ${lng.toFixed(4)})`,
              displayName: `Coordinates: ${lat.toFixed(5)}, ${lng.toFixed(5)}`,
              lat,
              lng,
            },
            { status: 200 }
          );
        }
      }

      const q = (url.searchParams.get("q") || "").trim();
      if (!q) {
        return Response.json({ results: PRESEEDED_KERALA_LOCATIONS.slice(0, 5) }, { status: 200 });
      }

      const coordMatch = q.match(/^\s*([+-]?\d+(?:\.\d+)?)\s*[, ]\s*([+-]?\d+(?:\.\d+)?)\s*$/);
      if (coordMatch) {
        const lat = parseFloat(coordMatch[1]);
        const lng = parseFloat(coordMatch[2]);
        if (lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) {
          return Response.json(
            {
              results: [
                {
                  placeId: `coord-${lat}-${lng}`,
                  name: `${lat.toFixed(5)}, ${lng.toFixed(5)}`,
                  displayName: `Direct Coordinates: Lat ${lat.toFixed(5)}, Lng ${lng.toFixed(5)}`,
                  lat,
                  lng,
                  type: "coordinate",
                },
              ],
            },
            { status: 200 }
          );
        }
      }

      const cacheKey = q.toLowerCase();
      const cached = GEOCODE_CACHE.get(cacheKey);
      if (cached && Date.now() - cached.timestamp < GEOCODE_CACHE_TTL_MS) {
        return Response.json({ results: cached.data }, { status: 200 });
      }

      const preseededMatches = PRESEEDED_KERALA_LOCATIONS.filter((loc) => {
        const locName = loc.name.toLowerCase();
        const locDisplay = loc.displayName.toLowerCase();
        return locName.includes(cacheKey) || locDisplay.includes(cacheKey);
      });

      try {
        const nominatimUrl = new URL("https://nominatim.openstreetmap.org/search");
        nominatimUrl.searchParams.set("q", q);
        nominatimUrl.searchParams.set("format", "json");
        nominatimUrl.searchParams.set("addressdetails", "1");
        nominatimUrl.searchParams.set("limit", "6");
        nominatimUrl.searchParams.set("countrycodes", "in");
        nominatimUrl.searchParams.set("viewbox", "74.0,7.5,81.0,14.5");
        nominatimUrl.searchParams.set("bounded", "0");

        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 3500);
        const res = await fetch(nominatimUrl.toString(), {
          headers: {
            "User-Agent": "S-ARC-SouthernArchitecture-Platform/1.0 (contact@southernarchitecture.in)",
            Accept: "application/json",
          },
          signal: controller.signal,
        });
        clearTimeout(timeoutId);

        if (res.ok) {
          const data: any[] = await res.json();
          const results: WorkerGeocodeResult[] = (data || []).map((item: any) => ({
            placeId: String(item.place_id),
            name: item.name || String(item.display_name || "").split(",")[0],
            displayName: item.display_name,
            lat: parseFloat(item.lat),
            lng: parseFloat(item.lon),
            type: item.type || "locality",
          }));

          const merged = [...preseededMatches];
          for (const r of results) {
            if (!merged.some((m) => Math.abs(m.lat - r.lat) < 0.005 && Math.abs(m.lng - r.lng) < 0.005)) {
              merged.push(r);
            }
          }
          GEOCODE_CACHE.set(cacheKey, { timestamp: Date.now(), data: merged });
          return Response.json({ results: merged }, { status: 200 });
        }
      } catch (_) {}

      return Response.json({ results: preseededMatches }, { status: 200 });
    }

    if (url.pathname === "/api/geolocation" && (request.method === "GET" || request.method === "HEAD")) {
      const cfLat = (request as any).cf?.latitude ?? request.headers.get("cf-iplatitude");
      const cfLng = (request as any).cf?.longitude ?? request.headers.get("cf-iplongitude");
      const cfCity = (request as any).cf?.city ?? request.headers.get("cf-ipcity");
      const cfRegion = (request as any).cf?.region ?? request.headers.get("cf-region");

      if (cfLat && cfLng) {
        const lat = parseFloat(String(cfLat));
        const lng = parseFloat(String(cfLng));
        if (!Number.isNaN(lat) && !Number.isNaN(lng)) {
          return Response.json(
            {
              latitude: lat,
              longitude: lng,
              city: cfCity || "Your Location",
              region: cfRegion || "South India",
              source: "cloudflare-edge",
            },
            { status: 200 }
          );
        }
      }

      const clientIp = request.headers.get("cf-connecting-ip") || "";
      if (clientIp && isValidIpLiteral(clientIp)) {
        try {
          const controller = new AbortController();
          const timeoutId = setTimeout(() => controller.abort(), 2000);
          const res = await fetch(`https://ipapi.co/${encodeURIComponent(clientIp.trim())}/json/`, {
            signal: controller.signal,
            headers: { "User-Agent": "S-ARC-GIS/1.0" },
          });
          clearTimeout(timeoutId);
          if (res.ok) {
            const data: any = await res.json();
            if (data?.latitude && data?.longitude && !data.error) {
              return Response.json(
                {
                  latitude: data.latitude,
                  longitude: data.longitude,
                  city: data.city || "Kerala",
                  region: data.region || "South India",
                  source: "ip-geocoding",
                },
                { status: 200 }
              );
            }
          }
        } catch (_) {}
      }

      return Response.json(
        { latitude: 9.9816, longitude: 76.2999, city: "Ernakulam", region: "Kerala", source: "default-regional" },
        { status: 200 }
      );
    }

    // -------------------------------------------------------------
    // 8. GET /api/architects - Architects Directory from D1
    // -------------------------------------------------------------
    if (url.pathname === "/api/architects" && (request.method === "GET" || request.method === "HEAD")) {
      try {
        const { results } = await env.DB.prepare(
          "SELECT * FROM architects ORDER BY rating DESC"
        ).all();
        return Response.json({ architects: results || [] }, { status: 200 });
      } catch (err: any) {
        return Response.json({ architects: [], error: err.message }, { status: 200 });
      }
    }

    // -------------------------------------------------------------
    // 8b. POST /api/auth/otp/send - Send OTP via WhatsApp or Email Fallback
    // -------------------------------------------------------------
    if (url.pathname === "/api/auth/otp/send" && request.method === "POST") {
      const clientIp = request.headers.get("cf-connecting-ip") || "anonymous";
      const rate = await checkPersistentRateLimit(env, clientIp, "otp_send", 8, 60);
      if (!rate.allowed) {
        return Response.json(
          { error: `Too many OTP requests. Please wait ${rate.retryAfter} seconds.` },
          { status: 429, headers: { "Retry-After": String(rate.retryAfter) } }
        );
      }

      try {
        const body: any = await request.json().catch(() => ({}));
        const cleanEmail = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
        const cleanName = typeof body.name === "string" ? body.name.trim() : "";
        const rawPhone = typeof body.phone === "string" ? body.phone.trim() : "";
        const phoneDigits = normalizePhoneDigits(rawPhone);

        if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
          return Response.json({ error: "Please enter a valid email address first." }, { status: 400 });
        }
        if (phoneDigits.length < 11 || phoneDigits.length > 15) {
          return Response.json(
            { error: "Please enter a valid 10-digit Indian or international mobile number." },
            { status: 400 }
          );
        }

        const existing = await env.DB.prepare("SELECT id FROM users WHERE lower(email) = lower(?) LIMIT 1")
          .bind(cleanEmail)
          .first<any>();
        if (existing) {
          return Response.json(
            { error: "An account with this email address already exists. Please sign in." },
            { status: 409 }
          );
        }

        await ensureOtpTable(env);

        const now = Date.now();
        const recent = await env.DB.prepare(
          "SELECT created_at FROM otp_verifications WHERE email = ? ORDER BY created_at DESC LIMIT 1"
        )
          .bind(cleanEmail)
          .first<{ created_at: number }>();

        if (recent && now - Number(recent.created_at) < 25_000) {
          const waitSec = Math.ceil((25_000 - (now - Number(recent.created_at))) / 1000);
          return Response.json(
            { error: `Please wait ${waitSec} seconds before requesting another code.`, retryAfter: waitSec },
            { status: 429, headers: { "Retry-After": String(waitSec) } }
          );
        }

        const otp = generateSixDigitOtp();
        const codeHash = await hashOtpCode(cleanEmail, otp, env);
        const otpId = `otp-${crypto.randomUUID()}`;
        const expiresAt = now + 10 * 60 * 1000;

        let whatsappExists = false;
        let whatsappSent = false;
        let waReason = "whatsapp_not_configured";

        if (env.WA_BOT_URL && env.WA_BOT_API_KEY) {
          try {
            const waBase = env.WA_BOT_URL.replace(/\/+$/, "");
            const waResp = await fetch(`${waBase}/api/otp/send`, {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                "X-API-Key": env.WA_BOT_API_KEY,
              },
              body: JSON.stringify({ phone: phoneDigits, otp }),
              signal: AbortSignal.timeout(15000),
            });
            if (waResp.ok) {
              const waData: any = await waResp.json().catch(() => ({}));
              whatsappExists = Boolean(waData.exists);
              whatsappSent = Boolean(waData.sent);
              waReason = String(waData.reason || (whatsappSent ? "sent" : "not_sent"));
            } else {
              waReason = `gateway_http_${waResp.status}`;
            }
          } catch (waErr: any) {
            waReason = waErr?.message || "whatsapp_gateway_unreachable";
          }
        }

        if (whatsappExists && whatsappSent) {
          await env.DB.prepare(
            `INSERT INTO otp_verifications (id, email, phone, code_hash, channel, whatsapp_exists, attempts, expires_at, created_at)
             VALUES (?, ?, ?, ?, 'whatsapp', 1, 0, ?, ?)`
          )
            .bind(otpId, cleanEmail, phoneDigits, codeHash, expiresAt, now)
            .run();

          return Response.json({
            success: true,
            channel: "whatsapp",
            whatsappExists: true,
            target: maskPhoneDigits(phoneDigits),
            expiresInSeconds: 600,
            message: `We found WhatsApp on ${maskPhoneDigits(phoneDigits)} and sent your 6-digit OTP there.`,
          });
        }

        // Fallback: number is not registered on WhatsApp (or gateway offline) -> verify via Email OTP
        const greeting = cleanName ? `Hi ${escapeHtml(cleanName)},` : "Hello,";
        const reasonNote = whatsappExists
          ? "WhatsApp delivery is temporarily unavailable, so we sent this code to verify your email address instead."
          : "The phone number entered is not active on WhatsApp, so please verify your email address using this code.";

        const emailSend = await sendPlatformEmail(env, {
          to: cleanEmail,
          subject: `${otp} is your S-ARC verification code`,
          html: `
            <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 520px; margin: 0 auto; padding: 32px 24px; background: #faf9f6; border: 1px solid #eae5dc; border-radius: 16px; color: #1c1917;">
              <p style="font-size: 11px; letter-spacing: 0.16em; text-transform: uppercase; color: #9a5b32; margin: 0 0 12px;">S-ARC • Southern Architecture</p>
              <h1 style="font-size: 22px; font-weight: 500; margin: 0 0 12px; color: #1c1917;">Verify your email address</h1>
              <p style="font-size: 14px; line-height: 1.6; color: #57534e; margin: 0 0 16px;">${greeting}<br/>${escapeHtml(reasonNote)}</p>
              <div style="background: #ffffff; border: 1px solid #e7e2d8; border-radius: 12px; padding: 18px; text-align: center; margin: 20px 0;">
                <span style="font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 30px; font-weight: 700; letter-spacing: 0.28em; color: #1c1917;">${otp}</span>
              </div>
              <p style="font-size: 12px; color: #78716c; margin: 0;">This code expires in 10 minutes. If you didn't request this on southernarchitecture.in, you can safely ignore this email.</p>
            </div>
          `,
          text: `Your S-ARC verification code is ${otp}. ${reasonNote} Valid for 10 minutes.`,
        });

        if (!emailSend.ok) {
          console.error("OTP email fallback failed:", waReason, emailSend.error);
          return Response.json(
            {
              error:
                "Could not deliver verification code via WhatsApp or email right now. Please try again in a moment.",
            },
            { status: 502 }
          );
        }

        await env.DB.prepare(
          `INSERT INTO otp_verifications (id, email, phone, code_hash, channel, whatsapp_exists, attempts, expires_at, created_at)
           VALUES (?, ?, ?, ?, 'email', ?, 0, ?, ?)`
        )
          .bind(otpId, cleanEmail, phoneDigits, codeHash, whatsappExists ? 1 : 0, expiresAt, now)
          .run();

        return Response.json({
          success: true,
          channel: "email",
          whatsappExists,
          target: cleanEmail,
          expiresInSeconds: 600,
          message: whatsappExists
            ? `WhatsApp delivery is temporarily unavailable, so we sent a 6-digit verification code to ${cleanEmail}.`
            : `This mobile number isn't on WhatsApp, so we sent a 6-digit verification code to ${cleanEmail} to verify your email.`,
        });
      } catch (err: any) {
        return Response.json({ error: "Failed to send verification code: " + (err?.message || "Unknown error") }, { status: 500 });
      }
    }

    // -------------------------------------------------------------
    // 8c. POST /api/auth/otp/verify - Verify 6-digit OTP & Mint Signup Proof JWT
    // -------------------------------------------------------------
    if (url.pathname === "/api/auth/otp/verify" && request.method === "POST") {
      const clientIp = request.headers.get("cf-connecting-ip") || "anonymous";
      const rate = await checkPersistentRateLimit(env, clientIp, "otp_verify", 15, 60);
      if (!rate.allowed) {
        return Response.json(
          { error: `Too many verification attempts. Please wait ${rate.retryAfter} seconds.` },
          { status: 429, headers: { "Retry-After": String(rate.retryAfter) } }
        );
      }

      try {
        const body: any = await request.json().catch(() => ({}));
        const cleanEmail = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
        const phoneDigits = normalizePhoneDigits(typeof body.phone === "string" ? body.phone : "");
        const cleanOtp = typeof body.otp === "string" ? body.otp.replace(/\D/g, "") : "";

        if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
          return Response.json({ error: "Valid email address is required." }, { status: 400 });
        }
        if (cleanOtp.length !== 6) {
          return Response.json({ error: "Please enter the 6-digit verification code." }, { status: 400 });
        }

        await ensureOtpTable(env);

        const row = await env.DB.prepare(
          `SELECT id, phone, code_hash, channel, whatsapp_exists, attempts, expires_at
           FROM otp_verifications
           WHERE email = ? AND verified_at IS NULL
           ORDER BY created_at DESC
           LIMIT 1`
        )
          .bind(cleanEmail)
          .first<{
            id: string;
            phone: string;
            code_hash: string;
            channel: string;
            whatsapp_exists: number;
            attempts: number;
            expires_at: number;
          }>();

        if (!row) {
          return Response.json(
            { error: "No active verification code found. Please request a new code." },
            { status: 400 }
          );
        }

        const now = Date.now();
        if (now > Number(row.expires_at)) {
          return Response.json(
            { error: "This verification code has expired. Please request a new code." },
            { status: 400 }
          );
        }

        if (Number(row.attempts) >= 5) {
          return Response.json(
            { error: "Too many incorrect attempts. Please request a new verification code." },
            { status: 429 }
          );
        }

        if (phoneDigits && row.phone !== phoneDigits) {
          return Response.json(
            { error: "Mobile number changed after OTP was sent. Please request a new code." },
            { status: 400 }
          );
        }

        const candidateHash = await hashOtpCode(cleanEmail, cleanOtp, env);
        if (candidateHash !== row.code_hash) {
          await env.DB.prepare("UPDATE otp_verifications SET attempts = attempts + 1 WHERE id = ?")
            .bind(row.id)
            .run();
          const remaining = Math.max(0, 4 - Number(row.attempts));
          return Response.json(
            {
              error:
                remaining > 0
                  ? `Invalid verification code. ${remaining} attempt${remaining === 1 ? "" : "s"} remaining.`
                  : "Invalid verification code. Please request a new code.",
            },
            { status: 400 }
          );
        }

        await env.DB.prepare("UPDATE otp_verifications SET verified_at = ? WHERE id = ?")
          .bind(now, row.id)
          .run();

        const verificationToken = await new SignJWT({
          purpose: "signup_otp",
          email: cleanEmail,
          phone: row.phone,
          channel: row.channel,
          whatsappExists: Boolean(row.whatsapp_exists),
        })
          .setProtectedHeader({ alg: "HS256" })
          .setIssuedAt()
          .setExpirationTime("15m")
          .setIssuer("s-arc-platform")
          .setAudience("s-arc-otp-verify")
          .sign(getJwtKey(env));

        return Response.json({
          verified: true,
          verificationToken,
          channel: row.channel,
          whatsappExists: Boolean(row.whatsapp_exists),
        });
      } catch (err: any) {
        return Response.json({ error: "OTP verification failed: " + (err?.message || "Unknown error") }, { status: 500 });
      }
    }

    // -------------------------------------------------------------
    // 9. POST /api/auth/register - Email/Password Account Registration
    // -------------------------------------------------------------
    if (url.pathname === "/api/auth/register" && request.method === "POST") {
      const clientIp = request.headers.get("cf-connecting-ip") || "anonymous";
      const rate = await checkPersistentRateLimit(env, clientIp, "register", 10, 60);
      if (!rate.allowed) {
        return Response.json(
          { error: `Too many registration attempts. Please wait ${rate.retryAfter} seconds.` },
          { status: 429, headers: { "Retry-After": String(rate.retryAfter) } }
        );
      }

      try {
        const body: any = await request.json().catch(() => ({}));
        const { name, email, password, subRole = "homeowner", coaNumber, studioName, phone, location, plotDetails, contractorDetails, verificationToken } = body;
        if (!name || typeof name !== "string" || !name.trim()) {
          return Response.json({ error: "Full name is required." }, { status: 400 });
        }
        if (!email || typeof email !== "string" || !email.includes("@")) {
          return Response.json({ error: "Valid email is required." }, { status: 400 });
        }
        if (!password || typeof password !== "string" || password.length < 6) {
          return Response.json({ error: "Password must be at least 6 characters." }, { status: 400 });
        }
        const cleanEmail = email.trim().toLowerCase();

        if (!verificationToken || typeof verificationToken !== "string") {
          return Response.json(
            { error: "Please verify your WhatsApp number or email with a 6-digit OTP before continuing." },
            { status: 403 }
          );
        }

        let verifiedChannel = "email";
        let verifiedPhone = "";
        try {
          const { payload } = await jwtVerify(verificationToken, getJwtKey(env), {
            issuer: "s-arc-platform",
            audience: "s-arc-otp-verify",
          });
          if (payload.purpose !== "signup_otp" || String(payload.email || "").toLowerCase() !== cleanEmail) {
            return Response.json(
              { error: "Verification token does not match this email address. Please verify again." },
              { status: 403 }
            );
          }
          verifiedChannel = String(payload.channel || "email");
          verifiedPhone = String(payload.phone || "");
          if (phone && normalizePhoneDigits(String(phone)) !== verifiedPhone) {
            return Response.json(
              { error: "Mobile number does not match the verified OTP. Please verify again." },
              { status: 403 }
            );
          }
        } catch {
          return Response.json(
            { error: "Your verification session expired or is invalid. Please request a new OTP." },
            { status: 403 }
          );
        }

        const existing = await env.DB.prepare("SELECT id FROM users WHERE lower(email) = lower(?) LIMIT 1").bind(cleanEmail).first<any>();
        if (existing) {
          return Response.json({ error: "An account with this email address already exists. Please sign in." }, { status: 409 });
        }

        const salt = await bcrypt.genSalt(10);
        const passwordHash = await bcrypt.hash(password, salt);
        const safeSubRole = ["homeowner", "architect", "contractor"].includes(subRole) ? subRole : "homeowner";
        const isArchitect = safeSubRole === "architect";
        const status = isArchitect ? "pending_verification" : "active";

        let profileBio = "";
        let reviewNotes = "";
        if (safeSubRole === "homeowner" && plotDetails) {
          profileBio = `${plotDetails.district || location || "Kerala"} • ${plotDetails.cents ? `${plotDetails.cents} Cents` : "Residential Plot"}`;
          reviewNotes = `Homeowner Profile | Land: ${plotDetails.status || "Owns plot"}`;
        } else if (safeSubRole === "architect") {
          profileBio = `${studioName || "Architectural Practice"} (${coaNumber || "CoA Reg"})`;
          reviewNotes = `Architect Credentials: CoA ${coaNumber || "Pending"} submitted for ${studioName || name}.`;
        } else if (safeSubRole === "contractor") {
          profileBio = `${contractorDetails?.firmName || studioName || "Turnkey Contracting"}`;
          reviewNotes = `Contractor Firm: ${contractorDetails?.firmName || name}`;
        }

        const newId = `usr-${Date.now().toString().slice(-6)}`;
        await env.DB.prepare(
          `INSERT INTO users (id, name, email, password_hash, role, sub_role, status, coa_number, studio_name, phone, location, bio, review_notes, created_at, updated_at)
           VALUES (?, ?, ?, ?, 'user', ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), datetime('now'))`
        ).bind(
          newId,
          name.trim().slice(0, 100),
          cleanEmail,
          passwordHash,
          safeSubRole,
          status,
          coaNumber ? String(coaNumber).trim().toUpperCase() : null,
          studioName ? String(studioName).trim() : null,
          phone ? String(phone).trim() : null,
          (location || "South India").trim().slice(0, 100),
          profileBio,
          reviewNotes
        ).run();

        const jwtKey = getJwtKey(env);
        const token = await new SignJWT({
          id: newId,
          name: name.trim(),
          email: cleanEmail,
          role: "user",
          subRole: safeSubRole,
          status,
        })
          .setProtectedHeader({ alg: "HS256" })
          .setIssuedAt()
          .setExpirationTime("7d")
          .setIssuer("s-arc-platform")
          .setAudience("s-arc-users")
          .sign(jwtKey);

        const headers = new Headers({ "Content-Type": "application/json" });
        headers.append(
          "Set-Cookie",
          `sarc_session_token=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=604800; Secure`
        );

        return new Response(JSON.stringify({
          success: true,
          verificationChannel: verifiedChannel,
          user: {
            id: newId,
            name: name.trim(),
            email: cleanEmail,
            role: "user",
            subRole: safeSubRole,
            status,
          }
        }), { status: 201, headers });
      } catch (err: any) {
        return Response.json({ error: "Registration failed: " + err.message }, { status: 500 });
      }
    }

    // -------------------------------------------------------------
    // 10. GET & POST /api/users - Admin User Directory & Account Creation
    // -------------------------------------------------------------
    if (url.pathname === "/api/users" && (request.method === "GET" || request.method === "HEAD")) {
      const user = await authenticateUser(request, env);
      if (!user || user.role !== "admin") {
        return Response.json({ error: "Forbidden: Admin access required" }, { status: 403 });
      }
      try {
        const roleFilter = url.searchParams.get("role");
        const search = url.searchParams.get("q")?.toLowerCase();
        let sql = "SELECT id, name, email, role, sub_role AS subRole, status, coa_number AS coaNumber, studio_name AS studioName, phone, location, avatar, bio, permissions, review_notes AS reviewNotes, verification_badge AS verificationBadge, created_at AS joinedDate FROM users WHERE 1=1";
        const params: any[] = [];
        if (roleFilter && roleFilter !== "all") {
          sql += " AND role = ?";
          params.push(roleFilter);
        }
        if (search) {
          sql += " AND (lower(name) LIKE ? OR lower(email) LIKE ?)";
          params.push(`%${search}%`, `%${search}%`);
        }
        sql += " ORDER BY created_at DESC";
        const stmt = params.length > 0 ? env.DB.prepare(sql).bind(...params) : env.DB.prepare(sql);
        const { results } = await stmt.all();
        const users = (results || []).map((u: any) => ({
          ...u,
          role: u.role === "super_admin" ? "admin" : u.role,
          permissions: typeof u.permissions === "string" ? JSON.parse(u.permissions || "[]") : (u.permissions || []),
        }));
        return Response.json({ total: users.length, users }, { status: 200 });
      } catch (err: any) {
        return Response.json({ error: "Failed to fetch users: " + err.message }, { status: 500 });
      }
    }

    if (url.pathname === "/api/users" && request.method === "POST") {
      const adminUser = await authenticateUser(request, env);
      if (!adminUser || adminUser.role !== "admin") {
        return Response.json({ error: "Forbidden: Admin access required" }, { status: 403 });
      }
      try {
        const body: any = await request.json().catch(() => ({}));
        const cleanName = typeof body.name === "string" ? body.name.trim().slice(0, 100) : "";
        const cleanEmail = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
        if (!cleanName || !cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
          return Response.json({ error: "Valid name and email are required." }, { status: 400 });
        }
        const existing = await env.DB.prepare("SELECT id FROM users WHERE lower(email) = lower(?) LIMIT 1")
          .bind(cleanEmail)
          .first<any>();
        if (existing) {
          return Response.json({ error: "An account with this email already exists." }, { status: 409 });
        }
        const rawPassword = typeof body.password === "string" && body.password.length >= 6
          ? body.password
          : crypto.randomUUID() + "!A9";
        const passwordHash = await bcrypt.hash(rawPassword, await bcrypt.genSalt(10));
        const safeRole = body.role === "admin" ? "admin" : "user";
        const safeSubRole = ["homeowner", "architect", "contractor"].includes(body.subRole) ? body.subRole : "homeowner";
        const safeStatus = ["active", "pending_verification", "suspended"].includes(body.status) ? body.status : "active";
        const safeBadge = ["blue", "grey", "none"].includes(body.verificationBadge) ? body.verificationBadge : "none";
        const newId = `usr-${Date.now().toString().slice(-6)}`;

        await env.DB.prepare(
          `INSERT INTO users (id, name, email, password_hash, role, sub_role, status, coa_number, studio_name, phone, location, avatar, bio, verification_badge, review_notes, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), datetime('now'))`
        ).bind(
          newId,
          cleanName,
          cleanEmail,
          passwordHash,
          safeRole,
          safeRole === "admin" ? null : safeSubRole,
          safeStatus,
          body.coaNumber ? String(body.coaNumber).trim().toUpperCase().slice(0, 50) : null,
          body.studioName ? String(body.studioName).trim().slice(0, 120) : null,
          body.phone ? String(body.phone).trim().slice(0, 30) : null,
          body.location ? String(body.location).trim().slice(0, 100) : "South India",
          sanitizeSafeAssetUrl(body.avatar),
          body.bio ? String(body.bio).trim().slice(0, 2000) : "",
          safeBadge,
          body.reviewNotes ? String(body.reviewNotes).slice(0, 1000) : ""
        ).run();

        return Response.json({ success: true, id: newId }, { status: 201 });
      } catch (err: any) {
        return Response.json({ error: "Failed to create user: " + err.message }, { status: 500 });
      }
    }

    // -------------------------------------------------------------
    // 11. POST /api/users/upgrade-request - Become Architect Application
    // -------------------------------------------------------------
    if (url.pathname === "/api/users/upgrade-request" && request.method === "POST") {
      const clientIp = request.headers.get("cf-connecting-ip") || "anonymous";
      const rate = checkRateLimit(clientIp, "upgrade", 5, 3600);
      if (!rate.allowed) {
        return Response.json(
          { error: `Too many upgrade requests submitted. Please wait ${rate.retryAfter} seconds.` },
          { status: 429, headers: { "Retry-After": String(rate.retryAfter) } }
        );
      }

      const user = await authenticateUser(request, env);
      if (!user) {
        return Response.json({ error: "Unauthorized" }, { status: 401 });
      }
      try {
        const body: any = await request.json().catch(() => ({}));
        const { practiceType = "freelance", studioName, coaNumber, phone, location, bio } = body;
        if (!coaNumber || !studioName) {
          return Response.json({ error: "CoA number and Studio name are required." }, { status: 400 });
        }
        const cleanCoa = coaNumber.trim().toUpperCase();
        const reviewNote = `Application for ${practiceType}. CoA: ${cleanCoa}. Studio: ${studioName}. Awaiting Admin verification.`;
        await env.DB.prepare(
          `UPDATE users SET sub_role = 'architect', status = 'pending_verification', coa_number = ?, studio_name = ?, phone = COALESCE(?, phone), location = COALESCE(?, location), bio = COALESCE(?, bio), review_notes = ?, updated_at = datetime('now') WHERE id = ?`
        ).bind(cleanCoa, studioName.trim(), phone || null, location || null, bio || null, reviewNote, user.id).run();

        try {
          await env.DB.prepare(
            `INSERT INTO audit_logs (id, actor_id, actor_name, actor_email, actor_role, action, target_id, target_type, details) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).bind(`aud-${Date.now()}`, user.id, user.name, user.email, "user", "APPLY_ARCHITECT_UPGRADE", user.id, "user", JSON.stringify({ practiceType, studioName, coaNumber: cleanCoa })).run();
        } catch (_) {}

        ctx.waitUntil(
          Promise.allSettled([
            sendPlatformEmail(env, {
              to: STUDIO_INBOX,
              replyTo: user.email,
              subject: `New Architect Verification Application: ${studioName.trim()} (${cleanCoa})`,
              text: `New Architect Upgrade Request\nName: ${user.name}\nEmail: ${user.email}\nPractice Type: ${practiceType}\nStudio: ${studioName.trim()}\nCoA Number: ${cleanCoa}\nLocation: ${location || "N/A"}\nPhone: ${phone || "N/A"}`,
              html: `<p><strong>New Architect Verification Application</strong></p><ul><li><strong>Name:</strong> ${escapeHtml(String(user.name || ""))}</li><li><strong>Email:</strong> ${escapeHtml(String(user.email || ""))}</li><li><strong>Practice Type:</strong> ${escapeHtml(String(practiceType))}</li><li><strong>Studio:</strong> ${escapeHtml(studioName.trim())}</li><li><strong>CoA Number:</strong> ${escapeHtml(cleanCoa)}</li><li><strong>Location:</strong> ${escapeHtml(String(location || "N/A"))}</li><li><strong>Phone:</strong> ${escapeHtml(String(phone || "N/A"))}</li></ul>`,
            }),
            sendWhatsAppNotification(
              env,
              env.WA_ALERT_PHONE || DEFAULT_STUDIO_ALERT_WHATSAPP,
              `[S-ARC Architect Application]\nStudio: ${studioName.trim()}\nCoA: ${cleanCoa}\nApplicant: ${user.name || "Architect"} (${user.email})\nPhone: ${phone || "N/A"}\nLocation: ${location || "South India"}`
            ),
            ...(phone
              ? [
                  sendWhatsAppNotification(
                    env,
                    phone,
                    `Hi ${user.name || "there"}, we received your S-ARC architect verification request for *${studioName.trim()}* (${cleanCoa}). Our team will review your Council of Architecture credentials shortly.`
                  ),
                ]
              : []),
          ])
        );

        return Response.json({ success: true, message: "Application submitted successfully." }, { status: 200 });
      } catch (err: any) {
        return Response.json({ error: "Upgrade request failed: " + err.message }, { status: 500 });
      }
    }

    // -------------------------------------------------------------
    // 12. /api/users/:id - Get, Update (PATCH), Delete User Profile
    // -------------------------------------------------------------
    if (url.pathname.startsWith("/api/users/") && url.pathname !== "/api/users/upgrade-request") {
      const targetUserId = decodeURIComponent(url.pathname.replace("/api/users/", ""));

      // GET /api/users/:id (Requires authentication: Admin or Account Owner only)
      if (request.method === "GET" || request.method === "HEAD") {
        const authUser = await authenticateUser(request, env);
        if (!authUser) {
          return Response.json({ error: "Authentication required" }, { status: 401 });
        }
        if (authUser.role !== "admin" && authUser.id !== targetUserId) {
          return Response.json({ error: "Forbidden: You cannot view another user's private profile." }, { status: 403 });
        }
        try {
          const user = await env.DB.prepare("SELECT * FROM users WHERE id = ? LIMIT 1").bind(targetUserId).first<any>();
          if (!user) {
            return Response.json({ error: "User not found" }, { status: 404 });
          }
          return Response.json({
            user: {
              id: user.id,
              name: user.name,
              email: user.email,
              role: user.role === "super_admin" ? "admin" : user.role,
              subRole: user.sub_role,
              status: user.status,
              coaNumber: user.coa_number,
              studioName: user.studio_name,
              phone: user.phone,
              location: user.location,
              avatar: user.avatar,
              bio: user.bio,
              verificationBadge: user.verification_badge || "none",
              reviewNotes: user.review_notes,
              createdAt: user.created_at,
              updatedAt: user.updated_at,
            }
          }, { status: 200 });
        } catch (err: any) {
          return Response.json({ error: "Failed to fetch user: " + err.message }, { status: 500 });
        }
      }

      // PATCH /api/users/:id
      if (request.method === "PATCH") {
        const user = await authenticateUser(request, env);
        if (!user) {
          return Response.json({ error: "Authentication required" }, { status: 401 });
        }
        const isAdmin = user.role === "admin";
        const isSelf = user.id === targetUserId;
        if (!isAdmin && !isSelf) {
          return Response.json({ error: "Forbidden: You are not authorized to edit another user's profile." }, { status: 403 });
        }

        try {
          const body: any = await request.json().catch(() => ({}));
          const prevUser =
            isAdmin && body.status
              ? await env.DB.prepare("SELECT status FROM users WHERE id = ? LIMIT 1").bind(targetUserId).first<{ status: string }>()
              : null;
          const updateClauses: string[] = [];
          const queryParams: any[] = [];

          if (typeof body.name === "string" && body.name.trim()) {
            updateClauses.push("name = ?");
            queryParams.push(body.name.trim().slice(0, 100));
          }

          const studioName = body.studio_name ?? body.studioName;
          if (typeof studioName === "string" && (isAdmin || user.subRole === "architect" || user.subRole === "contractor")) {
            updateClauses.push("studio_name = ?");
            queryParams.push(studioName.trim().slice(0, 120));
          }

          if (typeof body.phone === "string") {
            updateClauses.push("phone = ?");
            queryParams.push(body.phone.trim().slice(0, 30));
          }

          if (typeof body.location === "string") {
            updateClauses.push("location = ?");
            queryParams.push(body.location.trim().slice(0, 100));
          }

          const avatar = body.avatar ?? body.image;
          if (typeof avatar === "string") {
            const safeAvatar = sanitizeSafeAssetUrl(avatar);
            if (safeAvatar) {
              updateClauses.push("avatar = ?");
              queryParams.push(safeAvatar);
            }
          }

          if (typeof body.bio === "string") {
            updateClauses.push("bio = ?");
            queryParams.push(body.bio.trim().slice(0, 2000));
          }

          // Privilege-sensitive fields strictly restricted to Admins
          if (isAdmin) {
            const coaNumber = body.coa_number ?? body.coaNumber;
            if (typeof coaNumber === "string") {
              updateClauses.push("coa_number = ?");
              queryParams.push(coaNumber.trim().toUpperCase().slice(0, 50));
            }
            const subRole = body.sub_role ?? body.subRole;
            if (typeof subRole === "string" && ["homeowner", "architect", "contractor"].includes(subRole)) {
              updateClauses.push("sub_role = ?");
              queryParams.push(subRole);
            }
            const reviewNotes = body.review_notes ?? body.reviewNotes;
            if (typeof reviewNotes === "string") {
              updateClauses.push("review_notes = ?");
              queryParams.push(reviewNotes.slice(0, 2000));
            }
            if (body.status && ["active", "suspended", "pending_verification"].includes(body.status)) {
              updateClauses.push("status = ?");
              queryParams.push(body.status);
            }
            if (body.role && ["admin", "user"].includes(body.role)) {
              updateClauses.push("role = ?");
              queryParams.push(body.role);
            }
            const verificationBadge = body.verification_badge ?? body.verificationBadge;
            if (typeof verificationBadge === "string" && ["blue", "grey", "none"].includes(verificationBadge)) {
              updateClauses.push("verification_badge = ?");
              queryParams.push(verificationBadge);
            }
          }

          if (updateClauses.length > 0) {
            updateClauses.push("updated_at = datetime('now')");
            queryParams.push(targetUserId);

            await env.DB.prepare(
              `UPDATE users SET ${updateClauses.join(", ")} WHERE id = ?`
            ).bind(...queryParams).run();

            // Synchronize updated badge to all projects published by this architect
            const verificationBadge = body.verification_badge ?? body.verificationBadge;
            if (isAdmin && typeof verificationBadge === "string" && ["blue", "grey", "none"].includes(verificationBadge)) {
              try {
                await env.DB.prepare(
                  "UPDATE projects SET architect_verification_badge = ? WHERE architect_id = ?"
                ).bind(verificationBadge, targetUserId).run();
              } catch (_) {}
            }
          }

          // Fetch fresh user state
          const updated = await env.DB.prepare("SELECT * FROM users WHERE id = ? LIMIT 1").bind(targetUserId).first<any>();
          if (isAdmin && updated?.phone && prevUser && prevUser.status !== updated.status) {
            if (updated.status === "active" && updated.sub_role === "architect") {
              ctx.waitUntil(
                sendWhatsAppNotification(
                  env,
                  updated.phone,
                  `Congratulations ${updated.name || ""}! Your S-ARC architect studio *${updated.studio_name || "profile"}* is now verified and active. Sign in to publish blueprints: https://southernarchitecture.in/dashboard`
                )
              );
            } else if (updated.status === "suspended") {
              ctx.waitUntil(
                sendWhatsAppNotification(
                  env,
                  updated.phone,
                  `Notice from S-ARC: Your account status has been updated to suspended. Please reach out to contact@southernarchitecture.in for assistance.`
                )
              );
            }
          }
          return Response.json({
            success: true,
            message: "Profile updated successfully.",
            user: updated ? {
              id: updated.id,
              name: updated.name,
              email: updated.email,
              role: updated.role === "super_admin" ? "admin" : updated.role,
              subRole: updated.sub_role,
              status: updated.status,
              coaNumber: updated.coa_number,
              studioName: updated.studio_name,
              phone: updated.phone,
              location: updated.location,
              avatar: updated.avatar,
              bio: updated.bio,
              verificationBadge: updated.verification_badge || "none",
              reviewNotes: updated.review_notes,
              updatedAt: updated.updated_at,
            } : null,
          }, { status: 200 });
        } catch (err: any) {
          return Response.json({ error: "Failed to update profile: " + err.message }, { status: 500 });
        }
      }

      // DELETE /api/users/:id
      if (request.method === "DELETE") {
        const user = await authenticateUser(request, env);
        if (!user || user.role !== "admin") {
          return Response.json({ error: "Forbidden: Admin access required" }, { status: 403 });
        }
        if (targetUserId === user.id || targetUserId === "usr-admin-01") {
          return Response.json({ error: "Cannot delete platform admin account" }, { status: 403 });
        }
        try {
          await env.DB.prepare("DELETE FROM users WHERE id = ?").bind(targetUserId).run();
          return Response.json({ success: true, message: `User ${targetUserId} deleted` }, { status: 200 });
        } catch (err: any) {
          return Response.json({ error: "Failed to delete user: " + err.message }, { status: 500 });
        }
      }
    }

    // -------------------------------------------------------------
    // 13. GET & DELETE /api/projects/:id - Single Project Details
    // -------------------------------------------------------------
    if (url.pathname.startsWith("/api/projects/") && (request.method === "GET" || request.method === "HEAD")) {
      const projId = decodeURIComponent(url.pathname.replace("/api/projects/", ""));
      try {
        const authUser = await authenticateUser(request, env);
        const project = await env.DB.prepare(
          "SELECT * FROM projects WHERE id = ? OR slug = ? LIMIT 1"
        ).bind(projId, projId).first<any>();
        if (!project) {
          return Response.json({ error: "Project not found" }, { status: 404 });
        }
        const isOwnerOrAdmin = Boolean(authUser && (authUser.role === "admin" || project.architect_id === authUser.id));
        if (!["published", "approved"].includes(String(project.status || "").toLowerCase()) && !isOwnerOrAdmin) {
          return Response.json({ error: "Project not found" }, { status: 404 });
        }
        return Response.json({ project: formatProjectRow(project, isOwnerOrAdmin) }, { status: 200 });
      } catch (err: any) {
        return Response.json({ error: "Failed to fetch project: " + err.message }, { status: 500 });
      }
    }

    if (url.pathname.startsWith("/api/projects/") && request.method === "DELETE") {
      const user = await authenticateUser(request, env);
      if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 });
      const projId = decodeURIComponent(url.pathname.replace("/api/projects/", ""));
      try {
        const existing = await env.DB.prepare("SELECT architect_id FROM projects WHERE id = ? LIMIT 1").bind(projId).first<any>();
        if (!existing) return Response.json({ error: "Project not found" }, { status: 404 });
        if (user.role !== "admin" && existing.architect_id !== user.id) {
          return Response.json({ error: "Forbidden: You can only delete your own studio's designs." }, { status: 403 });
        }
        await env.DB.prepare("DELETE FROM projects WHERE id = ?").bind(projId).run();
        return Response.json({ success: true }, { status: 200 });
      } catch (err: any) {
        return Response.json({ error: "Failed to delete project: " + err.message }, { status: 500 });
      }
    }

    if (url.pathname.startsWith("/api/projects/") && request.method === "PUT") {
      const user = await authenticateUser(request, env);
      if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 });
      const projId = decodeURIComponent(url.pathname.replace("/api/projects/", ""));
      try {
        const body: any = await request.json().catch(() => ({}));
        const existing = await env.DB.prepare("SELECT * FROM projects WHERE id = ?").bind(projId).first<any>();
        if (!existing) {
          return Response.json({ error: "Project not found" }, { status: 404 });
        }
        if (user.role !== "admin" && existing.architect_id !== user.id) {
          return Response.json({ error: "Forbidden: You can only edit your own studio's designs." }, { status: 403 });
        }

        const rawCents = body.cents !== undefined ? Number(body.cents) : existing.cents;
        const centsNum = Number.isFinite(rawCents) && rawCents > 0 && rawCents <= 1000 ? rawCents : existing.cents;
        const priceFormatted = body.price !== undefined ? (String(body.price).startsWith("₹") ? String(body.price) : `₹${body.price}`) : existing.price;
        const priceNum = Math.max(0, parseFloat(String(priceFormatted).replace(/[₹,]/g, "")) || existing.price_numeric);
        const featuredVal = user.role === "admin" && body.featured !== undefined ? (body.featured ? 1 : 0) : existing.featured;
        const requestedStatus = typeof body.status === "string" ? body.status.trim().toLowerCase() : undefined;
        const allowedStatuses = user.role === "admin"
          ? ["draft", "pending_review", "published", "approved", "rejected", "archived"]
          : ["draft", "pending_review", "published"];
        const safeNextStatus = requestedStatus && allowedStatuses.includes(requestedStatus) ? requestedStatus : null;
        const safeImage = body.image !== undefined ? sanitizeSafeAssetUrl(body.image) : null;
        const safeFloorPlan = body.floorPlanImage !== undefined ? sanitizeSafeAssetUrl(body.floorPlanImage) : null;
        const safeCadUrl = body.cadFileUrl !== undefined ? (sanitizeSafeAssetUrl(body.cadFileUrl) || null) : existing.cad_file_url;
        const safeGalleryJson = Array.isArray(body.gallery)
          ? JSON.stringify(body.gallery.map((u: unknown) => sanitizeSafeAssetUrl(u)).filter((u): u is string => Boolean(u)))
          : null;

        await env.DB.prepare(
          `UPDATE projects SET
            name = COALESCE(?, name),
            style = COALESCE(?, style),
            location = COALESCE(?, location),
            plot_size = ?,
            cents = ?,
            built_up_area = COALESCE(?, built_up_area),
            bedrooms = COALESCE(?, bedrooms),
            floors = COALESCE(?, floors),
            facing = COALESCE(?, facing),
            vastu_score = COALESCE(?, vastu_score),
            price = ?,
            price_numeric = ?,
            sheet_count = COALESCE(?, sheet_count),
            status = COALESCE(?, status),
            featured = ?,
            image = COALESCE(?, image),
            gallery = COALESCE(?, gallery),
            floor_plan_image = COALESCE(?, floor_plan_image),
            cad_file_url = ?,
            cad_file_name = ?,
            cad_file_size = ?,
            description = COALESCE(?, description),
            highlights = COALESCE(?, highlights),
            plot_width = COALESCE(?, plot_width),
            plot_length = COALESCE(?, plot_length),
            setbacks = COALESCE(?, setbacks),
            dwg_available = COALESCE(?, dwg_available),
            bim_available = COALESCE(?, bim_available),
            boq_available = COALESCE(?, boq_available),
            mep_available = COALESCE(?, mep_available),
            updated_at = datetime('now')
          WHERE id = ?`
        ).bind(
          body.name !== undefined ? body.name : null,
          body.style !== undefined ? body.style : null,
          body.location !== undefined ? body.location : null,
          `${centsNum} Cents`,
          centsNum,
          body.builtUpArea !== undefined ? body.builtUpArea : null,
          body.bedrooms !== undefined ? Number(body.bedrooms) : null,
          body.floors !== undefined ? Number(body.floors) : null,
          body.facing !== undefined ? body.facing : null,
          body.vastuScore !== undefined ? Number(body.vastuScore) : null,
          priceFormatted,
          priceNum,
          body.sheetCount !== undefined ? Number(body.sheetCount) : null,
          safeNextStatus,
          featuredVal,
          safeImage,
          safeGalleryJson,
          safeFloorPlan,
          safeCadUrl,
          body.cadFileName !== undefined ? body.cadFileName : existing.cad_file_name,
          body.cadFileSize !== undefined ? body.cadFileSize : existing.cad_file_size,
          body.description !== undefined ? body.description : null,
          body.highlights !== undefined ? JSON.stringify(body.highlights) : null,
          body.dimensions?.plotWidth !== undefined ? body.dimensions.plotWidth : null,
          body.dimensions?.plotLength !== undefined ? body.dimensions.plotLength : null,
          body.dimensions?.setbacks !== undefined ? body.dimensions.setbacks : null,
          body.dwgAvailable !== undefined ? (body.dwgAvailable ? 1 : 0) : null,
          body.bimAvailable !== undefined ? (body.bimAvailable ? 1 : 0) : null,
          body.boqAvailable !== undefined ? (body.boqAvailable ? 1 : 0) : null,
          body.mepAvailable !== undefined ? (body.mepAvailable ? 1 : 0) : null,
          projId
        ).run();

        if (user.role === "admin" && typeof body.status === "string" && body.status !== existing.status && existing.architect_id) {
          const nextStatus = body.status.trim().toLowerCase();
          if (["approved", "published", "rejected"].includes(nextStatus)) {
            const architectRow = await env.DB.prepare("SELECT name, phone FROM users WHERE id = ? LIMIT 1")
              .bind(existing.architect_id)
              .first<{ name: string; phone: string | null }>();
            if (architectRow?.phone) {
              const listingTitle = String(body.name || existing.name || "Your design");
              const msg =
                nextStatus === "rejected"
                  ? `Hi ${architectRow.name || "Architect"}, your S-ARC design listing *${listingTitle}* needs revisions before publishing. Check notes in your dashboard: https://southernarchitecture.in/dashboard`
                  : `Great news ${architectRow.name || "Architect"}! Your S-ARC design listing *${listingTitle}* is now *${nextStatus}* and live on https://southernarchitecture.in/designs`;
              ctx.waitUntil(sendWhatsAppNotification(env, architectRow.phone, msg));
            }
          }
        }

        return Response.json({ success: true, message: "Project updated successfully" }, { status: 200 });
      } catch (err: any) {
        return Response.json({ error: "Failed to update project: " + err.message }, { status: 500 });
      }
    }

    // -------------------------------------------------------------
    // 14. /api/upload - Cloudflare R2 Multi-part File Upload
    // -------------------------------------------------------------
    if (url.pathname === "/api/upload" && request.method === "POST") {
      // 1. Edge Rate Limiting: 30 uploads per 10 minutes per IP
      const clientIp = request.headers.get("cf-connecting-ip") || "anonymous";
      const rate = checkRateLimit(clientIp, "upload", 30, 600);
      if (!rate.allowed) {
        return Response.json(
          { error: `Upload rate limit exceeded. Please wait ${rate.retryAfter} seconds before uploading again.` },
          { status: 429, headers: { "Retry-After": String(rate.retryAfter) } }
        );
      }

      // 2. Authentication Requirement & Role Enforcement: ONLY architects can upload; admins cannot
      const user = await authenticateUser(request, env);
      if (!user) {
        return Response.json({ error: "Unauthorized: You must be signed in to upload files." }, { status: 401 });
      }

      // STRICT PERMISSION: Admins CANNOT upload blueprints or design files.
      if (user.role === "admin") {
        return Response.json(
          { error: "Forbidden: Platform administrators are not permitted to upload design files or blueprints. File uploads are strictly restricted to architects." },
          { status: 403 }
        );
      }

      if (user.subRole !== "architect" && user.role !== "architect") {
        return Response.json(
          { error: "Forbidden: Only registered architects have permission to upload design files or blueprints to the platform." },
          { status: 403 }
        );
      }

      if (user.status !== "active") {
        return Response.json(
          { error: "Forbidden: Your architect account must be verified and active before uploading files." },
          { status: 403 }
        );
      }

      try {
        const contentType = request.headers.get("content-type") || "";
        if (!contentType.includes("multipart/form-data")) {
          return Response.json({ error: "Content-Type must be multipart/form-data" }, { status: 400 });
        }

        const formData = await request.formData();
        const file = formData.get("file") as File | null;
        const rawCategory = (formData.get("category") as string) || "plans";
        const category = ["plans", "imagery", "cad", "avatars", "documents"].includes(rawCategory)
          ? rawCategory
          : "plans";

        if (!file || typeof file === "string") {
          return Response.json({ error: "No file provided." }, { status: 400 });
        }

        const originalName = file.name || "unnamed";
        const dotIdx = originalName.lastIndexOf(".");
        const extension = dotIdx !== -1 ? originalName.slice(dotIdx).toLowerCase() : "";

        // 3. File Extension Whitelist Enforcement
        if (!ALLOWED_UPLOAD_EXTENSIONS.has(extension)) {
          return Response.json({
            error: "Security rejection: Unauthorized file extension. Permitted types: CAD/BIM (.dwg, .dxf, .rvt, .skp, .bim), documents (.pdf), and web images (.jpg, .png, .webp, .avif)."
          }, { status: 400 });
        }

        // 4. File Size Caps by Category
        const isCad = [".dwg", ".dxf", ".zip", ".rar", ".7z", ".bim", ".rvt", ".skp", ".ifc"].includes(extension);
        const isPdf = extension === ".pdf";
        const maxSize = isCad ? 100 * 1024 * 1024 : isPdf ? 25 * 1024 * 1024 : 10 * 1024 * 1024;
        if (file.size > maxSize) {
          return Response.json({
            error: `File too large. Maximum size for this type is ${isCad ? "100MB" : isPdf ? "25MB" : "10MB"}`
          }, { status: 400 });
        }

        // 5. Filename Sanitization & Collision-Resistant Random Key
        const sanitizedBase = (dotIdx !== -1 ? originalName.slice(0, dotIdx) : originalName)
          .toLowerCase()
          .replace(/[^a-z0-9_-]/g, "-")
          .slice(0, 50);

        const randomSuffix = crypto.randomUUID ? crypto.randomUUID().slice(0, 8) : Math.random().toString(36).slice(2, 8);
        const uniqueKey = `${category}/${Date.now()}-${randomSuffix}-${sanitizedBase}${extension}`;

        if (env.BUCKET) {
          await env.BUCKET.put(uniqueKey, file.stream(), {
            httpMetadata: {
              contentType: EXTENSION_TO_MIME[extension] || "application/octet-stream",
            },
            customMetadata: {
              originalName: originalName.slice(0, 100),
              uploadedBy: user.id || user.email || "unknown",
              uploadedAt: new Date().toISOString(),
            },
          });
        }

        const publicUrl = `/uploads/${uniqueKey}`;
        const formattedSize = file.size > 1024 * 1024
          ? `${(file.size / (1024 * 1024)).toFixed(1)} MB`
          : `${Math.round(file.size / 1024)} KB`;

        return Response.json({
          success: true,
          url: publicUrl,
          fileName: originalName,
          originalName,
          formattedSize,
          fileSize: formattedSize,
          category,
        }, { status: 200 });
      } catch (err: any) {
        return Response.json({ error: "Upload failed: " + err.message }, { status: 500 });
      }
    }

    // -------------------------------------------------------------
    // 15. /api/inquiries - Client Inquiries (GET, POST)
    // -------------------------------------------------------------
    if (url.pathname === "/api/inquiries") {
      if (request.method === "GET" || request.method === "HEAD") {
        const user = await authenticateUser(request, env);
        if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 });
        try {
          let sql = `
            SELECT
              i.id,
              i.client_name AS clientName,
              i.client_email AS clientEmail,
              i.client_phone AS clientPhone,
              i.project_name AS projectName,
              i.project_id AS projectId,
              i.plot_location AS plotLocation,
              i.plot_dimensions AS plotDimensions,
              i.budget_range AS budgetRange,
              i.message,
              i.status,
              i.reply_text AS replyText,
              i.created_at AS date,
              i.updated_at AS updatedAt
            FROM inquiries i
          `;
          const params: any[] = [];
          if (user.role === "admin") {
            sql += " ORDER BY i.created_at DESC";
          } else if (user.subRole === "architect") {
            sql += `
              LEFT JOIN projects p ON (i.project_id = p.id OR i.project_id = p.slug)
              WHERE p.architect_id = ? OR lower(i.client_email) = lower(?)
              ORDER BY i.created_at DESC
            `;
            params.push(user.id, user.email);
          } else {
            sql += " WHERE lower(i.client_email) = lower(?) ORDER BY i.created_at DESC";
            params.push(user.email);
          }
          const stmt = params.length > 0 ? env.DB.prepare(sql).bind(...params) : env.DB.prepare(sql);
          const { results } = await stmt.all();
          return Response.json({ total: (results || []).length, inquiries: results || [] }, { status: 200 });
        } catch (err: any) {
          return Response.json({ inquiries: [], error: err.message }, { status: 200 });
        }
      }

      if (request.method === "POST") {
        const clientIp = request.headers.get("cf-connecting-ip") || "anonymous";
        const rate = checkRateLimit(clientIp, "inquiry", 15, 300);
        if (!rate.allowed) {
          return Response.json(
            { error: `Too many inquiries submitted. Please wait ${rate.retryAfter} seconds before trying again.` },
            { status: 429, headers: { "Retry-After": String(rate.retryAfter) } }
          );
        }

        try {
          const body: any = await request.json().catch(() => ({}));
          const rawName = body.clientName ?? body.name;
          const rawEmail = body.clientEmail ?? body.email;
          const rawPhone = body.clientPhone ?? body.phone;
          const rawLocation = body.plotLocation ?? body.location;
          const rawDimensions = body.plotDimensions ?? "Standard Plot";
          const rawBudget = body.budgetRange ?? "Flexible";
          const rawProjectName = body.projectName ?? "Architectural Consultation";
          const rawMessage = body.message;

          if (!rawName || !rawEmail || !rawMessage) {
            return Response.json({ error: "Name, email, and message are required" }, { status: 400 });
          }

          const cleanName = String(rawName).trim().slice(0, 100);
          const cleanEmail = String(rawEmail).trim().toLowerCase();
          const cleanPhone = rawPhone ? String(rawPhone).trim().slice(0, 30) : null;
          const cleanLocation = rawLocation ? String(rawLocation).trim().slice(0, 100) : "Kerala";
          const cleanDimensions = String(rawDimensions).trim().slice(0, 100);
          const cleanBudget = String(rawBudget).trim().slice(0, 50);
          const cleanProjectName = String(rawProjectName).trim().slice(0, 120);
          const cleanProjectId = body.projectId ? String(body.projectId).trim() : null;
          const cleanMessage = String(rawMessage).trim().slice(0, 2000);
          const inqId = `inq-${Date.now().toString(36)}`;

          await env.DB.prepare(
            `INSERT INTO inquiries (
              id, client_name, client_email, client_phone, project_name, project_id,
              plot_location, plot_dimensions, budget_range, message, status, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'new', datetime('now'), datetime('now'))`
          ).bind(
            inqId,
            cleanName,
            cleanEmail,
            cleanPhone,
            cleanProjectName,
            cleanProjectId,
            cleanLocation,
            cleanDimensions,
            cleanBudget,
            cleanMessage
          ).run();

          const studioAlertPhone = env.WA_ALERT_PHONE || DEFAULT_STUDIO_ALERT_WHATSAPP;
          let architectPhone: string | null = null;
          if (cleanProjectId) {
            try {
              const projArch = await env.DB.prepare(
                `SELECT u.phone AS phone FROM projects p
                 JOIN users u ON p.architect_id = u.id
                 WHERE p.id = ? OR p.slug = ? LIMIT 1`
              )
                .bind(cleanProjectId, cleanProjectId)
                .first<{ phone: string | null }>();
              if (projArch?.phone) architectPhone = projArch.phone;
            } catch (_) {}
          }
          const studioDigits = normalizePhoneDigits(studioAlertPhone);
          const architectDigits = architectPhone ? normalizePhoneDigits(architectPhone) : "";

          ctx.waitUntil(
            Promise.allSettled([
              sendPlatformEmail(env, {
                to: STUDIO_INBOX,
                replyTo: { email: cleanEmail, name: cleanName },
                subject: `New Inquiry (${inqId}) — ${cleanProjectName}`,
                text: `New Inquiry on S-ARC\nID: ${inqId}\nName: ${cleanName}\nEmail: ${cleanEmail}\nPhone: ${cleanPhone || "N/A"}\nLocation: ${cleanLocation}\nPlot: ${cleanDimensions}\nBudget: ${cleanBudget}\nProject: ${cleanProjectName}\n\nMessage:\n${cleanMessage}`,
                html: `<p><strong>New Project Inquiry (${escapeHtml(inqId)})</strong></p><ul><li><strong>Name:</strong> ${escapeHtml(cleanName)}</li><li><strong>Email:</strong> ${escapeHtml(cleanEmail)}</li><li><strong>Phone:</strong> ${escapeHtml(cleanPhone || "N/A")}</li><li><strong>Project:</strong> ${escapeHtml(cleanProjectName)}</li><li><strong>Location:</strong> ${escapeHtml(cleanLocation)} (${escapeHtml(cleanDimensions)})</li><li><strong>Budget:</strong> ${escapeHtml(cleanBudget)}</li></ul><p><strong>Message:</strong></p><p>${escapeHtml(cleanMessage).replace(/\n/g, "<br/>")}</p>`,
              }),
              sendPlatformEmail(env, {
                to: { email: cleanEmail, name: cleanName },
                replyTo: STUDIO_SENDER,
                subject: `We received your S-ARC inquiry — ${cleanProjectName}`,
                text: `Hi ${cleanName},\n\nThank you for contacting S-ARC (Southern Architecture). We have received your inquiry (${inqId}) for ${cleanProjectName} and our studio team will reply shortly.\n\nWarm regards,\nS-ARC — Southern Architecture\nhttps://southernarchitecture.in`,
                html: `<p>Hi ${escapeHtml(cleanName)},</p><p>Thank you for contacting <strong>S-ARC (Southern Architecture)</strong>. We have received your inquiry (<code>${escapeHtml(inqId)}</code>) regarding <strong>${escapeHtml(cleanProjectName)}</strong> and our studio team will reply shortly.</p><p>Warm regards,<br/>S-ARC — Southern Architecture<br/><a href="https://southernarchitecture.in">southernarchitecture.in</a></p>`,
              }),
              sendWhatsAppNotification(
                env,
                studioAlertPhone,
                `[S-ARC New Inquiry] #${inqId}\nProject: ${cleanProjectName}\nClient: ${cleanName}\nPhone: ${cleanPhone || "N/A"}\nLocation: ${cleanLocation} (${cleanDimensions})\nBudget: ${cleanBudget}\nMessage: ${cleanMessage.slice(0, 280)}`
              ),
              ...(architectDigits && architectDigits !== studioDigits
                ? [
                    sendWhatsAppNotification(
                      env,
                      architectPhone,
                      `[S-ARC Project Inquiry] #${inqId}\nA buyer inquired about *${cleanProjectName}* (${cleanLocation}, ${cleanDimensions}, Budget: ${cleanBudget}). Log in to reply: https://southernarchitecture.in/dashboard`
                    ),
                  ]
                : []),
              ...(cleanPhone
                ? [
                    sendWhatsAppNotification(
                      env,
                      cleanPhone,
                      `Hi ${cleanName}, thank you for contacting *S-ARC (Southern Architecture)*! We received your inquiry (${inqId}) for *${cleanProjectName}*, and our architect team will respond shortly.`
                    ),
                  ]
                : []),
            ])
          );

          return Response.json({
            success: true,
            id: inqId,
            message: "Inquiry sent successfully",
            inquiry: {
              id: inqId,
              clientName: cleanName,
              clientEmail: cleanEmail,
              clientPhone: cleanPhone,
              projectName: cleanProjectName,
              projectId: cleanProjectId,
              plotLocation: cleanLocation,
              plotDimensions: cleanDimensions,
              budgetRange: cleanBudget,
              message: cleanMessage,
              status: "new",
              date: "Just now",
            },
          }, { status: 201 });
        } catch (err: any) {
          return Response.json({ error: "Failed to create inquiry: " + err.message }, { status: 500 });
        }
      }
    }

    // -------------------------------------------------------------
    // 15b. /api/inquiries/:id - Manage Single Inquiry (PATCH, DELETE)
    // -------------------------------------------------------------
    if (url.pathname.startsWith("/api/inquiries/") && (request.method === "PATCH" || request.method === "DELETE")) {
      const user = await authenticateUser(request, env);
      if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 });
      const inqId = decodeURIComponent(url.pathname.replace("/api/inquiries/", ""));

      try {
        const existing = await env.DB.prepare("SELECT * FROM inquiries WHERE id = ? LIMIT 1").bind(inqId).first<any>();
        if (!existing) {
          return Response.json({ error: "Inquiry not found" }, { status: 404 });
        }

        const isAdmin = user.role === "admin";
        let isAssignedArchitect = false;
        if (existing.project_id) {
          const project = await env.DB.prepare("SELECT architect_id FROM projects WHERE id = ? OR slug = ? LIMIT 1")
            .bind(existing.project_id, existing.project_id)
            .first<any>();
          if (project && project.architect_id === user.id) {
            isAssignedArchitect = true;
          }
        }
        const isOwnerClient = existing.client_email && user.email && String(existing.client_email).toLowerCase() === String(user.email).toLowerCase();

        if (request.method === "DELETE") {
          if (!isAdmin && !isAssignedArchitect && !isOwnerClient) {
            return Response.json({ error: "Forbidden" }, { status: 403 });
          }
          await env.DB.prepare("DELETE FROM inquiries WHERE id = ?").bind(inqId).run();
          return Response.json({ success: true }, { status: 200 });
        }

        if (!isAdmin && !isAssignedArchitect) {
          return Response.json({ error: "Forbidden: Only admins or the assigned studio can reply or change status." }, { status: 403 });
        }

        const body: any = await request.json().catch(() => ({}));
        const statusMap: Record<string, string> = {
          new: "new",
          pending: "new",
          in_review: "in_review",
          contacted: "in_review",
          responded: "responded",
          accepted: "responded",
          completed: "completed",
          closed: "completed",
        };
        const mappedStatus = body.status ? statusMap[String(body.status).toLowerCase().trim()] : undefined;
        if (body.status && !mappedStatus) {
          return Response.json({ error: "Invalid inquiry status." }, { status: 400 });
        }
        const reply = body.reply_text ?? body.replyText;
        const cleanReply = reply !== undefined ? String(reply).trim().slice(0, 3000) : undefined;
        const finalStatus = mappedStatus || (cleanReply ? "responded" : undefined);

        let sql = "UPDATE inquiries SET status = COALESCE(?, status)";
        const params: any[] = [finalStatus || null];
        if (cleanReply !== undefined) {
          sql += ", reply_text = ?";
          params.push(cleanReply);
        }
        sql += ", updated_at = datetime('now') WHERE id = ?";
        params.push(inqId);
        await env.DB.prepare(sql).bind(...params).run();

        if (cleanReply && (existing.client_email || existing.client_phone)) {
          ctx.waitUntil(
            Promise.allSettled([
              ...(existing.client_email
                ? [
                    sendPlatformEmail(env, {
                      to: { email: existing.client_email, name: existing.client_name || "Homeowner" },
                      replyTo: STUDIO_SENDER,
                      subject: `Studio Reply: ${existing.project_name || "Your S-ARC Consultation"}`,
                      text: `Hi ${existing.client_name || "there"},\n\nAn architect has responded to your S-ARC consultation (${inqId}):\n\n"${cleanReply}"\n\nSign in to your S-ARC dashboard to review details: https://southernarchitecture.in/dashboard\n\n— S-ARC | Southern Architecture`,
                      html: `<p>Hi ${escapeHtml(existing.client_name || "there")},</p><p>An architect has responded to your <strong>S-ARC</strong> consultation (<code>${escapeHtml(inqId)}</code>) regarding <strong>${escapeHtml(existing.project_name || "your project")}</strong>:</p><blockquote style="border-left:3px solid #AD8065;padding-left:12px;color:#333;">${escapeHtml(cleanReply).replace(/\n/g, "<br/>")}</blockquote><p><a href="https://southernarchitecture.in/dashboard">Open your S-ARC Dashboard →</a></p>`,
                    }),
                  ]
                : []),
              ...(existing.client_phone
                ? [
                    sendWhatsAppNotification(
                      env,
                      existing.client_phone,
                      `Hi ${existing.client_name || "there"}, an architect replied to your S-ARC consultation (*${existing.project_name || inqId}*):\n\n"${cleanReply.slice(0, 600)}"\n\nView in your dashboard: https://southernarchitecture.in/dashboard`
                    ),
                  ]
                : []),
            ])
          );
        }

        return Response.json({ success: true }, { status: 200 });
      } catch (err: any) {
        return Response.json({ error: "Failed to update inquiry: " + err.message }, { status: 500 });
      }
    }

    // -------------------------------------------------------------
    // 16. /api/packages - Project Packages (GET, POST, PATCH, DELETE)
    // -------------------------------------------------------------
    if (url.pathname === "/api/packages" && (request.method === "GET" || request.method === "HEAD")) {
      try {
        const authUser = await authenticateUser(request, env);
        const projectId = url.searchParams.get("projectId") || url.searchParams.get("project_id");
        let isOwnerOrAdmin = authUser?.role === "admin";
        if (projectId && authUser && !isOwnerOrAdmin) {
          const proj = await env.DB.prepare("SELECT architect_id, status FROM projects WHERE id = ? OR slug = ? LIMIT 1")
            .bind(projectId, projectId)
            .first<any>();
          if (proj && proj.architect_id === authUser.id) {
            isOwnerOrAdmin = true;
          }
        }
        let sql = "SELECT * FROM project_packages WHERE 1=1";
        const params: any[] = [];
        if (projectId) {
          sql += " AND project_id = ?";
          params.push(projectId);
        } else if (!isOwnerOrAdmin && !(authUser?.subRole === "architect")) {
          return Response.json({ error: "projectId query parameter is required." }, { status: 400 });
        } else if (!isOwnerOrAdmin && authUser?.subRole === "architect") {
          sql += " AND architect_id = ?";
          params.push(authUser.id);
        }
        if (!isOwnerOrAdmin) {
          sql += " AND status = 'published'";
        }
        sql += " ORDER BY price_paise ASC";
        const stmt = params.length > 0 ? env.DB.prepare(sql).bind(...params) : env.DB.prepare(sql);
        const { results } = await stmt.all();
        const packages = (results || []).map((pkg: any) => ({
          id: pkg.id,
          projectId: pkg.project_id,
          architectId: pkg.architect_id,
          name: pkg.name,
          description: pkg.description,
          pricePaise: pkg.price_paise,
          priceFormatted: `₹${(Number(pkg.price_paise) / 100).toLocaleString("en-IN")}`,
          currency: pkg.currency || "INR",
          deliverables: typeof pkg.deliverables === "string" ? JSON.parse(pkg.deliverables || "[]") : (pkg.deliverables || []),
          status: pkg.status,
          createdAt: pkg.created_at,
          updatedAt: pkg.updated_at,
        }));
        return Response.json({ packages }, { status: 200 });
      } catch (err: any) {
        return Response.json({ packages: [], error: err.message }, { status: 200 });
      }
    }

    if (url.pathname === "/api/packages" && request.method === "POST") {
      const user = await authenticateUser(request, env);
      if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 });
      if (user.role !== "admin" && (user.subRole !== "architect" || user.status !== "active")) {
        return Response.json({ error: "Forbidden: Verified architect or admin access required." }, { status: 403 });
      }
      try {
        const body: any = await request.json().catch(() => ({}));
        const targetProjectId = String(body.projectId || "").trim();
        if (!targetProjectId) {
          return Response.json({ error: "projectId is required." }, { status: 400 });
        }
        const project = await env.DB.prepare("SELECT id, architect_id FROM projects WHERE id = ? OR slug = ? LIMIT 1")
          .bind(targetProjectId, targetProjectId)
          .first<{ id: string; architect_id: string }>();
        if (!project) {
          return Response.json({ error: "Project not found." }, { status: 404 });
        }
        if (user.role !== "admin" && project.architect_id !== user.id) {
          return Response.json({ error: "Forbidden: You cannot add packages to another studio's project." }, { status: 403 });
        }
        const pricePaise = Number(body.pricePaise) || (Number(body.priceRupees || 35000) * 100);
        if (!Number.isFinite(pricePaise) || pricePaise <= 0) {
          return Response.json({ error: "Price must be greater than zero." }, { status: 400 });
        }
        const pkgStatus = ["draft", "published"].includes(body.status) ? body.status : "published";
        const newId = `pkg-${Date.now().toString(36)}`;
        await env.DB.prepare(
          `INSERT INTO project_packages (id, project_id, architect_id, name, description, price_paise, currency, deliverables, status, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, 'INR', ?, ?, datetime('now'), datetime('now'))`
        ).bind(
          newId,
          project.id,
          project.architect_id || user.id,
          (body.name || "Standard Deliverable Tier").trim().slice(0, 100),
          String(body.description || "").slice(0, 2000),
          Math.round(pricePaise),
          JSON.stringify(Array.isArray(body.deliverables) ? body.deliverables : []),
          pkgStatus
        ).run();
        return Response.json({ success: true, id: newId }, { status: 201 });
      } catch (err: any) {
        return Response.json({ error: "Failed to create package: " + err.message }, { status: 500 });
      }
    }

    if (url.pathname.startsWith("/api/packages/") && request.method === "PATCH") {
      const user = await authenticateUser(request, env);
      if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 });
      const pkgId = decodeURIComponent(url.pathname.replace("/api/packages/", ""));
      try {
        const existing = await env.DB.prepare("SELECT id, architect_id FROM project_packages WHERE id = ? LIMIT 1")
          .bind(pkgId)
          .first<{ id: string; architect_id: string }>();
        if (!existing) return Response.json({ error: "Package not found." }, { status: 404 });
        if (user.role !== "admin" && existing.architect_id !== user.id) {
          return Response.json({ error: "Forbidden: You can only modify your own studio's packages." }, { status: 403 });
        }

        const body: any = await request.json().catch(() => ({}));
        const rawPricePaise = body.pricePaise !== undefined ? Number(body.pricePaise) : (body.priceRupees !== undefined ? Number(body.priceRupees) * 100 : undefined);
        if (rawPricePaise !== undefined && (!Number.isFinite(rawPricePaise) || rawPricePaise <= 0)) {
          return Response.json({ error: "Invalid price." }, { status: 400 });
        }
        const safePkgStatus = typeof body.status === "string" && ["draft", "published", "archived"].includes(body.status) ? body.status : null;
        await env.DB.prepare(
          `UPDATE project_packages SET
            name = COALESCE(?, name),
            description = COALESCE(?, description),
            price_paise = COALESCE(?, price_paise),
            deliverables = COALESCE(?, deliverables),
            status = COALESCE(?, status),
            updated_at = datetime('now')
           WHERE id = ?`
        ).bind(
          body.name !== undefined ? String(body.name).trim().slice(0, 100) : null,
          body.description !== undefined ? String(body.description).slice(0, 2000) : null,
          rawPricePaise !== undefined ? Math.round(rawPricePaise) : null,
          body.deliverables !== undefined ? JSON.stringify(body.deliverables) : null,
          safePkgStatus,
          pkgId
        ).run();
        return Response.json({ success: true }, { status: 200 });
      } catch (err: any) {
        return Response.json({ error: "Failed to update package: " + err.message }, { status: 500 });
      }
    }

    if (url.pathname.startsWith("/api/packages/") && request.method === "DELETE") {
      const user = await authenticateUser(request, env);
      if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 });
      const pkgId = decodeURIComponent(url.pathname.replace("/api/packages/", ""));
      try {
        const existing = await env.DB.prepare("SELECT id, architect_id FROM project_packages WHERE id = ? LIMIT 1")
          .bind(pkgId)
          .first<{ id: string; architect_id: string }>();
        if (!existing) return Response.json({ error: "Package not found." }, { status: 404 });
        if (user.role !== "admin" && existing.architect_id !== user.id) {
          return Response.json({ error: "Forbidden: You can only delete your own studio's packages." }, { status: 403 });
        }
        await env.DB.prepare("DELETE FROM project_packages WHERE id = ?").bind(pkgId).run();
        return Response.json({ success: true }, { status: 200 });
      } catch (err: any) {
        return Response.json({ error: "Failed to delete package: " + err.message }, { status: 500 });
      }
    }

    // -------------------------------------------------------------
    // 17. POST /api/newsletter & POST /api/contact - Website Email Service
    // -------------------------------------------------------------
    if (url.pathname === "/api/newsletter" && request.method === "POST") {
      const clientIp = request.headers.get("cf-connecting-ip") || "anonymous";
      const rate = checkRateLimit(clientIp, "newsletter", 10, 300);
      if (!rate.allowed) {
        return Response.json(
          { error: `Too many requests. Please wait ${rate.retryAfter} seconds.` },
          { status: 429, headers: { "Retry-After": String(rate.retryAfter) } }
        );
      }

      try {
        const body: any = await request.json().catch(() => ({}));
        const email = body?.email?.trim().toLowerCase();
        const source = body?.source === "maintenance" ? "maintenance" : "newsletter";

        if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
          return Response.json({ error: "Please provide a valid email address." }, { status: 400 });
        }

        try {
          await env.DB.prepare(
            `INSERT INTO audit_logs (id, actor_id, actor_name, actor_email, actor_role, action, target_id, target_type, details)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).bind(
            `sub-${Date.now().toString(36)}`,
            email,
            "Visitor",
            email,
            "visitor",
            source === "maintenance" ? "MAINTENANCE_NOTIFY_SIGNUP" : "NEWSLETTER_SUBSCRIBE",
            email,
            "email",
            JSON.stringify({ source })
          ).run();
        } catch (_) {}

        const isMaintenance = source === "maintenance";
        ctx.waitUntil(
          Promise.all([
            sendPlatformEmail(env, {
              to: STUDIO_INBOX,
              replyTo: email,
              subject: isMaintenance
                ? `Launch Alert Signup: ${email}`
                : `New S-ARC Dispatch Subscriber: ${email}`,
              text: `A visitor signed up via ${source}.\nEmail: ${email}`,
              html: `<p><strong>${isMaintenance ? "Maintenance Launch Alert" : "Newsletter Dispatch"} Signup</strong></p><p><strong>Email:</strong> ${escapeHtml(email)}</p><p><strong>Source:</strong> ${escapeHtml(source)}</p>`,
            }),
            sendPlatformEmail(env, {
              to: email,
              replyTo: STUDIO_SENDER,
              subject: isMaintenance
                ? "You are on the S-ARC launch notification list"
                : "Welcome to S-ARC — Southern Architecture",
              text: isMaintenance
                ? `Thank you for signing up. We will email you at ${email} as soon as S-ARC reopens after our upgrades.\n\nFor urgent architectural inquiries, email contact@southernarchitecture.in.\n\n— S-ARC | Southern Architecture`
                : `Thank you for subscribing to S-ARC Architectural Dispatch.\n\n— S-ARC | Southern Architecture\nhttps://southernarchitecture.in`,
              html: isMaintenance
                ? `<p>Thank you for signing up.</p><p>We will send a single note to <strong>${escapeHtml(email)}</strong> as soon as <strong>S-ARC</strong> finishes our structural upgrades and reopens.</p><p>For urgent permit or project questions, reply to this email or write to <a href="mailto:contact@southernarchitecture.in">contact@southernarchitecture.in</a>.</p><p>— S-ARC | Southern Architecture</p>`
                : `<p>Thank you for subscribing to <strong>S-ARC Architectural Dispatch</strong>.</p><p>— S-ARC | Southern Architecture<br/><a href="https://southernarchitecture.in">southernarchitecture.in</a></p>`,
            }),
          ])
        );

        return Response.json({
          success: true,
          message: isMaintenance
            ? "We will notify you when S-ARC reopens."
            : "Thank you for subscribing to S-ARC Architectural Dispatch.",
        }, { status: 200 });
      } catch (err: any) {
        return Response.json({ error: "Failed to process subscription." }, { status: 500 });
      }
    }

    if (url.pathname === "/api/contact" && request.method === "POST") {
      const clientIp = request.headers.get("cf-connecting-ip") || "anonymous";
      const rate = checkRateLimit(clientIp, "contact", 10, 300);
      if (!rate.allowed) {
        return Response.json(
          { error: `Too many messages sent. Please wait ${rate.retryAfter} seconds.` },
          { status: 429, headers: { "Retry-After": String(rate.retryAfter) } }
        );
      }

      try {
        const body: any = await request.json().catch(() => ({}));
        const cleanName = String(body?.name || "").trim().slice(0, 100);
        const cleanEmail = String(body?.email || "").trim().toLowerCase();
        const cleanPhone = body?.phone ? String(body.phone).trim().slice(0, 30) : "";
        const cleanSubject = String(body?.subject || "Website Contact Message").trim().slice(0, 140);
        const cleanMessage = String(body?.message || "").trim().slice(0, 4000);

        if (!cleanName || !cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail) || !cleanMessage) {
          return Response.json({ error: "Name, valid email, and message are required." }, { status: 400 });
        }

        const studioSend = await sendPlatformEmail(env, {
          to: STUDIO_INBOX,
          replyTo: { email: cleanEmail, name: cleanName },
          subject: `[S-ARC Contact] ${cleanSubject} — ${cleanName}`,
          text: `Name: ${cleanName}\nEmail: ${cleanEmail}\nPhone: ${cleanPhone || "N/A"}\n\nMessage:\n${cleanMessage}`,
          html: `<p><strong>Website Contact Message</strong></p><ul><li><strong>Name:</strong> ${escapeHtml(cleanName)}</li><li><strong>Email:</strong> ${escapeHtml(cleanEmail)}</li><li><strong>Phone:</strong> ${escapeHtml(cleanPhone || "N/A")}</li></ul><p>${escapeHtml(cleanMessage).replace(/\n/g, "<br/>")}</p>`,
        });

        if (!studioSend.ok) {
          return Response.json({ error: "Could not deliver message right now. Please try again shortly." }, { status: 502 });
        }

        ctx.waitUntil(
          Promise.allSettled([
            sendPlatformEmail(env, {
              to: { email: cleanEmail, name: cleanName },
              replyTo: STUDIO_SENDER,
              subject: "We received your message — S-ARC",
              text: `Hi ${cleanName},\n\nThank you for reaching out to S-ARC (Southern Architecture). We received your message and will reply shortly.\n\n— S-ARC`,
              html: `<p>Hi ${escapeHtml(cleanName)},</p><p>Thank you for reaching out to <strong>S-ARC (Southern Architecture)</strong>. We received your message and will get back to you shortly.</p><p>— S-ARC</p>`,
            }),
            sendWhatsAppNotification(
              env,
              env.WA_ALERT_PHONE || DEFAULT_STUDIO_ALERT_WHATSAPP,
              `[S-ARC Contact Form]\nSubject: ${cleanSubject}\nFrom: ${cleanName} (${cleanEmail})\nPhone: ${cleanPhone || "N/A"}\nMessage: ${cleanMessage.slice(0, 300)}`
            ),
          ])
        );

        return Response.json({ success: true, message: "Your message has been sent." }, { status: 200 });
      } catch (err: any) {
        return Response.json({ error: "Failed to send message: " + err.message }, { status: 500 });
      }
    }

    // -------------------------------------------------------------
    // 18. GET & PUT /api/settings + GET /api/audit-logs
    // -------------------------------------------------------------
    if (url.pathname === "/api/settings") {
      const defaultSettings = {
        platformCommissionPercent: 10,
        autoApproveVerifiedArchitects: false,
        maintenanceMode: false,
        minListingPrice: 25000,
        payoutEscrowHoldDays: 7,
      };

      if (request.method === "GET" || request.method === "HEAD") {
        try {
          const { results } = await env.DB.prepare("SELECT key, value FROM platform_settings").all<any>();
          const dynamic: Record<string, any> = { ...defaultSettings };
          for (const row of results || []) {
            try {
              dynamic[row.key] = JSON.parse(row.value);
            } catch {
              dynamic[row.key] = row.value;
            }
          }
          return Response.json({ settings: dynamic }, { status: 200 });
        } catch {
          return Response.json({ settings: defaultSettings }, { status: 200 });
        }
      }

      if (request.method === "PUT") {
        const user = await authenticateUser(request, env);
        if (!user || user.role !== "admin") {
          return Response.json({ error: "Forbidden: Admin access required" }, { status: 403 });
        }
        try {
          const body: any = await request.json().catch(() => ({}));
          const allowedKeys = new Set([
            "platformCommissionPercent",
            "autoApproveVerifiedArchitects",
            "maintenanceMode",
            "minListingPrice",
            "payoutEscrowHoldDays",
          ]);
          const updates: Record<string, any> = {};
          for (const [k, v] of Object.entries(body || {})) {
            if (allowedKeys.has(k)) {
              updates[k] = v;
              await env.DB.prepare(
                "INSERT OR REPLACE INTO platform_settings (key, value, updated_at) VALUES (?, ?, datetime('now'))"
              ).bind(k, JSON.stringify(v)).run();
            }
          }
          if ("maintenanceMode" in updates) {
            cachedMaintenanceState = {
              value: Boolean(updates.maintenanceMode),
              expiresAt: Date.now() + MAINTENANCE_CACHE_TTL_MS,
            };
          }
          try {
            await env.DB.prepare(
              `INSERT INTO audit_logs (id, actor_id, actor_name, actor_email, actor_role, action, target_id, target_type, details)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
            ).bind(
              `aud-${Date.now().toString(36)}`,
              user.id || "usr-admin-01",
              user.name || "Admin",
              user.email || "admin@s-arc.in",
              "admin",
              "Updated Platform System Settings",
              "platform_settings",
              "settings",
              JSON.stringify(updates)
            ).run();
          } catch (_) {}

          const { results } = await env.DB.prepare("SELECT key, value FROM platform_settings").all<any>();
          const merged: Record<string, any> = { ...defaultSettings };
          for (const row of results || []) {
            try {
              merged[row.key] = JSON.parse(row.value);
            } catch {
              merged[row.key] = row.value;
            }
          }
          return Response.json({ success: true, settings: merged }, { status: 200 });
        } catch (err: any) {
          return Response.json({ error: "Failed to save settings: " + err.message }, { status: 500 });
        }
      }
    }

    if (url.pathname === "/api/audit-logs" && (request.method === "GET" || request.method === "HEAD")) {
      const user = await authenticateUser(request, env);
      if (!user || user.role !== "admin") {
        return Response.json({ error: "Forbidden: Admin access required" }, { status: 403 });
      }
      try {
        const { results } = await env.DB.prepare(
          "SELECT id, actor_name AS actorName, actor_role AS actorRole, action, target_id AS target, details, created_at AS timestamp FROM audit_logs ORDER BY created_at DESC LIMIT 50"
        ).all<any>();
        const logs = (results || []).map((r: any) => ({
          id: r.id,
          actorName: r.actorName || "System",
          actorRole: r.actorRole || "admin",
          action: r.action,
          target: r.target || r.details || "Platform",
          timestamp: r.timestamp,
        }));
        return Response.json({ logs }, { status: 200 });
      } catch (err: any) {
        return Response.json({ logs: [], error: err.message }, { status: 200 });
      }
    }

    // Default fallback to Static Assets
    return env.ASSETS.fetch(request);
}

// -------------------------------------------------------------
// SECURE WORKER ENTRYPOINT & RESPONSE GUARANTEE
// -------------------------------------------------------------
export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    try {
      const response = await handleRequest(request, env, ctx);
      return applySecurityHeaders(request, response);
    } catch (err: any) {
      console.error("Worker unhandled security boundary error:", err);
      const errResponse = Response.json(
        { error: "Internal Server Error" },
        { status: 500 }
      );
      return applySecurityHeaders(request, errResponse);
    }
  },
};
