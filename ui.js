'use strict';
/* GridLint AI web app: profile sign-up/sign-in, per-user workspace
   (projects, documents, standards, checks, reports) and an administrator
   panel. All state goes through GridLintStore (store.js); every workspace
   call is scoped to the signed-in profile. */
const store = GridLintStore.createStore(window.localStorage);

const STARTER_DOCS = [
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
const STARTER_STD = `Design standard (starter excerpt)
min_clearance: 3.0 m
allowed voltage levels: 110 kV, 220 kV, 380 kV
voltage_consistency: STD-4.2 Equipment ratings shall be consistent across all design documents.
min_clearance_clause: STD-6.1 Minimum phase-to-earth clearance is 3.0 m at 220 kV.
tagging: STD-3.1 Equipment tags shall follow one naming convention across disciplines.
mandatory_fields: STD-3.3 Every equipment item shall state its voltage rating.
`;

let me = null;              // signed-in profile (public shape)
let projects = [];          // only my projects, from the store
let project = null;         // selected project (working copy)
let result = null;          // latest check result for the selected project
let pane = 'workspace';     // workspace | profile | admin

const $ = id => document.getElementById(id);
const esc = s => String(s==null?'':s).replace(/[&<>"']/g,
  c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmtDate = iso => iso ? new Date(iso).toLocaleString(undefined,
  {day:'numeric',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit'}) : '—';

/* ---------------- navigation / views ---------------- */
const SECTION_LINKS =
  '<a href="#benefits">Benefits</a><a href="#how-to-use">How to Use</a>' +
  '<a href="#privacy">Privacy</a><a href="#connect">Connect</a>';
function renderNav(){
  const nav = $('navlinks');
  if(!me){
    nav.innerHTML = SECTION_LINKS +
      '<button type="button" class="nav-login" data-nav="login">Login</button>' +
      '<button type="button" class="nav-admin" data-nav="admin-login" ' +
      'aria-label="Administrator login">Admin Login</button>' +
      '<button type="button" class="nav-signup" data-nav="signup" ' +
      'aria-label="Sign up and create your profile">Create Profile</button>';
  } else {
    nav.innerHTML = SECTION_LINKS +
      `<span class="who hidem">${esc(me.name)}</span>` +
      (me.role==='admin' ? '<span class="badge admin">Admin</span>' : '') +
      '<button data-nav="workspace">My workspace</button>' +
      (me.role==='admin' ? '<button data-nav="admin">Admin panel</button>' : '') +
      '<button data-nav="profile">Profile</button>' +
      '<button data-nav="logout">Sign out</button>';
  }
  nav.querySelectorAll('[data-nav]').forEach(b => b.onclick = () => {
    const t = b.dataset.nav;
    if(t==='login' || t==='signup'){ showAuth(t); }
    else if(t==='admin-login'){ showAuth('admin'); }
    else if(t==='logout'){ store.logout(); me=null; projects=[]; project=null; result=null; render(); }
    else { pane = t; render(); window.scrollTo({top:0,behavior:'smooth'}); }
  });
}
function showAuth(which){
  $('tab-login').classList.toggle('on', which==='login');
  $('tab-signup').classList.toggle('on', which==='signup');
  $('tab-admin').classList.toggle('on', which==='admin');
  $('form-login').classList.toggle('hidden', which!=='login');
  $('form-signup').classList.toggle('hidden', which!=='signup');
  $('form-admin').classList.toggle('hidden', which!=='admin');
  $('auth-error').style.display = 'none';
  $('auth').scrollIntoView({behavior:'smooth'});
  const first = $(which==='signup' ? 'signup-name' : which==='admin' ? 'admin-password' : 'login-email');
  if(first) setTimeout(() => first.focus({preventScroll:true}), 450);
}
function authError(err){
  const el = $('auth-error'); el.textContent = err.message || String(err);
  el.style.display = 'block';
}
function render(){
  renderNav();
  $('view-landing').classList.toggle('hidden', !!me);
  $('view-app').classList.toggle('hidden', !me);
  if(!me) return;
  $('pane-workspace').classList.toggle('hidden', pane!=='workspace');
  $('pane-profile').classList.toggle('hidden', pane!=='profile');
  $('pane-admin').classList.toggle('hidden', pane!=='admin');
  if(pane==='admin' && me.role==='admin'){
    $('app-kicker').textContent = 'Administrator';
    $('app-title').textContent = 'Admin monitoring dashboard';
    $('app-lede').textContent = 'Monitor how many people use GridLint AI on this device, ' +
      'review each profile and its usage, and manage accounts.';
    renderAdmin();
  } else if(pane==='profile'){
    $('app-kicker').textContent = 'Your profile';
    $('app-title').textContent = me.name;
    $('app-lede').textContent = 'Update your name or change your password.';
    $('profile-name').value = me.name;
    $('profile-email').value = me.email;
    $('profile-role').value = me.role === 'admin' ? 'Administrator' : 'User';
    $('profile-headline').value = me.communityHeadline || '';
    $('profile-community').checked = !!me.communityOptIn;
  } else {
    pane = 'workspace';
    $('app-kicker').textContent = 'Workspace';
    $('app-title').textContent = 'Welcome, ' + me.name.split(' ')[0];
    $('app-lede').textContent = 'Everything here belongs to your profile only — ' +
      'your projects, documents, checks and reports.';
    renderProjects(); renderUsage();
  }
}

/* ---------------- workspace ---------------- */
function refreshProjects(selectId){
  projects = store.myProjects();
  if(selectId) project = projects.find(p => p.id === selectId) || null;
  if(!project && projects.length) project = projects[0];
  if(project && !projects.some(p => p.id === project.id)) project = projects[0] || null;
  if(project) project = projects.find(p => p.id === project.id);
  result = project && project.checks.length
    ? project.checks[project.checks.length - 1].result : null;
}
function persist(){
  if(!project) return;
  store.saveProject(project);
  projects = store.myProjects();
  project = projects.find(p => p.id === project.id);
}
function renderUsage(){
  const u = store.myUsage();
  $('use-projects').textContent = u.projects;
  $('use-checks').textContent = u.checks;
  $('use-docs').textContent = u.documents;
  $('use-reports').textContent = u.reportsExported || 0;
}
function renderProjects(){
  $('project-list').innerHTML = projects.length ? projects.map(p => `
    <button class="proj ${project && p.id===project.id ? 'on':''}" data-proj="${p.id}">
      <b>${esc(p.name)}</b>
      <span>${p.documents.length} documents · ${p.checks.length} checks · ${fmtDate(p.updatedAt)}</span>
    </button>`).join('')
    : '<p class="docmeta">No projects yet. Create your first project below.</p>';
  document.querySelectorAll('[data-proj]').forEach(b => b.onclick = () => {
    refreshProjects(b.dataset.proj); renderProjects(); renderProject();
  });
  renderProject();
}
function renderProject(){
  const has = !!project;
  $('project-name').textContent = has ? project.name : 'No project selected';
  $('project-meta').textContent = has
    ? `Created ${fmtDate(project.createdAt)} · updated ${fmtDate(project.updatedAt)} · saved in your profile`
    : 'Create a project to add documents and run compliance checks.';
  $('btn-delete-project').disabled = !has;
  $('std').value = has ? (project.standards || '') : '';
  renderDocList(); renderResult(); renderHistory();
}
function renderDocList(){
  const docs = project ? project.documents : [];
  $('doclist').innerHTML = docs.length ? docs.map((d,i)=>`
    <li><span>${esc(d.name)}</span>
    <span class="docmeta">${d.text.split(/\n/).length} lines · ${(new Blob([d.text]).size/1024).toFixed(1)} KB</span>
    <button class="chip" data-remove="${i}" aria-label="Remove ${esc(d.name)}">Remove</button></li>`).join('')
    : '<li class="docmeta">No documents in this project yet — add your own above.</li>';
  document.querySelectorAll('[data-remove]').forEach(b => b.onclick = () => {
    project.documents.splice(+b.dataset.remove, 1); persist(); renderProjects(); renderUsage();
  });
}
async function addFiles(fileList){
  if(!project){ $('summary').textContent = 'Create or select a project first.'; return; }
  for(const f of fileList) project.documents.push({name:f.name, text:await f.text()});
  persist(); renderProjects(); renderUsage();
  $('summary').textContent = project.documents.length + ' document(s) in this project. Run the compliance check.';
}
function run(){
  if(!project){ $('summary').textContent = 'Create or select a project first.'; return; }
  if(!project.documents.length){ $('summary').textContent = 'Add at least one document to this project first.'; return; }
  project.standards = $('std').value;
  result = GridLint.runChecks(project.documents, project.standards, project.feedback);
  project.checks.push({ id: Date.now().toString(36), at: new Date().toISOString(),
    documents: project.documents.map(d => d.name), result });
  if(project.checks.length > 50) project.checks = project.checks.slice(-50);
  persist(); renderProjects(); renderUsage();
  $('results').scrollIntoView({behavior:'smooth'});
}
function visibleFindings(){
  if(!result) return [];
  const sev = $('filter-sev').value, q = $('filter-q').value.trim().toLowerCase();
  return result.findings.filter(f =>
    (sev==='All' || f.severity===sev) &&
    (!q || (f.title+' '+f.rule+' '+f.detail+' '+f.clause).toLowerCase().includes(q)));
}
function countUp(id,v){ const el=$(id), t0=performance.now();
  const step=t=>{const p=Math.min(1,(t-t0)/700); el.textContent=Math.round(v*p);
    if(p<1)requestAnimationFrame(step);};
  requestAnimationFrame(step); }
function renderResult(){
  if(!result){
    ['stat-tags','stat-mentions','stat-findings','stat-score']
      .forEach(id => $(id).textContent = '–');
    $('summary').textContent = project ? 'No check run in this project yet.' : '';
    $('results').innerHTML = '<div class="empty glass"><div class="big">Ready when you are.</div>' +
      'Add documents, set the standard, and run your first compliance check.</div>';
    return;
  }
  countUp('stat-tags',result.entities_found); countUp('stat-mentions',result.mentions);
  countUp('stat-findings',result.findings.length); countUp('stat-score',result.compliance_score);
  const c = result.severity_counts;
  $('summary').textContent = `${result.entities_found} equipment tags · ${result.mentions} mentions · ` +
    `${result.findings.length} findings (Critical ${c.Critical} · High ${c.High} · Medium ${c.Medium} · Low ${c.Low})` +
    (result.suppressed_count ? ` · ${result.suppressed_count} suppressed by expert feedback` : '');
  const list = visibleFindings();
  $('results').innerHTML = list.map((f,i)=>`
   <article class="finding glass" style="animation-delay:${Math.min(i,12)*60}ms">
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
   || '<div class="empty glass"><div class="big">All clear.</div>No findings match — the design meets the standard, or filters hide them.</div>';
  document.querySelectorAll('[data-decide]').forEach(b => b.onclick = () => {
    project.feedback.decisions[b.dataset.key] = b.dataset.decide;
    if(b.dataset.decide==='rejected' && !project.feedback.suppressed.includes(b.dataset.pattern))
      project.feedback.suppressed.push(b.dataset.pattern);
    result = GridLint.runChecks(project.documents, project.standards, project.feedback);
    if(project.checks.length) project.checks[project.checks.length-1].result = result;
    persist(); renderResult(); renderHistory();
  });
}
function renderHistory(){
  const checks = project ? [...project.checks].reverse() : [];
  $('history').innerHTML = checks.length ? checks.map(ch => `
    <div><b>${fmtDate(ch.at)}</b> · ${ch.documents.length} documents ·
    ${ch.result.findings.length} findings · score <b>${ch.result.compliance_score}/100</b> ·
    Critical ${ch.result.severity_counts.Critical} · High ${ch.result.severity_counts.High}</div>`).join('')
    : '<div>No checks yet in this project.</div>';
}
function download(name, content, type){
  const a=document.createElement('a');
  a.href=URL.createObjectURL(new Blob([content],{type})); a.download=name; a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href), 2000);
  store.recordExport(); renderUsage();
}
function reportHtml(){
  const c=result.severity_counts, rows=result.findings.map(f=>`
   <tr><td>${f.severity}</td><td>${esc(f.rule)}</td><td><b>${esc(f.title)}</b><br>${esc(f.detail)}<br>
    <i>${esc(f.clause)}</i><br>Fix: ${esc(f.suggested_fix)}<br>
    ${f.sources.map(s=>esc(s.doc)+' line '+s.line+': '+esc(s.text)).join('<br>')}</td>
    <td>${esc(f.decision||'pending')}</td></tr>`).join('');
  return `<!doctype html><title>GridLint AI compliance report</title>
   <style>body{font-family:Arial,sans-serif;margin:40px;color:#1d1d1f}table{border-collapse:collapse;width:100%}
   td,th{border:1px solid #ccc;padding:10px;vertical-align:top;font-size:14px}</style>
   <h1>GridLint AI — Design compliance report</h1>
   <p>Project: ${esc(project.name)} · Prepared by: ${esc(me.name)}<br>
   Documents: ${result.documents.map(esc).join(', ')}<br>
   Equipment tags: ${result.entities_found} · Mentions traced: ${result.mentions} ·
   Findings: ${result.findings.length} (Critical ${c.Critical}, High ${c.High}, Medium ${c.Medium}, Low ${c.Low}) ·
   Compliance score: ${result.compliance_score}/100 · Suppressed by expert feedback: ${result.suppressed_count}</p>
   <table><tr><th>Severity</th><th>Rule</th><th>Finding, clause, fix, traceability</th><th>Decision</th></tr>${rows}</table>`;
}

/* ---------------- admin ---------------- */
function renderAdmin(){
  const s = store.adminStats();
  $('admin-cards').innerHTML = [
    [s.users,'total users'],[s.activeToday,'active today'],[s.signIns,'total sign-ins'],
    [s.projects,'projects'],[s.checks,'checks run'],[s.documents,'documents'],
    [s.reports,'reports exported'],[s.checksToday,'checks today'],
    [s.contactMessages||0,'contact messages'],[s.active,'active accounts'],
    [s.disabled,'disabled'],[s.admins,'administrators']
  ].map(([v,l])=>`<div class="card glass"><b>${v}</b><span>${l}</span></div>`).join('');
  const q = $('admin-search').value.trim().toLowerCase();
  const users = store.adminListUsers()
    .filter(u => !q || (u.name+' '+u.email).toLowerCase().includes(q));
  $('admin-users').innerHTML = users.map(u => `
   <tr><td><b>${esc(u.name)}</b><br><span class="docmeta">${esc(u.email)}</span></td>
   <td><span class="badge ${u.role}">${u.role}</span></td>
   <td><span class="badge ${u.status}">${u.status}</span>${u.activeToday ? '<br><span class="badge admin" style="margin-top:6px">active today</span>' : ''}</td>
   <td>${fmtDate(u.createdAt)}</td><td>${fmtDate(u.lastLoginAt)}</td>
   <td>${u.usage.projects} projects<br>${u.usage.documents} documents<br>
       ${u.usage.checks} checks · ${u.usage.logins||0} sign-ins<br>
       ${u.usage.reportsExported||0} reports</td>
   <td><div style="display:flex;gap:8px;flex-wrap:wrap">
     ${u.id===me.id ? '<span class="docmeta">You</span>' : `
     <button class="chip" data-admin="toggle" data-id="${u.id}">${u.status==='active'?'Disable':'Enable'}</button>
     <button class="chip" data-admin="role" data-id="${u.id}">${u.role==='admin'?'Make user':'Make admin'}</button>
     <button class="chip" data-admin="reset" data-id="${u.id}">Reset password</button>
     <button class="chip" data-admin="delete" data-id="${u.id}">Delete</button>`}
   </div></td></tr>`).join('')
   || '<tr><td colspan="7" class="docmeta">No profiles match your search.</td></tr>';
  const messages = store.adminContactMessages();
  $('admin-messages').innerHTML = messages.length ? messages.map(m => `
    <div><b>${esc(m.topic)}</b> · ${esc(m.name)} (${esc(m.email)}) · ${fmtDate(m.at)}<br>${esc(m.message)}</div>`).join('')
    : '<div>No contact messages yet on this device.</div>';
  document.querySelectorAll('[data-admin]').forEach(b => b.onclick = async () => {
    const id = b.dataset.id, action = b.dataset.admin;
    const target = store.adminListUsers().find(u => u.id === id);
    try{
      if(action==='toggle')
        store.adminSetStatus(id, target.status==='active' ? 'disabled' : 'active');
      else if(action==='role')
        store.adminSetRole(id, target.role==='admin' ? 'user' : 'admin');
      else if(action==='reset'){
        const pw = prompt('New password for ' + target.email + ' (8+ characters):');
        if(pw) await store.adminResetPassword(id, pw);
      } else if(action==='delete'){
        if(confirm('Delete profile ' + target.email + ' and all of its projects? This cannot be undone.'))
          store.adminDeleteUser(id);
      }
      renderAdmin();
    }catch(err){ alert(err.message); }
  });
}

/* ---------------- connect / community ---------------- */
function renderDirectory(){
  const people = store.communityDirectory();
  $('directory').innerHTML = people.length ? people.map(person => `
    <div><b>${esc(person.name)}${person.role==='admin' ? ' · Admin' : ''}</b>
    <span>${esc(person.headline || 'GridLint AI community member')} · joined ${fmtDate(person.joinedAt)}</span></div>`).join('')
    : '<div><b>No one listed yet</b><span>Create a profile and opt in from your profile page to appear here.</span></div>';
}

/* ---------------- wiring ---------------- */
document.addEventListener('DOMContentLoaded', async () => {
  await store.init();
  me = store.currentUser();
  if(me){ pane = me.role==='admin' ? 'admin' : 'workspace'; refreshProjects(); }
  render(); renderDirectory();

  $('tab-login').onclick = () => showAuth('login');
  $('tab-signup').onclick = () => showAuth('signup');
  $('tab-admin').onclick = () => showAuth('admin');
  $('cta-login').onclick = () => showAuth('login');
  $('cta-signup').onclick = () => showAuth('signup');
  $('form-login').onsubmit = async e => {
    e.preventDefault();
    try{
      me = await store.login($('login-email').value, $('login-password').value);
      pane = me.role==='admin' ? 'admin' : 'workspace';
      refreshProjects(); render(); window.scrollTo({top:0});
    }catch(err){ authError(err); }
  };
  $('form-admin').onsubmit = async e => {
    e.preventDefault();
    try{
      const signedIn = await store.login($('admin-email').value, $('admin-password').value);
      if(signedIn.role !== 'admin'){
        store.logout();
        throw new Error('This account is not an administrator. Use an admin account to open monitoring.');
      }
      me = signedIn; pane = 'admin';
      $('admin-password').value = '';
      refreshProjects(); render(); window.scrollTo({top:0});
    }catch(err){ authError(err); }
  };
  $('form-signup').onsubmit = async e => {
    e.preventDefault();
    try{
      me = await store.register($('signup-name').value, $('signup-email').value,
        $('signup-password').value);
      pane = 'workspace'; refreshProjects(); render(); window.scrollTo({top:0});
    }catch(err){ authError(err); }
  };

  $('btn-new-project').onclick = () => {
    const p = store.createProject($('new-project-name').value);
    $('new-project-name').value = '';
    refreshProjects(p.id); renderProjects(); renderUsage();
  };
  $('btn-starter').onclick = () => {
    const p = store.createProject('Substation Alpha — starter project');
    p.documents = JSON.parse(JSON.stringify(STARTER_DOCS));
    p.standards = STARTER_STD;
    refreshProjects(p.id); project = p; persist(); refreshProjects(p.id);
    renderProjects(); renderUsage();
  };
  $('btn-delete-project').onclick = () => {
    if(!project) return;
    if(!confirm('Delete project "' + project.name + '" with its documents and history?')) return;
    store.deleteProject(project.id); project = null; result = null;
    refreshProjects(); renderProjects(); renderUsage();
  };
  $('files').onchange = e => addFiles(e.target.files);
  $('stdfile').onchange = async e => {
    if(e.target.files[0] && project){
      project.standards = await e.target.files[0].text();
      $('std').value = project.standards; persist();
    }
  };
  $('std').onchange = () => { if(project){ project.standards = $('std').value; persist(); } };
  const drop = $('drop');
  ['dragover','dragenter'].forEach(ev => drop.addEventListener(ev,
    e => { e.preventDefault(); drop.classList.add('over'); }));
  ['dragleave','drop'].forEach(ev => drop.addEventListener(ev,
    e => { e.preventDefault(); drop.classList.remove('over'); }));
  drop.addEventListener('drop', e => addFiles(e.dataTransfer.files));
  $('btn-run').onclick = run;
  $('btn-clear').onclick = () => {
    if(!project) return;
    project.documents = []; persist(); renderProjects(); renderUsage();
  };
  $('btn-paste').onclick = () => {
    const t = $('paste').value.trim(); if(!t || !project) return;
    project.documents.push({name:'pasted-document-'+(project.documents.length+1)+'.txt', text:t});
    $('paste').value = ''; persist(); renderProjects(); renderUsage();
  };
  $('filter-sev').onchange = renderResult;
  $('filter-q').oninput = renderResult;
  $('btn-json').onclick = () => result &&
    download('gridlint-report.json', JSON.stringify(result,null,2), 'application/json');
  $('btn-csv').onclick = () => result &&
    download('gridlint-findings.csv', GridLint.toCsv(result), 'text/csv');
  $('btn-pdf').onclick = () => {
    if(!result) return;
    const w = window.open('','_blank');
    w.document.write(reportHtml()); w.document.close(); w.focus();
    setTimeout(()=>w.print(), 300);
    store.recordExport(); renderUsage();
  };
  $('btn-reset-learning').onclick = () => {
    if(!project) return;
    project.feedback = {decisions:{}, suppressed:[]};
    if(project.documents.length){
      result = GridLint.runChecks(project.documents, project.standards, project.feedback);
      if(project.checks.length) project.checks[project.checks.length-1].result = result;
    }
    persist(); renderResult(); renderHistory();
  };

  $('btn-save-profile').onclick = () => {
    try{
      me = store.updateProfile($('profile-name').value,
        { optIn: $('profile-community').checked, headline: $('profile-headline').value });
      renderDirectory();
      $('profile-error').style.display='none';
      $('profile-ok').textContent = 'Profile saved.';
      $('profile-ok').style.display='block'; renderNav();
    }catch(err){
      $('profile-ok').style.display='none';
      $('profile-error').textContent = err.message;
      $('profile-error').style.display='block';
    }
  };
  $('btn-change-pw').onclick = async () => {
    try{
      await store.changePassword($('pw-current').value, $('pw-new').value);
      $('pw-current').value=''; $('pw-new').value='';
      $('profile-error').style.display='none';
      $('profile-ok').textContent = 'Password changed.';
      $('profile-ok').style.display='block';
    }catch(err){
      $('profile-ok').style.display='none';
      $('profile-error').textContent = err.message;
      $('profile-error').style.display='block';
    }
  };
  $('form-contact').onsubmit = e => {
    e.preventDefault();
    try{
      store.submitContactMessage({ name: $('contact-name').value,
        email: $('contact-email').value, topic: $('contact-topic').value,
        message: $('contact-message').value });
      $('contact-error').style.display='none';
      $('contact-ok').textContent = 'Message saved. The administrator can see it in the monitoring dashboard on this device.';
      $('contact-ok').style.display='block';
      $('contact-message').value='';
    }catch(err){
      $('contact-ok').style.display='none';
      $('contact-error').textContent = err.message;
      $('contact-error').style.display='block';
    }
  };
  $('admin-search').oninput = renderAdmin;
});
