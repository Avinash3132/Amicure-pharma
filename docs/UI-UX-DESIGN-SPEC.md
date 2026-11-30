# Amicure Pharma — UI/UX Design Specification

**Document status:** Single source of truth for all frontend implementation
**Version:** 1.0
**Date:** 2026-11-29
**Applies to:** Every user-facing surface of the platform — Customer interface, Delivery Personnel (Rider) interface, Pharmacy Console, Pharmacist review, and Administrator dashboard.

> **Binding rule.** This document is the single source of truth for the frontend. No user-role interface may deviate from it. The Customer, Rider, Pharmacy Console, Pharmacist, and Admin interfaces must be visually and functionally interchangeable at the design-system level: identical tokens, identical components, identical spacing, identical motion, identical accessibility behaviour. Only the *content* and the *navigation graph* change per role — never the look, feel, or interaction rules. See [§13 Governance](#13-governance-and-forbidden-variations).

---

## Table of contents

1. [Purpose and scope](#1-purpose-and-scope)
2. [Source-of-truth hierarchy](#2-source-of-truth-hierarchy)
3. [Brand identity](#3-brand-identity)
4. [Design tokens](#4-design-tokens)
   - 4.1 [Colour](#41-colour)
   - 4.2 [Typography](#42-typography)
   - 4.3 [Spacing](#43-spacing)
   - 4.4 [Radius and shape](#44-radius-and-shape)
   - 4.5 [Elevation and depth](#45-elevation-and-depth)
   - 4.6 [Motion](#46-motion)
   - 4.7 [Z-index scale](#47-z-index-scale)
   - 4.8 [Iconography](#48-iconography)
5. [Layout system](#5-layout-system)
6. [Component library](#6-component-library)
7. [Interactive element states](#7-interactive-element-states)
8. [Data display and formatting rules](#8-data-display-and-formatting-rules)
9. [Accessibility requirements](#9-accessibility-requirements)
10. [Responsive behaviour](#10-responsive-behaviour)
11. [Content and copy guidelines](#11-content-and-copy-guidelines)
12. [Role interface parity matrix](#12-role-interface-parity-matrix)
13. [Governance and forbidden variations](#13-governance-and-forbidden-variations)
14. [Appendix A — Canonical CSS variables](#appendix-a--canonical-css-variables)
15. [Appendix B — Token → implementation map](#appendix-b--token--implementation-map)

---

## 1. Purpose and scope

Amicure Pharma is a multi-role pharmacy delivery platform. This specification defines the complete visual and interaction language shared by every role:

| # | Role interface | Primary device | Navigation shell |
| --- | --- | --- | --- |
| 1 | **Customer** — search, cart, prescription upload, checkout, order tracking, profile | Mobile first (360 px baseline) | Bottom tab bar |
| 2 | **Delivery Personnel (Rider)** — assigned deliveries, pickup, drop, COD collection | Mobile first (360 px baseline) | Bottom tab bar |
| 3 | **Pharmacy Console** — order queue, pack/dispatch, inventory | Tablet and desktop | Sidebar |
| 4 | **Pharmacist** — prescription review queue, approval/rejection | Tablet and desktop | Sidebar |
| 5 | **Administrator** — dashboard, partners, catalogue, orders, audit logs | Desktop | Sidebar |

**In scope:** colour, typography, spacing, shape, depth, motion, z-index, iconography, layout, the full component library, interactive states, data formatting, accessibility, responsive rules, copy rules, brand identity, and role-parity governance.

**Out of scope:** backend/API contracts (see `docs/API.md`), security decisions (see `docs/DECISIONS.md`, `docs/ASVS-L2-ASSESSMENT.md`), and business process logic (see `docs/PRD-SIGNOFF.md`).

---

## 2. Source-of-truth hierarchy

When any two sources disagree, the higher source wins:

1. **This document** — the design contract.
2. [`client/src/index.css`](../client/src/index.css) — the token definitions and component classes (`:root`, `.dark`, `@layer components`).
3. [`client/tailwind.config.cjs`](../client/tailwind.config.cjs) — the Tailwind mapping of tokens, fonts, radii, keyframes.
4. [`docs/DECISIONS.md`](../docs/DECISIONS.md) — the recorded rationale for tokens (see the *Design tokens* section).

Any change to a token, component, or rule in this document must be mirrored in the code in the same change set, and vice versa. A change to one without the other is a defect.

---

## 3. Brand identity

### 3.1 Identity elements

| Element | Value |
| --- | --- |
| Display name | **Amicure Pharma** |
| Wordmark | "**Amicure**" (heading font, bold, `foreground`) stacked above "**PHARMA**" (uppercase, letterspaced, `muted-foreground`) |
| Tagline | "Your trusted pharmacy, at your door" |
| Slug | `amicure-pharma` |
| Env prefix | `AMICURE_` |
| Logo asset | `client/public/brand/logo.png` (transparent PNG mark) |

### 3.2 Logo rules

- The logo **must** be rendered exclusively through the shared [`BrandLogo`](../client/src/components/BrandLogo.tsx) component. Raw `<img src="/brand/logo.png">` usage anywhere else is forbidden.
- Sizes: `sm` (28 px icon), `md` (36 px), `lg` (48 px), `xl` (64 px). `md` is the default.
- Variants: `full` (icon + wordmark) and `mark` (icon only).
- Theme adaptivity is handled inside the component: the mark keeps its dark-green tone in light mode and is inverted to white in dark mode via the `.brand-logo-img` / `.dark .brand-logo-img` filter rules.
- A soft theme-aware halo (`.hero-logo-halo`) is available behind the mark for hero/spotlight placements via the `glow` prop.
- Clear space: minimum 0.5× the mark's width on all sides. Never recolour, rotate, distort, outline, or add effects to the mark.

### 3.3 Naming guard

The retired names **Mediharbor / MediHarbor / MedAlly** must never appear in any shipped source, data, or configuration. This is enforced by `npm run check-brand` (`scripts/check-brand.mjs`) in CI. The guard also blocks leaked private keys and AWS access keys.

### 3.4 Brand tone

Premium, calm, trustworthy, clinical-but-warm. Two themes only: a warm-cream-and-forest-green light theme and a deep-forest dark theme. No third accent hue, no role-tinted palette, no seasonal reskins.

---

## 4. Design tokens

Tokens are authored as **HSL channel triplets** in `:root` and `.dark`, consumed by Tailwind as `hsl(var(--token))`. This is the only permitted way to express colour in components — never hardcode a hex value in a component.

### 4.1 Colour

#### 4.1.1 Semantic palette

| Token | Light (hex) | Light (HSL) | Dark (hex) | Dark (HSL) | Role |
| --- | --- | --- | --- | --- | --- |
| `background` | `#F7F5E8` | `55 27% 95%` | `#0E2418` | `152 38% 8%` | Page canvas |
| `surface` | `#FFFFFF` | `0 0% 100%` | `#16341F` | `152 37% 15%` | Cards, sheets, tables, sidebar |
| `foreground` | `#22332B` | `152 20% 17%` | `#EAF2EC` | `128 30% 93%` | Primary body text |
| `card` | `#FFFFFF` | `0 0% 100%` | `#16341F` | `152 37% 15%` | Card background |
| `card-foreground` | `#22332B` | `152 20% 17%` | `#EAF2EC` | `128 30% 93%` | Text on card |
| `primary` | `#1B5E3B` | `152 54% 23%` | `#7FB98A` | `133 26% 62%` | Buttons, links, active state, focus ring |
| `primary-foreground` | `#FFFFFF` | `0 0% 100%` | `#0E2418` | `152 38% 8%` | Text/icon on primary |
| `secondary` | `#4E9A51` | `123 33% 46%` | `#4E7A58` | `133 22% 40%` | Icons, fills, progress (never body text) |
| `secondary-foreground` | `#FFFFFF` | `0 0% 100%` | `#EAF2EC` | `128 30% 93%` | Text on secondary |
| `accent` | `#A8C6A2` | `123 24% 71%` | `#4E7A58` | `133 22% 40%` | Subtle fills, selected rows, borders |
| `accent-foreground` | `#22332B` | `152 20% 17%` | `#EAF2EC` | `128 30% 93%` | Text on accent |
| `muted` | `#EDEADF` *(derived)* | `55 20% 90%` | `#21392A` *(derived)* | `152 30% 18%` | Disabled fills, hover wash, skeletons |
| `muted-foreground` | `#53665B` | `152 11% 37%` | `#A7BDAE` | `128 14% 69%` | Secondary text, placeholders, captions |
| `border` | `#D9D6BF` | `46 20% 81%` | `#2B4C37` | `152 29% 24%` | Dividers, input borders |
| `input` | `#D9D6BF` | `46 20% 81%` | `#2B4C37` | `152 29% 24%` | Form-control borders |
| `ring` | `#1B5E3B` | `152 54% 23%` | `#7FB98A` | `133 26% 62%` | Focus ring (matches primary) |
| `danger` | `#B3261E` | `4 69% 40%` | `#F2A097` | `3 80% 77%` | Errors, destructive actions |
| `danger-foreground` | `#FFFFFF` | `0 0% 100%` | `#0E2418` | `152 38% 8%` | Text on danger |
| `warning` | `#8A5A00` | `35 100% 27%` | `#E8BE6A` | `43 76% 67%` | Rx badges, cautions |
| `warning-foreground` | `#FFFFFF` | `0 0% 100%` | `#0E2418` | `152 38% 8%` | Text on warning |

#### 4.1.2 Contrast rules (non-negotiable)

- Body text (`foreground`) on `background` and on `surface` passes **WCAG AA** for normal text in both themes.
- Light `secondary` (#4E9A51) sits at roughly 3.2:1 on cream and ~3.5:1 against white: **never** use it for body text or small button labels. It is for icons, fills, progress bars, and large text only.
- Dark `accent` (#4E7A58) is roughly 3.3:1 on the dark canvas: **borders, icons, and fills only**, never text.
- Buttons use `primary`. Status must always be conveyed by **colour + icon + text**, never colour alone.
- Never place `primary` text on `primary` fills, and never reduce opacity on text to fake a colour.

#### 4.1.3 Aura/gradient palette (brand atmosphere only)

Reserved for the login shell and hero panels: `--aura-1…4` (light: primary→secondary→accent→warm; dark: deep-forest ramp). These are decorative and must never be used to convey information.

#### 4.1.4 Theme modes

- `light`, `dark`, and `system` are supported. The `system` option resolves via `prefers-color-scheme`.
- Theme is persisted (`amicure_theme`) and applied as a `light`/`dark` class on `<html>`.
- Both themes are **first-class and mandatory**: every component must be verified in light and dark before merge. "Ships in light only" is a defect.

### 4.2 Typography

| Family | Token | Usage |
| --- | --- | --- |
| **IBM Plex Sans** | `font-sans` (default) | All UI text, body copy, labels, buttons, tables |
| **Bricolage Grotesque** | `font-heading` | `h1`, `h2`, `h3`, headings, wordmark, display numerals |
| **IBM Plex Mono** | `font-mono` | Code, OTP entry, IDs, tabular technical values |

**Type scale** (px): `12, 14, 16, 18, 20, 24, 30`. Map to Tailwind `text-xs / text-sm / text-base / text-lg / text-xl / text-2xl / text-3xl`.

**Weight ladder:** `400` body, `500` medium (nav, labels), `600` semibold (buttons, emphasis), `700` bold (headings, wordmark).

**Rules:**

- Form inputs render at **≥ 16 px** to prevent iOS zoom-on-focus.
- Prices, quantities, counters, and any aligned numeric column use **tabular numerals** (`.tabular-nums` / `font-variant-numeric: tabular-nums`).
- Line height: `1.5` body, `1.2` headings, `1.15` display/hero.
- Headings get `font-heading` automatically via the base layer (`h1, h2, h3 { @apply font-heading }`).
- Never use more than two weights within one component. Never use the heading face for long-form body copy.
- Letter-spacing: `tracking-widest` only for the uppercase "PHARMA" wordmark line and small overline labels. Body text stays at default tracking.

### 4.3 Spacing

- **Base unit:** 4 px. All margins, padding, and gaps are multiples of 4 px, expressed with the Tailwind spacing scale (`1 = 4px`, `2 = 8px`, `3 = 12px`, `4 = 16px`, `5 = 20px`, `6 = 24px`, `8 = 32px`, `10 = 40px`, `12 = 48px`, `16 = 64px`).
- **Component internal padding:** compact `px-3 py-2` (chips, ghost nav), standard `px-4 py-3` (inputs, list rows), comfortable `px-5 py-3` (buttons), spacious `px-5 py-5` (panel headers).
- **Stack rhythm:** `space-y-1` (tight, nav items), `space-y-2` (form groups), `space-y-4` (card sections), `space-y-6` (page sections).
- **Inline gap:** `gap-2` (icon + label), `gap-3` (list rows, form controls), `gap-4`/`gap-6` (grid gutters).
- **Page padding:** `p-3 sm:p-4 lg:p-6` for the console main region; `px-4 sm:px-6 lg:px-8` for the customer header and content gutters.
- **Vertical rhythm between sections:** 24–32 px on mobile, 32–48 px on desktop. Never invent one-off values; snap to the 4 px grid.

### 4.4 Radius and shape

| Token | Value | Usage |
| --- | --- | --- |
| `rounded-card` / `rounded-lg` | **16 px** | Cards, panels, sheets, modals |
| `rounded-button` / `rounded-md` | **12 px** | Buttons |
| `rounded-input` / `rounded-md` | **12 px** | Inputs, selects, textareas |
| `rounded-sm` | **8 px** | Chips, small tags |
| `rounded-full` | **9999 px** | Badges, pills, avatars, icon buttons, OTP-adjacent pills, nav indicator |

Rule: cards are 16 px, controls are 12 px. Never mix radii within one surface. Never use a square (0 px) corner on a tappable element.

### 4.5 Elevation and depth

- **Light theme:** depth = a hairline `border` **plus** a soft, coloured shadow. Canonical shadows:
  - Card/panel: `0 28px 70px -32px hsl(var(--foreground) / 0.24)` (`.login-panel`).
  - Hero panel: `0 28px 72px -28px hsl(152 54% 23% / 0.34)` plus a top inner highlight (`.hero-panel`).
  - Bottom bar: `0 -8px 24px rgba(20,40,28,0.06)`.
- **Dark theme:** depth = borders only; shadows soften and darken (`0 30px 70px -30px rgba(0,0,0,0.7)`). Do not rely on shadow alone to separate surfaces in dark mode.
- **Elevation ladder:** canvas (0) → card (1) → popover/table sticky header (2) → modal/sheet (3) → toast (4). Each step increases shadow strength and/or a border, never both colour and scale.
- Glassmorphism is the house style for floating surfaces: `.glass-card` = `bg-surface/80 backdrop-blur-xl border border-border/50 rounded-card shadow-lg`. The sticky customer header and bottom bar use `bg-background/90` / `bg-surface/95` with `backdrop-blur-xl`.

### 4.6 Motion

| Token | Duration | Easing | Usage |
| --- | --- | --- | --- |
| `duration-150` | 150 ms | `ease-out` | Micro-interactions: button hover/active, input focus, OTP pop |
| `duration-200` | 200 ms | `ease-out` | Tab/indicator colour transitions |
| `duration-300` | 300 ms | `ease-in-out` | Sidebar slide, layout shifts |
| `animate-fade-in` | 400 ms | `ease-out` | Page enter |
| `animate-slide-up` | 500 ms | `cubic-bezier(0.16,1,0.3,1)` | List/section entrance |
| `animate-slide-in-right` | 400 ms | `ease-out` | Sheet/drawer entrance |
| `animate-bounce-in` | 500 ms | `cubic-bezier(0.16,1,0.3,1)` | Success affirmations |
| `animate-shimmer` | 2000 ms | `linear` ∞ | Skeletons |
| `animate-spin-slow` / `animate-spin` | 2000 ms | `linear` ∞ | Loaders |
| `aura-slow / aura-mid / aura-fast` | 6–10 s | `ease-in-out` ∞ | Decorative hero/aura drift only |
| `otp-pop` | 150 ms | `ease-in-out` | OTP digit fill |

**Rules:**

- Press feedback is `active:scale-[0.98]` on buttons; never scale by more than 2%.
- Entrance animations must be non-blocking and must not shift layout (transform/opacity only — no `height`/`margin` animation).
- **`prefers-reduced-motion: reduce` is honoured globally**: all animation and transition durations collapse to `0.01 ms` with a single iteration. Any new animated component inherits this automatically; do not override it.
- Never animate purely decorative aura elements in a way that competes with content for attention.

### 4.7 Z-index scale

| Layer | z-index | Examples |
| --- | --- | --- |
| Base content | `0` | Page content |
| Sticky in-content | `20` | Table sticky header |
| App header / top bar | `30` | Customer header (`z-30`), console top bar |
| Scrim / bottom navigation | `40` | Mobile sidebar scrim (`z-40`), bottom tab bar (`z-40`) |
| Drawer / modal / sheet | `50` | Mobile sidebar panel (`z-50`) |
| Toast / banner | `60` | Transient notifications |

Never use an ad-hoc value outside this scale.

### 4.8 Iconography

- **Stroke style:** 2 px stroke, round caps and joins, 24×24 viewBox, `currentColor` — matching the inline SVG set used across layouts (and Lucide where imported).
- **Sizes:** `16` inline with small text, `20` in navigation and buttons, `24` in the bottom tab bar and prominent actions.
- **Active-state colour:** icons inherit text colour; in the bottom nav the active icon stroke is `hsl(var(--primary))`.
- Icons are **decorative by default**: when they sit next to a visible text label, set `aria-hidden="true"`. When an icon is the only content of an interactive control, the control requires an `aria-label`.
- Never use emoji as icons. Never mix icon families within one surface.

---

## 5. Layout system

### 5.1 Containers and grids

- Content max width: `max-w-7xl` (1280 px) for customer views; `max-w-4xl` for centred nav/cart content; consoles fill their shell with internal padding.
- Grids: 12-column mental model collapsed to Tailwind `grid` with `gap-4`/`gap-6`; card grids use `grid-cols-1 sm:grid-cols-2 lg:grid-cols-3`.
- Every console main region uses `id="console-main-content"` with `min-w-0` to keep wide tables from blowing out the shell; horizontal scroll lives only inside `overflow-x-auto` wrappers.

### 5.2 Breakpoints

| Token | Min width | Intent |
| --- | --- | --- |
| (base) | 0 | Mobile first; customer baselines at **360 px** |
| `sm` | 640 px | Large phones, two-up grids |
| `md` | 768 px | Small tablets; consoles usable |
| `lg` | 1024 px | Desktop; console sidebar appears, bottom nav hides |
| `xl` | 1280 px | Wide desktop |
| `2xl` | 1536 px | Ultra-wide |

Rules: design mobile-first; add complexity upward. Tables switch from card/list to table layout at `lg`. The customer bottom nav and the desktop sidebar switch at `lg` (sidebar is `hidden lg:flex`, bottom nav is mobile-only). Content gutters step `px-4 → sm:px-6 → lg:px-8`.

### 5.3 Navigation shells (one visual language, two shapes)

Two shell shapes exist, and **both look identical in typography, colour, spacing, radius, iconography, and states**:

**A. Bottom tab bar (Customer, Rider)** — [`CustomerLayout`](../client/src/layouts/CustomerLayout.tsx)

- Fixed at bottom, `bg-surface/95 backdrop-blur-xl`, top hairline `border-border/70`, upward shadow, `pb-[env(safe-area-inset-bottom)]`.
- Items: icon (24 px) over a `text-[10px] font-medium` label; active tab gets `text-primary` plus a `bg-primary/12` rounded pill behind the icon; inactive is `text-muted-foreground hover:text-foreground`.
- Each item meets the 44 px touch target (`.touch-target`). Cart carries a `bg-danger` count badge (capped at "9+").
- Scroll-reveal: the bar reveals at the bottom of the scroll region and hides otherwise.

**B. Sidebar + content (Pharmacy, Pharmacist, Admin, and Rider on wide viewports)** — [`ConsoleLayout`](../client/src/layouts/ConsoleLayout.tsx)

- Fixed `w-64` sidebar, `bg-surface`, right hairline `border-border`, logo block at top, nav in the middle, theme toggle + logout + user chip pinned at bottom.
- Nav item: `px-3 py-2.5 rounded-button text-sm font-medium`; active = `bg-primary/10 text-primary`; idle = `text-muted-foreground hover:bg-muted hover:text-foreground`.
- Collapses at `< lg`: a top bar with a hamburger plus the `sm` logo, and an overlay drawer (`bg-black/50 backdrop-blur-sm` scrim at `z-40`, panel at `z-50`) that slides in via `transition-transform duration-300`.

Both shells must present the same theme toggle, the same brand lockup, and the same state styling. A rider using the console shell sees exactly the same chrome as an admin.

---

## 6. Component library

Every component below is defined once and reused across **all** roles. Role-specific instances change data and labels only. Canonical CSS classes live in [`client/src/index.css`](../client/src/index.css) under `@layer components` / `@layer utilities`.

### 6.1 Buttons

| Variant | Class | Definition |
| --- | --- | --- |
| Primary | `.btn-primary` | `bg-primary text-primary-foreground rounded-button px-5 py-3 text-sm font-semibold`, hover `opacity-90`, active `scale-[0.98]` |
| Secondary | `.btn-secondary` | `bg-secondary/10 text-primary border border-secondary/30 rounded-button px-5 py-3`, hover `bg-secondary/20` |
| Ghost | `.btn-ghost` | `text-muted-foreground px-4 py-2 rounded-button`, hover `bg-muted text-foreground` |
| Destructive | `.btn-ghost` + `text-danger hover:bg-danger/10` | Used for logout, reject, suspend |
| Icon button | ghost + `.touch-target` + circular border (`inline-flex h-10 w-10 rounded-full border border-border bg-surface`) | Theme toggle, header actions |

Shared: `inline-flex items-center justify-center gap-2`, `font-semibold text-sm`, `transition-all duration-150 ease-out`, focus-visible ring, `disabled:opacity-50 disabled:cursor-not-allowed disabled:pointer-events-none`.

Label rule: the button label names the action ("Place order", "Approve prescription") and the matching toast repeats the same verb.

### 6.2 Form controls

- **Text/number/tel input** — `.input-base`: `w-full rounded-input px-4 py-3 text-sm bg-surface border border-input text-foreground placeholder:text-muted-foreground`, focus `border-primary ring-2 ring-primary/20`, disabled `opacity-50`.
- **Select** — same shell as `.input-base` with a trailing chevron icon; native `<select>` is acceptable; option lists use `surface` + `border`.
- **Textarea** — `.input-base` with `min-h-[96px]` and `resize-y`.
- **Checkbox / Radio** — 20 px control, `rounded-sm` (checkbox) or `rounded-full` (radio), border `input`, checked fill `primary`, focus ring `ring`. Label to the right, `text-sm`, full-row click target ≥ 44 px.
- **Switch / Toggle** — track `w-11 h-6 rounded-full`, off `bg-muted`, on `bg-primary`; thumb `h-5 w-5 rounded-full bg-surface shadow`; `transition-transform duration-150`.
- **OTP input** — `.otp-digit`: `w-10 h-12 sm:w-12 sm:h-14 text-center text-xl font-semibold rounded-input bg-surface border-2 border-input`, focus `border-primary`, filled `border-primary/60 bg-primary/5`, complete `border-primary animate-otp-pop`, error `border-danger bg-danger/5 animate-bounce`. Auto-advance on entry, accepts paste, `caret-transparent`, `tabular-nums`.
- **Search bar** — `.input-base` with a leading search icon and a clear button; debounced (see §8).

Every control has a visible `<label>` (or `aria-label` when visually hidden), a helper/error line in `text-xs`, and supports `aria-invalid` + `aria-describedby`.

### 6.3 Cards and surfaces

- **Card** — `.card`: `bg-card text-card-foreground rounded-card border border-border shadow-sm`.
- **Glass card** — `.glass-card`: `bg-surface/80 backdrop-blur-xl border border-border/50 rounded-card shadow-lg`. Used for floating/overlay content.
- **Panel / hero** — `.hero-panel`, `.hero-scrim`, `.hero-bars-glow`, `.hero-noise` for the login and marketing hero only.
- **Stat tiles (Admin dashboard)** — card with `text-xs uppercase tracking-wide text-muted-foreground` label, `font-heading text-2xl` value (`tabular-nums`), optional delta with up/down arrow.

### 6.4 Badges and chips

`.badge` base = `inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold`.

| Class | Meaning | Colours |
| --- | --- | --- |
| `.badge-rx` | Prescription required | `bg-warning/15 text-warning border border-warning/30` |
| `.badge-danger` | Rejected / out of stock / failure | `bg-danger/10 text-danger border border-danger/20` |
| `.badge-success` | In stock / approved / paid | `bg-primary/10 text-primary border border-primary/20` |
| Neutral chip | Status/filter | `bg-muted text-muted-foreground border border-border` |

Badges always pair an icon or glyph with text. A bare colour swatch is never sufficient.

### 6.5 Tabs and segmented control

- Single row, `border-b border-border`, tab items `px-4 py-2.5 text-sm font-medium`, active = `text-primary border-b-2 border-primary`, idle = `text-muted-foreground hover:text-foreground`.
- Horizontal overflow scrolls; on mobile, a `<select>` is the acceptable fallback.
- Console order queues (New / Accepted / Packed / Out for delivery / Done) use this component in **every** role that shows orders.

### 6.6 Tables (DataTable)

- Container `overflow-x-auto`; `<table>` `min-width: 36rem`; thin theme-aware scrollbar (`.customer-scroll-area` / `#console-main-content .overflow-x-auto` rules).
- Header row: `text-xs uppercase tracking-wide text-muted-foreground`, sticky within the scroll region.
- Rows: `border-b border-border`, hover `bg-muted/50`, selected row `bg-accent/40`.
- Cells `py-3 px-3 text-sm`; numeric cells right-aligned with `tabular-nums`.
- Sortable headers expose `aria-sort`. Empty, loading, and error states are mandatory (see §6.11).

### 6.7 Overlays: modal, sheet, drawer

- **Modal/dialog:** centred, `glass-card`, max width `sm:max-w-lg`, scrim `bg-black/50 backdrop-blur-sm`.
- **Bottom sheet (mobile):** slides up (`animate-slide-up`), `rounded-t-card`, `pb-[env(safe-area-inset-bottom)]`, drag-handle affordance.
- **Drawer (console sidebar on mobile):** slides in from the left, `animate-slide-in-right`'s mirror, `z-50`, scrim `z-40`.
- All overlays: trap focus, return focus to the trigger on close, close on `Esc`, close on scrim click (unless destructive), and are labelled via `aria-labelledby`/`aria-label`.

### 6.8 Toasts and inline banners

- **Toast:** `z-60`, `glass-card`, auto-dismiss ~4 s, `aria-live="polite"` (assertive for errors), stacked top-right (desktop) / top-centre (mobile). The toast verb matches the triggering button.
- **Banner/alert:** full-width strip inside content; info = `bg-primary/5 text-foreground border border-primary/20`; warning = warning tokens; error = danger tokens. Always icon + text + optional action.

### 6.9 Domain components (shared verbatim across roles)

| Component | Contract |
| --- | --- |
| **MedicineCard** | Name, pack, `RxBadge`, price (`tabular-nums`), pharmacy count, StockBadge |
| **PharmacyCard** | Name, distance, ETA, verified mark, price-from, StockBadge |
| **RxBadge** | Always visible on Rx items in search, cart, checkout, and review |
| **StockBadge** | In stock / Low / Out — customers and riders see **buckets, never exact counts** |
| **CartItemRow** | Thumbnail, name, quantity stepper capped at available stock, line total |
| **DdiAlert** | Severity-coded (SEVERE/MINOR) interaction warning; states when data is unavailable and a pharmacist will verify |
| **SlotPicker** | 2-hour windows + scheduled windows by day; full windows disabled with a reason |
| **PrescriptionUploader** | Capture/gallery/PDF, preview, client-side compression (~1600 px longest side), progress, retry |
| **OrderStatusStepper** | Placed → Accepted → Packed → Out for delivery → Delivered; terminal states (Rejected, Cancelled, Expired) shown distinctly; announces changes via `aria-live` |
| **PaymentStatusChip** | Pending / Paid / Failed / Refunded / COD due / COD collected — kept separate from order status |
| **QuantityStepper** | `−` / value (`tabular-nums`) / `+`, 44 px targets, respects stock cap, optimistic update |

### 6.10 Navigation components

- Bottom tab bar and console sidebar as defined in §5.3.
- Breadcrumbs (console/admin detail pages): `text-sm text-muted-foreground`, separator chevron, last crumb `text-foreground`.
- Pagination: numbered buttons + prev/next, current page `bg-primary text-primary-foreground`, `rounded-button`, ≥ 44 px.

### 6.11 Loading, empty, and error states (mandatory for every list and detail view)

- **Skeleton** — `.skeleton`: `bg-muted rounded-md animate-shimmer` with a horizontal gradient sweep. Match the final layout's dimensions to prevent shift.
- **Spinner** — `w-10 h-10 rounded-full border-2 border-primary border-t-transparent animate-spin` with a `text-sm text-muted-foreground` label inside an `aria-busy="true"` region (as used by the route `PageLoader`).
- **EmptyState** — icon, one-line explanation, and a single clear next action.
- **ErrorState** — icon, plain-language message, and a "Try again" action. Network failures use `ERROR_NETWORK`; generic failures use `ERROR_GENERIC` from [`strings.ts`](../client/src/constants/strings.ts).

No role may ship a list/detail screen without all three states.

---

## 7. Interactive element states

Every interactive element must define and visually distinguish all applicable states. This table is the acceptance checklist for every control in every role.

| State | Visual rule |
| --- | --- |
| **Default** | Token-based fill/border/text as specified |
| **Hover** | Buttons darken/tint (`hover:opacity-90`, `hover:bg-secondary/20`, `hover:bg-muted`); never change size or layout |
| **Focus (keyboard)** | Global `:focus-visible` = `outline-none ring-2 ring-ring ring-offset-2 ring-offset-background`; inputs use `border-primary ring-2 ring-primary/20` |
| **Active/press** | `active:scale-[0.98]`; no colour-only feedback |
| **Selected/active nav** | `bg-primary/10 text-primary` (desktop nav) or `text-primary` + `bg-primary/12` pill (bottom nav) |
| **Disabled** | `opacity-50 cursor-not-allowed pointer-events-none`; never rely on colour alone — keep the disabled affordance |
| **Loading** | In-button spinner replaces the icon; label switches to the gerund from `strings.ts` ("Sending…", "Verifying…"); button becomes `disabled`; double-submit is blocked |
| **Error/invalid** | Border `danger`, helper line `text-danger text-xs`, `aria-invalid="true"`, `aria-describedby` pointing at the message; error text also announced |
| **Read-only** | Same as disabled visually but text selection allowed; `aria-readonly="true"` |
| **Success** | Primary-tinted confirmation; short `animate-bounce-in`; announced via `aria-live` |

Rules:

- Focus is always visible and never removed without a replacement indicator.
- Hover states are additive; the default state must already be clear on touch devices where hover does not exist.
- Loading and disabled must be distinguishable.
- Transition timing is `150 ms ease-out` for all state changes.

---

## 8. Data display and formatting rules

These rules apply identically to every role.

- **Money:** values are stored and transported in **paise** and rendered in rupees via `Intl.NumberFormat` (e.g. `₹1,249.00`). Show MRP and selling price where both exist. All prices use `tabular-nums`.
- **Dates/time:** stored in **UTC**, displayed in **IST** (`Asia/Kolkata`). Relative ages ("3 min ago") are allowed in queues; absolute timestamps are shown in detail views.
- **Stock:** customers and riders see **buckets** (In stock / Low / Out). Exact on-hand and reserved counts are never exposed to them; pharmacy staff and admin may see exact numbers.
- **Role data minimisation (design-visible consequence):** riders never see medicine names, generic names, prescriptions, or DDI data; pharmacists never see customer phone numbers or full address/geo. The UI must not offer filters or columns that would surface data the role may not receive.
- **Numbers:** quantities and counters use `tabular-nums`; counts above 9 in the cart badge collapse to "9+".
- **Status:** always colour + icon + text, and always announced in an `aria-live` region when it changes.
- **Errors:** any API error code maps to a plain-language message; stock conflicts (409) surface a re-route sheet rather than a dead end; field-validation errors attach to their field.
- **Truncation:** names truncate with ellipsis; never wrap a title to more than two lines in a card.
- **IDs and codes:** rendered in `font-mono` with `tabular-nums`; never wrapped mid-token.

---

## 9. Accessibility requirements

Target: **WCAG 2.2 AA** on every role interface, with the following mandatory rules.

1. **Touch targets:** ≥ 44×44 px on all interactive elements (use `.touch-target`); space adjacent targets ≥ 8 px.
2. **Focus:** a visible focus ring (`ring-2 ring-ring ring-offset-2 ring-offset-background`) on every focusable element; focus order follows visual order; focus is trapped in overlays and restored to the trigger on close.
3. **Semantics:** use native elements (`button`, `a`, `input`, `table`, `nav`, `main`, `header`) before ARIA. Provide a single `<main id="main-content">` per shell and a labelled `<nav aria-label>` per navigation region.
4. **Labels:** every input has a programmatic label; icon-only controls have `aria-label`; decorative SVGs have `aria-hidden="true"`.
5. **Live regions:** status changes — order status, OTP errors, toast messages, loading completion — announce via `aria-live` (`polite` for status, `assertive` for errors).
6. **Contrast:** meet AA for text (4.5:1 normal, 3:1 large) and 3:1 for UI component boundaries; obey the secondary/accent restrictions in §4.1.2.
7. **Keyboard:** all functionality reachable and operable by keyboard; no keyboard traps; `Esc` closes overlays; Enter/Space activate controls.
8. **Motion:** honour `prefers-reduced-motion` (already enforced globally); provide no autoplaying media.
9. **Zoom:** usable at 200% zoom and 320 px width without loss of content or horizontal scrolling of primary content.
10. **Colour independence:** never convey meaning by colour alone — always pair with icon and text.
11. **Skeletons/loading:** expose `aria-busy` and a text alternative; do not leave screen readers silent.
12. **Errors:** identify the field in error, describe the error in text, and suggest a fix.

Automated `axe` checks run in CI; component tests cover focus, labels, and live regions.

---

## 10. Responsive behaviour

- **Mobile first.** Author the base styles for 360 px, then enhance upward.
- **Customer & Rider:** bottom tab bar on `< lg`; content scrolls within `#main-content`; bottom padding `pb-[calc(5rem+env(safe-area-inset-bottom))]` reserves space for the bar; safe-area insets are respected top and bottom (`.safe-top`, `.safe-bottom`).
- **Consoles (Pharmacy, Pharmacist, Admin):** bottom-up behaviour — usable at `md` (768 px), sidebar appears at `lg` (1024 px); below `lg` the sidebar becomes a drawer and wide tables scroll horizontally inside their wrapper.
- **Tables:** switch from a stacked card/list to a true table at `lg`.
- **Images:** lazy-load below the fold; fixed `width`/`height` or aspect ratio to avoid layout shift.
- **Layout stability:** zero cumulative layout shift. Reserve space for async content (skeletons sized to the final layout).
- **Orientation:** both portrait and landscape supported; do not lock orientation.
- **Print:** not a supported target; do not build print-specific layout.

---

## 11. Content and copy guidelines

- **Language:** English (V1). **All** user-facing strings live in [`client/src/constants/strings.ts`](../client/src/constants/strings.ts) — never hardcode copy in a component. This keeps translation possible later.
- **Voice:** calm, precise, reassuring. Sentence case for labels and headings; no exclamation marks; no jargon.
- **Buttons name the action:** "Place order", "Approve prescription", "Mark packed", "Request new code". The same verb appears in the resulting toast.
- **Pharmacist honesty:** copy always states that a **registered pharmacist** reviews prescriptions. Never imply automatic or instant verification.
- **Rx messaging:** Rx items carry the badge everywhere and the order banner always shows the next step ("Awaiting pharmacist review").
- **Errors:** say what happened and what to do next, in plain language; never expose stack traces, codes, or internal identifiers.
- **Numbers:** Indian grouping and rupee symbol; times in IST.
- **Empty states:** one reassuring line plus one clear action.
- **Accessibility copy:** `alt` text describes purpose, not appearance; icon-only controls carry a human-readable `aria-label` ("Toggle theme", "Open navigation menu").
- **No lorem ipsum, no placeholder strings, no emoji** in shipped UI.

---

## 12. Role interface parity matrix

The following must be **identical** across Customer, Rider, Pharmacy, Pharmacist, and Admin. Only the right-most column may differ.

| Design-system element | Must be identical across every role | May differ per role |
| --- | --- | --- |
| Colour tokens (light/dark) | ✅ | — |
| Typography (families, scale, weights, tabular numerals) | ✅ | — |
| Spacing grid and rhythm | ✅ | — |
| Radius, elevation, glass style | ✅ | — |
| Motion durations/easing and reduced-motion behaviour | ✅ | — |
| Z-index scale | ✅ | — |
| Icon set, stroke, sizes | ✅ | — |
| Buttons, inputs, OTP, checkbox/radio/switch | ✅ | — |
| Badges (Rx, stock, status, payment) | ✅ | — |
| Tabs, tables, overlays, toasts, banners | ✅ | — |
| Skeletons, empty/error states, loaders | ✅ | — |
| Focus ring, touch targets, keyboard/motion accessibility | ✅ | — |
| Theme toggle behaviour and persistence | ✅ | — |
| Brand lockup (BrandLogo) and wordmark | ✅ | — |
| Navigation **shell styling** | ✅ | Shell *shape* (bottom bar vs sidebar) and item list |
| Page composition and section order | Shared patterns | Content, data density, and route graph |
| Copy | Voice and formatting rules | Wording (from `strings.ts`) |

**Worked example — the "pack/dispatch" order row.** A pharmacy staff member and an admin see the exact same table component, header styling, row hover, status chips, and tab bar. The staff row exposes a "Mark packed" action; the admin row does not. The pixels are identical; only the action set differs.

**Worked example — the delivery status card.** A rider's delivery card and a customer's order-tracking card use the same `OrderStatusStepper`, the same chips, the same typography, and the same spacing. The rider additionally sees a pickup/drop action; the customer does not see internal notes. The design is the same.

---

## 13. Governance and forbidden variations

### 13.1 The no-variation rule

**No design variation is permitted between the different user-role interfaces.** A reviewer must not be able to tell which role a screenshot came from except by reading its text content and navigation items. Specifically forbidden:

- A role-specific colour palette, accent hue, or theme.
- Role-specific fonts, sizes, weights, spacing, radii, shadows, or motion.
- A role-specific restyle of any shared component (buttons, tables, tabs, badges, modals, inputs).
- Duplicating a component "with a tweak" instead of parameterising the shared one. If a new look is needed, it is a token/component change that ships to **all** roles or it does not ship.
- Bypassing `BrandLogo`, the token layer, or `strings.ts`.
- Shipping a component in only one theme.
- Introducing a `role === "…" ? className …` visual branch anywhere in the client.

If a genuine role-specific *interaction* is required (extra action, different empty-state action), it is expressed through **data and configuration**, not through style.

### 13.2 Change control

1. Any new token, component, or rule is proposed here first, with its light/dark values and contrast check.
2. On approval, it is implemented in `index.css` / `tailwind.config.cjs` **and** mirrored in this document in the same change.
3. A change is complete only when: both themes verified, keyboard/focus verified, reduced-motion verified, contrast verified, all three-plus role interfaces updated, and tests/lint pass with zero warnings.
4. Compliance is checked by `npm run lint`, the type checker, the Vitest suite, and `npm run check-brand` in CI.

### 13.3 Definition of done for any UI change

- [ ] Uses tokens only — no hardcoded hex, no arbitrary spacing/radius.
- [ ] Verified in light **and** dark.
- [ ] All interactive states implemented (§7).
- [ ] Accessible per §9 (labels, focus, live regions, contrast, 44 px targets, reduced motion).
- [ ] Responsive per §10 with no layout shift.
- [ ] Copy sourced from `strings.ts` (§11).
- [ ] Applied to every role interface that uses the component (§13.1).
- [ ] Lint, typecheck, and tests pass; brand check passes.

---

## Appendix A — Canonical CSS variables

```css
:root {
  --background: 55 27% 95%;      /* #F7F5E8 */
  --surface: 0 0% 100%;          /* #FFFFFF */
  --foreground: 152 20% 17%;     /* #22332B */
  --card: 0 0% 100%;
  --card-foreground: 152 20% 17%;

  --primary: 152 54% 23%;        /* #1B5E3B */
  --primary-foreground: 0 0% 100%;
  --secondary: 123 33% 46%;      /* #4E9A51 */
  --secondary-foreground: 0 0% 100%;
  --accent: 123 24% 71%;         /* #A8C6A2 */
  --accent-foreground: 152 20% 17%;

  --muted: 55 20% 90%;
  --muted-foreground: 152 11% 37%; /* #53665B */
  --border: 46 20% 81%;          /* #D9D6BF */
  --input: 46 20% 81%;
  --ring: 152 54% 23%;

  --danger: 4 69% 40%;           /* #B3261E */
  --danger-foreground: 0 0% 100%;
  --warning: 35 100% 27%;        /* #8A5A00 */
  --warning-foreground: 0 0% 100%;

  --aura-1: 152 54% 23%;
  --aura-2: 123 33% 46%;
  --aura-3: 123 24% 71%;
  --aura-4: 55 40% 75%;
}

.dark {
  --background: 152 38% 8%;      /* #0E2418 */
  --surface: 152 37% 15%;        /* #16341F */
  --foreground: 128 30% 93%;     /* #EAF2EC */
  --card: 152 37% 15%;
  --card-foreground: 128 30% 93%;

  --primary: 133 26% 62%;        /* #7FB98A */
  --primary-foreground: 152 38% 8%;
  --secondary: 133 22% 40%;      /* #4E7A58 */
  --secondary-foreground: 128 30% 93%;
  --accent: 133 22% 40%;         /* #4E7A58 */
  --accent-foreground: 128 30% 93%;

  --muted: 152 30% 18%;
  --muted-foreground: 128 14% 69%; /* #A7BDAE */
  --border: 152 29% 24%;         /* #2B4C37 */
  --input: 152 29% 24%;
  --ring: 133 26% 62%;

  --danger: 3 80% 77%;           /* #F2A097 */
  --danger-foreground: 152 38% 8%;
  --warning: 43 76% 67%;         /* #E8BE6A */
  --warning-foreground: 152 38% 8%;

  --aura-1: 152 38% 8%;
  --aura-2: 152 37% 20%;
  --aura-3: 133 26% 35%;
  --aura-4: 133 22% 50%;
}
```

Radii: `--radius-card: 16px`, `--radius-button: 12px`, `--radius-input: 12px`.

---

## Appendix B — Token → implementation map

| Concern | Spec section | Implementation |
| --- | --- | --- |
| Colour tokens | §4.1 | [`index.css`](../client/src/index.css) `:root` / `.dark`; [`tailwind.config.cjs`](../client/tailwind.config.cjs) `theme.extend.colors` |
| Typography | §4.2 | `theme.extend.fontFamily`; base-layer `h1,h2,h3 { font-heading }`; `.tabular-nums` |
| Spacing | §4.3 | Tailwind spacing scale (4 px base) — no custom spacing tokens |
| Radius | §4.4 | `theme.extend.borderRadius` (`card 16`, `button 12`, `input 12`, `sm 8`) |
| Elevation | §4.5 | `.glass-card`, `.card`, `.login-panel`, `.hero-panel`, inline shadows in layouts |
| Motion | §4.6 | `theme.extend.keyframes` / `animation`; `@media (prefers-reduced-motion)` in `index.css` |
| Z-index | §4.7 | Utility classes in layouts (`z-30/40/50`) |
| Icons | §4.8 | Inline SVG sets in layouts; `lucide-react` imports |
| Shells | §5.3 | [`CustomerLayout`](../client/src/layouts/CustomerLayout.tsx), [`ConsoleLayout`](../client/src/layouts/ConsoleLayout.tsx) |
| Components | §6 | `.btn-*`, `.input-base`, `.card`, `.glass-card`, `.badge*`, `.skeleton`, `.otp-digit`, `.touch-target`, `.aura-*`, `.hero-*` |
| Brand | §3 | [`BrandLogo`](../client/src/components/BrandLogo.tsx), `client/public/brand/logo.png`, `scripts/check-brand.mjs` |
| Copy | §11 | [`strings.ts`](../client/src/constants/strings.ts) |
| Theme modes | §4.1.4 | [`theme.store.ts`](../client/src/store/theme.store.ts) (`amicure_theme`, `dark` class on `html`) |

---

*End of specification. This document is the single source of truth for Amicure Pharma frontend design. Deviations are defects.*
