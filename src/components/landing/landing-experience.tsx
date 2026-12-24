"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useRef, useState } from "react";
import {
  AnimatePresence,
  MotionConfig,
  motion,
  useScroll,
  useTransform,
} from "framer-motion";
import { ArrowDown, ArrowUpRight, Plus } from "lucide-react";
import { LandingHeader } from "@/components/landing-header";
import { OriveloLogo } from "@/components/orivelo-logo";
import { IntelligenceCoreFallback } from "@/components/landing/intelligence-core";
import { OpeningSequence } from "@/components/landing/opening-sequence";
import { MagneticButton } from "@/components/landing/magnetic-button";
import { ProductShowcase } from "@/components/landing/product-showcase";
import { ArchitectureSection } from "@/components/landing/architecture-section";
import { BRAND } from "@/lib/brand";

const IntelligenceCore = dynamic(
  () => import("@/components/landing/intelligence-core"),
  {
    ssr: false,
    loading: () => <IntelligenceCoreFallback />,
  },
);

const PRINCIPLES = [
  {
    index: "01",
    title: "Truth over theater.",
    body: "Every control maps to working code. Browser-local execution is labeled local; unavailable remote shells stay explicitly marked offline.",
  },
  {
    index: "02",
    title: "Monochrome restraint.",
    body: "No neon gradients, noisy dashboards, or visual gimmicks. Precision typography and negative space keep focus on your work.",
  },
  {
    index: "03",
    title: "Local-first ownership.",
    body: "Code Studio projects remain browser-local by default with checkpoints, diffs, ZIP export, and row-level-secured cloud sync.",
  },
];

const FAQS = [
  {
    q: "What works right now in Orivelo AI?",
    a: "Multi-file editing in Orivelo Code Studio (CodeMirror 6), ZIP import and export, code search, line-level diffs, safety checkpoints with rollback, static Cortex checks, sandboxed HTML/CSS preview, and synchronous JavaScript execution inside a browser-local QuickJS WebAssembly worker.",
  },
  {
    q: "Is there a remote shell, Node.js, or package install runtime?",
    a: "No. Orivelo AI does not run a remote container, shell, npm/pnpm, or Python server in this preview. QuickJS runs strictly inside your browser without filesystem, Node APIs, or network access.",
  },
  {
    q: "How are AI models selected and routed?",
    a: "Inference runs on the server using OpenRouter in free-only mode by default (with verified :free model discovery and a searchable selector inside the workspace). Deterministic Auto routing classifies prompts before sending and never silently falls back to paid models.",
  },
  {
    q: "Where is my data stored?",
    a: "Conversations, tasks, preferences, and private attachments are scoped to your authenticated user ID via Supabase row-level security. Code Studio projects stay browser-local by default with optional reviewed cloud sync. Export or delete your account anytime inside Settings.",
  },
];

export function LandingExperience() {
  const heroRef = useRef<HTMLElement>(null);
  const ctaRef = useRef<HTMLElement>(null);
  const [openFaq, setOpenFaq] = useState<number | null>(0);

  const { scrollYProgress: heroProgress } = useScroll({
    target: heroRef,
    offset: ["start start", "end start"],
  });

  const coreY = useTransform(heroProgress, [0, 1], [0, 90]);
  const coreScale = useTransform(heroProgress, [0, 1], [1, 1.12]);
  const coreOpacity = useTransform(heroProgress, [0, 0.85], [1, 0.28]);
  const headlineY = useTransform(heroProgress, [0, 1], [0, -42]);

  const { scrollYProgress: ctaProgress } = useScroll({
    target: ctaRef,
    offset: ["start end", "center center"],
  });
  const ctaScale = useTransform(ctaProgress, [0, 1], [0.92, 1]);
  const ctaLineX = useTransform(ctaProgress, [0, 1], ["-12%", "0%"]);

  return (
    <MotionConfig reducedMotion="user">
      <div className="orv-page">
        <OpeningSequence />
        <LandingHeader />

        <main id="main-content">
          {/* ─── HERO ─── */}
          <section ref={heroRef} className="orv-hero" aria-label="Hero">
            <motion.div
              className="orv-hero-core-wrap"
              style={{ y: coreY, scale: coreScale, opacity: coreOpacity }}
              aria-hidden="true"
            >
              <IntelligenceCore />
            </motion.div>

            <div className="orv-hero-vignette" aria-hidden="true" />

            <div className="orv-container orv-hero-content">
              <motion.div
                className="hero-copy hero-enter"
                style={{ y: headlineY }}
              >
                <p className="orv-hero-kicker">
                  <span className="orv-dot" aria-hidden="true" />
                  <span>{BRAND.name} · Workspace Preview</span>
                </p>

                <h1 className="orv-hero-title">
                  Intelligence
                  <br />
                  Without Boundaries.
                </h1>

                <p className="orv-hero-sub">
                  One intelligent workspace to think, create, build, and execute.
                </p>

                <div className="orv-hero-actions">
                  <MagneticButton>
                    <Link
                      href="/auth?mode=register"
                      className="orv-btn orv-btn-primary orv-btn-lg"
                    >
                      <span>Get Started</span>
                      <ArrowUpRight size={16} strokeWidth={2} aria-hidden="true" />
                    </Link>
                  </MagneticButton>
                  <MagneticButton strength={0.18}>
                    <a
                      href="#products"
                      className="orv-btn orv-btn-outline orv-btn-lg"
                    >
                      <span>Explore Orivelo</span>
                    </a>
                  </MagneticButton>
                </div>
              </motion.div>

              <div className="orv-hero-foot">
                <span className="orv-muted-mono">
                  Assistant · Agent · Code Studio
                </span>
                <a href="#products" className="orv-scroll-cue" aria-label="Scroll to product showcase">
                  <span>Scroll</span>
                  <ArrowDown size={13} aria-hidden="true" />
                </a>
              </div>
            </div>
          </section>

          {/* ─── EDITORIAL STATEMENT ─── */}
          <section className="orv-statement" aria-label="Philosophy">
            <div className="orv-container">
              <motion.p
                className="orv-statement-text"
                initial={{ opacity: 0.16, y: 26 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, amount: 0.45 }}
                transition={{ duration: 0.85, ease: [0.22, 1, 0.36, 1] }}
              >
                Designed for people who build seriously — not a maze of AI tabs,
                but a single disciplined instrument where reasoning and code share
                the same surface.
              </motion.p>
            </div>
          </section>

          {/* ─── PRODUCT SHOWCASE ─── */}
          <ProductShowcase />

          {/* ─── SEAMLESS BLACK → WHITE ARCHITECTURE ─── */}
          <ArchitectureSection />

          {/* ─── ABOUT & PRINCIPLES (WHITE → BLACK) ─── */}
          <section
            className="orv-principles"
            id="principles"
            aria-labelledby="principles-heading"
          >
            <div className="orv-container">
              <div className="orv-section-intro">
                <span className="orv-eyebrow">ABOUT ORIVELO</span>
                <h2 id="principles-heading">
                  Built with precision.
                  <br />
                  Honest about its limits.
                </h2>
              </div>

              <div className="orv-principles-list">
                {PRINCIPLES.map((item, i) => (
                  <motion.article
                    key={item.index}
                    className="orv-principle-row"
                    initial={{ opacity: 0, y: 24 }}
                    whileInView={{ opacity: 1, y: 0 }}
                    viewport={{ once: true, amount: 0.35 }}
                    transition={{
                      duration: 0.6,
                      delay: i * 0.08,
                      ease: [0.22, 1, 0.36, 1],
                    }}
                  >
                    <span className="orv-index">{item.index}</span>
                    <h3>{item.title}</h3>
                    <p>{item.body}</p>
                  </motion.article>
                ))}
              </div>
            </div>
          </section>

          {/* ─── QUESTIONS & LIMITS ─── */}
          <section className="orv-faq" id="faq" aria-labelledby="faq-heading">
            <div className="orv-container orv-faq-layout">
              <div>
                <span className="orv-eyebrow">QUESTIONS &amp; LIMITS</span>
                <h2 id="faq-heading">Clear answers before you sign in.</h2>
              </div>

              <div className="orv-faq-items">
                {FAQS.map((item, i) => {
                  const isOpen = openFaq === i;
                  return (
                    <div
                      key={item.q}
                      className={`orv-faq-item ${isOpen ? "is-open" : ""}`}
                    >
                      <button
                        type="button"
                        className="orv-faq-trigger"
                        aria-expanded={isOpen}
                        onClick={() => setOpenFaq(isOpen ? null : i)}
                      >
                        <span>{item.q}</span>
                        <motion.span
                          className="orv-faq-icon"
                          animate={{ rotate: isOpen ? 45 : 0 }}
                          transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
                          aria-hidden="true"
                        >
                          <Plus size={18} strokeWidth={1.6} />
                        </motion.span>
                      </button>
                      <AnimatePresence initial={false}>
                        {isOpen && (
                          <motion.div
                            className="orv-faq-panel"
                            initial={{ height: 0, opacity: 0 }}
                            animate={{ height: "auto", opacity: 1 }}
                            exit={{ height: 0, opacity: 0 }}
                            transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
                          >
                            <p>{item.a}</p>
                          </motion.div>
                        )}
                      </AnimatePresence>
                    </div>
                  );
                })}
              </div>
            </div>
          </section>

          {/* ─── LEGAL SUMMARY ─── */}
          <section className="orv-legal" id="legal" aria-label="Privacy and terms">
            <div className="orv-container orv-legal-grid">
              <div>
                <h3>Privacy</h3>
                <p>
                  Conversations, tasks, and attachments are scoped by per-user
                  row-level security. Code Studio projects remain browser-local by
                  default. Export or delete your account anytime inside Settings.
                </p>
              </div>
              <div>
                <h3>Terms</h3>
                <p>
                  {BRAND.name} Web is a development workspace preview with
                  browser-local Code Studio execution and text-only server AI
                  runtimes. Always review AI output independently and never upload
                  secrets.
                </p>
              </div>
            </div>
          </section>

          {/* ─── FINAL CINEMATIC CTA ─── */}
          <section ref={ctaRef} className="orv-cta" aria-labelledby="cta-heading">
            <div className="orv-cta-ambient" aria-hidden="true" />
            <motion.div
              className="orv-container orv-cta-inner"
              style={{ scale: ctaScale }}
            >
              <motion.div
                className="orv-cta-rule"
                style={{ x: ctaLineX }}
                aria-hidden="true"
              />
              <span className="orv-eyebrow">BEGIN</span>
              <h2 id="cta-heading">
                The next way to think.
                <br />
                <span>The next way to build.</span>
              </h2>
              <div className="orv-cta-actions">
                <MagneticButton>
                  <Link
                    href="/auth?mode=register"
                    className="orv-btn orv-btn-primary orv-btn-lg"
                  >
                    <span>Experience Orivelo</span>
                    <ArrowUpRight size={16} strokeWidth={2} aria-hidden="true" />
                  </Link>
                </MagneticButton>
                <Link href="/auth" className="orv-btn-link">
                  Sign in to existing workspace
                </Link>
              </div>
            </motion.div>
          </section>
        </main>

        {/* ─── MINIMAL FOOTER ─── */}
        <footer className="orv-footer">
          <div className="orv-container orv-footer-inner">
            <div className="orv-footer-brand">
              <OriveloLogo size={18} />
              <span>
                {BRAND.name} &copy; {BRAND.year}
              </span>
            </div>

            <nav className="orv-footer-links" aria-label="Footer navigation">
              <a href="#products">Product</a>
              <a href="#architecture">Capabilities</a>
              <a href="#principles">About</a>
              <a href="#faq">FAQ</a>
              <a href="#legal">Privacy</a>
              <a href="#legal">Terms</a>
              <Link href="/auth">Sign In</Link>
              <Link href="/workspace">Workspace</Link>
            </nav>
          </div>
        </footer>
      </div>
    </MotionConfig>
  );
}
