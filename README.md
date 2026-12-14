# CWV Forensic Audit Suite

Automated, deterministic **Core Web Vitals (LCP, INP, CLS, FCP, TTFB) forensic audit suite** with zero external LLM dependencies, created and maintained by **José SEO Ayres** ([maciota.com.br](https://maciota.com.br) · `maciotaseo@gmail.com`).

## Why a "Forensic Audit Suite"?
Unlike tools that only surface aggregated scores, this suite combines **official field data (CrUX API + 40-week CrUX History)** with **instrumented lab telemetry via Chrome DevTools Protocol (CDP)**, delivering reproducible evidence for both **C-Level stakeholders** and **Engineering teams**.

## Key Features
- **PSI / Lighthouse-Aligned Emulation:**
  - **Mobile:** Motorola Moto G Power (`412×823`, DPR `1.75`, real touch input), **applied Slow 4G** (`562.5 ms` RTT, `1,474.56 kbps` down / `675 kbps` up), and **4x / 6x calibrated CPU throttling** via host `benchmarkIndex`.
  - **Desktop:** PSI profile (`1350×940`, 1x CPU) + mid-tier **Intel Core i5-10400** stress profile under Slow 4G.
- **Measurement Rigor (W3C / CrUX / `nucliweb/webperf-snippets`):**
  - `TTFB` subtracting `activationStart`.
  - `CLS` via official **Session Windows** (gap ≤ 1s, max window ≤ 5s, excluding `hadRecentInput`) with full-page progressive scrolling.
  - `LCP` broken down into 4 subparts + explicit **TAO/CORS** (`Timing-Allow-Origin`) restriction flags.
  - Forensic `INP` (`durationThreshold: 16 ms`) with **Long Animation Frames (LoAF)**, exact HTML element, CSS selector, `(X, Y)` coordinates, **pixel height from top**, CDP `DOMDebugger.getEventListeners`, and preventive flagging starting at **`>= 100 ms`**.
- **Interaction Script + Navigation Guard:**
  - Exercises post-load availability, LGPD consent, navigation menu (open/submenu/close), floating chat (including iframes), video, search (typing + submit), accordions, e-commerce (cart/ZIP/shipping), 5 body links, and an exploratory scan of up to **30 interactive elements across the first two folds**.
  - Intercepts document navigations (`HTTP 204`) so full INP is recorded without leaving the audited URL.
- **Deliverables:**
  - Two-layer **DOCX report** (Executive C-Level + Technical Storytelling).
  - **C-Level Slide Deck** (transparent 2x PNGs ready to drop into agency templates).
  - **Visual Cards** inspired by `corewebvitals.io` & `cruxvis.withgoogle.com` + offline HTML Dashboard.
  - **7 dated CSVs** (UTF-8 with BOM) + cumulative historical evolution CSV.
  - **Jira Tickets** (Markdown & CSV) + **Chrome DevTools Kit** (`.trace.json.gz`, `.recorder.json`, JS snippets, and native DevTools AI Assistance prompts).

## Quick Start
```powershell
npm install
copy .env.example .env   # Add your CRUX_API_KEY
npm run audit            # Interactive mode (just paste your URLs)
```

## Credits, References & Acknowledgements
This project is built with gratitude on top of the open web performance community's work:
- [`googlechrome/web-vitals`](https://github.com/googlechrome/web-vitals) (Apache-2.0) — official CWV measurement and attribution library.
- [`nucliweb/webperf-snippets`](https://github.com/nucliweb/webperf-snippets) (MIT) — inspiration and measurement rigor for WebPerf, TAO/CORS, fonts, images, and CLS.
- [`@paulirish/trace_engine`](https://www.npmjs.com/package/@paulirish/trace_engine) (BSD-3-Clause) — official Chrome DevTools Performance trace engine.
- [`third-party-web`](https://github.com/patrickhulce/third-party-web) (Apache-2.0) — third-party script entity attribution.
