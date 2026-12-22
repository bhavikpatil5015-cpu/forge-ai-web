"use client";
import { useState } from "react";
import Link from "next/link";
import { ArrowRight, Menu, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { OriveloLogo } from "@/components/orivelo-logo";
import { BRAND } from "@/lib/brand";

export function LandingHeader() {
  const [open, setOpen] = useState(false);

  return (
    <header className="landing-header">
      <div className="container landing-nav">
        <Link href="/" className="logo" onClick={() => setOpen(false)}>
          <OriveloLogo size={26} />
          {BRAND.name}
        </Link>

        <nav className="nav-links" aria-label="Main navigation">
          <a href="#features">Capabilities</a>
          <a href="#studio">{BRAND.products.studio}</a>
          <a href="#cortex">Cortex</a>
          <a href="#faq">FAQ</a>
        </nav>

        <div className="nav-actions">
          <Button asChild variant="ghost" size="sm">
            <Link href="/auth">Sign in</Link>
          </Button>
          <Button asChild variant="accent" size="sm">
            <Link href="/auth?mode=register">
              Get started <ArrowRight size={14} />
            </Link>
          </Button>
        </div>

        <button
          type="button"
          className="iconbtn landing-menu-button"
          aria-label={open ? "Close navigation" : "Open navigation"}
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
        >
          {open ? <X size={20} /> : <Menu size={20} />}
        </button>
      </div>

      {open && (
        <nav className="landing-mobile-nav" aria-label="Mobile navigation">
          <a href="#features" onClick={() => setOpen(false)}>
            Capabilities
          </a>
          <a href="#studio" onClick={() => setOpen(false)}>
            {BRAND.products.studio}
          </a>
          <a href="#cortex" onClick={() => setOpen(false)}>
            Cortex
          </a>
          <a href="#faq" onClick={() => setOpen(false)}>
            FAQ
          </a>
          <Link href="/auth" onClick={() => setOpen(false)}>
            Sign in
          </Link>
          <Button asChild variant="accent" size="sm">
            <Link href="/auth?mode=register" onClick={() => setOpen(false)}>
              Get started <ArrowRight size={14} />
            </Link>
          </Button>
        </nav>
      )}
    </header>
  );
}
