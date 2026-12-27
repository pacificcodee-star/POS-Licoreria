'use strict';

const crypto = require('node:crypto');

function normalizarUsuario(value) {
  const username = String(value || '').trim().toLowerCase();
  return username.length <= 80 ? username : '';
}

function validarEntrada(username, password) {
  const user = normalizarUsuario(username);
  const pass = typeof password === 'string' ? password : '';
  if (!user || user.length < 2 || !pass || pass.length > 256) {
    const error = new Error('Usuario o contraseña incorrectos.');
    error.code = 'invalid-argument';
    throw error;
  }
  return { username: user, password: pass };
}

function licenciaVigente(negocio, now = new Date()) {
  if (!negocio || String(negocio.estado || '').trim().toUpperCase() !== 'ACTIVO') return false;
  if (negocio.fecha_vencimiento) {
    const vencimiento = new Date(String(negocio.fecha_vencimiento).slice(0, 10) + 'T23:59:59.999-05:00');
    if (!Number.isFinite(vencimiento.getTime())) return false;
    vencimiento.setUTCDate(vencimiento.getUTCDate() + Math.max(0, Number(negocio.dias_mora) || 0));
    if (now > vencimiento) return false;
  }
  return true;
}

function uidSeguro(tipo, businessKey, userId) {
  const base = [tipo, businessKey || '', userId || ''].join(':');
  return 'licorpos_' + crypto.createHash('sha256').update(base).digest('hex').slice(0, 48);
}

function claimsPara(tipo, businessKey, user) {
  if (tipo === 'root') {
    return { role: 'root', userId: normalizarUsuario(user.username || user.id || '') };
  }
  return {
    role: 'business',
    businessKey: String(businessKey),
    userId: String(user.id || ''),
    userRole: String(user.rol || 'cajero'),
    ...(user.sucursal_id ? { sucursalId: String(user.sucursal_id) } : {})
  };
}

function claveRateLimit(ip, username) {
  return crypto.createHash('sha256').update(String(ip || 'unknown') + ':' + normalizarUsuario(username)).digest('hex');
}

module.exports = { normalizarUsuario, validarEntrada, licenciaVigente, uidSeguro, claimsPara, claveRateLimit };
