'use strict';

function numero(valor) {
  const numero = Number(valor);
  return Number.isFinite(numero) ? numero : 0;
}

function redondear2(valor) {
  return Math.round((numero(valor) + Number.EPSILON) * 100) / 100;
}

function normalizarModulos(valor, rol, idsSistema, idsCajero) {
  const sistema = (idsSistema || []).map(String);
  const cajero = idsCajero || [];
  let lista = valor;
  if (typeof lista === 'string') {
    try { lista = JSON.parse(lista); } catch (_) { lista = null; }
  }
  if (!Array.isArray(lista)) lista = rol === 'admin' ? sistema.slice() : cajero.slice();
  const permitidos = new Set(sistema);
  const limpios = [...new Set(lista.map(String).filter((id) => permitidos.has(id)))];
  if (limpios.includes('venta') && !limpios.includes('caja') && permitidos.has('caja')) limpios.push('caja');
  return limpios;
}

function intersecarModulos(solicitados, permitidos, idsSistema, idsCajero) {
  const lista = normalizarModulos(solicitados, 'cajero', idsSistema, idsCajero);
  if (!permitidos) return lista;
  const conjunto = new Set(normalizarModulos(permitidos, 'cajero', idsSistema, idsCajero));
  const resultado = lista.filter((id) => conjunto.has(id));
  if (resultado.includes('venta') && !resultado.includes('caja') && conjunto.has('caja')) resultado.push('caja');
  return resultado;
}

function moduloHabilitado(modulosPlan, modulo, idsSistema, idsCajero) {
  return normalizarModulos(modulosPlan, 'cajero', idsSistema, idsCajero).includes(String(modulo));
}

function calcularVenta(datos = {}) {
  const items = Array.isArray(datos.items) ? datos.items : [];
  const esFiado = !!datos.esFiado;
  const pagoCon = esFiado ? 0 : numero(datos.pagoCon);
  const subtotal = redondear2(items.reduce((suma, item) => suma + numero(item.precio) * numero(item.cantidad), 0));
  const incluyeServicio = !esFiado && !!datos.incluirServicio;
  const servicioBase = incluyeServicio ? redondear2(subtotal * 0.1) : 0;
  const maxServicio = esFiado ? 0 : redondear2(Math.max(0, pagoCon - subtotal));
  const propina = Math.min(servicioBase, maxServicio);
  const total = redondear2(subtotal + propina);
  const cambio = esFiado ? 0 : redondear2(Math.max(0, pagoCon - total));
  const comisionMonto = datos.conMesero ? Math.round(subtotal * numero(datos.comisionPorcentaje)) / 100 : 0;
  return { subtotal, propina, total, cambio, comisionMonto };
}

function prepararCompra(items) {
  const lista = Array.isArray(items) ? items : [];
  if (!lista.length) throw new Error('Agregue al menos un producto a la compra');
  const preparados = [];
  let total = 0;
  for (const item of lista) {
    const nombre = String((item && item.nombre) || 'Producto');
    const productoId = Number(item && item.producto_id);
    const cantidad = numero(item && item.cantidad);
    const costo = numero(item && item.costo_unitario);
    if (!Number.isInteger(productoId) || productoId <= 0) throw new Error('Producto inválido en la compra: ' + nombre);
    if (!Number.isFinite(Number(item && item.cantidad)) || cantidad <= 0) throw new Error('Cantidad inválida para ' + nombre);
    if (!Number.isFinite(Number(item && item.costo_unitario)) || costo < 0) throw new Error('Costo inválido para ' + nombre);
    const subtotal = redondear2(cantidad * costo);
    total += subtotal;
    preparados.push({
      producto_id: productoId,
      nombre,
      cantidad,
      costo_unitario: costo,
      subtotal,
      lote: String((item && item.lote) || '').trim() || null,
      fecha_vencimiento: String((item && item.fecha_vencimiento) || '').trim() || null
    });
  }
  return { items: preparados, total: redondear2(total) };
}

function calcularTotalesCaja(datos = {}) {
  const base = numero(datos.base);
  const efectivoVentas = numero(datos.efectivoVentas);
  const ingresos = numero(datos.ingresos);
  const retiros = numero(datos.retiros);
  const devolucionesEfectivo = numero(datos.devolucionesEfectivo);
  return {
    base,
    efectivoVentas,
    ingresos,
    retiros,
    devolucionesEfectivo,
    esperado: redondear2(base + efectivoVentas + ingresos - retiros - devolucionesEfectivo)
  };
}

function prepararDevolucion(items, originales, devueltosPrevios) {
  const solicitados = new Map();
  for (const item of (Array.isArray(items) ? items : [])) {
    const productoId = Number(item && item.producto_id);
    const cantidad = Number(item && item.cantidad);
    if (!Number.isFinite(productoId) || productoId <= 0) throw new Error('Producto inválido en la devolución');
    if (!Number.isFinite(cantidad) || cantidad <= 0) throw new Error('Cantidad inválida en la devolución');
    solicitados.set(productoId, (solicitados.get(productoId) || 0) + cantidad);
  }
  if (!solicitados.size) throw new Error('Selecciona al menos un producto a devolver');

  const previos = new Map();
  for (const fila of (Array.isArray(devueltosPrevios) ? devueltosPrevios : [])) {
    const productoId = Number(fila.producto_id);
    previos.set(productoId, (previos.get(productoId) || 0) + numero(fila.cantidad));
  }

  const lineas = Array.isArray(originales) ? originales : [];
  const preparados = [];
  let total = 0;
  for (const [productoId, cantidad] of solicitados) {
    const pertenece = lineas.filter((linea) => Number(linea.producto_id) === productoId);
    if (!pertenece.length) throw new Error('Uno de los productos no pertenece a la venta');
    const cantidadVendida = pertenece.reduce((suma, linea) => suma + numero(linea.cantidad), 0);
    const valorVendido = pertenece.reduce((suma, linea) => suma + numero(linea.precio_unitario) * numero(linea.cantidad), 0);
    const disponible = cantidadVendida - (previos.get(productoId) || 0);
    if (cantidad > disponible + 0.0001) {
      throw new Error('La cantidad a devolver de ' + (pertenece[0].nombre || 'producto') + ' supera lo disponible (' + disponible + ')');
    }
    const precioUnitario = cantidadVendida ? valorVendido / cantidadVendida : 0;
    const subtotal = redondear2(cantidad * precioUnitario);
    total += subtotal;
    preparados.push({
      producto_id: productoId,
      nombre: pertenece[0].nombre || '',
      cantidad,
      precio_unitario: precioUnitario,
      subtotal
    });
  }
  return { items: preparados, total: redondear2(total) };
}

function validarTransferencia(items, stockOrigen) {
  const origen = new Map();
  for (const fila of (Array.isArray(stockOrigen) ? stockOrigen : [])) {
    const id = Number(fila.producto_id);
    origen.set(id, (origen.get(id) || 0) + numero(fila.cantidad));
  }
  const vistos = new Set();
  const preparados = [];
  for (const item of (Array.isArray(items) ? items : [])) {
    const productoId = Number(item && item.producto_id);
    const cantidad = Number(item && item.cantidad);
    if (!Number.isFinite(productoId) || productoId <= 0) throw new Error('Producto inválido en la transferencia');
    if (!Number.isFinite(cantidad) || cantidad <= 0) throw new Error('Cantidad inválida en la transferencia');
    if (vistos.has(productoId)) throw new Error('El producto ' + productoId + ' está repetido en la transferencia');
    vistos.add(productoId);
    const disponible = origen.get(productoId) || 0;
    if (cantidad > disponible + 0.0001) throw new Error('Stock insuficiente en la bodega de origen para el producto ' + productoId);
    preparados.push({ producto_id: productoId, cantidad, nombre: String((item && item.nombre) || '') });
  }
  if (!preparados.length) throw new Error('Agregue al menos un producto a la transferencia');
  return preparados;
}

function evaluarAccesoLicencia(datos = {}) {
  if (String(datos.estado || '').toUpperCase() === 'SUSPENDIDO') return 'SUSPENDIDO';
  if (datos.activo !== undefined && Number(datos.activo) === 0) return 'INACTIVO';
  if (!datos.fechaVencimiento) return null;
  const partes = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(datos.fechaVencimiento));
  if (!partes) return null;
  const vencimiento = new Date(Number(partes[1]), Number(partes[2]) - 1, Number(partes[3]), 23, 59, 59, 999);
  if (isNaN(vencimiento.getTime())) return null;
  const corte = new Date(vencimiento);
  corte.setDate(corte.getDate() + Math.max(0, numero(datos.diasMora)));
  const ahora = datos.ahora instanceof Date ? datos.ahora : new Date();
  return ahora > corte ? 'VENCIDO' : null;
}

function limiteSucursalesAlcanzado(cantidadAdicionales, maximo) {
  const tope = maximo === undefined ? 2 : numero(maximo);
  return numero(cantidadAdicionales) >= tope;
}

function verificarConteosRespaldo(conteosRespaldo, conteosActuales, tablasCriticas) {
  const respaldo = conteosRespaldo || {};
  const actuales = conteosActuales || {};
  const tablas = (Array.isArray(tablasCriticas) && tablasCriticas.length)
    ? tablasCriticas.slice()
    : Object.keys(respaldo);
  const diferencias = [];
  for (const tabla of tablas) {
    const esperado = respaldo[tabla];
    const obtenido = actuales[tabla];
    if (esperado === null || esperado === undefined || obtenido === null || obtenido === undefined || Number(esperado) !== Number(obtenido)) {
      diferencias.push({ tabla, respaldo: esperado === undefined ? null : esperado, actual: obtenido === undefined ? null : obtenido });
    }
  }
  return { ok: diferencias.length === 0, tablas, diferencias };
}

module.exports = {
  numero,
  redondear2,
  normalizarModulos,
  intersecarModulos,
  moduloHabilitado,
  calcularVenta,
  prepararCompra,
  calcularTotalesCaja,
  prepararDevolucion,
  validarTransferencia,
  evaluarAccesoLicencia,
  limiteSucursalesAlcanzado,
  verificarConteosRespaldo
};
