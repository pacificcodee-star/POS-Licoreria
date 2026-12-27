const test = require('node:test');
const assert = require('node:assert');
const { cifrar, descifrar } = require('../credenciales');

test('cifra y descifra un texto correctamente', () => {
  const original = 'contraseña-secreta-123';
  const cifrado = cifrar(original);
  assert.ok(cifrado.startsWith('enc:v1:'));
  assert.notStrictEqual(cifrado, original);
  assert.strictEqual(descifrar(cifrado), original);
});

test('devuelve null al cifrar valores vacíos', () => {
  assert.strictEqual(cifrar(''), null);
  assert.strictEqual(cifrar(null), null);
  assert.strictEqual(cifrar(undefined), null);
});

test('devuelve cadena vacía al descifrar valores inválidos', () => {
  assert.strictEqual(descifrar(''), '');
  assert.strictEqual(descifrar(null), '');
  assert.strictEqual(descifrar('texto-plano'), '');
  assert.strictEqual(descifrar('enc:v1:invalido'), '');
});

test('detecta manipulación del texto cifrado', () => {
  const cifrado = cifrar('dato-original');
  const partes = cifrado.slice('enc:v1:'.length).split(':');
  const alterado = 'enc:v1:' + partes[0] + ':' + partes[1] + ':' +
    Buffer.from('otro contenido').toString('base64');
  assert.strictEqual(descifrar(alterado), '');
});

test('dos cifrados del mismo texto usan IV distinto', () => {
  const a = cifrar('mismo-texto');
  const b = cifrar('mismo-texto');
  assert.notStrictEqual(a, b);
  assert.strictEqual(descifrar(a), 'mismo-texto');
  assert.strictEqual(descifrar(b), 'mismo-texto');
});
