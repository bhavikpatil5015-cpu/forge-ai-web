"use client";

import { useRef, useState } from "react";
import { motion, useScroll, useTransform } from "framer-motion";

const STAGES = [
  {
    index: "01",
    name: "User Intent",
    summary: "Understand the goal in plain language across English, Hindi, Hinglish, and Gujarati.",
    detail: "Deterministic routing distinguishes casual questions, research, planning, and code tasks without unnecessary overhead.",
  },
  {
    index: "02",
    name: "Intelligence Routing",
    summary: "Choose the right path and free-tier model before a request leaves the workspace.",
    detail: "Simple turns avoid heavy tool pipelines; complex requests escalate cleanly with transparent provider policies.",
  },
  {
    index: "03",
    name: "Context Understanding",
    summary: "Gather only the files, symbols, and thread notes that matter.",
    detail: "CodeGraph dependency ranking keeps context focused within strict budgets so reasoning stays sharp and fast.",
  },
  {
    index: "04",
    name: "Internal Tools",
    summary: "Research, planning roles, skills, and checks stay quietly inside one system.",
    detail: "Specialized capabilities activate selectively behind the scenes — no sprawling menu of disconnected pages.",
  },
  {
    index: "05",
    name: "Agent Execution",
    summary: "Draft changes, create safety checkpoints, and test against local validation.",
    detail: "Browser-local QuickJS and sandboxed preview run safely with clear boundaries and zero hidden remote shells.",
  },
  {
    index: "06",
    name: "Verified Results",
    summary: "Return concise answers, reviewable diffs, citations, and honest limits.",
    detail: "Every output clearly distinguishes confirmed checks from unverified assumptions or unavailable runtimes.",
  },
];

export function ArchitectureSection() {
  const sectionRef = useRef<HTMLElement>(null);
  const [activeIndex, setActiveIndex] = useState(0);

  const { scrollYProgress } = useScroll({
    target: sectionRef,
    offset: ["start 0.8", "end 0.45"],
  });

  const lineScale = useTransform(scrollYProgress, [0, 1], [0.08, 1]);

  return (
    <section
      ref={sectionRef}
      className="orv-arch-band"
      id="architecture"
      aria-labelledby="architecture-heading"
    >
      <div className="orv-container">
        <div className="orv-arch-header">
          <span className="orv-eyebrow is-dark">INTELLIGENCE ARCHITECTURE</span>
          <h2 id="architecture-heading">
            Complexity stays inside.
            <br />
            Clarity stays with you.
          </h2>
          <p>
            Every prompt moves through a deliberate, transparent pipeline connecting intent,
            context, selective internal tools, and verifiable output.
          </p>
        </div>

        <div className="orv-arch-layout">
          <div className="orv-arch-rail" aria-hidden="true">
            <motion.div className="orv-arch-rail-fill" style={{ scaleY: lineScale }} />
          </div>

          <ol className="orv-arch-list">
            {STAGES.map((stage, i) => {
              const isActive = i === activeIndex;
              return (
                <motion.li
                  key={stage.index}
                  className={`orv-arch-item ${isActive ? "is-active" : ""}`}
                  initial={{ opacity: 0, y: 22 }}
                  whileInView={{ opacity: 1, y: 0 }}
                  viewport={{ once: true, amount: 0.3 }}
                  transition={{
                    duration: 0.55,
                    delay: Math.min(i * 0.05, 0.25),
                    ease: [0.22, 1, 0.36, 1],
                  }}
                >
                  <button
                    type="button"
                    className="orv-arch-trigger"
                    onClick={() => setActiveIndex(i)}
                    onFocus={() => setActiveIndex(i)}
                    aria-expanded={isActive}
                  >
                    <span className="orv-arch-num">{stage.index}</span>
                    <div className="orv-arch-main">
                      <h3>{stage.name}</h3>
                      <p className="orv-arch-summary">{stage.summary}</p>
                      <p className="orv-arch-detail">{stage.detail}</p>
                    </div>
                    <span className="orv-arch-dot" aria-hidden="true" />
                  </button>
                </motion.li>
              );
            })}
          </ol>
        </div>
      </div>
    </section>
  );
}
