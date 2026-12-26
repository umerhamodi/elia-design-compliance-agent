/* GridLint AI account + workspace store.
   Static-hosting build: accounts and workspaces live in this browser's
   localStorage. Passwords are salted SHA-256 hashes, never stored in plain
   text. The API surface (register/login/projects/admin) is deliberately
   shaped like a backend service so it can be swapped for a real server
   (e.g. Firebase Auth + Firestore, or a REST API) without UI changes.
   IMPORTANT: client-side storage is NOT a security boundary — anyone with
   access to this browser profile can inspect localStorage. Real multi-user
   security requires a server. See README "Accounts & security model". */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.GridLintStore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  var DB_KEY = 'gridlint-db-v2';
  var SESSION_KEY = 'gridlint-session-v2';
  // Seeded administrator (created on first run if absent). Only the salted
  // hash is shipped in code. The admin can change the password after login
  // from Profile; changing it replaces salt+hash in the local database.
  var ADMIN_SEED = {
    name: 'Administrator', email: 'admin@gridlint.local', role: 'admin',
    salt: 'gridlint-admin-seed-v2',
    hash: '7582e1aee5996ac1fd7de2086f7ce6d59b5d16c234c7fe3167883ea36c145a37'
  };

  function uid() {
    var a = new Uint8Array(12);
    (globalThis.crypto || {}).getRandomValues ? crypto.getRandomValues(a)
      : a.forEach(function (_, i) { a[i] = Math.floor(Math.random() * 256); });
    return Array.from(a, function (b) { return b.toString(16).padStart(2, '0'); }).join('');
  }
  function salt() { return uid() + uid(); }
  async function hashPassword(saltValue, password) {
    var text = saltValue + ':' + password;
    if (globalThis.crypto && crypto.subtle) {
      var buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
      return Array.from(new Uint8Array(buf), function (b) {
        return b.toString(16).padStart(2, '0');
      }).join('');
    }
    // Fallback for non-secure contexts without WebCrypto (iterated FNV-1a).
    var h1 = 0x811c9dc5, h2 = 0x01000193;
    for (var round = 0; round < 5000; round++)
      for (var i = 0; i < text.length; i++) {
        h1 = Math.imul(h1 ^ text.charCodeAt(i), 0x01000193) >>> 0;
        h2 = Math.imul(h2 + text.charCodeAt(i) + round, 0x85ebca6b) >>> 0;
      }
    return 'fnv' + h1.toString(16) + h2.toString(16);
  }
  function now() { return new Date().toISOString(); }
  function cleanEmail(e) { return String(e || '').trim().toLowerCase(); }
  function publicUser(u) {
    return { id: u.id, name: u.name, email: u.email, role: u.role, status: u.status,
      createdAt: u.createdAt, lastLoginAt: u.lastLoginAt || null,
      communityOptIn: !!u.communityOptIn, communityHeadline: u.communityHeadline || '',
      usage: Object.assign({}, u.usage) };
  }

  function createStore(storage) {
    function load() {
      try {
        var db = JSON.parse(storage.getItem(DB_KEY));
        if (db && Array.isArray(db.users) && db.workspaces) {
          if (!Array.isArray(db.contactMessages)) db.contactMessages = [];
          return db;
        }
      } catch (e) { /* fresh db */ }
      return { users: [], workspaces: {}, contactMessages: [] };
    }
    function save(db) { storage.setItem(DB_KEY, JSON.stringify(db)); }
    function workspace(db, userId) {
      if (!db.workspaces[userId]) db.workspaces[userId] = { projects: [] };
      return db.workspaces[userId];
    }
    function findUser(db, id) { return db.users.find(function (u) { return u.id === id; }); }
    function usageOf(db, u) {
      var ws = workspace(db, u.id);
      var checks = 0, documents = 0;
      ws.projects.forEach(function (p) { checks += (p.checks || []).length; documents += (p.documents || []).length; });
      return Object.assign({}, u.usage, { projects: ws.projects.length, checks: checks, documents: documents });
    }

    async function init() {
      var db = load();
      if (!db.users.some(function (u) { return u.email === ADMIN_SEED.email; })) {
        var admin = { id: uid(), name: ADMIN_SEED.name, email: ADMIN_SEED.email,
          salt: ADMIN_SEED.salt, hash: ADMIN_SEED.hash, role: 'admin', status: 'active',
          createdAt: now(), lastLoginAt: null, communityOptIn: false, communityHeadline: '',
          usage: { logins: 0, reportsExported: 0 } };
        db.users.push(admin); workspace(db, admin.id); save(db);
      }
      return true;
    }

    async function register(name, email, password) {
      name = String(name || '').trim(); email = cleanEmail(email);
      if (name.length < 2) throw new Error('Please enter your name.');
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Please enter a valid email address.');
      if (String(password || '').length < 8) throw new Error('Password must be at least 8 characters.');
      var db = load();
      if (db.users.some(function (u) { return u.email === email; }))
        throw new Error('An account with this email already exists. Sign in instead.');
      var s = salt();
      var user = { id: uid(), name: name, email: email, salt: s,
        hash: await hashPassword(s, password), role: 'user', status: 'active',
        createdAt: now(), lastLoginAt: null, communityOptIn: false, communityHeadline: '',
        usage: { logins: 0, reportsExported: 0 } };
      db.users.push(user); workspace(db, user.id); save(db);
      return startSession(db, user);
    }

    function startSession(db, user) {
      user.lastLoginAt = now(); user.usage.logins = (user.usage.logins || 0) + 1; save(db);
      var session = { userId: user.id, token: uid() + uid(),
        expiresAt: new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString() };
      storage.setItem(SESSION_KEY, JSON.stringify(session));
      return publicUser(user);
    }

    async function login(email, password) {
      email = cleanEmail(email);
      var db = load();
      var user = db.users.find(function (u) { return u.email === email; });
      if (!user || (await hashPassword(user.salt, String(password || ''))) !== user.hash)
        throw new Error('Email or password is incorrect.');
      if (user.status !== 'active')
        throw new Error('This account has been disabled by the administrator.');
      return startSession(db, user);
    }

    function logout() { storage.removeItem(SESSION_KEY); }

    function currentUser() {
      var session;
      try { session = JSON.parse(storage.getItem(SESSION_KEY)); } catch (e) { return null; }
      if (!session || !session.userId || new Date(session.expiresAt) < new Date()) return null;
      var db = load(), user = findUser(db, session.userId);
      if (!user || user.status !== 'active') { logout(); return null; }
      return publicUser(user);
    }
    function requireUser() {
      var u = currentUser();
      if (!u) throw new Error('Please sign in to continue.');
      return u;
    }
    function requireAdmin() {
      var u = requireUser();
      if (u.role !== 'admin') throw new Error('Administrator access required.');
      return u;
    }

    async function changePassword(currentPassword, newPassword) {
      var me = requireUser(), db = load(), user = findUser(db, me.id);
      if ((await hashPassword(user.salt, String(currentPassword || ''))) !== user.hash)
        throw new Error('Current password is incorrect.');
      if (String(newPassword || '').length < 8)
        throw new Error('New password must be at least 8 characters.');
      user.salt = salt(); user.hash = await hashPassword(user.salt, newPassword); save(db);
      return true;
    }
    function updateProfile(name, community) {
      var me = requireUser(), db = load(), user = findUser(db, me.id);
      name = String(name || '').trim();
      if (name.length < 2) throw new Error('Please enter your name.');
      user.name = name;
      if (community) {
        user.communityOptIn = !!community.optIn;
        user.communityHeadline = String(community.headline || '').trim().slice(0, 90);
      }
      save(db); return publicUser(user);
    }
    /* ---- connect / community (opt-in directory + local contact form) ---- */
    function communityDirectory() {
      var db = load();
      return db.users
        .filter(function (u) { return u.communityOptIn && u.status === 'active'; })
        .map(function (u) {
          return { name: u.name, headline: u.communityHeadline || '',
            role: u.role, joinedAt: u.createdAt };
        })
        .sort(function (a, b) { return a.joinedAt < b.joinedAt ? -1 : 1; });
    }
    function submitContactMessage(input) {
      input = input || {};
      var name = String(input.name || '').trim();
      var email = cleanEmail(input.email);
      var topic = String(input.topic || 'General question').trim().slice(0, 60);
      var message = String(input.message || '').trim();
      if (name.length < 2) throw new Error('Please enter your name.');
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
        throw new Error('Please enter a valid email address.');
      if (message.length < 5) throw new Error('Please write a short message.');
      var db = load();
      var entry = { id: uid(), name: name, email: email, topic: topic,
        message: message.slice(0, 2000), at: now() };
      db.contactMessages.unshift(entry);
      if (db.contactMessages.length > 200) db.contactMessages = db.contactMessages.slice(0, 200);
      save(db); return entry;
    }
    function adminContactMessages() {
      requireAdmin(); var db = load();
      return JSON.parse(JSON.stringify(db.contactMessages || []));
    }

    /* ---- own workspace only: every call is scoped to the signed-in user ---- */
    function myProjects() {
      var me = requireUser(), db = load();
      return JSON.parse(JSON.stringify(workspace(db, me.id).projects));
    }
    function createProject(name) {
      var me = requireUser(), db = load();
      name = String(name || '').trim() || 'Untitled project';
      var project = { id: uid(), name: name, createdAt: now(), updatedAt: now(),
        documents: [], standards: '', checks: [],
        feedback: { decisions: {}, suppressed: [] } };
      workspace(db, me.id).projects.unshift(project); save(db);
      return JSON.parse(JSON.stringify(project));
    }
    function saveProject(project) {
      var me = requireUser(), db = load(), ws = workspace(db, me.id);
      var idx = ws.projects.findIndex(function (p) { return p.id === project.id; });
      if (idx === -1) throw new Error('Project not found in your workspace.');
      project.updatedAt = now();
      ws.projects[idx] = JSON.parse(JSON.stringify(project)); save(db);
      return true;
    }
    function deleteProject(projectId) {
      var me = requireUser(), db = load(), ws = workspace(db, me.id);
      ws.projects = ws.projects.filter(function (p) { return p.id !== projectId; });
      save(db); return true;
    }
    function recordExport() {
      var me = requireUser(), db = load(), user = findUser(db, me.id);
      user.usage.reportsExported = (user.usage.reportsExported || 0) + 1; save(db);
    }
    function myUsage() {
      var me = requireUser(), db = load();
      return usageOf(db, findUser(db, me.id));
    }

    /* ---- administrator only ---- */
    function isToday(iso) {
      if (!iso) return false;
      var d = new Date(iso), t = new Date();
      return d.getFullYear() === t.getFullYear() && d.getMonth() === t.getMonth() &&
        d.getDate() === t.getDate();
    }
    function activeToday(db, u) {
      if (isToday(u.lastLoginAt)) return true;
      return workspace(db, u.id).projects.some(function (p) {
        return (p.checks || []).some(function (c) { return isToday(c.at); });
      });
    }
    function adminStats() {
      requireAdmin(); var db = load();
      var projects = 0, checks = 0, documents = 0, signIns = 0, reports = 0, checksToday = 0;
      db.users.forEach(function (u) {
        var x = usageOf(db, u);
        projects += x.projects; checks += x.checks; documents += x.documents;
        signIns += x.logins || 0; reports += x.reportsExported || 0;
        workspace(db, u.id).projects.forEach(function (p) {
          (p.checks || []).forEach(function (c) { if (isToday(c.at)) checksToday++; });
        });
      });
      return { users: db.users.length,
        activeToday: db.users.filter(function (u) { return activeToday(db, u); }).length,
        signIns: signIns, reports: reports, checksToday: checksToday,
        contactMessages: (db.contactMessages || []).length,
        active: db.users.filter(function (u) { return u.status === 'active'; }).length,
        disabled: db.users.filter(function (u) { return u.status !== 'active'; }).length,
        admins: db.users.filter(function (u) { return u.role === 'admin'; }).length,
        projects: projects, checks: checks, documents: documents };
    }
    function adminListUsers() {
      requireAdmin(); var db = load();
      return db.users.map(function (u) {
        var p = publicUser(u); p.usage = usageOf(db, u); p.activeToday = activeToday(db, u); return p;
      }).sort(function (a, b) { return a.createdAt < b.createdAt ? -1 : 1; });
    }
    function adminSetStatus(userId, status) {
      var me = requireAdmin(), db = load(), user = findUser(db, userId);
      if (!user) throw new Error('User not found.');
      if (user.id === me.id) throw new Error('You cannot disable your own admin account.');
      user.status = status === 'disabled' ? 'disabled' : 'active'; save(db);
      return publicUser(user);
    }
    function adminSetRole(userId, role) {
      var me = requireAdmin(), db = load(), user = findUser(db, userId);
      if (!user) throw new Error('User not found.');
      if (user.id === me.id) throw new Error('You cannot change your own role.');
      user.role = role === 'admin' ? 'admin' : 'user'; save(db);
      return publicUser(user);
    }
    async function adminResetPassword(userId, newPassword) {
      requireAdmin(); var db = load(), user = findUser(db, userId);
      if (!user) throw new Error('User not found.');
      if (String(newPassword || '').length < 8)
        throw new Error('New password must be at least 8 characters.');
      user.salt = salt(); user.hash = await hashPassword(user.salt, newPassword); save(db);
      return true;
    }
    function adminDeleteUser(userId) {
      var me = requireAdmin(), db = load(), user = findUser(db, userId);
      if (!user) throw new Error('User not found.');
      if (user.id === me.id) throw new Error('You cannot delete your own admin account.');
      db.users = db.users.filter(function (u) { return u.id !== userId; });
      delete db.workspaces[userId]; save(db); return true;
    }

    return { init: init, register: register, login: login, logout: logout,
      currentUser: currentUser, changePassword: changePassword, updateProfile: updateProfile,
      myProjects: myProjects, createProject: createProject, saveProject: saveProject,
      deleteProject: deleteProject, recordExport: recordExport, myUsage: myUsage,
      communityDirectory: communityDirectory, submitContactMessage: submitContactMessage,
      adminContactMessages: adminContactMessages,
      adminStats: adminStats, adminListUsers: adminListUsers, adminSetStatus: adminSetStatus,
      adminSetRole: adminSetRole, adminResetPassword: adminResetPassword,
      adminDeleteUser: adminDeleteUser };
  }

  return { createStore: createStore, hashPassword: hashPassword,
    DB_KEY: DB_KEY, SESSION_KEY: SESSION_KEY };
});
