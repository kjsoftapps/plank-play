// Optional Google Drive copy of the stats: My Drive > Apps > PlankPlay > plank-stats.json
//
// Sign-in is Google's full-page redirect flow for browser apps, so there is no server, no secret and no
// pop-up. Google's pass lasts about an hour and is kept in memory only. After that, saving needs a tap,
// because a sign-in page must never appear in the middle of a plank.
// The drive.file scope means this app can only see files and folders it created itself.
//
// Saving always merges: Drive and phone are combined, so a new or wiped phone gets its history back.
{
const CLIENT_ID = '624124755963-5lgplumopcj4su6ersi465i2deel8736.apps.googleusercontent.com';   // OAuth client ID (public, not a secret). If emptied, the Drive option is hidden.

const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const API = 'https://www.googleapis.com/drive/v3', UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
const FOLDER = 'application/vnd.google-apps.folder', FILE = 'plank-stats.json';
const KEY = 'pp.drive', FLOW = 'pp.driveFlow';
const $ = id => document.getElementById(id);
const read = k => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } };
const write = (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, JSON.stringify(v)); } catch {} };

let app = null;              // { get() -> stats object with at least log, set(stats) }, supplied by index.html; also showStats()
let conn = read(KEY);        // { email, fileId, n: planks already in Drive, at: last save time } or null
let token = null, tokenEnd = 0, busy = false, again = false, error = '';

/* ---------- merging ---------- */
// Works on whatever the stats object holds, so new fields are saved and restored without changes here.
const num = v => Number.isFinite(+v) ? +v : 0;
const isObj = v => v && typeof v === 'object' && !Array.isArray(v);
const plain = s => s.replace(/[<>&"'`]/g, '');
function scrub(v) {          // the file can be edited by hand, and the app puts stats into the page, so strip markup
  if (typeof v === 'string') return plain(v);
  if (Array.isArray(v)) return v.map(scrub);
  if (isObj(v)) return Object.fromEntries(Object.entries(v).filter(([k]) => k !== '__proto__').map(([k, x]) => [plain(k), scrub(x)]));
  return v;
}
function clean(d) {
  const { app: _a, version: _v, saved: _s, ...stats } = isObj(d) ? scrub(d) : {};
  stats.log = (Array.isArray(stats.log) ? stats.log : []).filter(e => isObj(e) && e.g && typeof e.g === 'string' && num(e.t) > 0 && num(e.d) > 0).map(e => ({ ...e, t: num(e.t), d: num(e.d), s: num(e.s) }));
  return stats;
}
// Planks are combined, anything under a name starting with "best" keeps the higher number,
// and for everything else the phone wins and Drive fills the gaps.
function blend(mine, theirs, high) {
  if (mine == null) return theirs;
  if (isObj(mine) && isObj(theirs)) { const o = { ...theirs }; for (const [k, v] of Object.entries(mine)) o[k] = blend(v, theirs[k], high || k.startsWith('best')); return o; }
  return high && typeof mine === 'number' && typeof theirs === 'number' ? Math.max(mine, theirs) : mine;
}
function merge(mine, theirs) {
  const seen = new Map(); for (const e of [...(theirs.log || []), ...mine.log]) { const k = `${e.t}|${e.g}`; seen.set(k, { ...seen.get(k), ...e }); }
  return { ...blend(mine, theirs, false), log: [...seen.values()].sort((a, b) => a.t - b.t) };
}

/* ---------- sign-in ---------- */
const hasPass = () => token && Date.now() < tokenEnd;
const home = () => new URL('./', location.href).href;   // must match the redirect URI registered with Google
function signIn() {
  if (!navigator.onLine) { error = 'You are offline. Your planks are safe on this phone.'; return paint(); }
  const state = [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, '0')).join('');
  write(FLOW, { state, at: Date.now() });
  const q = new URLSearchParams({ client_id: CLIENT_ID, redirect_uri: home(), response_type: 'token', scope: SCOPE, state });
  if (conn?.email) q.set('login_hint', conn.email); else q.set('prompt', 'select_account');
  location.assign(`https://accounts.google.com/o/oauth2/v2/auth?${q}`);
}
function finishSignIn() {    // true if this page load is Google sending us back with a pass
  const p = new URLSearchParams(location.hash.slice(1)); if (!p.has('state')) return false;
  history.replaceState(null, '', location.pathname + location.search);   // keep the pass out of the address bar and history
  const flow = read(FLOW); write(FLOW, null);
  if (!flow || flow.state !== p.get('state') || Date.now() - flow.at > 36e5) return false;
  if (p.has('error')) { error = p.get('error') === 'access_denied' ? 'Google Drive was not connected.' : `Google sign-in failed (${p.get('error')}).`; return false; }
  if (!p.get('access_token') || !(p.get('scope') || '').split(' ').includes(SCOPE)) { error = 'Google did not give permission to save files.'; return false; }
  token = p.get('access_token'); tokenEnd = Date.now() + (num(p.get('expires_in')) - 60) * 1000;
  return true;
}

/* ---------- Drive ---------- */
async function call(url, opt = {}) {
  const r = await fetch(url, { ...opt, cache: 'no-store', headers: { ...opt.headers, Authorization: `Bearer ${token}` } });
  if (r.ok) { const t = await r.text(); return t.trim() ? JSON.parse(t) : {}; }   // empty: the file was created but its first save was cut off
  const body = await r.json().catch(() => null), e = new Error(body?.error?.message || `Google Drive error ${r.status}`); e.status = r.status;
  throw e;
}
const json = (method, body) => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
// Files are found by a hidden tag rather than by name, so they can be renamed or moved in Drive.
async function find(tag) {
  const q = `appProperties has { key='plankplay' and value='${tag}' } and trashed=false`;
  return (await call(`${API}/files?${new URLSearchParams({ q, orderBy: 'createdTime', pageSize: '1', fields: 'files(id)' })}`)).files[0]?.id;
}
async function folder(tag, name, parent) {
  return await find(tag) || (await call(`${API}/files?fields=id`, json('POST', { name, mimeType: FOLDER, appProperties: { plankplay: tag }, ...(parent && { parents: [parent] }) }))).id;
}
async function locate() {
  if (conn.fileId) {
    try { const f = await call(`${API}/files/${conn.fileId}?fields=id,trashed`); if (!f.trashed) return f.id; } catch (e) { if (e.status !== 404) throw e; }
  }
  return find('stats');
}
async function sync() {
  if (!hasPass()) return paint();
  if (busy) { again = true; return; }
  busy = true; again = false; error = ''; conn = conn || { n: 0 }; paint();
  try {
    if (!conn.email) conn.email = (await call(`${API}/about?fields=user(emailAddress)`)).user.emailAddress;
    let id = await locate(), all = null;
    if (id) {
      // An unreadable file stops the save instead of being overwritten.
      const theirs = await call(`${API}/files/${id}?alt=media`).catch(e => { throw e instanceof SyntaxError ? new Error(`${FILE} in Drive is damaged, so it was left alone. Delete or repair it, then try again.`) : e; });
      all = merge(app.get(), clean(theirs)); app.set(all);
    } else {
      const parent = await folder('folder', 'PlankPlay', await folder('apps', 'Apps'));
      id = (await call(`${API}/files?fields=id`, json('POST', { name: FILE, mimeType: 'application/json', parents: [parent], appProperties: { plankplay: 'stats' } }))).id;
    }
    const now = all ? merge(app.get(), all) : app.get(), n = now.log.length;   // keeps fields this version of the app doesn't know
    await call(`${UPLOAD}/files/${id}?uploadType=media&fields=id`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ app: 'Plank Play', version: 1, saved: new Date().toISOString(), ...now }, null, 1) });
    if (conn) { Object.assign(conn, { fileId: id, n, at: Date.now() }); write(KEY, conn); }
  } catch (e) {
    if (e.status === 401) token = null;
    error = e.status === 401 ? 'Google needs you to sign in again.' : e instanceof TypeError ? 'Could not reach Google Drive. Your planks are safe on this phone.' : e.message;
    if (conn && !conn.at) conn = null;   // first connection never finished
  }
  busy = false; paint();
  if (again) sync();
}
const save = () => hasPass() ? sync() : signIn();
function disconnect() {
  if (hasPass()) fetch('https://oauth2.googleapis.com/revoke', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token }) }).catch(() => {});
  token = null; conn = null; error = ''; again = false; write(KEY, null); paint();
}

/* ---------- what you see ---------- */
const waiting = () => conn ? Math.max(0, app.get().log.length - (conn.n || 0)) : 0;
const planks = n => `${n} plank${n === 1 ? '' : 's'}`;
function paint() {
  if (!CLIENT_ID || !app) return;
  const n = waiting(), last = conn?.at ? new Date(conn.at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';
  $('drive').style.display = '';
  $('driveTxt').textContent = busy ? 'Saving to Google Drive…' : error || (!conn ? 'Keep a copy of your stats in your own Google Drive, in Apps > PlankPlay. If you change phones, connect again and your history comes back.' : n ? `${planks(n)} not saved to Drive yet. Last saved ${last}.` : `All saved to Drive. Last saved ${last}.`);
  $('driveWho').textContent = conn?.email ? `Connected as ${conn.email}` : '';
  $('bDrive').textContent = conn ? 'Save now' : 'Connect Google Drive'; $('bDrive').disabled = busy;
  $('bDriveOff').style.display = conn && !busy ? '' : 'none';
  // Reminder on the menu and the finish screen, only when a tap is needed
  for (const id of ['bDriveHome', 'bDriveDone']) { $(id).style.display = conn && n && !busy ? '' : 'none'; $(id).textContent = `Save ${planks(n)} to Drive`; }
}

window.PlankDrive = {
  init(a) {
    app = a; if (!CLIENT_ID) return;
    $('bDrive').addEventListener('click', save); $('bDriveOff').addEventListener('click', disconnect);
    for (const id of ['bDriveHome', 'bDriveDone']) $(id).addEventListener('click', save);
    const returning = location.hash.includes('state='), back = finishSignIn(); paint(); if (returning) app.showStats(); if (back) sync();
  },
  changed() { if (!CLIENT_ID || !conn) return; hasPass() ? sync() : paint(); },          // a plank was logged
  replaced() { if (!CLIENT_ID || !conn) return; conn.n = 0; write(KEY, conn); paint(); }, // stats were restored from text
};
}
