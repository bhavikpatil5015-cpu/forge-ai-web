"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { AnimatePresence, motion, useScroll, useSpring } from "framer-motion";
import { ArrowUpRight, Menu, X } from "lucide-react";
import { OriveloLogo } from "@/components/orivelo-logo";
import { BRAND } from "@/lib/brand";

export function LandingHeader() {
  const [open, setOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const { scrollYProgress } = useScroll();
  const scaleX = useSpring(scrollYProgress, {
    stiffness: 240,
    damping: 32,
    restDelta: 0.001,
  });

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 36);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <header className={`orv-header ${scrolled ? "is-scrolled" : ""}`}>
      <div className="orv-header-inner">
        <Link href="/" className="orv-brand" onClick={() => setOpen(false)}>
          <OriveloLogo size={22} />
          <span>{BRAND.name}</span>
        </Link>

        <nav className="orv-nav-links" aria-label="Main navigation">
          <Link href="/features" className="orv-nav-link">
            <span>Features</span>
          </Link>
          <Link href="/how-it-works" className="orv-nav-link">
            <span>How It Works</span>
          </Link>
          <Link href="/roadmap" className="orv-nav-link">
            <span>Roadmap</span>
          </Link>
          <Link href="/docs" className="orv-nav-link">
            <span>Docs</span>
          </Link>
          <Link href="/about" className="orv-nav-link">
            <span>About</span>
          </Link>
        </nav>

        <div className="orv-nav-actions">
          <Link href="/auth" className="orv-nav-signin">
            Sign In
          </Link>
          <Link href="/auth?mode=register" className="orv-nav-cta">
            <span>Get Started</span>
            <ArrowUpRight size={13} strokeWidth={2} aria-hidden="true" />
          </Link>
        </div>

        <button
          type="button"
          className="orv-menu-btn landing-menu-button"
          aria-label={open ? "Close navigation" : "Open navigation"}
          aria-expanded={open}
          aria-controls="orv-mobile-drawer"
          onClick={() => setOpen((v) => !v)}
        >
          {open ? <X size={19} /> : <Menu size={19} />}
        </button>
      </div>

      <motion.div
        className="orv-scroll-progress"
        style={{ scaleX }}
        aria-hidden="true"
      />

      <AnimatePresence>
        {open && (
          <motion.nav
            id="orv-mobile-drawer"
            className="orv-mobile-nav landing-mobile-nav"
            aria-label="Mobile navigation"
            initial={{ opacity: 0, y: -12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -10 }}
            transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
          >
            <Link href="/features" onClick={() => setOpen(false)}>
              Features
            </Link>
            <Link href="/how-it-works" onClick={() => setOpen(false)}>
              How It Works
            </Link>
            <Link href="/roadmap" onClick={() => setOpen(false)}>
              Roadmap
            </Link>
            <Link href="/docs" onClick={() => setOpen(false)}>
              Documentation
            </Link>
            <Link href="/about" onClick={() => setOpen(false)}>
              About
            </Link>
            <Link href="/faq" onClick={() => setOpen(false)}>
              FAQ
            </Link>
            <div className="orv-mobile-actions">
              <Link
                href="/auth"
                className="orv-btn orv-btn-ghost"
                onClick={() => setOpen(false)}
              >
                Sign In
              </Link>
              <Link
                href="/auth?mode=register"
                className="orv-btn orv-btn-primary"
                onClick={() => setOpen(false)}
              >
                Get Started
                <ArrowUpRight size={14} aria-hidden="true" />
              </Link>
            </div>
          </motion.nav>
        )}
      </AnimatePresence>
    </header>
  );
}
