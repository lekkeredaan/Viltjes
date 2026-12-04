/* Test van de Firebase-inlog van de server, met een nep-Google en een nep-Firebase (geen internet nodig):
     node test/db-auth.js */
const http = require('http');
const crypto = require('crypto');
const assert = require('assert');
const { generateKeyPairSync } = crypto;
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });

const seen = { tokenCalls: 0, dbCalls: [], badAssertion: 0 };
const srv = http.createServer(async (req, res) => {
  let raw = ''; for await (const c of req) raw += c;
  if (req.url === '/token') {
    seen.tokenCalls++;
    const a = new URLSearchParams(raw).get('assertion') || '';
    const [h, c, s] = a.split('.');
    const ok = crypto.createVerify('RSA-SHA256').update(h + '.' + c).verify(publicKey, Buffer.from(s || '', 'base64url'));
    const claim = JSON.parse(Buffer.from(c || 'e30', 'base64url').toString());
    if (!ok || claim.iss !== 'srv@test.iam' || !/firebase\.database/.test(claim.scope)) { seen.badAssertion++; res.statusCode = 400; return res.end('{}'); }
    return res.end(JSON.stringify({ access_token: 'tok-123', expires_in: 3600 }));
  }
  seen.dbCalls.push({ method: req.method, auth: req.headers.authorization || null, url: req.url });
  if (req.headers.authorization !== 'Bearer tok-123') { res.statusCode = 401; return res.end('{"error":"Permission denied"}'); }
  res.end('{"ok":1}');
});

srv.listen(0, async () => {
  const port = srv.address().port;
  process.env.FIREBASE_DB_URL = `http://localhost:${port}`;
  delete process.env.VT_MEMORY;
  process.env.VT_SERVER_SECRET = 'test';
  process.env.FIREBASE_SERVICE_ACCOUNT = JSON.stringify({ client_email: 'srv@test.iam', private_key: privateKey, token_uri: `http://localhost:${port}/token` });
  const db = require('../lib/db');
  try {
    assert.strictEqual(db.AUTH, true);
    await db.put('games/ABC123/x', 1); await db.get('games/ABC123'); await db.patch('games/ABC123', { y: 2 }); await db.del('games/ABC123/x');
    assert.strictEqual(seen.badAssertion, 0, 'handtekening of scope klopt niet');
    assert.strictEqual(seen.tokenCalls, 1, 'de inlog wordt hergebruikt: 1 tokenverzoek');
    assert.ok(seen.dbCalls.length === 4 && seen.dbCalls.every(c => c.auth === 'Bearer tok-123'), 'elk databaseverzoek draagt de inlog');
    console.log('OK: inlog met service-account (1 tokenverzoek, 4 databaseverzoeken met Bearer-token)');
  } catch (e) { console.error('FOUT:', e.message); process.exitCode = 1; }
  srv.close();
});
