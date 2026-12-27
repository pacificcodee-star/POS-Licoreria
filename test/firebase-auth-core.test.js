'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizarUsuario, validarEntrada, licenciaVigente, uidSeguro, claimsPara, claveRateLimit } = require('../functions/auth-core');

test('normaliza el usuario de forma consistente', () => {
  assert.equal(normalizarUsuario('  Admin.ROOT  '), 'admin.root');
});

test('rechaza entradas vacías o contraseñas excesivas', () => {
  assert.throws(() => validarEntrada('', 'clave'), { code: 'invalid-argument' });
  assert.throws(() => validarEntrada('usuario', 'x'.repeat(257)), { code: 'invalid-argument' });
  assert.throws(() => validarEntrada('u'.repeat(81), 'clave'), { code: 'invalid-argument' });
});

test('acepta una entrada válida sin alterar la contraseña', () => {
  assert.deepEqual(validarEntrada(' CAJERO ', 'Clave Segura 123'), {
    username: 'cajero', password: 'Clave Segura 123'
  });
});

test('rechaza negocios suspendidos o con licencia vencida', () => {
  const now = new Date('2026-12-27T12:00:00Z');
  assert.equal(licenciaVigente({ estado: 'SUSPENDIDO' }, now), false);
  assert.equal(licenciaVigente({ estado: 'INACTIVO' }, now), false);
  assert.equal(licenciaVigente({ estado: 'ACTIVO' }, now), true);
  assert.equal(licenciaVigente({ estado: 'ACTIVO', fecha_vencimiento: '2026-12-01', dias_mora: 0 }, now), false);
  assert.equal(licenciaVigente({ estado: 'ACTIVO', fecha_vencimiento: '2026-12-30', dias_mora: 0 }, now), true);
  assert.equal(licenciaVigente({ estado: 'ACTIVO', fecha_vencimiento: '2026-12-25', dias_mora: 5 }, now), true);
  assert.equal(licenciaVigente({ estado: 'ACTIVO', fecha_vencimiento: 'fecha-inválida', dias_mora: 0 }, now), false);
});

test('emite claims estrictos y UIDs no reversibles', () => {
  const root = claimsPara('root', null, { id: 1 });
  const tenant = claimsPara('business', 'NEG-123', { id: 8, sucursal_id: 3 });
  assert.deepEqual(root, { role: 'root', userId: '1' });
  assert.deepEqual(claimsPara('root', null, { id: 1, username: '  Admin.ROOT ' }), { role: 'root', userId: 'admin.root' });
  assert.deepEqual(tenant, { role: 'business', businessKey: 'NEG-123', userId: '8', userRole: 'cajero', sucursalId: '3' });
  assert.match(uidSeguro('business', 'NEG-123', 8), /^licorpos_[a-f0-9]{48}$/);
  assert.notEqual(uidSeguro('business', 'NEG-123', 8), uidSeguro('business', 'NEG-456', 8));
});

test('la clave de rate limit no revela IP ni usuario', () => {
  const key = claveRateLimit('203.0.113.10', 'Admin');
  assert.match(key, /^[a-f0-9]{64}$/);
  assert.equal(key, claveRateLimit('203.0.113.10', 'admin'));
});
