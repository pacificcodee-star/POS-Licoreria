const crypto = require('crypto');
const fs = require('fs');
const fsp = fs.promises;

const MAGIC = Buffer.from('LICORPOS-ENC-v1\0', 'latin1');
const VERSION = 1;
const SALT_LEN = 16;
const IV_LEN = 12;
const TAG_LEN = 16;
const HEADER_LEN = MAGIC.length + 1 + SALT_LEN + IV_LEN + TAG_LEN;

function esBufferCifrado(buf) {
  return Buffer.isBuffer(buf) && buf.length >= MAGIC.length && buf.subarray(0, MAGIC.length).equals(MAGIC);
}

function derivarClave(password, salt) {
  if (typeof password !== 'string' || !password) {
    throw new Error('La contraseña del respaldo no puede estar vacía.');
  }
  return crypto.scryptSync(password, salt, 32, { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
}

function cifrarBuffer(plano, password) {
  if (!Buffer.isBuffer(plano)) plano = Buffer.from(plano);
  const salt = crypto.randomBytes(SALT_LEN);
  const iv = crypto.randomBytes(IV_LEN);
  const clave = derivarClave(password, salt);
  const cipher = crypto.createCipheriv('aes-256-gcm', clave, iv);
  const cuerpo = Buffer.concat([cipher.update(plano), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([MAGIC, Buffer.from([VERSION]), salt, iv, tag, cuerpo]);
}

function descifrarBuffer(cifrado, password) {
  if (!esBufferCifrado(cifrado)) {
    throw new Error('El archivo no tiene formato de respaldo cifrado de LicorPOS.');
  }
  if (cifrado.length < HEADER_LEN) {
    throw new Error('El respaldo cifrado está incompleto o dañado.');
  }
  let offset = MAGIC.length;
  const version = cifrado[offset]; offset += 1;
  if (version !== VERSION) {
    throw new Error('Versión de cifrado de respaldo no soportada.');
  }
  const salt = cifrado.subarray(offset, offset + SALT_LEN); offset += SALT_LEN;
  const iv = cifrado.subarray(offset, offset + IV_LEN); offset += IV_LEN;
  const tag = cifrado.subarray(offset, offset + TAG_LEN); offset += TAG_LEN;
  const cuerpo = cifrado.subarray(offset);
  const clave = derivarClave(password, salt);
  const decipher = crypto.createDecipheriv('aes-256-gcm', clave, iv);
  decipher.setAuthTag(tag);
  try {
    return Buffer.concat([decipher.update(cuerpo), decipher.final()]);
  } catch (_) {
    throw new Error('Contraseña incorrecta o respaldo dañado.');
  }
}

async function archivoEstaCifrado(ruta) {
  let fh = null;
  try {
    fh = await fsp.open(ruta, 'r');
    const buf = Buffer.alloc(MAGIC.length);
    const { bytesRead } = await fh.read(buf, 0, MAGIC.length, 0);
    return bytesRead === MAGIC.length && buf.equals(MAGIC);
  } catch (e) {
    throw new Error('No se pudo leer el archivo de respaldo: ' + (e && e.message ? e.message : e));
  } finally {
    if (fh) { try { await fh.close(); } catch (_) {} }
  }
}

async function cifrarArchivo(rutaOrigen, password, rutaDestino) {
  const plano = await fsp.readFile(rutaOrigen);
  await fsp.writeFile(rutaDestino, cifrarBuffer(plano, password));
}

async function descifrarArchivo(rutaOrigen, password, rutaDestino) {
  const cifrado = await fsp.readFile(rutaOrigen);
  await fsp.writeFile(rutaDestino, descifrarBuffer(cifrado, password));
}

module.exports = {
  MAGIC,
  esBufferCifrado,
  cifrarBuffer,
  descifrarBuffer,
  archivoEstaCifrado,
  cifrarArchivo,
  descifrarArchivo
};
