'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { createFirebaseSync } = require('../firebase-sync');

test('renueva la autenticación cuando cambian las credenciales de sincronización', async (t) => {
  const carpeta = await fs.mkdtemp(path.join(os.tmpdir(), 'licorpos-firebase-'));
  const config = {
    apiKey: 'api-key-de-prueba',
    projectId: 'proyecto-de-prueba',
    databaseId: '(default)'
  };
  await fs.writeFile(path.join(carpeta, 'firebase-config.json'), JSON.stringify(config));

  let password = 'primera-clave-segura';
  let logins = 0;
  const fetchOriginal = global.fetch;
  global.fetch = async (url, options = {}) => {
    if (String(url).includes('accounts:signInWithPassword')) {
      logins++;
      const body = JSON.parse(options.body || '{}');
      assert.equal(body.email, 'sync@example.test');
      assert.equal(body.password, password);
      return new Response(JSON.stringify({
        idToken: 'token-' + logins,
        refreshToken: 'refresh-' + logins,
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
    global.fetch = fetchOriginal;
    await fs.rm(carpeta, { recursive: true, force: true });
  });

  const sync = createFirebaseSync({
    appDir: carpeta,
    userDataDir: carpeta,
    get: async () => null,
    all: async () => [],
    run: async () => ({ changes: 0 }),
    getCredentials: async () => ({
      syncEmail: 'sync@example.test',
      syncPassword: password
    })
  });

  assert.equal(sync.loadConfig(), true);
  await sync.listBusinesses();
  assert.equal(logins, 1, 'la primera consulta debe iniciar sesión');

  await sync.listBusinesses();
  assert.equal(logins, 1, 'las mismas credenciales deben reutilizar el token vigente');

  password = 'segunda-clave-segura';
  await sync.listBusinesses();
  assert.equal(logins, 2, 'un cambio de contraseña debe descartar el token y el refresh token anteriores');
});
