'use strict';
const SAMPLE_DOCS = [
 {name:'01_single_line_diagram.txt',text:`Substation Alpha - Single Line Diagram (extract)
Revision: C
Approved: J. Engineer
TRF-01 Power transformer 220 kV, 2000 A
CB-101 Circuit breaker 220 kV, 3150 A, clearance 3.5 m
DS-201 Disconnector 220 kV, 2000 A, clearance 3.2 m
VT-301 Voltage transformer 220 kV
LA-401 Surge arrester 220 kV, clearance 2.4 m
`},
 {name:'02_equipment_schedule.txt',text:`Substation Alpha - Equipment Schedule
Revision: B
TRF-1 Power transformer 220 kV, 2500 A
CB-101 Circuit breaker 110 kV, 3150 A
DS-201 Disconnector 220 kV, 2000 A
CT-501 Current transformer, ratio 2000/1
ES-601 Earthing switch 245 kV, clearance 3.8 m
`},
 {name:'03_bom.csv',text:`tag,description,voltage_kv,current_a
TRF-01,Power transformer,220,2000
CB-101,Circuit breaker,220,3150
DS-201,Disconnector,220,2000
VT-301,Voltage transformer,220,
LA-401,Surge arrester,220,
CAP-701,Capacitor bank,110,600
`}];
const SAMPLE_STD = `Design standard (synthetic excerpt for prototype)
min_clearance: 3.0 m
allowed voltage levels: 110 kV, 220 kV, 380 kV
voltage_consistency: STD-4.2 Equipment ratings shall be consistent across all design documents.
min_clearance_clause: STD-6.1 Minimum phase-to-earth clearance is 3.0 m at 220 kV.
tagging: STD-3.1 Equipment tags shall follow one naming convention across disciplines.
mandatory_fields: STD-3.3 Every equipment item shall state its voltage rating.
`;

let docs = [], result = null;
let feedback = loadFeedback();

function loadFeedback(){ try{ return JSON.parse(localStorage.getItem('gridlint-feedback')) || {decisions:{},suppressed:[]}; }
  catch(e){ return {decisions:{},suppressed:[]}; } }
function saveFeedback(){ try{ localStorage.setItem('gridlint-feedback', JSON.stringify(feedback)); }catch(e){} }
const $ = id => document.getElementById(id);
const esc = s => String(s==null?'':s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

function renderDocList(){
  $('doclist').innerHTML = docs.length ? docs.map((d,i)=>
    `<li><span>${esc(d.name)}</span><span class="docmeta">${d.text.split(/\n/).length} lines · ${(new Blob([d.text]).size/1024).toFixed(1)} KB</span>
     <button class="chip" data-remove="${i}" aria-label="Remove ${esc(d.name)}">Remove</button></li>`).join('')
    : '<li class="docmeta">No documents loaded yet — load the sample or add your own.</li>';
  document.querySelectorAll('[data-remove]').forEach(b=>b.onclick=()=>{docs.splice(+b.dataset.remove,1);renderDocList();});
}
async function addFiles(fileList){
  for(const f of fileList){ docs.push({name:f.name, text:await f.text()}); }
  renderDocList();
  $('summary').textContent = docs.length + ' document(s) loaded. Run the compliance check.';
}
function loadSample(){ docs = JSON.parse(JSON.stringify(SAMPLE_DOCS)); $('std').value = SAMPLE_STD; renderDocList(); run(); }
function run(){
  if(!docs.length){ $('summary').textContent = 'Add at least one document first (or load the sample).'; return; }
  result = GridLint.runChecks(docs, $('std').value, feedback);
  render();
}
function visibleFindings(){
  if(!result) return [];
  const sev = $('filter-sev').value, q = $('filter-q').value.trim().toLowerCase();
  return result.findings.filter(f =>
    (sev==='All' || f.severity===sev) &&
    (!q || (f.title+' '+f.rule+' '+f.detail+' '+f.clause).toLowerCase().includes(q)));
}
function countUp(id,v){ const el=$(id), t0=performance.now();
  const step=t=>{const p=Math.min(1,(t-t0)/700); el.textContent=Math.round(v*p); if(p<1)requestAnimationFrame(step);};
  requestAnimationFrame(step); }
function render(){
  if(!result) return;
  countUp('stat-tags',result.entities_found); countUp('stat-mentions',result.mentions);
  countUp('stat-findings',result.findings.length); countUp('stat-score',result.compliance_score);
  const c = result.severity_counts;
  $('summary').textContent = `${result.entities_found} equipment tags · ${result.mentions} mentions · ` +
    `${result.findings.length} findings (Critical ${c.Critical} · High ${c.High} · Medium ${c.Medium} · Low ${c.Low})` +
    (result.suppressed_count ? ` · ${result.suppressed_count} suppressed by expert feedback` : '');
  const list = visibleFindings();
  $('results').innerHTML = list.map((f,i)=>`
   <article class="finding" style="animation-delay:${Math.min(i,12)*60}ms">
    <div class="f-top"><span class="pill sev-${f.severity}">${f.severity}</span><span class="rule">${esc(f.rule)}</span>
    ${f.decision?`<span class="decision">${esc(f.decision)}</span>`:''}</div>
    <h3>${esc(f.title)}</h3><p>${esc(f.detail)}</p>
    <div class="meta"><div><b>Standard.</b> ${esc(f.clause)}</div>
    <div><b>Suggested fix.</b> ${esc(f.suggested_fix)}</div></div>
    ${f.sources.map(s=>`<div class="src"><span class="loc">${esc(s.doc)} · line ${s.line}</span><br>${esc(s.text)}</div>`).join('')}
    <div class="review"><span>Expert review</span>
     <button class="chip accept" data-decide="accepted" data-key="${f.key}" data-pattern="${esc(f.pattern)}">Accept</button>
     <button class="chip reject" data-decide="rejected" data-key="${f.key}" data-pattern="${esc(f.pattern)}">Reject · suppress pattern</button>
    </div></article>`).join('')
   || '<div class="empty"><div class="big">All clear.</div>No findings match — the design meets the standard, or filters hide them.</div>';
  document.querySelectorAll('[data-decide]').forEach(b=>b.onclick=()=>{
    feedback.decisions[b.dataset.key]=b.dataset.decide;
    if(b.dataset.decide==='rejected' && !feedback.suppressed.includes(b.dataset.pattern))
      feedback.suppressed.push(b.dataset.pattern);
    saveFeedback(); run();
  });
}
function download(name, content, type){
  const a=document.createElement('a');
  a.href=URL.createObjectURL(new Blob([content],{type})); a.download=name; a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href), 2000);
}
function reportHtml(){
  const c=result.severity_counts, rows=result.findings.map(f=>
   `<tr><td>${f.severity}</td><td>${esc(f.rule)}</td><td><b>${esc(f.title)}</b><br>${esc(f.detail)}<br>
    <i>${esc(f.clause)}</i><br>Fix: ${esc(f.suggested_fix)}<br>
    ${f.sources.map(s=>esc(s.doc)+' line '+s.line+': '+esc(s.text)).join('<br>')}</td>
    <td>${esc(f.decision||'pending')}</td></tr>`).join('');
  return `<!doctype html><title>GridLint AI compliance report</title>
   <style>body{font-family:Arial,sans-serif;margin:40px;color:#1d1d1f}table{border-collapse:collapse;width:100%}
   td,th{border:1px solid #ccc;padding:10px;vertical-align:top;font-size:14px}</style>
   <h1>GridLint AI — Design compliance report</h1>
   <p>Documents: ${result.documents.map(esc).join(', ')}<br>
   Equipment tags: ${result.entities_found} · Mentions traced: ${result.mentions} ·
   Findings: ${result.findings.length} (Critical ${c.Critical}, High ${c.High}, Medium ${c.Medium}, Low ${c.Low}) ·
   Compliance score: ${result.compliance_score}/100 · Suppressed by expert feedback: ${result.suppressed_count}</p>
   <table><tr><th>Severity</th><th>Rule</th><th>Finding, clause, fix, traceability</th><th>Decision</th></tr>${rows}</table>`;
}

document.addEventListener('DOMContentLoaded',()=>{
  renderDocList();
  $('files').onchange = e=>addFiles(e.target.files);
  $('stdfile').onchange = async e=>{ if(e.target.files[0]) $('std').value = await e.target.files[0].text(); };
  const drop=$('drop');
  ['dragover','dragenter'].forEach(ev=>drop.addEventListener(ev,e=>{e.preventDefault();drop.classList.add('over');}));
  ['dragleave','drop'].forEach(ev=>drop.addEventListener(ev,e=>{e.preventDefault();drop.classList.remove('over');}));
  drop.addEventListener('drop',e=>addFiles(e.dataTransfer.files));
  $('btn-sample').onclick=()=>{loadSample();$('results').scrollIntoView({behavior:'smooth'});};
  $('btn-run').onclick=run;
  $('btn-clear').onclick=()=>{docs=[];renderDocList();};
  $('btn-paste').onclick=()=>{ const t=$('paste').value.trim(); if(!t)return;
    docs.push({name:'pasted-document-'+(docs.length+1)+'.txt',text:t}); $('paste').value=''; renderDocList(); };
  $('filter-sev').onchange=render; $('filter-q').oninput=render;
  $('btn-json').onclick=()=>result&&download('gridlint-report.json',JSON.stringify(result,null,2),'application/json');
  $('btn-csv').onclick=()=>result&&download('gridlint-findings.csv',GridLint.toCsv(result),'text/csv');
  $('btn-pdf').onclick=()=>{ if(!result)return; const w=window.open('','_blank');
    w.document.write(reportHtml()); w.document.close(); w.focus(); setTimeout(()=>w.print(),300); };
  $('btn-reset-learning').onclick=()=>{ feedback={decisions:{},suppressed:[]}; saveFeedback(); run(); };
  const io=new IntersectionObserver(es=>es.forEach(e=>{if(e.isIntersecting){e.target.classList.add('in');io.unobserve(e.target);}}),{threshold:.1});
  document.querySelectorAll('.reveal').forEach(el=>io.observe(el));
  loadSample();  // live page opens on the real, working demo
});
