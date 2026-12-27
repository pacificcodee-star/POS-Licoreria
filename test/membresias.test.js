'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const flujos = require('../flujos-criticos');

const fuenteMain = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');

function bloqueArray(nombre) {
  const marca = 'const ' + nombre + ' = [';
  const inicio = fuenteMain.indexOf(marca);
  assert.notEqual(inicio, -1, 'No se encontró ' + nombre + ' en main.js');
  const desde = inicio + marca.length - 1;
  let profundidad = 0;
  for (let i = desde; i < fuenteMain.length; i++) {
    if (fuenteMain[i] === '[') profundidad++;
    else if (fuenteMain[i] === ']') {
      profundidad--;
      if (profundidad === 0) return fuenteMain.slice(desde, i + 1);
    }
  }
  throw new Error('No se pudo cerrar ' + nombre);
}

function funcionFuente(nombre) {
  const marca = 'function ' + nombre + '(';
  const inicio = fuenteMain.indexOf(marca);
  assert.notEqual(inicio, -1, 'No se encontró la función ' + nombre + ' en main.js');
  const llave = fuenteMain.indexOf('{', inicio);
  let profundidad = 0;
  for (let i = llave; i < fuenteMain.length; i++) {
    if (fuenteMain[i] === '{') profundidad++;
    else if (fuenteMain[i] === '}') {
      profundidad--;
      if (profundidad === 0) return fuenteMain.slice(inicio, i + 1);
    }
  }
  throw new Error('No se pudo cerrar la función ' + nombre);
}

const MODULOS_SISTEMA = new Function('return ' + bloqueArray('MODULOS_SISTEMA'))();
const MODULOS_IDS = MODULOS_SISTEMA.map((m) => m.id);
const MODULOS_CAJERO = new Function('return ' + bloqueArray('MODULOS_CAJERO'))();
const MEMBRESIAS_BASE = new Function('MODULOS_IDS', 'return ' + bloqueArray('MEMBRESIAS_BASE'))(MODULOS_IDS);
const MAX_SUCURSALES = Number(/const MAX_SUCURSALES_ADICIONALES = (\d+)/.exec(fuenteMain)[1]);
const montoPorMembresia = new Function('return ' + funcionFuente('montoPorMembresia'))();
const mesesPorDias = new Function('return ' + funcionFuente('mesesPorDias'))();
const diasPorMeses = new Function('return ' + funcionFuente('diasPorMeses'))();

const plan = (nombre) => MEMBRESIAS_BASE.find((m) => m.nombre === nombre);
const modulosDelPlan = (m) => flujos.normalizarModulos(m.modulos, 'admin', MODULOS_IDS, MODULOS_CAJERO);

test('existen las tres membresías base con su precio', () => {
  assert.deepEqual(MEMBRESIAS_BASE.map((m) => m.nombre), ['Básica', 'Estándar', 'Premium']);
  assert.deepEqual(MEMBRESIAS_BASE.map((m) => m.precio), [30000, 55000, 80000]);
  for (const m of MEMBRESIAS_BASE) assert.ok(String(m.descripcion || '').length > 0, m.nombre + ' sin descripción');
});

test('Básica habilita solo ventas, caja, inventario, clientes y comprobantes', () => {
  const mods = modulosDelPlan(plan('Básica'));
  for (const id of ['venta', 'caja', 'productos', 'categorias', 'clientes', 'historial']) {
    assert.ok(mods.includes(id), 'Básica debería incluir ' + id);
  }
  for (const id of ['mesas', 'meseros', 'compras', 'gastos', 'reportes', 'comisiones', 'sucursales']) {
    assert.ok(!mods.includes(id), 'Básica no debería incluir ' + id);
  }
});

test('Estándar agrega mesas, meseros, compras, gastos y reportes', () => {
  const mods = modulosDelPlan(plan('Estándar'));
  for (const id of ['mesas', 'meseros', 'compras', 'gastos', 'reportes']) {
    assert.ok(mods.includes(id), 'Estándar debería incluir ' + id);
  }
  for (const id of ['comisiones', 'sucursales']) {
    assert.ok(!mods.includes(id), 'Estándar no debería incluir ' + id);
  }
});

test('Premium habilita todos los módulos del sistema', () => {
  const mods = modulosDelPlan(plan('Premium')).slice().sort();
  assert.deepEqual(mods, MODULOS_IDS.slice().sort());
});

test('solo Premium incluye sucursales y permite 2 adicionales a la principal', () => {
  for (const m of MEMBRESIAS_BASE) {
    const incluye = modulosDelPlan(m).includes('sucursales');
    assert.equal(incluye, m.nombre === 'Premium', m.nombre + ': sucursales mal habilitado');
  }
  assert.equal(plan('Básica').max_sucursales, 0);
  assert.equal(plan('Estándar').max_sucursales, 0);
  assert.equal(plan('Premium').max_sucursales, MAX_SUCURSALES);
  assert.equal(MAX_SUCURSALES, 2);
  assert.equal(flujos.limiteSucursalesAlcanzado(1, plan('Premium').max_sucursales), false);
  assert.equal(flujos.limiteSucursalesAlcanzado(2, plan('Premium').max_sucursales), true);
  assert.equal(flujos.limiteSucursalesAlcanzado(0, plan('Básica').max_sucursales), true);
});

test('ningún usuario recibe módulos fuera de su membresía en ningún plan', () => {
  for (const m of MEMBRESIAS_BASE) {
    const otorgados = flujos.intersecarModulos(MODULOS_IDS, m.modulos, MODULOS_IDS, MODULOS_CAJERO);
    for (const id of otorgados) assert.ok(m.modulos.includes(id), m.nombre + ': recibió ' + id + ' fuera del plan');
    assert.equal(otorgados.includes('sucursales'), m.nombre === 'Premium', m.nombre + ': sucursales');
  }
});

test('el cajero por defecto solo recibe módulos de su conjunto en todos los planes', () => {
  for (const m of MEMBRESIAS_BASE) {
    const porDefecto = flujos.intersecarModulos(MODULOS_CAJERO, m.modulos, MODULOS_IDS, MODULOS_CAJERO);
    for (const id of porDefecto) assert.ok(MODULOS_CAJERO.includes(id), m.nombre + ': cajero recibió ' + id);
    assert.ok(!porDefecto.includes('sucursales'), m.nombre + ': cajero recibió sucursales');
    assert.ok(!porDefecto.includes('reportes'), m.nombre + ': cajero recibió reportes');
  }
});

test('el admin solo recibe los módulos del plan al que pertenece', () => {
  assert.ok(!flujos.normalizarModulos(plan('Básica').modulos, 'admin', MODULOS_IDS, MODULOS_CAJERO).includes('reportes'));
  assert.ok(flujos.normalizarModulos(plan('Premium').modulos, 'admin', MODULOS_IDS, MODULOS_CAJERO).includes('reportes'));
  assert.deepEqual(flujos.normalizarModulos(null, 'admin', MODULOS_IDS, MODULOS_CAJERO).slice().sort(), MODULOS_IDS.slice().sort());

  const recortados = flujos.intersecarModulos(['venta', 'reportes', 'sucursales'], plan('Básica').modulos, MODULOS_IDS, MODULOS_CAJERO);
  assert.deepEqual(recortados.sort(), ['caja', 'venta']);
});

test('los módulos de cada plan sobreviven el guardado como JSON en la base', () => {
  for (const m of MEMBRESIAS_BASE) {
    const guardado = JSON.stringify(modulosDelPlan(m));
    const leido = flujos.normalizarModulos(guardado, 'admin', MODULOS_IDS, MODULOS_CAJERO);
    assert.deepEqual(leido.slice().sort(), modulosDelPlan(m).slice().sort(), m.nombre);
  }
});

test('el cobro por membresía multiplica el precio mensual por los meses contratados', () => {
  assert.equal(montoPorMembresia(30000, 1), 30000);
  assert.equal(montoPorMembresia(30000, 3), 90000);
  assert.equal(montoPorMembresia(55000, 12), 660000);
  assert.equal(montoPorMembresia(80000, 0), 80000);
  assert.equal(montoPorMembresia(-5, 2), 0);
  assert.equal(montoPorMembresia('30000', '2'), 60000);
});

test('la conversión entre días y meses de licencia es consistente', () => {
  assert.equal(mesesPorDias(30), 1);
  assert.equal(mesesPorDias(29), 1);
  assert.equal(mesesPorDias(59), 1);
  assert.equal(mesesPorDias(60), 2);
  assert.equal(mesesPorDias(365), 12);
  assert.equal(diasPorMeses(1), 30);
  assert.equal(diasPorMeses(3), 90);
  assert.equal(diasPorMeses(0), 30);
  assert.equal(diasPorMeses('2'), 60);
});
