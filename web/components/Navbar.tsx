"use client";

import React, { useState, useEffect } from "react";
import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Search, Menu, X, ArrowRight, Bookmark, LogOut, User } from "lucide-react";
import { useSavedProjects } from "@/lib/savedProjectsContext";
import { useAuth } from "@/lib/authContext";

interface NavbarProps {
  onOpenSellerModal?: () => void;
  onOpenSearch?: () => void;
}

export default function Navbar({ onOpenSellerModal, onOpenSearch }: NavbarProps) {
  const pathname = usePathname();
  const { savedProjects, setIsCompareOpen } = useSavedProjects();
  const { role, currentUser, isLoggedIn, logout } = useAuth();
  const [scrolled, setScrolled] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  useEffect(() => {
    const handleScroll = () => {
      setScrolled(window.scrollY > 20);
    };
    window.addEventListener("scroll", handleScroll);
    return () => window.removeEventListener("scroll", handleScroll);
  }, []);

  // Keyboard accessibility and body lock for mobile menu
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && mobileMenuOpen) {
        setMobileMenuOpen(false);
      }
    };
    if (mobileMenuOpen) {
      document.body.style.overflow = "hidden";
      window.addEventListener("keydown", handleKeyDown);
    } else {
      document.body.style.overflow = "";
    }
    return () => {
      document.body.style.overflow = "";
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [mobileMenuOpen]);

  // Public navigation: Dashboard is protected and accessible only with an account
  const navLinks = [
    { name: "Explore Designs", href: "/designs", active: pathname === "/designs" },
    { name: "Plot My Land", href: "/plot-my-land", active: pathname === "/plot-my-land" || pathname === "/plot-intelligence" },
    { name: "Styles", href: "/styles", active: pathname === "/styles" },
    { name: "Architects", href: "/architects", active: pathname === "/architects" },
  ];

  return (
    <header
      className={`fixed top-0 left-0 right-0 z-50 transition-all duration-300 ${
        scrolled
          ? "bg-white/95 backdrop-blur-md border-b border-warm-border/80 py-3 shadow-subtle"
          : "bg-white/90 backdrop-blur-sm border-b border-warm-border/40 py-4"
      }`}
    >
      <div className="max-w-7xl mx-auto px-4 sm:px-8 flex items-center justify-between gap-4">
        {/* Brand Logo */}
        <Link href="/" className="flex items-center group shrink-0">
          <div className="relative h-9 w-[124px] sm:h-10 sm:w-[138px] flex items-center">
            <Image
              src="/logo.png"
              alt="S-ARC Southern Architecture"
              fill
              className="object-contain object-left transition-opacity group-hover:opacity-85"
              priority
            />
          </div>
        </Link>

        {/* Center Navigation Links with Active State */}
        <nav className="hidden lg:flex items-center space-x-6 xl:space-x-7 text-[13px] tracking-wide font-medium font-sans whitespace-nowrap">
          {navLinks.map((link) => (
            <Link
              key={link.name}
              href={link.href}
              className={`py-1 relative group transition-colors flex items-center ${
                link.active ? "text-copper font-semibold" : "text-charcoal/80 hover:text-copper"
              }`}
            >
              <span>{link.name}</span>
              <span
                className={`absolute bottom-0 left-0 h-[1.5px] bg-copper transition-all duration-300 ${
                  link.active ? "w-full" : "w-0 group-hover:w-full"
                }`}
              />
            </Link>
          ))}
        </nav>

        {/* Right Actions */}
        <div className="hidden lg:flex items-center space-x-4 xl:space-x-5 text-[13px] font-sans shrink-0">
          <button
            onClick={onOpenSearch}
            aria-label="Search designs"
            className="text-charcoal/70 hover:text-charcoal p-1.5 transition-colors"
          >
            <Search className="w-4 h-4" />
          </button>

          {/* Shortlist Badge Trigger */}
          <button
            onClick={() => setIsCompareOpen(true)}
            className="relative text-charcoal/70 hover:text-charcoal p-1.5 transition-colors"
            title="View shortlisted designs"
          >
            <Bookmark className="w-4 h-4" />
            {savedProjects.length > 0 && (
              <span className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-copper text-white text-[9px] font-bold flex items-center justify-center font-mono">
                {savedProjects.length}
              </span>
            )}
          </button>

          {/* Account Authentication or Dashboard Action */}
          {isLoggedIn && currentUser ? (
            <div className="flex items-center gap-2">
              <Link
                href="/dashboard"
                className="group pl-2 pr-3.5 py-1 rounded-full bg-white hover:bg-stone-50/90 text-charcoal border border-[#DDD6CA] hover:border-copper/70 flex items-center gap-2 transition-all duration-200 shadow-2xs hover:shadow-xs"
                title="Open Private Dashboard"
              >
                {currentUser.avatar ? (
                  <div className="relative w-6 h-6 rounded-full overflow-hidden border border-warm-border/80 shrink-0">
                    <img
                      src={currentUser.avatar}
                      alt={currentUser.name || "User"}
                      className="w-full h-full object-cover"
                    />
                  </div>
                ) : (
                  <div className="w-6 h-6 rounded-full bg-copper/10 text-copper flex items-center justify-center shrink-0">
                    <User className="w-3.5 h-3.5" />
                  </div>
                )}
                <div className="flex items-center gap-1.5">
                  <span className="text-xs font-sans font-medium text-charcoal group-hover:text-copper transition-colors">
                    {currentUser.name ? currentUser.name.split(" ")[0] : "Account"}
                  </span>
                  <span className="text-[10px] font-sans font-semibold tracking-wide uppercase px-2 py-0.5 rounded-full bg-[#FAF9F6] text-stone-600 border border-[#EAE5DC] group-hover:border-copper/30 group-hover:text-copper transition-colors">
                    {role === "admin"
                      ? "Admin"
                      : currentUser.subRole === "architect"
                      ? "Architect"
                      : "Client"}
                  </span>
                </div>
              </Link>

              <button
                onClick={logout}
                className="p-1.5 rounded-full text-secondaryText hover:text-red-600 hover:bg-red-50 transition-colors"
                title="Sign Out"
                aria-label="Sign Out"
              >
                <LogOut className="w-4 h-4" />
              </button>
            </div>
          ) : (
            <div className="flex items-center gap-2">
              <Link
                href="/login"
                className="px-4 py-2 rounded-full border border-warm-border text-xs font-sans font-medium text-charcoal hover:border-copper hover:text-copper transition-all flex items-center"
              >
                <span>Sign In</span>
              </Link>
              <Link
                href="/signup"
                className="px-4 py-2 rounded-full bg-charcoal hover:bg-copper text-white text-xs font-sans font-medium transition-all shadow-xs flex items-center"
              >
                <span>Sign Up</span>
              </Link>
            </div>
          )}

          <Link
            href="/designs"
            className="inline-flex items-center gap-2 px-5 py-2.5 bg-copper hover:bg-copper-hover text-white font-medium text-[13px] tracking-wide rounded-full transition-all duration-200 shadow-sm"
          >
            <span>Start Exploring</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </div>

        {/* Mobile quick actions (Jakob's Law: Search + Menu in top bar, core tabs in bottom bar) */}
        <div className="lg:hidden flex items-center gap-1">
          {onOpenSearch && (
            <button
              onClick={onOpenSearch}
              className="text-charcoal p-2 min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl hover:bg-warm-grey transition-colors"
              aria-label="Search architectural designs"
            >
              <Search className="w-4 h-4 text-charcoal/80" />
            </button>
          )}

          <button
            onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
            className="text-charcoal p-2 min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl hover:bg-warm-grey transition-colors"
            aria-label="Toggle navigation menu"
            aria-expanded={mobileMenuOpen}
            aria-controls="mobile-navigation-menu"
          >
            {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
        </div>
      </div>

      {/* Mobile dropdown */}
      {mobileMenuOpen && (
        <div
          id="mobile-navigation-menu"
          role="dialog"
          aria-modal="true"
          aria-label="Mobile Navigation Menu"
          className="lg:hidden bg-white/95 backdrop-blur-xl border-b border-warm-border px-6 py-6 shadow-2xl animate-fadeIn font-sans rounded-b-3xl max-h-[85vh] overflow-y-auto"
        >
          <div className="flex flex-col space-y-4 text-sm font-medium text-charcoal">
            {navLinks.map((link) => (
              <Link
                key={link.name}
                href={link.href}
                onClick={() => setMobileMenuOpen(false)}
                className={`py-1 transition-colors flex items-center justify-between ${
                  link.active ? "text-copper font-semibold" : "hover:text-copper"
                }`}
              >
                <span>{link.name}</span>
              </Link>
            ))}

            <div className="pt-4 border-t border-warm-border flex flex-col gap-3">
              {isLoggedIn && currentUser ? (
                <div className="flex flex-col gap-2">
                  <Link
                    href="/dashboard"
                    onClick={() => setMobileMenuOpen(false)}
                    className="p-3 bg-white border border-[#EAE5DC] rounded-2xl text-charcoal font-medium text-xs flex items-center justify-between shadow-2xs hover:border-copper/60 transition-all"
                  >
                    <div className="flex items-center gap-2.5">
                      {currentUser.avatar ? (
                        <div className="w-7 h-7 rounded-full overflow-hidden border border-warm-border/80 shrink-0">
                          <img
                            src={currentUser.avatar}
                            alt={currentUser.name || "User"}
                            className="w-full h-full object-cover"
                          />
                        </div>
                      ) : (
                        <div className="w-7 h-7 rounded-full bg-copper/10 text-copper flex items-center justify-center shrink-0">
                          <User className="w-4 h-4" />
                        </div>
                      )}
                      <div>
                        <span className="font-sans font-medium text-charcoal block">{currentUser.name}</span>
                        <span className="text-[10px] font-sans text-stone-500 uppercase tracking-wide block">
                          {role === "admin" ? "Admin" : currentUser.subRole === "architect" ? "Architect" : "Client"}
                        </span>
                      </div>
                    </div>
                    <span className="text-copper text-xs font-sans font-medium flex items-center gap-1">
                      Dashboard →
                    </span>
                  </Link>

                  <button
                    onClick={() => {
                      logout();
                      setMobileMenuOpen(false);
                    }}
                    className="w-full text-left py-1.5 px-1 text-xs text-red-600 font-sans flex items-center gap-1.5"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    <span>Sign Out of Account</span>
                  </button>
                </div>
              ) : (
                <div className="flex items-center justify-between text-xs py-1">
                  <Link
                    href="/login"
                    onClick={() => setMobileMenuOpen(false)}
                    className="text-charcoal font-medium hover:text-copper flex items-center"
                  >
                    <span>Sign In</span>
                  </Link>
                  <span className="text-warm-border">•</span>
                  <Link
                    href="/signup"
                    onClick={() => setMobileMenuOpen(false)}
                    className="text-copper font-medium hover:underline"
                  >
                    Create Account
                  </Link>
                </div>
              )}

              {onOpenSellerModal ? (
                <button
                  onClick={() => {
                    setMobileMenuOpen(false);
                    onOpenSellerModal();
                  }}
                  className="w-full text-left py-2 text-sm text-copper font-medium"
                >
                  Become an Architect Seller →
                </button>
              ) : (
                <Link
                  href="/signup?role=architect"
                  onClick={() => setMobileMenuOpen(false)}
                  className="w-full text-left py-2 text-sm text-copper font-medium block"
                >
                  Become an Architect Seller →
                </Link>
              )}
              <Link
                href="/designs"
                onClick={() => setMobileMenuOpen(false)}
                className="w-full flex items-center justify-center gap-2 py-3 bg-copper text-white text-sm font-medium rounded-full"
              >
                <span>Start Exploring</span>
                <ArrowRight className="w-4 h-4" />
              </Link>
            </div>
          </div>
        </div>
      )}
    </header>
  );
}
