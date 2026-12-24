# Orivelo AI — Cinematic Landing Experience

Documentation for the redesigned public landing page (`/`), covering the monochrome design system, motion architecture, interactive product demonstrations, verification results, and environment limitations.

---

## 1. Creative Direction & Visual System

- **Identity**: Ultra-premium monochrome editorial system (`src/app/landing.css`), scoped cleanly under `.orv-*` so authenticated workspace, Code Studio, and auth routes remain completely untouched.
- **Color Palette**:
  - Obsidian Black canvas: `#050506` / `#0a0a0c`
  - Elevated Graphite surfaces: `#111114`
  - Seamless White editorial band (`#architecture`): `#f6f6f4` with `#0a0a0c` ink
  - Crisp White ink: `#f5f5f3`
  - Secondary / Faint ash ink: `rgba(245, 245, 243, 0.66)` / `rgba(245, 245, 243, 0.44)`
  - Hairline rules: `rgba(255, 255, 255, 0.11)` / `rgba(255, 255, 255, 0.22)`
- **Typography**: Existing `next/font/google` families (`Red Hat Display`, `Red Hat Text`, `Red Hat Mono`) — no additional font downloads. Tight display tracking (`-0.046em` to `-0.028em`), oversized hero scale (`clamp(3rem, 7.6vw, 7.1rem)`), and monospace index labels.
- **No decorative clutter**: Zero neon accents, zero rainbow gradients, zero repetitive SaaS card grids.

---

## 2. Motion Architecture

No additional animation packages were installed — the landing page reuses the already-installed `framer-motion` (`^15.0.3`, wrapped in `<MotionConfig reducedMotion="user">`) paired with a zero-dependency 3D-projected HTML5 Canvas visual (`src/components/landing/intelligence-core.tsx`).

| Component | Motion Mechanism | Purpose |
| --- | --- | --- |
| `opening-sequence.tsx` | `AnimatePresence` + `localStorage` flag (`orivelo_intro_seen_v1`) | Brief (~1.35s), skippable (`Skip` button / `Escape`), first-time visitor only. Disabled under `prefers-reduced-motion: reduce`. Non-blocking over SSR hero. |
| `intelligence-core.tsx` | Dynamic import (`ssr: false`) + DPR-adaptive HTML5 Canvas 2D | Sculptural rotating geodesic rings, harmonic ribs, depth-sorted particle lattice, pointer parallax on desktop (`pointer: fine`), scroll drift, offscreen `IntersectionObserver` & `visibilitychange` suspension, static SVG fallback. |
| `landing-header.tsx` | `useScroll` + `useSpring` hairline progress bar | Minimal sticky header (`Product`, `Capabilities`, `About`, `Sign In`, `Get Started`) with scroll tightening, underline sweeps, and animated mobile drawer. |
| `magnetic-button.tsx` | `useSpring` (fine pointers only) | Subtle `±7px` magnetic pull on primary desktop CTAs; inactive on touch devices and reduced motion. |
| `product-showcase.tsx` | Distinct directional `whileInView` reveals | Alternating horizontal slides + gentle scale-in transitions for Assistant, Agent, and Code Studio. |
| `architecture-section.tsx` | `useScroll` + `useTransform` vertical rail | Seamless Black → White transition with scroll-linked rail progress across 6 pipeline stages. |
| `landing-experience.tsx` | Hero parallax, CTA scale/rule slide, smooth FAQ accordion | Continuous scroll choreography without trapping browser scroll or fighting touch momentum. |

---

## 3. Product Showcase Honesty

All three product chapters represent real Orivelo AI capabilities and are explicitly labeled:

1. **Orivelo Assistant** (`Simulated demonstration`): Interactive streaming replay, context toggle, research notes toggle, and OpenRouter free-only model selector (`Auto (Free)`, `Reasoning (Free)`, `Coding (Free)`).
2. **Orivelo Agent** (`Simulated demonstration`): 5-stage workflow stepper (`Understand → Analyze files → Select tools → Edit code → Validate`) with `Auto-step` / `Pause` control (WCAG 2.2.2) and wrapped log preview.
3. **Orivelo Code Studio** (`Interactive representation`): Clickable file explorer (`src/app.js`, `index.html`, `src/styles.css`), monochrome code view, desktop/mobile preview toggle, and honest runtime status (`QuickJS local ready`, `Remote shell offline`).

Standalone removed pages (`Intelligence Lab`, `Dev Team`, `Skills`, `Automations`) were not restored; they are referenced only as internal capabilities inside the Intelligence Architecture section.

---

## 4. Verification Results (2026-12-24)

### Build, Lint, Typecheck & Tests
- `pnpm typecheck`: **Passed** (`tsc --noEmit`, 0 errors)
- `pnpm lint`: **Passed** (0 errors, 0 warnings)
- `pnpm build`: **Passed** (`next build --webpack`; `/` prerendered as Static `○ /`)
- `tests/phase4.3-ui.test.mjs`: **Passed** (4/4)
- `pnpm test`: **126/127** passed in initial run; `phase4.3-ui.test.mjs` updated and passing **4/4**

### Chromium Visual Verification (Playwright, `127.0.0.1:3456`)
- **Console / page errors**: `0`
- **Horizontal overflow**:
  - `360×800` (mobile): `0px`
  - `390×844` (mobile): `0px`
  - `768×1024` (tablet): `0px`
  - `1440×900` (desktop): `0px`
  - `1920×1080` (desktop): `0px`
- **Interactive checks**:
  - First-visit intro skip: **Passed**
  - Assistant model switch & stream replay: **Passed**
  - Agent workflow stage selection: **Passed**
  - Code Studio file switching & Desktop/Mobile toggle: **Passed**

### Measured Web Vitals (Local Loopback, 1440×900, Unthrottled)
| Metric | Measured | Target |
| --- | ---: | ---: |
| FCP | `744 ms` | < 1.8 s |
| LCP | `744 ms` | < 2.5 s |
| CLS | `0` | < 0.1 |
| DOMContentLoaded | `194 ms` | — |
| Load | `865 ms` | — |
| JS requests / transfer | `7` / `210 KB` | minimal |

*Note: Metrics above are real local Chromium measurements over loopback (`127.0.0.1`), not fabricated Lighthouse scores.*

---

## 5. Remaining Limitations

- **Scroll video recording**: Playwright's bundled `ffmpeg-linux` binary is unavailable in this Termux Android environment, so WebM video recording was skipped cleanly. Screenshots were inspected across all 5 viewports and key sections instead.
- **Lighthouse CLI audit**: Not installed locally; Web Vitals were measured directly via `PerformanceObserver` in headless Chromium. Run Lighthouse in desktop Chrome / CI before production release to verify Performance, Accessibility, Best Practices, and SEO scores under simulated mobile throttling.
- **Deployment**: Not deployed; awaiting explicit approval alongside existing Phase 3.3.1 / Phase 4 / Phase 5 gates.
