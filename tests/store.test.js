const assert = require('assert');
const { createStore } = require('../store.js');

function memStorage() {
  const m = new Map();
  return { getItem: k => (m.has(k) ? m.get(k) : null),
           setItem: (k, v) => m.set(k, String(v)),
           removeItem: k => m.delete(k) };
}

(async () => {
  const storage = memStorage();
  const store = createStore(storage);
  await store.init();

  // an administrator account is seeded on first run (credentials are kept
  // out of the public repo; the seed is verified by role, not by password)
  const seeded = JSON.parse(storage.getItem('gridlint-db-v2')).users;
  assert.strictEqual(seeded.length, 1);
  assert.strictEqual(seeded[0].role, 'admin');
  assert.ok(seeded[0].hash && seeded[0].salt);
  await assert.rejects(() => store.login(seeded[0].email, 'wrong-password'));

  // two users register; duplicate email and short password rejected
  const aisha = await store.register('Aisha Khan', 'aisha@example.com', 'password-a1');
  assert.strictEqual(aisha.role, 'user');
  await assert.rejects(() => store.register('Copy', 'aisha@example.com', 'password-x1'));
  await assert.rejects(() => store.register('Short', 'short@example.com', 'abc'));
  const pA = store.createProject('Aisha substation review');
  pA.documents.push({ name: 'a.txt', text: 'CB-101 Breaker 220 kV' });
  store.saveProject(pA);
  assert.strictEqual(store.myProjects().length, 1);
  assert.strictEqual(store.myUsage().documents, 1);
  store.logout();

  const bilal = await store.register('Bilal Ahmed', 'bilal@example.com', 'password-b1');
  // isolation: Bilal sees none of Aisha's work and cannot save into it
  assert.strictEqual(store.myProjects().length, 0);
  assert.throws(() => store.saveProject(pA), /not found in your workspace/);
  assert.throws(() => store.adminListUsers(), /Administrator/);
  store.createProject('Bilal project');
  store.logout();

  // Aisha's workspace is intact and still only hers
  await store.login('aisha@example.com', 'password-a1');
  assert.deepStrictEqual(store.myProjects().map(p => p.name), ['Aisha substation review']);
  // change own password
  await store.changePassword('password-a1', 'password-a2');
  store.logout();
  await assert.rejects(() => store.login('aisha@example.com', 'password-a1'));
  await store.login('aisha@example.com', 'password-a2');
  store.logout();

  // admin manages users: disable blocks sign-in, enable restores,
  // role change, password reset, delete removes user + workspace
  // (promote Aisha directly in storage to act as administrator in tests)
  const db = JSON.parse(storage.getItem('gridlint-db-v2'));
  db.users.find(u => u.id === aisha.id).role = 'admin';
  storage.setItem('gridlint-db-v2', JSON.stringify(db));
  const admin = await store.login('aisha@example.com', 'password-a2');
  assert.strictEqual(admin.role, 'admin');
  const users = store.adminListUsers();
  assert.strictEqual(users.length, 3);
  const bilalRow = users.find(u => u.email === 'bilal@example.com');
  assert.strictEqual(bilalRow.usage.projects, 1);
  store.adminSetStatus(bilal.id, 'disabled');
  store.logout();
  await assert.rejects(() => store.login('bilal@example.com', 'password-b1'), /disabled/);
  await store.login('aisha@example.com', 'password-a2');
  store.adminSetStatus(bilal.id, 'active');
  await store.adminResetPassword(bilal.id, 'password-b9');
  assert.throws(() => store.adminDeleteUser(admin.id), /your own/);
  assert.throws(() => store.adminSetStatus(admin.id, 'disabled'), /your own/);
  const stats = store.adminStats();
  assert.strictEqual(stats.users, 3);
  assert.ok(stats.activeToday >= 2, 'recent sign-ins count as active today');
  assert.ok(stats.signIns >= 5, 'cumulative sign-ins are monitored');
  assert.strictEqual(stats.projects, 2);
  assert.strictEqual(stats.documents, 1);
  assert.strictEqual(stats.checks, 0);
  assert.strictEqual(stats.reports, 0);
  assert.ok(store.adminListUsers().some(u => u.activeToday));
  store.adminDeleteUser(bilal.id);
  assert.strictEqual(store.adminStats().users, 2);
  store.logout();
  await assert.rejects(() => store.login('bilal@example.com', 'password-b9'));

  // community directory is opt-in only and never exposes email
  await store.login('aisha@example.com', 'password-a2');
  assert.strictEqual(store.communityDirectory().length, 0);
  store.updateProfile('Aisha Khan', { optIn: true, headline: 'Substation design engineer' });
  const directory = store.communityDirectory();
  assert.strictEqual(directory.length, 1);
  assert.strictEqual(directory[0].name, 'Aisha Khan');
  assert.strictEqual(directory[0].headline, 'Substation design engineer');
  assert.ok(!('email' in directory[0]));
  store.updateProfile('Aisha Khan', { optIn: false, headline: '' });
  assert.strictEqual(store.communityDirectory().length, 0);

  // contact form messages are stored locally and visible to admin only
  store.logout();
  const msg = store.submitContactMessage({ name: 'Visitor One',
    email: 'visitor@example.com', topic: 'Feedback', message: 'Great compliance tool!' });
  assert.ok(msg.id);
  assert.throws(() => store.submitContactMessage({ name: 'V', email: 'bad', message: 'hi' }));
  assert.throws(() => store.adminContactMessages(), /sign in|Administrator/);
  await store.login('aisha@example.com', 'password-a2');
  assert.strictEqual(store.adminContactMessages().length, 1);
  assert.strictEqual(store.adminStats().contactMessages, 1);
  store.logout();

  // session persists across store instances on the same storage
  await store.login('aisha@example.com', 'password-a2');
  const reopened = createStore(storage);
  assert.strictEqual(reopened.currentUser().email, 'aisha@example.com');
  assert.strictEqual(reopened.myProjects().length, 1);

  console.log('store.test.js: all assertions passed');
})().catch(err => { console.error(err); process.exit(1); });
