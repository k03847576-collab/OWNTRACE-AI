# UI/UX Pro Max & Google OAuth Upgrade Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Transform the OWN_TRACE AI web application into an enterprise-grade SaaS product using the UI/UX Pro Max design system tokens and resolve Google OAuth reverse-proxy authentication issues on Render.

**Architecture:** 
- Frontend: CSS Custom Property design tokens (`--ot-*`) injected into `src/style.css`, elevating typography above the 12px WCAG threshold, standardizing colors, component states, and official Google branding while preserving the stationary admin header and isolated `.admin-main` scroll layout.
- Backend: Express reverse-proxy trust (`app.set('trust proxy', 1)`) added to `server/index.js` to ensure secure OAuth cookie delivery, IP rate-limiting, and callback verification across Render.

**Tech Stack:** React 18, Vite 6, Node.js Express, CSS Custom Properties, Google Auth Library, Node Test Runner (`node:test`).

**Spec:** `C:\Users\Khushi Vishwakarma\.gemini\antigravity\brain\086389a8-11b6-48af-9acc-86460dd94eaf\owntrace-design-system.md`

## Global Constraints
- Preserve all existing routes, roles (`user`, `admin`), APIs, and MongoDB persistence contracts.
- Strictly maintain the admin layout contract: stationary topbar, stationary page heading, independent `.admin-nav`, and single-scroll `.admin-main`.
- Minimum typography size of 12px for any text (eliminating 7px–9px micro-fonts).
- No hardcoded secrets in source files.

## Review Focus
1. Reverse proxy cookie rejection: Express in production must have `trust proxy` enabled or `secure: true` cookies will be dropped by browsers.
2. Admin layout regression: Any change to `.admin-main` or `.admin-shell` must not cause page-level double scrollbars or unpin table headers.
3. Mobile responsiveness: Navigation, tables, and comparison cards must gracefully collapse without overflowing viewport.
4. Google button accessibility: Must meet Google Brand Guidelines and WCAG contrast.
5. Heuristic match transparency: AI score must explicitly state it is a candidate match, not proof of ownership.

---

### Task 1: Environment & Express Reverse-Proxy Trust Configuration

**Files:**
- Modify: `server/index.js`
- Test: `test/google-oauth-proxy.test.js`

**Interfaces:**
- Consumes: Express `app`, `process.env.NODE_ENV`
- Produces: Correct protocol and IP detection behind Render reverse proxy

- [ ] **Step 1: Write the failing test for reverse-proxy trust and oauth config**
- [ ] **Step 2: Run test to verify it fails**
- [ ] **Step 3: Add `app.set('trust proxy', 1)` in `server/index.js`**
- [ ] **Step 4: Run test to verify it passes**
- [ ] **Step 5: Commit changes to feature branch**

---

### Task 2: Design System Token Foundation & Typography Scale in CSS

**Files:**
- Modify: `src/style.css`
- Test: Build verification with `npm run build`

**Interfaces:**
- Produces: Global `:root` variables `--ot-*` and base utility classes for typography, buttons, badges, and surfaces.

- [ ] **Step 1: Inspect and fix broken character encodings in `src/style.css` and React components**
- [ ] **Step 2: Add `:root` design tokens from `owntrace-design-system.md`**
- [ ] **Step 3: Upgrade font-size rules (replace 7px-9px micro-fonts with 12px-14px hierarchy)**
- [ ] **Step 4: Add official Google Sign-In button styles (`.ot-btn-google`)**
- [ ] **Step 5: Verify build succeeds with `npm run build` and commit**

---

### Task 3: Official Google Sign-In Component & Authentication UI Upgrade

**Files:**
- Modify: `src/App.jsx`
- Test: `npm test` & Vite preview build

**Interfaces:**
- Consumes: `/api/auth/google/config`
- Produces: High-contrast official Google OAuth button with official 4-color SVG logo, clear fallback notice if unconfigured, and modern SaaS form inputs.

- [ ] **Step 1: Update Google button markup in `src/App.jsx` with official Google 'G' SVG icon**
- [ ] **Step 2: Upgrade Login and Register form styling, input labels, and error notices**
- [ ] **Step 3: Verify existing authentication tests pass**
- [ ] **Step 4: Commit changes**

---

### Task 4: Landing Page & Public Experience Polish

**Files:**
- Modify: `src/App.jsx`, `src/style.css`
- Test: `npm run build`

**Interfaces:**
- Produces: Modern SaaS hero with interactive item profile preview card, 5-step return process cards, and security callout band.

- [ ] **Step 1: Modernize hero graphic from toy backpack to high-tech item profile preview card**
- [ ] **Step 2: Polish trust strip, feature stack, and organization cards**
- [ ] **Step 3: Ensure responsive layout collapses cleanly on tablet and mobile**
- [ ] **Step 4: Verify build and commit**

---

### Task 5: User Workspace & Match Verification Clarity

**Files:**
- Modify: `src/OperationalWorkspace.jsx`, `src/CustomerMessages.jsx`, `src/NotificationCenter.jsx`, `src/style.css`
- Test: `npm test`

**Interfaces:**
- Produces: Polished dashboard statistics, responsive report cards, and explicit heuristic match disclaimers.

- [ ] **Step 1: Elevate typography and layout in `OperationalWorkspace.jsx`**
- [ ] **Step 2: Update Possible Matches card to clearly emphasize candidate status vs verified proof**
- [ ] **Step 3: Polish messaging and notification cards with consistent design tokens**
- [ ] **Step 4: Run unit tests and commit**

---

### Task 6: Admin Dashboard Polish & Layout Preservation

**Files:**
- Modify: `src/AdminDashboard.jsx`, `src/style.css`
- Test: `npm test` & layout verification

**Interfaces:**
- Preserves: Fixed navbar, fixed admin heading, stationary sub-nav, and single-scroll `.admin-main`.
- Produces: Clean, readable tables (12px–13px text), sticky column headers, and refined action dropdowns.

- [ ] **Step 1: Update admin table styles for crisp readability while keeping headers sticky**
- [ ] **Step 2: Polish admin queue items, audit rows, and statistics cards**
- [ ] **Step 3: Verify that scrolling remains strictly confined to `.admin-main` across all 13 sections**
- [ ] **Step 4: Run regression suite `npm test` and commit**

---

### Task 7: Full System Verification & Staging Review

**Files:**
- Test: Full suite via `npm test` and production build `npm run build`

- [ ] **Step 1: Run complete test suite and confirm all 60+ tests pass**
- [ ] **Step 2: Run production Vite build and verify bundle sizes and assets**
- [ ] **Step 3: Prepare comprehensive diff summary and pull request readiness report**
