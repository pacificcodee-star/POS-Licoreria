'use strict';

const admin = require('firebase-admin');
const bcrypt = require('bcryptjs');
const { onCall, HttpsError } = require('firebase-functions/v2/https');
const { validarEntrada, licenciaVigente, uidSeguro, claimsPara, claveRateLimit } = require('./auth-core');

admin.initializeApp();
const db = admin.firestore();
const LOGIN_MAX_ATTEMPTS = 10;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;

function estaActivo(value) {
  return value === true || Number(value) === 1;
}

async function rootActivo(userId) {
  if (!userId) return false;
  const doc = await db.collection('sistema').doc('principal').collection('usuarios_root').doc(String(userId)).get();
  return doc.exists && estaActivo(doc.get('activo'));
}

async function perfilTenantActivo(businessKey, userId) {
  if (!businessKey || !userId) return null;
  const doc = await db.collection('negocios').doc(String(businessKey)).collection('auth_users').doc(String(userId)).get();
  if (!doc.exists || !estaActivo(doc.get('activo'))) return null;
  return doc.data();
}

async function registrarIntento(ip, username) {
  const ref = db.collection('_security_login_limits').doc(claveRateLimit(ip, username));
  const now = Date.now();
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const data = snap.exists ? snap.data() : {};
    const inicio = Number(data.windowStartedAt) || now;
    const intentos = now - inicio > LOGIN_WINDOW_MS ? 0 : Number(data.attempts) || 0;
    if (intentos >= LOGIN_MAX_ATTEMPTS) return false;
    tx.set(ref, { attempts: intentos + 1, windowStartedAt: now, expiresAt: new Date(now + LOGIN_WINDOW_MS * 2) });
    return true;
  });
}

async function buscarCuenta(username) {
  const roots = await db.collection('sistema').doc('principal').collection('usuarios_root').get();
  const rootMatches = roots.docs.filter((doc) => String(doc.get('username') || '').trim().toLowerCase() === username);
  if (rootMatches.length) {
    if (rootMatches.length !== 1) return null;
    const doc = rootMatches[0];
    return { tipo: 'root', usuario: { id: doc.id, ...doc.data() } };
  }

  let usuarios = await db.collectionGroup('auth_users').where('username', '==', username).get();
  if (usuarios.empty) {
    // Compatibilidad con versiones anteriores: migrar solo el registro coincidente
    // desde usuarios/{id}; nunca devolver ni exponer el hash al cliente.
    let legacy = await db.collectionGroup('usuarios').where('username', '==', username).get();
    if (legacy.empty) {
      const todos = await db.collectionGroup('usuarios').get();
      legacy = { docs: todos.docs.filter((doc) => String(doc.get('username') || '').trim().toLowerCase() === username) };
    }
    for (const legacyDoc of legacy.docs) {
      const legacyData = legacyDoc.data();
      const businessDoc = legacyDoc.ref.parent.parent;
      if (!businessDoc || !legacyData.password_hash) continue;
      await businessDoc.collection('auth_users').doc(legacyDoc.id).set({
        username: String(legacyData.username || username).trim().toLowerCase(),
        password_hash: legacyData.password_hash,
        nombre: legacyData.nombre || '',
        rol: legacyData.rol || 'cajero',
        activo: Number(legacyData.activo) === 0 ? 0 : 1,
        sucursal_id: legacyData.sucursal_id || null,
        modulos: legacyData.modulos || null
      }, { merge: true });
    }
    usuarios = await db.collectionGroup('auth_users').where('username', '==', username).get();
  }

  const coincidencias = usuarios.docs.map((usuarioDoc) => {
    const businessDoc = usuarioDoc.ref.parent.parent;
    return businessDoc ? {
      tipo: 'business',
      businessKey: businessDoc.id,
      negocio: null,
      usuario: { id: usuarioDoc.id, ...usuarioDoc.data() }
    } : null;
  }).filter(Boolean);

  for (const cuenta of coincidencias) {
    if (!cuenta.negocio) {
      const negocio = await db.collection('negocios').doc(cuenta.businessKey).get();
      cuenta.negocio = negocio.exists ? negocio.data() : null;
    }
  }
  return coincidencias.length === 1 ? coincidencias[0] : null;
}

exports.migrateLegacyTenantAuthData = onCall({
  region: 'us-central1',
  maxInstances: 2,
  timeoutSeconds: 540
}, async (request) => {
  if (!request.auth || request.auth.token.role !== 'root' || !(await rootActivo(request.auth.token.userId))) {
    throw new HttpsError('permission-denied', 'Solo un usuario ROOT activo puede ejecutar la migración de autenticación.');
  }

  const markerRef = db.collection('_security_migrations').doc('auth_hashes_v1');
  const marker = await markerRef.get();
  if (marker.exists) return { success: true, alreadyMigrated: true };

  const businesses = await db.collection('negocios').get();
  let migrated = 0;
  for (const business of businesses.docs) {
    const usersRef = business.ref.collection('usuarios');
    const legacyUsers = await usersRef.get();
    const operations = [];
    for (const userDoc of legacyUsers.docs) {
      const user = userDoc.data();
      if (user.password_hash) {
        operations.push((batch) => batch.set(business.ref.collection('auth_users').doc(userDoc.id), {
          username: String(user.username || '').trim().toLowerCase(),
          password_hash: user.password_hash,
          nombre: String(user.nombre || ''),
          rol: String(user.rol || 'cajero'),
          activo: Number(user.activo) === 0 ? 0 : 1,
          sucursal_id: user.sucursal_id == null ? null : String(user.sucursal_id),
          modulos: user.modulos || null
        }, { merge: true }));
      }
      if (Object.prototype.hasOwnProperty.call(user, 'password_hash')) {
        operations.push((batch) => batch.update(userDoc.ref, {
          password_hash: admin.firestore.FieldValue.delete()
        }));
      }
      migrated++;
    }

    for (let i = 0; i < operations.length; i += 400) {
      const batch = db.batch();
      operations.slice(i, i + 400).forEach((operation) => operation(batch));
      await batch.commit();
    }
  }
  await markerRef.set({
    completed: true,
    businesses: businesses.size,
    usersProcessed: migrated,
    completedAt: admin.firestore.FieldValue.serverTimestamp()
  });
  return { success: true, businesses: businesses.size, usersProcessed: migrated };
});

exports.syncTenantAuthUsers = onCall({
  region: 'us-central1',
  maxInstances: 10,
  timeoutSeconds: 60
}, async (request) => {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Inicia sesión nuevamente.');
  const role = request.auth.token.role;
  const businessKey = String(request.data && request.data.businessKey || '');
  const users = request.data && request.data.users;
  const replaceAll = request.data && request.data.replaceAll === true;
  if (!businessKey || !Array.isArray(users) || users.length > 1000) {
    throw new HttpsError('invalid-argument', 'Datos de usuarios inválidos.');
  }

  const esRoot = role === 'root' && await rootActivo(request.auth.token.userId);
  const perfilSesion = role === 'business' && request.auth.token.businessKey === businessKey
    ? await perfilTenantActivo(businessKey, request.auth.token.userId)
    : null;
  const esAdminTenant = !!perfilSesion
    && String(perfilSesion.rol || '') === 'admin'
    && request.auth.token.userRole === 'admin';
  const esUsuarioPropio = !!perfilSesion
    && !replaceAll
    && users.length === 1
    && String(users[0] && users[0].id || '') === String(request.auth.token.userId || '');

  if (!(esRoot || esAdminTenant || esUsuarioPropio) || (replaceAll && !(esRoot || esAdminTenant))) {
    throw new HttpsError('permission-denied', 'No puedes sincronizar credenciales de otros usuarios o negocios.');
  }

  const ref = db.collection('negocios').doc(businessKey).collection('auth_users');
  const incoming = new Set();
  const operations = [];
  let perfilPropio = null;
  if (esUsuarioPropio) {
    const perfil = await ref.doc(String(request.auth.token.userId)).get();
    if (!perfil.exists) throw new HttpsError('not-found', 'No existe el usuario autenticado.');
    perfilPropio = perfil.data();
  }
  for (const user of users) {
    const id = String(user && user.id || '');
    const username = String(user && user.username || '').trim().toLowerCase();
    const passwordHash = String(user && user.password_hash || '');
    if (!id || id.includes('/')) continue;
    // Incluye IDs locales aunque el hash esté ausente en un equipo restaurado:
    // no borrar credenciales remotas que se migraron a auth_users.
    incoming.add(id);
    if (!username || !passwordHash.startsWith('$2')) continue;
    if (esUsuarioPropio) {
      if (id !== String(request.auth.token.userId) || username !== String(perfilPropio.username || '').toLowerCase()) {
        throw new HttpsError('permission-denied', 'Solo puedes actualizar tu propia contraseña.');
      }
      operations.push((batch) => batch.update(ref.doc(id), { password_hash: passwordHash }));
    } else {
      operations.push((batch) => batch.set(ref.doc(id), {
        username,
        password_hash: passwordHash,
        nombre: String(user.nombre || ''),
        rol: String(user.rol || 'cajero'),
        activo: Number(user.activo) === 0 ? 0 : 1,
        sucursal_id: user.sucursal_id == null ? null : String(user.sucursal_id),
        modulos: user.modulos || null
      }, { merge: true }));
    }
  }

  if (replaceAll) {
    const existing = await ref.get();
    for (const doc of existing.docs) {
      if (!incoming.has(doc.id)) operations.push((batch) => batch.delete(doc.ref));
    }
  }

  for (let i = 0; i < operations.length; i += 400) {
    const batch = db.batch();
    operations.slice(i, i + 400).forEach((operation) => operation(batch));
    await batch.commit();
  }
  return { success: true, users: incoming.size };
});

exports.authenticateUser = onCall({
  region: 'us-central1',
  maxInstances: 10,
  timeoutSeconds: 30
}, async (request) => {
  let entrada;
  try {
    entrada = validarEntrada(request.data && request.data.username, request.data && request.data.password);
  } catch (_) {
    throw new HttpsError('invalid-argument', 'Usuario o contraseña incorrectos.');
  }

  const ip = request.rawRequest && request.rawRequest.ip || 'unknown';
  if (!(await registrarIntento(ip, entrada.username))) {
    throw new HttpsError('resource-exhausted', 'Demasiados intentos. Espera 15 minutos e inténtalo de nuevo.');
  }

  const cuenta = await buscarCuenta(entrada.username);
  if (!cuenta || !cuenta.usuario || !cuenta.usuario.password_hash ||
      !(await bcrypt.compare(entrada.password, String(cuenta.usuario.password_hash)))) {
    throw new HttpsError('unauthenticated', 'Usuario o contraseña incorrectos.');
  }

  if (!estaActivo(cuenta.usuario.activo)) {
    throw new HttpsError('permission-denied', 'El usuario está inactivo.');
  }

  let tipo = 'root';
  let businessKey = null;
  if (cuenta.tipo === 'business') {
    tipo = 'business';
    businessKey = cuenta.businessKey;
    if (!licenciaVigente(cuenta.negocio)) {
      throw new HttpsError('permission-denied', 'El negocio no tiene una licencia activa.');
    }
  }

  const claims = claimsPara(tipo, businessKey, cuenta.usuario);
  const uid = uidSeguro(tipo, businessKey, cuenta.usuario.id || entrada.username);
  const customToken = await admin.auth().createCustomToken(uid, claims);
  const usuarioPublico = {
    id: String(cuenta.usuario.id || ''),
    username: String(cuenta.usuario.username || entrada.username),
    nombre: String(cuenta.usuario.nombre || ''),
    rol: tipo === 'root' ? 'root' : String(cuenta.usuario.rol || 'cajero'),
    activo: Number(cuenta.usuario.activo) === 0 ? 0 : 1,
    sucursal_id: cuenta.usuario.sucursal_id || null,
    modulos: cuenta.usuario.modulos || null
  };
  const negocioPublico = tipo === 'business' ? {
    key: businessKey,
    codigo: cuenta.negocio.codigo || businessKey,
    nombre_comercial: cuenta.negocio.nombre_comercial || '',
    estado: cuenta.negocio.estado || '',
    fecha_vencimiento: cuenta.negocio.fecha_vencimiento || null,
    dias_mora: Number(cuenta.negocio.dias_mora) || 0
  } : null;
  return {
    customToken,
    role: tipo,
    businessKey,
    userId: usuarioPublico.id,
    username: entrada.username,
    user: usuarioPublico,
    business: negocioPublico
  };
});
