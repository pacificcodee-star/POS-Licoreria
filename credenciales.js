const crypto = require('crypto');

const PREFIJO_V1 = 'enc:v1:';
const PREFIJO_V2 = 'enc:v2:';
const CLAVE_V1 = crypto.createHash('sha256').update('LicorPOS/credenciales/2026-11-02/v1').digest();
let claveV2 = null;

function configurarClave(valor) {
  if (valor === undefined || valor === null || valor === '') {
    claveV2 = null;
    return;
  }
  claveV2 = Buffer.isBuffer(valor) ? crypto.createHash('sha256').update(valor).digest() : crypto.createHash('sha256').update(String(valor)).digest();
}

function cifrarCon(clave, prefijo, texto) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', clave, iv);
  const datos = Buffer.concat([cipher.update(String(texto), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return prefijo + iv.toString('base64') + ':' + tag.toString('base64') + ':' + datos.toString('base64');
}

function descifrarCon(clave, valor, prefijo) {
  try {
    const partes = valor.slice(prefijo.length).split(':');
    if (partes.length !== 3) return '';
    const decipher = crypto.createDecipheriv('aes-256-gcm', clave, Buffer.from(partes[0], 'base64'));
    decipher.setAuthTag(Buffer.from(partes[1], 'base64'));
    return Buffer.concat([decipher.update(Buffer.from(partes[2], 'base64')), decipher.final()]).toString('utf8');
  } catch (_) {
    return '';
  }
}

function cifrar(texto) {
  if (texto === undefined || texto === null || texto === '') return null;
  if (claveV2) return cifrarCon(claveV2, PREFIJO_V2, texto);
  return cifrarCon(CLAVE_V1, PREFIJO_V1, texto);
}

function descifrar(valor) {
  if (!valor || typeof valor !== 'string') return '';
  if (valor.startsWith(PREFIJO_V2)) {
    if (!claveV2) return '';
    return descifrarCon(claveV2, valor, PREFIJO_V2);
  }
  if (valor.startsWith(PREFIJO_V1)) return descifrarCon(CLAVE_V1, valor, PREFIJO_V1);
  return '';
}

function esV1(valor) {
  return !!(valor && typeof valor === 'string' && valor.startsWith(PREFIJO_V1));
}

module.exports = { cifrar, descifrar, configurarClave, esV1 };
