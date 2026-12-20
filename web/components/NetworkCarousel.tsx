"use client";

import React, { useRef, useState, useEffect, useCallback } from "react";
import Image from "next/image";
import Link from "next/link";
import { 
  ArrowRight, 
  ChevronLeft, 
  ChevronRight, 
  Compass, 
  Layers, 
  Users, 
  Package, 
  Home, 
  Sparkles 
} from "lucide-react";

import { useProjects } from "@/lib/projectsContext";

export interface NetworkPortal {
  id: string;
  badge: string;
  title: string;
  desc: string;
  href: string;
  linkText: string;
  image: string;
}

export default function NetworkCarousel() {
  const { projects } = useProjects();
  const published = projects.filter((p) => p.status !== "draft");
  const liveCount = published.length;
  const minPrice = published.reduce((min, p) => {
    const val = Number(p.priceNumeric) || parseInt(String(p.price || "").replace(/[^\d]/g, ""), 10) || 0;
    return val > 0 && val < min ? val : min;
  }, Infinity);
  const priceBadge = Number.isFinite(minPrice)
    ? `FROM ₹${Math.round(minPrice).toLocaleString("en-IN")}`
    : "FIXED TIERS";

  const PORTALS: NetworkPortal[] = [
    {
      id: "designs",
      badge: `${liveCount} LIVE PLANS`,
      title: "Curated Designs",
      desc: "Residential architectural plans with dimensioned CAD drawings, structural schedules, and BOQ documentation.",
      href: "/designs",
      linkText: "Explore Designs",
      image: "/showcase-courtyard-mobile.webp",
    },
    {
      id: "plot-my-land",
      badge: "KMBR & CENT TOOL",
      title: "Plot My Land",
      desc: "Interactive plot dimensioning, Cent-to-SqFt conversion, and indicative KMBR 2019 setback projections.",
      href: "/plot-my-land",
      linkText: "Open Plot My Land",
      image: "https://images.unsplash.com/photo-1524813686514-a57563d77d66?auto=format&fm=webp&fit=crop&w=440&q=65",
    },
    {
      id: "styles",
      badge: "6 STYLE GUIDES",
      title: "Architectural Styles",
      desc: "Explore Traditional Nalukettu courtyards, Modern Tropical, Minimalist Monoliths, and Mediterranean designs.",
      href: "/styles",
      linkText: "Discover Styles",
      image: "https://images.unsplash.com/photo-1580587771525-78b9dba3b914?auto=format&fm=webp&fit=crop&w=440&q=65",
    },
    {
      id: "architects",
      badge: "COA STUDIOS",
      title: "Verified Architects",
      desc: "Connect with verified, COA-licensed architects and vetted residential design practices across South India.",
      href: "/architects",
      linkText: "Meet the Creators",
      image: "https://images.unsplash.com/photo-1500648767791-00dcc994a43e?auto=format&fm=webp&fit=crop&w=440&q=65",
    },
    {
      id: "packages",
      badge: priceBadge,
      title: "Drawing Packages & Licensing",
      desc: "Transparent deliverable tiers: Municipal Permit Sets, Builder Working Drawings, and Turnkey BIM + BOQ.",
      href: "/licensing",
      linkText: "View Licensing & Scopes",
      image: "https://images.unsplash.com/photo-1600607687939-ce8a6c25118c?auto=format&fm=webp&fit=crop&w=440&q=65",
    },
    {
      id: "typologies",
      badge: "CLIMATE RESPONSIVE",
      title: "House Typologies",
      desc: "Regional house categories suited to Kerala monsoons, compact urban parcels, and sloped terrain.",
      href: "/#inspiration",
      linkText: "Explore Typologies",
      image: "https://images.unsplash.com/photo-1512917774080-9991f1c4c750?auto=format&fm=webp&fit=crop&w=440&q=65",
    },
  ];
  const scrollRef = useRef<HTMLDivElement>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(true);

  // Update scroll bounds and active index on scroll
  const handleScroll = useCallback(() => {
    if (!scrollRef.current) return;
    const { scrollLeft, scrollWidth, clientWidth } = scrollRef.current;
    
    setCanScrollLeft(scrollLeft > 10);
    setCanScrollRight(scrollLeft < scrollWidth - clientWidth - 10);

    const firstCard = scrollRef.current.firstElementChild as HTMLElement;
    if (firstCard) {
      const cardWidth = firstCard.offsetWidth;
      const gap = 24; // gap-6 is 24px
      const index = Math.round(scrollLeft / (cardWidth + gap));
      setActiveIndex(Math.min(Math.max(index, 0), PORTALS.length - 1));
    }
  }, []);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    el.addEventListener("scroll", handleScroll, { passive: true });
    handleScroll();
    return () => el.removeEventListener("scroll", handleScroll);
  }, [handleScroll]);

  const scrollPrev = () => {
    if (!scrollRef.current) return;
    const firstCard = scrollRef.current.firstElementChild as HTMLElement;
    const scrollAmount = firstCard ? firstCard.offsetWidth + 24 : 340;
    scrollRef.current.scrollBy({ left: -scrollAmount, behavior: "smooth" });
  };

  const scrollNext = () => {
    if (!scrollRef.current) return;
    const firstCard = scrollRef.current.firstElementChild as HTMLElement;
    const scrollAmount = firstCard ? firstCard.offsetWidth + 24 : 340;
    scrollRef.current.scrollBy({ left: scrollAmount, behavior: "smooth" });
  };

  const scrollToIndex = (idx: number) => {
    if (!scrollRef.current) return;
    const firstCard = scrollRef.current.firstElementChild as HTMLElement;
    const cardWidth = firstCard ? firstCard.offsetWidth : 320;
    const gap = 24;
    scrollRef.current.scrollTo({ left: idx * (cardWidth + gap), behavior: "smooth" });
  };

  return (
    <section className="py-10 sm:py-14 md:py-16 bg-white border-b border-warm-border overflow-hidden">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 md:px-8">
        
        {/* Section Header */}
        <div className="flex flex-col md:flex-row md:items-end justify-between mb-6 sm:mb-8 md:mb-10 gap-4 sm:gap-6">
          <div>
            <div className="text-[10px] sm:text-[11px] font-semibold tracking-widestExtra text-copper uppercase mb-2 sm:mb-2.5 font-mono">
              The Architecture Platform
            </div>
            <h2 className="text-2xl sm:text-3xl md:text-4xl lg:text-[42px] font-normal font-serif tracking-tight text-charcoal mb-2 sm:mb-2.5">
              Explore the S-ARC Network.
            </h2>
            <p className="text-xs sm:text-sm md:text-[15px] leading-relaxed text-secondaryText max-w-xl font-light font-sans">
              Navigate our specialized directories — from construction-ready drawing sets to verified architect profiles and regional styles.
            </p>
          </div>

          {/* Right Header Controls: Direct link + Carousel Arrows */}
          <div className="flex items-center justify-between sm:justify-end gap-3.5 sm:gap-4 shrink-0">
            <Link
              href="/designs"
              className="inline-flex items-center gap-1.5 sm:gap-2 text-xs sm:text-[13px] font-medium font-sans text-charcoal hover:text-copper transition-colors group shrink-0"
            >
              <span>View All {liveCount} Plans</span>
              <ArrowRight className="w-3.5 h-3.5 transition-transform group-hover:translate-x-1" />
            </Link>

            {/* Carousel Previous / Next Arrows */}
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={scrollPrev}
                disabled={!canScrollLeft}
                aria-label="Previous slide"
                className={`w-9 h-9 sm:w-10 sm:h-10 rounded-full border flex items-center justify-center transition-all ${
                  canScrollLeft
                    ? "border-warm-border bg-white text-charcoal hover:border-copper hover:text-copper shadow-xs active:scale-95"
                    : "border-warm-border/50 bg-warm-grey/50 text-charcoal/30 cursor-not-allowed"
                }`}
              >
                <ChevronLeft className="w-4 h-4 sm:w-4.5 sm:h-4.5" />
              </button>

              <button
                type="button"
                onClick={scrollNext}
                disabled={!canScrollRight}
                aria-label="Next slide"
                className={`w-9 h-9 sm:w-10 sm:h-10 rounded-full border flex items-center justify-center transition-all ${
                  canScrollRight
                    ? "border-warm-border bg-white text-charcoal hover:border-copper hover:text-copper shadow-xs active:scale-95"
                    : "border-warm-border/50 bg-warm-grey/50 text-charcoal/30 cursor-not-allowed"
                }`}
              >
                <ChevronRight className="w-4 h-4 sm:w-4.5 sm:h-4.5" />
              </button>
            </div>
          </div>
        </div>

        {/* Carousel Scroll Track (Touch Swipeable & Smooth Snap) */}
        <div
          ref={scrollRef}
          className="flex gap-4 sm:gap-5 md:gap-6 overflow-x-auto snap-x snap-mandatory scroll-smooth no-scrollbar pb-3 pt-1 -mx-4 px-4 sm:-mx-6 sm:px-6 md:mx-0 md:px-0"
          style={{ WebkitOverflowScrolling: "touch" }}
        >
          {PORTALS.map((portal, idx) => (
            <Link
              key={portal.id}
              href={portal.href}
              className="w-[82vw] sm:w-[300px] md:w-[330px] lg:w-[360px] shrink-0 snap-start group cursor-pointer bg-warm-grey border border-warm-border flex flex-col justify-between transition-all duration-300 hover:shadow-card hover:border-copper/50 rounded-2xl overflow-hidden"
            >
              <div>
                {/* Image Banner with Badge */}
                <div className="relative aspect-[16/10] sm:aspect-[16/11] w-full bg-charcoal overflow-hidden rounded-t-2xl">
                  <Image
                    src={portal.image}
                    alt={portal.title}
                    fill
                    className="object-cover transition-transform duration-700 ease-out group-hover:scale-105"
                    sizes="(max-width: 640px) 85vw, (max-width: 1024px) 350px, 360px"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-black/60 via-transparent to-black/20 pointer-events-none" />

                  {/* Badge */}
                  <div className="absolute top-2.5 left-2.5 sm:top-3 sm:left-3 bg-black/75 backdrop-blur-sm text-white text-[9px] sm:text-[10px] font-mono tracking-widest uppercase px-2.5 py-0.5 sm:py-1 font-semibold rounded-full border border-white/10">
                    {portal.badge}
                  </div>
                </div>

                {/* Card Body */}
                <div className="p-4 sm:p-5">
                  <h3 className="text-lg sm:text-xl font-normal font-serif text-charcoal group-hover:text-copper transition-colors mb-1.5 sm:mb-2">
                    {portal.title}
                  </h3>
                  <p className="text-xs sm:text-[13px] text-secondaryText font-light font-sans leading-relaxed line-clamp-3">
                    {portal.desc}
                  </p>
                </div>
              </div>

              {/* Bottom Link Action */}
              <div className="p-4 sm:p-5 pt-0">
                <div className="pt-3 border-t border-warm-border/80 flex items-center justify-between text-xs font-sans font-medium text-charcoal group-hover:text-copper transition-colors">
                  <span>{portal.linkText}</span>
                  <ArrowRight className="w-3.5 h-3.5 transition-transform group-hover:translate-x-1" />
                </div>
              </div>
            </Link>
          ))}
        </div>

        {/* Carousel Footer: Dot Indicators & Counter */}
        <div className="mt-4 sm:mt-6 flex items-center justify-between pt-2">
          {/* Dot Indicators */}
          <div className="flex items-center gap-1.5 sm:gap-2">
            {PORTALS.map((_, idx) => {
              const isActive = activeIndex === idx;
              return (
                <button
                  key={idx}
                  onClick={() => scrollToIndex(idx)}
                  aria-label={`Slide ${idx + 1}`}
                  className="p-2.5 min-w-[28px] min-h-[28px] flex items-center justify-center focus:outline-none"
                >
                  <span
                    className={`block h-1.5 rounded-full transition-all duration-300 ${
                      isActive ? "w-6 sm:w-8 bg-copper" : "w-1.5 sm:w-2 bg-charcoal/20 hover:bg-charcoal/40"
                    }`}
                  />
                </button>
              );
            })}
          </div>

          {/* Slide Progress Counter (e.g. 01 / 06) */}
          <div className="text-[11px] font-mono text-mutedText flex items-center gap-1.5">
            <span className="font-semibold text-charcoal">0{activeIndex + 1}</span>
            <span>/</span>
            <span>0{PORTALS.length}</span>
          </div>
        </div>

      </div>
    </section>
  );
}
