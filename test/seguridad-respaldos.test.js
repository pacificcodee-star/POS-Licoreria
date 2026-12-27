const test = require('node:test');
const assert = require('node:assert');
const {
  esBufferCifrado,
  cifrarBuffer,
  descifrarBuffer
} = require('../seguridad-respaldos');

const PASSWORD = 'clave-segura-123';
const DATOS = Buffer.from('SQLite format 3\0contenido-de-prueba-de-la-base-de-datos', 'utf8');

test('cifra y descifra un buffer correctamente', () => {
  const cifrado = cifrarBuffer(DATOS, PASSWORD);
  assert.ok(esBufferCifrado(cifrado));
  assert.notDeepStrictEqual(cifrado, DATOS);
  assert.deepStrictEqual(descifrarBuffer(cifrado, PASSWORD), DATOS);
});

test('rechaza una contraseña incorrecta', () => {
  const cifrado = cifrarBuffer(DATOS, PASSWORD);
  assert.throws(() => descifrarBuffer(cifrado, 'otra-clave'), /Contraseña incorrecta|dañado/);
});

test('detecta manipulación del contenido cifrado', () => {
  const cifrado = cifrarBuffer(DATOS, PASSWORD);
  cifrado[cifrado.length - 1] ^= 0xff;
  assert.throws(() => descifrarBuffer(cifrado, PASSWORD), /Contraseña incorrecta|dañado/);
});

test('exige contraseña no vacía', () => {
  assert.throws(() => cifrarBuffer(DATOS, ''), /no puede estar vacía/);
  assert.throws(() => descifrarBuffer(cifrarBuffer(DATOS, PASSWORD), ''), /no puede estar vacía/);
});

test('rechaza datos que no son un respaldo cifrado', () => {
  assert.strictEqual(esBufferCifrado(DATOS), false);
  assert.throws(() => descifrarBuffer(DATOS, PASSWORD), /no tiene formato/);
});

test('dos cifrados del mismo contenido generan salidas distintas', () => {
  const a = cifrarBuffer(DATOS, PASSWORD);
  const b = cifrarBuffer(DATOS, PASSWORD);
  assert.notDeepStrictEqual(a, b);
  assert.deepStrictEqual(descifrarBuffer(a, PASSWORD), DATOS);
  assert.deepStrictEqual(descifrarBuffer(b, PASSWORD), DATOS);
});
