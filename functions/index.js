'use strict';

const admin = require('firebase-admin');
const bcrypt = require('bcryptjs');
const { onCall, HttpsError } = require('firebase-functions/v2/https');
const { validarEntrada, licenciaVigente, uidSeguro, claimsPara, claveRateLimit } = require('./auth-core');

admin.initializeApp();
const db = admin.firestore();
const LOGIN_MAX_ATTEMPTS = 10;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;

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

  const negocios = await db.collection('negocios').get();
  const coincidencias = [];
  for (const negocioDoc of negocios.docs) {
    const usuarios = await negocioDoc.ref.collection('usuarios').get();
    const userMatches = usuarios.docs.filter((doc) => String(doc.get('username') || '').trim().toLowerCase() === username);
    for (const usuarioDoc of userMatches) {
      coincidencias.push({
        tipo: 'business',
        businessKey: negocioDoc.id,
        negocio: negocioDoc.data(),
        usuario: { id: usuarioDoc.id, ...usuarioDoc.data() }
      });
      if (coincidencias.length > 1) return null;
    }
  }
  return coincidencias.length === 1 ? coincidencias[0] : null;
}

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
      !bcrypt.compareSync(entrada.password, String(cuenta.usuario.password_hash))) {
    throw new HttpsError('unauthenticated', 'Usuario o contraseña incorrectos.');
  }

  if (Number(cuenta.usuario.activo) === 0) {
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
