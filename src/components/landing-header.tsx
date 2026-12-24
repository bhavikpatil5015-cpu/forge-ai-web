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
          <a href="#products" className="orv-nav-link">
            <span>Product</span>
          </a>
          <a href="#architecture" className="orv-nav-link">
            <span>Capabilities</span>
          </a>
          <a href="#principles" className="orv-nav-link">
            <span>About</span>
          </a>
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
            <a href="#products" onClick={() => setOpen(false)}>
              Product
            </a>
            <a href="#architecture" onClick={() => setOpen(false)}>
              Capabilities
            </a>
            <a href="#principles" onClick={() => setOpen(false)}>
              About
            </a>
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
