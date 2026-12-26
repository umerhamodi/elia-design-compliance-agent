# GridLint AI — Design Review & AI Compliance Agent

**Live demo:** https://umerhamodi.github.io/elia-design-compliance-agent/

GridLint AI checks engineering design documents against a standards/rules set
and reports **traceable findings** — every finding carries its severity, the
standard clause it violates, a suggested fix, and its exact source
(document + line + text). Built for the Elia Group Innovation Accelerator,
Challenge 04 (Design Review & Compliance Agent).

![Home](screenshots/home.svg)

![Findings](screenshots/findings.svg)

## What works today

- **Upload your own documents** — drag & drop or file picker, multiple files:
  single-line diagrams, equipment schedules and specifications as
  TXT / MD / DXF text / extracted PDF text, plus CSV bills of materials
  (`voltage_kv`, `current_a`, `clearance_m` columns read by header).
  Documents can also be pasted as text, listed and removed individually.
- **Standards upload or paste** — plain text (`min_clearance: 3.0 m`,
  `allowed voltage levels: 110 kV, 220 kV`, named clauses) or JSON.
- **Real compliance engine, fully client-side** — uploaded documents are
  actually checked in the browser (`engine.js`); nothing is uploaded to a
  server. The Python app (`app.py`) mirrors the same engine behind a JSON API.
- **Findings UI** — severity-ranked cards, compliance score, severity filter,
  full-text search, clause + suggested fix + source traceability on every card.
- **Expert review learning** — Accept / Reject on every finding; rejected
  patterns are remembered (browser `localStorage`, or `feedback.json` in the
  Python app) and suppressed in future runs, with a reset button.
- **Export** — PDF report (print view), JSON (full result) and CSV (findings).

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

## Demo result (synthetic sample data)

The live page opens on the sample: 3 synthetic substation documents +
a standards file with planted inconsistencies.

- **9 equipment tags, 16 mentions traced, 10 findings, score 38/100**
- Critical: clearance `LA-401: 2.4 m` vs minimum `3.0 m` (STD-6.1)
- High: voltage mismatch `CB-101: 220 kV vs 110 kV` (STD-4.2)

## Run locally (no dependencies)

Static demo: open `index.html`, or serve the folder with any static server.

Python app + API (Python 3 only):

```
python app.py            # http://localhost:8765
```

API: `GET /api/health`, `GET /api/demo`,
`POST /api/check {docs:[{name,text}], standards}`,
`POST /api/feedback {key, decision, pattern}`.

## Tests

```
python -m unittest discover -s tests   # 7 tests, Python engine
node tests/engine.test.js              # browser engine, incl. custom-upload check
```

## Files

- `index.html` + `ui.js` — Apple-style UI (upload, standards, findings, export)
- `engine.js` — dependency-free compliance engine (browser + Node)
- `app.py` — stdlib Python server, same engine, JSON API, expert feedback store
- `sample_data/` — synthetic substation documents + `standards.txt`
- `tests/` — Python and JavaScript engine tests
- `screenshots/` — UI screenshots

## Honest scope / next steps toward a PoC

This is a working prototype: text-layer extraction (tags, kV, A, clearances,
CSV columns) and a deterministic rule engine. A PoC would add native parsers
(DWG/DXF geometry, IFC/Revit 3D models, PDF drawing OCR), an LLM layer for
semantic clause matching, integration with the operator's document management,
and evaluation on real (anonymised) project data with senior-engineer review.
GridLint AI is a student team/project name, not a registered company.

By Muhammad Umer Mubarik — AI engineer.
