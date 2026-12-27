'use strict';

const fs = require('fs');
const path = require('path');

const CLAVES_SENSIBLES = /(?:pass|password|clave|secret|token|credencial|licencia|codigo_licencia|apikey|api_key|authorization|cookie)/i;

function sanitizarDetalles(detalles) {
  if (detalles === null || detalles === undefined) return {};
  if (Array.isArray(detalles)) return detalles.map(sanitizarDetalles);
  if (typeof detalles !== 'object') return { valor: String(detalles).slice(0, 500) };
  const limpios = {};
  for (const [clave, valor] of Object.entries(detalles)) {
    if (CLAVES_SENSIBLES.test(String(clave))) {
      limpios[clave] = '[redactado]';
    } else if (valor instanceof Error) {
      limpios[clave] = { mensaje: String(valor.message || '').slice(0, 1000), stack: String(valor.stack || '').slice(0, 2000) };
    } else if (valor && typeof valor === 'object') {
      limpios[clave] = sanitizarDetalles(valor);
    } else {
      limpios[clave] = String(valor === undefined || valor === null ? '' : valor).slice(0, 1000);
    }
  }
  return limpios;
}

function crearRegistroEventos(opciones = {}) {
  const sistemaFs = opciones.fs || fs;
  const sistemaPath = opciones.path || path;
  const carpeta = opciones.carpeta || sistemaPath.join(process.cwd(), 'logs');
  const obtenerFecha = opciones.fecha || (() => new Date());
  const maxBytesArchivo = Math.max(0, Number(opciones.maxBytesArchivo) || 5 * 1024 * 1024);

  function archivoPara(fecha) {
    const dia = [fecha.getFullYear(), String(fecha.getMonth() + 1).padStart(2, '0'), String(fecha.getDate()).padStart(2, '0')].join('-');
    return sistemaPath.join(carpeta, 'licorpos-' + dia + '.log');
  }

  return {
    carpeta,
    archivoActual() { return archivoPara(obtenerFecha()); },
    async registrar(nivel, evento, detalles) {
      const fecha = obtenerFecha();
      const linea = JSON.stringify({
        fecha: fecha.toISOString(),
        nivel: String(nivel || 'info').toUpperCase(),
        evento: String(evento || 'evento'),
        detalles: sanitizarDetalles(detalles)
      }) + '\n';
      const ruta = archivoPara(fecha);
      await sistemaFs.promises.mkdir(carpeta, { recursive: true });
      // Rotación por tamaño: un día con errores en bucle no debe generar un archivo enorme.
      if (maxBytesArchivo) {
        try {
          const info = await sistemaFs.promises.stat(ruta);
          if (info.size + Buffer.byteLength(linea, 'utf8') > maxBytesArchivo) {
            const rotado = ruta + '.1';
            try { await sistemaFs.promises.unlink(rotado); } catch (_) {}
            await sistemaFs.promises.rename(ruta, rotado);
          }
        } catch (_) {}
      }
      await sistemaFs.promises.appendFile(ruta, linea, 'utf8');
      return linea;
    },
    async listar(limite = 50) {
      try {
        const contenido = await sistemaFs.promises.readFile(archivoPara(obtenerFecha()), 'utf8');
        return contenido.split('\n').filter(Boolean).slice(-Math.max(1, Number(limite) || 50));
      } catch (_) {
        return [];
      }
    },
    async limpiar(antiguedadDias = 30) {
      let eliminados = 0;
      try {
        const archivos = await sistemaFs.promises.readdir(carpeta);
        const limite = Date.now() - Math.max(1, Number(antiguedadDias) || 30) * 24 * 60 * 60 * 1000;
        for (const nombre of archivos) {
          if (!/^licorpos-\d{4}-\d{2}-\d{2}\.log(\.\d+)?$/.test(nombre)) continue;
          const ruta = sistemaPath.join(carpeta, nombre);
          try {
            const info = await sistemaFs.promises.stat(ruta);
            if (info.mtimeMs < limite) {
              await sistemaFs.promises.unlink(ruta);
              eliminados++;
            }
          } catch (_) {}
        }
      } catch (_) {}
      return eliminados;
    }
  };
}

async function construirHealthcheck(opciones = {}) {
  const ahora = opciones.ahora ? new Date(opciones.ahora) : new Date();
  const baseDatos = { ok: false, archivo: '', tamano: 0, tablas: null };
  if (opciones.archivoBaseDatos) {
    baseDatos.archivo = opciones.archivoBaseDatos;
    try {
      const estadisticas = await (opciones.fs || fs).promises.stat(opciones.archivoBaseDatos);
      baseDatos.tamano = estadisticas.size;
      baseDatos.ok = estadisticas.size > 0;
    } catch (_) {}
  }
  if (typeof opciones.obtenerConteos === 'function') {
    try { baseDatos.tablas = await opciones.obtenerConteos(); } catch (_) {}
  }

  let respaldo = null;
  if (typeof opciones.estadoRespaldo === 'function') {
    try { respaldo = await opciones.estadoRespaldo(); } catch (error) { respaldo = { error: error.message, lastError: error.message }; }
  }
  let nube = null;
  if (opciones.firebaseSync && typeof opciones.firebaseSync.status === 'function') {
    try { nube = opciones.firebaseSync.status(); } catch (_) {}
  }
  let actualizaciones = null;
  if (opciones.actualizaciones && typeof opciones.actualizaciones.estadoResumen === 'function') {
    try { actualizaciones = await opciones.actualizaciones.estadoResumen(); } catch (_) {}
  }

  const problemas = [];
  if (!baseDatos.ok) problemas.push('Base de datos no disponible');
  if (respaldo && respaldo.lastError) problemas.push('Último respaldo con errores');
  if (nube && nube.lastError) problemas.push('Sincronización en la nube con errores');
  if (actualizaciones && actualizaciones.lastResult && /error|fallid/i.test(String(actualizaciones.lastResult))) problemas.push('Actualizaciones con errores');

  return {
    ok: !problemas.length,
    version: opciones.version || '',
    fecha: ahora.toISOString(),
    baseDatos,
    respaldo,
    nube,
    actualizaciones,
    registro: opciones.registro && typeof opciones.registro.archivoActual === 'function' ? opciones.registro.archivoActual() : null,
    problemas
  };
}

module.exports = { sanitizarDetalles, crearRegistroEventos, construirHealthcheck };
