const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const { canonico, firmarManifiesto, verificarFirmaManifiesto } = require('../firma-actualizaciones');

const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
const pubPem = publicKey.export({ type: 'spki', format: 'pem' });
const privPem = privateKey.export({ type: 'pkcs8', format: 'pem' });

const manifiesto = {
  version: '1.0.3',
  file: 'LicorPOS-Setup-1.0.3.exe',
  sha256: 'a'.repeat(64),
  size: 123456,
  notes: 'Mejoras'
};

test('canonico normaliza los campos relevantes', () => {
  const a = canonico({ version: '1.0.3 ', file: ' x.exe', sha256: 'A'.repeat(64), size: '10' });
  const b = canonico({ version: '1.0.3', file: 'x.exe', sha256: 'a'.repeat(64), size: 10 });
  assert.strictEqual(a, b);
});

test('firma y verifica un manifiesto', () => {
  const firma = firmarManifiesto(manifiesto, privPem);
  const resultado = verificarFirmaManifiesto(manifiesto, firma, pubPem);
  assert.strictEqual(resultado.ok, true);
  assert.strictEqual(resultado.motivo, 'valida');
});

test('rechaza un manifiesto alterado', () => {
  const firma = firmarManifiesto(manifiesto, privPem);
  const alterado = { ...manifiesto, sha256: 'b'.repeat(64) };
  const resultado = verificarFirmaManifiesto(alterado, firma, pubPem);
  assert.strictEqual(resultado.ok, false);
  assert.strictEqual(resultado.motivo, 'invalida');
});

test('rechaza firma de otra clave', () => {
  const otra = crypto.generateKeyPairSync('ed25519');
  const firma = firmarManifiesto(manifiesto, otra.privateKey.export({ type: 'pkcs8', format: 'pem' }));
  const resultado = verificarFirmaManifiesto(manifiesto, firma, pubPem);
  assert.strictEqual(resultado.ok, false);
});

test('informa cuando no hay firma o clave', () => {
  assert.strictEqual(verificarFirmaManifiesto(manifiesto, '', pubPem).motivo, 'sin_firma');
});
