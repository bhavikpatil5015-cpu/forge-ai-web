"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, Info, Search, X } from "lucide-react";
import {
  OPENROUTER_FREE_MODELS,
  formatContextWindow,
  type ModelOption,
  type ModelPreference,
} from "@/lib/models";
import type { Mode } from "@/lib/workspace";

function providerGlyph(provider: string): string {
  const clean = provider.replace(/[^a-z0-9]/gi, "");
  return (clean[0] ?? "M").toUpperCase();
}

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
  const [query, setQuery] = useState("");
  const [infoId, setInfoId] = useState<string | null>(null);
  const [catalog, setCatalog] = useState<readonly ModelOption[]>(
    OPENROUTER_FREE_MODELS,
  );
  const searchRef = useRef<HTMLInputElement>(null);

  const currentPref = activeMode === "agent" ? agentPref : assistantPref;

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
      })
      .catch(() => {
        /* Keep verified fallback allowlist */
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
      if (!q) return true;
      return (
        m.label.toLowerCase().includes(q) ||
        m.shortLabel.toLowerCase().includes(q) ||
        m.provider.toLowerCase().includes(q) ||
        m.id.toLowerCase().includes(q)
      );
    });
  }, [catalog, query]);

  const selectedModel = catalog.find((m) => m.id === currentPref.modelId);
  const isAuto = currentPref.mode !== "manual";
  const triggerLabel = isAuto
    ? "Auto"
    : selectedModel?.shortLabel ?? "Model";

  function close() {
    setOpen(false);
    setInfoId(null);
  }

  return (
    <>
      <button
        type="button"
        className="cmp-model-btn"
        onClick={() => {
          setQuery("");
          setInfoId(null);
          setOpen(true);
        }}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`Select model (current: ${triggerLabel})`}
      >
        <span className="cmp-model-label">{triggerLabel}</span>
        <ChevronDown size={12} strokeWidth={2} aria-hidden="true" />
      </button>

      {open && (
        <div
          className="ms-backdrop"
          role="presentation"
          onClick={close}
        >
          <div
            className="ms-sheet"
            role="dialog"
            aria-modal="true"
            aria-label="Select model"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="ms-header">
              <span className="ms-title">Select model</span>
              <button
                type="button"
                className="ms-close"
                aria-label="Close model menu"
                onClick={close}
              >
                <X size={15} />
              </button>
            </div>

            <div className="ms-search">
              <Search size={13} aria-hidden="true" />
              <input
                ref={searchRef}
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search models"
                aria-label="Search models"
              />
            </div>

            <div className="ms-list" role="listbox" aria-label="Models">
              {!query.trim() && (
                <>
                  <button
                    type="button"
                    role="option"
                    aria-selected={isAuto}
                    className={`ms-row ${isAuto ? "selected" : ""}`}
                    onClick={() => {
                      onChangePref(activeMode, {
                        ...currentPref,
                        mode: "auto",
                      });
                      close();
                    }}
                  >
                    <span className="ms-glyph" aria-hidden="true">
                      A
                    </span>
                    <span className="ms-name">Auto</span>
                    <span className="ms-meta">Free</span>
                    {isAuto && (
                      <Check size={14} className="ms-check" aria-hidden="true" />
                    )}
                  </button>
                  <div className="ms-sep" role="separator" />
                </>
              )}

              {filtered.length === 0 ? (
                <p className="ms-empty">No matching models</p>
              ) : (
                filtered.map((m) => {
                  const selected = !isAuto && currentPref.modelId === m.id;
                  const unavailable = m.status !== "available";
                  const showInfo = infoId === m.id;
                  return (
                    <div key={m.id} className="ms-item">
                      <div className={`ms-row-wrap ${selected ? "selected" : ""}`}>
                        <button
                          type="button"
                          role="option"
                          aria-selected={selected}
                          disabled={unavailable}
                          className="ms-row-btn"
                          onClick={() => {
                            onChangePref(activeMode, {
                              mode: "manual",
                              modelId: m.id,
                            });
                            close();
                          }}
                        >
                          <span className="ms-glyph" aria-hidden="true">
                            {providerGlyph(m.provider)}
                          </span>
                          <span className="ms-name">{m.shortLabel}</span>
                          {m.pricing.isFree && (
                            <span className="ms-meta">Free</span>
                          )}
                          {selected && (
                            <Check
                              size={14}
                              className="ms-check"
                              aria-hidden="true"
                            />
                          )}
                        </button>
                        <button
                          type="button"
                          className="ms-info-btn"
                          aria-label={`Details for ${m.label}`}
                          aria-expanded={showInfo}
                          onClick={() =>
                            setInfoId(showInfo ? null : m.id)
                          }
                        >
                          <Info size={13} />
                        </button>
                      </div>
                      {showInfo && (
                        <div className="ms-detail">
                          <span>{m.provider}</span>
                          <span>{formatContextWindow(m.contextLimit)} ctx</span>
                          <span>
                            {m.pricing.isFree
                              ? "Free"
                              : m.pricing.promptPerMillion >= 0
                                ? `$${m.pricing.promptPerMillion}/1M`
                                : "Pricing n/a"}
                          </span>
                          {unavailable && <span>{m.status}</span>}
                        </div>
                      )}
                    </div>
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
