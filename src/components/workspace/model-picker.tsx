"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Check, Search, X, SlidersHorizontal } from "lucide-react";
import {
  OPENROUTER_FREE_MODELS,
  formatContextWindow,
  type ModelCategory,
  type ModelOption,
  type ModelPreference,
  type ModelSelectionMode,
} from "@/lib/models";
import type { Mode } from "@/lib/workspace";

const CATEGORIES: { id: "all" | ModelCategory; label: string }[] = [
  { id: "all", label: "All" },
  { id: "coding", label: "Coding" },
  { id: "reasoning", label: "Reasoning" },
  { id: "general", label: "General" },
  { id: "multimodal", label: "Vision" },
  { id: "tools", label: "Tools" },
];

const MODES: { id: ModelSelectionMode; label: string; hint: string }[] = [
  { id: "auto", label: "Auto", hint: "Best eligible model for the task" },
  { id: "free", label: "Free", hint: "Strictly zero-cost :free models" },
  { id: "manual", label: "Manual", hint: "Pin a specific model" },
];

export function ModelPickerButton({
  activeMode,
  assistantPref,
  agentPref,
  onChangePref,
}: {
  activeMode: Mode;
  assistantPref: ModelPreference;
  agentPref: ModelPreference;
  onChangePref: (target: Mode, pref: ModelPreference) => void;
}) {
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState<Mode>(activeMode);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<"all" | ModelCategory>("all");
  const [catalog, setCatalog] = useState<readonly ModelOption[]>(
    OPENROUTER_FREE_MODELS,
  );
  const [source, setSource] = useState<string>("fallback-allowlist");
  const [freeOnly, setFreeOnly] = useState(true);
  const [loading, setLoading] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);

  const currentPref = activeMode === "agent" ? agentPref : assistantPref;
  const editPref = target === "agent" ? agentPref : assistantPref;

  useEffect(() => {
    if (!open) return;
    let active = true;
    fetch("/api/models", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!active || !data) return;
        if (Array.isArray(data.models) && data.models.length > 0) {
          setCatalog(data.models);
        }
        if (typeof data.source === "string") setSource(data.source);
        if (typeof data.freeOnly === "boolean") setFreeOnly(data.freeOnly);
      })
      .catch(() => {
        /* Keep curated fallback allowlist */
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    const focusTimer = setTimeout(() => searchRef.current?.focus(), 40);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => {
      active = false;
      clearTimeout(focusTimer);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return catalog.filter((m) => {
      if (editPref.mode === "free" && !m.pricing.isFree) return false;
      if (category !== "all") {
        if (category === "coding" && !m.capabilities.coding) return false;
        if (category === "reasoning" && !m.capabilities.reasoning) return false;
        if (category === "multimodal" && !m.capabilities.vision) return false;
        if (category === "tools" && !m.capabilities.tools) return false;
        if (category === "general" && m.category !== "general") return false;
      }
      if (!q) return true;
      return (
        m.label.toLowerCase().includes(q) ||
        m.id.toLowerCase().includes(q) ||
        m.provider.toLowerCase().includes(q)
      );
    });
  }, [catalog, query, category, editPref.mode]);

  const activeModel = catalog.find((m) => m.id === currentPref.modelId);
  const triggerLabel =
    currentPref.mode === "auto"
      ? "Auto · Free"
      : currentPref.mode === "free"
        ? "Free"
        : activeModel?.shortLabel ?? "Select model";

  return (
    <>
      <button
        type="button"
        className="model-picker-trigger"
        onClick={() => {
          setTarget(activeMode);
          setLoading(true);
          setOpen(true);
        }}
        aria-haspopup="dialog"
        aria-expanded={open}
        title="Open model selector (independent Assistant & Agent preferences)"
      >
        <SlidersHorizontal size={12} aria-hidden="true" />
        <span>{triggerLabel}</span>
      </button>

      {open && (
        <div
          className="model-picker-backdrop"
          role="presentation"
          onClick={() => setOpen(false)}
        >
          <div
            className="model-picker-dialog"
            role="dialog"
            aria-modal="true"
            aria-label="Model selection"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="model-picker-header">
              <div>
                <strong>Models</strong>
                <span className="model-picker-sub">
                  {freeOnly ? "Free-only policy active" : "OpenRouter"} ·{" "}
                  {loading
                    ? "Refreshing…"
                    : source === "live-openrouter"
                      ? "Live catalog"
                      : "Verified allowlist"}
                </span>
              </div>
              <button
                type="button"
                className="iconbtn model-picker-close"
                aria-label="Close model selector"
                onClick={() => setOpen(false)}
              >
                <X size={16} />
              </button>
            </div>

            <div className="model-picker-targets" role="tablist" aria-label="Preference target">
              {(["assistant", "agent"] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  role="tab"
                  aria-selected={target === t}
                  className={`model-picker-tab ${target === t ? "active" : ""}`}
                  onClick={() => setTarget(t)}
                >
                  {t === "assistant" ? "Assistant" : "Agent"}
                </button>
              ))}
            </div>

            <div className="model-picker-modes" role="radiogroup" aria-label="Selection mode">
              {MODES.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  role="radio"
                  aria-checked={editPref.mode === m.id}
                  className={`model-picker-mode ${editPref.mode === m.id ? "active" : ""}`}
                  title={m.hint}
                  onClick={() =>
                    onChangePref(target, { ...editPref, mode: m.id })
                  }
                >
                  {m.label}
                </button>
              ))}
            </div>

            <div className="model-picker-search">
              <Search size={14} aria-hidden="true" />
              <input
                ref={searchRef}
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search by model, provider, or ID…"
                aria-label="Search models"
              />
            </div>

            <div className="model-picker-cats" role="tablist" aria-label="Capabilities">
              {CATEGORIES.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  role="tab"
                  aria-selected={category === c.id}
                  className={`model-picker-cat ${category === c.id ? "active" : ""}`}
                  onClick={() => setCategory(c.id)}
                >
                  {c.label}
                </button>
              ))}
            </div>

            <div className="model-picker-list" role="listbox" aria-label="Available models">
              {filtered.length === 0 ? (
                <p className="model-picker-empty">
                  No matching models for this filter.
                </p>
              ) : (
                filtered.map((m) => {
                  const selected =
                    editPref.modelId === m.id && editPref.mode === "manual";
                  const disabled = m.status !== "available";
                  return (
                    <button
                      key={m.id}
                      type="button"
                      role="option"
                      aria-selected={selected}
                      disabled={disabled}
                      className={`model-picker-item ${selected ? "selected" : ""}`}
                      onClick={() => {
                        onChangePref(target, { mode: "manual", modelId: m.id });
                        setOpen(false);
                      }}
                    >
                      <div className="model-picker-item-main">
                        <div className="model-picker-item-title">
                          <span>{m.label}</span>
                          {selected && <Check size={14} aria-hidden="true" />}
                        </div>
                        <div className="model-picker-item-meta">
                          <span>{m.provider}</span>
                          <span>{formatContextWindow(m.contextLimit)} ctx</span>
                          <span>
                            {m.pricing.isFree
                              ? "Free"
                              : m.pricing.promptPerMillion >= 0
                                ? `$${m.pricing.promptPerMillion}/1M`
                                : "Pricing n/a"}
                          </span>
                          {m.status !== "available" && (
                            <span className="model-status-flag">{m.status}</span>
                          )}
                        </div>
                        <div className="model-picker-caps">
                          {m.capabilities.coding && <span>Code</span>}
                          {m.capabilities.reasoning && <span>Reason</span>}
                          {m.capabilities.vision && <span>Vision</span>}
                          {m.capabilities.tools && <span>Tools</span>}
                        </div>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
