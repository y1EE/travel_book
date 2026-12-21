// 旅遊書的雲端連線：登入、分享連結、同步、離線檔案
(() => {
const cfg = window.TB_CONFIG || {}, $ = s => document.querySelector(s);
const token = (location.hash.match(/^#s=([0-9a-f]{64})$/) || [])[1] || '';
const scope = token ? token.slice(0, 16) : 'me';
const ls = { get(k) { try { return JSON.parse(localStorage.getItem(k)) } catch { return null } }, set(k, v) { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, JSON.stringify(v)) } catch {} } };
const clone = o => JSON.parse(JSON.stringify(o));
const same = (a, b) => { if (a === b) return true; if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false; const k = Object.keys(a).filter(x => a[x] !== undefined), l = Object.keys(b).filter(x => b[x] !== undefined); return k.length === l.length && k.every(x => same(a[x], b[x])) };
const isObj = o => o && typeof o === 'object' && !Array.isArray(o), ided = a => Array.isArray(a) && a.every(x => isObj(x) && x.id);

// 三方合併：base 是上次同步的內容，m 是我改的，t 是對方改的
function merge(base, m, t) {
  if (same(m, t) || same(base, t)) return m; if (same(base, m)) return t;
  if (ided(m) && ided(t)) {
    const b = Array.isArray(base) ? base : [], by = a => new Map(a.map(x => [x.id, x])), B = by(b), M = by(m), H = by(t);
    const keep = id => { const x = B.get(id), p = M.get(id), q = H.get(id); if (p && q) return merge(x, p, q); if (p) return x && same(x, p) ? null : p; return x && same(x, q) ? null : q };
    const com = a => a.filter(x => B.has(x.id) && M.has(x.id) && H.has(x.id)).map(x => x.id), moved = !same(com(b), com(m));
    const lead = moved ? m : t, rest = moved ? t : m, out = lead.map(x => x.id);
    rest.forEach((x, i) => { if (!out.includes(x.id)) { const prev = rest.slice(0, i).reverse().find(y => out.includes(y.id)); out.splice(prev ? out.indexOf(prev.id) + 1 : 0, 0, x.id) } });
    return out.map(keep).filter(Boolean);
  }
  if (isObj(m) && isObj(t)) { const b = isObj(base) ? base : {}, o = {}; for (const k of new Set([...Object.keys(t), ...Object.keys(m)])) { const v = merge(b[k], m[k], t[k]); if (v !== undefined) o[k] = v } return o }
  return m;
}

let auth = token ? null : ls.get('tb-auth');
class Err extends Error { constructor(code) { super(code); this.code = code } }
async function call(path, body, bearer) {
  const h = { apikey: cfg.key, 'Content-Type': 'application/json' }; if (bearer) h.Authorization = 'Bearer ' + bearer; else if (/^eyJ/.test(cfg.key)) h.Authorization = 'Bearer ' + cfg.key;
  const c = new AbortController, w = setTimeout(() => c.abort(), path.includes('file') ? 60000 : 15000); let r, j;
  try { r = await fetch(cfg.url.replace(/\/+$/, '') + path, { method: 'POST', headers: h, body: JSON.stringify(body), signal: c.signal }); const s = await r.text(); j = s ? JSON.parse(s) : null } catch { throw new Err('offline') } finally { clearTimeout(w) }
  if (!r.ok) { const m = j?.message || ''; throw new Err(/^(no_access|read_only|no_file|bad_data|unsupported_type|quota_or_state)$/.test(m) ? m : r.status === 401 ? 'auth' : r.status >= 500 ? 'offline' : /token|auth/.test(path) && r.status < 500 && path.startsWith('/auth') ? 'login' : 'server') }
  return j;
}
const keepAuth = j => { auth = { a: j.access_token, r: j.refresh_token, x: Date.now() + (j.expires_in - 60) * 1000 }; ls.set('tb-auth', auth) };
let renewing;
const renew = () => renewing ??= call('/auth/v1/token?grant_type=refresh_token', { refresh_token: auth.r }).then(keepAuth).finally(() => renewing = null);
async function rpc(fn, body) {
  if (token) return call('/rest/v1/rpc/' + fn, body);
  if (!auth) throw new Err('login');
  try { if (Date.now() > auth.x) await renew(); try { return await call('/rest/v1/rpc/' + fn, body, auth.a) } catch (e) { if (e.code !== 'auth') throw e; await renew(); return await call('/rest/v1/rpc/' + fn, body, auth.a) } }
  catch (e) { if (e.code === 'login' || e.code === 'auth') { auth = null; ls.set('tb-auth', null); location.reload() } throw e }
}

// 電子票和照片存在這台裝置，沒網路也能打開
const idb = new Promise((y, n) => { const r = indexedDB.open('travel-book', 1); r.onupgradeneeded = () => r.result.createObjectStore('f'); r.onsuccess = () => y(r.result); r.onerror = n }).catch(() => null);
const store = async (mode, f) => { const d = await idb; if (!d) return; return new Promise((y, n) => { const q = f(d.transaction('f', mode).objectStore('f')); q.onsuccess = () => y(q.result); q.onerror = n }).catch(() => {}) };
const urls = {}, trip = {};   // trip[id] = { rev, server, base, failed }
const tripOfFile = id => Object.keys(trip).find(k => JSON.stringify(trip[k].server || trip[k].base || '').includes(id)) || TB.current?.() || '';
async function bytes(id) {
  const k = scope + ':' + id, hit = await store('readonly', s => s.get(k)); if (hit) return hit.blob || new Blob([hit.buf], { type: hit.type });
  const j = await rpc('tb_file_get', { p_token: token, p_trip: tripOfFile(id), p_id: id }), buf = Uint8Array.from(atob(j.data), c => c.charCodeAt(0)).buffer;
  await store('readwrite', s => s.put({ buf, type: j.type }, k)); return new Blob([buf], { type: j.type });
}
const blob = id => urls[id] ??= bytes(id).then(b => URL.createObjectURL(b)).catch(e => { delete urls[id]; throw e });
const idsIn = t => [...(t.tickets || []).flatMap(x => (x.files || []).map(f => f.id)), t.photo?.id, ...(t.shop || []).map(x => x.photo?.id)].filter(Boolean);
let warming = false;
async function warm() { if (warming) return; warming = true; try { const want = Object.values(trip).flatMap(s => idsIn(s.server || {})), have = await store('readonly', s => s.getAllKeys()) || []; for (const k of have) if (k.startsWith(scope + ':') && !want.includes(k.slice(scope.length + 1))) await store('readwrite', s => s.delete(k)); for (const id of want) if (!have.includes(scope + ':' + id)) await bytes(id).catch(() => {}) } finally { warming = false } }

let cb, fail, up = null;
const emit = () => cb?.({ metadata: { fromCache: false }, docs: Object.entries(trip).filter(([, s]) => s.server).map(([id, s]) => ({ id, data: () => s.server, ack() { s.base = s.server } })) });
const down = () => { if (up !== false) { up = false; fail?.() } };
async function dead() { TB.dead = true; for (const k of ['tb-trips-' + scope, 'tb-cur-' + scope, 'tb-role-' + scope]) ls.set(k, null); for (const k of await store('readonly', s => s.getAllKeys()) || []) if (k.startsWith(scope + ':')) await store('readwrite', s => s.delete(k));
  document.body.className = ''; $('#nav').hidden = true; $('.top').hidden = true; $('#cover').hidden = true; document.querySelectorAll('dialog[open]').forEach(d => d.close()); $('#app').innerHTML = '<div class="empty"><b>這條連結已停用</b><br>請向分享給你的人要新的連結。</div>' }
let polling = false;
async function poll() {
  if (polling || TB.dead || document.hidden) return; polling = true;
  try {
    let hit = up !== true;
    for (const [id, s] of Object.entries(trip)) if (s.failed) await save(id, s.failed);
    if (token) {
      const s0 = Object.values(trip)[0], r = await rpc('tb_open', { p_token: token, p_rev: s0?.rev ?? 0 }), s = trip[r.id] ??= {}, role = { owner: false, edit: r.edit, tickets: r.tickets, elder: r.elder };
      if (!same(role, TB.role)) { const was = ls.get('tb-role-' + scope); TB.role = role; ls.set('tb-role-' + scope, role); hit = true; if (was && s0 && !r.data) { trip[r.id] = {}; up = null; polling = false; return poll() } }
      if (r.data && !s.busy && r.rev !== s.rev) { s.rev = r.rev; s.server = r.data; hit = true }
    } else {
      const r = await rpc('tb_list', { p_known: Object.fromEntries(Object.entries(trip).filter(([, s]) => s.rev).map(([k, s]) => [k, s.rev])) });
      for (const x of r) { const s = trip[x.id] ??= {}; if (x.data && !s.busy && x.rev !== s.rev) { s.rev = x.rev; s.server = x.data; hit = true } }
      for (const k of Object.keys(trip)) if (!trip[k].busy && !r.some(x => x.id === k)) { delete trip[k]; hit = true }
    }
    up = true; if (hit) { emit(); warm() }
  } catch (e) { if (token && e.code === 'no_access') await dead(); else if (!token && e.code === 'no_access') { ls.set('tb-auth', null); alertBox('這個帳號不是旅遊書的主人。請確認 SQL 裡填的信箱，或換一個帳號登入。') } else down() }
  finally { polling = false }
}
async function save(id, data) {
  const s = trip[id] ??= {}; s.busy = (s.busy || 0) + 1; data = clone(data);
  try {
    for (let n = 0; n < 5; n++) {
      const out = s.server && s.base && s.server !== s.base ? merge(s.base, data, s.server) : data;
      const r = await rpc('tb_save', { p_token: token, p_id: id, p_data: out, p_rev: s.rev || 0 });
      if (r.conflict) { s.base ??= s.server; s.server = r.data; s.rev = r.rev; continue }
      s.rev = r.rev; s.server = clone(out); s.base = data; s.failed = null; up = true; setTimeout(emit, 60); return;
    }
    throw new Err('offline');
  } catch (e) { s.failed = e.code === 'offline' ? data : null; if (e.code === 'no_access' && token) { await dead(); return } if (e.code === 'read_only') { s.rev = 0; up = null } else if (e.code === 'offline') down(); throw e } finally { s.busy-- }
}
const db = { collection: () => ({ onSnapshot(a, b) { cb = a; fail = b; poll(); setInterval(poll, 12000); addEventListener('online', poll); document.addEventListener('visibilitychange', poll); addEventListener('pageshow', poll) } }),
  doc: p => { const id = p.slice(6); return { set: d => save(id, d), async delete() { await rpc('tb_delete', { p_id: id }); delete trip[id] } } } };
const assets = {
  async upload(f, o) { if (f.size > 5 * 1048576) throw new Err('too_large'); const b = new Uint8Array(await f.arrayBuffer()); let s = ''; for (let i = 0; i < b.length; i += 32768) s += String.fromCharCode(...b.subarray(i, i + 32768)); const type = o?.type || f.type, id = await rpc('tb_file_put', { p_token: token, p_trip: TB.current(), p_type: type, p_data: btoa(s) }); await store('readwrite', q => q.put({ buf: b.buffer, type }, scope + ':' + id)); return { id } },
  async delete(id) { const t = TB.current(); await rpc('tb_file_del', { p_token: token, p_trip: t, p_id: id }); await store('readwrite', s => s.delete(scope + ':' + id)) } };

function alertBox(msg) { $('#nav').hidden = true; $('#app').innerHTML = `<div class="empty"><b></b><br><button class="btn" id="again">重新登入</button></div>`; $('#app b').textContent = msg; $('#again').onclick = () => location.reload() }
const login = () => new Promise(done => {
  $('#nav').hidden = true; $('#cover').innerHTML = '<div><h1>旅遊書</h1><p>主人登入</p></div>';
  $('#app').innerHTML = `<style>.lg label{display:block;font-weight:600;margin-bottom:14px}.lg input{display:block;width:100%;min-height:48px;margin-top:4px;padding:9px 12px;border:1.5px solid var(--line);border-radius:12px;background:var(--bg);font-size:16px}</style><form class="lg"><label>信箱<input id="le" type="email" autocomplete="username" required></label><label>密碼<input id="lp" type="password" autocomplete="current-password" required></label><button class="btn pri" style="width:100%">登入</button><p class="warn" id="lm" role="alert" style="margin-top:12px"></p><p class="m" style="margin-top:12px">家人朋友不用登入，請用收到的連結打開。</p></form>`;
  $('.lg').onsubmit = async e => { e.preventDefault(); $('#lm').textContent = ''; try { keepAuth(await call('/auth/v1/token?grant_type=password', { email: $('#le').value.trim(), password: $('#lp').value })); $('#app').innerHTML = '<p class="m">正在打開旅遊書…</p>'; done() } catch (x) { $('#lm').textContent = x.code === 'offline' ? '連不上，請檢查網路和 config.js 的網址' : '信箱或密碼不對，或 config.js 的金鑰貼錯了' } } });

const badCfg = !/^https:\/\/[a-z0-9-]+\.supabase\.co\/?$|^http:\/\/localhost/.test(cfg.url || '') ? 'config.js 還沒填 Supabase 網址' : /^sb_secret_/.test(cfg.key) || (() => { try { return JSON.parse(atob(cfg.key.split('.')[1])).role !== 'anon' } catch { return false } })() ? '金鑰放錯了：這是 secret key，請馬上換成 publishable key，並到 Supabase 作廢這把 secret key' : !/^(sb_publishable_[\x21-\x7e]+|eyJ)/.test(cfg.key || '') ? 'config.js 還沒填 publishable key' : '';
const TB = window.TB = { scope, link: !!token, role: token ? ls.get('tb-role-' + scope) || { owner: false, edit: false, tickets: false, elder: false } : { owner: true, edit: true, tickets: true, elder: false }, blob, merge, same,
  links: t => rpc('tb_links_of', { p_trip: t }), addLink: (t, v) => rpc('tb_link_add', { p_trip: t, p_label: v.n, p_edit: v.e, p_tickets: v.t, p_elder: v.o }), offLink: id => rpc('tb_link_off', { p_link: id }),
  href: t => location.origin + location.pathname + '#s=' + t, async logout() { auth = null; for (const k of ['tb-auth', 'tb-trips-me', 'tb-cur-me']) ls.set(k, null); for (const k of await store('readonly', s => s.getAllKeys()) || []) if (k.startsWith('me:')) await store('readwrite', s => s.delete(k)); location.reload() } };
const ready = (async () => { if (badCfg) { $('#cover').innerHTML = '<div><h1>旅遊書</h1></div>'; $('#app').innerHTML = '<div class="empty"><b></b></div>'; $('#app b').textContent = badCfg; return new Promise(() => {}) } if (location.hash.startsWith('#s=') && !token) { await dead(); return new Promise(() => {}) } if (!token && !auth) await login() })();
window.claude = { use: async n => { await ready; return n === 'db' ? db : n === 'assets' ? assets : null } };
addEventListener('hashchange', () => location.reload());
if ('serviceWorker' in navigator && isSecureContext) navigator.serviceWorker.register('sw.js').catch(() => {});
})();
