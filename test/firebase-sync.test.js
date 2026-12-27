'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { createFirebaseSync } = require('../firebase-sync');

async function crearSync(t, role = 'root') {
  const carpeta = await fs.mkdtemp(path.join(os.tmpdir(), 'licorpos-firebase-'));
  await fs.writeFile(path.join(carpeta, 'firebase-config.json'), JSON.stringify({
    apiKey: 'api-key-de-prueba',
    projectId: 'licorpos-test',
    databaseId: '(default)'
  }));

  const fetchOriginal = global.fetch;
  let sync = null;
  const requests = [];
  let loginCount = 0;
  global.fetch = async (url, options = {}) => {
    requests.push({ url: String(url), options });
    if (String(url).includes('cloudfunctions.net/authenticateUser')) {
      loginCount++;
      const body = JSON.parse(options.body || '{}');
      assert.equal(body.data.username, 'usuario');
      assert.equal(body.data.password, 'clave');
      return new Response(JSON.stringify({
        result: {
          customToken: 'custom-token',
          role,
          businessKey: role === 'business' ? 'NEG-A' : null,
          userId: '1',
          user: { id: '1', username: 'usuario', rol: role === 'root' ? 'root' : 'admin' }
        }
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (String(url).includes('accounts:signInWithCustomToken')) {
      return new Response(JSON.stringify({
        idToken: 'id-token-' + loginCount,
        refreshToken: 'refresh-token-' + loginCount,
        expiresIn: '3600'
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (String(url).includes('firestore.googleapis.com')) {
      return new Response(JSON.stringify({ documents: [] }), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      });
    }
    throw new Error('URL inesperada en la prueba: ' + url);
  };

  t.after(async () => {
    if (sync) sync.stop();
    global.fetch = fetchOriginal;
    await fs.rm(carpeta, { recursive: true, force: true });
  });

  sync = createFirebaseSync({
    appDir: carpeta,
    userDataDir: carpeta,
    get: async () => null,
    all: async () => [],
    run: async () => ({ changes: 0 }),
    getCredentials: async () => ({})
  });
  assert.equal(sync.loadConfig(), true);
  return { sync, requests };
}

test('no sincroniza ni consulta negocios antes de autenticar', async (t) => {
  const { sync } = await crearSync(t);
  const result = await sync.syncNow();
  assert.equal(result.authRequired, true);
  await assert.rejects(() => sync.listBusinesses(), /Solo ROOT/);
});

test('autentica con custom token y limita el listado global a ROOT', async (t) => {
  const { sync, requests } = await crearSync(t, 'root');
  const auth = await sync.authenticateUser('usuario', 'clave');
  assert.equal(auth.role, 'root');
  await sync.listBusinesses();
  const firestore = requests.find((r) => r.url.includes('firestore.googleapis.com'));
  assert.ok(firestore);
  assert.equal(firestore.options.headers.Authorization, 'Bearer id-token-1');
  sync.clearIdentity();
  await assert.rejects(() => sync.listBusinesses(), /Solo ROOT/);
});

test('una identidad de negocio no puede enumerar ni consultar otro negocio', async (t) => {
  const { sync } = await crearSync(t, 'business');
  await sync.authenticateUser('usuario', 'clave');
  await assert.rejects(() => sync.listBusinesses(), /Solo ROOT/);
  await assert.rejects(() => sync.fetchBusinessData('NEG-B'), /No tienes permiso/);
});
