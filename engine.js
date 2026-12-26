/* GridLint AI compliance engine — shared by the live demo (browser) and Node tests.
   Deterministic, dependency-free. Mirrors the rule engine in app.py. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.GridLint = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  var EQUIP = /\b([A-Z]{2,4}-\d{1,4}[A-Z]?)\b/g;
  var VOLT = /(\d+(?:\.\d+)?)\s*kV/gi;
  var CLEAR = /clearance[^0-9]*(\d+(?:\.\d+)?)\s*m\b/gi;
  var CURRENT = /(\d+(?:\.\d+)?)\s*A\b/g;

  function hash(s) { var h = 5381; for (var i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0; return h.toString(16); }
  function nums(re, line) { var out = [], m; re.lastIndex = 0; while ((m = re.exec(line))) out.push(parseFloat(m[1])); return out; }

  function parseStandards(text) {
    var std = { min_clearance_m: 3.0, allowed_voltages_kv: [110, 220, 380], mandatory_fields: ['voltage'], clauses: {} };
    text = text || '';
    try { var j = JSON.parse(text); for (var k in j) std[k] = j[k]; return std; } catch (e) { /* plain text */ }
    var m = text.match(/min(?:imum)?[ _-]*clearance[^0-9]*(\d+(?:\.\d+)?)/i);
    if (m) std.min_clearance_m = parseFloat(m[1]);
    var vs = nums(VOLT, text);
    // only treat voltages on an "allowed" line as the allowed set
    var allowedLine = text.split(/\n/).filter(function (l) { return /allowed/i.test(l); }).join(' ');
    var av = nums(VOLT, allowedLine);
    if (av.length) std.allowed_voltages_kv = Array.from(new Set(av)).sort(function (a, b) { return a - b; });
    text.split(/\n/).forEach(function (line) {
      var mm = line.match(/^\s*([\w.]+)\s*[:=]\s*(.+)/);
      if (mm) std.clauses[mm[1]] = mm[2].trim();
    });
    return std;
  }

  function splitCsv(line) {
    var out = [], cur = '', q = false;
    for (var i = 0; i < line.length; i++) {
      var c = line[i];
      if (q) { if (c === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
      else if (c === '"') q = true;
      else if (c === ',') { out.push(cur.trim()); cur = ''; }
      else cur += c;
    }
    out.push(cur.trim()); return out;
  }

  function extract(docs) {
    var entities = [];
    docs.forEach(function (doc) {
      var lines = (doc.text || '').split(/\r?\n/);
      var header = null;
      if (/\.csv$/i.test(doc.name) && lines.length) {
        var h = splitCsv(lines[0]).map(function (x) { return x.toLowerCase(); });
        if (h.some(function (x) { return /tag|voltage|current|clearance/.test(x); })) header = h;
      }
      lines.forEach(function (line, idx) {
        if (header && idx === 0) return;
        var tags = [], m; EQUIP.lastIndex = 0;
        while ((m = EQUIP.exec(line))) tags.push(m[1]);
        if (!tags.length) return;
        var volts = nums(VOLT, line), clears = nums(CLEAR, line), currents = nums(CURRENT, line);
        if (header) {
          var cells = splitCsv(line);
          header.forEach(function (col, ci) {
            var v = parseFloat(cells[ci]);
            if (isNaN(v)) return;
            if (/voltage/.test(col) && !volts.length) volts = [v];
            if (/current/.test(col) && !currents.length) currents = [v];
            if (/clearance/.test(col) && !clears.length) clears = [v];
          });
        }
        tags.forEach(function (id) {
          entities.push({ id: id, doc: doc.name, line: idx + 1, text: line.trim(),
            voltages: volts, clearances: clears, currents: currents });
        });
      });
    });
    return entities;
  }

  function runChecks(docs, standardsText, feedback) {
    feedback = feedback || { decisions: {}, suppressed: [] };
    var std = parseStandards(standardsText);
    var entities = extract(docs);
    var byId = {};
    entities.forEach(function (e) { (byId[e.id] = byId[e.id] || []).push(e); });
    var findings = [];
    function src(e) { return { doc: e.doc, line: e.line, text: e.text }; }
    function add(rule, severity, title, detail, clause, fix, sources) {
      findings.push({ key: hash(rule + title + JSON.stringify(sources)), rule: rule, severity: severity,
        title: title, detail: detail, clause: clause, suggested_fix: fix, sources: sources,
        pattern: rule + '|' + title.replace(/[A-Z]{2,4}-\d+[A-Z]?/g, 'TAG'), decision: null });
    }
    function clause() { for (var i = 0; i < arguments.length - 1; i++) if (std.clauses[arguments[i]]) return std.clauses[arguments[i]]; return arguments[arguments.length - 1]; }

    Object.keys(byId).forEach(function (eid) {           // R1 voltage mismatch
      var volts = {};
      byId[eid].forEach(function (e) { e.voltages.forEach(function (v) { (volts[v] = volts[v] || []).push(e); }); });
      var keys = Object.keys(volts).map(Number).sort(function (a, b) { return a - b; });
      if (keys.length > 1) add('R1-VOLTAGE-MISMATCH', 'High',
        eid + ': inconsistent voltage ratings [' + keys.join(', ') + '] kV',
        'Same equipment tag carries different voltage ratings across documents.',
        clause('voltage_consistency', 'STD-4.2 Equipment ratings shall be consistent across all design documents.'),
        'Confirm the correct rating for ' + eid + ' and align all documents to it.',
        keys.map(function (v) { return src(volts[v][0]); }));
    });

    var seenClear = {};
    entities.forEach(function (e) {                      // R2 clearance
      e.clearances.forEach(function (c) {
        var k = e.id + '|' + c;
        if (c < std.min_clearance_m && !seenClear[k]) {
          seenClear[k] = 1;
          add('R2-CLEARANCE', 'Critical',
            e.id + ': clearance ' + c + ' m below minimum ' + std.min_clearance_m + ' m',
            'Electrical safety clearance does not meet the standard.',
            clause('min_clearance_clause', 'clearance_clause', 'STD-6.1 Minimum clearance is ' + std.min_clearance_m + ' m.'),
            'Increase clearance to at least ' + std.min_clearance_m + ' m or redesign the layout.', [src(e)]);
        }
      });
    });

    var seenVolt = {};
    entities.forEach(function (e) {                      // R3 non-standard voltage
      e.voltages.forEach(function (v) {
        var k = e.id + '|' + v;
        if (std.allowed_voltages_kv.length && std.allowed_voltages_kv.indexOf(v) === -1 && !seenVolt[k]) {
          seenVolt[k] = 1;
          add('R3-NONSTANDARD-VOLTAGE', 'Medium',
            e.id + ': ' + v + ' kV is not a standard voltage level',
            'Allowed levels: [' + std.allowed_voltages_kv.join(', ') + '] kV.',
            clause('voltage_levels', 'STD-4.1 Only standard voltage levels shall be used.'),
            'Check for a typo or obtain deviation approval.', [src(e)]);
        }
      });
    });

    Object.keys(byId).forEach(function (eid) {           // R4 missing mandatory rating
      if (!byId[eid].some(function (e) { return e.voltages.length; }))
        add('R4-MISSING-FIELD', 'Medium', eid + ': no voltage rating found in any document',
          'Mandatory rating field is missing for this equipment tag.',
          clause('mandatory_fields', 'STD-3.3 Every equipment item shall state its voltage rating.'),
          'Add the voltage rating for ' + eid + ' to the equipment schedule.', [src(byId[eid][0])]);
    });

    var ids = Object.keys(byId).sort();                  // R5 near-duplicate tags
    function norm(x) { return x.replace(/0+(\d)/g, '$1').replace(/A$/, ''); }
    for (var i = 0; i < ids.length; i++) for (var j = i + 1; j < ids.length; j++) {
      if (norm(ids[i]) === norm(ids[j]))
        add('R5-TAG-INCONSISTENCY', 'Medium',
          'Tags ' + ids[i] + ' and ' + ids[j] + ' may refer to the same equipment',
          'Tagging differs between documents (leading zero / suffix).',
          clause('tagging', 'STD-3.1 Equipment tags shall follow one naming convention across disciplines.'),
          'Use a single tag (' + ids[i] + ') everywhere.', [src(byId[ids[i]][0]), src(byId[ids[j]][0])]);
    }

    Object.keys(byId).forEach(function (eid) {           // R6 current mismatch
      var cur = {};
      byId[eid].forEach(function (e) { e.currents.forEach(function (c) { (cur[c] = cur[c] || []).push(e); }); });
      var keys = Object.keys(cur).map(Number).sort(function (a, b) { return a - b; });
      if (keys.length > 1) add('R6-CURRENT-MISMATCH', 'High',
        eid + ': inconsistent current ratings [' + keys.join(', ') + '] A',
        'Same equipment, different current ratings across documents.',
        clause('rating_consistency', 'STD-4.3 Current ratings shall be consistent across documents.'),
        'Confirm the correct current rating for ' + eid + '.',
        keys.map(function (c) { return src(cur[c][0]); }));
    });

    var bom = {}, other = {};                            // R7 BOM sync
    entities.forEach(function (e) {
      if (/\.csv$/i.test(e.doc) || /bom/i.test(e.doc)) bom[e.id] = 1; else other[e.id] = 1;
    });
    if (Object.keys(bom).length && Object.keys(other).length) {
      Object.keys(bom).filter(function (id) { return !other[id]; }).sort().forEach(function (eid) {
        add('R7-BOM-ORPHAN', 'Low', eid + ': in BOM but not found in any design document',
          'Procurement list and design documents are out of sync.',
          clause('bom_sync', 'STD-7.2 BOM shall match the design documents.'),
          'Add ' + eid + ' to the design documents or remove it from the BOM.', [src(byId[eid][0])]);
      });
      Object.keys(other).filter(function (id) { return !bom[id]; }).sort().forEach(function (eid) {
        add('R7-BOM-MISSING', 'Low', eid + ': in design documents but missing from BOM',
          'Equipment will not be procured if it is not in the BOM.',
          clause('bom_sync', 'STD-7.2 BOM shall match the design documents.'),
          'Add ' + eid + ' to the BOM.', [src(byId[eid][0])]);
      });
    }

    docs.forEach(function (doc) {                        // R8 document control
      if (/\.csv$/i.test(doc.name)) return;
      var t = (doc.text || '').toLowerCase();
      var missing = ['revision', 'approved'].filter(function (k) { return t.indexOf(k) === -1; });
      if (missing.length)
        add('R8-DOC-CONTROL', 'Low', doc.name + ': missing ' + missing.join(', ') + ' information',
          'Document control fields required for traceability are absent.',
          clause('doc_control', 'STD-2.1 Documents shall state revision and approval status.'),
          'Add revision number and approval status to the document header.',
          [{ doc: doc.name, line: 1, text: ((doc.text || '').split(/\n/)[0] || '').slice(0, 120) }]);
    });

    var suppressed = new Set(feedback.suppressed || []);
    var kept = [], hidden = 0;
    findings.forEach(function (f) {
      f.decision = (feedback.decisions || {})[f.key] || null;
      if (suppressed.has(f.pattern) && f.decision !== 'accepted') { hidden++; return; }
      kept.push(f);
    });
    var order = { Critical: 0, High: 1, Medium: 2, Low: 3 };
    kept.sort(function (a, b) { return order[a.severity] - order[b.severity] || a.title.localeCompare(b.title); });
    var counts = { Critical: 0, High: 0, Medium: 0, Low: 0 };
    kept.forEach(function (f) { counts[f.severity]++; });
    var penalty = counts.Critical * 25 + counts.High * 12 + counts.Medium * 5 + counts.Low * 2;
    return { standards: std, entities_found: ids.length, mentions: entities.length,
      documents: docs.map(function (d) { return d.name; }), findings: kept,
      severity_counts: counts, suppressed_count: hidden,
      compliance_score: Math.max(0, 100 - penalty) };
  }

  function toCsv(result) {
    function esc(v) { v = String(v == null ? '' : v); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }
    var rows = [['severity', 'rule', 'title', 'detail', 'clause', 'suggested_fix', 'sources', 'decision']];
    result.findings.forEach(function (f) {
      rows.push([f.severity, f.rule, f.title, f.detail, f.clause, f.suggested_fix,
        f.sources.map(function (s) { return s.doc + ':' + s.line; }).join('; '), f.decision || '']);
    });
    return rows.map(function (r) { return r.map(esc).join(','); }).join('\n');
  }

  return { parseStandards: parseStandards, extract: extract, runChecks: runChecks, toCsv: toCsv };
});
