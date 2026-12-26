# GridLint AI — Design Review & AI Compliance Agent

**Live app:** https://umerhamodi.github.io/elia-design-compliance-agent/

GridLint AI checks engineering design documents against a standards/rules set
and reports **traceable findings** — every finding carries its severity, the
standard clause it violates, a suggested fix, and its exact source
(document + line + text). Built for the Elia Group Innovation Accelerator,
Challenge 04 (Design Review & Compliance Agent).

![Home](screenshots/home.svg)

![Findings](screenshots/findings.svg)

## Profiles, workspaces and administration

- **Create your profile** — sign up with name, email and password, then sign
  in to your own workspace. Passwords are stored only as salted SHA-256
  hashes, never in plain text.
- **Your workspace, only yours** — projects, uploaded documents, standards,
  compliance checks, check history, expert-review decisions and exported
  reports are saved per profile. A signed-in user can only ever see and
  change their own projects.
- **Admin Login + monitoring dashboard** — the header has a dedicated
  **Admin Login** button next to Login / Create Profile. After signing in,
  administrators see total users, users active today, total sign-ins,
  projects, checks (including checks today), documents and reports exported,
  plus every profile on the device with its usage. They can enable/disable
  accounts, change roles, reset passwords and delete accounts (with their
  workspaces). Admins manage accounts; user documents stay inside each
  user's workspace. Monitoring covers this browser/device only (see below).
- **Benefits, How to Use, Privacy & Policy, Connect** — public sections linked
  from the header and footer: what the website is good for, a step-by-step
  guide, an honest privacy policy for the local-storage model, and a Connect
  section with a local contact form (messages appear in the admin dashboard),
  community links, and an opt-in community directory (name + headline only,
  never email).
- **Glass interface** — frosted-glass panels, floating orbs and gradient
  lighting across the landing page, workspace, profile and admin panel.

### Accounts & security model (read this)

The live app is hosted as a **static site (GitHub Pages)** — there is no
server and no database behind it. Accounts and workspaces therefore live in
the browser's `localStorage` **on that device**, and the administrator
account is seeded locally on first run.

That means, honestly:

- Profiles created on one device/browser do not exist on another.
- Client-side storage is **not a security boundary**: anyone with access to
  the browser profile can inspect or modify the stored data, and role checks
  run in the page. This build is suitable for evaluation and single-device
  use, not for protecting real multi-user data.
- The store API (`store.js`: `register`, `login`, `myProjects`,
  `adminListUsers`, …) is shaped like a backend service on purpose. Moving to
  real accounts means swapping that module for a server — e.g. Firebase Auth
  + Firestore, Supabase, or a small REST API with server-side sessions and
  per-user authorization — without changing the UI.

## SEO

Canonical URL, meta description/keywords, Open Graph and Twitter cards
(`og-image.svg`), `robots.txt`, `sitemap.xml`, JSON-LD `SoftwareApplication`
structured data, one semantic `<main>` landmark, labelled sections, a single
`<h1>`, and descriptive image alt text are included for search and sharing.

## What works today

- **Upload your own documents** — drag & drop or file picker, multiple files:
  single-line diagrams, equipment schedules and specifications as
  TXT / MD / DXF text / extracted PDF text, plus CSV bills of materials
  (`voltage_kv`, `current_a`, `clearance_m` columns read by header).
  Documents can also be pasted as text, listed and removed individually,
  and are saved inside the project.
- **Standards upload or paste** — plain text (`min_clearance: 3.0 m`,
  `allowed voltage levels: 110 kV, 220 kV`, named clauses) or JSON, saved
  per project.
- **Real compliance engine, fully client-side** — uploaded documents are
  actually checked in the browser (`engine.js`); nothing is uploaded to a
  server. The Python app (`app.py`) mirrors the same engine behind a JSON API.
- **Findings UI** — severity-ranked glass cards, compliance score, severity
  filter, full-text search, clause + suggested fix + source traceability on
  every card, plus a saved check history per project.
- **Expert review learning** — Accept / Reject on every finding; rejected
  patterns are remembered per project and suppressed in future runs, with a
  reset button.
- **Export** — PDF report (print view), JSON (full result) and CSV (findings).
- **Starter project** — a new profile can create a starter substation project
  with planted inconsistencies to see a full check immediately:
  9 equipment tags, 16 mentions traced, 10 findings, score 38/100
  (Critical: clearance `LA-401: 2.4 m` vs minimum `3.0 m`, STD-6.1;
  High: voltage mismatch `CB-101: 220 kV vs 110 kV`, STD-4.2).

## Rule set

| Rule | Check | Severity |
|---|---|---|
| R1-VOLTAGE-MISMATCH | Same tag, different voltage ratings across documents | High |
| R2-CLEARANCE | Clearance below the standard minimum | Critical |
| R3-NONSTANDARD-VOLTAGE | Voltage outside the allowed standard levels | Medium |
| R4-MISSING-FIELD | Equipment with no voltage rating anywhere | Medium |
| R5-TAG-INCONSISTENCY | Near-duplicate tags (`TRF-01` vs `TRF-1`) | Medium |
| R6-CURRENT-MISMATCH | Same tag, different current ratings | High |
| R7-BOM-ORPHAN / R7-BOM-MISSING | BOM ↔ design-document mismatches | Low |
| R8-DOC-CONTROL | Missing revision / approval information | Low |

## Run locally (no dependencies)

Static app: serve the folder with any static server (accounts need
`localStorage`, so use `http://localhost`, not `file://`, for sign-in):

```
python -m http.server 8765   # http://localhost:8765
```

Python app + API (Python 3 only):

```
python app.py            # http://localhost:8765
```

API: `GET /api/health`, `GET /api/starter`,
`POST /api/check {docs:[{name,text}], standards}`,
`POST /api/feedback {key, decision, pattern}`.

## Tests

```
python -m unittest discover -s tests   # Python engine
node tests/engine.test.js              # browser engine, incl. custom-upload check
node tests/store.test.js               # accounts, isolation, admin actions
```

## Files

- `index.html` + `ui.js` — glass web app (landing, sign-in/sign-up, workspace,
  profile, admin panel)
- `store.js` — account + workspace store (salted password hashes, per-user
  projects, administrator actions); swap for a backend when one exists
- `engine.js` — dependency-free compliance engine (browser + Node)
- `app.py` — stdlib Python server, same engine, JSON API
- `sample_data/` — starter substation documents + `standards.txt`
- `tests/` — Python and JavaScript tests
- `screenshots/` — UI screenshots

## Honest scope / next steps toward a PoC

Text-layer extraction (tags, kV, A, clearances, CSV columns) and a
deterministic rule engine. A PoC would add a real backend for accounts
(server-side auth and per-user data), native parsers (DWG/DXF geometry,
IFC/Revit 3D models, PDF drawing OCR), an LLM layer for semantic clause
matching, integration with the operator's document management, and evaluation
on real (anonymised) project data with senior-engineer review.
GridLint AI is a student team/project name, not a registered company.

By Muhammad Umer Mubarik — AI engineer.
