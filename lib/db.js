/* ══════════════════════════════════════════════════════════════
   VILTJES — database-laag voor de serverfuncties
   Praat via REST met Firebase Realtime Database.

   Twee soorten gegevens:
   - games/<code>            openbaar voor wie de tafelcode kent (lobby, ronde, vrijgegeven bewijs)
   - vault/<code>/<sleutel>  de kluis: dader, personagekaarten, getuigenkennis, stemmen.
                             <sleutel> wordt berekend met VT_SERVER_SECRET, dat alleen de server kent.
                             Zonder die sleutel is de kluis niet te vinden of te lezen.

   VT_MEMORY=1 (alleen lokaal testen): alles in het geheugen, geen Firebase nodig.
   ══════════════════════════════════════════════════════════════ */

const crypto = require('crypto');

const DB_URL = (process.env.FIREBASE_DB_URL || 'https://viltjes-ravotters-default-rtdb.europe-west1.firebasedatabase.app').replace(/\/+$/, '');
const MEMORY = process.env.VT_MEMORY === '1';
const mem = global.__vtMem || (global.__vtMem = {});

function serverSecret() {
  const s = process.env.VT_SERVER_SECRET || (MEMORY ? 'alleen-voor-lokaal-testen' : '');
  if (!s) throw new Error('VT_SERVER_SECRET ontbreekt');
  return s;
}
function hmac(text) { return crypto.createHmac('sha256', serverSecret()).update(text).digest('hex'); }
function sha256(text) { return crypto.createHash('sha256').update(text).digest('hex'); }

const vaultPath = code => `vault/${code}/${hmac('vault:' + code)}`;
const indexPath = () => `index/${hmac('index')}`;
// Een speler bewijst wie hij is met zijn geheime token; zijn openbare id is daarvan afgeleid.
const pidOf = token => sha256('speler:' + token).slice(0, 16);

// ── Geheugen-variant ──
function memWalk(path, create) {
  const keys = path.split('/').filter(Boolean);
  let node = mem;
  for (let i = 0; i < keys.length - 1; i++) {
    if (node[keys[i]] == null || typeof node[keys[i]] !== 'object') {
      if (!create) return [null, null];
      node[keys[i]] = {};
    }
    node = node[keys[i]];
  }
  return [node, keys[keys.length - 1]];
}
function memSet(path, val) {
  const [node, key] = memWalk(path, true);
  if (val === null || val === undefined) delete node[key];
  else node[key] = JSON.parse(JSON.stringify(val));
}
function memGet(path) {
  const [node, key] = memWalk(path, false);
  const v = node ? node[key] : null;
  return v === undefined ? null : JSON.parse(JSON.stringify(v ?? null));
}

// ── Inloggen bij Firebase als de server ──
// Met FIREBASE_SERVICE_ACCOUNT (Vercel, Sensitive) schrijft de server als beheerder en mogen de databaseregels
// voor spelers op "alleen lezen". Zonder sleutel (of in geheugenmodus) gaat alles zoals voorheen, zonder inlog.
let SA = null;
const rawSA = process.env.FIREBASE_SERVICE_ACCOUNT;
if (rawSA && !MEMORY) {
  try { SA = JSON.parse(rawSA.trim().startsWith('{') ? rawSA : Buffer.from(rawSA, 'base64').toString('utf8')); }
  catch (e) { console.error('FIREBASE_SERVICE_ACCOUNT is onleesbaar, de server schrijft zonder inlog'); }
}
const AUTH = !!(SA && SA.client_email && SA.private_key);
let token = { v: '', exp: 0 };
async function accessToken() {
  if (token.v && Date.now() < token.exp - 60000) return token.v;
  const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
  const now = Math.floor(Date.now() / 1000), aud = SA.token_uri || 'https://oauth2.googleapis.com/token';
  const unsigned = b64({ alg: 'RS256', typ: 'JWT' }) + '.' + b64({ iss: SA.client_email, aud, iat: now, exp: now + 3600,
    scope: 'https://www.googleapis.com/auth/firebase.database https://www.googleapis.com/auth/userinfo.email' });
  const sig = crypto.createSign('RSA-SHA256').update(unsigned).sign(SA.private_key).toString('base64url');
  const r = await fetch(aud, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: unsigned + '.' + sig }) });
  if (!r.ok) throw new Error(`Firebase-inlog mislukt (${r.status})`);
  const j = await r.json();
  token = { v: j.access_token, exp: Date.now() + (Number(j.expires_in) || 3600) * 1000 };
  return token.v;
}

// ── REST ──
async function rest(method, path, body) {
  const headers = body === undefined ? {} : { 'Content-Type': 'application/json' };
  if (AUTH) headers.Authorization = 'Bearer ' + await accessToken();
  const r = await fetch(`${DB_URL}/${path}.json`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!r.ok) throw new Error(`Database ${method} mislukt (${r.status})`);
  return r.json();
}

async function get(path) { return MEMORY ? memGet(path) : rest('GET', path); }
async function put(path, val) { if (MEMORY) { memSet(path, val); return; } await rest('PUT', path, val); }
async function del(path) { if (MEMORY) { memSet(path, null); return; } await rest('DELETE', path); }
// Meerdere plekken tegelijk bijwerken; sleutels mogen paden zijn ("players/abc/name").
async function patch(path, updates) {
  if (MEMORY) { for (const [k, v] of Object.entries(updates)) memSet(`${path}/${k}`, v); return; }
  await rest('PATCH', path, updates);
}

module.exports = { get, put, del, patch, vaultPath, indexPath, pidOf, hmac, MEMORY, memGet, AUTH };
