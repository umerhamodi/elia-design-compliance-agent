const assert = require('assert');
const fs = require('fs'), path = require('path');
const GridLint = require('../engine.js');
const base = path.join(__dirname, '..', 'sample_data');
const docs = fs.readdirSync(base).filter(n => !n.startsWith('standards')).sort()
  .map(n => ({ name: n, text: fs.readFileSync(path.join(base, n), 'utf8') }));
const std = fs.readFileSync(path.join(base, 'standards.txt'), 'utf8');
const r = GridLint.runChecks(docs, std);
assert.strictEqual(r.entities_found, 9);
assert.strictEqual(r.mentions, 16);
assert.strictEqual(r.findings.length, 10);
assert.strictEqual(r.findings[0].rule, 'R2-CLEARANCE');
assert.ok(r.findings[0].clause.includes('STD-6.1'));
assert.ok(!r.findings.some(f => f.title.startsWith('CAP-701: no voltage')), 'CSV voltage parsed');
// uploaded custom document is really checked (the uploaded document itself)
const custom = GridLint.runChecks(
  [{ name: 'mine.txt', text: 'Revision: A\nApproved: X\nCB-9 Breaker 400 kV, clearance 1.0 m\n' }], std);
assert.ok(custom.findings.some(f => f.rule === 'R2-CLEARANCE'));
assert.ok(custom.findings.some(f => f.rule === 'R3-NONSTANDARD-VOLTAGE'));
// expert rejection suppresses the pattern next run
const fb = { decisions: {}, suppressed: [r.findings[0].pattern] };
const r2 = GridLint.runChecks(docs, std, fb);
assert.strictEqual(r2.suppressed_count, 1);
// CSV export shape
assert.ok(GridLint.toCsv(r).split('\n').length === 11);
console.log('engine.test.js: all assertions passed');
