#!/usr/bin/env python3
"""GridLint AI - Design Review & AI Compliance Agent.
Stdlib only. Run: python app.py  -> http://localhost:8765
Serves the web app (index.html + engine.js + store.js + ui.js)
plus a JSON API mirroring the browser engine.
"""
import json, re, os, hashlib
from http.server import BaseHTTPRequestHandler, HTTPServer
from collections import defaultdict

BASE = os.path.dirname(os.path.abspath(__file__))
FEEDBACK = os.path.join(BASE, "feedback.json")

EQUIP_RE = re.compile(r"\b([A-Z]{2,4}-\d{1,4}[A-Z]?)\b")
VOLT_RE = re.compile(r"(\d+(?:\.\d+)?)\s*kV", re.I)
CLEAR_RE = re.compile(r"clearance[^0-9]*(\d+(?:\.\d+)?)\s*m\b", re.I)
CURRENT_RE = re.compile(r"(\d+(?:\.\d+)?)\s*A\b")

def load_feedback():
    try:
        with open(FEEDBACK) as f: return json.load(f)
    except Exception: return {"decisions": {}, "suppressed": []}

def save_feedback(d):
    with open(FEEDBACK, "w") as f: json.dump(d, f, indent=2)

def parse_standards(text):
    std = {"min_clearance_m": 3.0, "allowed_voltages_kv": [110, 220, 380],
           "mandatory_fields": ["voltage", "rating"], "clauses": {}}
    try:
        j = json.loads(text)
        std.update(j); return std
    except Exception:
        pass
    m = re.search(r"min(?:imum)?[ _-]*clearance[^0-9]*(\d+(?:\.\d+)?)", text, re.I)
    if m: std["min_clearance_m"] = float(m.group(1))
    allowed = " ".join(l for l in text.splitlines() if "allowed" in l.lower())
    vs = [float(v) for v in re.findall(r"(\d+(?:\.\d+)?)\s*kV", allowed)]
    if vs: std["allowed_voltages_kv"] = sorted(set(vs))
    for line in text.splitlines():
        m = re.match(r"\s*([\w.]+)\s*[:=]\s*(.+)", line)
        if m: std["clauses"][m.group(1)] = m.group(2).strip()
    return std

def extract(docs):
    """docs: [{name, text}] -> entities with traceability (doc, line).
    CSV BOMs: voltage_kv / current_a / clearance_m columns are read by header."""
    import csv, io
    entities = []
    for doc in docs:
        lines = doc["text"].splitlines()
        header = None
        if doc["name"].lower().endswith(".csv") and lines:
            h = [c.strip().lower() for c in next(csv.reader(io.StringIO(lines[0])))]
            if any(k in c for c in h for k in ("tag", "voltage", "current", "clearance")):
                header = h
        for i, line in enumerate(lines, 1):
            if header and i == 1:
                continue
            tags = EQUIP_RE.findall(line)
            if not tags:
                continue
            volts = [float(v) for v in VOLT_RE.findall(line)]
            clears = [float(c) for c in CLEAR_RE.findall(line)]
            currents = [float(c) for c in CURRENT_RE.findall(line)]
            if header:
                cells = next(csv.reader(io.StringIO(line)))
                for col, cell in zip(header, cells):
                    try:
                        v = float(cell)
                    except (TypeError, ValueError):
                        continue
                    if "voltage" in col and not volts: volts = [v]
                    if "current" in col and not currents: currents = [v]
                    if "clearance" in col and not clears: clears = [v]
            for eid in tags:
                entities.append({"id": eid, "doc": doc["name"], "line": i,
                                 "text": line.strip(), "voltages": volts,
                                 "clearances": clears, "currents": currents})
    return entities

def finding(rule, severity, title, detail, clause, fix, sources):
    key = hashlib.sha1((rule + title + str(sources)).encode()).hexdigest()[:12]
    return {"key": key, "rule": rule, "severity": severity, "title": title,
            "detail": detail, "clause": clause, "suggested_fix": fix,
            "sources": sources}  # sources: [{doc,line,text}]

def src(e): return {"doc": e["doc"], "line": e["line"], "text": e["text"]}

def run_checks(docs, standards_text):
    std = parse_standards(standards_text or "")
    entities = extract(docs)
    findings = []
    by_id = defaultdict(list)
    for e in entities: by_id[e["id"]].append(e)

    # R1 voltage mismatch for same equipment across docs/lines
    for eid, es in by_id.items():
        volts = {}
        for e in es:
            for v in e["voltages"]: volts.setdefault(v, []).append(e)
        if len(volts) > 1:
            findings.append(finding("R1-VOLTAGE-MISMATCH", "High",
                f"{eid}: inconsistent voltage ratings {sorted(volts)} kV",
                "Same equipment tag carries different voltage ratings across documents/phases.",
                std["clauses"].get("voltage_consistency", "STD-4.2 Equipment ratings shall be consistent across all design documents."),
                f"Confirm correct rating for {eid} and align all documents to it.",
                [src(e) for v in volts.values() for e in v[:1]]))

    # R2 clearance below standard (deduped per tag + value)
    seen = set()
    for e in entities:
        for c in e["clearances"]:
            if c < std["min_clearance_m"] and (e["id"], c) not in seen:
                seen.add((e["id"], c))
                findings.append(finding("R2-CLEARANCE", "Critical",
                    f"{e['id']}: clearance {c} m below minimum {std['min_clearance_m']} m",
                    "Electrical safety clearance does not meet the standard.",
                    std["clauses"].get("min_clearance_clause", std["clauses"].get("clearance_clause", f"STD-6.1 Minimum clearance is {std['min_clearance_m']} m.")),
                    f"Increase clearance to at least {std['min_clearance_m']} m or redesign layout.",
                    [src(e)]))

    # R3 voltage not in allowed set (deduped per tag + value)
    seen = set()
    for e in entities:
        for v in e["voltages"]:
            if std["allowed_voltages_kv"] and v not in std["allowed_voltages_kv"] and (e["id"], v) not in seen:
                seen.add((e["id"], v))
                findings.append(finding("R3-NONSTANDARD-VOLTAGE", "Medium",
                    f"{e['id']}: {v} kV is not a standard voltage level",
                    f"Allowed levels: {std['allowed_voltages_kv']} kV.",
                    std["clauses"].get("voltage_levels", "STD-4.1 Only standard voltage levels shall be used."),
                    "Check for typo or obtain deviation approval.", [src(e)]))

    # R4 equipment mentioned without any voltage anywhere (missing mandatory field)
    for eid, es in by_id.items():
        if not any(e["voltages"] for e in es):
            findings.append(finding("R4-MISSING-FIELD", "Medium",
                f"{eid}: no voltage rating found in any document",
                "Mandatory rating field is missing for this equipment tag.",
                std["clauses"].get("mandatory_fields", "STD-3.3 Every equipment item shall state its voltage rating."),
                f"Add voltage rating for {eid} to the equipment schedule.",
                [src(es[0])]))

    # R5 near-duplicate tags (likely inconsistent tagging, e.g. CB-101 vs CB-101A / TRF-01 vs TRF-1)
    ids = sorted(by_id)
    for i, a in enumerate(ids):
        for b in ids[i+1:]:
            norm = lambda x: re.sub(r"0+(\d)", r"\1", x).rstrip("A")
            if a != b and norm(a) == norm(b):
                findings.append(finding("R5-TAG-INCONSISTENCY", "Medium",
                    f"Tags {a} and {b} may refer to the same equipment",
                    "Tagging differs between documents (leading zero / suffix).",
                    std["clauses"].get("tagging", "STD-3.1 Equipment tags shall follow one naming convention."),
                    f"Use a single tag ({a}) everywhere.",
                    [src(by_id[a][0]), src(by_id[b][0])]))

    # R6 duplicate definition with conflicting current rating
    for eid, es in by_id.items():
        currents = {}
        for e in es:
            for c in e["currents"]: currents.setdefault(c, []).append(e)
        if len(currents) > 1:
            findings.append(finding("R6-CURRENT-MISMATCH", "High",
                f"{eid}: inconsistent current ratings {sorted(currents)} A",
                "Same equipment, different current ratings across documents.",
                std["clauses"].get("rating_consistency", "STD-4.3 Current ratings shall be consistent across documents."),
                f"Confirm correct current rating for {eid}.",
                [src(e) for v in currents.values() for e in v[:1]]))

    # R7 equipment in BOM/CSV but never in a drawing/spec doc (or vice versa)
    bom_ids, other_ids = set(), set()
    for e in entities:
        (bom_ids if e["doc"].lower().endswith(".csv") or "bom" in e["doc"].lower()
         else other_ids).add(e["id"])
    if bom_ids and other_ids:
        for eid in sorted(bom_ids - other_ids):
            findings.append(finding("R7-BOM-ORPHAN", "Low",
                f"{eid}: in BOM but not found in any design document",
                "Procurement list and design documents are out of sync.",
                std["clauses"].get("bom_sync", "STD-7.2 BOM shall match the design documents."),
                f"Add {eid} to design documents or remove from BOM.",
                [src(by_id[eid][0])]))
        for eid in sorted(other_ids - bom_ids):
            findings.append(finding("R7-BOM-MISSING", "Low",
                f"{eid}: in design documents but missing from BOM",
                "Equipment will not be procured if it is not in the BOM.",
                std["clauses"].get("bom_sync", "STD-7.2 BOM shall match the design documents."),
                f"Add {eid} to the BOM.", [src(by_id[eid][0])]))

    # R8 document control: missing revision / approval
    for doc in docs:
        t = doc["text"].lower()
        if doc["name"].lower().endswith(".csv"): continue
        missing = [k for k in ("revision", "approved") if k not in t]
        if missing:
            findings.append(finding("R8-DOC-CONTROL", "Low",
                f"{doc['name']}: missing {', '.join(missing)} information",
                "Document control fields required for traceability are absent.",
                std["clauses"].get("doc_control", "STD-2.1 Documents shall state revision and approval status."),
                "Add revision number and approval status to the document header.",
                [{"doc": doc["name"], "line": 1, "text": doc["text"].splitlines()[0][:120] if doc["text"] else ""}]))

    # expert-review learning: suppress rejected patterns
    fb = load_feedback()
    suppressed = set(fb.get("suppressed", []))
    kept, hidden = [], 0
    for f in findings:
        pattern = f["rule"] + "|" + re.sub(r"[A-Z]{2,4}-\d+[A-Z]?", "TAG", f["title"])
        f["pattern"] = pattern
        f["decision"] = fb.get("decisions", {}).get(f["key"])
        if pattern in suppressed and f["decision"] != "accepted":
            hidden += 1; continue
        kept.append(f)
    order = {"Critical": 0, "High": 1, "Medium": 2, "Low": 3}
    kept.sort(key=lambda f: (order.get(f["severity"], 9), f["title"]))
    counts = {k: sum(1 for f in kept if f["severity"] == k) for k in order}
    penalty = counts["Critical"] * 25 + counts["High"] * 12 + counts["Medium"] * 5 + counts["Low"] * 2
    return {"standards": std, "entities_found": len(by_id),
            "mentions": len(entities), "documents": [d["name"] for d in docs],
            "findings": kept, "severity_counts": counts,
            "compliance_score": max(0, 100 - penalty), "suppressed_count": hidden}

def starter_payload():
    docs = []
    for name in sorted(os.listdir(os.path.join(BASE, "sample_data"))):
        if name.startswith("standards"): continue
        with open(os.path.join(BASE, "sample_data", name)) as f:
            docs.append({"name": name, "text": f.read()})
    with open(os.path.join(BASE, "sample_data", "standards.txt")) as f:
        std = f.read()
    return docs, std


class H(BaseHTTPRequestHandler):
    def _json(self, obj, code=200):
        body = json.dumps(obj).encode()
        self.send_response(code); self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body))); self.end_headers()
        self.wfile.write(body)
    def do_GET(self):
        if self.path == "/api/starter":
            docs, std = starter_payload(); self._json({"docs": docs, "standards": std})
        elif self.path == "/api/health":
            self._json({"status": "ok"})
        else:
            name = {"/": "index.html", "/index.html": "index.html",
                    "/engine.js": "engine.js", "/ui.js": "ui.js", "/store.js": "store.js"}.get(self.path.split("?")[0])
            path = os.path.join(BASE, name) if name else None
            if path and os.path.isfile(path):
                with open(path, "rb") as f: body = f.read()
                ctype = "text/javascript" if name.endswith(".js") else "text/html; charset=utf-8"
            else:
                self._json({"error": "not found"}, 404); return
            self.send_response(200); self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(body))); self.end_headers()
            self.wfile.write(body)
    def do_POST(self):
        data = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))) or b"{}")
        if self.path == "/api/check":
            self._json(run_checks(data.get("docs", []), data.get("standards", "")))
        elif self.path == "/api/feedback":
            fb = load_feedback()
            fb.setdefault("decisions", {})[data["key"]] = data["decision"]
            if data["decision"] == "rejected" and data.get("pattern"):
                if data["pattern"] not in fb.setdefault("suppressed", []):
                    fb["suppressed"].append(data["pattern"])
            save_feedback(fb); self._json({"saved": True})
        else:
            self._json({"error": "not found"}, 404)
    def log_message(self, *a): pass

if __name__ == "__main__":
    port = int(os.environ.get("PORT", "8765"))
    print(f"Open http://localhost:{port}")
    HTTPServer(("0.0.0.0", port), H).serve_forever()
