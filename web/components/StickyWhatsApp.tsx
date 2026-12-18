"use client";

import React from "react";
import { usePathname } from "next/navigation";
import { MessageCircle } from "lucide-react";

const HIDDEN_PREFIXES = [
  "/plot-my-land",
  "/plot-intelligence",
  "/dashboard",
  "/login",
  "/signup",
  "/maintenance",
];

export default function StickyWhatsApp() {
  const pathname = usePathname();
  if (pathname && HIDDEN_PREFIXES.some((prefix) => pathname.startsWith(prefix))) {
    return null;
  }

  return (
    <a
      href="https://wa.me/919446077889?text=Hi%20S-ARC%2C%20I%20would%20like%20help%20choosing%20an%20architectural%20plan%20for%20my%20plot."
      target="_blank"
      rel="noreferrer"
      aria-label="Chat with S-ARC Studio Advisory on WhatsApp"
      className="fixed bottom-20 right-4 md:bottom-6 md:right-6 z-40 inline-flex items-center gap-2 px-4 py-2.5 min-h-[44px] rounded-full bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-sans font-medium shadow-floating border border-emerald-400/40 transition-all hover:scale-[1.02]"
    >
      <MessageCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
      <span className="hidden sm:inline">WhatsApp Studio</span>
    </a>
  );
}
