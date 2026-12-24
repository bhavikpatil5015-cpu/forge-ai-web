"use client";

import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { OriveloLogo } from "@/components/orivelo-logo";
import { BRAND } from "@/lib/brand";

const INTRO_KEY = "orivelo_intro_seen_v1";

export function OpeningSequence() {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    try {
      const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      const seen = window.localStorage.getItem(INTRO_KEY) === "1";
      if (reduced || seen) return;
      // Show briefly for first-time visitors only; never block SSR content or navigation.
      const raf = window.requestAnimationFrame(() => setVisible(true));
      const timer = window.setTimeout(() => {
        try {
          window.localStorage.setItem(INTRO_KEY, "1");
        } catch {
          /* Ignore storage errors */
        }
        setVisible(false);
      }, 1350);

      const onKey = (e: KeyboardEvent) => {
        if (e.key === "Escape") {
          window.clearTimeout(timer);
          try {
            window.localStorage.setItem(INTRO_KEY, "1");
          } catch {
            /* Ignore */
          }
          setVisible(false);
        }
      };
      window.addEventListener("keydown", onKey);

      return () => {
        window.cancelAnimationFrame(raf);
        window.clearTimeout(timer);
        window.removeEventListener("keydown", onKey);
      };
    } catch {
      return;
    }
  }, []);

  const dismiss = () => {
    try {
      window.localStorage.setItem(INTRO_KEY, "1");
    } catch {
      /* Ignore */
    }
    setVisible(false);
  };

  return (
    <AnimatePresence>
      {visible && (
        <motion.div
          className="orv-intro"
          role="dialog"
          aria-modal="false"
          aria-label={`${BRAND.name} opening sequence`}
          initial={{ opacity: 1 }}
          exit={{ opacity: 0, y: -18 }}
          transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
        >
          <div className="orv-intro-center">
            <motion.div
              className="orv-intro-ring"
              initial={{ scale: 0.72, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              transition={{ duration: 0.75, ease: [0.22, 1, 0.36, 1] }}
              aria-hidden="true"
            />
            <motion.div
              className="orv-intro-mark"
              initial={{ opacity: 0, scale: 0.88 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ duration: 0.45, delay: 0.08, ease: [0.22, 1, 0.36, 1] }}
            >
              <OriveloLogo size={38} />
            </motion.div>
            <motion.p
              className="orv-intro-wordmark"
              initial={{ opacity: 0, y: 12, letterSpacing: "0.26em" }}
              animate={{ opacity: 1, y: 0, letterSpacing: "0.18em" }}
              transition={{ duration: 0.55, delay: 0.16, ease: [0.22, 1, 0.36, 1] }}
            >
              {BRAND.name.toUpperCase()}
            </motion.p>
            <motion.div
              className="orv-intro-line"
              initial={{ scaleX: 0 }}
              animate={{ scaleX: 1 }}
              transition={{ duration: 0.8, delay: 0.1, ease: [0.22, 1, 0.36, 1] }}
              aria-hidden="true"
            />
          </div>

          <button type="button" className="orv-intro-skip" onClick={dismiss}>
            Skip
          </button>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
