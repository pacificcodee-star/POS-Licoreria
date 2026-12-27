'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { initializeTestEnvironment, assertSucceeds, assertFails } = require('@firebase/rules-unit-testing');
const { doc, getDoc, setDoc } = require('firebase/firestore');

test('Firestore separa negocios, protege auth_users y reserva sistema para ROOT', async (t) => {
  const rules = fs.readFileSync(path.join(__dirname, '../../firestore.rules'), 'utf8');
  const env = await initializeTestEnvironment({
    projectId: 'demo-licorpos-tenant',
    firestore: { rules }
  });
  t.after(() => env.cleanup());

  await env.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await setDoc(doc(db, 'negocios/NEG-A'), { codigo: 'NEG-A', estado: 'ACTIVO' });
    await setDoc(doc(db, 'negocios/NEG-A/productos/p1'), { nombre: 'Producto A' });
    await setDoc(doc(db, 'negocios/NEG-A/auth_users/u1'), { password_hash: '$2a$hash-privado', activo: 1, rol: 'admin' });
    await setDoc(doc(db, 'negocios/NEG-B/auth_users/u2'), { password_hash: '$2a$hash-privado', activo: 1, rol: 'cajero' });
    await setDoc(doc(db, 'negocios/NEG-A/auth_users/disabled'), { password_hash: '$2a$hash-privado', activo: 0, rol: 'cajero' });
    await setDoc(doc(db, 'negocios/NEG-B'), { codigo: 'NEG-B', estado: 'ACTIVO' });
    await setDoc(doc(db, 'negocios/NEG-B/productos/p2'), { nombre: 'Producto B' });
    await setDoc(doc(db, 'negocios/NEG-C'), { codigo: 'NEG-C', estado: 'SUSPENDIDO' });
    await setDoc(doc(db, 'negocios/NEG-C/auth_users/u3'), { password_hash: '$2a$hash-privado', activo: 1, rol: 'admin' });
    await setDoc(doc(db, 'negocios/NEG-C/productos/p3'), { nombre: 'Producto C' });
    await setDoc(doc(db, 'sistema/principal/config/secreto'), { valor: 'solo-root' });
    await setDoc(doc(db, 'sistema/principal/membresias/basica'), { nombre: 'Básica', precio: 30000 });
    await setDoc(doc(db, 'sistema/principal/usuarios_root/root-1'), { username: 'root', activo: 1, password_hash: '$2a$root-hash' });
    await setDoc(doc(db, 'licencias/lic-A'), { codigo_negocio: 'NEG-A' });
    await setDoc(doc(db, 'licencias/lic-B'), { codigo_negocio: 'NEG-B' });
  });

  const tenantA = env.authenticatedContext('user-a', {
    role: 'business', businessKey: 'NEG-A', userId: 'u1', userRole: 'admin'
  }).firestore();
  const tenantB = env.authenticatedContext('user-b', {
    role: 'business', businessKey: 'NEG-B', userId: 'u2', userRole: 'cajero'
  }).firestore();
  const staleRoleTenant = env.authenticatedContext('stale-role-user', {
    role: 'business', businessKey: 'NEG-B', userId: 'u2', userRole: 'admin'
  }).firestore();
  const suspendedTenant = env.authenticatedContext('suspended-user', {
    role: 'business', businessKey: 'NEG-C', userId: 'u3', userRole: 'admin'
  }).firestore();
  const disabledTenant = env.authenticatedContext('disabled-user', {
    role: 'business', businessKey: 'NEG-A', userId: 'disabled', userRole: 'cajero'
  }).firestore();
  const root = env.authenticatedContext('root-user', { role: 'root', userId: 'root-1' }).firestore();
  const anonymous = env.unauthenticatedContext().firestore();

  await assertSucceeds(getDoc(doc(tenantA, 'negocios/NEG-A/productos/p1')));
  await assertSucceeds(setDoc(doc(tenantA, 'negocios/NEG-A/productos/p3'), { nombre: 'Nuevo' }));
  await assertFails(getDoc(doc(tenantA, 'negocios/NEG-B')));
  await assertFails(getDoc(doc(tenantA, 'negocios/NEG-B/productos/p2')));
  await assertFails(setDoc(doc(tenantA, 'negocios/NEG-B/productos/p3'), { nombre: 'Intruso' }));
  await assertFails(getDoc(doc(tenantB, 'negocios/NEG-A/productos/p1')));
  await assertFails(getDoc(doc(disabledTenant, 'negocios/NEG-A/productos/p1')));
  await assertFails(getDoc(doc(suspendedTenant, 'negocios/NEG-C/productos/p3')));
  await assertFails(getDoc(doc(staleRoleTenant, 'negocios/NEG-B/productos/p2')));
  await assertFails(getDoc(doc(tenantA, 'negocios/NEG-A/auth_users/u1')));
  await assertFails(setDoc(doc(tenantA, 'negocios/NEG-A/auth_users/u2'), { password_hash: 'no' }));
  await assertFails(getDoc(doc(tenantA, 'sistema/principal/config/secreto')));
  await assertSucceeds(getDoc(doc(tenantA, 'sistema/principal/membresias/basica')));
  await assertFails(getDoc(doc(tenantA, 'sistema/principal/notificaciones/n1')));
  await assertSucceeds(getDoc(doc(tenantA, 'licencias/lic-A')));
  await assertFails(getDoc(doc(tenantA, 'licencias/lic-B')));
  await assertFails(setDoc(doc(tenantA, 'negocios/NEG-A'), { estado: 'SUSPENDIDO' }));
  await assertSucceeds(getDoc(doc(root, 'negocios/NEG-B/productos/p2')));
  await assertSucceeds(getDoc(doc(root, 'negocios/NEG-A/auth_users/u1')));
  await assertSucceeds(getDoc(doc(root, 'sistema/principal/config/secreto')));
  await assertFails(getDoc(doc(anonymous, 'negocios/NEG-A/productos/p1')));
});
