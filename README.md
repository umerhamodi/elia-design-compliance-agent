# Design Review & AI Compliance Agent — Prototype

Working prototype for **Elia Group Innovation Accelerator, Challenge 04:
Design Review & Compliance Agent** (applications until 15 March 2027).

![Home](screenshots/home.svg)

![Findings](screenshots/findings.svg)

## What it does

Checks engineering design documents against a standards/rules set and
reports traceable findings:

- Voltage/current mismatches for the same equipment tag across documents
- Clearances below the standard minimum
- Non-standard voltage levels
- Missing mandatory ratings
- Inconsistent tagging (e.g. `TRF-01` vs `TRF-1`)
- BOM ↔ design-document mismatches
- Missing document-control fields (revision/approval)

Every finding shows severity, the standard clause, a suggested fix, and its
exact source (document + line + text). Experts can accept/reject findings;
rejected patterns are stored in `feedback.json` and suppressed in future
runs, so the agent improves with expert review.

## Demo result (synthetic sample data)

One-click demo on 3 synthetic substation documents + a standards file:

- **9 equipment tags, 16 mentions traced, 11 findings**
- Critical: clearance `LA-401: 2.4 m` vs minimum `3.0 m`
- High: voltage mismatch `CB-101: 220 kV vs 110 kV`

## Run (no dependencies, Python 3 only)

```
python app.py
```

Then open http://localhost:8765 and click **Run the one-click demo**, or
upload your own documents (TXT / CSV BOM / DXF text / extracted PDF text)
plus a standards file (plain text or JSON) and click **Run compliance check**.

On Windows: `py app.py` works too. Change port with `PORT=9000 python app.py`.

## Files

- `app.py` — server + extraction + rule engine + web UI (stdlib only)
- `sample_data/` — synthetic substation documents with planted
  inconsistencies + `standards.txt` (demo dataset)
- `screenshots/` — prototype UI screenshots
- `index.html` — static landing page (GitHub Pages)
- `feedback.json` — created at runtime from expert accept/reject decisions

## Honest scope / next steps toward a PoC

This is an early prototype: text-layer extraction (tags, kV, A, clearances)
and a deterministic rule engine. A PoC with Elia would add native parsers
(DWG/DXF geometry, IFC/Revit 3D models, PDF drawing OCR), an LLM layer for
semantic clause matching, integration with Elia's document management, and
evaluation on real (anonymised) project data with senior-engineer review.

By Muhammad Umer Mubarik — AI engineer.
