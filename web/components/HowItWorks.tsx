"use client";

import React from "react";
import Link from "next/link";
import { ArrowRight, Compass, FileCheck2, MessageSquare, ShieldCheck } from "lucide-react";

const STEPS = [
  {
    step: "01",
    title: "Measure Your Land",
    description:
      "Locate your parcel on high-resolution satellite imagery, mark corners in Cents or Sq.Ft, and preview indicative KMBR 2019 front, rear, and side setbacks.",
    href: "/plot-my-land",
    cta: "Open Plot My Land",
    icon: Compass,
  },
  {
    step: "02",
    title: "Compare Verified Designs",
    description:
      "Browse residences tailored to South Indian monsoons, download a sample permit sheet before buying, and review fixed-scope drawing deliverables.",
    href: "/designs",
    cta: "Browse Catalog",
    icon: FileCheck2,
  },
  {
    step: "03",
    title: "Adapt & Build With Confidence",
    description:
      "Request site-specific tweaks directly with Council of Architecture (COA) reviewed studios and receive licensed CAD DWG, Structural, and MEP sets.",
    href: "/architects",
    cta: "Meet Architects",
    icon: MessageSquare,
  },
];

export default function HowItWorks() {
  return (
    <section
      id="why-sarc"
      aria-labelledby="how-it-works-heading"
      className="py-12 sm:py-16 bg-warm-card border-b border-warm-border"
    >
      <div className="max-w-7xl mx-auto px-4 sm:px-6 md:px-8">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 mb-8 sm:mb-10">
          <div>
            <div className="text-[11px] font-mono font-semibold tracking-widestExtra text-copper uppercase mb-2">
              Transparent Process
            </div>
            <h2
              id="how-it-works-heading"
              className="text-2xl sm:text-3xl md:text-4xl font-serif font-normal text-charcoal"
            >
              From Land Survey to Build-Ready Blueprints.
            </h2>
          </div>
          <p className="text-xs sm:text-sm text-secondaryText max-w-md font-sans leading-relaxed">
            Every design includes clear single-site licensing, milestone support, and direct access to the studio team.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-5 sm:gap-6">
          {STEPS.map((item) => {
            const Icon = item.icon;
            return (
              <div
                key={item.step}
                className="bg-white border border-warm-border rounded-2xl p-6 flex flex-col justify-between shadow-subtle hover:border-copper/50 transition-colors"
              >
                <div>
                  <div className="flex items-center justify-between mb-4">
                    <span className="text-xs font-mono font-semibold text-copper bg-copper-subtle px-2.5 py-1 rounded-full border border-copper/20">
                      Step {item.step}
                    </span>
                    <Icon className="w-5 h-5 text-copper" aria-hidden="true" />
                  </div>
                  <h3 className="text-xl font-serif font-normal text-charcoal mb-2">
                    {item.title}
                  </h3>
                  <p className="text-xs sm:text-[13px] text-secondaryText font-sans leading-relaxed mb-5">
                    {item.description}
                  </p>
                </div>

                <Link
                  href={item.href}
                  className="inline-flex items-center gap-1.5 text-xs font-sans font-medium text-charcoal hover:text-copper transition-colors group"
                >
                  <span>{item.cta}</span>
                  <ArrowRight className="w-3.5 h-3.5 transition-transform group-hover:translate-x-1" />
                </Link>
              </div>
            );
          })}
        </div>

        {/* Policy & Buyer Assurance Strip */}
        <div className="mt-6 sm:mt-8 bg-white border border-warm-border rounded-2xl px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-2.5 text-xs font-sans text-charcoal">
            <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>
              <strong>Buyer Protection:</strong> Single-plot construction license, pre-download sample PDFs, and studio revision guidance.
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-4 text-xs font-sans font-medium">
            <Link href="/licensing" className="text-copper hover:underline">
              Licensing Terms
            </Link>
            <Link href="/refund-policy" className="text-copper hover:underline">
              Refund Policy
            </Link>
            <Link href="/faq" className="text-copper hover:underline">
              FAQs
            </Link>
            <Link href="/contact" className="text-copper hover:underline">
              Contact Advisory
            </Link>
          </div>
        </div>
      </div>
    </section>
  );
}
