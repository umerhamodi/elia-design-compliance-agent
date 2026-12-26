#!/usr/bin/env python3
"""GridLint AI - Design Review & AI Compliance Agent.
Stdlib only. Run: python app.py  -> http://localhost:8765
Serves the same UI as the live demo (index.html + engine.js + ui.js)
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

def demo_payload():
    docs = []
    for name in sorted(os.listdir(os.path.join(BASE, "sample_data"))):
        if name.startswith("standards"): continue
        with open(os.path.join(BASE, "sample_data", name)) as f:
            docs.append({"name": name, "text": f.read()})
    with open(os.path.join(BASE, "sample_data", "standards.txt")) as f:
        std = f.read()
    return docs, std

HTML = r"""<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Design Review &amp; AI Compliance Agent</title>
<style>
:root{--ink:#1d1d1f;--gray:#6e6e73;--faint:#86868b;--bg:#fbfbfd;--card:#fff;
--line:rgba(0,0,0,.08);--blue:#0071e3;--blue-d:#0066cc}
*{margin:0;padding:0;box-sizing:border-box}
html{scroll-behavior:smooth}
body{font-family:-apple-system,BlinkMacSystemFont,"SF Pro Display","Helvetica Neue",Helvetica,Arial,sans-serif;
background:var(--bg);color:var(--ink);-webkit-font-smoothing:antialiased;line-height:1.47}
nav{position:fixed;top:0;left:0;right:0;z-index:50;height:52px;display:flex;align-items:center;
justify-content:space-between;padding:0 28px;background:rgba(251,251,253,.72);
backdrop-filter:saturate(180%) blur(20px);-webkit-backdrop-filter:saturate(180%) blur(20px);
border-bottom:1px solid var(--line);font-size:13px}
nav .brand{font-weight:600;letter-spacing:-.01em}
nav .links{color:var(--gray);display:flex;gap:28px}
nav .links a{color:inherit;text-decoration:none;transition:color .25s}
nav .links a:hover{color:var(--ink)}
.wrap{max-width:1024px;margin:0 auto;padding:0 24px}
.hero{padding:168px 0 72px;text-align:center}
.eyebrow{color:#b64400;font-size:15px;font-weight:600;letter-spacing:.01em;margin-bottom:14px}
h1{font-size:clamp(44px,7vw,76px);line-height:1.05;font-weight:700;letter-spacing:-.022em}
h1 .grad{background:linear-gradient(92deg,#0090ff,#a259ff 55%,#ff6482);
-webkit-background-clip:text;background-clip:text;color:transparent}
.hero p{max-width:680px;margin:26px auto 0;font-size:clamp(18px,2.4vw,24px);
line-height:1.42;color:var(--gray);font-weight:500;letter-spacing:-.01em}
.cta{margin-top:38px;display:flex;gap:18px;justify-content:center;align-items:center;flex-wrap:wrap}
.btn{display:inline-block;background:var(--blue);color:#fff;border:0;cursor:pointer;
font:inherit;font-size:17px;font-weight:500;padding:13px 30px;border-radius:980px;
transition:background .25s,transform .25s;text-decoration:none}
.btn:hover{background:var(--blue-d)}
.btn:active{transform:scale(.98)}
.btn.ghost{background:transparent;color:var(--blue-d);padding:13px 6px}
.btn.ghost:hover{text-decoration:underline}
.stats{display:flex;justify-content:center;gap:clamp(32px,8vw,96px);padding:56px 0 8px;text-align:center}
.stat b{display:block;font-size:clamp(36px,5vw,52px);font-weight:700;letter-spacing:-.02em}
.stat span{color:var(--gray);font-size:14px}
section{padding:72px 0 8px}
.kicker{color:var(--faint);font-size:14px;font-weight:600;text-transform:uppercase;letter-spacing:.08em}
h2{font-size:clamp(32px,4.6vw,48px);font-weight:700;letter-spacing:-.02em;line-height:1.1;margin:10px 0 14px}
.lede{color:var(--gray);font-size:19px;max-width:640px}
.panel{background:var(--card);border:1px solid var(--line);border-radius:28px;
padding:40px;margin-top:36px;box-shadow:0 12px 40px rgba(0,0,0,.05)}
.drop{border:1.5px dashed rgba(0,0,0,.18);border-radius:20px;padding:44px 24px;text-align:center;
transition:border-color .25s,background .25s}
.drop:hover{border-color:var(--blue);background:rgba(0,113,227,.03)}
.drop .big{font-size:21px;font-weight:600;letter-spacing:-.01em}
.drop .small{color:var(--gray);font-size:14px;margin:8px 0 22px}
input[type=file]{display:none}
textarea{width:100%;min-height:150px;border:1px solid var(--line);border-radius:18px;
padding:18px 20px;font:15px/1.55 ui-monospace,SFMono-Regular,Menlo,monospace;color:var(--ink);
background:#f5f5f7;resize:vertical;outline:none;transition:border-color .25s,background .25s}
textarea:focus{border-color:var(--blue);background:#fff}
.runbar{display:flex;align-items:center;gap:22px;flex-wrap:wrap;margin-top:36px}
#summary{color:var(--gray);font-size:15px}
#results{padding:24px 0 40px;display:grid;gap:20px}
.finding{background:var(--card);border:1px solid var(--line);border-radius:24px;padding:32px 36px;
box-shadow:0 8px 30px rgba(0,0,0,.04);opacity:0;transform:translateY(18px);
animation:rise .7s cubic-bezier(.22,.61,.36,1) forwards}
@keyframes rise{to{opacity:1;transform:none}}
.f-top{display:flex;align-items:center;gap:12px;flex-wrap:wrap}
.pill{font-size:12px;font-weight:600;letter-spacing:.04em;text-transform:uppercase;
padding:5px 12px;border-radius:980px}
.sev-Critical{background:rgba(255,59,48,.12);color:#d70015}
.sev-High{background:rgba(255,149,0,.14);color:#b25000}
.sev-Medium{background:rgba(255,204,0,.18);color:#8a6d00}
.sev-Low{background:rgba(0,0,0,.06);color:var(--gray)}
.rule{color:var(--faint);font-size:13px;font-family:ui-monospace,Menlo,monospace}
.finding h3{font-size:24px;font-weight:600;letter-spacing:-.015em;line-height:1.25;margin:16px 0 8px}
.finding p{color:var(--gray);font-size:16px}
.meta{margin-top:20px;display:grid;gap:10px;font-size:15px}
.meta b{color:var(--ink);font-weight:600}
.src{background:#f5f5f7;border-radius:12px;padding:12px 16px;margin-top:10px;
font:13px/1.6 ui-monospace,SFMono-Regular,Menlo,monospace;color:#3a3a3c;word-break:break-word}
.src .loc{color:var(--blue-d);font-weight:600}
.review{margin-top:26px;padding-top:22px;border-top:1px solid var(--line);
display:flex;align-items:center;gap:12px;flex-wrap:wrap}
.review span{color:var(--gray);font-size:14px;margin-right:4px}
.chip{font:inherit;font-size:14px;font-weight:500;padding:8px 18px;border-radius:980px;
border:1px solid rgba(0,0,0,.16);background:#fff;color:var(--ink);cursor:pointer;
transition:all .25s}
.chip:hover{border-color:var(--ink)}
.chip.accept:hover{background:#248a3d;border-color:#248a3d;color:#fff}
.chip.reject:hover{background:#d70015;border-color:#d70015;color:#fff}
.decision{font-size:14px;font-weight:600;color:#248a3d;text-transform:capitalize}
.empty{text-align:center;padding:80px 24px;color:var(--gray)}
.empty .big{font-size:32px;font-weight:700;color:var(--ink);letter-spacing:-.02em;margin-bottom:10px}
footer{border-top:1px solid var(--line);margin-top:80px;padding:28px 0 44px;
color:var(--faint);font-size:13px;display:flex;justify-content:space-between;gap:20px;flex-wrap:wrap}
.reveal{opacity:0;transform:translateY(28px);transition:opacity .9s ease,transform .9s cubic-bezier(.22,.61,.36,1)}
.reveal.in{opacity:1;transform:none}
@media(max-width:640px){nav .links{display:none}.panel{padding:26px}.finding{padding:26px 22px}
.hero{padding-top:128px}}
</style></head><body>
<nav><div class="brand">Compliance Agent</div>
<div class="links"><a href="#documents">Documents</a><a href="#standards">Standards</a>
<a href="#results">Findings</a></div></nav>

<header class="hero wrap reveal in">
<div class="eyebrow">Elia Group Innovation Accelerator · Challenge 04</div>
<h1>Design review,<br><span class="grad">checked by AI.</span></h1>
<p>Every drawing, document and bill of materials — checked against your standards
in seconds. Every finding traceable to its exact source.</p>
<div class="cta"><button class="btn" onclick="demo()">Run the one-click demo</button>
<a class="btn ghost" href="#documents">Use your own documents &rsaquo;</a></div>
<div class="stats">
<div class="stat"><b id="stat-tags">–</b><span>equipment tags</span></div>
<div class="stat"><b id="stat-mentions">–</b><span>mentions traced</span></div>
<div class="stat"><b id="stat-findings">–</b><span>findings</span></div>
</div></header>

<main class="wrap">
<section id="documents" class="reveal">
<div class="kicker">Step 01</div><h2>Your documents.</h2>
<p class="lede">Engineering documents in any form — PDF text, TXT, DXF text or a CSV
bill of materials. Nothing leaves this machine.</p>
<div class="panel"><div class="drop">
<div class="big">Drop your design documents here</div>
<div class="small">Single-line diagrams · equipment schedules · BOM · specifications</div>
<label class="btn" for="files">Choose files</label>
<input type="file" id="files" multiple accept=".txt,.csv,.dxf,.md,.pdf">
</div></div></section>

<section id="standards" class="reveal">
<div class="kicker">Step 02</div><h2>The standard.</h2>
<p class="lede">Paste the rules your design must obey — clearances, voltage levels,
mandatory fields, clauses. Plain text or JSON.</p>
<div class="panel">
<textarea id="std" placeholder="Paste standards text or JSON (min clearance, allowed voltages, clauses)…"></textarea>
<div class="runbar"><button class="btn" onclick="check()">Run compliance check</button>
<span id="summary"></span></div>
</div></section>

<section class="reveal" style="padding-bottom:0">
<div class="kicker">Step 03</div><h2>Findings.</h2>
<p class="lede">Ranked by severity. Accept what is real, reject what is not —
the agent learns from every expert decision.</p></section>
<div id="results"></div>
</main>

<footer class="wrap"><span>Design Review &amp; AI Compliance Agent — working prototype.</span>
<span>Applications close 15 March 2027.</span></footer>

<script>
let docs=[];
document.getElementById('files').onchange=async e=>{docs=[];
 for(const f of e.target.files){docs.push({name:f.name,text:await f.text()});}
 document.getElementById('summary').textContent=docs.length+' file(s) loaded';};
async function demo(){const r=await fetch('/api/demo');const d=await r.json();
 docs=d.docs;document.getElementById('std').value=d.standards;await check();
 document.getElementById('results').scrollIntoView({behavior:'smooth',block:'start'});}
async function check(){const r=await fetch('/api/check',{method:'POST',
 headers:{'Content-Type':'application/json'},
 body:JSON.stringify({docs,standards:document.getElementById('std').value})});
 render(await r.json());}
function count(id,v){const el=document.getElementById(id);const t0=performance.now();
 const step=t=>{const p=Math.min(1,(t-t0)/700);el.textContent=Math.round(v*p);
  if(p<1)requestAnimationFrame(step)};requestAnimationFrame(step);}
function render(d){
 count('stat-tags',d.entities_found);count('stat-mentions',d.mentions);
 count('stat-findings',d.findings.length);
 document.getElementById('summary').textContent=
 `${d.entities_found} equipment tags · ${d.mentions} mentions · ${d.findings.length} findings`+
 (d.suppressed_count?` · ${d.suppressed_count} suppressed by expert feedback`:'');
 document.getElementById('results').innerHTML=d.findings.map((f,i)=>`
 <article class="finding" style="animation-delay:${i*70}ms">
 <div class="f-top"><span class="pill sev-${f.severity}">${f.severity}</span>
 <span class="rule">${f.rule}</span></div>
 <h3>${f.title}</h3><p>${f.detail}</p>
 <div class="meta"><div><b>Standard.</b> ${f.clause}</div>
 <div><b>Suggested fix.</b> ${f.suggested_fix}</div></div>
 ${f.sources.map(s=>`<div class="src"><span class="loc">${s.doc} · line ${s.line}</span><br>${s.text}</div>`).join('')}
 <div class="review"><span>Expert review</span>
 <button class="chip accept" onclick="decide('${f.key}','accepted','${f.pattern.replace(/'/g,'')}')">Accept</button>
 <button class="chip reject" onclick="decide('${f.key}','rejected','${f.pattern.replace(/'/g,'')}')">Reject · suppress pattern</button>
 <span class="decision">${f.decision||''}</span></div></article>`).join('')
 ||'<div class="empty"><div class="big">All clear.</div>No findings — the design meets the standard.</div>';}
async function decide(key,decision,pattern){await fetch('/api/feedback',{method:'POST',
 headers:{'Content-Type':'application/json'},body:JSON.stringify({key,decision,pattern})});check();}
const io=new IntersectionObserver(es=>es.forEach(e=>{if(e.isIntersecting){
 e.target.classList.add('in');io.unobserve(e.target)}}),{threshold:.12});
document.querySelectorAll('.reveal').forEach(el=>io.observe(el));
</script></body></html>"""

class H(BaseHTTPRequestHandler):
    def _json(self, obj, code=200):
        body = json.dumps(obj).encode()
        self.send_response(code); self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body))); self.end_headers()
        self.wfile.write(body)
    def do_GET(self):
        if self.path == "/api/demo":
            docs, std = demo_payload(); self._json({"docs": docs, "standards": std})
        elif self.path == "/api/health":
            self._json({"status": "ok"})
        else:
            name = {"/": "index.html", "/index.html": "index.html",
                    "/engine.js": "engine.js", "/ui.js": "ui.js"}.get(self.path.split("?")[0])
            path = os.path.join(BASE, name) if name else None
            if path and os.path.isfile(path):
                with open(path, "rb") as f: body = f.read()
                ctype = "text/javascript" if name.endswith(".js") else "text/html; charset=utf-8"
            else:
                body = HTML.encode(); ctype = "text/html; charset=utf-8"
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
