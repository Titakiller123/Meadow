// Meadow app. Everything is saved on this device first and synced with your PC when it can reach it.
(function () {
  'use strict';
  const $ = s => document.querySelector(s);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const ic = (name, cls = '') => `<svg class="i ${cls}" aria-hidden="true"><use href="#i-${name}"/></svg>`;
  const COLLS = ['tasks', 'events', 'lists', 'done', 'settings', 'feeds', 'apps', 'projects', 'debts', 'food', 'foodlog', 'recipes', 'products', 'meals'];
  const LS = 'meadow-v1';

  // ---------- dates (all as local 'YYYY-MM-DD') ----------
  const pad = n => String(n).padStart(2, '0');
  const ds = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const pd = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
  const today = () => ds(new Date());
  const addDays = (s, n) => { const d = pd(s); d.setDate(d.getDate() + n); return ds(d); };
  const diffDays = (a, b) => Math.round((pd(b) - pd(a)) / 864e5);
  const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const WDL = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const MON = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  function dayLabel(s) {
    const n = diffDays(today(), s);
    if (n === 0) return 'Today';
    if (n === 1) return 'Tomorrow';
    if (n === -1) return 'Yesterday';
    const d = pd(s);
    if (n > 1 && n < 7) return WDL[d.getDay()];
    return `${WD[d.getDay()]}, ${MON[d.getMonth()].slice(0, 3)} ${d.getDate()}${d.getFullYear() !== new Date().getFullYear() ? ', ' + d.getFullYear() : ''}`;
  }
  const shortDay = s => { const n = diffDays(today(), s); if (n === 0) return 'Today'; if (n === 1) return 'Tomorrow'; const d = pd(s); return n > 1 && n < 7 ? WD[d.getDay()] : `${MON[d.getMonth()].slice(0, 3)} ${d.getDate()}`; };
  function timeLabel(t) {
    if (!t || !/^\d{1,2}:\d{2}/.test(t)) return t || '';
    const [h, m] = t.split(':').map(Number);
    return `${((h + 11) % 12) + 1}${m ? ':' + pad(m) : ''} ${h < 12 ? 'AM' : 'PM'}`;
  }
  const weekStart = s => addDays(s, -pd(s).getDay()); // weeks start on Sunday

  // repeats: daily | weekdays | weekly | biweekly | monthly | yearly
  const REPEATS = [['', 'Does not repeat'], ['daily', 'Every day'], ['weekdays', 'Every weekday (Mon to Fri)'], ['weekly', 'Every week'], ['biweekly', 'Every 2 weeks'], ['monthly', 'Every month'], ['yearly', 'Every year']];
  function nextDate(s, rep) {
    const d = pd(s);
    if (rep === 'daily') d.setDate(d.getDate() + 1);
    else if (rep === 'weekdays') { do d.setDate(d.getDate() + 1); while (d.getDay() === 0 || d.getDay() === 6); }
    else if (rep === 'weekly') d.setDate(d.getDate() + 7);
    else if (rep === 'biweekly') d.setDate(d.getDate() + 14);
    else if (rep === 'monthly') { const day = pd(s).getDate(); d.setDate(1); d.setMonth(d.getMonth() + 1); d.setDate(Math.min(day, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate())); }
    else if (rep === 'yearly') d.setFullYear(d.getFullYear() + 1);
    else return null;
    return ds(d);
  }
  function occursOn(ev, s) {
    if (ev.skip && ev.skip.includes(s)) return false;
    if (!ev.repeat) return ev.date === s;
    if (s < ev.date || (ev.until && s > ev.until)) return false;
    const a = pd(ev.date), b = pd(s), n = diffDays(ev.date, s);
    switch (ev.repeat) {
      case 'daily': return true;
      case 'weekdays': return b.getDay() > 0 && b.getDay() < 6;
      case 'weekly': return n % 7 === 0;
      case 'biweekly': return n % 14 === 0;
      case 'monthly': { const last = new Date(b.getFullYear(), b.getMonth() + 1, 0).getDate(); return b.getDate() === Math.min(a.getDate(), last); }
      case 'yearly': return a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
    }
    return false;
  }

  // ---------- local store + sync ----------
  let S = { db: {}, rev: 0, outbox: [], links: {}, cals: {} };
  try { S = Object.assign(S, JSON.parse(localStorage.getItem(LS) || '{}')); } catch {}
  for (const c of COLLS) S.db[c] = S.db[c] || {};
  S.links = S.links || {}; S.cals = S.cals || {};
  const persist = () => { try { localStorage.setItem(LS, JSON.stringify(S)); } catch {} };

  function put(coll, item) {
    item.updatedAt = Date.now();
    S.db[coll][item.id] = item;
    S.outbox.push({ coll, item });
    persist(); render(); soon();
    return item;
  }
  const del = (coll, id) => put(coll, { id, deleted: true });
  const all = coll => Object.values(S.db[coll]).filter(x => !x.deleted);
  const get = (coll, id) => { const x = S.db[coll][id]; return x && !x.deleted ? x : null; };

  // ---------- who's using Meadow ----------
  // Meadow is shared, but each person signs in. Their settings, debts, calorie log and money are their own.
  const knownHdr = () => (S.rev > 0 || S.user ? { 'X-Meadow-Known': '1' } : {});
  function resetLocal(user) {
    for (const c of COLLS) S.db[c] = {};
    S.rev = 0; S.outbox = []; S.links = {}; S.cals = {}; S.user = user; S.acct = null; S.me = null;
    persist();
  }
  async function api(path, body) {
    const r = await fetch(path, body === undefined ? { headers: knownHdr() } : { method: 'POST', headers: { 'Content-Type': 'application/json', ...knownHdr() }, body: JSON.stringify(body) });
    let j = {}; try { j = await r.json(); } catch {}
    if (!r.ok) throw Object.assign(new Error(j.error && j.error !== 'login' ? j.error : 'Please sign in'), { status: r.status });
    return j;
  }
  let loginMode = 'login';
  function showLogin(msg) {
    let el = $('#login');
    if (!el) { el = document.createElement('div'); el.id = 'login'; document.body.appendChild(el); }
    const first = loginMode === 'first';
    el.innerHTML = `<form class="panel login-card" data-form="${first ? 'first-login' : 'login'}">
      <div class="login-logo" aria-hidden="true">🌱</div>
      <h2>${first ? 'Set up your login' : 'Sign in to Meadow'}</h2>
      <p class="muted">${first ? 'Use the setup code you were given, then pick your own password.' : 'Meadow is shared at home. Sign in so your own settings and money show up.'}</p>
      <div class="field"><label for="lg-name">Username</label><input id="lg-name" class="inp big" name="name" autocomplete="username" autocapitalize="off" spellcheck="false" required></div>
      ${first ? `<div class="field"><label for="lg-code">Setup code</label><input id="lg-code" class="inp" name="code" inputmode="numeric" autocomplete="one-time-code" placeholder="6 digits" required></div>` : ''}
      <div class="field"><label for="lg-pw">${first ? 'Pick a password' : 'Password'}</label><input id="lg-pw" class="inp" name="password" type="password" autocomplete="${first ? 'new-password' : 'current-password'}" required minlength="${first ? 4 : 1}"></div>
      <div class="note warn" id="lg-msg" role="alert">${esc(msg || '')}</div>
      <div class="btnrow"><button class="btn solid" style="flex:1">${first ? 'Save and sign in' : 'Sign in'}</button></div>
      <button type="button" class="linkbtn" data-act="login-mode">${first ? 'I already have a password' : 'First time here? Use a setup code'}</button>
    </form>`;
    el.hidden = false; document.body.classList.add('locked');
    setTimeout(() => { const i = $('#lg-name'); if (i && !i.value) i.focus(); }, 60);
  }
  function hideLogin() { const el = $('#login'); if (el) el.hidden = true; document.body.classList.remove('locked'); }
  async function doLogin(f) {
    const v = n => (f.querySelector(`[name=${n}]`) || {}).value || '';
    const first = f.dataset.form === 'first-login', msg = $('#lg-msg');
    if (msg) msg.textContent = 'Signing in…';
    try {
      const a = await api(first ? '/api/first-login' : '/api/login', { name: v('name').trim(), password: v('password'), code: v('code') });
      // a different person on this device: start from their data, not the last person's
      if (S.user !== a.user.id && !(S.user === undefined && a.user.main)) resetLocal(a.user.id);
      S.user = a.user.id; S.me = a.user; S.acct = a; persist();
      loginMode = 'login'; hideLogin(); render(); sync(); refreshLinks(true); refreshCals(true);
      toast(first ? `Welcome, ${a.user.name}!` : `Signed in as ${a.user.name}`);
    } catch (e) { if (msg) msg.textContent = e.message || 'Couldn\'t reach your PC. Try again.'; }
  }
  async function loadAcct() {
    try { const a = await api('/api/me'); const before = JSON.stringify(S.acct); S.acct = a; S.me = a.user; persist(); if (JSON.stringify(a) !== before) rerender(); }
    catch (e) { if (e.status === 401) showLogin(); }
  }
  function peoplePanel() {
    const a = S.acct;
    if (!a) return `<section class="panel">${panelHead('user', 'People and login')}<div class="muted" style="font-size:14px">Connect to your PC to see who uses Meadow.</div></section>`;
    const me = a.user, main = me.main;
    const rows = a.people.map((p, i) => `<div class="line ${i ? '' : 'first'}" style="min-height:52px"><div class="lt"><b>${esc(p.name || 'No username yet')}${p.me ? ' <span class="count">(you)</span>' : ''}</b><span>${p.ready ? (p.main ? 'Set Meadow up' : 'Has their own login') : p.setupCode ? `Hasn't signed in yet · setup code <b class="num" style="letter-spacing:.08em">${esc(p.setupCode)}</b>` : 'Hasn\'t signed in yet'}</span></div>
      ${main && !p.main ? `<button class="textbtn" data-act="person-reset" data-id="${esc(p.id)}" title="For when they forget their password">New code</button><button class="textbtn" data-act="person-remove" data-id="${esc(p.id)}">Remove</button>` : ''}</div>`).join('');
    const nudge = main && !me.hasPassword ? `<div class="note warn" style="margin:0 0 12px">Pick a username and password, so you can sign in on another phone or after clearing Safari. Until then this device stays signed in as you.</div>` : '';
    return `<section class="panel">${panelHead('user', 'People and login', `<span class="count">Signed in as ${esc(me.name || 'you')}</span>`)}
      ${nudge}
      <form data-form="account">
        <div class="two"><div class="field"><label for="ac-name">Your username</label><input id="ac-name" class="inp" name="name" value="${esc(me.name)}" autocomplete="username" autocapitalize="off" spellcheck="false" placeholder="Pick one"></div>
        <div class="field"><label for="ac-pw">${me.hasPassword ? 'New password' : 'Password'}</label><input id="ac-pw" class="inp" name="password" type="password" autocomplete="new-password" placeholder="${me.hasPassword ? 'Leave empty to keep it' : 'At least 4 characters'}"></div></div>
        ${me.hasPassword ? `<div class="field"><label for="ac-cur">Current password (only to change it)</label><input id="ac-cur" class="inp" name="currentPassword" type="password" autocomplete="current-password"></div>` : ''}
        <div class="btnrow"><button class="btn solid">Save</button>${me.hasPassword || !main ? `<button type="button" class="btn" data-act="logout">${ic('x', 's')}Sign out</button>` : ''}</div>
      </form>
      <div style="margin-top:14px">${rows}</div>
      ${main ? `<form class="quick" data-form="add-person" style="margin-top:10px"><label class="sr" for="np">Add someone</label><input id="np" name="q" placeholder="Add someone by username" autocomplete="off" autocapitalize="off"><button>Add</button></form>
      <div class="note">Everyone shares tasks, the calendar, projects and the kitchen. Each person has their own settings, debts, calorie log and Money Quest. Someone new signs in on their phone with <b>First time here? Use a setup code</b>.</div>` : '<div class="note">Everyone shares tasks, the calendar, projects and the kitchen. Your settings, debts, calorie log and money are only yours.</div>'}
    </section>`;
  }

  let syncState = 'idle', syncing = false, again = false, timer = null, calsDirty = false;
  const soon = () => { clearTimeout(timer); timer = setTimeout(sync, 400); };
  async function sync() {
    if (syncing) { again = true; return; }
    syncing = true; syncState = 'busy'; drawSync();
    const sending = S.outbox.slice(0, 2000);
    try {
      const r = await fetch('/api/sync', { method: 'POST', headers: { 'Content-Type': 'application/json', ...knownHdr() }, body: JSON.stringify({ since: S.rev, changes: sending }) });
      if (r.status === 401) { syncing = false; syncState = 'idle'; drawSync(); showLogin(); return; }
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const j = await r.json();
      if (j.user && S.user && S.user !== j.user.id) { resetLocal(j.user.id); syncing = false; return sync(); } // someone else signed in on this device
      if (j.user) { S.user = j.user.id; S.me = j.user; }
      S.outbox.splice(0, sending.length);
      const pending = new Set(S.outbox.map(o => o.coll + '/' + o.item.id));
      let changed = false;
      for (const { coll, item } of j.changes) {
        if (!S.db[coll] || pending.has(coll + '/' + item.id)) continue;
        const cur = S.db[coll][item.id];
        if (cur && cur._rev === item._rev && cur.updatedAt === item.updatedAt) continue;
        if (cur && !cur._rev && (cur.updatedAt || 0) > (item.updatedAt || 0)) continue;
        S.db[coll][item.id] = item; changed = true;
      }
      S.rev = j.rev; syncState = 'ok'; persist();
      if (changed) render();
      if (calsDirty) { calsDirty = false; refreshCals(true); refreshLinks(true); }
    } catch { syncState = 'offline'; }
    syncing = false; drawSync();
    if (again) { again = false; soon(); }
  }
  function drawSync() {
    const b = $('#sync'), pending = S.outbox.length;
    b.className = 'sync ' + (syncState === 'offline' ? 'offline' : syncState === 'busy' ? 'busy' : '');
    const label = syncState === 'offline' ? (pending ? `Offline · ${pending} to sync` : 'Offline') : syncState === 'busy' ? 'Syncing' : 'Saved';
    b.innerHTML = `<span class="dot"></span><span class="slbl">${label}</span>`; b.setAttribute('aria-label', label); b.title = label;
  }

  // ---------- your other apps and calendars (read-only, through your PC) ----------
  let linksBusy = false, calsBusy = false;
  const rerender = () => { if ($('#sheet').hidden && !document.activeElement?.matches?.('input,textarea,select')) render(); };
  async function refreshLinks(force) {
    if (linksBusy) return; linksBusy = true;
    try {
      const r = await fetch('/api/links' + (force ? '?force=1' : ''), { headers: knownHdr() });
      if (r.ok) { const j = await r.json(); const before = JSON.stringify(S.links); S.links = j; persist(); if (JSON.stringify(j) !== before) rerender(); }
    } catch {}
    linksBusy = false;
  }
  async function refreshCals(force) {
    if (calsBusy) return; calsBusy = true;
    try {
      const r = await fetch('/api/calendars' + (force ? '?force=1' : ''), { headers: knownHdr() });
      if (r.ok) { const j = await r.json(); const before = JSON.stringify(S.cals); S.cals = j; persist(); if (JSON.stringify(j) !== before) rerender(); }
    } catch {}
    calsBusy = false;
  }
  const money = () => (S.links.money && S.links.money.data) || null;
  const dice = () => (S.links.dice && S.links.dice.data) || null;
  const feeds = () => all('feeds').sort((a, b) => (a.created || 0) - (b.created || 0));
  const customApps = () => all('apps').sort((a, b) => (a.created || 0) - (b.created || 0));
  // the address of each app, from wherever you opened Meadow (this PC, Wi-Fi or Tailscale)
  function appUrl(which) {
    const h = location.hostname, local = h === 'localhost' || h === '127.0.0.1', ts = h.endsWith('.ts.net');
    if (typeof which === 'object') return local ? `http://localhost:${which.port}` : ts && which.tsPort ? `https://${h}:${which.tsPort}` : `http://${h}:${which.port}`;
    if (which === 'money') return local ? 'http://localhost:3100' : ts ? `https://${h}:8443` : `http://${h}:3100`;
    return local ? 'http://localhost:3000' : ts ? `https://${h}` : `http://${h}:3000`;
  }
  function fmtMoney(n, cur) {
    if (settings().hideAmounts) return '•••';
    if (n == null || isNaN(n)) return '–';
    const neg = n < 0, v = Math.abs(n);
    return (neg ? '−' : '') + (cur || '$') + v.toLocaleString(undefined, { minimumFractionDigits: v % 1 ? 2 : 0, maximumFractionDigits: 2 });
  }
  function ago(t) {
    if (!t) return '';
    const m = Math.round((Date.now() - t) / 6e4);
    if (m < 1) return 'just now';
    if (m < 60) return `${m} min ago`;
    if (m < 60 * 20) return `${Math.round(m / 60)} h ago`;
    return new Date(t).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  }
  // bills, paydays, game sessions, your other apps' dates and calendar feeds on a given day
  function linkItemsOn(day) {
    const out = [], s = settings(), m = money(), d = dice();
    if (m && s.showMoney !== false) for (const u of m.upcoming || []) if (u.due === day) out.push({ kind: u.type === 'income' ? 'pay' : 'bill', title: u.name, sub: u.type === 'income' ? (u.variable ? 'Payday · Money Quest' : `Payday · ${fmtMoney(u.amount, m.currency)}`) : `Bill · ${fmtMoney(u.amount, m.currency)}${u.autopay ? ' · pays itself' : ''}`, app: 'money' });
    if (d && s.showGames !== false) for (const c of visibleCamps()) if (c.next && c.next.date === day) out.push({ kind: 'game', title: c.name, sub: ['Game session', c.next.note].filter(Boolean).join(' · '), time: c.next.time, app: 'dice' });
    for (const f of food()) if (f.expires === day) out.push({ kind: 'food', title: `${f.name} expires`, sub: `${(PLACES.find(p => p[0] === f.place) || PLACES[0])[1]}${fmtQty(f) ? ' · ' + fmtQty(f) + ' left' : ''} · Kitchen`, food: f.id });
    for (const d of openDebts()) if (dueOn(d, day)) out.push({ kind: 'debt', title: d.name, sub: `Payment due${d.min ? ' · min ' + fmtMoney(+d.min, cur()) : ''} · Debts`, debt: d.id });
    for (const a of customApps()) {
      const L = (S.links.apps || {})[a.id];
      if (a.on === false || !L || !L.data || !Array.isArray(L.data.events)) continue;
      for (const e of L.data.events) if (e && e.date === day) out.push({ kind: 'app', title: String(e.title || ''), sub: [e.sub, a.name].filter(Boolean).join(' · '), time: e.time, app: a, color: a.color });
    }
    for (const f of feeds()) {
      const C = S.cals[f.id];
      if (f.on === false || !C || !C.events) continue;
      for (const e of C.events) if (e.date === day || (e.endDate && e.date <= day && day <= e.endDate)) {
        out.push({ kind: 'feed', title: e.title, sub: [e.end ? `Until ${timeLabel(e.end)}` : '', e.location, f.name || C.calName].filter(Boolean).join(' · '), time: e.allDay ? '' : e.start, allDay: e.allDay, color: f.color, feed: f.id });
      }
    }
    return out;
  }
  function visibleCamps() {
    const d = dice(); if (!d) return [];
    const hidden = settings().hiddenCamps;
    return d.camps.filter(c => hidden ? !hidden.includes(c.id) : (c.next || c.players >= 2));
  }

  // ---------- settings + lists ----------
  const LIST_ICONS = ['inbox', 'home', 'book', 'heart', 'briefcase', 'cart', 'dumbbell', 'dice', 'palette', 'wrench', 'leaf', 'paw', 'plane', 'bulb', 'wallet', 'target'];
  const EMOJI_TO_ICON = { '📥': 'inbox', '🏡': 'home', '📚': 'book', '🌸': 'heart', '💼': 'briefcase', '🛒': 'cart', '💪': 'dumbbell', '🎲': 'dice', '🎨': 'palette', '🧹': 'home', '🔧': 'wrench', '🌿': 'leaf', '🐾': 'paw', '✈️': 'plane', '💡': 'bulb', '❤️': 'heart' };
  const DEFAULT_LISTS = [
    { id: 'inbox', name: 'Inbox', icon: 'inbox', color: '#7d776a', order: 0 },
    { id: 'home', name: 'House', icon: 'home', color: '#b0704a', order: 1 },
    { id: 'school', name: 'School', icon: 'book', color: '#4a6fb8', order: 2 },
    { id: 'personal', name: 'Personal', icon: 'heart', color: '#b5506a', order: 3 },
  ];
  const COLORS = ['#3f6f36', '#2f7a8c', '#4a6fb8', '#7a5cc0', '#b5506a', '#b8553a', '#b0704a', '#b08a2e', '#7d776a'];
  const THEMES = [
    { id: 'sunrise', name: 'Sunrise', note: 'Warm paper, amber and green', c: ['#fbf8f1', '#a9cf86', '#d97706'] },
    { id: 'meadow', name: 'Meadow', note: 'Soft greens and cream', c: ['#f5f2ea', '#9fcb7e', '#3f6f36'] },
    { id: 'seaside', name: 'Seaside', note: 'Sea breeze and sand', c: ['#eff3f4', '#8cc3d6', '#235f7a'] },
    { id: 'blossom', name: 'Blossom', note: 'Spring petals', c: ['#f8f1f0', '#f2c4cc', '#9c3f58'] },
    { id: 'firefly', name: 'Firefly night', note: 'Dark and calm', c: ['#16192a', '#3f6457', '#e9c96b'] },
  ];
  function settings() {
    return Object.assign({ name: '', buddy: 'Pip', theme: 'light', sound: true, cozy: false, showMoney: true, showGames: true, hideAmounts: false, hiddenCamps: null }, get('settings', 'main') || {});
  }
  function setSetting(k, v) { const s = Object.assign({ id: 'main' }, get('settings', 'main') || {}); s[k] = v; put('settings', s); }
  function lists() {
    const have = all('lists');
    const ids = new Set(Object.keys(S.db.lists));
    for (const l of DEFAULT_LISTS) if (!ids.has(l.id)) have.push(l); // defaults have fixed ids, so devices never duplicate them
    return have.map(l => ({ ...l, icon: l.icon || EMOJI_TO_ICON[l.emoji] || 'leaf' })).sort((a, b) => (a.order ?? 99) - (b.order ?? 99));
  }
  const listOf = id => lists().find(l => l.id === id) || lists()[0];

  // ---------- tasks ----------
  const openTasks = () => all('tasks').filter(t => !t.done);
  function sortTasks(a, b) {
    const pr = { high: 0, normal: 1, low: 2 };
    return (a.due || '9999').localeCompare(b.due || '9999') || (a.time || '99').localeCompare(b.time || '99') || (pr[a.priority || 'normal'] - pr[b.priority || 'normal']) || (a.created || 0) - (b.created || 0);
  }
  function completeTask(id, el) {
    const t = get('tasks', id);
    if (!t) return;
    const before = JSON.parse(JSON.stringify(t));
    const rec = { id: uid(), taskId: t.id, title: t.title, day: today(), at: Date.now(), plant: ART.PLANTS[Math.floor(Math.random() * ART.PLANTS.length)] };
    fresh = rec.id;
    put('done', rec);
    let msg = settings().cozy ? 'Done. A new flower is growing.' : 'Done.';
    if (t.repeat && t.due) {
      let n = nextDate(t.due, t.repeat);
      while (n <= today()) n = nextDate(n, t.repeat);
      t.due = n;
      (t.checklist || []).forEach(c => (c.done = false));
      msg = `Done. Next one: ${dayLabel(n)}`;
    } else { t.done = true; t.doneAt = Date.now(); }
    put('tasks', t);
    petals(el);
    chime();
    buddyLine = cheer();
    const bought = /^buy\s+\S/i.test(t.title) ? (t.buy || t.title.replace(/^buy\s+/i, '')).trim() : '';
    toast(msg, () => { put('tasks', before); del('done', rec.id); }, bought ? [['Put in kitchen', () => putAway(bought, t.place)]] : []);
  }
  function uncompleteTask(id) {
    const t = get('tasks', id); if (!t) return;
    t.done = false; delete t.doneAt; put('tasks', t);
    const recs = all('done').filter(d => d.taskId === id).sort((a, b) => b.at - a.at);
    if (recs[0]) del('done', recs[0].id);
  }

  // quick add: "call mom tomorrow", "essay due fri !", "laundry today"
  function parseQuick(text) {
    let title = text.trim(), due = '', priority = 'normal';
    if (/(^|\s)!+$/.test(title) || /(^|\s)!high$/i.test(title)) { priority = 'high'; title = title.replace(/\s*!+(high)?$/i, ''); }
    const rules = [
      [/\s+(today|tonight|tdy)$/i, () => today()],
      [/\s+(tomorrow|tmr|tmrw)$/i, () => addDays(today(), 1)],
      [/\s+next week$/i, () => addDays(today(), 7)],
    ];
    for (const [re, f] of rules) if (re.test(title)) { due = f(); title = title.replace(re, ''); break; }
    if (!due) {
      const m = title.match(/\s+(?:on\s+)?(sun|mon|tue|tues|wed|thu|thur|thurs|fri|sat)(?:day|nesday|urday|sday)?$/i);
      if (m) {
        const target = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'].indexOf(m[1].slice(0, 3).toLowerCase());
        let d = addDays(today(), 1); while (pd(d).getDay() !== target) d = addDays(d, 1);
        due = d; title = title.slice(0, m.index);
      }
    }
    return { title: title.trim() || text.trim(), due, priority };
  }
  function addTask(fields) {
    return put('tasks', Object.assign({ id: uid(), title: '', notes: '', list: 'inbox', due: '', time: '', priority: 'normal', repeat: '', checklist: [], done: false, created: Date.now() }, fields));
  }

  // ---------- garden ----------
  let fresh = null, buddyLine = null;
  const doneOn = day => all('done').filter(d => d.day === day);
  function streak() {
    const days = new Set(all('done').map(d => d.day));
    let s = today(), n = 0;
    if (!days.has(s)) s = addDays(s, -1); // today still counts as "not yet"
    while (days.has(s)) { n++; s = addDays(s, -1); }
    return n;
  }
  function weekPlants() {
    const ws = weekStart(today());
    return all('done').filter(d => d.day >= ws).sort((a, b) => a.at - b.at).map(d => ({ id: d.id, plant: d.plant, fresh: d.id === fresh }));
  }
  function mood() {
    const h = new Date().getHours();
    const n = doneOn(today()).length, left = dueToday().length + overdue().length;
    if (h >= 22 || h < 6) return 'sleepy';
    if (n > 0 && left === 0) return 'proud';
    if (n > 0) return 'happy';
    return 'calm';
  }
  function cheer() {
    const n = doneOn(today()).length + 1;
    const lines = [`That's ${n} done today. Nice work.`, 'One less thing on your mind.', 'Steady progress. Keep going.', 'Small wins add up.', 'Another flower for the garden.'];
    if (dueToday().length + overdue().length <= 1) lines.push('Almost caught up for today.');
    return lines[Math.floor(Math.random() * lines.length)];
  }
  function buddySays() {
    if (buddyLine) return buddyLine;
    const s = settings(), h = new Date().getHours(), name = s.name ? `, ${s.name}` : '';
    const od = overdue().length, dt = dueToday().length, ev = eventsOn(today()).length + linkItemsOn(today()).length;
    if (h >= 22 || h < 6) return doneOn(today()).length ? 'Good work today. Time to rest.' : 'It\'s late. Tomorrow is a fresh start.';
    if (!all('tasks').length && !all('events').length) return `Hi${name}. Tap + to add your first task.`;
    if (od) return `${od} task${od > 1 ? 's' : ''} carried over. Start with the easiest one?`;
    if (dt) return `${dt} task${dt > 1 ? 's' : ''} for today${ev ? ` and ${ev} thing${ev > 1 ? 's' : ''} on the calendar` : ''}.`;
    if (ev) return `No tasks due. ${ev} thing${ev > 1 ? 's' : ''} on the calendar today.`;
    return `Nothing due today${name}. A calm day.`;
  }

  // ---------- events ----------
  function eventsOn(day) {
    return all('events').filter(e => occursOn(e, day)).sort((a, b) => (a.allDay ? '00' : a.start || '99').localeCompare(b.allDay ? '00' : b.start || '99'));
  }
  const overdue = () => openTasks().filter(t => t.due && t.due < today()).sort(sortTasks);
  const dueToday = () => openTasks().filter(t => t.due === today()).sort(sortTasks);

  // ---------- projects (house projects, school projects, anything with several steps) ----------
  const STATUSES = [['active', 'In progress'], ['planned', 'Planned'], ['paused', 'On hold'], ['done', 'Finished']];
  const projects = () => all('projects').sort((a, b) => (a.target || '9999').localeCompare(b.target || '9999') || (a.created || 0) - (b.created || 0));
  const projTasks = id => all('tasks').filter(t => t.project === id);
  function projStats(p) {
    const ts = projTasks(p.id), done = ts.filter(t => t.done).length;
    const next = ts.filter(t => !t.done).sort(sortTasks)[0] || null;
    return { total: ts.length, done, pct: ts.length ? Math.round(done / ts.length * 100) : 0, next };
  }
  const statusTag = st => `<span class="tag ${{ active: 'blue', planned: '', paused: 'warn', done: 'good' }[st] || ''}">${esc((STATUSES.find(x => x[0] === st) || STATUSES[1])[1])}</span>`;

  // ---------- rendering ----------
  const PAGES = ['home', 'tasks', 'calendar', 'projects', 'money', 'debts', 'kitchen', 'meals', 'games', 'connections', 'settings', 'more'];
  let tab = { today: 'home', me: 'settings' }[location.hash.slice(1)] || location.hash.slice(1) || 'home';
  if (!PAGES.includes(tab)) tab = 'home';
  let listFilter = 'all', showDone = false, calMonth = today().slice(0, 7), calSel = today(), projOpen = null;

  function greet() {
    const h = new Date().getHours(), n = settings().name;
    const g = h < 5 ? 'Good evening' : h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
    return g + (n ? `, ${esc(n)}` : '');
  }
  function themeMode() {
    const t = settings().theme;
    if (t === 'auto') return matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    return t === 'dark' || t === 'firefly' ? 'dark' : 'light';
  }
  const NAV = [
    ['home', 'grid', 'Home'], ['tasks', 'check', 'Tasks'], ['calendar', 'cal', 'Calendar'], ['projects', 'folder', 'Projects'],
    ['money', 'wallet', 'Money'], ['debts', 'receipt', 'Debts'], ['kitchen', 'fridge', 'Kitchen'], ['meals', 'flame', 'Meals'], ['games', 'dice', 'Game nights'], ['connections', 'link', 'Connections'], ['settings', 'gear', 'Settings'],
  ];
  function drawSide() {
    const counts = { tasks: dueToday().length + overdue().length || '', projects: projects().filter(p => p.status === 'active').length || '', debts: openDebts().length || '', kitchen: useSoon().length || '' };
    $('#side').innerHTML = `<div class="brand"><img src="/icon.svg" alt="">Meadow</div>
      <button class="add" data-act="add">${ic('plus', 's')}New</button>
      ${NAV.map(([id, icon, name], i) => `${i === 4 || i === 9 ? '<div class="gap"></div>' : ''}<button class="nav ${tab === id ? 'on' : ''}" data-tab="${id}" aria-current="${tab === id ? 'page' : 'false'}">${ic(icon, 'm')}${name}${counts[id] ? `<span class="c">${counts[id]}</span>` : ''}</button>`).join('')}
      <div class="foot">${syncState === 'offline' ? 'Offline. Changes are saved on this device.' : 'Synced with your PC'}</div>`;
  }
  function render() {
    document.body.dataset.theme = themeMode();
    const meta = document.querySelector('meta[name=theme-color]');
    if (meta) meta.content = getComputedStyle(document.body).getPropertyValue('--bg').trim() || '#f3f2ec';
    const navTab = ['projects', 'money', 'debts', 'kitchen', 'meals', 'games', 'connections', 'settings'].includes(tab) ? 'more' : tab;
    document.querySelectorAll('#tabs [data-tab]').forEach(b => { b.classList.toggle('on', b.dataset.tab === navTab); b.setAttribute('aria-current', b.dataset.tab === navTab ? 'page' : 'false'); });
    const d = new Date(), date = `${WDL[d.getDay()]}, ${MON[d.getMonth()]} ${d.getDate()}`;
    const titles = {
      home: `<small>${date}</small>Overview`, tasks: `<small>${openTasks().length} open</small>Tasks`, calendar: `<small>${date}</small>Calendar`,
      projects: `<small>${projects().filter(p => p.status === 'active').length} in progress</small>Projects`, money: '<small>From Money Quest</small>Money', debts: `<small>${openDebts().length} open</small>Debts`, kitchen: `<small>${food().length} items · ${useSoon().length} to use soon</small>Kitchen`, meals: `<small>${Math.round(dayTotals(today()).kcal)} of ${kcalGoal()} kcal today</small>Meals`,
      games: '<small>From Dice and Luck</small>Game nights', connections: '<small>Apps and calendars</small>Connections', settings: '<small>Meadow</small>Settings', more: '<small>Everything else</small>More',
    };
    $('#title').innerHTML = titles[tab];
    const keepScroll = window.scrollY;
    $('#app').innerHTML = { home: viewHome, tasks: viewTasks, calendar: viewCalendar, projects: viewProjects, money: viewMoney, debts: viewDebts, kitchen: viewKitchen, meals: viewMeals, games: viewGames, connections: viewConnections, settings: viewSettings, more: viewMore }[tab]();
    window.scrollTo(0, keepScroll);
    drawSide(); drawSync();
    fresh = null;
  }
  const panelHead = (icon, title, extra = '', cls = '') => `<div class="panel-h"><h2>${icon ? ic(icon, cls) : ''}${title}</h2>${extra}</div>`;
  const sec = title => `<div class="sec"><h2>${title}</h2></div>`;
  const openLink = (href, label = 'Open') => `<a class="linkbtn" href="${esc(href)}" target="_blank" rel="noopener">${label} ${ic('ext', 's')}</a>`;
  const goLink = (to, label) => `<button class="linkbtn" data-tab="${to}">${label} ${ic('right', 's')}</button>`;

  function taskRow(t, opts = {}) {
    const l = listOf(t.list), late = t.due && t.due < today() && !t.done;
    const cl = t.checklist || [], pr = t.project && get('projects', t.project);
    const meta = [];
    if (opts.showList !== false) meta.push(`<span><i class="dotc" style="background:${esc(l.color)}"></i>${esc(l.name)}</span>`);
    if (pr && opts.showProject !== false) meta.push(`<span>${ic('folder')}${esc(pr.name)}</span>`);
    if (t.due && opts.showDue !== false) meta.push(`<span class="${late ? 'late' : ''}">${dayLabel(t.due)}</span>`);
    if (t.time) meta.push(`<span>${ic('clock')}${timeLabel(t.time)}</span>`);
    if (t.repeat) meta.push(`<span>${ic('repeat')}${esc((REPEATS.find(r => r[0] === t.repeat) || ['', ''])[1].replace('Every ', ''))}</span>`);
    if (cl.length) meta.push(`<span>${ic('check')}${cl.filter(c => c.done).length}/${cl.length}</span>`);
    if (t.notes) meta.push(`<span>${ic('note')}Notes</span>`);
    if (t.priority === 'high') meta.push('<span class="late">Important</span>');
    return `<div class="row ${t.done ? 'done' : ''}">
      <button class="check p-${t.priority || 'normal'}" data-act="${t.done ? 'undone' : 'done'}" data-id="${t.id}" aria-label="${t.done ? 'Mark not done' : 'Mark done'}: ${esc(t.title)}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 12.5l4 4 8-9" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg></button>
      <div class="body" data-act="edit-task" data-id="${t.id}" role="button" tabindex="0"><div class="t">${esc(t.title)}</div>${meta.length ? `<div class="meta">${meta.join('')}</div>` : ''}</div>
    </div>`;
  }

  // one day's schedule: your events, calendar feeds, bills, paydays, game sessions, other apps
  function kindColor(x) {
    if (x.color) return x.color;
    return { bill: 'var(--bill)', pay: 'var(--money)', game: 'var(--game)', app: 'var(--accent)', feed: 'var(--accent)', debt: 'var(--warn)', food: 'var(--heat3)' }[x.kind] || COLORS[1];
  }
  function schedule(day) {
    const rows = eventsOn(day).map(e => ({ sort: e.allDay ? '00:00' : e.start || '99', when: e.allDay ? 'All day' : timeLabel(e.start), color: e.color || COLORS[1], title: e.title, sub: [e.end && !e.allDay ? `Until ${timeLabel(e.end)}` : '', e.location].filter(Boolean).join(' · '), act: 'edit-event', id: e.id }));
    for (const x of linkItemsOn(day)) {
      const label = { bill: 'Bill', pay: 'Payday', game: 'Session', app: 'Today', feed: 'All day', debt: 'Due', food: 'Expires' }[x.kind];
      rows.push({ sort: x.time || (x.kind === 'feed' && x.allDay ? '00:00' : '00:01'), when: x.time ? timeLabel(x.time) : label, color: kindColor(x), title: x.title, sub: x.sub, href: x.app ? appUrl(x.app) : '', act: x.kind === 'feed' ? 'feed-ev' : x.kind === 'debt' ? 'pay-debt' : x.kind === 'food' ? 'edit-food' : '', id: x.feed || x.debt || x.food || '' });
    }
    return rows.sort((a, b) => a.sort.localeCompare(b.sort));
  }
  function tlRow(r, day) {
    const inner = `<span class="when">${esc(r.when)}</span><span class="pin" style="color:${esc(r.color)}"></span><div><div class="t">${esc(r.title)}</div>${r.sub ? `<div class="sub">${esc(r.sub)}</div>` : ''}</div>`;
    if (r.href) return `<a class="tl-row" href="${esc(r.href)}" target="_blank" rel="noopener">${inner}<span class="go">${ic('ext', 's')}</span></a>`;
    return `<div class="tl-row" ${r.act ? `data-act="${r.act}" data-id="${esc(r.id)}" data-day="${day}" role="button" tabindex="0"` : ''}>${inner}<span class="go">${r.act === 'edit-event' ? ic('right', 's') : ''}</span></div>`;
  }
  const nowHM = () => `${pad(new Date().getHours())}:${pad(new Date().getMinutes())}`;
  function nextUp() {
    const t = today(), now = nowHM();
    const up = schedule(t).find(r => /^\d\d:\d\d$/.test(r.sort) && r.sort >= now && r.sort !== '00:00' && r.sort !== '00:01');
    if (up) return { day: t, r: up };
    for (let i = 1; i <= 14; i++) { const r = schedule(addDays(t, i))[0]; if (r) return { day: addDays(t, i), r }; }
    return null;
  }
  function staleNote(L, name) {
    if (!L || L.ok) return '';
    if (L.error === 'needs-update') return `<div class="note warn">${name} needs the small Meadow update (run “Connect my apps” once).</div>`;
    return `<div class="note warn">${name} isn't running right now${L.at ? `, so this is from ${ago(L.at)}` : ''}. It refreshes by itself when it's back.</div>`;
  }

  // ---------- Home: the dashboard ----------
  // contour lines for the header card (original artwork: a little hill seen from above)
  const TOPO = `<svg class="topo" viewBox="0 0 600 260" preserveAspectRatio="xMaxYMid slice" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="1.2">${
    [0, 1, 2, 3, 4, 5, 6, 7].map(i => { const k = 1 + i * .42, cx = 470, cy = 120; return `<path d="M${cx - 30 * k} ${cy}c${-4 * k} ${-26 * k} ${22 * k} ${-46 * k} ${52 * k} ${-44 * k}s${44 * k} ${14 * k} ${50 * k} ${38 * k}s${-12 * k} ${44 * k} ${-46 * k} ${46 * k}s${-52 * k} ${-12 * k} ${-56 * k} ${-40 * k}z"/>`; }).join('')
  }${[0, 1, 2, 3].map(i => { const k = 1 + i * .55, cx = 120, cy = 210; return `<path d="M${cx - 26 * k} ${cy}c${2 * k} ${-20 * k} ${20 * k} ${-30 * k} ${40 * k} ${-26 * k}s${30 * k} ${16 * k} ${26 * k} ${32 * k}s${-24 * k} ${24 * k} ${-44 * k} ${18 * k}s${-24 * k} ${-12 * k} ${-22 * k} ${-24 * k}z"/>`; }).join('')}</g></svg>`;
  const isoWeek = d => { const x = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())); const n = x.getUTCDay() || 7; x.setUTCDate(x.getUTCDate() + 4 - n); const y0 = new Date(Date.UTC(x.getUTCFullYear(), 0, 1)); return Math.ceil(((x - y0) / 864e5 + 1) / 7); };
  function homeHero() {
    const d = new Date(), t = today(), y = d.getFullYear();
    const yLen = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0 ? 366 : 365, doy = diffDays(`${y}-01-01`, t) + 1;
    const mins = d.getHours() * 60 + d.getMinutes(), dayPct = Math.round(mins / 1440 * 100);
    const dim = new Date(y, d.getMonth() + 1, 0).getDate(), wd = d.getDay() || 7;
    return `<section class="panel hero span-3">${TOPO}
      <div><div class="eyebrow">Daily brief</div>
        <h2>${greet()}</h2><p>${summaryLine().replace(/^./, c => c.toUpperCase())}</p>
        <div class="actions"><button class="btn small solid" data-act="add">${ic('plus', 's')}New</button><button class="btn small" data-tab="tasks">${ic('check', 's')}Tasks</button><button class="btn small" data-tab="calendar">${ic('cal', 's')}Calendar</button></div></div>
      <div class="almanac" aria-label="Where you are in time">
        <div class="cell w"><div class="l"><span>Day</span><span>${nowHM()} · ${dayPct}%</span></div><div class="ticks" role="img" aria-label="${dayPct}% of the day gone"><i style="width:${dayPct}%"></i></div></div>
        <div class="cell"><div class="l">Week</div><div class="v">${pad(isoWeek(d))}<span class="muted" style="font-size:12px"> / day ${wd}</span></div></div>
        <div class="cell"><div class="l">Month</div><div class="v">${d.getDate()}<span class="muted" style="font-size:12px"> / ${dim}</span></div></div>
        <div class="cell w"><div class="l"><span>Year ${y}</span><span>day ${doy} · ${yLen - doy} left</span></div><div class="bar blue" role="img" aria-label="${Math.round(doy / yLen * 100)}% of the year gone"><i style="width:${(doy / yLen * 100).toFixed(1)}%"></i></div></div>
      </div></section>`;
  }
  function kpiStrip() {
    const s = settings(), m = money(), t = today(), cells = [];
    const done = doneOn(t).length, od = overdue().length, left = dueToday().length + od;
    const pct = done + left ? Math.round(done / (done + left) * 100) : 0;
    cells.push(`<button class="kpi" data-tab="tasks"><span class="k">${ic('check', 'accent')}Today</span><span class="v num">${done}/${done + left}</span><span class="d">${left ? `${left} left` : done ? 'All done' : 'Nothing due'}</span><span class="meter good"><i style="width:${pct}%"></i></span></button>`);
    cells.push(`<button class="kpi" data-tab="tasks"><span class="k">${ic('alert', od ? 'warn' : 'accent')}Overdue</span><span class="v num ${od ? 'warn' : ''}">${od}</span><span class="d">${od ? 'carried over' : 'all caught up'}</span></button>`);
    const fsoon = useSoon().length, flow = runningLow().length, fn = food().length;
    cells.push(`<button class="kpi" data-tab="kitchen"><span class="k">${ic('fridge', fsoon ? 'warn' : 'accent')}Kitchen</span><span class="v num ${fsoon ? 'warn' : ''}">${fsoon}</span><span class="d">${!fn ? 'add your food' : flow ? `${flow} running low` : 'to use soon'}</span></button>`);
    if (m && s.showMoney !== false) {
      cells.push(`<button class="kpi" data-tab="money"><span class="k">${ic('wallet', 'money')}Safe to spend</span><span class="v num ${m.safeToSpend < 0 ? 'bad' : 'good'}">${fmtMoney(m.safeToSpend, m.currency)}</span><span class="d">${m.nextPayday ? `until ${shortDay(m.nextPayday)}` : 'next 2 weeks'}</span></button>`);
      const b = m.month || {}, mp = b.budget ? Math.round(b.spent / b.budget * 100) : 0;
      cells.push(`<button class="kpi" data-tab="money"><span class="k">${ic('receipt', 'money')}Month spent</span><span class="v num ${mp > 100 ? 'bad' : ''}">${b.budget ? mp + '%' : fmtMoney(b.spent, m.currency)}</span><span class="d">${b.budget ? `of ${fmtMoney(b.budget, m.currency)}` : 'this month'}</span><span class="meter ${mp > 100 ? 'over' : mp > 85 ? 'warn' : ''}"><i style="width:${Math.min(100, mp)}%"></i></span></button>`);
    } else {
      const nu = nextUp();
      cells.push(`<button class="kpi" data-tab="calendar"><span class="k">${ic('cal', 'accent')}Next up</span><span class="v">${nu ? (nu.day === t ? esc(nu.r.when) : shortDay(nu.day)) : 'Free'}</span><span class="d">${nu ? esc(nu.r.title) : 'Nothing for 2 weeks'}</span></button>`);
      cells.push(`<button class="kpi" data-tab="tasks"><span class="k">${ic('flame', 'accent')}Streak</span><span class="v num">${streak()}d</span><span class="d">days in a row</span></button>`);
    }
    const act = projects().filter(p => p.status === 'active'), avg = act.length ? Math.round(act.reduce((n, p) => n + projStats(p).pct, 0) / act.length) : 0;
    cells.push(`<button class="kpi" data-tab="projects"><span class="k">${ic('folder', 'accent')}Projects</span><span class="v num">${act.length}</span><span class="d">${act.length ? `active · ${avg}% avg` : 'none active'}</span><span class="meter"><i style="width:${avg}%"></i></span></button>`);
    return `<section class="panel kpis span-3" aria-label="At a glance">${cells.join('')}</section>`;
  }
  function homeTasks() {
    const od = overdue(), dt = dueToday(), n = od.length + dt.length, max = 6;
    const rows = [...od.map(x => taskRow(x, { showProject: true })), ...dt.map(x => taskRow(x, { showDue: false }))];
    const hi = [...od, ...dt].filter(x => x.priority === 'high').length, timed = dt.filter(x => x.time).length;
    return `<section class="panel span-2">
      ${panelHead('check', 'Today', `<span class="count">${n ? `${n} to do` : ''}</span>${goLink('tasks', 'All tasks')}`, 'accent')}
      <form class="quick" data-form="quick-today"><label class="sr" for="qtoday">Add a task for today</label><input id="qtoday" name="q" placeholder="Add a task for today" autocomplete="off" enterkeyhint="done"><button>Add</button></form>
      ${rows.slice(0, max).join('')}
      ${rows.length > max ? `<button class="linkbtn" data-tab="tasks">${rows.length - max} more ${ic('right', 's')}</button>` : ''}
      ${!n ? `<div class="empty">${doneOn(today()).length ? 'All done for today.' : 'Nothing due today.'}</div>` : ''}
      <div class="pfoot"><span>done today <b>${doneOn(today()).length}</b></span><span>important <b>${hi}</b></span><span>with a time <b>${timed}</b></span><span>no date <b>${openTasks().filter(x => !x.due).length}</b></span></div>
    </section>`;
  }
  function homeSchedule() {
    const t = today(), sch = schedule(t), tmr = schedule(addDays(t, 1)), now = nowHM();
    let placed = false, html = '';
    for (const r of sch) {
      const timed = /^\d\d:\d\d$/.test(r.sort) && r.sort !== '00:00' && r.sort !== '00:01';
      if (timed && !placed && r.sort > now) { html += `<div class="nowline" aria-label="Now">NOW ${now}</div>`; placed = true; }
      html += tlRow(r, t).replace('class="tl-row"', `class="tl-row${timed && r.sort < now ? ' past' : ''}"`);
    }
    if (sch.length && !placed && sch.some(r => /^\d\d:\d\d$/.test(r.sort) && r.sort > '00:01')) html += `<div class="nowline">NOW ${now}</div>`;
    return `<section class="panel">
      ${panelHead('clock', 'Schedule', `<span class="count">${sch.length || ''}</span>${goLink('calendar', 'Calendar')}`, 'accent')}
      ${sch.length ? html : '<div class="empty">Nothing on the calendar today.</div>'}
      ${tmr.length ? `<div class="group">Tomorrow · ${tmr.length}</div>${tmr.slice(0, 3).map(r => tlRow(r, addDays(t, 1))).join('')}` : ''}
    </section>`;
  }
  // everything with a date coming up, as a countdown
  function homeMilestones() {
    const t = today(), s = settings(), m = money(), out = [];
    if (m && s.showMoney !== false) {
      if (m.nextPayday && m.nextPayday >= t) out.push({ day: m.nextPayday, title: 'Payday', sub: 'Money Quest', icon: 'wallet', href: appUrl('money') });
      for (const u of (m.upcoming || []).filter(u => u.type !== 'income' && u.due >= t).slice(0, 2)) out.push({ day: u.due, title: u.name, sub: u.autopay ? 'Bill · pays itself' : 'Bill', icon: 'receipt', amt: u.variable ? 'Varies' : fmtMoney(u.amount, m.currency), href: appUrl('money') });
    }
    if (dice() && s.showGames !== false) for (const c of visibleCamps().filter(c => c.next && c.next.date >= t).slice(0, 2)) out.push({ day: c.next.date, title: c.name, sub: `Game session${c.next.time ? ' · ' + timeLabel(c.next.time) : ''}`, icon: 'dice', href: appUrl('dice') });
    for (const f of food().filter(f => f.expires && f.expires >= t && f.expires <= addDays(t, 5)).sort(sortFood).slice(0, 3)) out.push({ day: f.expires, title: f.name, sub: `Expires · ${(PLACES.find(p => p[0] === f.place) || PLACES[0])[1]}`, icon: 'fridge', act: 'edit-food', id: f.id });
    for (const d of openDebts()) { const due = nextDue(d); if (due) out.push({ day: due, title: d.name, sub: 'Debt payment', icon: 'receipt', amt: d.min ? fmtMoney(+d.min, cur()) : '', act: 'pay-debt', id: d.id }); }
    for (const p of projects().filter(p => p.target && p.status !== 'done' && p.target >= t)) out.push({ day: p.target, title: p.name, sub: `Project target · ${projStats(p).pct}% done`, icon: 'folder', act: 'open-project', id: p.id });
    for (const x of openTasks().filter(x => x.priority === 'high' && x.due && x.due > t)) out.push({ day: x.due, title: x.title, sub: `Important · ${listOf(x.list).name}`, icon: 'target', act: 'edit-task', id: x.id });
    for (const f of feeds().filter(f => f.on !== false)) {
      const C = S.cals[f.id]; if (!C || !C.events) continue;
      const e = C.events.filter(e => e.date > t).sort((a, b) => a.date.localeCompare(b.date))[0];
      if (e) out.push({ day: e.date, title: e.title, sub: f.name || C.calName || 'Calendar', icon: 'cal', act: 'goto-day', id: e.date });
    }
    for (const e of all('events').filter(e => e.date > t && !e.repeat)) out.push({ day: e.date, title: e.title, sub: e.allDay ? 'All day' : timeLabel(e.start), icon: 'cal', act: 'edit-event', id: e.id });
    out.sort((a, b) => a.day.localeCompare(b.day));
    const rows = out.slice(0, 6).map((x, i) => {
      const n = diffDays(t, x.day), cls = n === 0 ? 'now' : n <= 3 ? 'soon' : '';
      const inner = `<span class="n ${cls}"><b>${n === 0 ? 'Now' : n}</b><small>${n === 0 ? 'today' : n === 1 ? 'day' : 'days'}</small></span><span class="lt"><b>${esc(x.title)}</b><span>${ic(x.icon, 's')}${esc(x.sub)} · ${shortDay(x.day)}</span></span>${x.amt ? `<span class="amt">${esc(x.amt)}</span>` : ''}`;
      return x.href ? `<a class="cd ${i ? '' : 'first'}" href="${esc(x.href)}" target="_blank" rel="noopener">${inner}</a>` : `<button class="cd ${i ? '' : 'first'}" data-act="${x.act}" data-id="${esc(x.id)}" ${x.act === 'edit-event' ? `data-day="${x.day}"` : ''}>${inner}</button>`;
    });
    return `<section class="panel">${panelHead('target', 'Coming up', `<span class="count">${out.length}</span>`, 'accent')}${rows.length ? rows.join('') : '<div class="empty">No dates coming up. Paydays, sessions, project targets and calendar events show here.</div>'}</section>`;
  }
  // finished tasks over the last 26 weeks
  function homeActivity() {
    const t = today(), counts = {};
    for (const d of all('done')) counts[d.day] = (counts[d.day] || 0) + 1;
    const end = addDays(weekStart(t), 6), start = addDays(weekStart(t), -175), cells = [];
    let total = 0;
    for (let day = start; day <= end; day = addDays(day, 1)) {
      const n = counts[day] || 0, lv = day > t ? 'fut' : n === 0 ? '' : n === 1 ? 'l1' : n <= 3 ? 'l2' : n <= 5 ? 'l3' : 'l4';
      if (day <= t) total += n;
      cells.push(`<i class="${lv}${day === t ? ' now' : ''}" title="${dayLabel(day)}: ${n} done"></i>`);
    }
    const days = Object.keys(counts).sort(); let best = 0, run = 0, prev = null;
    for (const d of days) { run = prev && diffDays(prev, d) === 1 ? run + 1 : 1; best = Math.max(best, run); prev = d; }
    const ws = weekStart(t), thisWk = days.filter(d => d >= ws && d <= t).reduce((n, d) => n + counts[d], 0), lastWk = days.filter(d => d >= addDays(ws, -7) && d < ws).reduce((n, d) => n + counts[d], 0);
    const delta = thisWk - lastWk;
    return `<section class="panel">${panelHead('chart', 'Activity', '<span class="count">26 weeks</span>', 'accent')}
      <div class="heatwrap"><div class="days" aria-hidden="true"><span>S</span><span>M</span><span>T</span><span>W</span><span>T</span><span>F</span><span>S</span></div><div class="heat" role="img" aria-label="${total} tasks finished in the last 26 weeks">${cells.join('')}</div></div>
      <div class="heatkey">less<i style="background:var(--heat0)"></i><i style="background:var(--heat1)"></i><i style="background:var(--heat2)"></i><i style="background:var(--heat3)"></i><i style="background:var(--heat4)"></i>more</div>
      <div class="minis"><div><div class="l">Streak</div><div class="v">${streak()}d</div></div><div><div class="l">Best</div><div class="v">${best}d</div></div><div><div class="l">This wk</div><div class="v ${delta > 0 ? 'good' : ''}">${thisWk}<span class="muted" style="font-size:11px"> ${delta > 0 ? '+' : delta < 0 ? '−' : '±'}${Math.abs(delta)}</span></div></div></div>
    </section>`;
  }
  // open work per area
  function homeAreas() {
    const t = today(), open = openTasks(), ls = lists().map(l => {
      const ts = open.filter(x => (x.list || 'inbox') === l.id), late = ts.filter(x => x.due && x.due < t).length;
      const done = all('done').filter(d => d.day >= addDays(t, -30) && (get('tasks', d.taskId) || {}).list === l.id).length;
      return { l, n: ts.length, late, done };
    }).filter(a => a.n || a.done);
    const max = Math.max(1, ...ls.map(a => a.n + a.done));
    return `<section class="panel">${panelHead('list', 'Areas', `<span class="count">${open.length} open</span>${goLink('tasks', 'Tasks')}`, 'accent')}
      ${ls.length ? ls.map((a, i) => `<button class="area ${i ? '' : 'first'}" data-act="filter" data-id="${a.l.id}" data-go="tasks"><i class="dotc" style="background:${esc(a.l.color)}"></i><b>${esc(a.l.name)}</b><span class="stack" role="img" aria-label="${a.n} open, ${a.done} finished in 30 days"><i style="width:${a.done / max * 100}%;background:${esc(a.l.color)};opacity:.45"></i><i style="width:${a.n / max * 100}%;background:${esc(a.l.color)}"></i></span><span class="nums">${a.late ? `<span class="late">${a.late}!</span> ` : ''}${a.n} open</span></button>`).join('')
        : '<div class="empty">No open tasks in any area.</div>'}
      <div class="pfoot"><span>faded = finished in 30 days</span></div>
    </section>`;
  }
  function homeMoney() {
    const s = settings(), m = money(), L = S.links.money;
    if (s.showMoney === false) return '';
    if (!m) return `<section class="panel">${panelHead('wallet', 'Money', '', 'money')}<div class="empty">${L && L.error === 'needs-update' ? 'Money Quest needs the small Meadow update. Run “Connect my apps” on your PC.' : 'Waiting for Money Quest. Start it on your PC and this fills in by itself.'}</div></section>`;
    const t = today(), bills = (m.upcoming || []).filter(u => u.type !== 'income' && u.due >= t).slice(0, 3);
    const spent = m.month.spent, budget = m.month.budget, pct = budget ? Math.min(100, Math.round(spent / budget * 100)) : 0;
    return `<section class="panel">
      ${panelHead('wallet', 'Money', goLink('money', 'Details'), 'money')}
      <div class="kicker">Safe to spend${m.nextPayday ? ` until ${shortDay(m.nextPayday)}` : ''}</div>
      <div class="big num ${m.safeToSpend < 0 ? 'bad' : 'good'}">${fmtMoney(m.safeToSpend, m.currency)}</div>
      ${budget ? `<div style="margin-top:12px"><div class="kv"><span>This month</span><span class="num">${fmtMoney(spent, m.currency)} of ${fmtMoney(budget, m.currency)}</span></div><div class="bar ${spent > budget ? 'over' : pct > 85 ? 'warn' : ''}" role="img" aria-label="${pct}% of monthly budget used"><i style="width:${pct}%"></i></div></div>` : ''}
      ${bills.length ? `<div class="group">Next bills</div>${bills.map((u, i) => `<div class="line ${i ? '' : 'first'}" style="min-height:40px;padding:6px 0"><div class="lt"><b style="font-size:14.5px">${esc(u.name)}</b></div><span class="muted" style="font-size:13px">${shortDay(u.due)}</span><span class="amt num" style="font-size:14px">${u.variable ? 'Varies' : fmtMoney(u.amount, m.currency)}</span></div>`).join('')}` : ''}
      ${staleNote(L, 'Money Quest')}
    </section>`;
  }
  function homeProjects() {
    const ps = projects().filter(p => p.status === 'active' || p.status === 'planned').sort((a, b) => (a.status === 'active' ? 0 : 1) - (b.status === 'active' ? 0 : 1)).slice(0, 4);
    return `<section class="panel">
      ${panelHead('folder', 'Projects', goLink('projects', 'All'), 'accent')}
      ${ps.length ? ps.map((p, i) => { const st = projStats(p); return `<button class="pline ${i ? '' : 'first'}" data-act="open-project" data-id="${p.id}"><i class="dotc" style="background:${esc(listOf(p.area).color)}"></i><b>${esc(p.name)}</b><span class="bar blue"><i style="width:${st.pct}%"></i></span><span class="pc num">${st.total ? st.pct + '%' : '–'}</span></button>`; }).join('')
        : '<div class="empty">Track bigger things here, like fixing up a room or a school assignment, with their own steps.</div>'}
      <div class="btnrow"><button class="btn small" data-act="new-project">${ic('plus', 's')}New project</button></div>
    </section>`;
  }
  function homeGames() {
    const s = settings(), d = dice(), L = S.links.dice;
    if (s.showGames === false) return '';
    if (!d) return `<section class="panel">${panelHead('dice', 'Game nights', '', 'game')}<div class="empty">Waiting for Dice and Luck. Start it on your PC and this fills in by itself.</div></section>`;
    const camps = visibleCamps().sort((a, b) => (a.next ? a.next.date : '9999').localeCompare(b.next ? b.next.date : '9999')).slice(0, 3);
    return `<section class="panel">
      ${panelHead('dice', 'Game nights', goLink('games', 'Details'), 'game')}
      ${camps.length ? camps.map((c, i) => `<div class="line ${i ? '' : 'first'}"><div class="lt"><b>${esc(c.name)}</b><span>${c.next ? `${dayLabel(c.next.date)}${c.next.time ? ' · ' + esc(timeLabel(c.next.time)) : ''}` : 'No date set'}</span></div>${c.activeJobs ? `<span class="tag">${c.activeJobs} jobs</span>` : ''}</div>`).join('') : '<div class="empty">No campaigns picked. Choose them in Settings.</div>'}
      ${staleNote(L, 'Dice and Luck')}
    </section>`;
  }
  function homeWeek() {
    const t = today(), open = openTasks(), cs = getComputedStyle(document.body);
    const resolve = c => /^var\(/.test(c) ? cs.getPropertyValue(c.slice(4, -1)).trim() : c;
    const days = [0, 1, 2, 3, 4, 5, 6].map(i => {
      const day = addDays(t, i), items = [...schedule(day).map(r => resolve(r.color)), ...open.filter(x => x.due === day).map(x => listOf(x.list).color)];
      return `<button class="${i === 0 ? 'today' : ''}" data-act="goto-day" data-id="${day}" aria-label="${dayLabel(day)}: ${items.length} item${items.length === 1 ? '' : 's'}"><span class="wd">${WD[pd(day).getDay()]}</span><span class="dn">${pd(day).getDate()}</span><span class="dots">${items.slice(0, 6).map(c => `<i style="background:${esc(c)}"></i>`).join('')}</span></button>`;
    }).join('');
    const rows = [];
    for (let i = 1; i <= 7 && rows.length < 5; i++) {
      const day = addDays(t, i);
      for (const r of schedule(day)) if (rows.length < 5) rows.push(`<div class="line" style="min-height:44px;padding:7px 0"><i class="dotc" style="background:${esc(r.color)}"></i><div class="lt"><b style="font-size:14.5px">${esc(r.title)}</b></div><span class="muted" style="font-size:13px;white-space:nowrap">${shortDay(day)}${/^\d/.test(r.when) ? ' · ' + esc(r.when) : ''}</span></div>`);
    }
    return `<section class="panel span-2">${panelHead('cal', 'Next 7 days', '', 'accent')}<div class="week">${days}</div>${rows.length ? `<div style="margin-top:8px">${rows.join('').replace('class="line"', 'class="line first"')}</div>` : ''}</section>`;
  }
  function homeConnections() {
    const rows = [['Money Quest', S.links.money], ['Dice and Luck', S.links.dice], ...customApps().map(a => [a.name, (S.links.apps || {})[a.id]])];
    const fs = feeds().filter(f => f.on !== false), okCals = fs.filter(f => S.cals[f.id] && S.cals[f.id].ok).length;
    return `<section class="panel">
      ${panelHead('link', 'Connections', goLink('connections', 'Manage'), 'accent')}
      ${rows.map(([n, L], i) => `<div class="line ${i ? '' : 'first'}" style="min-height:40px;padding:6px 0"><div class="lt"><b style="font-size:14.5px">${esc(n)}</b></div>${appStatus(L, n, true)}</div>`).join('')}
      <div class="line" style="min-height:40px;padding:6px 0"><div class="lt"><b style="font-size:14.5px">Calendars</b></div>${fs.length ? `<span class="status ${okCals === fs.length ? 'ok' : ''}">${okCals} of ${fs.length} up to date</span>` : '<button class="linkbtn" data-act="new-feed">Add one</button>'}</div>
    </section>`;
  }
  function homeGarden() {
    const s = settings(); if (!s.cozy) return '';
    const wk = weekPlants();
    return `<section class="panel garden span-2"><div class="scene">${ART.meadow(wk, new Date().getHours())}<div data-act="buddy" role="button" aria-label="${esc(s.buddy)}, your companion">${ART.buddy(mood())}</div><div class="say"><span id="sayline">${esc(buddySays())}</span></div></div>
      <div class="foot"><span>${ic('flower', 's')}${wk.length} this week</span><span>${ic('flame', 's')}${streak()}-day streak</span></div></section>`;
  }
  function summaryLine() {
    const od = overdue().length, dt = dueToday().length, nu = nextUp(), t = today(), parts = [];
    parts.push(dt + od ? `<b>${dt + od} task${dt + od === 1 ? '' : 's'}</b> for today${od ? ` (${od} carried over)` : ''}` : '<b>No tasks</b> due today');
    if (nu && nu.day === t) parts.push(`next on the calendar: <b>${esc(nu.r.title)}</b> at ${esc(nu.r.when)}`);
    const m = money(); if (m && settings().showMoney !== false && !settings().hideAmounts) { const b = (m.upcoming || []).find(u => u.type !== 'income' && u.due >= t && u.due <= addDays(t, 3)); if (b) parts.push(`<b>${esc(b.name)}</b> is due ${dayLabel(b.due).toLowerCase()}`); }
    return parts.join(', ') + '.';
  }
  function viewHome() {
    return `<div class="bento">
        ${homeHero()}
        ${kpiStrip()}
        ${homeTasks()}
        ${homeSchedule()}
        ${homeKitchen()}
        ${homeMeals()}
        ${homeGarden()}
        ${homeMilestones()}
        ${homeMoney()}
        ${homeDebts()}
        ${homeProjects()}
        ${homeActivity()}
        ${homeGames()}
        ${homeConnections()}
      </div>`;
  }

  // ---------- Tasks ----------
  function viewTasks() {
    const ls = lists(), open = openTasks();
    const chips = [`<button class="chip ${listFilter === 'all' ? 'on' : ''}" data-act="filter" data-id="all" aria-pressed="${listFilter === 'all'}">All <span class="c">${open.length}</span></button>`,
      ...ls.map(l => { const n = open.filter(t => (t.list || 'inbox') === l.id).length; return `<button class="chip ${listFilter === l.id ? 'on' : ''}" data-act="filter" data-id="${l.id}" aria-pressed="${listFilter === l.id}">${ic(l.icon)}${esc(l.name)}${n ? ` <span class="c">${n}</span>` : ''}</button>`; })].join('');
    const mine = open.filter(t => listFilter === 'all' || (t.list || 'inbox') === listFilter).sort(sortTasks);
    const t = today(), wkEnd = addDays(t, 7);
    const groups = [
      ['Carried over', x => x.due && x.due < t, 'overdue'], ['Today', x => x.due === t], ['Tomorrow', x => x.due === addDays(t, 1)],
      ['Next 7 days', x => x.due > addDays(t, 1) && x.due <= wkEnd], ['Later', x => x.due > wkEnd], ['No date', x => !x.due],
    ];
    let out = '';
    for (const [name, f, cls] of groups) {
      const g = mine.filter(f);
      if (g.length) out += `<div class="group ${cls || ''}">${name} <span style="opacity:.75">· ${g.length}</span></div><div class="panel flush">${g.map(x => taskRow(x, { showList: listFilter === 'all', showDue: name !== 'Today' && name !== 'Tomorrow' })).join('')}</div>`;
    }
    const cut = Date.now() - 14 * 864e5;
    const doneList = all('tasks').filter(x => x.done && (x.doneAt || 0) > cut && (listFilter === 'all' || (x.list || 'inbox') === listFilter)).sort((a, b) => b.doneAt - a.doneAt);
    const placeholder = listFilter === 'all' || listFilter === 'inbox' ? 'Add a task, e.g. “call mom tomorrow”' : `Add to ${esc(listOf(listFilter).name)}`;
    return `
      <div class="chips" role="group" aria-label="Areas">${chips}</div>
      <form class="quick" data-form="quick-task"><label class="sr" for="qtask">Add a task</label><input id="qtask" name="q" placeholder="${placeholder}" autocomplete="off" enterkeyhint="done"><button>Add</button></form>
      ${out || `<div class="panel" style="margin-top:12px"><div class="empty">${listFilter === 'all' ? 'No tasks yet. Type one above. End it with “today”, “tomorrow” or a day like “fri”, and add “!” to mark it important.' : 'Nothing in this area right now.'}</div></div>`}
      ${doneList.length ? `<button class="group" data-act="toggle-done" aria-expanded="${showDone}" style="width:100%">Done lately · ${doneList.length} ${ic(showDone ? 'left' : 'right', 's')}</button>${showDone ? `<div class="panel flush">${doneList.map(x => taskRow(x)).join('')}</div>` : ''}` : ''}
    `;
  }

  // ---------- Calendar ----------
  function viewCalendar() {
    const [y, m] = calMonth.split('-').map(Number);
    const first = new Date(y, m - 1, 1), start = addDays(ds(first), -first.getDay());
    const t = today(), cs = getComputedStyle(document.body);
    const resolve = c => /^var\(/.test(c) ? cs.getPropertyValue(c.slice(4, -1)).trim() : c;
    let cells = WD.map(w => `<div class="wd" aria-hidden="true">${w.slice(0, 2)}</div>`).join('');
    const open = openTasks();
    for (let i = 0; i < 42; i++) {
      const day = addDays(start, i), dd = pd(day);
      if (i === 35 && dd.getMonth() !== m - 1) break;
      const items = [...schedule(day).map(r => resolve(r.color)), ...open.filter(x => x.due === day).map(x => listOf(x.list).color)];
      cells += `<button class="day ${dd.getMonth() !== m - 1 ? 'other' : ''} ${day === t ? 'today' : ''} ${day === calSel ? 'sel' : ''}" data-act="pick-day" data-id="${day}" aria-label="${dayLabel(day)}${items.length ? `, ${items.length} item${items.length > 1 ? 's' : ''}` : ''}" aria-pressed="${day === calSel}"><span class="num">${dd.getDate()}</span><span class="dots">${items.slice(0, 4).map(c => `<i style="background:${esc(c)}"></i>`).join('')}</span></button>`;
    }
    const sch = schedule(calSel), tks = all('tasks').filter(x => x.due === calSel || (x.done && x.doneAt && ds(new Date(x.doneAt)) === calSel && !x.repeat)).sort(sortTasks);
    const uniq = [...new Map(tks.map(x => [x.id, x])).values()];
    const lbl = dayLabel(calSel), s = settings();
    const leg = [];
    if (money() && s.showMoney !== false) leg.push(['var(--bill)', 'Bills'], ['var(--money)', 'Paydays']);
    if (dice() && s.showGames !== false) leg.push(['var(--game)', 'Game sessions']);
    for (const f of feeds()) if (f.on !== false) leg.push([f.color, f.name || 'Calendar']);
    for (const a of customApps()) if (a.on !== false && (S.links.apps || {})[a.id]?.data?.events?.length) leg.push([a.color, a.name]);
    const legend = leg.length ? `<div class="legend">${leg.map(([c, n]) => `<span><i class="dotc" style="background:${esc(c)}"></i>${esc(n)}</span>`).join('')}</div>` : '';
    return `<div class="cols">
      <div class="panel">
        <div class="calhead">
          <h2>${MON[m - 1]} ${y}</h2>
          <button class="textbtn" data-act="cal-today">Today</button>
          <button class="iconbtn" data-act="cal-prev" aria-label="Previous month">${ic('left')}</button>
          <button class="iconbtn" data-act="cal-next" aria-label="Next month">${ic('right')}</button>
        </div>
        <div class="grid">${cells}</div>
        ${legend}
      </div>
      <div class="panel">
        ${panelHead('', `${lbl}${['Today', 'Tomorrow', 'Yesterday'].includes(lbl) ? ` <span class="muted" style="font-weight:600">· ${MON[pd(calSel).getMonth()].slice(0, 3)} ${pd(calSel).getDate()}</span>` : ''}`, `<span class="count">${sch.length + uniq.length || ''}</span>`)}
        ${sch.map(r => tlRow(r, calSel)).join('')}
        ${uniq.length ? `${sch.length ? '<div class="group">Tasks</div>' : ''}${uniq.map(x => taskRow(x, { showDue: false })).join('')}` : ''}
        ${!sch.length && !uniq.length ? '<div class="empty">Nothing planned.</div>' : ''}
        <div class="btnrow"><button class="btn solid" data-act="new-event" data-day="${calSel}">${ic('plus', 's')}Event</button><button class="btn" data-act="new-task" data-day="${calSel}">${ic('plus', 's')}Task</button></div>
        ${feeds().length ? '' : `<div class="note">Add your school or iPhone calendar in <button class="linkbtn" data-tab="connections" style="min-height:0">Connections</button> to see it here too.</div>`}
      </div>
    </div>
    <div class="bento calmore">${homeWeek()}${homeAreas()}</div>`;
  }

  // ---------- Projects ----------
  function viewProjects() {
    if (projOpen && get('projects', projOpen)) return viewProject(get('projects', projOpen));
    const ps = projects();
    const card = p => {
      const st = projStats(p), a = listOf(p.area);
      return `<button class="proj" data-act="open-project" data-id="${p.id}">
        <div class="top"><b>${esc(p.name)}</b>${statusTag(p.status)}</div>
        <div class="sub"><span><i class="dotc" style="background:${esc(a.color)}"></i>${esc(a.name)}</span>${p.target ? `<span>${ic('cal', 's')}${p.status === 'done' ? '' : 'Due '}${dayLabel(p.target)}</span>` : ''}<span>${st.total ? `${st.done} of ${st.total} steps` : 'No steps yet'}</span></div>
        <div class="bar blue"><i style="width:${st.pct}%"></i></div>
        ${st.next ? `<div class="next"><span class="muted">Next:</span> ${esc(st.next.title)}</div>` : ''}
      </button>`;
    };
    let out = '';
    for (const [k, name] of STATUSES) { const g = ps.filter(p => (p.status || 'planned') === k); if (g.length) out += `<div class="group">${name} <span style="opacity:.75">· ${g.length}</span></div><div class="projects">${g.map(card).join('')}</div>`; }
    return `<div class="btnrow" style="margin-top:0"><button class="btn solid" style="flex:0 0 auto" data-act="new-project">${ic('plus', 's')}New project</button></div>
      ${out || `<div class="panel" style="margin-top:14px"><div class="empty">Projects hold bigger things with several steps: painting a room, fixing the sink, a school assignment, planning a trip. Each one gets its own task list and a progress bar.</div></div>`}`;
  }
  function viewProject(p) {
    const st = projStats(p), a = listOf(p.area), ts = projTasks(p.id);
    const open = ts.filter(t => !t.done).sort(sortTasks), done = ts.filter(t => t.done).sort((x, y) => (y.doneAt || 0) - (x.doneAt || 0));
    return `<button class="back" data-act="close-project">${ic('left', 's')}All projects</button>
      <div class="cols">
      <div class="panel">
        <div class="panel-h"><h2 style="font-size:19px">${esc(p.name)}</h2>${statusTag(p.status)}</div>
        <div class="proj" style="border:0;box-shadow:none;padding:0"><div class="sub"><span><i class="dotc" style="background:${esc(a.color)}"></i>${esc(a.name)}</span>${p.target ? `<span>${ic('cal', 's')}Due ${dayLabel(p.target)}</span>` : ''}</div></div>
        <div class="kv" style="margin-top:12px"><span>Progress</span><span class="num">${st.done} of ${st.total} steps · ${st.pct}%</span></div>
        <div class="bar blue"><i style="width:${st.pct}%"></i></div>
        ${p.notes ? `<p style="white-space:pre-wrap;margin:14px 0 0;font-size:14.5px">${esc(p.notes)}</p>` : ''}
        <div class="btnrow"><button class="btn" data-act="edit-project" data-id="${p.id}">Edit project</button>${p.status !== 'done' ? `<button class="btn" data-act="finish-project" data-id="${p.id}">${ic('check', 's')}Mark finished</button>` : ''}</div>
      </div>
      <div class="panel">
        ${panelHead('list', 'Steps', `<span class="count">${open.length ? `${open.length} left` : ''}</span>`, 'accent')}
        <form class="quick" data-form="quick-project" data-id="${p.id}"><label class="sr" for="qproj">Add a step</label><input id="qproj" name="q" placeholder="Add a step, e.g. “buy paint sat”" autocomplete="off" enterkeyhint="done"><button>Add</button></form>
        ${open.map(x => taskRow(x, { showList: false, showProject: false })).join('')}
        ${!ts.length ? '<div class="empty">Break it into small steps. Each step is a task, so it can have a date and show up on Home and the calendar.</div>' : ''}
        ${done.length ? `<div class="group">Done · ${done.length}</div>${done.map(x => taskRow(x, { showList: false, showProject: false })).join('')}` : ''}
      </div></div>`;
  }

  // ---------- Money ----------
  function viewMoney() {
    const s = settings(), m = money(), L = S.links.money;
    if (!m) return `<div class="panel"><div class="empty">${L && L.error === 'needs-update' ? 'Money Quest needs the small Meadow update. Run “Connect my apps” on your PC.' : 'Waiting for Money Quest. Start it on your PC and this fills in by itself.'}</div>${openLink(appUrl('money'), 'Open Money Quest')}</div>`;
    const t = today(), up = (m.upcoming || []).filter(u => u.due >= t).sort((a, b) => a.due.localeCompare(b.due));
    const spent = m.month.spent, budget = m.month.budget, pct = budget ? Math.min(100, Math.round(spent / budget * 100)) : 0;
    const billsTotal = up.filter(u => u.type !== 'income' && u.due <= addDays(t, 30) && !u.variable).reduce((a, u) => a + u.amount, 0);
    const goals = (m.goals || []).filter(g => g.target > 0);
    return `${staleNote(L, 'Money Quest')}
      <section class="panel kpis" aria-label="Money at a glance">
        <a class="kpi" href="${appUrl('money')}" target="_blank" rel="noopener"><span class="k">${ic('wallet', 'money')}Safe to spend</span><span class="v num ${m.safeToSpend < 0 ? 'bad' : 'good'}">${fmtMoney(m.safeToSpend, m.currency)}</span><span class="d">${m.nextPayday ? `until ${shortDay(m.nextPayday)}` : 'next 2 weeks'}</span></a>
        <div class="kpi"><span class="k">${ic('wallet')}Wallet</span><span class="v num">${fmtMoney(m.wallet, m.currency)}</span><span class="d">${m.keepForBills ? `${fmtMoney(m.keepForBills, m.currency)} kept for bills` : 'Nothing set aside'}</span></div>
        <div class="kpi"><span class="k">${ic('receipt')}Spent this month</span><span class="v num">${fmtMoney(spent, m.currency)}</span><span class="d">${budget ? `${pct}% of ${fmtMoney(budget, m.currency)}` : 'No budget set'}</span></div>
        <div class="kpi"><span class="k">${ic('cal')}Bills next 30 days</span><span class="v num">${fmtMoney(billsTotal, m.currency)}</span><span class="d">${up.filter(u => u.type !== 'income' && u.due <= addDays(t, 30)).length} bills</span></div>
      </section>
      <div class="cols" style="margin-top:14px">
        <section class="panel">${panelHead('cal', 'Coming up', openLink(appUrl('money'), 'Money Quest'), 'accent')}
          ${up.length ? up.slice(0, 14).map((u, i) => `<div class="line ${i ? '' : 'first'}"><span class="lic ${u.type === 'income' ? 'pay' : 'bill'}">${ic(u.type === 'income' ? 'wallet' : 'receipt', 's')}</span><div class="lt"><b>${esc(u.name)}</b><span>${dayLabel(u.due)}${u.type === 'income' ? ' · payday' : u.autopay ? ' · pays itself' : ''}</span></div><span class="amt num ${u.type === 'income' ? 'in' : ''}">${u.variable ? 'Varies' : (u.type === 'income' ? '+' : '') + fmtMoney(u.amount, m.currency)}</span></div>`).join('') : '<div class="empty">No bills or paydays in the next two months.</div>'}
        </section>
        <section class="panel">${panelHead('target', 'Goals', '', 'money')}
          ${budget ? `<div class="kv"><span>Monthly budget</span><span class="num">${fmtMoney(spent, m.currency)} of ${fmtMoney(budget, m.currency)}</span></div><div class="bar ${spent > budget ? 'over' : pct > 85 ? 'warn' : ''}"><i style="width:${pct}%"></i></div>` : ''}
          ${goals.length ? goals.map(g => { const gp = Math.min(100, Math.round((g.saved || 0) / g.target * 100)); return `<div style="margin-top:14px"><div class="kv"><span style="color:var(--ink)">${esc(g.name)}${g.deadline ? ` <span class="muted">· by ${shortDay(g.deadline)}</span>` : ''}</span><span class="num">${fmtMoney(g.saved || 0, m.currency)} of ${fmtMoney(g.target, m.currency)}</span></div><div class="bar"><i style="width:${gp}%"></i></div></div>`; }).join('') : '<div class="empty">No savings goals in Money Quest yet.</div>'}
          <div class="note">Read from Money Quest. Make changes there.</div>
        </section>
      </div>
      <div style="margin-top:14px">${homeDebts() || `<section class="panel">${panelHead('receipt', 'Debts', goLink('debts', 'Open'), 'accent')}<div class="empty">Track cards, loans and money you owe, and see your debt-free date.</div></section>`}
      </div>`;
  }

  // ---------- Debts: track what you owe and plan the payoff ----------
  const DEBT_KINDS = [['card', 'Credit card'], ['loan', 'Loan'], ['car', 'Car loan'], ['student', 'Student loan'], ['line', 'Line of credit'], ['person', 'Owed to a person'], ['other', 'Other']];
  const debts = () => all('debts').sort((a, b) => (a.created || 0) - (b.created || 0));
  const openDebts = () => debts().filter(d => (+d.balance || 0) > 0.005);
  const cur = () => (money() && money().currency) || '$';
  const kindName = k => (DEBT_KINDS.find(x => x[0] === k) || DEBT_KINDS[6])[1];
  // the next date a payment is due, from the day of the month it's due
  function nextDue(d, from = today()) {
    if (!d.dueDay) return '';
    const f = pd(from);
    for (let i = 0; i < 2; i++) {
      const y = f.getFullYear(), m = f.getMonth() + i, last = new Date(y, m + 1, 0).getDate();
      const s = ds(new Date(y, m, Math.min(+d.dueDay, last)));
      if (s >= from) return s;
    }
    return '';
  }
  const dueOn = (d, day) => { if (!d.dueDay) return false; const x = pd(day), last = new Date(x.getFullYear(), x.getMonth() + 1, 0).getDate(); return x.getDate() === Math.min(+d.dueDay, last); };
  // month-by-month payoff. budget = every minimum + extra, kept the same each month, so money
  // freed up by a paid-off debt rolls onto the next one ("rollover"). minimumsOnly pays each debt's minimum and nothing more.
  function simulate(list, extra, strategy, minimumsOnly) {
    const ds_ = list.filter(d => (+d.balance || 0) > 0.005 && (!minimumsOnly || +d.min > 0)).map(d => ({ id: d.id, name: d.name, bal: +d.balance, apr: Math.max(0, +d.apr || 0), min: Math.max(0, +d.min || 0) }));
    const budget = ds_.reduce((a, d) => a + d.min, 0) + (minimumsOnly ? 0 : Math.max(0, +extra || 0));
    const series = [ds_.reduce((a, d) => a + d.bal, 0)], paidOff = {};
    let month = 0, interest = 0;
    while (ds_.some(d => d.bal > 0.005) && month < 600) {
      month++;
      for (const d of ds_) if (d.bal > 0.005) { const i = d.bal * d.apr / 1200; d.bal += i; interest += i; }
      let pool = budget;
      for (const d of ds_) if (d.bal > 0.005) { const p = Math.min(d.min, d.bal, pool); d.bal -= p; pool -= p; }
      if (!minimumsOnly) {
        const order = ds_.filter(d => d.bal > 0.005).sort(strategy === 'snowball' ? (a, b) => a.bal - b.bal || b.apr - a.apr : (a, b) => b.apr - a.apr || a.bal - b.bal);
        for (const d of order) { if (pool <= 0) break; const p = Math.min(pool, d.bal); d.bal -= p; pool -= p; }
      }
      for (const d of ds_) if (d.bal <= 0.005 && !paidOff[d.id]) { d.bal = 0; paidOff[d.id] = month; }
      series.push(ds_.reduce((a, d) => a + d.bal, 0));
    }
    return { months: month, interest, series, paidOff, stuck: ds_.some(d => d.bal > 0.005), budget };
  }
  const monthsLabel = n => { const y = Math.floor(n / 12), m = n % 12; return [y ? `${y} yr${y === 1 ? '' : 's'}` : '', m ? `${m} mo` : ''].filter(Boolean).join(' ') || '0 mo'; };
  const monthOut = n => { const d = pd(today()); d.setDate(1); d.setMonth(d.getMonth() + n); return `${MON[d.getMonth()].slice(0, 3)} ${d.getFullYear()}`; };
  function debtPlan() {
    const s = settings(), list = openDebts();
    const plan = simulate(list, s.debtExtra || 0, s.debtStrategy || 'avalanche', false);
    const base = simulate(list, 0, 'avalanche', true);
    return { plan, base, list, strategy: s.debtStrategy || 'avalanche', extra: +s.debtExtra || 0 };
  }
  // balance over time: your plan (solid) against paying only the minimums (dashed)
  let chartData = null;
  function debtChart(plan, base) {
    const W = 640, H = 180, L = 52, R = 12, T = 12, B = 26;
    const n = Math.max(plan.series.length, base.stuck ? 0 : base.series.length, 2) - 1;
    const max = Math.max(...plan.series, ...base.series.slice(0, n + 1)) || 1;
    const x = i => L + (W - L - R) * i / n, y = v => T + (H - T - B) * (1 - v / max);
    const path = sr => sr.slice(0, n + 1).map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join('');
    const grid = [0, .5, 1].map(f => `<line x1="${L}" x2="${W - R}" y1="${y(max * f)}" y2="${y(max * f)}" class="gl"/><text x="${L - 8}" y="${y(max * f) + 4}" text-anchor="end">${fmtMoney(Math.round(max * f), cur()).replace(/\.\d+$/, '')}</text>`).join('');
    const step = n <= 24 ? 6 : n <= 60 ? 12 : n <= 120 ? 24 : 60;
    const ticks = []; for (let i = 0; i <= n; i += step) ticks.push(`<text x="${x(i)}" y="${H - 6}" text-anchor="middle">${i === 0 ? 'Now' : monthOut(i)}</text>`);
    chartData = { plan: plan.series, base: base.series, n, L, R, W };
    const pEnd = Math.min(plan.series.length - 1, n);
    return `<div class="dchart"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Total owed over time. Your plan reaches zero in ${monthsLabel(plan.months)}${base.stuck ? '; minimum payments never clear it' : `; minimums only take ${monthsLabel(base.months)}`}.">
      ${grid}${ticks.join('')}
      <path d="${path(plan.series)}L${x(pEnd)} ${y(0)}L${x(0)} ${y(0)}Z" class="area"/>
      <path d="${path(base.series)}" class="base"/>
      <path d="${path(plan.series)}" class="plan"/>
      <circle cx="${x(pEnd)}" cy="${y(0)}" r="4.5" class="end"/>
      <line class="xh" x1="0" x2="0" y1="${T}" y2="${H - B}" style="display:none"/>
      <rect class="hit" x="${L}" y="${T}" width="${W - L - R}" height="${H - T - B}" fill="transparent"/>
    </svg><div class="tip" hidden></div>
    <div class="legend" style="border:0;margin:6px 0 0;padding:0"><span><i class="sw plan"></i>Your plan</span><span><i class="sw base"></i>Minimums only</span></div></div>`;
  }
  document.addEventListener('pointermove', ev => {
    const svg = ev.target.closest && ev.target.closest('.dchart svg'); if (!svg || !chartData) return;
    const r = svg.getBoundingClientRect(), vx = (ev.clientX - r.left) / r.width * chartData.W;
    const i = Math.max(0, Math.min(chartData.n, Math.round((vx - chartData.L) / (chartData.W - chartData.L - chartData.R) * chartData.n)));
    const px = chartData.L + (chartData.W - chartData.L - chartData.R) * i / chartData.n;
    const xh = svg.querySelector('.xh'); xh.setAttribute('x1', px); xh.setAttribute('x2', px); xh.style.display = '';
    const tip = svg.parentElement.querySelector('.tip'), v = chartData.plan[Math.min(i, chartData.plan.length - 1)], b = chartData.base[Math.min(i, chartData.base.length - 1)];
    tip.hidden = false; tip.innerHTML = `<b>${i ? monthOut(i) : 'Now'}</b><span><i class="sw plan"></i>Plan ${fmtMoney(Math.round(v), cur())}</span><span><i class="sw base"></i>Minimums ${fmtMoney(Math.round(b), cur())}</span>`;
    tip.style.left = `${Math.min(r.width - 170, Math.max(0, px / chartData.W * r.width - 85))}px`;
  });
  document.addEventListener('pointerleave', ev => { if (ev.target.closest && ev.target.closest('.dchart svg')) { ev.target.querySelector('.xh').style.display = 'none'; ev.target.parentElement.querySelector('.tip').hidden = true; } }, true);

  function debtRow(d, plan, i) {
    const start = Math.max(+d.start || 0, +d.balance || 0), paid = start - (+d.balance || 0), pct = start ? Math.round(paid / start * 100) : 0;
    const due = nextDue(d), done = (+d.balance || 0) <= 0.005, po = plan && plan.paidOff[d.id];
    const monthlyInt = (+d.balance || 0) * (+d.apr || 0) / 1200;
    return `<div class="debt ${i ? '' : 'first'} ${done ? 'done' : ''}">
      <div class="dtop" data-act="edit-debt" data-id="${d.id}" role="button" tabindex="0">
        <div class="lt"><b>${esc(d.name)}</b><span>${esc(kindName(d.kind))}${d.apr ? ` · ${(+d.apr).toFixed(2).replace(/\.?0+$/, '')}% APR` : ' · no interest'}${d.min ? ` · min ${fmtMoney(+d.min, cur())}` : ''}</span></div>
        <div class="bal"><b class="num">${fmtMoney(+d.balance || 0, cur())}</b><span>${done ? 'Paid off' : po ? `clear by ${monthOut(po)}` : ''}</span></div>
      </div>
      <div class="bar ${done ? '' : 'blue'}" role="img" aria-label="${pct}% paid off"><i style="width:${pct}%"></i></div>
      <div class="dfoot"><span class="num">${pct}% paid${start ? ` of ${fmtMoney(start, cur())}` : ''}</span>${!done && monthlyInt >= 0.01 ? `<span class="num">≈${fmtMoney(Math.round(monthlyInt * 100) / 100, cur())}/mo interest</span>` : ''}${due && !done ? `<span class="${diffDays(today(), due) <= 3 ? 'soon' : ''}">due ${shortDay(due)}</span>` : ''}${!done ? `<button class="btn small" data-act="pay-debt" data-id="${d.id}">${ic('plus', 's')}Payment</button>` : ''}</div>
    </div>`;
  }
  function viewDebts() {
    const all_ = debts(), t = today();
    if (!all_.length) return `<section class="panel"><div class="empty" style="padding:8px 0 12px">Add each debt you owe, like a credit card, a loan or money borrowed from a friend. Meadow works out your debt-free date, how much interest you'll pay and the fastest way to pay it all off.</div><button class="btn solid" data-act="new-debt">${ic('plus', 's')}Add a debt</button></section>`;
    const { plan, base, list, strategy, extra } = debtPlan();
    const total = list.reduce((a, d) => a + +d.balance, 0), mins = list.reduce((a, d) => a + (+d.min || 0), 0);
    const startAll = all_.reduce((a, d) => a + Math.max(+d.start || 0, +d.balance || 0), 0), paidAll = startAll - total;
    const monthInt = list.reduce((a, d) => a + +d.balance * (+d.apr || 0) / 1200, 0);
    const paidMonth = all_.flatMap(d => (d.payments || []).filter(p => p.date.slice(0, 7) === t.slice(0, 7))).reduce((a, p) => a + +p.amount, 0);
    const saveInt = base.stuck ? null : base.interest - plan.interest, saveMo = base.stuck ? null : base.months - plan.months;
    const order = [...list].sort((a, b) => (plan.paidOff[a.id] || 999) - (plan.paidOff[b.id] || 999));
    const recent = all_.flatMap(d => (d.payments || []).map(p => ({ ...p, debt: d }))).sort((a, b) => b.date.localeCompare(a.date) || (b.at || 0) - (a.at || 0)).slice(0, 6);
    return `<section class="panel kpis six span-3" aria-label="Debts at a glance">
        <div class="kpi"><span class="k">${ic('receipt', 'warn')}Total owed</span><span class="v num">${fmtMoney(Math.round(total * 100) / 100, cur())}</span><span class="d">${list.length} debt${list.length === 1 ? '' : 's'}</span></div>
        <div class="kpi"><span class="k">${ic('target', 'accent')}Paid off</span><span class="v num good">${startAll ? Math.round(paidAll / startAll * 100) : 0}%</span><span class="d">${fmtMoney(Math.round(paidAll), cur())} so far</span><span class="meter good"><i style="width:${startAll ? paidAll / startAll * 100 : 0}%"></i></span></div>
        <div class="kpi"><span class="k">${ic('cal', 'accent')}Debt-free</span><span class="v">${plan.stuck ? 'Never' : list.length ? monthOut(plan.months) : 'Now'}</span><span class="d">${plan.stuck ? 'payments too low' : monthsLabel(plan.months)}</span></div>
        <div class="kpi"><span class="k">${ic('wallet', 'accent')}Monthly</span><span class="v num">${fmtMoney(mins + extra, cur())}</span><span class="d">${fmtMoney(mins, cur())} min${extra ? ` + ${fmtMoney(extra, cur())}` : ''}</span></div>
        <div class="kpi"><span class="k">${ic('flame', 'warn')}Interest/mo</span><span class="v num ${monthInt > 0 ? 'warn' : ''}">${fmtMoney(Math.round(monthInt * 100) / 100, cur())}</span><span class="d">${plan.stuck ? '' : `${fmtMoney(Math.round(plan.interest), cur())} total`}</span></div>
        <div class="kpi"><span class="k">${ic('check', 'money')}Paid this month</span><span class="v num">${fmtMoney(Math.round(paidMonth * 100) / 100, cur())}</span><span class="d">${MON[pd(t).getMonth()]}</span></div>
      </section>
      <div class="cols" style="margin-top:14px">
        <section class="panel">${panelHead('chart', 'Payoff plan', '', 'accent')}
          <div class="field" style="margin-bottom:12px"><span class="lbl">Strategy</span><div class="seg" role="group" aria-label="Strategy">
            <button type="button" data-act="debt-strat" data-id="avalanche" class="${strategy === 'avalanche' ? 'on' : ''}">Avalanche<small>highest interest first</small></button>
            <button type="button" data-act="debt-strat" data-id="snowball" class="${strategy === 'snowball' ? 'on' : ''}">Snowball<small>smallest balance first</small></button></div></div>
          <div class="field" style="margin-bottom:12px"><label class="lbl" for="debt-extra">Extra each month, on top of the minimums</label>
            <div class="quick" style="margin:0"><input id="debt-extra" class="num" inputmode="decimal" value="${extra || ''}" placeholder="0" aria-describedby="extra-hint"><button type="button" data-act="debt-extra-set">Update</button></div>
            <div class="minichips">${[0, 25, 50, 100, 250].map(v => `<button type="button" data-act="debt-extra" data-id="${v}" class="${extra === v ? 'on' : ''}">${v ? '+' + fmtMoney(v, cur()) : 'None'}</button>`).join('')}</div></div>
          ${list.length ? debtChart(plan, base) : ''}
          ${plan.stuck ? `<div class="note warn" id="extra-hint">At these payments some debts never get paid off: the interest is bigger than what goes in. Raise a minimum or add an extra amount.</div>`
            : `<div class="minis" id="extra-hint"><div><div class="l">Debt-free</div><div class="v">${monthOut(plan.months)}</div></div><div><div class="l">Interest</div><div class="v">${fmtMoney(Math.round(plan.interest), cur())}</div></div><div><div class="l">vs minimums</div><div class="v ${saveInt > 0.5 ? 'good' : ''}">${base.stuck ? 'never ends' : saveInt > 0.5 ? `−${fmtMoney(Math.round(saveInt), cur())}` : 'same'}</div></div></div>
              ${saveMo > 0 ? `<div class="note">Paying ${fmtMoney(extra, cur())} extra each month clears everything <b>${monthsLabel(saveMo)} sooner</b> and saves ${fmtMoney(Math.round(saveInt), cur())} in interest.</div>` : base.stuck ? '<div class="note">With only the minimums, some debts would never be paid off.</div>' : ''}`}
          ${order.length > 1 ? `<div class="group">Pay-off order</div>${order.map((d, i) => `<div class="cd ${i ? '' : 'first'}"><span class="n ${i ? '' : 'soon'}"><b>${i + 1}</b><small>${i ? 'next' : 'focus'}</small></span><span class="lt"><b>${esc(d.name)}</b><span>${fmtMoney(+d.balance, cur())}${d.apr ? ` · ${+d.apr}%` : ''}</span></span><span class="amt">${plan.paidOff[d.id] ? monthOut(plan.paidOff[d.id]) : '—'}</span></div>`).join('')}` : ''}
        </section>
        <div>
          <section class="panel">${panelHead('receipt', 'Your debts', `<button class="linkbtn" data-act="new-debt">${ic('plus', 's')}Add another debt</button>`, 'accent')}
            ${all_.map((d, i) => debtRow(d, plan, i)).join('')}
          </section>
          <section class="panel">${panelHead('list', 'Recent payments', '', 'accent')}
            ${recent.length ? recent.map((p, i) => `<div class="line ${i ? '' : 'first'}" style="min-height:42px;padding:6px 0"><div class="lt"><b style="font-size:14.5px">${esc(p.debt.name)}</b><span>${dayLabel(p.date)}${p.note ? ' · ' + esc(p.note) : ''}</span></div><span class="amt num">${fmtMoney(+p.amount, cur())}</span></div>`).join('') : '<div class="empty">Log a payment on any debt and it shows here.</div>'}
          </section>
        </div>
      </div>
      <div class="note" style="margin:14px 2px 0">Estimates assume interest is charged monthly at the APR you enter and that you don't add new charges. Debts are kept in Meadow and sync to your phone; Money Quest isn't changed.</div>`;
  }
  function homeDebts() {
    const list = openDebts(); if (!list.length) return '';
    const { plan } = debtPlan(), total = list.reduce((a, d) => a + +d.balance, 0);
    const startAll = debts().reduce((a, d) => a + Math.max(+d.start || 0, +d.balance || 0), 0), pct = startAll ? Math.round((startAll - total) / startAll * 100) : 0;
    const next = list.map(d => ({ d, due: nextDue(d) })).filter(x => x.due).sort((a, b) => a.due.localeCompare(b.due)).slice(0, 2);
    return `<section class="panel">${panelHead('receipt', 'Debts', goLink('debts', 'Plan'), 'accent')}
      <div class="kicker">Total owed</div><div class="big num">${fmtMoney(Math.round(total * 100) / 100, cur())}</div>
      <div class="kv" style="margin-top:10px"><span>${pct}% paid off</span><span>${plan.stuck ? 'payments too low' : `debt-free ${monthOut(plan.months)}`}</span></div><div class="bar" role="img" aria-label="${pct}% paid off"><i style="width:${pct}%"></i></div>
      ${next.length ? `<div class="group">Next payments</div>${next.map((x, i) => `<button class="line ${i ? '' : 'first'}" style="min-height:40px;padding:6px 0" data-act="pay-debt" data-id="${x.d.id}"><div class="lt"><b style="font-size:14.5px">${esc(x.d.name)}</b></div><span class="muted" style="font-size:13px">${shortDay(x.due)}</span><span class="amt num" style="font-size:14px">${x.d.min ? fmtMoney(+x.d.min, cur()) : ''}</span></button>`).join('')}` : ''}
    </section>`;
  }

  // ---------- Kitchen: what's in the fridge, what to use first, what to cook ----------
  const PLACES = [['fridge', 'Fridge'], ['freezer', 'Freezer'], ['pantry', 'Pantry']];
  const UNITS = ['pcs', 'g', 'kg', 'ml', 'L', 'pack', 'slices', 'cups', 'cans', 'bottles', 'portions', 'containers'];
  // rough "best before" guesses in days, used when you don't enter an expiry date
  const SHELF = [
    [['chicken', 'turkey', 'ground', 'mince', 'fish', 'salmon', 'shrimp', 'tuna steak'], 2], [['beef', 'pork', 'steak', 'sausage'], 3],
    [['soup'], 2], [['leftover', 'cooked', 'cooked rice', 'stew', 'chili', 'casserole', 'curry', 'lasagna', 'pizza'], 3], [['berries', 'berry', 'strawberr', 'raspberr', 'blueberr', 'avocado'], 4],
    [['lettuce', 'spinach', 'salad', 'herbs', 'cilantro', 'parsley', 'basil', 'mushroom', 'broccoli', 'banana', 'tofu'], 5],
    [['bread', 'bun', 'bagel', 'ham', 'deli', 'cream'], 6], [['milk', 'juice', 'tomato', 'cucumber', 'zucchini', 'pepper', 'grape', 'bacon'], 7],
    [['yogurt', 'yoghurt', 'hummus', 'sour cream', 'cottage'], 10], [['tortilla', 'wrap'], 14],
    [['egg', 'cheese', 'lemon', 'lime', 'carrot', 'cabbage', 'celery'], 21], [['apple', 'orange', 'onion', 'potato', 'garlic'], 30], [['butter', 'jam', 'sauce', 'ketchup', 'mustard', 'mayo'], 60],
  ];
  function guessDays(name, place) {
    if (place === 'freezer') return 90;
    const n = name.toLowerCase();
    for (const [keys, days] of SHELF) if (keys.some(k => n.includes(k))) return place === 'pantry' && days < 30 ? days : days;
    return place === 'pantry' ? 180 : 7;
  }
  // original, simple everyday recipes. "need" = key ingredients; salt, pepper, oil and water are assumed.
  const RECIPES = [
    { id: 'r-omelette', name: 'Veggie omelette', mins: 10, need: ['egg'], opt: ['cheese', 'spinach', 'pepper', 'mushroom', 'onion', 'tomato', 'ham'], steps: 'Whisk 2–3 eggs with salt. Soften any chopped veg in a pan, pour in the eggs, add cheese, fold when just set.' },
    { id: 'r-friedrice', name: 'Fried rice', mins: 15, need: ['rice', 'egg'], opt: ['carrot', 'pea', 'onion', 'chicken', 'ham', 'soy', 'pepper', 'broccoli'], steps: 'Fry chopped veg and any leftover meat, push aside, scramble an egg, add cold cooked rice and soy sauce, toss on high heat.' },
    { id: 'r-pasta-tomato', name: 'Tomato pasta', mins: 20, need: ['pasta', 'tomato'], opt: ['garlic', 'onion', 'basil', 'cheese', 'spinach', 'mushroom'], steps: 'Cook pasta. Fry garlic and onion, add chopped or canned tomatoes, simmer 10 min, toss with pasta and cheese.' },
    { id: 'r-quesadilla', name: 'Quesadillas', mins: 10, need: ['tortilla', 'cheese'], opt: ['chicken', 'bean', 'pepper', 'onion', 'salsa', 'spinach', 'corn'], steps: 'Fill half a tortilla with cheese and anything else, fold, toast in a dry pan 2–3 min a side.' },
    { id: 'r-stirfry', name: 'Quick stir-fry', mins: 20, need: ['soy'], opt: ['chicken', 'beef', 'tofu', 'broccoli', 'pepper', 'carrot', 'onion', 'mushroom', 'rice', 'noodle', 'garlic'], steps: 'Fry the protein first, then hard veg, then soft veg. Add soy sauce and garlic, serve on rice or noodles.' },
    { id: 'r-soup', name: 'Clear-the-fridge soup', mins: 35, need: ['onion'], opt: ['carrot', 'celery', 'potato', 'broccoli', 'zucchini', 'tomato', 'chicken', 'stock', 'bean', 'spinach'], steps: 'Soften onion, add chopped veg and stock or water to cover, simmer 20 min until soft. Blend if you like, season.' },
    { id: 'r-salad', name: 'Big salad', mins: 10, need: ['lettuce'], opt: ['tomato', 'cucumber', 'pepper', 'cheese', 'egg', 'chicken', 'avocado', 'carrot', 'spinach'], steps: 'Chop everything, toss with oil, lemon or vinegar, salt and pepper.' },
    { id: 'r-smoothie', name: 'Smoothie', mins: 5, need: ['banana'], opt: ['berr', 'yogurt', 'milk', 'spinach', 'oat', 'peanut butter', 'mango'], steps: 'Blend fruit with milk or yogurt and a handful of ice. Freeze ripe bananas so they don\'t go to waste.' },
    { id: 'r-bananabread', name: 'Banana bread', mins: 65, need: ['banana', 'flour', 'egg'], opt: ['butter', 'sugar', 'chocolate', 'walnut'], steps: 'Mash 3 ripe bananas, mix with 2 eggs, 1/3 cup melted butter and 1/2 cup sugar, fold in 1.5 cups flour and 1 tsp baking soda. Bake 55 min at 350°F / 175°C.' },
    { id: 'r-frittata', name: 'Frittata', mins: 25, need: ['egg'], opt: ['potato', 'spinach', 'cheese', 'onion', 'pepper', 'ham', 'mushroom', 'broccoli', 'zucchini'], steps: 'Fry veg in an oven-safe pan, pour over 6 beaten eggs, cook gently 5 min, finish under the grill until set.' },
    { id: 'r-curry', name: 'Easy curry', mins: 30, need: ['onion'], opt: ['chicken', 'chickpea', 'potato', 'tomato', 'coconut', 'spinach', 'rice', 'curry', 'garlic', 'cauliflower'], steps: 'Fry onion, garlic and curry powder, add protein and veg, then tomatoes or coconut milk. Simmer 20 min, serve with rice.' },
    { id: 'r-tacos', name: 'Tacos', mins: 20, need: ['tortilla'], opt: ['beef', 'ground', 'chicken', 'bean', 'cheese', 'lettuce', 'tomato', 'salsa', 'avocado', 'onion', 'sour cream'], steps: 'Brown the meat or warm the beans with spices, warm tortillas, top with whatever fresh things you have.' },
    { id: 'r-grilledcheese', name: 'Grilled cheese', mins: 10, need: ['bread', 'cheese'], opt: ['butter', 'ham', 'tomato'], steps: 'Butter the outside of two slices, cheese in the middle, toast in a pan until golden on both sides.' },
    { id: 'r-frenchtoast', name: 'French toast', mins: 15, need: ['bread', 'egg', 'milk'], opt: ['cinnamon', 'berr', 'banana', 'syrup'], steps: 'Whisk eggs and milk, soak slightly stale bread, fry in butter. Great for using up bread.' },
    { id: 'r-pancakes', name: 'Pancakes', mins: 20, need: ['flour', 'egg', 'milk'], opt: ['banana', 'berr', 'butter', 'syrup'], steps: '1 cup flour, 1 egg, 1 cup milk, 2 tsp baking powder, pinch of salt. Cook ladlefuls in a hot buttered pan.' },
    { id: 'r-roastveg', name: 'Tray of roast veg', mins: 40, need: [], opt: ['potato', 'carrot', 'pepper', 'zucchini', 'broccoli', 'onion', 'cauliflower', 'sweet potato', 'squash', 'mushroom'], min: 2, steps: 'Chop veg into even pieces, toss with oil and salt, roast at 425°F / 220°C for 30–40 min, turning once.' },
    { id: 'r-chickenrice', name: 'Chicken and rice bowl', mins: 30, need: ['chicken', 'rice'], opt: ['broccoli', 'carrot', 'soy', 'pepper', 'onion', 'garlic'], steps: 'Season and pan-fry chicken pieces, steam or fry veg, serve over rice with soy or any sauce.' },
    { id: 'r-pastabake', name: 'Pasta bake', mins: 40, need: ['pasta', 'cheese'], opt: ['tomato', 'ground', 'beef', 'spinach', 'mushroom', 'pepper', 'cream'], steps: 'Mix cooked pasta with sauce and veg, top with cheese, bake 20 min at 400°F / 200°C.' },
    { id: 'r-hash', name: 'Potato hash', mins: 25, need: ['potato'], opt: ['onion', 'pepper', 'egg', 'bacon', 'ham', 'sausage', 'cheese'], steps: 'Fry diced potatoes until crisp, add onion, pepper and chopped meat, top with fried eggs.' },
    { id: 'r-wraps', name: 'Lunch wraps', mins: 10, need: ['tortilla'], opt: ['chicken', 'ham', 'turkey', 'lettuce', 'cheese', 'tomato', 'hummus', 'cucumber', 'avocado'], steps: 'Spread, fill, roll tightly and cut in half.' },
    { id: 'r-yogurtbowl', name: 'Yogurt bowl', mins: 5, need: ['yogurt'], opt: ['berr', 'banana', 'granola', 'oat', 'honey', 'apple'], steps: 'Yogurt topped with fruit and something crunchy.' },
    { id: 'r-noodles', name: 'Garlic noodles', mins: 15, need: ['noodle'], opt: ['garlic', 'soy', 'butter', 'egg', 'spinach', 'mushroom', 'onion'], steps: 'Cook noodles. Melt butter with lots of garlic, add soy sauce, toss with noodles and greens.' },
    { id: 'r-beanchili', name: 'Bean chili', mins: 35, need: ['bean'], opt: ['onion', 'tomato', 'ground', 'beef', 'pepper', 'corn', 'garlic', 'cheese', 'rice'], steps: 'Fry onion, garlic and meat, add beans, tomatoes and chili spices, simmer 25 min.' },
    { id: 'r-bolognese', name: 'Spaghetti bolognese', mins: 40, need: ['pasta|spaghetti', 'ground beef|beef|ground turkey', 'tomato sauce|passata|canned tomatoes|tomato'], opt: ['onion', 'carrot', 'garlic', 'parmesan'], steps: 'Brown the meat with onion, carrot and garlic, add the tomatoes, simmer 20 to 30 min, and serve on spaghetti.' },
    { id: 'r-oats', name: 'Overnight oats', mins: 5, need: ['oat', 'milk|yogurt|yoghurt'], opt: ['banana|berr|apple', 'honey', 'peanut butter'], steps: 'Mix half a cup of oats with milk or yogurt, top with fruit, and leave it in the fridge overnight.' },
    { id: 'r-chickensoup', name: 'Chicken noodle soup', mins: 35, need: ['chicken', 'noodle|pasta'], opt: ['carrot', 'celery', 'onion', 'broth|stock'], steps: 'Simmer the chicken in broth with carrot, celery and onion for 20 min, shred the chicken, then add the noodles and cook until done.' },
    { id: 'r-tunamelt', name: 'Tuna melt', mins: 15, need: ['tuna', 'bread', 'cheese'], opt: ['mayo', 'celery', 'onion'], steps: 'Mix the tuna with mayo, pile it on bread, top with cheese, and grill until bubbling.' },
    { id: 'r-bakedpotato', name: 'Baked potatoes', mins: 60, need: ['potato'], opt: ['cheese', 'sour cream', 'butter', 'bean|broccoli|bacon'], steps: 'Bake at 200 °C (400 °F) for about an hour, or microwave 8 to 10 min, then split and fill.' },
    { id: 'r-shakshuka', name: 'Shakshuka', mins: 25, need: ['egg', 'tomato|canned tomatoes|tomato sauce'], opt: ['pepper', 'onion', 'garlic', 'feta', 'bread'], steps: 'Simmer the tomatoes with onion, pepper and spices until thick, make wells, crack in the eggs, and cover until they\'re set.' },
    { id: 'r-salmon', name: 'Salmon with rice and greens', mins: 25, need: ['salmon|fish|cod|tilapia'], opt: ['rice', 'broccoli|green bean|spinach|asparagus', 'lemon', 'soy'], steps: 'Season the fish and bake at 200 °C (400 °F) for 12 to 15 min, then serve with rice and steamed greens.' },
    { id: 'r-burritobowl', name: 'Burrito bowl', mins: 25, need: ['rice', 'bean|chicken|ground beef'], opt: ['corn', 'salsa', 'cheese', 'lettuce', 'avocado', 'sour cream'], steps: 'Cook the rice, warm the beans or cook the meat with spices, and top with whatever fresh things you have.' },
    { id: 'r-sandwich', name: 'Sandwiches', mins: 5, need: ['bread|bun|bagel', 'ham|turkey|chicken|cheese|tuna|egg|peanut butter'], opt: ['lettuce', 'tomato', 'mayo|mustard'], steps: 'Build it, cut it, eat it.' },
    { id: 'r-maccheese', name: 'Mac and cheese', mins: 25, need: ['pasta|macaroni', 'cheese', 'milk'], opt: ['butter', 'flour', 'broccoli|ham'], steps: 'Cook the pasta. Melt butter, stir in a spoon of flour, add milk and stir until thick, melt in the cheese, then mix it with the pasta.' },
    { id: 'r-steakveg', name: 'Steak and veg', mins: 25, need: ['steak|pork chop|pork'], opt: ['potato', 'broccoli|green bean|asparagus|carrot', 'butter', 'garlic'], steps: 'Sear the meat in a very hot pan and let it rest, then cook the veg in the same pan.' },
    { id: 'r-applecrumble', name: 'Apple crumble', mins: 45, need: ['apple', 'flour', 'butter'], opt: ['sugar', 'oat', 'cinnamon', 'berr'], steps: 'Slice soft apples into a dish with a little sugar. Rub 1 cup flour, 1/2 cup butter and 1/2 cup sugar into crumbs, scatter on top, bake 35 min.' },
  ];
  const food = () => all('food').filter(f => !f.gone);
  const recipesMine = () => all('recipes').sort((a, b) => (a.created || 0) - (b.created || 0));
  const daysLeft = f => f.expires ? diffDays(today(), f.expires) : null;
  function freshState(f) {
    const n = daysLeft(f);
    if (n == null) return { cls: '', label: 'No date' };
    if (n < 0) return { cls: 'bad', label: `Expired ${-n === 1 ? 'yesterday' : -n + 'd ago'}` };
    if (n === 0) return { cls: 'bad', label: 'Use today' };
    if (n <= 3) return { cls: 'warn', label: n === 1 ? 'Use tomorrow' : `Use in ${n}d` };
    if (n <= 7) return { cls: 'soon', label: `${n} days` };
    return { cls: 'good', label: n > 60 ? `${Math.round(n / 30)} mo` : `${n} days` };
  }
  const sortFood = (a, b) => (a.expires || '9999').localeCompare(b.expires || '9999') || a.name.localeCompare(b.name);
  const useSoon = () => food().filter(f => { const n = daysLeft(f); return n != null && n <= 3; }).sort(sortFood);
  const fmtQty = f => f.qty === '' || f.qty == null ? '' : `${+(+f.qty).toFixed(2)}${f.unit && !['pcs'].includes(f.unit) ? (['g', 'kg', 'ml', 'L'].includes(f.unit) ? '' : ' ') + f.unit : ''}`;
  // an ingredient can list stand-ins: "pasta|spaghetti". The item that expires soonest wins.
  const has = (items, k) => { const alts = String(k).split('|'); return items.slice().sort(sortFood).find(f => { const n = f.name.toLowerCase(); return alts.some(a => n.includes(a) || (a.length > 3 && a.includes(n))); }); };
  const ingName = k => String(k).split('|')[0];
  // rank recipes: how much of it you have, and how many soon-to-expire things it uses up
  function recipeMatches() {
    const picked = pickedMoods();
    const items = food().filter(f => !(daysLeft(f) < 0)), list = [...RECIPES, ...recipesMine().map(r => ({ ...r, mine: true, need: (r.ingredients || []).map(x => x.toLowerCase()), opt: [] }))];
    return list.map(r => {
      const needHave = r.need.filter(k => has(items, k)), optHave = r.opt.filter(k => has(items, k));
      const used = [...new Set([...needHave, ...optHave].map(k => has(items, k)))];
      const urgent = used.filter(f => { const n = daysLeft(f); return n != null && n <= 3; });
      const missing = r.need.filter(k => !has(items, k)).map(ingName);
      const ok = r.need.length ? needHave.length / r.need.length : Math.min(1, optHave.length / (r.min || 2));
      const can = missing.length === 0 && (r.need.length || optHave.length >= (r.min || 2));
      const soonest = Math.min(99, ...used.map(f => daysLeft(f) ?? 99));
      const moods = recipeMoods(r), moodHit = picked.length > 0 && moods.some(x => picked.includes(x));
      const score = (moodHit ? 5000 : 0) + (can ? 1000 : 0) + urgent.length * 100 + optHave.length * 10 - soonest;
      return { r, used, urgent, missing, ok, score, can, moods, moodHit };
    }).filter(m => m.used.length && m.missing.length <= 1).sort((a, b) => b.score - a.score);
  }
  function foodRow(f, i) {
    const st = freshState(f), start = +f.startQty || +f.qty || 0, pct = start && f.qty !== '' ? Math.max(0, Math.min(100, Math.round(+f.qty / start * 100))) : null;
    return `<div class="food ${i ? '' : 'first'}">
      <div class="fmain" data-act="edit-food" data-id="${f.id}" role="button" tabindex="0">
        <span class="fresh ${st.cls}"><b>${esc(st.label)}</b>${f.expires && Math.abs(daysLeft(f)) > 1 ? `<small>${shortDay(f.expires)}</small>` : ''}</span>
        <span class="lt"><b>${esc(f.name)}</b><span>${esc((PLACES.find(p => p[0] === f.place) || PLACES[0])[1])}${f.leftover ? ` · leftovers, made ${esc(shortDay(f.bought || today()).toLowerCase())}` : ''}${f.spot ? ` · ${esc(f.spot)}` : ''}${fmtQty(f) ? ` · <span class="num">${esc(fmtQty(f))}</span> left` : ''}${f.opened ? ' · opened' : ''}${f.restock ? ' · <span class="restock">restock</span>' : ''}</span>
        ${pct != null && pct < 100 ? `<span class="bar ${pct <= 25 ? 'warn' : 'blue'}" role="img" aria-label="${pct}% left"><i style="width:${pct}%"></i></span>` : ''}</span>
      </div>
      <div class="facts"><button class="fa" data-act="use-food" data-id="${f.id}" aria-label="Used some ${esc(f.name)}">${ic('chart', 's')}<span>Use</span></button><button class="fa good" data-act="eat-food" data-id="${f.id}" aria-label="Finished ${esc(f.name)}">${ic('check', 's')}<span>Done</span></button><button class="fa bad" data-act="toss-food" data-id="${f.id}" aria-label="Threw out ${esc(f.name)}">${ic('x', 's')}<span>Toss</span></button></div>
    </div>`;
  }
  let foodFilter = 'all';
  function wasteStats() {
    const t = today(), m0 = t.slice(0, 7), log = all('foodlog');
    const month = log.filter(l => l.day.slice(0, 7) === m0), used = month.filter(l => l.outcome === 'used').length, wasted = month.filter(l => l.outcome === 'wasted').length;
    const weeks = [7, 6, 5, 4, 3, 2, 1, 0].map(w => { const a = addDays(weekStart(t), -7 * w), b = addDays(a, 6); const wl = log.filter(l => l.day >= a && l.day <= b); return { a, used: wl.filter(l => l.outcome === 'used').length, wasted: wl.filter(l => l.outcome === 'wasted').length }; });
    const top = Object.entries(log.filter(l => l.outcome === 'wasted' && l.day >= addDays(t, -90)).reduce((o, l) => { const k = l.name.toLowerCase(); o[k] = (o[k] || 0) + 1; return o; }, {})).sort((a, b) => b[1] - a[1]).slice(0, 3);
    return { used, wasted, rate: used + wasted ? Math.round(wasted / (used + wasted) * 100) : 0, weeks, top };
  }
  function viewKitchen() {
    const items = food().sort(sortFood), soon = useSoon(), expired = items.filter(f => daysLeft(f) < 0), w = wasteStats(), matches = recipeMatches(), canMake = matches.filter(m => m.can).length;
    const shown = foodFilter === 'soon' ? items.filter(f => daysLeft(f) != null && daysLeft(f) <= 7) : foodFilter === 'left' ? items.filter(f => f.leftover) : foodFilter === 'all' ? items : items.filter(f => f.place === foodFilter);
    const count = p => items.filter(f => f.place === p).length;
    const wmax = Math.max(1, ...w.weeks.map(x => x.used + x.wasted));
    return `<section class="panel kpis span-3" aria-label="Kitchen at a glance">
        <button class="kpi" data-act="food-filter" data-id="all"><span class="k">${ic('fridge', 'accent')}In stock</span><span class="v num">${items.length}</span><span class="d">${count('fridge')} fridge · ${count('freezer')} freezer · ${count('pantry')} pantry</span></button>
        <button class="kpi" data-act="food-filter" data-id="soon"><span class="k">${ic('clock', 'warn')}Use soon</span><span class="v num ${soon.length ? 'warn' : ''}">${soon.length}</span><span class="d">within 3 days</span></button>
        <div class="kpi"><span class="k">${ic('alert', expired.length ? 'warn' : 'accent')}Expired</span><span class="v num ${expired.length ? 'bad' : ''}">${expired.length}</span><span class="d">${expired.length ? 'check these' : 'nothing past date'}</span></div>
        <div class="kpi"><span class="k">${ic('check', 'money')}Eaten</span><span class="v num good">${w.used}</span><span class="d">this month</span></div>
        <div class="kpi"><span class="k">${ic('x', 'warn')}Wasted</span><span class="v num ${w.wasted ? 'warn' : ''}">${w.wasted}</span><span class="d">${w.used + w.wasted ? `${100 - w.rate}% eaten, not wasted` : 'this month'}</span><span class="meter ${w.rate > 20 ? 'warn' : 'good'}"><i style="width:${100 - w.rate}%"></i></span></div>
        <div class="kpi"><span class="k">${ic('book', 'accent')}Can cook</span><span class="v num">${canMake}</span><span class="d">recipes right now</span></div>
      </section>
      ${fridgeMap(items)}
      <div class="cols" style="margin-top:14px">
        <section class="panel">${panelHead('fridge', 'Your food', `<span class="count">${shown.length}</span>`, 'accent')}
          <form class="quick" data-form="quick-food"><label class="sr" for="qfood">Add food</label><input id="qfood" name="q" placeholder="Add food, e.g. “milk 2L” or “chicken fri”" autocomplete="off" enterkeyhint="done"><button type="button" class="qscan" data-act="scan" data-id="kitchen" aria-label="Scan a barcode" title="Scan a barcode">${ic('scan')}</button><button>Add</button></form>
          <div class="stockbar"><button type="button" data-act="scan" data-id="kitchen">${ic('scan', 's')}Scan in</button><button type="button" data-act="new-leftover">${ic('flame', 's')}Leftovers</button><button type="button" data-act="stock-count" ${items.length ? '' : 'disabled'}>${ic('list', 's')}Stock check</button><span>${lastCountLabel()}</span></div>
          <div class="seg viewseg" role="group" aria-label="Sort">${[['date', 'Expires first'], ['type', 'By type']].map(([v, n]) => `<button type="button" data-act="food-view" data-id="${v}" class="${foodView === v ? 'on' : ''}" aria-pressed="${foodView === v}">${n}</button>`).join('')}</div>
          <div class="chips">${[['all', 'All', items.length], ['soon', 'This week', items.filter(f => daysLeft(f) != null && daysLeft(f) <= 7).length], ...(items.some(f => f.leftover) ? [['left', 'Leftovers', items.filter(f => f.leftover).length]] : []), ...PLACES.map(([id, n]) => [id, n, count(id)])].map(([id, n, c]) => `<button class="chip ${foodFilter === id ? 'on' : ''}" data-act="food-filter" data-id="${id}" aria-pressed="${foodFilter === id}">${n} <span class="c">${c}</span></button>`).join('')}</div>
          ${shown.length ? (foodView === 'type' ? byTypeRows(shown) : shown.map(foodRow).join('')) : `<div class="empty">${items.length ? 'Nothing here.' : 'Add what\'s in your fridge, freezer and cupboards. Meadow guesses the expiry date if you leave it out, tells you what to use first, and suggests what to cook.'}</div>`}
        </section>
        <div>
          <section class="panel">${panelHead('book', 'Cook with what you have', `<button class="linkbtn" data-act="new-recipe">${ic('plus', 's')}My recipe</button>`, 'accent')}
            ${moodBar(matches)}
            ${matches.length ? matches.slice(0, 6).map((m, i) => `<button class="recipe ${i ? '' : 'first'}" data-act="open-recipe" data-id="${m.r.id}"><span class="lt"><b>${esc(m.r.name)}${m.r.mine ? ' <span class="tag">mine</span>' : ''}</b><span>${m.can ? `<span class="okk">You have it all</span>` : `Missing ${esc(m.missing.join(', '))}`} · ${m.r.mins} min</span>${m.urgent.length ? `<span class="uses">Uses up ${esc(m.urgent.map(f => f.name).join(', '))}</span>` : ''}<span class="moodtags">${m.moods.map(x => `<i class="${pickedMoods().includes(x) ? 'on' : ''}">${esc(moodLabel(x))}</i>`).join('')}</span></span><span class="have num">${m.used.length}<small>yours</small></span></button>`).join('')
              : '<div class="empty">Add some food and recipes that use it show up here, with the ones that use up expiring things first.</div>'}
          </section>
          ${lowPanel()}
          ${ideasPanel()}
          <section class="panel">${panelHead('chart', 'Food waste', '<span class="count">8 weeks</span>', 'accent')}
            <div class="wbars" role="img" aria-label="Eaten and wasted items per week for 8 weeks">${w.weeks.map((x, i) => `<div title="Week of ${shortDay(x.a)}: ${x.used} eaten, ${x.wasted} wasted"><i class="u" style="height:${x.used / wmax * 100}%"></i><i class="w" style="height:${x.wasted / wmax * 100}%"></i><span>${i === 7 ? 'now' : ''}</span></div>`).join('')}</div>
            <div class="legend" style="border:0;margin-top:6px;padding:0"><span><i class="dotc" style="background:var(--heat3)"></i>Eaten</span><span><i class="dotc" style="background:var(--warn)"></i>Thrown out</span></div>
            ${w.top.length ? `<div class="note">Most thrown out lately: <b>${w.top.map(([n, c]) => `${esc(n)} (${c})`).join(', ')}</b>. Try buying less of these or freezing them sooner.</div>` : '<div class="note">Tap Done when you finish something and Toss when it goes in the bin. Meadow tracks how much food you save.</div>'}
          </section>
        </div>
      </div>`;
  }
  function homeKitchen() {
    const items = food();
    if (!items.length) return `<section class="panel">${panelHead('fridge', 'Kitchen', goLink('kitchen', 'Fridge'), 'accent')}<div class="empty">Add what's in your fridge, freezer and cupboards and Home shows what to use first and what's running low.</div><div class="btnrow"><button class="btn solid" data-act="scan" data-id="kitchen">${ic('scan', 's')}Scan in</button><button class="btn" data-act="new-food">${ic('plus', 's')}Add food</button></div></section>`;
    const soon = useSoon().slice(0, 4), best = recipeMatches().find(m => m.urgent.length) || recipeMatches().find(m => m.can), low = runningLow();
    const buying = openTasks().filter(x => /^buy\s/i.test(x.title)).length;
    const count = p => items.filter(f => f.place === p).length;
    return `<section class="panel">${panelHead('fridge', 'Kitchen', goLink('kitchen', 'Fridge'), 'accent')}
      <div class="kv" style="margin-bottom:6px"><span>${count('fridge')} fridge · ${count('freezer')} freezer · ${count('pantry')} pantry</span>${buying ? `<button class="linkbtn" data-act="filter" data-id="all" data-go="tasks" style="min-height:0">${buying} to buy</button>` : ''}</div>
      ${low.length ? `<div class="kicker">Running low</div>${low.slice(0, 3).map((x, i) => `<div class="line ${i ? '' : 'first'} lowrow" style="min-height:44px;padding:6px 0"><div class="lt"><b style="font-size:14.5px">${esc(x.name)}</b><span>${esc(x.why)}</span></div><button class="iconbtn" data-act="low-add" data-id="${esc(x.key)}" aria-label="Add Buy ${esc(x.name)} to tasks" title="Add to tasks">${ic('plus', 's')}</button></div>`).join('')}${low.length > 3 ? `<button class="linkbtn" data-tab="kitchen">${low.length - 3} more ${ic('right', 's')}</button>` : ''}` : ''}
      ${soon.length ? `<div class="kicker" style="margin-top:8px">Use first</div>${soon.map((f, i) => { const st = freshState(f); return `<button class="line ${i ? '' : 'first'}" style="min-height:40px;padding:6px 0" data-act="edit-food" data-id="${f.id}"><div class="lt"><b style="font-size:14.5px">${esc(f.name)}</b></div><span class="tag ${st.cls === 'bad' ? 'bad' : 'warn'}">${esc(st.label)}</span></button>`; }).join('')}` : `<div class="empty">Nothing needs using up in the next 3 days. ${items.length} items in stock.</div>`}
      ${best ? `<button class="recipe first" style="margin-top:8px;border-top:1px dashed var(--line)" data-act="open-recipe" data-id="${best.r.id}"><span class="lt"><b>Tonight: ${esc(best.r.name)}</b><span>${best.urgent.length ? `Uses up ${esc(best.urgent.map(f => f.name).join(', '))}` : 'You have everything'} · ${best.r.mins} min</span></span><span class="go">${ic('right', 's')}</span></button>` : ''}
    </section>`;
  }

  // ---------- Stock like a warehouse: barcodes, received dates, shelf spots, stock checks ----------
  const product = code => (code ? get('products', 'bc' + code) : null);
  const sameCode = code => food().filter(f => f.barcode && f.barcode === code);
  function lastCountLabel() {
    const at = settings().lastCount;
    if (!at) return 'Never stock-checked';
    const n = diffDays(at, today());
    return `Checked ${n === 0 ? 'today' : n === 1 ? 'yesterday' : n + ' days ago'}`;
  }
  // grams in an amount of something, so calories can be worked out from what you use
  function gramsOf(amount, unit, f) {
    const a = +amount; if (!(a > 0)) return null;
    if (unit === 'g' || unit === 'ml') return a;
    if (unit === 'kg' || unit === 'L') return a * 1000;
    if (unit === 'serving') return f && +f.servingG > 0 ? a * f.servingG : null;
    return f && +f.unitG > 0 ? a * f.unitG : null;
  }
  const NUT = ['kcal100', 'p100', 'c100', 'f100', 'servingG', 'unitG', 'perMl'];
  const nutOf = x => { const o = {}; for (const k of NUT) if (x && x[k] != null && x[k] !== '') o[k] = x[k]; return o; };
  const per = x => (x && x.perMl ? '100 ml' : '100 g');
  function nutLine(x) {
    if (!x || x.kcal100 == null) return '';
    return `<b class="num">${Math.round(x.kcal100)} kcal</b> per ${per(x)}${x.p100 != null ? ` · protein ${x.p100} g · carbs ${x.c100 ?? '?'} g · fat ${x.f100 ?? '?'} g` : ''}`;
  }
  async function lookupCode(code) {
    const mine = product(code);
    try {
      const r = await fetch('/api/food/barcode?code=' + encodeURIComponent(code));
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const j = await r.json();
      if (j.found) return mine ? { ...j, ...mine, found: true, mine: true } : j; // what you saved last time wins
      if (mine) return { ...mine, found: true, mine: true };
      return j.error ? { error: j.error, code } : { found: false, code };
    } catch { return mine ? { ...mine, found: true, mine: true } : { error: 'offline', code }; }
  }
  // the next time you scan the same barcode, Meadow fills in what you typed this time (even offline)
  function rememberProduct(f) {
    const cur = product(f.barcode) || {};
    const shelf = f.bought && f.expires ? diffDays(f.bought, f.expires) : null;
    put('products', { ...cur, id: 'bc' + f.barcode, code: f.barcode, name: f.name, brand: f.brand || cur.brand || '', place: f.place, qty: f.startQty, unit: f.unit, ...nutOf(f), shelfDays: shelf != null && shelf >= 0 ? shelf : cur.shelfDays ?? null, seen: Date.now() });
  }
  function productNote(sc) {
    if (sc.found) return `<div class="scaninfo">${sc.image ? `<img src="${esc(sc.image)}" alt="" loading="lazy">` : `<span class="lic accent">${ic('scan', 'm')}</span>`}<div><b>${esc(sc.name)}</b><span>${[sc.brand, sc.quantity].filter(Boolean).map(esc).join(' · ')}${sc.mine ? `${sc.brand || sc.quantity ? ' · ' : ''}remembered from last time` : ''}</span>${sc.kcal100 != null ? `<span>${nutLine(sc)}</span>` : ''}</div>${sc.grade ? `<span class="grade g-${esc(sc.grade)}" title="Nutri-Score">${esc(sc.grade.toUpperCase())}</span>` : ''}</div>`;
    return `<p class="note warn" style="margin:-4px 0 12px">${sc.error === 'offline' ? 'Your PC couldn\'t reach the product database right now.' : 'This barcode isn\'t in the product database yet.'} Fill it in once and Meadow remembers it the next time you scan it.</p>`;
  }
  function restock(f) { return buyTask(f.name, f.place); }
  // "Buy X" tasks remember the item, so ticking one off can put it straight back in the kitchen
  function buyTask(name, place) {
    if (openTasks().some(t => /^buy\s/i.test(t.title) && foodKey(t.title.replace(/^buy\s+/i, '')) === foodKey(name))) return false;
    addTask({ title: `Buy ${name}`, list: 'inbox', buy: name, place: place || '' }); return true;
  }

  let scanFor = 'kitchen';
  function scanSheet(purpose) {
    scanFor = purpose === 'meal' ? 'meal' : 'kitchen';
    openSheet(`
      <h3>${scanFor === 'meal' ? 'Scan what you ate' : 'Scan food in'}</h3>
      <div class="scanbox"><video id="scanvid" playsinline muted autoplay></video><div class="scanaim" aria-hidden="true"><i></i></div><div class="scanmsg" id="scanmsg" role="status">Starting the camera…</div></div>
      <div class="camhelp" id="camhelp" hidden></div>
      <form class="quick" data-form="scan-code" style="margin-top:12px"><label class="sr" for="scode">Barcode number</label><input id="scode" name="q" inputmode="numeric" placeholder="Or type the number under the barcode" autocomplete="off" enterkeyhint="search"><button>Look up</button></form>
      <div class="btnrow"><label class="btn" tabindex="0">${ic('download', 's')}Use a photo<input type="file" accept="image/*" capture="environment" id="scanfile" hidden></label>${scanFor === 'kitchen' ? '<button class="btn" data-act="scan-skip">No barcode</button>' : ''}<button class="btn" data-act="close">Done</button></div>
    `, { kind: 'scan', purpose: scanFor });
    startCam();
  }
  // Phones only let a web app use the camera on a secure (https) address, and only after you tap Allow.
  const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  function startCam() {
    const msg = t => { const m = $('#scanmsg'); if (m) m.textContent = t; };
    const box = $('.scanbox'), help = $('#camhelp'); if (!box) return;
    box.classList.remove('off'); help.hidden = true;
    const show = (text, html) => { box.classList.add('off'); msg(text); help.innerHTML = html; help.hidden = false; };
    if (!window.MeadowScan) return show('The scanner didn\'t load.', 'Type the number under the barcode instead.');
    if (!window.isSecureContext || !(navigator.mediaDevices && navigator.mediaDevices.getUserMedia)) {
      show('The camera needs Meadow\'s secure address.', `Phones only let web apps use the camera on an <b>https://</b> address. You opened <b>${esc(location.host)}</b> without it.<div id="secure-go" class="minichips"></div><p>Open the secure address, then add that one to your Home Screen (Share, Add to Home Screen) and delete the old icon. Until then, <b>Use a photo</b> below still works.</p>`);
      fetch('/api/ping').then(r => r.json()).then(j => { const g = $('#secure-go'); if (g && j.secureUrl) g.innerHTML = `<a class="btn solid" href="${esc(j.secureUrl)}/#${esc(tab)}">${ic('ext', 's')}Open ${esc(j.secureUrl.replace(/^https:\/\//, ''))}</a>`; }).catch(() => {});
      return;
    }
    msg(isIOS ? 'Tap Allow when your iPhone asks to use the camera' : 'Allow the camera when your browser asks');
    const v = $('#scanvid');
    v.addEventListener('playing', () => msg('Hold the barcode inside the box'), { once: true });
    MeadowScan.start(v, gotCode, err => {
      const again = '<div class="minichips"><button type="button" data-act="cam-retry">' + ic('repeat', 's') + 'Try again</button></div>';
      if (err === 'denied') return show('Meadow isn\'t allowed to use the camera.', isIOS
        ? `To let it ask again:<ol><li>Open the <b>Settings</b> app, then <b>Apps</b>, then <b>Safari</b>, then <b>Camera</b>, and pick <b>Ask</b>.</li><li>If you opened Meadow in Safari: tap <b>aA</b> in the address bar, then <b>Website Settings</b>, then set <b>Camera</b> to <b>Ask</b> or <b>Allow</b>.</li><li>If you use the Home Screen icon: close Meadow fully (swipe it away) and open it again.</li><li>If Camera is greyed out: Settings, Screen Time, Content &amp; Privacy Restrictions, Allowed Apps, turn Camera on.</li></ol>${again}`
        : `Click the camera or lock icon in the address bar and allow the camera for this site, then try again.${again}`);
      show(err === 'no-reader' ? 'The barcode reader couldn\'t load.' : 'No camera available here.', `Use a photo or type the number under the barcode.${again}`);
    });
  }
  async function gotCode(code) {
    if (!sheetState || sheetState.kind !== 'scan') return;
    const purpose = sheetState.purpose, msg = $('#scanmsg');
    if (msg) msg.textContent = `Found ${code}. Looking it up…`;
    $('.scanbox')?.classList.add('hit');
    const sc = await lookupCode(code);
    if (!sheetState || sheetState.kind !== 'scan') return; // closed while looking up
    return purpose === 'meal' ? mealFromScan(code, sc) : foodFromScan(code, sc);
  }
  function foodFromScan(code, sc) {
    const known = sc.found, f = { id: uid(), name: known ? sc.name : '', brand: known ? sc.brand || '' : '', barcode: code, place: (known && sc.place) || 'fridge', qty: '', unit: 'pcs', expires: '', bought: today(), opened: false, notes: '', created: Date.now(), ...(known ? nutOf(sc) : {}) };
    if (known && sc.mine && sc.unit) { f.qty = sc.qty ?? ''; f.unit = sc.unit; }
    else if (known && sc.count) { f.qty = sc.count; f.unit = 'pcs'; if (sc.size) f.unitG = sc.size; }
    else if (known && sc.size && ['g', 'kg', 'ml', 'L'].includes(sc.unit)) { f.qty = sc.size; f.unit = sc.unit; }
    else if (known) { f.qty = 1; f.unit = 'pcs'; if (sc.size) f.unitG = sc.unit === 'kg' || sc.unit === 'L' ? sc.size * 1000 : sc.size; }
    f.startQty = f.qty;
    if (known && sc.shelfDays != null) f.expires = addDays(today(), sc.shelfDays);
    if (f.name && !f.expires) f.expires = ''; // you type the date from the package
    foodSheet(f, true, sc);
  }
  function mealFromScan(code, sc) {
    const stocked = sameCode(code).sort(sortFood)[0];
    if (stocked) return mealSheet({ id: uid(), name: stocked.name, meal: mealNow(), day: curMealDay(), kcal: '', p: '', c: '', f: '', amount: '', foodId: stocked.id, at: Date.now() }, true, { f: stocked });
    const basis = sc.found ? { name: sc.name, ...nutOf(sc) } : null;
    mealSheet({ id: uid(), name: sc.found ? sc.name : '', meal: mealNow(), day: curMealDay(), kcal: '', p: '', c: '', f: '', amount: '', barcode: code, at: Date.now() }, true, basis ? { p: basis } : null, sc.found ? null : sc);
  }

  // a stock check: go shelf by shelf, fix amounts, mark what's gone
  function countSheet() {
    const items = food().sort((a, b) => (a.spot || '~').localeCompare(b.spot || '~') || sortFood(a, b));
    openSheet(`
      <h3>Stock check</h3>
      <p class="muted" style="margin:-8px 0 8px">Go shelf by shelf, like a cycle count. Fix any amount that's off and tap Gone for anything that isn't there anymore.</p>
      ${PLACES.map(([pl, pn]) => { const xs = items.filter(f => f.place === pl); return xs.length ? `<div class="group">${pn}<span class="c">${xs.length}</span></div>${xs.map(f => `<div class="cnt" data-id="${f.id}"><span class="lt"><b>${esc(f.name)}</b><span>${[f.spot, freshState(f).label].filter(Boolean).map(esc).join(' · ')}</span></span><input class="inp num" data-cnt="${f.id}" inputmode="decimal" value="${f.qty === '' || f.qty == null ? '' : +f.qty}" placeholder="?" aria-label="How much ${esc(f.name)}"><span class="u">${esc(f.unit || 'pcs')}</span><button type="button" class="gonebtn" data-act="cnt-gone" aria-pressed="false">Gone</button></div>`).join('')}` : ''; }).join('')}
      <div class="btnrow"><button class="btn" data-act="close">Cancel</button><button class="btn solid" data-act="save-count">Save count</button></div>
    `, { kind: 'count' });
  }
  function saveCount() {
    let changed = 0, gone = 0;
    document.querySelectorAll('#sheet .cnt').forEach(row => {
      const f = get('food', row.dataset.id); if (!f) return;
      if (row.classList.contains('gone')) { put('food', { ...f, gone: 'missing', goneAt: Date.now() }); gone++; return; }
      const v = row.querySelector('[data-cnt]').value.trim(), q = parseFloat(v);
      const nq = v === '' ? '' : isNaN(q) ? f.qty : Math.max(0, q);
      if (String(nq) !== String(f.qty ?? '')) {
        changed++;
        if (nq === 0) { put('food', { ...f, qty: 0, gone: 'missing', goneAt: Date.now() }); gone++; changed--; }
        else put('food', { ...f, qty: nq, startQty: nq !== '' && nq > (+f.startQty || 0) ? nq : f.startQty, countedAt: Date.now() });
      }
    });
    setSetting('lastCount', today()); closeSheet();
    toast(changed || gone ? `Stock check saved: ${changed} corrected, ${gone} gone` : 'Stock check saved. Everything matched.');
  }

  // ---------- popular recipes online, for what you need to use up ----------
  let ideaFor = null;
  const ideaCache = {};
  const GENERIC = new Set(['fresh', 'ground', 'chopped', 'large', 'small', 'medium', 'boneless', 'skinless', 'breast', 'breasts', 'thighs', 'fillet', 'fillets', 'powder', 'sliced', 'diced', 'minced', 'whole', 'dried', 'leaves', 'juice', 'extra', 'virgin', 'plain', 'white', 'black', 'green', 'unsalted', 'salted', 'free', 'range', 'organic', 'light', 'heavy', 'sauce', 'cooked', 'frozen']);
  function haveIng(items, name) {
    const k = String(name).toLowerCase().trim();
    if (has(items, k)) return true;
    return k.split(/[\s,-]+/).some(w => w.length > 3 && !GENERIC.has(w) && has(items, w.replace(/(oes|es|s)$/, m => (m === 'oes' ? 'o' : ''))));
  }
  function ideaPicks() {
    const out = [];
    for (const f of food().sort(sortFood)) {
      const k = f.name.replace(/\s+\d.*$/, '').trim();
      if (k && !out.some(n => n.toLowerCase() === k.toLowerCase())) out.push(k);
      if (out.length >= 5) break;
    }
    return out;
  }
  async function loadIdeas(name) {
    const k = name.toLowerCase(); ideaCache[k] = { loading: true };
    try { const r = await fetch('/api/food/ideas?i=' + encodeURIComponent(name)); const j = await r.json(); ideaCache[k] = j.error ? { error: j.error, at: Date.now() } : j; }
    catch { ideaCache[k] = { error: 'offline', at: Date.now() }; }
    if (tab === 'kitchen') render();
  }
  function ideasPanel() {
    const picks = ideaPicks(); if (!picks.length) return '';
    if (!ideaFor || !picks.includes(ideaFor)) ideaFor = picks[0];
    const k = ideaFor.toLowerCase(); let c = ideaCache[k];
    if (!c || (c.error && Date.now() - c.at > 60000)) { loadIdeas(ideaFor); c = { loading: true }; }
    const web = `https://www.google.com/search?q=${encodeURIComponent('easy recipes with ' + ideaFor)}`;
    const body = c.loading ? '<div class="empty">Looking for popular recipes…</div>'
      : c.error ? `<div class="empty">Your PC can't reach the recipe site right now. ${openLink(web, 'Search the web')}</div>`
      : !c.meals.length ? `<div class="empty">No popular recipes found for ${esc(ideaFor)}. ${openLink(web, 'Search the web')}</div>`
      : `<div class="ideas">${c.meals.slice(0, 6).map(m => `<button class="idea" data-act="open-idea" data-id="${esc(m.id)}">${m.thumb ? `<img src="${esc(m.thumb)}/preview" alt="" loading="lazy">` : '<span class="noimg"></span>'}<span>${esc(m.name)}</span></button>`).join('')}</div>`;
    return `<section class="panel">${panelHead('sparkle', 'Popular recipes online', openLink(web, 'Web'), 'accent')}
      <div class="chips">${picks.map(n => `<button class="chip ${n === ideaFor ? 'on' : ''}" data-act="idea-for" data-id="${esc(n)}" aria-pressed="${n === ideaFor}">${esc(n)}</button>`).join('')}</div>
      ${body}
      ${c.meals && c.meals.length ? `<div class="note">Recipes from TheMealDB with ${esc(c.ingredient || ideaFor)}. Your soonest-to-expire food comes first.</div>` : ''}
    </section>`;
  }
  async function ideaSheet(id) {
    openSheet('<h3>Loading recipe…</h3>', { kind: 'idea', id });
    let j; try { j = await (await fetch('/api/food/idea?id=' + encodeURIComponent(id))).json(); } catch { j = { error: 'offline' }; }
    if (!sheetState || sheetState.id !== id) return;
    if (j.error) return openSheet('<h3>Couldn\'t load that recipe</h3><p class="muted">Your PC needs the internet to fetch recipes. Try again in a bit.</p><div class="btnrow"><button class="btn solid" data-act="close">Close</button></div>', { kind: 'idea' });
    const items = food(), got = j.ingredients.filter(x => haveIng(items, x.name)).length;
    openSheet(`
      ${j.thumb ? `<img class="ideaimg" src="${esc(j.thumb)}" alt="">` : ''}
      <h3>${esc(j.name)}</h3>
      <p class="muted" style="margin:-8px 0 12px">${[j.area, j.category].filter(Boolean).map(esc).join(' · ')}${j.area || j.category ? ' · ' : ''}you have ${got} of ${j.ingredients.length} ingredients</p>
      <ul class="ingr">${j.ingredients.map(x => { const ok = haveIng(items, x.name); return `<li class="${ok ? 'got' : 'miss'}">${ic(ok ? 'check' : 'x', 's')}<span>${esc(x.name)}${x.amount ? ` <small>${esc(x.amount)}</small>` : ''}</span></li>`; }).join('')}</ul>
      <div class="field" style="margin-top:12px"><span class="lbl">How</span>${j.steps.split(/\n+/).filter(x => x.trim()).map(x => `<p class="step">${esc(x.trim())}</p>`).join('')}</div>
      <div class="minichips">${j.youtube ? openLink(j.youtube, 'Video') : ''}${j.source ? openLink(j.source, 'Original recipe') : ''}</div>
      <div class="btnrow">${got < j.ingredients.length ? `<button class="btn" data-act="shop-idea">${ic('cart', 's')}Add missing to tasks</button>` : ''}<button class="btn" data-act="save-idea">${ic('book', 's')}Save to my recipes</button><button class="btn solid" data-act="close">Close</button></div>
    `, { kind: 'idea', id, idea: j });
  }

  // ---------- Meals and calories ----------
  const MEALS = [['breakfast', 'Breakfast'], ['lunch', 'Lunch'], ['dinner', 'Dinner'], ['snack', 'Snacks']];
  const mealsOn = d => all('meals').filter(m => m.day === d).sort((a, b) => (a.at || 0) - (b.at || 0));
  const dayTotals = d => mealsOn(d).reduce((t, m) => ({ kcal: t.kcal + (+m.kcal || 0), p: t.p + (+m.p || 0), c: t.c + (+m.c || 0), f: t.f + (+m.f || 0), n: t.n + 1 }), { kcal: 0, p: 0, c: 0, f: 0, n: 0 });
  const kcalGoal = () => +settings().kcalGoal || 2000;
  function mealNow() { const d = new Date(), h = d.getHours() + d.getMinutes() / 60; return h < 10.5 ? 'breakfast' : h < 14.5 ? 'lunch' : h < 17 ? 'snack' : h < 21.5 ? 'dinner' : 'snack'; }
  let mealDay = null; // null means today
  const curMealDay = () => mealDay || today();
  function recentFoods() {
    const since = addDays(today(), -45), by = {};
    for (const m of all('meals')) {
      if (m.day < since) continue;
      const k = m.name.toLowerCase(), x = by[k] || (by[k] = { m, n: 0 });
      x.n++; if ((m.at || 0) > (x.m.at || 0)) x.m = m;
    }
    return Object.values(by).sort((a, b) => b.n - a.n || (b.m.at || 0) - (a.m.at || 0)).slice(0, 8).map(x => x.m);
  }
  const hasNum = v => v !== '' && v != null && !isNaN(+v);
  function mealRow(m, i) {
    const bits = [m.amount ? esc(m.amount) : '', hasNum(m.p) ? `P ${Math.round(m.p)} · C ${Math.round(+m.c || 0)} · F ${Math.round(+m.f || 0)}` : '', m.foodId ? 'from your kitchen' : ''].filter(Boolean);
    return `<button class="line meal ${i ? '' : 'first'}" data-act="edit-meal" data-id="${m.id}"><div class="lt"><b>${esc(m.name)}</b>${bits.length ? `<span>${bits.join(' · ')}</span>` : ''}</div><span class="amt num">${hasNum(m.kcal) ? `${Math.round(m.kcal)}<small> kcal</small>` : '–'}</span></button>`;
  }
  function viewMeals() {
    const d = curMealDay(), t = dayTotals(d), goal = kcalGoal(), left = Math.round(goal - t.kcal), pct = Math.min(100, Math.round(t.kcal / goal * 100));
    const week = [6, 5, 4, 3, 2, 1, 0].map(i => { const day = addDays(d, -i); return { day, ...dayTotals(day) }; });
    const logged = week.filter(x => x.n), avg = logged.length ? Math.round(logged.reduce((a, x) => a + x.kcal, 0) / logged.length) : 0;
    const top = Math.max(goal * 1.2, ...week.map(x => x.kcal));
    const mk = t.p * 4 + t.c * 4 + t.f * 9, share = v => (mk ? Math.round(v / mk * 100) : 0);
    const list = mealsOn(d), recent = recentFoods(), isToday = d === today();
    const mac = (k, icon, name, g, kc) => `<div class="kpi"><span class="k">${ic(icon, 'accent')}${name}</span><span class="v num">${Math.round(g)}<small> g</small></span><span class="d">${mk ? `${share(kc)}% of calories` : isToday ? 'today' : dayLabel(d)}</span></div>`;
    return `<section class="panel kpis span-3" aria-label="Calories at a glance">
        <div class="kpi"><span class="k">${ic('flame', 'warn')}Eaten</span><span class="v num">${Math.round(t.kcal)}</span><span class="d">of ${goal} kcal</span><span class="meter ${t.kcal > goal ? 'over' : 'good'}"><i style="width:${pct}%"></i></span></div>
        <button class="kpi" data-act="kcal-goal"><span class="k">${ic('target', 'accent')}${left >= 0 ? 'Left' : 'Over'}</span><span class="v num ${left < 0 ? 'bad' : ''}">${Math.abs(left)}</span><span class="d">goal ${goal} · change</span></button>
        ${mac('p', 'dumbbell', 'Protein', t.p, t.p * 4)}${mac('c', 'leaf', 'Carbs', t.c, t.c * 4)}${mac('f', 'sparkle', 'Fat', t.f, t.f * 9)}
        <div class="kpi"><span class="k">${ic('chart', 'accent')}7-day avg</span><span class="v num">${avg || '–'}</span><span class="d">${logged.length} of 7 days logged</span></div>
      </section>
      <div class="cols" style="margin-top:14px">
        <section class="panel">${panelHead('flame', isToday ? 'Today' : esc(dayLabel(d)), `<span class="daynav"><button class="iconbtn" data-act="meal-day" data-id="-1" aria-label="Previous day">${ic('left', 's')}</button>${isToday ? '' : '<button class="linkbtn" data-act="meal-day" data-id="0">Today</button>'}<button class="iconbtn" data-act="meal-day" data-id="1" aria-label="Next day" ${isToday ? 'disabled' : ''}>${ic('right', 's')}</button></span>`, 'warn')}
          <form class="quick" data-form="quick-meal"><label class="sr" for="qmeal">Log food</label><input id="qmeal" name="q" placeholder="e.g. “banana 105” or “wrap 450”" autocomplete="off" enterkeyhint="done"><button>Log</button></form>
          <div class="minichips" style="margin:8px 0 2px"><button type="button" data-act="scan" data-id="meal">${ic('scan', 's')}Scan a barcode</button><button type="button" data-act="meal-pick" ${food().length ? '' : 'disabled'}>${ic('fridge', 's')}From your kitchen</button><button type="button" data-act="new-meal">${ic('plus', 's')}With details</button></div>
          ${MEALS.map(([k, n]) => { const xs = list.filter(m => (m.meal || 'snack') === k), sum = xs.reduce((a, m) => a + (+m.kcal || 0), 0); return `<div class="group mealgrp"><span>${n}</span><span class="num">${xs.length ? Math.round(sum) + ' kcal' : ''}</span><button class="iconbtn" data-act="new-meal" data-id="${k}" aria-label="Add to ${n}">${ic('plus', 's')}</button></div>${xs.map(mealRow).join('') || '<div class="mealnone">Nothing yet</div>'}`; }).join('')}
        </section>
        <div>
          <section class="panel">${panelHead('repeat', 'Eat it again', '', 'accent')}
            ${recent.length ? `<div class="relog">${recent.map(m => `<button data-act="relog" data-id="${m.id}"><b>${esc(m.name)}</b><span class="num">${hasNum(m.kcal) ? Math.round(m.kcal) + ' kcal' : ''}</span></button>`).join('')}</div><div class="note">One tap logs it again${isToday ? ' for this meal' : ` on ${esc(dayLabel(d))}`}.</div>` : '<div class="empty">Things you log show up here, so the foods you eat often are one tap away.</div>'}
          </section>
          <section class="panel">${panelHead('chart', 'Last 7 days', `<span class="count">goal ${goal}</span>`, 'accent')}
            <div class="kbars" role="img" aria-label="Calories per day for the last 7 days">${week.map(x => `<div title="${esc(dayLabel(x.day))}: ${Math.round(x.kcal)} kcal"><i class="${x.kcal > goal ? 'over' : ''}" style="height:${x.kcal / top * 100}%"></i><span>${WD[pd(x.day).getDay()].slice(0, 2)}</span></div>`).join('')}<b class="goal" style="bottom:calc(16px + (100% - 16px) * ${(goal / top).toFixed(3)})" aria-hidden="true"></b></div>
            ${mk ? `<div class="kicker" style="margin-top:12px">Where today's calories came from</div><div class="macrobar" role="img" aria-label="Protein ${share(t.p * 4)}%, carbs ${share(t.c * 4)}%, fat ${share(t.f * 9)}%"><i class="mp" style="width:${share(t.p * 4)}%"></i><i class="mc" style="width:${share(t.c * 4)}%"></i><i class="mf" style="width:${share(t.f * 9)}%"></i></div><div class="legend" style="border:0;margin-top:6px;padding:0"><span><i class="dotc mp"></i>Protein</span><span><i class="dotc mc"></i>Carbs</span><span><i class="dotc mf"></i>Fat</span></div>` : ''}
            <div class="note">Scan a package or pick something from your kitchen and Meadow works out calories, protein, carbs and fat from the label.</div>
          </section>
        </div>
      </div>`;
  }
  function homeMeals() {
    const t = dayTotals(today());
    if (!t.n && !all('meals').some(m => m.day >= addDays(today(), -14)) && !settings().kcalGoal) return '';
    const goal = kcalGoal(), pct = Math.min(100, Math.round(t.kcal / goal * 100));
    return `<section class="panel">${panelHead('flame', 'Meals', goLink('meals', 'Log'), 'warn')}
      <div class="kicker">Eaten today</div><div class="big num">${Math.round(t.kcal)} <small class="muted" style="font-size:14px;font-weight:500">of ${goal} kcal</small></div>
      <div class="bar ${t.kcal > goal ? 'over' : ''}" role="img" aria-label="${pct}% of your goal"><i style="width:${pct}%"></i></div>
      <div class="kv" style="margin-top:8px"><span>P ${Math.round(t.p)} · C ${Math.round(t.c)} · F ${Math.round(t.f)} g</span><span>${t.kcal <= goal ? `${Math.round(goal - t.kcal)} left` : `${Math.round(t.kcal - goal)} over`}</span></div>
    </section>`;
  }
  // log a meal. src.f = something from your kitchen, src.p = a scanned product (both carry calories per 100 g)
  function mealSheet(m, isNew, src, scanMiss) {
    const f = src && src.f, basis = f || (src && src.p) || null, perOk = basis && basis.kcal100 != null;
    const units = [];
    if (basis && +basis.servingG > 0) units.push(['serving', `serving (${Math.round(basis.servingG)} ${basis.perMl ? 'ml' : 'g'})`]);
    if (f && !['g', 'ml'].includes(f.unit)) units.push([f.unit || 'pcs', f.unit || 'pcs']);
    units.push(basis && basis.perMl ? ['ml', 'ml'] : ['g', 'g']);
    const u0 = units[0][0], a0 = u0 === 'g' || u0 === 'ml' ? (f && +f.qty > 0 && +f.qty < 100 && ['g', 'ml'].includes(f.unit) ? +f.qty : 100) : 1;
    const quick = [];
    if (basis && +basis.servingG > 0) quick.push([1, 'serving', '1 serving'], [2, 'serving', '2 servings']);
    if (f && +f.qty > 0) quick.push([+f.qty, f.unit || 'pcs', `All of it (${fmtQty(f) || f.qty})`]);
    if (f && +f.qty > 0 && !['pcs'].includes(f.unit)) quick.push([+(+f.qty / 2).toFixed(2), f.unit, 'Half']);
    const v = k => (hasNum(m[k]) ? Math.round(m[k] * 10) / 10 : '');
    openSheet(`
      <h3>${isNew ? 'Log food' : 'Edit'}</h3>
      ${scanMiss ? productNote(scanMiss) : ''}
      ${basis ? `<p class="note" style="margin:-4px 0 12px">${perOk ? nutLine(basis) : 'No calorie info for this yet. Type it in below.'}${f ? ` · ${esc(fmtQty(f) || '')} left` : ''}</p>` : ''}
      <div class="field"><label for="m-name">What did you eat</label><input id="m-name" class="inp big" name="name" value="${esc(m.name)}" placeholder="e.g. Chicken wrap" autocomplete="off"></div>
      <div class="field"><span class="lbl">Meal</span><div class="seg" data-seg="meal" role="group" aria-label="Meal">${MEALS.map(([k, n]) => `<button type="button" data-v="${k}" class="${(m.meal || 'snack') === k ? 'on' : ''}">${n.replace('Snacks', 'Snack')}</button>`).join('')}</div></div>
      ${src ? `<div class="two"><div class="field"><label for="m-amt">How much</label><input id="m-amt" class="inp num" name="amt" inputmode="decimal" value="${a0}" data-recalc></div>
        <div class="field"><label for="m-unit">Unit</label><select id="m-unit" class="inp" name="unit" data-recalc>${units.map(([k, n]) => `<option value="${esc(k)}">${esc(n)}</option>`).join('')}</select></div></div>
        ${quick.length ? `<div class="minichips" style="margin:-4px 0 12px">${quick.map(([a, u, n]) => `<button type="button" data-act="meal-amt" data-amt="${a}" data-unit="${esc(u)}">${esc(n)}</button>`).join('')}</div>` : ''}` : `<div class="field"><label for="m-amount">Amount <small class="muted">(optional)</small></label><input id="m-amount" class="inp" name="amount" value="${esc(m.amount || '')}" placeholder="e.g. 1 bowl, 2 slices" autocomplete="off"></div>`}
      <div class="field"><label for="m-kcal">Calories</label><input id="m-kcal" class="inp big num" name="kcal" inputmode="decimal" value="${v('kcal')}" placeholder="kcal"></div>
      <div class="three"><div class="field"><label for="m-p">Protein g</label><input id="m-p" class="inp num" name="p" inputmode="decimal" value="${v('p')}"></div><div class="field"><label for="m-c">Carbs g</label><input id="m-c" class="inp num" name="c" inputmode="decimal" value="${v('c')}"></div><div class="field"><label for="m-f">Fat g</label><input id="m-f" class="inp num" name="f" inputmode="decimal" value="${v('f')}"></div></div>
      <div class="field"><label for="m-day">Day</label><input id="m-day" class="inp" type="date" name="day" value="${esc(m.day || today())}" max="${today()}"></div>
      ${f && isNew ? `<div class="toggle first"><span>Take it out of the kitchen<small>Takes what you ate off ${esc(f.name)}'s stock</small></span><button class="switch on" data-act="sw" id="m-take" role="switch" aria-checked="true" aria-label="Take it out of the kitchen"></button></div>` : ''}
      <div class="btnrow">${isNew ? '' : '<button class="btn danger" data-act="delete-meal">Delete</button>'}<button class="btn" data-act="close">Cancel</button><button class="btn solid" data-act="save-meal">${isNew ? 'Log it' : 'Save'}</button></div>
    `, { kind: 'meal', meal: JSON.parse(JSON.stringify(m)), isNew, basis, foodId: f ? f.id : '' });
    if (src) recalcMeal(); else if (isNew && !m.name) setTimeout(() => $('#sheet [name=name]').focus(), 80);
  }
  function recalcMeal() {
    const st = sheetState, b = st && st.basis, p = $('#sheet .panel-s'); if (!b || !p.querySelector('[name=amt]')) return;
    const g = gramsOf(parseFloat(p.querySelector('[name=amt]').value), p.querySelector('[name=unit]').value, b);
    if (g == null || b.kcal100 == null) return;
    const set = (n, v) => { if (v != null) p.querySelector(`[name=${n}]`).value = n === 'kcal' ? Math.round(v) : Math.round(v * 10) / 10; };
    set('kcal', b.kcal100 * g / 100); set('p', b.p100 != null ? b.p100 * g / 100 : null); set('c', b.c100 != null ? b.c100 * g / 100 : null); set('f', b.f100 != null ? b.f100 * g / 100 : null);
  }
  function saveMeal() {
    const p = $('#sheet .panel-s'), st = sheetState, m = st.meal;
    m.name = p.querySelector('[name=name]').value.trim(); if (!m.name) return p.querySelector('[name=name]').focus();
    m.meal = p.querySelector('[data-seg=meal] .on')?.dataset.v || mealNow();
    const n = k => { const x = parseFloat(String(p.querySelector(`[name=${k}]`).value).replace(',', '.')); return isNaN(x) ? '' : Math.max(0, x); };
    m.kcal = n('kcal'); m.p = n('p'); m.c = n('c'); m.f = n('f'); m.day = p.querySelector('[name=day]').value || today();
    let used = null;
    if (p.querySelector('[name=amt]')) {
      const a = parseFloat(p.querySelector('[name=amt]').value), u = p.querySelector('[name=unit]').value;
      if (a > 0) { m.amount = `${+a.toFixed(2)} ${u === 'serving' ? (a === 1 ? 'serving' : 'servings') : u}`; used = { a, u }; }
    } else m.amount = p.querySelector('[name=amount]').value.trim();
    const take = st.isNew && st.foodId && p.querySelector('#m-take')?.classList.contains('on');
    put('meals', m); closeSheet();
    if (take && used) {
      const f = get('food', st.foodId);
      if (f && hasNum(f.qty)) {
        let q = null;
        if (used.u === (f.unit || 'pcs')) q = used.a;
        else { const g = gramsOf(used.a, used.u, st.basis), one = gramsOf(1, f.unit || 'pcs', f); if (g != null && one) q = g / one; }
        if (q != null) {
          const left = Math.round((+f.qty - q) * 100) / 100;
          if (left <= 0) { finishFood(f, 'used'); return; }
          put('food', { ...f, qty: left, startQty: f.startQty || f.qty, opened: true });
          return toast(`Logged ${m.name}${hasNum(m.kcal) ? `, ${Math.round(m.kcal)} kcal` : ''}. ${fmtQty({ ...f, qty: left })} left.`, () => { del('meals', m.id); put('food', f); });
        }
      }
    }
    if (st.isNew && m.barcode && st.basis) put('products', { ...(product(m.barcode) || {}), id: 'bc' + m.barcode, code: m.barcode, name: m.name, ...nutOf(st.basis), seen: Date.now() });
    toast(st.isNew ? `Logged ${m.name}${hasNum(m.kcal) ? `, ${Math.round(m.kcal)} kcal` : ''}` : 'Saved', st.isNew ? () => del('meals', m.id) : null);
    if (st.isNew && tab !== 'meals' && tab !== 'kitchen') { tab = 'meals'; history.replaceState(null, '', '#meals'); window.scrollTo(0, 0); render(); }
  }
  function mealPickSheet() {
    const items = food().sort(sortFood);
    openSheet(`
      <h3>From your kitchen</h3>
      <p class="muted" style="margin:-8px 0 12px">Pick what you ate. Things to use up first are at the top.</p>
      ${items.map(f => { const st = freshState(f); return `<button class="choice" data-act="meal-from" data-id="${f.id}"><span class="e">${ic(f.kcal100 != null ? 'flame' : 'fridge')}</span><span>${esc(f.name)}<small>${esc(st.label)}${fmtQty(f) ? ` · ${esc(fmtQty(f))} left` : ''}${f.kcal100 != null ? ` · ${Math.round(f.kcal100)} kcal per ${per(f)}` : ''}</small></span></button>`; }).join('')}
    `, { kind: 'mealpick' });
  }
  function goalSheet() {
    openSheet(`
      <h3>Daily calorie goal</h3>
      <div class="field"><label for="g-goal">Calories per day</label><input id="g-goal" class="inp big num" name="goal" inputmode="numeric" value="${kcalGoal()}"></div>
      <div class="minichips">${[1600, 1800, 2000, 2200, 2500, 2800, 3000].map(v => `<button type="button" data-act="goal-pick" data-id="${v}">${v}</button>`).join('')}</div>
      <p class="note">Not sure? Food labels are based on 2,000 a day. Active jobs like warehouse work often need more. A doctor or dietitian can give you a number that fits you.</p>
      <div class="btnrow"><button class="btn" data-act="close">Cancel</button><button class="btn solid" data-act="save-goal">Save</button></div>
    `, { kind: 'goal' });
  }
  // "banana 105", "2 eggs 150 breakfast", "chicken wrap" (uses what you logged for it last time)
  function quickMeal(q, form) {
    let t = q, meal = null, kcal = '';
    const mm = t.match(/\s+(breakfast|lunch|dinner|snacks?)$/i); if (mm) { meal = mm[1].toLowerCase().replace(/s$/, ''); t = t.slice(0, mm.index); }
    const km = t.match(/\s+(\d+(?:[.,]\d+)?)\s*(k?cals?|calories)?$/i); if (km) { kcal = parseFloat(km[1].replace(',', '.')); t = t.slice(0, km.index); }
    const name = t.trim().replace(/^./, c => c.toUpperCase()); if (!name) return;
    const d = curMealDay(), base = { id: uid(), name, meal: meal || (d === today() ? mealNow() : 'snack'), day: d, kcal, p: '', c: '', f: '', amount: '', at: Date.now() };
    if (kcal === '') {
      const prev = all('meals').filter(m => m.name.toLowerCase() === name.toLowerCase() && hasNum(m.kcal)).sort((a, b) => (b.at || 0) - (a.at || 0))[0];
      if (!prev) { form.q.value = ''; return mealSheet(base, true); }
      Object.assign(base, { kcal: prev.kcal, p: prev.p, c: prev.c, f: prev.f, amount: prev.amount || '' });
    }
    put('meals', base); form.q.value = '';
    toast(`Logged ${name}${hasNum(base.kcal) ? `, ${Math.round(base.kcal)} kcal` : ''}`, () => del('meals', base.id));
    setTimeout(() => { const i = document.querySelector('[data-form=quick-meal] input'); if (i) i.focus(); }, 0);
  }


  // ---------- Mood tags: what you feel like eating ----------
  const MOODS = [['quick', 'Quick'], ['comfort', 'Comfort food'], ['healthy', 'Healthy'], ['hearty', 'Hearty'], ['light', 'Light'], ['cozy', 'Cozy'], ['spicy', 'Spicy'], ['sweet', 'Sweet tooth'], ['lazy', 'Lazy day']];
  const MOOD_OF = {
    'r-omelette': ['quick', 'light', 'healthy'], 'r-friedrice': ['quick', 'comfort', 'lazy'], 'r-pasta-tomato': ['comfort', 'quick'], 'r-quesadilla': ['quick', 'lazy', 'comfort'],
    'r-stirfry': ['healthy', 'quick'], 'r-soup': ['cozy', 'healthy'], 'r-salad': ['light', 'healthy'], 'r-smoothie': ['light', 'healthy', 'quick'], 'r-bananabread': ['sweet', 'cozy'],
    'r-frittata': ['hearty', 'healthy'], 'r-curry': ['spicy', 'cozy', 'hearty'], 'r-tacos': ['spicy', 'comfort'], 'r-grilledcheese': ['comfort', 'lazy', 'quick'], 'r-frenchtoast': ['sweet', 'comfort'],
    'r-pancakes': ['sweet', 'cozy'], 'r-roastveg': ['healthy', 'lazy'], 'r-chickenrice': ['healthy', 'hearty'], 'r-pastabake': ['comfort', 'hearty'], 'r-hash': ['hearty', 'comfort'],
    'r-wraps': ['quick', 'light'], 'r-yogurtbowl': ['light', 'healthy', 'quick'], 'r-noodles': ['quick', 'comfort'], 'r-beanchili': ['spicy', 'hearty', 'cozy'], 'r-applecrumble': ['sweet', 'cozy'],
    'r-bolognese': ['comfort', 'hearty'], 'r-oats': ['quick', 'healthy', 'lazy'], 'r-chickensoup': ['cozy', 'comfort'], 'r-tunamelt': ['comfort', 'quick'], 'r-bakedpotato': ['cozy', 'lazy', 'hearty'],
    'r-shakshuka': ['spicy', 'healthy'], 'r-salmon': ['healthy', 'light'], 'r-burritobowl': ['hearty', 'spicy'], 'r-sandwich': ['quick', 'lazy', 'light'], 'r-maccheese': ['comfort', 'cozy'], 'r-steakveg': ['hearty'],
  };
  const allMoods = () => [...MOODS, ...(settings().customMoods || [])];
  const moodLabel = k => (allMoods().find(x => x[0] === k) || [k, k.replace(/^m-/, '').replace(/-/g, ' ')])[1];
  // a recipe always has at least one mood: your own tags win, then the built-in ones, then a guess from the time
  function recipeMoods(r) {
    if (!r) return ['comfort'];
    const own = r.mine || r.ingredients ? r.moods : (settings().recipeMoods || {})[r.id];
    if (own && own.length) return own;
    if (MOOD_OF[r.id]) return MOOD_OF[r.id];
    return [r.mins && r.mins <= 15 ? 'quick' : 'comfort'];
  }
  // the moods you picked stay on this phone
  const pickedMoods = () => { try { return JSON.parse(localStorage.getItem('meadow-moods') || '[]'); } catch { return []; } };
  const setPicked = list => { try { localStorage.setItem('meadow-moods', JSON.stringify([...new Set(list)])); } catch {} };
  function moodBar(matches) {
    const ps = pickedMoods(), hits = matches.filter(m => m.moodHit).length;
    return `<button class="moodbtn" data-act="mood-pick">${ic('plus', 'm')}<span>${ps.length ? 'Change mood' : 'Add a mood tag'}<small>${ps.length ? 'Recipes that fit your mood come first' : 'What do you feel like? Matching recipes come first'}</small></span></button>
      ${ps.length ? `<div class="moodpicked">${ps.map(k => `<button class="chip on" data-act="mood-toggle" data-id="${esc(k)}" aria-label="Remove ${esc(moodLabel(k))}">${esc(moodLabel(k))} ${ic('x', 's')}</button>`).join('')}</div>${hits ? '' : `<div class="note" style="margin:0 0 6px">Nothing ${esc(ps.map(moodLabel).join(' or ').toLowerCase())} with what you have right now. Here are the best other ones.</div>`}` : ''}`;
  }
  function moodSheet() {
    const ps = pickedMoods();
    openSheet(`
      <h3>What are you in the mood for?</h3>
      <p class="muted" style="margin:-8px 0 12px">Pick one or more. Recipes with these tags jump to the top, still ranked by what you have and what expires first.</p>
      <div class="moodgrid">${allMoods().map(([k, n]) => `<button type="button" data-act="mood-toggle" data-id="${esc(k)}" class="${ps.includes(k) ? 'on' : ''}">${esc(n)}</button>`).join('')}</div>
      <form class="quick" data-form="new-mood" style="margin-top:14px"><label class="sr" for="nmood">New mood</label><input id="nmood" name="q" placeholder="Make your own, e.g. Game night" autocomplete="off" maxlength="24"><button>Add</button></form>
      <div class="btnrow">${ps.length ? '<button class="btn" data-act="mood-clear">Clear</button>' : ''}<button class="btn solid" data-act="close">Done</button></div>
    `, { kind: 'mood' });
  }
  const rmoodChips = r => { const cur = recipeMoods(r); return allMoods().map(([k, n]) => `<button type="button" data-act="rmood" data-id="${esc(k)}" class="${cur.includes(k) ? 'on' : ''}">${esc(n)}</button>`).join(''); };

  // ---------- Running low: restock ideas from what you actually use ----------
  // "Eggs!" -> "egg", "Tomatoes" -> "tomato"
  const foodKey = n => String(n || '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim().split(' ').map(w => w.length > 3 && /oes$/.test(w) ? w.slice(0, -2) : w.length > 2 && /[^s]s$/.test(w) ? w.slice(0, -1) : w).join(' ');
  function runningLow() {
    const t = today(), since = addDays(t, -60), snooze = settings().lowSnooze || {}, out = [], seen = new Set();
    const inStock = new Set(food().filter(f => f.qty === '' || f.qty == null || +f.qty > 0).map(f => foodKey(f.name)));
    const buying = new Set(openTasks().filter(x => /^buy\s/i.test(x.title)).map(x => foodKey(x.title.replace(/^buy\s+/i, ''))));
    const skip = k => seen.has(k) || buying.has(k) || (snooze[k] && snooze[k] >= t);
    // kept-in-stock items about to run out
    for (const f of food().filter(f => f.restock).sort(sortFood)) {
      const k = foodKey(f.name), n = daysLeft(f); if (n == null || n > 2 || skip(k)) continue;
      seen.add(k); out.push({ key: k, name: f.name, place: f.place, why: n < 0 ? 'Yours is past its date' : n === 0 ? 'Yours runs out today' : n === 1 ? 'Yours runs out tomorrow' : 'Yours runs out in 2 days' });
    }
    // things you keep finishing and don't have now
    const used = {};
    for (const l of all('foodlog')) if (l.outcome === 'used' && l.day >= since) { const k = foodKey(l.name); (used[k] = used[k] || { n: 0, name: l.name, at: 0 }); used[k].n++; if ((l.at || 0) > used[k].at) { used[k].at = l.at || 0; used[k].name = l.name; } }
    for (const [k, u] of Object.entries(used).sort((a, b) => b[1].n - a[1].n)) {
      if (u.n < 2 || inStock.has(k) || skip(k)) continue;
      const last = all('food').filter(f => foodKey(f.name) === k).sort((a, b) => (b.goneAt || b.created || 0) - (a.goneAt || a.created || 0))[0];
      seen.add(k); out.push({ key: k, name: u.name, place: last ? last.place : 'fridge', why: `You used this ${u.n} times lately and it's gone` });
    }
    return out;
  }
  function lowPanel() {
    const xs = runningLow(); if (!xs.length) return '';
    return `<section class="panel">${panelHead('cart', 'Running low', `<span class="count">${xs.length}</span>`, 'warn')}
      ${xs.slice(0, 8).map((x, i) => `<div class="line ${i ? '' : 'first'} lowrow"><div class="lt"><b>${esc(x.name)}</b><span>${esc(x.why)}</span></div><button class="btn" data-act="low-add" data-id="${esc(x.key)}">${ic('plus', 's')}Add to tasks</button><button class="iconbtn" data-act="low-skip" data-id="${esc(x.key)}" aria-label="Not now for ${esc(x.name)}" title="Not now (2 weeks)">${ic('x', 's')}</button></div>`).join('')}
    </section>`;
  }
  // you ticked off "Buy X": put X back in the kitchen, like it was last time
  function putAway(name, place) {
    const k = foodKey(name), last = all('food').filter(f => foodKey(f.name) === k).sort((a, b) => (b.created || 0) - (a.created || 0))[0];
    const pl = place || (last && last.place) || 'fridge', nm = last ? last.name : name.replace(/^./, c => c.toUpperCase());
    const it = { id: uid(), name: nm, place: pl, qty: last && hasNum(last.startQty) ? +last.startQty : '', unit: last ? last.unit || 'pcs' : 'pcs', bought: today(), expires: addDays(today(), guessDays(nm, pl)), opened: false, notes: '', created: Date.now() };
    if (last) { it.startQty = it.qty; for (const f of ['spot', 'restock', 'barcode', 'brand', ...NUT]) if (last[f] != null && last[f] !== '') it[f] = last[f]; if (last.leftover) delete it.leftover; }
    else it.startQty = it.qty;
    put('food', it);
    toast(`${nm} is in the ${pl}, good until ${dayLabel(it.expires).toLowerCase()}. Tap it to fix the date.`, () => del('food', it.id));
  }

  // ---------- Kitchen list grouped by type ----------
  let foodView = (() => { try { return localStorage.getItem('meadow-foodview') || 'date'; } catch { return 'date'; } })();
  const TYPES = [
    ['Meat & fish', /\b(chicken|turkey|pork|beef|steak|sausages?|bacon|ham|fish|salmon|cod|tilapia|shrimp|tuna|ground|mince|deli)\b/],
    ['Dairy & eggs', /\b(milk|cream|yogh?urt|cheese|cheddar|mozzarella|parmesan|feta|butter|eggs?)\b/],
    ['Fruit', /\b(apples?|bananas?|berries|strawberries|blueberries|raspberries|grapes|oranges?|lemons?|limes?|mangos?|pears?|peach(es)?|melon|avocados?)\b/],
    ['Vegetables', /\b(lettuce|spinach|greens|arugula|kale|carrots?|celery|cabbage|broccoli|peppers?|tomato(es)?|cucumbers?|zucchini|onions?|garlic|potato(es)?|mushrooms?|corn|peas|beans|herbs?|basil|cilantro|asparagus)\b/],
    ['Bread & grains', /\b(bread|buns|bagels?|tortillas?|wraps?|rice|pasta|spaghetti|penne|macaroni|noodles|oats|flour|cereal|granola)\b/],
    ['Leftovers', /\b(leftovers?|soup|stew|cooked)\b/],
    ['Drinks', /\b(juice|soda|pop|beer|wine|water|coffee|tea|kombucha|coke)\b/],
    ['Sauces & spreads', /\b(sauce|ketchup|mustard|mayo|mayonnaise|salsa|jam|peanut butter|dressing|hummus|honey|syrup)\b/],
  ];
  const guessType = f => (f.leftover ? 'Leftovers' : (TYPES.find(([, re]) => re.test(f.name.toLowerCase())) || ['Other'])[0]);
  function byTypeRows(items) {
    const order = [...TYPES.map(x => x[0]), 'Other'], groups = {};
    for (const f of items) (groups[guessType(f)] = groups[guessType(f)] || []).push(f);
    return order.filter(g => groups[g]).map(g => `<div class="group">${esc(g)}<span class="c">${groups[g].length}</span></div>${groups[g].sort(sortFood).map((f, i) => foodRow(f, i)).join('')}`).join('');
  }

  // ---------- Leftovers: cooked food, with Health Canada's safe storage times ----------
  // https://www.canada.ca/en/health-canada/services/general-food-safety-tips/safe-food-storage.html
  // fridge days use the low end of each range, to stay on the safe side
  const LEFTOVER = [
    ['meat', 'Meat, stew, eggs or veg', 3, 60, '3 to 4 days in the fridge, 2 to 3 months frozen'],
    ['poultry', 'Chicken or fish', 3, 120, '3 to 4 days in the fridge, 4 to 6 months frozen'],
    ['soup', 'Soup', 2, 120, '2 to 3 days in the fridge, 4 months frozen'],
    ['other', 'Rice, pasta, anything else', 2, 60, 'leftovers: eat within 2 to 3 days, or freeze them'],
  ];
  const lkind = k => LEFTOVER.find(x => x[0] === k) || LEFTOVER[3];
  function leftoverSheet(f, isNew) {
    openSheet(`
      <h3>${isNew ? 'Leftovers' : 'Edit leftovers'}</h3>
      <div class="field"><label for="l-name">What is it</label><input id="l-name" class="inp big" name="name" value="${esc(f.name)}" placeholder="e.g. Chili, chicken stir-fry" autocomplete="off"></div>
      <div class="field"><span class="lbl">What kind</span><div class="seg wrap" data-seg="lkind" role="group" aria-label="What kind">${LEFTOVER.map(([k, n]) => `<button type="button" data-v="${k}" class="${lkind(f.leftover)[0] === k ? 'on' : ''}">${n}</button>`).join('')}</div></div>
      <div class="field"><span class="lbl">Where</span><div class="seg" data-seg="place" role="group" aria-label="Where">${[['fridge', 'Fridge'], ['freezer', 'Freezer']].map(([v, n]) => `<button type="button" data-v="${v}" class="${(f.place || 'fridge') === v ? 'on' : ''}">${n}</button>`).join('')}</div></div>
      <div class="two"><div class="field"><label for="l-made">Cooked on</label><input id="l-made" class="inp" type="date" name="made" value="${esc(f.bought || today())}" max="${today()}"></div>
      <div class="field"><label for="l-qty">Portions</label><input id="l-qty" class="inp num" name="qty" inputmode="decimal" value="${f.qty === '' || f.qty == null ? '' : +f.qty}" placeholder="e.g. 3"></div></div>
      <div class="safe" id="l-safe"></div>
      <div class="field"><label for="l-spot">Shelf or spot</label><input id="l-spot" class="inp" name="spot" list="lspots" value="${esc(f.spot || '')}" placeholder="e.g. Middle shelf" autocomplete="off"><datalist id="lspots">${ZONES.map(z => `<option value="${esc(z[1])}">`).join('')}</datalist></div>
      <p class="note">Get it in the fridge once it stops steaming, in a shallow container. Reheat to 74 °C (165 °F), and soups and gravy to a rolling boil. Throw out what's left after reheating. <a href="https://www.canada.ca/en/health-canada/services/general-food-safety-tips/food-safety-tips-leftovers.html" target="_blank" rel="noopener">Health Canada</a></p>
      <div class="btnrow">${isNew ? '' : '<button class="btn danger" data-act="delete-food">Delete</button>'}<button class="btn" data-act="close">Cancel</button><button class="btn solid" data-act="save-leftover">${isNew ? 'Add' : 'Save'}</button></div>
    `, { kind: 'leftover', food: JSON.parse(JSON.stringify(f)), isNew });
    leftoverDate();
    if (isNew) setTimeout(() => $('#sheet [name=name]').focus(), 80);
  }
  function leftoverCalc() {
    const p = $('#sheet .panel-s'), k = lkind(p.querySelector('[data-seg=lkind] .on')?.dataset.v), place = p.querySelector('[data-seg=place] .on')?.dataset.v || 'fridge';
    const made = p.querySelector('[name=made]').value || today();
    return { k, place, made, expires: addDays(made, place === 'freezer' ? k[3] : k[2]) };
  }
  function leftoverDate() {
    const el = $('#l-safe'); if (!el) return;
    const { k, place, expires } = leftoverCalc(), n = diffDays(today(), expires);
    el.className = 'safe' + (n < 0 ? ' bad' : n <= 1 ? ' warn' : '');
    el.innerHTML = `<b>${n < 0 ? 'Past its safe date' : `Eat by ${esc(dayLabel(expires))}`}</b><span>${esc(k[1])}: ${esc(k[4])}.${place === 'fridge' ? ' Meadow uses the shorter time.' : ' Frozen leftovers stay safe longer but lose quality.'}</span>`;
  }
  function saveLeftover() {
    const p = $('#sheet .panel-s'), f = sheetState.food;
    f.name = p.querySelector('[name=name]').value.trim(); if (!f.name) return p.querySelector('[name=name]').focus();
    const { k, place, made, expires } = leftoverCalc();
    const q = parseFloat(p.querySelector('[name=qty]').value);
    Object.assign(f, { leftover: k[0], place, bought: made, expires, unit: 'portions', qty: isNaN(q) ? '' : Math.max(0, q), spot: p.querySelector('[name=spot]').value.trim(), opened: true });
    if (sheetState.isNew || !(+f.startQty >= +f.qty)) f.startQty = f.qty;
    const wasNew = sheetState.isNew; put('food', f); closeSheet();
    if (wasNew && tab !== 'kitchen') { tab = 'kitchen'; history.replaceState(null, '', '#kitchen'); window.scrollTo(0, 0); render(); }
    toast(wasNew ? `Added ${f.name}, eat by ${dayLabel(f.expires)}` : 'Saved');
  }

  // ---------- Fridge map (PC): a top-freezer fridge with its doors swung open ----------
  // zone id, label (saved as the item's spot), place
  const ZONES = [
    ['fz-shelf', 'Freezer shelf', 'freezer'], ['fz-door', 'Freezer door', 'freezer'],
    ['top', 'Top shelf', 'fridge'], ['mid', 'Middle shelf', 'fridge'], ['bot', 'Bottom shelf', 'fridge'],
    ['crisp-l', 'Crisper left', 'fridge'], ['crisp-r', 'Crisper right', 'fridge'],
    ['door-top', 'Door top', 'fridge'], ['door-mid', 'Door middle', 'fridge'], ['door-bot', 'Door bottom', 'fridge'],
  ];
  // which zone an item sits in (older spots like "Door" or "Crisper drawer" still land somewhere sensible)
  function zoneOf(f) {
    if (f.place === 'pantry') return null;
    const sp = String(f.spot || '').toLowerCase().trim();
    const exact = ZONES.find(z => z[1].toLowerCase() === sp && z[2] === f.place); if (exact) return exact[0];
    if (!sp) return null;
    if (f.place === 'freezer') return /door/.test(sp) ? 'fz-door' : 'fz-shelf';
    if (/door/.test(sp)) return /top|upper|high/.test(sp) ? 'door-top' : /bot|low/.test(sp) ? 'door-bot' : 'door-mid';
    if (/crisp|drawer|veg/.test(sp)) return /right/.test(sp) ? 'crisp-r' : 'crisp-l';
    if (/top|upper/.test(sp)) return 'top';
    if (/bot|low/.test(sp)) return 'bot';
    if (/mid/.test(sp)) return 'mid';
    return null;
  }
  function fridgeMap(items) {
    const cold = items.filter(f => f.place !== 'pantry'), by = {}, loose = [];
    for (const f of cold) { const z = zoneOf(f); if (z) (by[z] = by[z] || []).push(f); else loose.push(f); }
    const chip = f => { const st = freshState(f); return `<button class="fchip ${st.cls}" draggable="true" data-food="${f.id}" data-act="edit-food" data-id="${f.id}" title="${esc(f.name)} · ${esc(st.label)}${fmtQty(f) ? ' · ' + esc(fmtQty(f)) + ' left' : ''}"><b>${esc(f.name)}</b><small>${esc(st.label)}</small></button>`; };
    const zone = (id, cls = '') => { const z = ZONES.find(x => x[0] === id), xs = (by[id] || []).sort(sortFood); return `<div class="fzone ${cls}" data-zone="${id}"><span class="zl">${esc(z[1])}${xs.length ? ` <i>${xs.length}</i>` : ''}</span><div class="zc">${xs.map(chip).join('')}</div></div>`; };
    const urgent = cold.filter(f => { const n = daysLeft(f); return n != null && n <= 3; }).length;
    return `<section class="panel fmap-panel">${panelHead('fridge', 'Fridge map', `<span class="count">${cold.length - loose.length} placed${urgent ? ` · ${urgent} to use soon` : ''}</span>`, 'accent')}
      <div class="fmap-wrap">
        <div class="fmap" aria-label="Your fridge. Drag food onto a shelf to move it.">
          <div class="fbody">
            <div class="fsec freezer"><div class="fcap">Freezer</div>${zone('fz-shelf', 'tall')}</div>
            <div class="fsec fridge"><div class="fcap">Fridge</div>${zone('top')}${zone('mid')}${zone('bot')}<div class="crisp">${zone('crisp-l', 'drawer')}${zone('crisp-r', 'drawer')}</div></div>
          </div>
          <div class="fdoors">
            <div class="fdoor freezer">${zone('fz-door', 'bin')}</div>
            <div class="fdoor fridge">${zone('door-top', 'bin')}${zone('door-mid', 'bin')}${zone('door-bot', 'bin')}</div>
          </div>
        </div>
        <div class="floose fzone" data-zone="">
          <div class="kicker">Not placed yet</div>
          <div class="zc">${loose.sort(sortFood).map(chip).join('') || '<span class="muted" style="font-size:13px">Everything has a spot.</span>'}</div>
          <div class="legend" style="margin-top:14px"><span><i class="dotc" style="background:var(--bad)"></i>Use now</span><span><i class="dotc" style="background:var(--warn)"></i>1 to 3 days</span><span><i class="dotc" style="background:var(--accent)"></i>This week</span><span><i class="dotc" style="background:var(--good)"></i>Fine</span></div>
          <div class="note">Drag food onto a shelf, drawer or door bin to say where it is. Tap it to edit.</div>
        </div>
      </div>
    </section>`;
  }
  function moveToZone(id, zid) {
    const f = get('food', id); if (!f) return;
    if (!zid) { if (!f.spot) return; put('food', { ...f, spot: '' }); return toast(`${f.name}: no spot`, () => put('food', f)); }
    const z = ZONES.find(x => x[0] === zid); if (!z || (f.spot === z[1] && f.place === z[2])) return;
    put('food', { ...f, spot: z[1], place: z[2] });
    toast(`Moved ${f.name} to ${z[1].toLowerCase()}`, () => put('food', f));
  }
  document.addEventListener('dragstart', ev => { const c = ev.target.closest && ev.target.closest('.fchip'); if (!c) return; ev.dataTransfer.setData('text/meadow-food', c.dataset.food); ev.dataTransfer.effectAllowed = 'move'; c.classList.add('dragging'); });
  document.addEventListener('dragend', ev => { document.querySelectorAll('.fchip.dragging, .fzone.over').forEach(e => e.classList.remove('dragging', 'over')); });
  document.addEventListener('dragover', ev => { const z = ev.target.closest && ev.target.closest('.fzone'); if (!z || !ev.dataTransfer.types.includes('text/meadow-food')) return; ev.preventDefault(); document.querySelectorAll('.fzone.over').forEach(e => e !== z && e.classList.remove('over')); z.classList.add('over'); });
  document.addEventListener('drop', ev => { const z = ev.target.closest && ev.target.closest('.fzone'); if (!z) return; const id = ev.dataTransfer.getData('text/meadow-food'); if (!id) return; ev.preventDefault(); z.classList.remove('over'); moveToZone(id, z.dataset.zone); });

  // ---------- Game nights ----------
  function viewGames() {
    const d = dice(), L = S.links.dice;
    if (!d) return `<div class="panel"><div class="empty">Waiting for Dice and Luck. Start it on your PC and this fills in by itself.</div>${openLink(appUrl('dice'), 'Open Dice and Luck')}</div>`;
    const shown = new Set(visibleCamps().map(c => c.id));
    const camps = [...d.camps].sort((a, b) => (shown.has(b.id) - shown.has(a.id)) || (a.next ? a.next.date : '9999').localeCompare(b.next ? b.next.date : '9999'));
    return `${staleNote(L, 'Dice and Luck')}
      <section class="panel">${panelHead('dice', 'Campaigns', openLink(appUrl('dice'), 'Dice and Luck'), 'game')}
        ${camps.map((c, i) => `<div class="line ${i ? '' : 'first'}"><span class="lic game">${ic(c.next ? 'cal' : 'dice', 's')}</span><div class="lt"><b>${esc(c.name)}</b><span>${c.next ? `Next: ${dayLabel(c.next.date)}${c.next.time ? ' · ' + esc(timeLabel(c.next.time)) : ''}` : 'No session date set'} · ${c.players} player${c.players === 1 ? '' : 's'}${c.system ? ' · ' + esc(c.system.toUpperCase()) : ''}</span></div>${c.activeJobs ? `<span class="tag">${c.activeJobs} jobs</span>` : ''}${shown.has(c.id) ? '' : '<span class="tag">Hidden</span>'}</div>`).join('')}
        <div class="note">Choose which campaigns show on Home in Settings. Session dates come from Dice and Luck.</div>
      </section>`;
  }

  // ---------- Connections ----------
  function appStatus(L, name, short) {
    if (!L) return '<span class="status wait">Checking…</span>';
    if (L.ok) return `<span class="status ok">${short ? 'Connected' : `Connected · ${ago(L.at)}`}</span>`;
    if (L.error === 'needs-update') return `<span class="status">Needs update</span>`;
    return `<span class="status">Not running${L.at && !short ? ` · last seen ${ago(L.at)}` : ''}</span>`;
  }
  function feedStatus(f) {
    const C = S.cals[f.id];
    if (!C || C.url !== f.url) return '<span class="status wait">Loading…</span>';
    const n = (C.events || []).filter(e => (e.endDate || e.date) >= today()).length;
    if (C.ok) return `<span class="status ok">${n} upcoming · ${ago(C.at)}</span>`;
    const why = { 'not-found': 'link not found', 'not-a-calendar': 'that link isn\'t a calendar', 'bad-link': 'that doesn\'t look like a link', offline: 'no internet on your PC', 'too-big': 'calendar too large' }[C.error] || C.error;
    return `<span class="status">Couldn't load: ${esc(why)}${C.at ? ` · last copy ${ago(C.at)}` : ''}</span>`;
  }
  function viewConnections() {
    const feedRows = feeds().map((f, i) => `<div class="line ${i ? '' : 'first'}"><span class="lic" style="color:${esc(f.color)};background:color-mix(in srgb, ${esc(f.color)} 14%, transparent)">${ic('cal', 's')}</span><div class="lt" data-act="edit-feed" data-id="${f.id}" role="button" tabindex="0" style="cursor:pointer"><b>${esc(f.name || S.cals[f.id]?.calName || 'Calendar')}</b>${feedStatus(f)}</div><button class="switch ${f.on !== false ? 'on' : ''}" data-act="toggle-feed" data-id="${f.id}" role="switch" aria-checked="${f.on !== false}" aria-label="Show ${esc(f.name)}"></button></div>`).join('');
    const appRows = customApps().map(a => `<div class="line"><span class="lic" style="color:${esc(a.color)};background:color-mix(in srgb, ${esc(a.color)} 14%, transparent)">${ic(a.icon || 'bulb', 's')}</span><div class="lt" data-act="edit-app" data-id="${a.id}" role="button" tabindex="0" style="cursor:pointer"><b>${esc(a.name)}</b>${appStatus((S.links.apps || {})[a.id], a.name)}${(() => { const st = (S.links.apps || {})[a.id]?.data?.stats; return Array.isArray(st) && st.length ? `<span>${st.slice(0, 3).map(x => `${esc(x.label)}: ${esc(x.value)}`).join(' · ')}</span>` : ''; })()}</div>${openLink(appUrl(a))}</div>`).join('');
    return `<div class="cols">
      <section class="panel">
        ${panelHead('link', 'Apps on your PC', `<button class="linkbtn" data-act="check-apps">${ic('sync', 's')}Check now</button>`, 'accent')}
        <div class="line first"><span class="lic pay">${ic('wallet', 's')}</span><div class="lt"><b>Money Quest</b>${appStatus(S.links.money, 'Money Quest')}</div>${openLink(appUrl('money'))}</div>
        <div class="line"><span class="lic game">${ic('dice', 's')}</span><div class="lt"><b>Dice and Luck</b>${appStatus(S.links.dice, 'Dice and Luck')}</div>${openLink(appUrl('dice'))}</div>
        ${appRows}
        <div class="btnrow"><button class="btn" data-act="new-app">${ic('plus', 's')}Add another app</button></div>
        <div class="note">Each app keeps running on its own server on your PC. Meadow finds them by itself, checks every minute and only reads from them. If one is closed, you see its last numbers until it's back.</div>
      </section>
      <section class="panel">
        ${panelHead('cal', 'Calendars', '', 'accent')}
        ${feedRows || '<div class="empty">Add a school, iPhone or work calendar with its share link. Its events show up next to yours.</div>'}
        <div class="btnrow"><button class="btn" data-act="new-feed">${ic('plus', 's')}Add a calendar</button></div>
      </section></div>`;
  }

  // ---------- Settings ----------
  let settingsAcctAsked = false;
  function viewSettings() {
    const s = settings();
    const sw = (key, on, label, hint) => `<div class="toggle"><span>${label}${hint ? `<small>${hint}</small>` : ''}</span><button class="switch ${on ? 'on' : ''}" data-act="toggle-set" data-id="${key}" role="switch" aria-checked="${!!on}" aria-label="${label}"></button></div>`;
    const mode = ['light', 'dark', 'auto'].includes(s.theme) ? s.theme : themeMode();
    const ls = lists().map(l => `<div class="listrow"><span class="em" style="color:${esc(l.color)};background:color-mix(in srgb, ${esc(l.color)} 14%, transparent)">${ic(l.icon, 'm')}</span><span class="nm">${esc(l.name)}</span><button class="textbtn" data-act="edit-list" data-id="${l.id}">Edit</button></div>`).join('');
    const d = dice(), hidden = s.hiddenCamps;
    const campRows = d ? d.camps.map(c => { const on = hidden ? !hidden.includes(c.id) : !!(c.next || c.players >= 2); return sw('camp:' + c.id, on, esc(c.name), `${c.players} player${c.players === 1 ? '' : 's'}${c.next ? ' · next ' + dayLabel(c.next.date) : ''}`); }).join('') : '';
    const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
    const recs = all('done'), ws = weekStart(today());
    const weeks = [...Array(8)].map((_, i) => { const a = addDays(ws, -7 * (7 - i)), b = addDays(a, 6); return { a, n: recs.filter(r => r.day >= a && r.day <= b).length }; });
    const max = Math.max(1, ...weeks.map(w => w.n));
    if (!settingsAcctAsked) { settingsAcctAsked = true; loadAcct(); }
    return `<div class="cols"><div>
      ${peoplePanel()}
      <section class="panel">${panelHead('user', 'You')}
        <div class="field" style="margin:0"><label for="setname">Your name (for the greeting)</label><input id="setname" class="inp" data-set="name" value="${esc(s.name)}" placeholder="Your name" autocomplete="given-name"></div>
      </section>
      <section class="panel">${panelHead('palette', 'Appearance')}
        <div class="seg" role="group" aria-label="Appearance">${[['light', 'Light'], ['dark', 'Dark'], ['auto', 'Match phone']].map(([v, n]) => `<button type="button" data-act="theme" data-id="${v}" class="${mode === v ? 'on' : ''}">${n}</button>`).join('')}</div>
      </section>
      <section class="panel">${panelHead('eye', 'Show on Home')}
        ${sw('showMoney', s.showMoney !== false, 'Money', 'Safe to spend, bills and paydays')}
        ${sw('hideAmounts', s.hideAmounts, 'Hide amounts', 'Shows ••• instead of numbers, for when others can see your screen')}
        ${sw('showGames', s.showGames !== false, 'Game nights', 'Next sessions from Dice and Luck')}
      </section>
      ${d && s.showGames !== false ? `<section class="panel">${panelHead('dice', 'Campaigns to show', '', 'game')}${campRows.replace('class="toggle"', 'class="toggle first"')}</section>` : ''}
      <section class="panel">${panelHead('list', 'Areas', '<span class="count">Group your tasks and projects</span>')}${ls}<div class="btnrow"><button class="btn" data-act="new-list">${ic('plus', 's')}New area</button></div></section>
      </div><div>
      <section class="panel">${panelHead('sparkle', 'Extras')}
        ${sw('cozy', s.cozy, 'Garden and companion', 'A small meadow on Home where a flower grows for each finished task')}
        ${s.cozy ? `<div class="field" style="margin:4px 0 12px"><label for="setbuddy">Companion's name</label><input id="setbuddy" class="inp" data-set="buddy" value="${esc(s.buddy)}" placeholder="Pip"></div>` : ''}
        ${sw('sound', s.sound, 'Sounds', 'A soft chime when you finish a task')}
      </section>
      <section class="panel">${panelHead('chart', 'Finished tasks')}
        <div class="muted" style="font-size:14px">${recs.length} finished so far · ${streak()}-day streak</div>
        <div class="bars" role="img" aria-label="Tasks finished per week, last 8 weeks">${weeks.map((w, i) => `<div class="${i === 7 ? 'cur' : ''}" style="height:${Math.round(w.n / max * 100)}%"><span>${w.n || ''}</span></div>`).join('')}</div>
        <div class="barlbl" aria-hidden="true">${weeks.map((w, i) => `<span>${i === 7 ? 'Now' : `${pd(w.a).getMonth() + 1}/${pd(w.a).getDate()}`}</span>`).join('')}</div>
      </section>
      ${standalone ? '' : `<section class="panel help">${panelHead('phone', 'Put Meadow on your iPhone')}<ol>
        <li>Make sure Tailscale is on, then open this page in <b>Safari</b>.</li>
        <li>Tap the <b>Share</b> button (the square with an arrow).</li>
        <li>Tap <b>Add to Home Screen</b>, then <b>Add</b>.</li>
      </ol><div class="note">It opens like a normal app and keeps working without signal. Changes sync when your PC is reachable.</div></section>`}
      <section class="panel">${panelHead('cloud', 'Sync and backup')}
        <div class="muted" style="font-size:14px">${syncState === 'offline' ? 'Can\'t reach your PC right now. Everything is saved on this device and will sync later.' : 'Connected to your PC.'}${S.outbox.length ? ` ${S.outbox.length} change${S.outbox.length > 1 ? 's' : ''} waiting.` : ''}</div>
        <div class="btnrow"><button class="btn" data-act="sync-now">${ic('sync', 's')}Sync now</button><a class="btn" href="/api/export" download>${ic('download', 's')}Backup</a></div>
      </section>
      <div class="muted" style="text-align:center;font-size:12.5px;padding:14px 0 20px">Meadow · version 5.4</div>
      </div></div>`;
  }

  // ---------- More (phones) ----------
  function viewMore() {
    const m = money(), d = dice(), t = today(), act = projects().filter(p => p.status === 'active').length;
    const nextG = d ? visibleCamps().filter(c => c.next && c.next.date >= t).sort((a, b) => a.next.date.localeCompare(b.next.date))[0] : null;
    const conn = [S.links.money, S.links.dice].filter(L => L && L.ok).length + customApps().filter(a => (S.links.apps || {})[a.id]?.ok).length;
    const rows = [
      ['projects', 'folder', 'accent', 'Projects', act ? `${act} in progress` : 'House projects, school and more'],
      ['money', 'wallet', 'pay', 'Money', m ? `${fmtMoney(m.safeToSpend, m.currency)} safe to spend` : 'From Money Quest'],
      ['debts', 'receipt', 'bill', 'Debts', openDebts().length ? `${fmtMoney(Math.round(openDebts().reduce((a, d) => a + +d.balance, 0)), cur())} owed · ${openDebts().length} debt${openDebts().length === 1 ? '' : 's'}` : 'Track debts and plan the payoff'],
      ['kitchen', 'fridge', 'accent', 'Kitchen', food().length ? `${food().length} items${useSoon().length ? ` · ${useSoon().length} to use soon` : ''}` : 'Fridge, expiry dates and recipes'],
      ['meals', 'flame', 'bill', 'Meals', dayTotals(t).n ? `${Math.round(dayTotals(t).kcal)} of ${kcalGoal()} kcal today` : 'Calories and what you ate'],
      ['games', 'dice', 'game', 'Game nights', nextG ? `Next: ${nextG.name}, ${dayLabel(nextG.next.date)}` : 'From Dice and Luck'],
      ['connections', 'link', 'accent', 'Connections', `${conn} app${conn === 1 ? '' : 's'} connected · ${feeds().length} calendar${feeds().length === 1 ? '' : 's'}`],
      ['settings', 'gear', '', 'Settings', 'Appearance, areas, backup'],
    ];
    return `<section class="panel menu">${rows.map(([id, icon, cls, name, sub], i) => `<button class="line ${i ? '' : 'first'}" data-tab="${id}"><span class="lic ${cls}">${ic(icon, 'm')}</span><div class="lt"><b>${name}</b><span>${esc(sub)}</span></div><span class="chev">${ic('right', 's')}</span></button>`).join('')}</section>`;
  }

  // ---------- sheets (editors) ----------
  let sheetState = null, lastFocus = null;
  function openSheet(html, state) {
    if (window.MeadowScan) MeadowScan.stop();
    sheetState = state || {};
    lastFocus = document.activeElement;
    $('#sheet .panel-s').innerHTML = `<div class="grab" aria-hidden="true"></div>${html}`;
    $('#sheet').hidden = false;
    document.body.style.overflow = 'hidden';
  }
  function closeSheet() { if (window.MeadowScan) MeadowScan.stop(); $('#sheet').hidden = true; sheetState = null; document.body.style.overflow = ''; if (lastFocus && lastFocus.focus) try { lastFocus.focus(); } catch {} }

  function taskSheet(t, isNew) {
    const ls = lists();
    const cl = t.checklist || [];
    const quick = [['Today', today()], ['Tomorrow', addDays(today(), 1)], ['Next week', addDays(today(), 7)], ['No date', '']];
    openSheet(`
      <h3>${isNew ? 'New task' : 'Edit task'}</h3>
      <div class="field"><label for="f-title">Task</label><input id="f-title" class="inp big" name="title" value="${esc(t.title)}" placeholder="What needs doing?" autocomplete="off"></div>
      <div class="two"><div class="field"><label for="f-list">Area</label><select id="f-list" class="inp" name="list">${ls.map(l => `<option value="${l.id}" ${l.id === (t.list || 'inbox') ? 'selected' : ''}>${esc(l.name)}</option>`).join('')}</select></div>
      <div class="field"><label for="f-proj">Project</label><select id="f-proj" class="inp" name="project"><option value="">None</option>${projects().filter(p => p.status !== 'done' || p.id === t.project).map(p => `<option value="${p.id}" ${p.id === t.project ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></div></div>
      <div class="field"><label for="f-due">When</label>
        <div class="two"><input id="f-due" class="inp" type="date" name="due" value="${esc(t.due)}" aria-label="Date"><input class="inp" type="time" name="time" value="${esc(t.time)}" aria-label="Time (optional)"></div>
        <div class="minichips">${quick.map(([n, v]) => `<button type="button" data-act="due" data-id="${v}" class="${t.due === v ? 'on' : ''}">${n}</button>`).join('')}</div>
      </div>
      <div class="field"><label for="f-rep">Repeat</label><select id="f-rep" class="inp" name="repeat">${REPEATS.map(([v, n]) => `<option value="${v}" ${v === (t.repeat || '') ? 'selected' : ''}>${n}</option>`).join('')}</select></div>
      <div class="field"><span class="lbl">Priority</span><div class="seg" data-seg="priority" role="group" aria-label="Priority">${[['low', 'Low'], ['normal', 'Normal'], ['high', 'Important']].map(([v, n]) => `<button type="button" data-v="${v}" class="${(t.priority || 'normal') === v ? 'on' : ''}">${n}</button>`).join('')}</div></div>
      <div class="field"><span class="lbl">Checklist</span><div id="cl">${cl.map(c => clRow(c)).join('')}</div>
        <div class="cl"><span class="check" style="opacity:.35" aria-hidden="true"></span><input type="text" id="clnew" placeholder="Add a step" enterkeyhint="done" aria-label="Add a checklist step"></div></div>
      <div class="field"><label for="f-notes">Notes</label><textarea id="f-notes" class="inp" name="notes" placeholder="Anything to remember">${esc(t.notes)}</textarea></div>
      <div class="btnrow">${isNew ? '' : '<button class="btn danger" data-act="delete-task">Delete</button>'}<button class="btn" data-act="close">Cancel</button><button class="btn solid" data-act="save-task">Save</button></div>
    `, { kind: 'task', task: JSON.parse(JSON.stringify(t)), isNew });
    if (isNew) setTimeout(() => $('#sheet [name=title]').focus(), 80);
  }
  const clRow = c => `<div class="cl ${c.done ? 'done' : ''}" data-cid="${c.id}"><button type="button" class="check" data-act="cl-toggle" aria-label="Toggle step"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 12.5l4 4 8-9" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"/></svg></button><input type="text" value="${esc(c.text)}" aria-label="Step"><button type="button" class="rm" data-act="cl-del" aria-label="Remove step">${ic('x', 's')}</button></div>`;
  function readChecklist() {
    return [...document.querySelectorAll('#cl .cl')].map(r => ({ id: r.dataset.cid, text: r.querySelector('input').value.trim(), done: r.classList.contains('done') })).filter(c => c.text);
  }
  function saveTaskSheet() {
    const p = $('#sheet .panel-s'), t = sheetState.task;
    t.title = p.querySelector('[name=title]').value.trim();
    if (!t.title) { p.querySelector('[name=title]').focus(); return; }
    t.list = p.querySelector('[name=list]').value;
    t.project = p.querySelector('[name=project]').value;
    t.due = p.querySelector('[name=due]').value;
    t.time = p.querySelector('[name=time]').value;
    t.repeat = p.querySelector('[name=repeat]').value;
    if (t.repeat && !t.due) t.due = today();
    t.priority = p.querySelector('[data-seg=priority] .on')?.dataset.v || 'normal';
    t.notes = p.querySelector('[name=notes]').value;
    const extra = $('#clnew').value.trim();
    t.checklist = readChecklist();
    if (extra) t.checklist.push({ id: uid(), text: extra, done: false });
    const wasNew = sheetState.isNew;
    put('tasks', t);
    closeSheet();
    toast(wasNew ? 'Task added' : 'Saved');
  }

  function eventSheet(e, isNew, day) {
    openSheet(`
      <h3>${isNew ? 'New event' : 'Edit event'}</h3>
      <div class="field"><label for="e-title">Event</label><input id="e-title" class="inp big" name="title" value="${esc(e.title)}" placeholder="What's happening?" autocomplete="off"></div>
      <div class="toggle">All day<button type="button" class="switch ${e.allDay ? 'on' : ''}" data-act="allday" role="switch" aria-checked="${!!e.allDay}" aria-label="All day"></button></div>
      <div class="field" style="margin-top:12px"><label for="e-date">Date</label><input id="e-date" class="inp" type="date" name="date" value="${esc(e.date)}"></div>
      <div class="field" id="times" ${e.allDay ? 'hidden' : ''}><div class="two"><div><label class="lbl" for="e-start">Starts</label><input id="e-start" class="inp" type="time" name="start" value="${esc(e.start)}"></div><div><label class="lbl" for="e-end">Ends</label><input id="e-end" class="inp" type="time" name="end" value="${esc(e.end)}"></div></div></div>
      <div class="field"><label for="e-rep">Repeat</label><select id="e-rep" class="inp" name="repeat">${REPEATS.map(([v, n]) => `<option value="${v}" ${v === (e.repeat || '') ? 'selected' : ''}>${n}</option>`).join('')}</select></div>
      <div class="field" id="untilf" ${e.repeat ? '' : 'hidden'}><label for="e-until">Repeat until (optional)</label><input id="e-until" class="inp" type="date" name="until" value="${esc(e.until)}"></div>
      <div class="field"><span class="lbl">Colour</span><div class="swatches" role="group" aria-label="Colour">${COLORS.map((c, i) => `<button type="button" data-act="color" data-id="${c}" class="${(e.color || COLORS[1]) === c ? 'on' : ''}" style="background:${c}" aria-label="Colour ${i + 1}"></button>`).join('')}</div></div>
      <div class="field"><label for="e-loc">Where</label><input id="e-loc" class="inp" name="location" value="${esc(e.location)}" placeholder="Optional"></div>
      <div class="field"><label for="e-notes">Notes</label><textarea id="e-notes" class="inp" name="notes" placeholder="Optional">${esc(e.notes)}</textarea></div>
      <div class="btnrow">${isNew ? '' : '<button class="btn danger" data-act="delete-event">Delete</button>'}<button class="btn" data-act="close">Cancel</button><button class="btn solid" data-act="save-event">Save</button></div>
    `, { kind: 'event', ev: JSON.parse(JSON.stringify(e)), isNew, day });
    if (isNew) setTimeout(() => $('#sheet [name=title]').focus(), 80);
  }
  function saveEventSheet() {
    const p = $('#sheet .panel-s'), e = sheetState.ev;
    e.title = p.querySelector('[name=title]').value.trim();
    if (!e.title) { p.querySelector('[name=title]').focus(); return; }
    e.date = p.querySelector('[name=date]').value || today();
    e.allDay = p.querySelector('[data-act=allday]').classList.contains('on');
    e.start = e.allDay ? '' : p.querySelector('[name=start]').value;
    e.end = e.allDay ? '' : p.querySelector('[name=end]').value;
    e.repeat = p.querySelector('[name=repeat]').value;
    e.until = e.repeat ? p.querySelector('[name=until]').value : '';
    e.location = p.querySelector('[name=location]').value.trim();
    e.notes = p.querySelector('[name=notes]').value;
    e.color = p.querySelector('.swatches .on')?.dataset.id || COLORS[1];
    if (!e.allDay && !e.start) e.allDay = true;
    put('events', e);
    closeSheet(); toast('Saved to your calendar');
  }

  function listSheet(l, isNew) {
    openSheet(`
      <h3>${isNew ? 'New list' : 'Edit list'}</h3>
      <div class="field"><label for="l-name">Name</label><input id="l-name" class="inp big" name="name" value="${esc(l.name)}" placeholder="List name"></div>
      <div class="field"><span class="lbl">Icon</span><div class="minichips icons" data-pick="icon" role="group" aria-label="Icon">${LIST_ICONS.map(n => `<button type="button" class="${l.icon === n ? 'on' : ''}" data-v="${n}" aria-label="${n}">${ic(n)}</button>`).join('')}</div></div>
      <div class="field"><span class="lbl">Colour</span><div class="swatches" role="group" aria-label="Colour">${COLORS.map((c, i) => `<button type="button" data-act="color" data-id="${c}" class="${l.color === c ? 'on' : ''}" style="background:${c}" aria-label="Colour ${i + 1}"></button>`).join('')}</div></div>
      <div class="btnrow">${isNew || l.id === 'inbox' ? '' : '<button class="btn danger" data-act="delete-list">Delete</button>'}<button class="btn" data-act="close">Cancel</button><button class="btn solid" data-act="save-list">Save</button></div>
    `, { kind: 'list', list: JSON.parse(JSON.stringify(l)), isNew });
  }

  // a calendar you follow by link (school, iCloud, Google, Outlook)
  function feedSheet(f, isNew) {
    openSheet(`
      <h3>${isNew ? 'Add a calendar' : 'Edit calendar'}</h3>
      <div class="field"><label for="c-name">Name</label><input id="c-name" class="inp big" name="name" value="${esc(f.name)}" placeholder="e.g. School, Family, Work" autocomplete="off"></div>
      <div class="field"><label for="c-url">Calendar link</label><input id="c-url" class="inp" name="url" type="url" inputmode="url" value="${esc(f.url)}" placeholder="webcal://… or https://….ics" autocomplete="off" autocapitalize="off" spellcheck="false"></div>
      <div class="field"><span class="lbl">Colour</span><div class="swatches" role="group" aria-label="Colour">${COLORS.map((c, i) => `<button type="button" data-act="color" data-id="${c}" class="${f.color === c ? 'on' : ''}" style="background:${c}" aria-label="Colour ${i + 1}"></button>`).join('')}</div></div>
      <details class="note" style="margin:0 0 16px"><summary style="font-weight:700;cursor:pointer;min-height:32px">Where do I find the link?</summary>
        <p><b>iPhone / iCloud:</b> Calendar app, tap Calendars, tap ⓘ next to the calendar, turn on Public Calendar, then Share Link and Copy.</p>
        <p><b>School portal (Canvas, Blackboard, Outlook):</b> look for “Calendar feed”, “Subscribe” or “Publish calendar” and copy the ICS link.</p>
        <p><b>Google Calendar:</b> on a computer, Settings, pick the calendar, then copy “Secret address in iCal format”.</p>
        <p>Your PC checks it every 30 minutes. Meadow only reads it and never changes it.</p>
      </details>
      <div class="btnrow">${isNew ? '' : '<button class="btn danger" data-act="delete-feed">Remove</button>'}<button class="btn" data-act="close">Cancel</button><button class="btn solid" data-act="save-feed">${isNew ? 'Add' : 'Save'}</button></div>
    `, { kind: 'feed', feed: JSON.parse(JSON.stringify(f)), isNew });
    if (isNew) setTimeout(() => $('#sheet [name=name]').focus(), 80);
  }
  // another app running on your PC, on its own port
  function appSheet(a, isNew) {
    openSheet(`
      <h3>${isNew ? 'Add an app' : 'Edit app'}</h3>
      <div class="field"><label for="a-name">Name</label><input id="a-name" class="inp big" name="name" value="${esc(a.name)}" placeholder="e.g. Recipe box" autocomplete="off"></div>
      <div class="two">
        <div class="field"><label for="a-port">Port on your PC</label><input id="a-port" class="inp" name="port" inputmode="numeric" value="${esc(a.port)}" placeholder="3300"></div>
        <div class="field"><label for="a-ts">Tailscale port</label><input id="a-ts" class="inp" name="tsPort" inputmode="numeric" value="${esc(a.tsPort || '')}" placeholder="Optional"></div>
      </div>
      <div class="field"><span class="lbl">Icon</span><div class="minichips icons" data-pick="icon" role="group" aria-label="Icon">${LIST_ICONS.map(n => `<button type="button" class="${a.icon === n ? 'on' : ''}" data-v="${n}" aria-label="${n}">${ic(n)}</button>`).join('')}</div></div>
      <div class="field"><span class="lbl">Colour</span><div class="swatches" role="group" aria-label="Colour">${COLORS.map((c, i) => `<button type="button" data-act="color" data-id="${c}" class="${a.color === c ? 'on' : ''}" style="background:${c}" aria-label="Colour ${i + 1}"></button>`).join('')}</div></div>
      <div class="note" style="margin:0 0 16px">The port is the number in the app's address, like <b>3300</b> in localhost:3300. Meadow shows whether it's running and gives you a button to open it. If the app shares a summary (see the README), its numbers and dates show up too.</div>
      <div class="btnrow">${isNew ? '' : '<button class="btn danger" data-act="delete-app">Remove</button>'}<button class="btn" data-act="close">Cancel</button><button class="btn solid" data-act="save-app">${isNew ? 'Add' : 'Save'}</button></div>
    `, { kind: 'app', app: JSON.parse(JSON.stringify(a)), isNew });
  }

  function projectSheet(pr, isNew) {
    openSheet(`
      <h3>${isNew ? 'New project' : 'Edit project'}</h3>
      <div class="field"><label for="p-name">Name</label><input id="p-name" class="inp big" name="name" value="${esc(pr.name)}" placeholder="e.g. Paint the bedroom" autocomplete="off"></div>
      <div class="two"><div class="field"><label for="p-area">Area</label><select id="p-area" class="inp" name="area">${lists().map(l => `<option value="${l.id}" ${l.id === pr.area ? 'selected' : ''}>${esc(l.name)}</option>`).join('')}</select></div>
      <div class="field"><label for="p-target">Finish by</label><input id="p-target" class="inp" type="date" name="target" value="${esc(pr.target)}"></div></div>
      <div class="field"><span class="lbl">Status</span><div class="seg" data-seg="status" role="group" aria-label="Status">${STATUSES.map(([v, n]) => `<button type="button" data-v="${v}" class="${(pr.status || 'planned') === v ? 'on' : ''}">${n}</button>`).join('')}</div></div>
      <div class="field"><label for="p-notes">Notes</label><textarea id="p-notes" class="inp" name="notes" placeholder="Measurements, links, budget, anything useful">${esc(pr.notes)}</textarea></div>
      <div class="btnrow">${isNew ? '' : '<button class="btn danger" data-act="delete-project">Delete</button>'}<button class="btn" data-act="close">Cancel</button><button class="btn solid" data-act="save-project">${isNew ? 'Create' : 'Save'}</button></div>
    `, { kind: 'project', proj: JSON.parse(JSON.stringify(pr)), isNew });
    if (isNew) setTimeout(() => $('#sheet [name=name]').focus(), 80);
  }

  function debtSheet(d, isNew) {
    openSheet(`
      <h3>${isNew ? 'New debt' : 'Edit debt'}</h3>
      <div class="field"><label for="d-name">Name</label><input id="d-name" class="inp big" name="name" value="${esc(d.name)}" placeholder="e.g. Visa, car loan, Alex" autocomplete="off"></div>
      <div class="field"><label for="d-kind">Type</label><select id="d-kind" class="inp" name="kind">${DEBT_KINDS.map(([v, n]) => `<option value="${v}" ${v === d.kind ? 'selected' : ''}>${n}</option>`).join('')}</select></div>
      <div class="two"><div class="field"><label for="d-bal">Balance owed now</label><input id="d-bal" class="inp num" name="balance" inputmode="decimal" value="${d.balance === '' || d.balance == null ? '' : +d.balance}" placeholder="0.00"></div>
      <div class="field"><label for="d-start">Original amount <small class="muted">(optional)</small></label><input id="d-start" class="inp num" name="start" inputmode="decimal" value="${d.start ? +d.start : ''}" placeholder="for progress"></div></div>
      <div class="two"><div class="field"><label for="d-apr">Interest rate (APR %)</label><input id="d-apr" class="inp num" name="apr" inputmode="decimal" value="${d.apr ? +d.apr : ''}" placeholder="0 if none"></div>
      <div class="field"><label for="d-min">Minimum payment / month</label><input id="d-min" class="inp num" name="min" inputmode="decimal" value="${d.min ? +d.min : ''}" placeholder="0.00"></div></div>
      <div class="field"><label for="d-due">Payment due on day of the month</label><input id="d-due" class="inp num" name="dueDay" inputmode="numeric" value="${d.dueDay || ''}" placeholder="e.g. 15 (leave empty if none)"></div>
      <div class="field"><label for="d-notes">Notes</label><textarea id="d-notes" class="inp" name="notes" placeholder="Account, who to pay, promo rate end date">${esc(d.notes)}</textarea></div>
      <div class="btnrow">${isNew ? '' : '<button class="btn danger" data-act="delete-debt">Delete</button>'}<button class="btn" data-act="close">Cancel</button><button class="btn solid" data-act="save-debt">${isNew ? 'Add debt' : 'Save'}</button></div>
    `, { kind: 'debt', debt: JSON.parse(JSON.stringify(d)), isNew });
    if (isNew) setTimeout(() => $('#sheet [name=name]').focus(), 80);
  }
  function paySheet(d) {
    openSheet(`
      <h3>Payment on ${esc(d.name)}</h3>
      <p class="muted" style="margin:-8px 0 14px">Owed now: <b class="num" style="color:var(--ink)">${fmtMoney(+d.balance, cur())}</b></p>
      <div class="two"><div class="field"><label for="pay-amt">Amount</label><input id="pay-amt" class="inp big num" name="amount" inputmode="decimal" value="${d.min ? Math.min(+d.min, +d.balance) : ''}" placeholder="0.00"></div>
      <div class="field"><label for="pay-date">Date</label><input id="pay-date" class="inp" type="date" name="date" value="${today()}"></div></div>
      <div class="minichips" style="margin:-6px 0 14px">${d.min ? `<button type="button" data-act="pay-fill" data-id="${+d.min}">Minimum</button>` : ''}<button type="button" data-act="pay-fill" data-id="${+d.balance}">Pay it all</button></div>
      <div class="field"><label for="pay-note">Note <small class="muted">(optional)</small></label><input id="pay-note" class="inp" name="note" autocomplete="off"></div>
      <div class="btnrow"><button class="btn" data-act="close">Cancel</button><button class="btn solid" data-act="save-pay">Log payment</button></div>
    `, { kind: 'pay', debt: d.id });
    setTimeout(() => $('#sheet [name=amount]').select(), 80);
  }
  function foodSheet(f, isNew, scan) {
    const chips = [[3, '3 days'], [7, '1 week'], [14, '2 weeks'], [30, '1 month'], [90, '3 months']];
    const twins = f.barcode ? sameCode(f.barcode).filter(x => x.id !== f.id).sort(sortFood) : [];
    const spots = [...new Set([...ZONES.map(z => z[1]), 'Pantry shelf', ...food().map(x => x.spot).filter(Boolean)])].slice(0, 16);
    openSheet(`
      <h3>${isNew ? (scan ? 'Scanned in' : 'Add food') : 'Edit food'}</h3>
      ${scan ? productNote(scan) : ''}
      ${twins.length ? `<p class="note" style="margin:-4px 0 12px">You already have ${twins.length} of these. The first one expires ${esc(dayLabel(twins[0].expires).toLowerCase())}, so use that one first.</p>` : ''}
      <div class="field"><label for="f-name">What is it</label><input id="f-name" class="inp big" name="name" value="${esc(f.name)}" placeholder="e.g. Milk, chicken thighs, spinach" autocomplete="off"></div>
      <div class="field"><span class="lbl">Where</span><div class="seg" data-seg="place" role="group" aria-label="Where">${PLACES.map(([v, n]) => `<button type="button" data-v="${v}" class="${(f.place || 'fridge') === v ? 'on' : ''}">${n}</button>`).join('')}</div></div>
      <div class="two"><div class="field"><label for="f-qty">How much is left</label><input id="f-qty" class="inp num" name="qty" inputmode="decimal" value="${f.qty === '' || f.qty == null ? '' : +f.qty}" placeholder="e.g. 2"></div>
      <div class="field"><label for="f-unit">Unit</label><select id="f-unit" class="inp" name="unit">${UNITS.map(u => `<option ${u === (f.unit || 'pcs') ? 'selected' : ''}>${u}</option>`).join('')}</select></div></div>
      <div class="field"><label for="f-exp">Expires ${scan ? '<small class="muted">(check the date on the package)</small>' : ''}</label><input id="f-exp" class="inp" type="date" name="expires" value="${esc(f.expires || '')}">
        <div class="minichips">${chips.map(([d, n]) => `<button type="button" data-act="exp-in" data-id="${d}">${n}</button>`).join('')}<button type="button" data-act="exp-guess">Guess for me</button></div></div>
      <div class="two"><div class="field"><label for="f-bought">Received</label><input id="f-bought" class="inp" type="date" name="bought" value="${esc(f.bought || '')}"></div>
      <div class="field"><label for="f-spot">Shelf or spot</label><input id="f-spot" class="inp" name="spot" list="spots" value="${esc(f.spot || '')}" placeholder="e.g. Door" autocomplete="off"><datalist id="spots">${spots.map(x => `<option value="${esc(x)}">`).join('')}</datalist></div></div>
      <div class="toggle first"><span>Opened<small>Opened things usually go off sooner</small></span><button class="switch ${f.opened ? 'on' : ''}" data-act="sw" id="f-opened" role="switch" aria-checked="${!!f.opened}" aria-label="Opened"></button></div>
      <div class="toggle"><span>Keep in stock<small>When it runs out or gets tossed, “Buy ${esc(f.name || 'it')}” goes on your tasks</small></span><button class="switch ${f.restock ? 'on' : ''}" data-act="sw" id="f-restock" role="switch" aria-checked="${!!f.restock}" aria-label="Keep in stock"></button></div>
      ${f.kcal100 != null && !scan ? `<p class="note">${nutLine(f)}</p>` : ''}
      <div class="field" style="margin-top:12px"><label for="f-notes">Notes</label><input id="f-notes" class="inp" name="notes" value="${esc(f.notes || '')}" autocomplete="off"></div>
      ${f.barcode ? `<p class="note">Barcode <span class="num">${esc(f.barcode)}</span></p>` : ''}
      <div class="btnrow">${isNew ? '' : '<button class="btn danger" data-act="delete-food">Delete</button>'}<button class="btn" data-act="close">Cancel</button>${scan ? '<button class="btn" data-act="save-food-next">Add, scan next</button>' : ''}<button class="btn solid" data-act="save-food">${isNew ? 'Add' : 'Save'}</button></div>
    `, { kind: 'food', food: JSON.parse(JSON.stringify(f)), isNew });
    if (isNew && !f.name) setTimeout(() => $('#sheet [name=name]').focus(), 80);
  }
  function useSheet(f) {
    const q = +f.qty || 0;
    openSheet(`
      <h3>Used some ${esc(f.name)}</h3>
      <p class="muted" style="margin:-8px 0 14px">${q ? `Left now: <b class="num" style="color:var(--ink)">${esc(fmtQty(f))}</b>` : 'How much is left?'}</p>
      <div class="field"><span class="lbl">How much is left now</span><div class="minichips">${[[.75, '¾ left'], [.5, 'Half'], [.25, '¼ left']].map(([x, n]) => `<button type="button" data-act="left-frac" data-id="${x}">${n}</button>`).join('')}</div></div>
      <div class="two"><div class="field"><label for="u-qty">Amount left</label><input id="u-qty" class="inp big num" name="qty" inputmode="decimal" value="${q ? Math.max(0, q - (q >= 2 ? 1 : q / 2)) : ''}"></div>
      <div class="field"><label>Unit</label><div class="inp" style="display:flex;align-items:center;background:var(--surface-2)">${esc(f.unit || 'pcs')}</div></div></div>
      <div class="btnrow"><button class="btn" data-act="meal-from" data-id="${f.id}">${ic('flame', 's')}Log as a meal</button><button class="btn" data-act="close">Cancel</button><button class="btn solid" data-act="save-use">Save</button></div>
    `, { kind: 'use', food: f.id, base: +f.startQty || q });
  }
  function recipeSheet(id) {
    const m = recipeMatches().find(x => x.r.id === id) || { r: RECIPES.find(r => r.id === id) || { ...get('recipes', id), need: (get('recipes', id)?.ingredients || []).map(x => x.toLowerCase()), opt: [] }, used: [], urgent: [], missing: [] };
    const r = m.r, items = food();
    const line = (k, req) => { const f = has(items, k); return `<li class="${f ? 'got' : 'miss'}">${f ? ic('check', 's') : ic('x', 's')}<span>${esc(f ? f.name : ingName(k))}${req ? '' : ' <small>(optional)</small>'}</span>${f && f.expires ? `<small class="${daysLeft(f) <= 3 ? 'late' : ''}">${esc(freshState(f).label.toLowerCase())}</small>` : ''}</li>`; };
    const opt = r.opt.filter(k => has(items, k));
    openSheet(`
      <h3>${esc(r.name)}</h3>
      <p class="muted" style="margin:-8px 0 12px">${r.mins ? `${r.mins} min · ` : ''}${m.missing.length ? `missing ${m.missing.length}` : 'you have everything you need'}</p>
      <ul class="ingr">${r.need.map(k => line(k, true)).join('')}${opt.map(k => line(k, false)).join('')}</ul>
      ${r.opt.filter(k => !has(items, k)).length ? `<p class="note">Also works with: ${esc(r.opt.filter(k => !has(items, k)).map(k => k.replace(/\|/g, ' or ')).join(', '))}</p>` : ''}
      ${r.steps ? `<div class="field" style="margin-top:12px"><span class="lbl">How</span><p style="margin:0;line-height:1.55">${esc(r.steps)}</p></div>` : ''}
      <div class="field" style="margin-top:12px"><span class="lbl">Mood tags <small class="muted">(tap to add or remove, it always keeps one)</small></span><div class="minichips" id="rmoods">${rmoodChips(r)}</div></div>
      <div class="btnrow">${r.mine ? `<button class="btn danger" data-act="delete-recipe" data-id="${r.id}">Delete</button>` : ''}${m.missing.length ? `<button class="btn" data-act="shop-missing" data-id="${r.id}">${ic('cart', 's')}Add missing to shopping</button>` : ''}<button class="btn solid" data-act="close">Close</button></div>
    `, { kind: 'recipe', recipe: r.id, mine: !!get('recipes', r.id) });
  }
  function myRecipeSheet() {
    openSheet(`
      <h3>My recipe</h3>
      <div class="field"><label for="r-name">Name</label><input id="r-name" class="inp big" name="name" placeholder="e.g. Mom's chicken soup" autocomplete="off"></div>
      <div class="field"><label for="r-mins">Minutes</label><input id="r-mins" class="inp num" name="mins" inputmode="numeric" placeholder="30"></div>
      <div class="field"><label for="r-ing">Main ingredients, one per line</label><textarea id="r-ing" class="inp" name="ingredients" placeholder="chicken&#10;carrot&#10;onion"></textarea></div>
      <div class="field"><label for="r-steps">How to make it</label><textarea id="r-steps" class="inp" name="steps"></textarea></div>
      <div class="field"><span class="lbl">Mood <small class="muted">(at least one)</small></span><div class="minichips" data-pickmany="moods">${allMoods().map(([k, n]) => `<button type="button" data-act="toggle-on" data-v="${esc(k)}" class="${k === 'comfort' ? 'on' : ''}">${esc(n)}</button>`).join('')}</div></div>
      <div class="btnrow"><button class="btn" data-act="close">Cancel</button><button class="btn solid" data-act="save-recipe">Save</button></div>
    `, { kind: 'myrecipe' });
    setTimeout(() => $('#sheet [name=name]').focus(), 80);
  }
  function finishFood(f, outcome) {
    const before = JSON.parse(JSON.stringify(f)), rec = { id: uid(), foodId: f.id, name: f.name, outcome, day: today(), at: Date.now(), expires: f.expires || '' };
    put('food', { ...f, gone: outcome, goneAt: Date.now() }); put('foodlog', rec);
    let msg = outcome === 'used' ? `Finished ${f.name}.` : `Tossed ${f.name}.`;
    if (f.restock && restock(f)) { msg += ' Added to your shopping tasks.'; return toast(msg, () => { put('food', before); del('foodlog', rec.id); }); }
    toast(msg, () => { put('food', before); del('foodlog', rec.id); }, [['Buy again', () => { buyTask(f.name, f.place); toast(`Added “Buy ${f.name}” to your tasks`); }]]);
  }
  function addSheet() {
    openSheet(`
      <h3>Add</h3>
      <button class="choice" data-act="new-task"><span class="e">${ic('check')}</span><span>New task<small>Something to do, with or without a date</small></span></button>
      <button class="choice" data-act="new-event"><span class="e">${ic('cal')}</span><span>New event<small>Something happening at a set time</small></span></button>
      <button class="choice" data-act="new-project"><span class="e">${ic('folder')}</span><span>New project<small>A bigger job with several steps, like a house project</small></span></button>
      <button class="choice" data-act="new-food"><span class="e">${ic('fridge')}</span><span>Add food<small>Something in the fridge, freezer or pantry, with its expiry date</small></span></button>
      <button class="choice" data-act="scan" data-id="kitchen"><span class="e">${ic('scan')}</span><span>Scan food in<small>Read the barcode with your camera and fill in the details</small></span></button>
      <button class="choice" data-act="new-leftover"><span class="e">${ic('flame')}</span><span>Leftovers<small>Cooked food going in the fridge or freezer, with a safe eat-by date</small></span></button>
      <button class="choice" data-act="new-meal"><span class="e">${ic('flame')}</span><span>Log a meal<small>What you ate and its calories</small></span></button>
      <button class="choice" data-act="new-debt"><span class="e">${ic('receipt')}</span><span>New debt<small>A card, loan or money you owe, with a payoff plan</small></span></button>
    `);
  }

  // ---------- effects ----------
  // a second tap within 4 seconds confirms something that can't be undone
  function confirmTwice(el, msg) {
    if (el.dataset.armed && Date.now() - +el.dataset.armed < 4000) { delete el.dataset.armed; return true; }
    el.dataset.armed = Date.now(); toast(msg); return false;
  }
  function toast(msg, undo, extra = []) {
    $('#toasts').innerHTML = ''; // one message at a time
    const el = document.createElement('div');
    el.className = 'toast'; el.setAttribute('role', 'status');
    el.innerHTML = `<span>${esc(msg)}</span>${extra.map(([l]) => `<button>${esc(l)}</button>`).join('')}${undo ? '<button>Undo</button>' : ''}`;
    const bs = el.querySelectorAll('button');
    extra.forEach(([, fn], i) => { bs[i].onclick = () => { el.remove(); fn(); }; });
    if (undo) bs[bs.length - 1].onclick = () => { undo(); el.remove(); buddyLine = null; };
    $('#toasts').appendChild(el);
    setTimeout(() => el.remove(), extra.length ? 7000 : undo ? 5000 : 2200);
  }
  function petals(el) {
    if (!el || !settings().cozy || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const r = el.getBoundingClientRect(), cols = ['#f7c6d0', '#fbe08a', '#bfe3a5', '#f4a7a0', '#c9b6f0'];
    for (let i = 0; i < 10; i++) {
      const p = document.createElement('i');
      p.className = 'petal';
      const a = Math.random() * Math.PI * 2, dist = 24 + Math.random() * 36;
      p.style.cssText = `left:${r.left + r.width / 2}px;top:${r.top + r.height / 2}px;background:${cols[i % cols.length]};--dx:${Math.cos(a) * dist}px;--dy:${Math.sin(a) * dist + 30}px;--r:${Math.random() * 360}deg`;
      $('#fx').appendChild(p);
      setTimeout(() => p.remove(), 1000);
    }
  }
  let actx = null;
  function chime() {
    if (!settings().sound) return;
    try {
      actx = actx || new (window.AudioContext || window.webkitAudioContext)();
      const now = actx.currentTime;
      [[880, 0], [1318.5, 0.09]].forEach(([f, d]) => {
        const o = actx.createOscillator(), g = actx.createGain();
        o.type = 'sine'; o.frequency.value = f;
        g.gain.setValueAtTime(0, now + d); g.gain.linearRampToValueAtTime(0.1, now + d + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, now + d + 0.5);
        o.connect(g).connect(actx.destination); o.start(now + d); o.stop(now + d + 0.55);
      });
    } catch {}
  }

  // ---------- events (clicks, forms) ----------
  document.addEventListener('click', ev => {
    const el = ev.target.closest('[data-act],[data-tab],[data-seg] button,[data-pick] button');
    if (!el) return;
    if (el.dataset.tab) { if (el.dataset.tab === 'projects') projOpen = null; tab = el.dataset.tab; history.replaceState(null, '', '#' + tab); buddyLine = null; if (!$('#sheet').hidden) closeSheet(); window.scrollTo(0, 0); return render(); }
    if (el.parentElement?.dataset.seg || el.parentElement?.dataset.pick) {
      el.parentElement.querySelectorAll('button').forEach(b => b.classList.toggle('on', b === el)); return;
    }
    const id = el.dataset.id, act = el.dataset.act;
    switch (act) {
      case 'add': return addSheet();
      case 'close': return closeSheet();
      case 'done': return completeTask(id, el);
      case 'undone': return uncompleteTask(id);
      case 'edit-task': { const t = get('tasks', id); if (t) taskSheet(t, false); return; }
      case 'new-task': return taskSheet({ id: uid(), title: '', notes: '', list: listFilter !== 'all' && tab === 'tasks' ? listFilter : 'inbox', due: el.dataset.day || (tab === 'home' ? today() : ''), project: tab === 'projects' && projOpen ? projOpen : '', time: '', priority: 'normal', repeat: '', checklist: [], done: false, created: Date.now() }, true);
      case 'save-task': return saveTaskSheet();
      case 'delete-task': { const t = sheetState.task; del('tasks', t.id); closeSheet(); toast('Task deleted', () => put('tasks', t)); return; }
      case 'due': {
        $('#sheet [name=due]').value = id;
        el.parentElement.querySelectorAll('button').forEach(b => b.classList.toggle('on', b === el)); return;
      }
      case 'cl-toggle': el.closest('.cl').classList.toggle('done'); return;
      case 'cl-del': el.closest('.cl').remove(); return;
      case 'new-event': return eventSheet({ id: uid(), title: '', date: el.dataset.day || calSel || today(), allDay: false, start: '', end: '', repeat: '', color: COLORS[1], location: '', notes: '' }, true);
      case 'edit-event': { const e = get('events', id); if (e) eventSheet(e, false, el.dataset.day); return; }
      case 'save-event': return saveEventSheet();
      case 'delete-event': {
        const e = sheetState.ev, day = sheetState.day;
        if (e.repeat && day && day !== e.date) {
          openSheet(`<h3>Delete “${esc(e.title)}”</h3>
            <button class="choice" data-act="del-one"><span class="e">${ic('cal')}</span><span>Only ${esc(dayLabel(day))}<small>Keep the other days</small></span></button>
            <button class="choice" data-act="del-all"><span class="e">${ic('x')}</span><span>Every time<small>Remove the whole series</small></span></button>`, { kind: 'delev', ev: get('events', e.id), day });
          return;
        }
        del('events', e.id); closeSheet(); toast('Event deleted', () => put('events', e)); return;
      }
      case 'del-one': { const e = sheetState.ev; e.skip = [...(e.skip || []), sheetState.day]; put('events', e); closeSheet(); toast('Removed that day'); return; }
      case 'del-all': { const e = sheetState.ev; del('events', e.id); closeSheet(); toast('Event deleted', () => put('events', e)); return; }
      case 'allday': el.classList.toggle('on'); el.setAttribute('aria-checked', el.classList.contains('on')); $('#times').hidden = el.classList.contains('on'); return;
      case 'color': el.parentElement.querySelectorAll('button').forEach(b => b.classList.toggle('on', b === el)); return;
      case 'filter': listFilter = id; if (el.dataset.go) { tab = el.dataset.go; history.replaceState(null, '', '#' + tab); window.scrollTo(0, 0); } return render();
      case 'toggle-done': showDone = !showDone; return render();
      case 'pick-day': calSel = id; return render();
      case 'cal-prev': case 'cal-next': {
        const [y, m] = calMonth.split('-').map(Number), d = new Date(y, m - 1 + (act === 'cal-next' ? 1 : -1), 1);
        calMonth = ds(d).slice(0, 7); return render();
      }
      case 'cal-today': calMonth = today().slice(0, 7); calSel = today(); return render();
      case 'theme': return setSetting('theme', id);
      case 'goto-day': calSel = id; calMonth = id.slice(0, 7); tab = 'calendar'; history.replaceState(null, '', '#calendar'); window.scrollTo(0, 0); return render();
      case 'new-project': return projectSheet({ id: uid(), name: '', area: listFilter !== 'all' && tab === 'tasks' ? listFilter : 'home', status: 'active', target: '', notes: '', created: Date.now() }, true);
      case 'open-project': projOpen = id; tab = 'projects'; history.replaceState(null, '', '#projects'); window.scrollTo(0, 0); return render();
      case 'close-project': projOpen = null; return render();
      case 'edit-project': { const pr = get('projects', id); if (pr) projectSheet(pr, false); return; }
      case 'finish-project': { const pr = get('projects', id); if (pr) { const before = { ...pr }; put('projects', { ...pr, status: 'done', finishedAt: Date.now() }); chime(); toast(`Finished ${pr.name}`, () => put('projects', before)); } return; }
      case 'save-project': {
        const p = $('#sheet .panel-s'), pr = sheetState.proj;
        pr.name = p.querySelector('[name=name]').value.trim(); if (!pr.name) return p.querySelector('[name=name]').focus();
        pr.area = p.querySelector('[name=area]').value; pr.target = p.querySelector('[name=target]').value;
        pr.status = p.querySelector('[data-seg=status] .on')?.dataset.v || 'planned'; pr.notes = p.querySelector('[name=notes]').value;
        const wasNew = sheetState.isNew; put('projects', pr); closeSheet();
        if (wasNew) { projOpen = pr.id; tab = 'projects'; history.replaceState(null, '', '#projects'); window.scrollTo(0, 0); render(); }
        toast(wasNew ? 'Project created. Add its first step.' : 'Saved'); if (wasNew) setTimeout(() => $('#qproj')?.focus(), 50); return;
      }
      case 'delete-project': {
        const pr = sheetState.proj, ts = projTasks(pr.id);
        ts.forEach(t => put('tasks', { ...t, project: '' }));
        del('projects', pr.id); projOpen = null; closeSheet(); toast(`Deleted ${pr.name}. Its steps stay in Tasks.`); return;
      }
      case 'toggle-set': {
        if (id.startsWith('camp:')) {
          const cid = id.slice(5), shown = visibleCamps().map(c => c.id);
          const hiddenNow = (dice()?.camps || []).map(c => c.id).filter(x => !shown.includes(x));
          return setSetting('hiddenCamps', shown.includes(cid) ? [...hiddenNow, cid] : hiddenNow.filter(x => x !== cid));
        }
        return setSetting(id, !settings()[id]);
      }
      case 'buddy': {
        const b = el.querySelector('.buddy'); b.classList.remove('wiggle'); void b.offsetWidth; b.classList.add('wiggle');
        const lines = ['Hello there.', 'Finish a task and I\'ll grow a flower.', 'Drink some water today.', 'You\'re doing better than you think.', 'Small steps still move you forward.', 'Take a deep breath.'];
        const say = $('#sayline'); if (say) say.textContent = lines[Math.floor(Math.random() * lines.length)];
        return;
      }
      case 'edit-list': return listSheet(listOf(id), false);
      case 'new-list': return listSheet({ id: uid(), name: '', icon: 'leaf', color: COLORS[0], order: lists().length }, true);
      case 'save-list': {
        const p = $('#sheet .panel-s'), l = sheetState.list;
        l.name = p.querySelector('[name=name]').value.trim(); if (!l.name) return p.querySelector('[name=name]').focus();
        l.icon = p.querySelector('[data-pick=icon] .on')?.dataset.v || l.icon;
        l.color = p.querySelector('.swatches .on')?.dataset.id || l.color;
        delete l.emoji;
        put('lists', l); closeSheet(); return;
      }
      case 'delete-list': {
        const l = sheetState.list;
        all('tasks').filter(t => t.list === l.id).forEach(t => { t.list = 'inbox'; put('tasks', t); });
        del('lists', l.id); if (listFilter === l.id) listFilter = 'all';
        closeSheet(); toast(`Deleted ${l.name}. Its tasks moved to Inbox.`); return;
      }
      case 'sync-now': sync(); refreshLinks(true); refreshCals(true); return;
      case 'login-mode': loginMode = loginMode === 'first' ? 'login' : 'first'; return showLogin();
      case 'logout': api('/api/logout', {}).then(() => { resetLocal(undefined); render(); showLogin(); }).catch(e => toast(e.message)); return;
      case 'person-reset': if (!confirmTwice(el, 'Tap again to give them a new setup code (their old password stops working)')) return; api('/api/people/reset', { id }).then(a => { S.acct = a; render(); toast('New setup code made'); }).catch(e => toast(e.message)); return;
      case 'person-remove': if (!confirmTwice(el, 'Tap again to remove their login')) return; api('/api/people/remove', { id }).then(a => { S.acct = a; render(); toast('Removed'); }).catch(e => toast(e.message)); return;
      case 'check-apps': refreshLinks(true).then(() => toast('Checked your apps')); return;
      case 'feed-ev': { const f = get('feeds', id); toast(`From ${f ? f.name || 'a linked calendar' : 'a linked calendar'}. Change it in that calendar.`); return; }
      case 'new-feed': { const used = feeds().map(f => f.color); return feedSheet({ id: uid(), name: '', url: '', color: COLORS.find(c => !used.includes(c)) || COLORS[2], on: true, created: Date.now() }, true); }
      case 'edit-feed': { const f = get('feeds', id); if (f) feedSheet(f, false); return; }
      case 'toggle-feed': { const f = get('feeds', id); if (f) put('feeds', { ...f, on: f.on === false }); return; }
      case 'save-feed': {
        const p = $('#sheet .panel-s'), f = sheetState.feed;
        const url = p.querySelector('[name=url]').value.trim();
        if (!/^(webcals?|https?):\/\/\S+$/i.test(url)) { toast('Paste the calendar link (starts with webcal:// or https://)'); return p.querySelector('[name=url]').focus(); }
        f.url = url;
        f.name = p.querySelector('[name=name]').value.trim() || (S.cals[f.id] && S.cals[f.id].calName) || 'Calendar';
        f.color = p.querySelector('.swatches .on')?.dataset.id || f.color;
        const wasNew = sheetState.isNew;
        calsDirty = true; put('feeds', f); closeSheet();
        toast(wasNew ? `Added ${f.name}. Loading its events…` : 'Saved'); return;
      }
      case 'delete-feed': { const f = sheetState.feed; del('feeds', f.id); closeSheet(); toast(`Removed ${f.name}`, () => { calsDirty = true; put('feeds', f); }); return; }
      case 'new-app': return appSheet({ id: uid(), name: '', port: '', tsPort: '', icon: 'bulb', color: COLORS[3], on: true, created: Date.now() }, true);
      case 'edit-app': { const a = get('apps', id); if (a) appSheet(a, false); return; }
      case 'save-app': {
        const p = $('#sheet .panel-s'), a = sheetState.app;
        a.name = p.querySelector('[name=name]').value.trim(); if (!a.name) return p.querySelector('[name=name]').focus();
        const port = +p.querySelector('[name=port]').value.trim(), ts = p.querySelector('[name=tsPort]').value.trim();
        if (!Number.isInteger(port) || port < 1 || port > 65535) { toast('The port is a number, like 3300'); return p.querySelector('[name=port]').focus(); }
        if (port === 3200 || port === 3100 || port === 3000) { toast(port === 3200 ? 'That port is Meadow itself' : 'That app is already connected'); return; }
        a.port = port; a.tsPort = /^\d{1,5}$/.test(ts) ? +ts : '';
        a.icon = p.querySelector('[data-pick=icon] .on')?.dataset.v || a.icon;
        a.color = p.querySelector('.swatches .on')?.dataset.id || a.color;
        calsDirty = true; put('apps', a); closeSheet(); toast(`Connected ${a.name}`); return;
      }
      case 'new-food': return foodSheet({ id: uid(), name: '', place: foodFilter === 'freezer' || foodFilter === 'pantry' ? foodFilter : 'fridge', qty: '', unit: 'pcs', expires: '', opened: false, notes: '', created: Date.now() }, true);
      case 'edit-food': { const f = get('food', id); if (f) (f.leftover ? leftoverSheet(f, false) : foodSheet(f, false)); return; }
      case 'sw': el.classList.toggle('on'); el.setAttribute('aria-checked', el.classList.contains('on')); return;
      case 'exp-in': $('#sheet [name=expires]').value = addDays(today(), +id); return;
      case 'exp-guess': { const p = $('#sheet .panel-s'), n = p.querySelector('[name=name]').value.trim(); if (!n) return p.querySelector('[name=name]').focus(); const pl = p.querySelector('[data-seg=place] .on')?.dataset.v || 'fridge'; let d = guessDays(n, pl); if (p.querySelector('#f-opened').classList.contains('on') && pl === 'fridge') d = Math.min(d, 5); p.querySelector('[name=expires]').value = addDays(today(), d); return; }
      case 'save-food-next': case 'save-food': {
        const p = $('#sheet .panel-s'), f = sheetState.food;
        f.name = p.querySelector('[name=name]').value.trim(); if (!f.name) return p.querySelector('[name=name]').focus();
        f.place = p.querySelector('[data-seg=place] .on')?.dataset.v || 'fridge';
        const q = parseFloat(p.querySelector('[name=qty]').value); f.qty = isNaN(q) ? '' : Math.max(0, q); f.unit = p.querySelector('[name=unit]').value;
        if (sheetState.isNew || !(+f.startQty >= +f.qty)) f.startQty = f.qty;
        f.opened = p.querySelector('#f-opened').classList.contains('on'); f.notes = p.querySelector('[name=notes]').value.trim();
        f.restock = p.querySelector('#f-restock').classList.contains('on'); f.spot = p.querySelector('[name=spot]').value.trim(); f.bought = p.querySelector('[name=bought]').value || '';
        f.expires = p.querySelector('[name=expires]').value || addDays(f.bought || today(), guessDays(f.name, f.place));
        const wasNew = sheetState.isNew; put('food', f); if (f.barcode) rememberProduct(f);
        if (act === 'save-food-next') { toast(`Added ${f.name}`); return scanSheet('kitchen'); }
        closeSheet();
        if (wasNew && tab !== 'kitchen') { tab = 'kitchen'; history.replaceState(null, '', '#kitchen'); window.scrollTo(0, 0); render(); }
        toast(wasNew ? `Added ${f.name}, good until ${dayLabel(f.expires).toLowerCase()}` : 'Saved'); return;
      }
      case 'delete-food': { const f = sheetState.food; del('food', f.id); closeSheet(); toast(`Removed ${f.name}`, () => put('food', f)); return; }
      case 'use-food': { const f = get('food', id); if (f) useSheet(f); return; }
      case 'left-frac': $('#sheet [name=qty]').value = +((sheetState.base || 1) * +id).toFixed(2); return;
      case 'save-use': {
        const f = get('food', sheetState.food); if (!f) return closeSheet();
        const q = parseFloat($('#sheet [name=qty]').value); if (isNaN(q)) return $('#sheet [name=qty]').focus();
        closeSheet(); if (q <= 0) return finishFood(f, 'used');
        const before = { ...f }; put('food', { ...f, qty: q, startQty: f.startQty || sheetState.base || f.qty, opened: true }); toast(`${f.name}: ${fmtQty({ ...f, qty: q })} left`, () => put('food', before)); return;
      }
      case 'eat-food': { const f = get('food', id); if (f) finishFood(f, 'used'); return; }
      case 'toss-food': { const f = get('food', id); if (f) finishFood(f, 'wasted'); return; }
      case 'food-filter': foodFilter = id; if (tab !== 'kitchen') { tab = 'kitchen'; history.replaceState(null, '', '#kitchen'); } return render();
      case 'open-recipe': return recipeSheet(id);
      case 'toggle-on': el.classList.toggle('on'); return;
      case 'mood-pick': return moodSheet();
      case 'mood-toggle': { const ps = pickedMoods(), on = !ps.includes(id); setPicked(on ? [...ps, id] : ps.filter(x => x !== id)); if (sheetState && sheetState.kind === 'mood') el.classList.toggle('on', on); return render(); }
      case 'mood-clear': setPicked([]); if (sheetState && sheetState.kind === 'mood') moodSheet(); return render();
      case 'rmood': {
        const rid = sheetState && sheetState.recipe; if (!rid) return;
        const cur = recipeMoods(sheetState.mine ? get('recipes', rid) : RECIPES.find(r => r.id === rid)), on = !cur.includes(id), next = on ? [...cur, id] : cur.filter(x => x !== id);
        if (!next.length) { toast('A recipe always keeps at least one mood'); return; }
        if (sheetState.mine) { const r = get('recipes', rid); if (r) put('recipes', { ...r, moods: next }); }
        else { const all = { ...(settings().recipeMoods || {}) }; all[rid] = next; setSetting('recipeMoods', all); }
        const box = $('#rmoods'); if (box) box.innerHTML = rmoodChips(sheetState.mine ? get('recipes', rid) : RECIPES.find(r => r.id === rid)); return;
      }
      case 'scan': return scanSheet(id || 'kitchen');
      case 'cam-retry': return startCam();
      case 'food-view': foodView = id; try { localStorage.setItem('meadow-foodview', id); } catch {} return render();
      case 'low-add': { const x = runningLow().find(y => y.key === id); if (!x) return; buyTask(x.name, x.place); toast(`Added “Buy ${x.name}” to your tasks`); return; }
      case 'low-skip': { const sn = { ...(settings().lowSnooze || {}) }; sn[id] = addDays(today(), 14); for (const k of Object.keys(sn)) if (sn[k] < today()) delete sn[k]; setSetting('lowSnooze', sn); return; }
      case 'new-leftover': return leftoverSheet({ id: uid(), name: '', leftover: 'meat', place: 'fridge', qty: '', unit: 'portions', bought: today(), expires: '', opened: true, notes: '', created: Date.now() }, true);
      case 'save-leftover': return saveLeftover();
      case 'scan-skip': return foodSheet({ id: uid(), name: '', place: 'fridge', qty: '', unit: 'pcs', expires: '', bought: today(), opened: false, notes: '', created: Date.now() }, true);
      case 'stock-count': return countSheet();
      case 'cnt-gone': { const on = el.getAttribute('aria-pressed') !== 'true'; el.setAttribute('aria-pressed', on); el.closest('.cnt').classList.toggle('gone', on); return; }
      case 'cnt-same': { const r = el.closest('.cnt'); r.classList.add('ok'); return; }
      case 'save-count': return saveCount();
      case 'idea-for': ideaFor = id; return render();
      case 'open-idea': return ideaSheet(id);
      case 'shop-idea': {
        const j = sheetState && sheetState.idea; if (!j) return closeSheet();
        const miss = j.ingredients.filter(x => !haveIng(food(), x.name)).map(x => x.name);
        miss.forEach(k => buyTask(k.toLowerCase())); closeSheet();
        toast(miss.length ? `Added ${miss.length} item${miss.length === 1 ? '' : 's'} to your tasks` : 'You have everything'); return;
      }
      case 'save-idea': {
        const j = sheetState && sheetState.idea; if (!j) return closeSheet();
        put('recipes', { id: uid(), name: j.name, mins: 0, ingredients: j.ingredients.map(x => x.name.toLowerCase()), steps: j.steps.slice(0, 3000), source: j.source || j.youtube || '', created: Date.now() });
        closeSheet(); toast(`Saved ${j.name} to your recipes`); return;
      }
      case 'new-meal': return mealSheet({ id: uid(), name: '', meal: MEALS.some(x => x[0] === id) ? id : mealNow(), day: curMealDay(), kcal: '', p: '', c: '', f: '', amount: '', at: Date.now() }, true);
      case 'edit-meal': { const m = get('meals', id); if (m) mealSheet(m, false); return; }
      case 'meal-pick': return mealPickSheet();
      case 'meal-from': { const f = get('food', id); if (!f) return; return mealSheet({ id: uid(), name: f.name, meal: mealNow(), day: curMealDay(), kcal: '', p: '', c: '', f: '', amount: '', foodId: f.id, at: Date.now() }, true, { f }); }
      case 'save-meal': return saveMeal();
      case 'delete-meal': { const m = sheetState.meal; del('meals', m.id); closeSheet(); toast(`Removed ${m.name}`, () => put('meals', m)); return; }
      case 'meal-amt': { $('#sheet [name=amt]').value = el.dataset.amt; $('#sheet [name=unit]').value = el.dataset.unit; return recalcMeal(); }
      case 'relog': {
        const m = get('meals', id); if (!m) return;
        const d = curMealDay(), copy = { ...m, id: uid(), day: d, meal: d === today() ? mealNow() : m.meal, at: Date.now(), foodId: '' }; delete copy._rev;
        put('meals', copy); toast(`Logged ${m.name}${m.kcal ? `, ${Math.round(m.kcal)} kcal` : ''}`, () => del('meals', copy.id)); return;
      }
      case 'meal-day': mealDay = +id === 0 ? null : addDays(curMealDay(), +id); if (mealDay && mealDay >= today()) mealDay = null; return render();
      case 'kcal-goal': return goalSheet();
      case 'goal-pick': $('#sheet [name=goal]').value = id; return;
      case 'save-goal': { const v = Math.round(parseFloat($('#sheet [name=goal]').value)); if (!(v >= 800 && v <= 6000)) { toast('Pick a number between 800 and 6000'); return $('#sheet [name=goal]').focus(); } setSetting('kcalGoal', v); closeSheet(); toast(`Daily goal: ${v} kcal`); return; }
      case 'new-recipe': return myRecipeSheet();
      case 'save-recipe': {
        const p = $('#sheet .panel-s'), name = p.querySelector('[name=name]').value.trim(); if (!name) return p.querySelector('[name=name]').focus();
        const ingredients = p.querySelector('[name=ingredients]').value.split(/\n|,/).map(x => x.trim()).filter(Boolean);
        const moods = [...p.querySelectorAll('[data-pickmany=moods] .on')].map(b => b.dataset.v);
        if (!moods.length) { toast('Pick at least one mood so it can be matched'); return; }
        put('recipes', { id: uid(), name, mins: parseInt(p.querySelector('[name=mins]').value) || 0, ingredients, steps: p.querySelector('[name=steps]').value.trim(), moods, created: Date.now() }); closeSheet(); toast(`Saved ${name}`); return;
      }
      case 'delete-recipe': { const r = get('recipes', id); if (r) { del('recipes', id); closeSheet(); toast(`Deleted ${r.name}`, () => put('recipes', r)); } return; }
      case 'shop-missing': { const m = recipeMatches().find(x => x.r.id === id); const miss = m ? m.missing : []; miss.forEach(k => buyTask(k)); closeSheet(); toast(miss.length ? `Added ${miss.length} item${miss.length === 1 ? '' : 's'} to your tasks` : 'Nothing missing'); return; }
      case 'new-debt': return debtSheet({ id: uid(), name: '', kind: 'card', balance: '', start: '', apr: '', min: '', dueDay: '', notes: '', payments: [], created: Date.now() }, true);
      case 'edit-debt': { const d = get('debts', id); if (d) debtSheet(d, false); return; }
      case 'save-debt': {
        const p = $('#sheet .panel-s'), d = sheetState.debt, num = n => { const v = parseFloat(String(p.querySelector(`[name=${n}]`).value).replace(/[^0-9.\-]/g, '')); return isNaN(v) ? 0 : v; };
        d.name = p.querySelector('[name=name]').value.trim(); if (!d.name) return p.querySelector('[name=name]').focus();
        d.kind = p.querySelector('[name=kind]').value; d.balance = Math.max(0, num('balance')); d.apr = Math.max(0, num('apr')); d.min = Math.max(0, num('min'));
        d.start = Math.max(num('start'), sheetState.isNew ? d.balance : 0); const dd = Math.round(num('dueDay')); d.dueDay = dd >= 1 && dd <= 31 ? dd : '';
        d.notes = p.querySelector('[name=notes]').value;
        const wasNew = sheetState.isNew; put('debts', d); closeSheet();
        if (wasNew && tab !== 'debts') { tab = 'debts'; history.replaceState(null, '', '#debts'); window.scrollTo(0, 0); render(); }
        toast(wasNew ? `Added ${d.name}` : 'Saved'); return;
      }
      case 'delete-debt': { const d = sheetState.debt; del('debts', d.id); closeSheet(); toast(`Deleted ${d.name}`, () => put('debts', d)); return; }
      case 'pay-debt': { const d = get('debts', id); if (d) paySheet(d); return; }
      case 'pay-fill': { $('#sheet [name=amount]').value = id; return; }
      case 'save-pay': {
        const p = $('#sheet .panel-s'), d = get('debts', sheetState.debt); if (!d) return closeSheet();
        const amt = parseFloat(String(p.querySelector('[name=amount]').value).replace(/[^0-9.]/g, '')); if (!(amt > 0)) return p.querySelector('[name=amount]').focus();
        const before = JSON.parse(JSON.stringify(d)), pay = { id: uid(), date: p.querySelector('[name=date]').value || today(), amount: Math.round(amt * 100) / 100, note: p.querySelector('[name=note]').value.trim(), at: Date.now() };
        const nb = Math.max(0, Math.round((+d.balance - pay.amount) * 100) / 100);
        put('debts', { ...d, balance: nb, payments: [...(d.payments || []), pay] }); closeSheet();
        if (nb === 0) { chime(); toast(`${d.name} is paid off!`, () => put('debts', before)); } else toast(`Logged ${fmtMoney(pay.amount, cur())}. ${fmtMoney(nb, cur())} left.`, () => put('debts', before));
        return;
      }
      case 'debt-strat': return setSetting('debtStrategy', id);
      case 'debt-extra': return setSetting('debtExtra', +id);
      case 'debt-extra-set': { const v = parseFloat(String($('#debt-extra').value).replace(/[^0-9.]/g, '')); return setSetting('debtExtra', isNaN(v) ? 0 : Math.round(v * 100) / 100); }
      case 'delete-app': { const a = sheetState.app; del('apps', a.id); closeSheet(); toast(`Removed ${a.name}`, () => put('apps', a)); return; }
    }
  });
  document.addEventListener('submit', ev => {
    const f = ev.target.closest('[data-form]'); if (!f) return;
    if (['login', 'first-login'].includes(f.dataset.form)) { ev.preventDefault(); return doLogin(f); }
    if (f.dataset.form === 'account') {
      ev.preventDefault();
      const v = n => (f.querySelector(`[name=${n}]`) || {}).value;
      const body = { name: (v('name') || '').trim() }; if (v('password')) { body.password = v('password'); body.currentPassword = v('currentPassword') || ''; }
      api('/api/me', body).then(a => { S.acct = a; S.me = a.user; persist(); render(); toast(body.password ? 'Saved. Use it to sign in on other devices.' : 'Saved'); }).catch(e => toast(e.message));
      return;
    }
    if (f.dataset.form === 'add-person') {
      ev.preventDefault();
      const n = f.querySelector('input').value.trim(); if (!n) return;
      api('/api/people', { name: n }).then(a => { S.acct = a; render(); toast(`Added ${n}. Give them the setup code.`); }).catch(e => toast(e.message));
      return;
    }
    ev.preventDefault();
    const q = f.q.value.trim(); if (!q) return;
    if (f.dataset.form === 'scan-code') {
      const code = q.replace(/\D/g, '');
      if (code.length < 6 || !MeadowScan.validCode(code)) { toast('That number doesn\'t look right. It\'s the digits under the barcode.'); return; }
      return gotCode(MeadowScan.normal(code));
    }
    if (f.dataset.form === 'quick-meal') return quickMeal(q, f);
    if (f.dataset.form === 'new-mood') {
      const label = q.replace(/\s+/g, ' ').slice(0, 24).replace(/^./, c => c.toUpperCase()), key = 'm-' + label.toLowerCase().replace(/[^a-z0-9]+/g, '-');
      if (!allMoods().some(([k]) => k === key)) setSetting('customMoods', [...(settings().customMoods || []), [key, label]]);
      if (!pickedMoods().includes(key)) setPicked([...pickedMoods(), key]);
      f.q.value = ''; moodSheet(); render(); toast(`Added the ${label} mood. Tag recipes with it from their page.`); return;
    }
    if (f.dataset.form === 'quick-food') {
      let t = q.replace(/\s+(exp|expires|by|until)$/i, ''); const pq = parseQuick(t); t = pq.title.replace(/\s+(exp|expires|by|until)$/i, '');
      let qty = '', unit = 'pcs';
      const um = t.match(/(?:^|\s)(\d+(?:\.\d+)?)\s*(kg|g|ml|l|L|pcs?|x|packs?|slices?|cups?|cans?|bottles?)?\s*$/) || t.match(/^(\d+(?:\.\d+)?)\s*(kg|g|ml|l|L|pcs?|x|packs?|slices?|cups?|cans?|bottles?)?\s+/);
      if (um) { qty = +um[1]; const u = (um[2] || 'pcs').toLowerCase(); unit = u === 'l' ? 'L' : u === 'x' || u === 'pc' ? 'pcs' : UNITS.find(x => x.toLowerCase().startsWith(u.replace(/s$/, ''))) || 'pcs'; t = t.replace(um[0], ' ').trim(); }
      const name = t.replace(/^./, c => c.toUpperCase()), place = foodFilter === 'freezer' || foodFilter === 'pantry' ? foodFilter : 'fridge';
      const it = { id: uid(), name, place, qty, startQty: qty, unit, expires: pq.due || addDays(today(), guessDays(name, place)), opened: false, notes: '', created: Date.now() };
      put('food', it); toast(`Added ${name}, good until ${dayLabel(it.expires).toLowerCase()}${pq.due ? '' : ' (guessed)'}`);
      setTimeout(() => { const i = document.querySelector('[data-form=quick-food] input'); if (i) i.focus(); }, 0); return;
    }
    const parsed = parseQuick(q);
    if (f.dataset.form === 'quick-today') addTask({ title: parsed.title, priority: parsed.priority, due: parsed.due || today() });
    else if (f.dataset.form === 'quick-project') { const pr = get('projects', f.dataset.id); addTask({ title: parsed.title, priority: parsed.priority, due: parsed.due, list: pr ? pr.area : 'inbox', project: f.dataset.id }); }
    else addTask({ title: parsed.title, priority: parsed.priority, due: parsed.due, list: listFilter === 'all' ? 'inbox' : listFilter });
    toast(parsed.due && parsed.due !== today() ? `Added for ${dayLabel(parsed.due)}` : 'Task added');
    setTimeout(() => { const i = document.querySelector(`[data-form=${f.dataset.form}] input`); if (i) i.focus(); }, 0);
  });
  document.addEventListener('keydown', ev => {
    if (ev.key === 'Enter' && ev.target.id === 'debt-extra') { ev.preventDefault(); $('[data-act=debt-extra-set]').click(); return; }
    if (ev.key === 'Escape' && !$('#sheet').hidden) closeSheet();
    if ((ev.key === 'Enter' || ev.key === ' ') && ev.target.matches('[role=button][data-act]')) { ev.preventDefault(); ev.target.click(); }
    if (ev.key === 'Enter' && ev.target.id === 'clnew') {
      ev.preventDefault();
      const v = ev.target.value.trim(); if (!v) return;
      $('#cl').insertAdjacentHTML('beforeend', clRow({ id: uid(), text: v, done: false }));
      ev.target.value = '';
    }
  });
  document.addEventListener('change', ev => { const k = ev.target.dataset?.set; if (k) setSetting(k, ev.target.value.trim()); });
  document.addEventListener('input', ev => { if (sheetState && sheetState.kind === 'meal' && ev.target.matches('[data-recalc]')) recalcMeal(); if (sheetState && sheetState.kind === 'leftover') leftoverDate(); });
  document.addEventListener('click', ev => { if (sheetState && sheetState.kind === 'leftover' && ev.target.closest('[data-seg] button')) setTimeout(leftoverDate, 0); });
  document.addEventListener('change', ev => {
    if (sheetState && sheetState.kind === 'meal' && ev.target.matches('[data-recalc]')) recalcMeal();
    if (ev.target.id === 'scanfile' && ev.target.files && ev.target.files[0]) {
      const msg = $('#scanmsg'); if (msg) msg.textContent = 'Reading the photo…';
      MeadowScan.fromFile(ev.target.files[0]).then(code => { if (code) gotCode(code); else if ($('#scanmsg')) $('#scanmsg').textContent = 'No barcode found in that photo. Try closer and straight on, or type the number.'; })
        .catch(() => { if ($('#scanmsg')) $('#scanmsg').textContent = 'Couldn\'t read that photo. Type the number instead.'; });
    }
  });
  document.addEventListener('change', ev => { if (ev.target.name === 'repeat' && $('#untilf')) $('#untilf').hidden = !ev.target.value; });

  // keep things fresh: sync every 20 s, other apps every 2 min, redraw when the hour or day changes
  setInterval(() => { if (document.visibilityState === 'visible') sync(); }, 20000);
  setInterval(() => { if (document.visibilityState === 'visible') refreshLinks(); }, 60000);
  setInterval(() => { if (document.visibilityState === 'visible') refreshCals(); }, 10 * 60000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { sync(); refreshLinks(); refreshCals(); render(); } });
  window.addEventListener('online', () => { sync(); refreshLinks(); refreshCals(); });
  matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', () => { if (settings().theme === 'auto') render(); });
  window.addEventListener('scroll', () => $('#top').classList.toggle('scrolled', window.scrollY > 4), { passive: true });
  let lastDay = today(), lastHour = new Date().getHours();
  setInterval(() => {
    const h = new Date().getHours();
    if (today() !== lastDay || h !== lastHour) { lastDay = today(); lastHour = h; buddyLine = null; if ($('#sheet').hidden) render(); }
  }, 60000);

  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
  render();
  sync();
  refreshLinks();
  refreshCals();
  window.MEADOW = { S, sync, parseQuick, nextDate, occursOn };
})();
