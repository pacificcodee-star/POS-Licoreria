const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const ARCHIVO_CLAVE_PUBLICA = path.join(__dirname, 'update-public-key.pem');

function canonico(datos = {}) {
  return [
    String(datos.version || '').trim(),
    String(datos.file || '').trim(),
    String(datos.sha256 || '').trim().toLowerCase(),
    String(parseInt(datos.size, 10) || 0),
    String(datos.required === true || String(datos.required || '').toLowerCase() === 'true'),
    String(datos.release || '').trim(),
    String(datos.notes || '').trim()
  ].join('\n');
}

function leerClavePublica() {
  try {
    return fs.readFileSync(ARCHIVO_CLAVE_PUBLICA, 'utf8');
  } catch (_) {
    return null;
  }
}

function firmarManifiesto(datos, clavePrivadaPem) {
  if (!clavePrivadaPem) throw new Error('Falta la clave privada para firmar.');
  const firma = crypto.sign(null, Buffer.from(canonico(datos), 'utf8'), clavePrivadaPem);
  return firma.toString('base64');
}

function verificarFirmaManifiesto(datos, firmaBase64, clavePublicaPem) {
  const clave = clavePublicaPem || leerClavePublica();
  if (!clave) return { ok: false, motivo: 'sin_clave' };
  if (!firmaBase64) return { ok: false, motivo: 'sin_firma' };
  try {
    const valida = crypto.verify(
      null,
      Buffer.from(canonico(datos), 'utf8'),
      clave,
      Buffer.from(String(firmaBase64), 'base64')
    );
    return valida ? { ok: true, motivo: 'valida' } : { ok: false, motivo: 'invalida' };
  } catch (e) {
    return { ok: false, motivo: 'error', error: e.message };
  }
}

module.exports = {
  canonico,
  firmarManifiesto,
  verificarFirmaManifiesto,
  leerClavePublica,
  ARCHIVO_CLAVE_PUBLICA
};
