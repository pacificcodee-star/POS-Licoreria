'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const observabilidad = require('../observabilidad');

test('registro de eventos oculta secretos y conserva el resto de detalles', async () => {
  const carpeta = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'licorpos-logs-'));
  try {
    const registro = observabilidad.crearRegistroEventos({ carpeta, fecha: () => new Date('2026-11-27T10:30:00Z') });
    await registro.registrar('error', 'restauracion', { mensaje: 'falló', password: 'super-secreto', token: 'abc', modulo: 'caja' });
    const lineas = await registro.listar();
    assert.equal(lineas.length, 1);
    const entrada = JSON.parse(lineas[0]);
    assert.equal(entrada.detalles.password, '[redactado]');
    assert.equal(entrada.detalles.token, '[redactado]');
    assert.equal(entrada.detalles.modulo, 'caja');
    assert.match(path.basename(registro.archivoActual()), /^licorpos-2026-11-27\.log$/);
  } finally {
    await fs.promises.rm(carpeta, { recursive: true, force: true });
  }
});

test('rotación de logs elimina archivos viejos y conserva los recientes', async () => {
  const carpeta = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'licorpos-logs-'));
  try {
    const viejo = path.join(carpeta, 'licorpos-2025-01-01.log');
    const reciente = path.join(carpeta, 'licorpos-2026-11-27.log');
    const ajeno = path.join(carpeta, 'no-es-log.txt');
    await fs.promises.writeFile(viejo, '{}\n');
    await fs.promises.writeFile(reciente, '{}\n');
    await fs.promises.writeFile(ajeno, 'x');
    const hace60Dias = new Date(Date.now() - 60 * 24 * 60 * 60 * 1000);
    await fs.promises.utimes(viejo, hace60Dias, hace60Dias);

    const registro = observabilidad.crearRegistroEventos({ carpeta });
    const eliminados = await registro.limpiar(30);

    assert.equal(eliminados, 1);
    assert.equal(fs.existsSync(viejo), false);
    assert.equal(fs.existsSync(reciente), true);
    assert.equal(fs.existsSync(ajeno), true);
  } finally {
    await fs.promises.rm(carpeta, { recursive: true, force: true });
  }
});

test('healthcheck resume base, respaldos, nube y actualizaciones', async () => {  const estado = await observabilidad.construirHealthcheck({
    version: '1.0.5',
    archivoBaseDatos: __filename,
    obtenerConteos: async () => ({ ventas: 3 }),
    estadoRespaldo: async () => ({ enabled: true, lastError: null }),
    firebaseSync: { status: () => ({ configured: true, lastError: null }) },
    actualizaciones: { estadoResumen: async () => ({ lastResult: 'ok' }) }
  });
  assert.equal(estado.ok, true);
  assert.equal(estado.baseDatos.tablas.ventas, 3);
  assert.equal(estado.respaldo.enabled, true);
  assert.equal(estado.nube.configured, true);
  assert.equal(estado.actualizaciones.lastResult, 'ok');
});

test('healthcheck marca errores de respaldo como problema', async () => {
  const estado = await observabilidad.construirHealthcheck({
    archivoBaseDatos: __filename,
    estadoRespaldo: async () => ({ enabled: true, lastError: 'sin espacio' })
  });
  assert.equal(estado.ok, false);
  assert.ok(estado.problemas.some((p) => /respaldo/i.test(p)));
});

test('rotación por tamaño conserva el archivo anterior cuando el log crece demasiado', async () => {
  const carpeta = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'licorpos-logs-'));
  try {
    const registro = observabilidad.crearRegistroEventos({
      carpeta,
      maxBytesArchivo: 250,
      fecha: () => new Date('2026-11-27T10:30:00Z')
    });
    for (let i = 0; i < 10; i++) {
      await registro.registrar('error', 'bucle', { i, texto: 'x'.repeat(60) });
    }
    const actual = await fs.promises.stat(registro.archivoActual());
    assert.ok(actual.size <= 250);
    assert.equal(fs.existsSync(registro.archivoActual() + '.1'), true);
  } finally {
    await fs.promises.rm(carpeta, { recursive: true, force: true });
  }
});

test('un Error registrado conserva su mensaje en vez de quedar vacío', () => {
  const limpio = observabilidad.sanitizarDetalles({ error: new Error('falló la lectura'), modulo: 'caja' });
  assert.equal(limpio.error.mensaje, 'falló la lectura');
  assert.equal(limpio.modulo, 'caja');
});
