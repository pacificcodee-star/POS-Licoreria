'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const flujos = require('../flujos-criticos');

const IDS = ['venta', 'caja', 'productos', 'historial', 'sucursales'];
const CAJERO = ['venta', 'caja', 'historial'];

test('venta calcula servicio, cambio y comisión sin permitir servicio mayor al pago', () => {
  const resultado = flujos.calcularVenta({
    items: [{ precio: 12.5, cantidad: 2 }, { precio: 3.25, cantidad: 1 }],
    incluirServicio: true,
    pagoCon: 35,
    comisionPorcentaje: 10,
    conMesero: true
  });
  assert.equal(resultado.subtotal, 28.25);
  assert.equal(resultado.propina, 2.83);
  assert.equal(resultado.total, 31.08);
  assert.equal(resultado.cambio, 3.92);
  assert.equal(resultado.comisionMonto, 2.83);

  const sinEfectivo = flujos.calcularVenta({
    items: [{ precio: 100, cantidad: 1 }],
    incluirServicio: true,
    pagoCon: 100,
    comisionPorcentaje: 10,
    conMesero: false
  });
  assert.equal(sinEfectivo.propina, 0);
  assert.equal(sinEfectivo.cambio, 0);
  assert.equal(sinEfectivo.comisionMonto, 0);
});

test('compra calcula totales y rechaza cantidades inválidas', () => {
  const preparada = flujos.prepararCompra([
    { producto_id: 1, nombre: 'Ron', cantidad: 2, costo_unitario: 12.345, lote: 'A1' },
    { producto_id: 2, nombre: 'Cerveza', cantidad: 3, costo_unitario: 4.2 }
  ]);
  assert.equal(preparada.total, 37.29);
  assert.equal(preparada.items[0].subtotal, 24.69);
  assert.throws(() => flujos.prepararCompra([{ producto_id: 1, cantidad: 0, costo_unitario: 1 }]), /Cantidad inválida/);
  assert.throws(() => flujos.prepararCompra([{ producto_id: 1, cantidad: 1, costo_unitario: -1 }]), /Costo inválido/);
});

test('caja descuenta devoluciones en efectivo del esperado', () => {
  const totales = flujos.calcularTotalesCaja({
    base: 100,
    efectivoVentas: 250,
    ingresos: 20,
    retiros: 30,
    devolucionesEfectivo: 15.5
  });
  assert.equal(totales.esperado, 324.5);
});

test('devolución respeta lo vendido y lo ya devuelto', () => {
  const originales = [
    { producto_id: 7, nombre: 'Vino', cantidad: 2, precio_unitario: 10 },
    { producto_id: 7, nombre: 'Vino', cantidad: 1, precio_unitario: 12 }
  ];
  const previos = [{ producto_id: 7, cantidad: 1 }];
  const preparada = flujos.prepararDevolucion([{ producto_id: 7, cantidad: 1 }], originales, previos);
  assert.equal(preparada.total, 10.67);
  assert.throws(() => flujos.prepararDevolucion([{ producto_id: 7, cantidad: 3 }], originales, previos), /supera lo disponible/);
  assert.throws(() => flujos.prepararDevolucion([{ producto_id: 8, cantidad: 1 }], originales, []), /no pertenece/);
  assert.throws(() => flujos.prepararDevolucion([], originales, []), /Selecciona al menos/);
});

test('transferencia valida stock de origen y productos repetidos', () => {
  const stock = [{ producto_id: 1, cantidad: 5 }];
  const preparada = flujos.validarTransferencia([{ producto_id: 1, cantidad: 2, nombre: 'Ron' }], stock);
  assert.equal(preparada[0].cantidad, 2);
  assert.throws(() => flujos.validarTransferencia([{ producto_id: 1, cantidad: 6 }], stock), /Stock insuficiente/);
  assert.throws(() => flujos.validarTransferencia([{ producto_id: 1, cantidad: 1 }, { producto_id: 1, cantidad: 1 }], stock), /repetido/);
});

test('licencia bloquea suspendidos, inactivos y vencidos fuera de gracia', () => {
  const ahora = new Date('2026-11-27T10:00:00');
  assert.equal(flujos.evaluarAccesoLicencia({ estado: 'SUSPENDIDO', ahora }), 'SUSPENDIDO');
  assert.equal(flujos.evaluarAccesoLicencia({ estado: 'ACTIVO', activo: 0, ahora }), 'INACTIVO');
  assert.equal(flujos.evaluarAccesoLicencia({ estado: 'ACTIVO', activo: 1, fechaVencimiento: '2026-11-01', diasMora: 5, ahora }), 'VENCIDO');
  assert.equal(flujos.evaluarAccesoLicencia({ estado: 'ACTIVO', activo: 1, fechaVencimiento: '2026-11-26', diasMora: 5, ahora }), null);
});

test('sucursales solo queda habilitada en todos los módulos del plan superior', () => {
  const ids = IDS;
  assert.equal(flujos.moduloHabilitado(['venta', 'caja', 'productos', 'historial'], 'sucursales', ids, CAJERO), false);
  assert.equal(flujos.moduloHabilitado(ids, 'sucursales', ids, CAJERO), true);
  assert.deepEqual(flujos.intersecarModulos(['venta', 'sucursales'], ['venta', 'caja'], ids, CAJERO), ['venta', 'caja']);
});

test('el plan superior permite máximo 2 sucursales adicionales a la principal', () => {
  assert.equal(flujos.limiteSucursalesAlcanzado(0), false);
  assert.equal(flujos.limiteSucursalesAlcanzado(1), false);
  assert.equal(flujos.limiteSucursalesAlcanzado(2), true);
  assert.equal(flujos.limiteSucursalesAlcanzado(3), true);
  assert.equal(flujos.limiteSucursalesAlcanzado(1, 3), false);
  assert.equal(flujos.limiteSucursalesAlcanzado(3, 3), true);
  assert.equal(flujos.limiteSucursalesAlcanzado(0, 0), true);
});

test('verificación de respaldo detecta diferencias en tablas críticas', () => {
  const respaldo = { ventas: 10, productos: 5 };
  const actual = { ventas: 10, productos: 4 };
  const resultado = flujos.verificarConteosRespaldo(respaldo, actual, ['ventas', 'productos']);
  assert.equal(resultado.ok, false);
  assert.deepEqual(resultado.diferencias[0], { tabla: 'productos', respaldo: 5, actual: 4 });
  assert.equal(flujos.verificarConteosRespaldo(respaldo, { ventas: 10, productos: 5 }).ok, true);
});

test('compra rechaza productos sin id válido', () => {
  assert.throws(() => flujos.prepararCompra([{ nombre: 'Ron', cantidad: 1, costo_unitario: 5 }]), /Producto inválido/);
  assert.throws(() => flujos.prepararCompra([{ producto_id: 'x', cantidad: 1, costo_unitario: 5 }]), /Producto inválido/);
  assert.throws(() => flujos.prepararCompra([{ producto_id: -2, cantidad: 1, costo_unitario: 5 }]), /Producto inválido/);
});

test('transferencia suma el stock cuando llega en varias filas del mismo producto', () => {
  const stock = [{ producto_id: 1, cantidad: 2 }, { producto_id: 1, cantidad: 3 }];
  const preparada = flujos.validarTransferencia([{ producto_id: 1, cantidad: 5 }], stock);
  assert.equal(preparada[0].cantidad, 5);
  assert.throws(() => flujos.validarTransferencia([{ producto_id: 1, cantidad: 6 }], stock), /Stock insuficiente/);
});

test('licencia no acorta la gracia con días de mora negativos', () => {
  const ahora = new Date('2026-10-15T10:00:00');
  assert.equal(flujos.evaluarAccesoLicencia({ activo: 1, fechaVencimiento: '2026-10-20', diasMora: -10, ahora }), null);
  assert.equal(flujos.evaluarAccesoLicencia({ activo: 1, fechaVencimiento: '2026-10-20', diasMora: 0, ahora }), null);
});
