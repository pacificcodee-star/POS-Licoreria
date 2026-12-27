const { app, net } = require('electron');
const path = require('path');
const fs = require('fs');
const fsp = fs.promises;
const crypto = require('crypto');
const { spawn } = require('child_process');
const { fileURLToPath } = require('url');
const { verificarFirmaManifiesto } = require('./firma-actualizaciones');

const LIMITE_MANIFIESTO = 1024 * 1024;
const TIMEOUT_RED = 30000;

function versionActual() {
  return String(app.getVersion() || '0.0.0');
}

function compararVersiones(a, b) {
  const parse = (v) => {
    const s = String(v || '').trim().replace(/^v/i, '');
    const partes = s.split('-');
    const nums = partes[0].split('.').map((x) => parseInt(x, 10) || 0);
    while (nums.length < 3) nums.push(0);
    return { nums, pre: partes.slice(1).join('-') };
  };
  const A = parse(a);
  const B = parse(b);
  for (let i = 0; i < Math.max(A.nums.length, B.nums.length); i++) {
    const x = A.nums[i] || 0;
    const y = B.nums[i] || 0;
    if (x !== y) return x > y ? 1 : -1;
  }
  if (A.pre && !B.pre) return -1;
  if (!A.pre && B.pre) return 1;
  if (A.pre === B.pre) return 0;
  return A.pre > B.pre ? 1 : -1;
}

function esHttp(origen) {
  return /^https?:\/\//i.test(String(origen || ''));
}

function validarOrigen(origen) {
  const s = String(origen || '').trim();
  if (!s) throw new Error('Todavía no has configurado el origen de las actualizaciones.');
  if (/^https:\/\//i.test(s)) return s;
  if (/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?([/?#]|$)/i.test(s)) return s;
  if (/^http:\/\//i.test(s)) throw new Error('Por seguridad la dirección debe empezar por https://');
  if (/^file:\/\//i.test(s)) return fileURLToPath(s);
  if (/^[a-zA-Z]:[\\/]/.test(s) || /^\\\\/.test(s)) return s;
  throw new Error('La dirección debe ser https://, una carpeta del equipo o una carpeta compartida (\\\\servidor\\carpeta).');
}

function resolverArchivo(manifiesto, origen) {
  const archivo = String(manifiesto.file || '').trim();
  if (/^https?:\/\//i.test(archivo)) return archivo;
  if (!/^[A-Za-z0-9][A-Za-z0-9 ._/-]*\.exe$/i.test(archivo) || archivo.includes('..')) {
    throw new Error('El nombre del instalador en el manifiesto no es válido.');
  }
  if (esHttp(origen)) {
    return new URL(archivo, origen).toString();
  }
  return path.join(path.dirname(validarOrigen(origen)), archivo);
}

function avisarSinRomper(avisar, canal, data) {
  try { if (typeof avisar === 'function') avisar(canal, data); } catch (_) {}
}

function leerTextoHttp(url) {
  return new Promise((resolve, reject) => {
    let terminado = false;
    const fallar = (e) => {
      if (terminado) return;
      terminado = true;
      reject(e);
    };
    const req = net.request({ method: 'GET', url, redirect: 'follow' });
    const timer = setTimeout(() => {
      try { req.abort(); } catch (_) {}
      fallar(new Error('La conexión tardó demasiado. Revisa internet o la dirección configurada.'));
    }, TIMEOUT_RED);
    req.setHeader('Accept', 'application/json');
    req.setHeader('Cache-Control', 'no-cache');
    req.on('response', (res) => {
      if (res.statusCode !== 200) {
        clearTimeout(timer);
        try { res.resume(); } catch (_) {}
        return fallar(new Error('El servidor respondió con estado ' + res.statusCode + '.'));
      }
      const trozos = [];
      let total = 0;
      res.on('data', (chunk) => {
        total += chunk.length;
        if (total > LIMITE_MANIFIESTO) {
          clearTimeout(timer);
          try { req.abort(); } catch (_) {}
          return fallar(new Error('El archivo de actualización no es válido (demasiado grande).'));
        }
        trozos.push(chunk);
      });
      res.on('end', () => {
        if (terminado) return;
        terminado = true;
        clearTimeout(timer);
        resolve(Buffer.concat(trozos).toString('utf8'));
      });
      res.on('error', (e) => { clearTimeout(timer); fallar(new Error(e.message)); });
    });
    req.on('error', (e) => { clearTimeout(timer); fallar(new Error(e.message)); });
    req.end();
  });
}

async function leerManifiesto(origenConfigurado) {
  const origen = validarOrigen(origenConfigurado);
  let texto;
  if (esHttp(origen)) {
    const sep = origen.includes('?') ? '&' : '?';
    texto = await leerTextoHttp(origen + sep + 't=' + Date.now());
  } else {
    texto = await fsp.readFile(origen, 'utf8');
  }
  let datos;
  try { datos = JSON.parse(String(texto).replace(/^\uFEFF/, '')); } catch (_) {
    throw new Error('El archivo de actualizaciones (latest.json) está dañado o no es válido.');
  }
  const version = String(datos.version || '').trim();
  if (!/^\d+(\.\d+)*(-[0-9A-Za-z.-]+)?$/.test(version)) {
    throw new Error('El manifiesto no indica una versión válida.');
  }
  const sha256 = String(datos.sha256 || '').trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(sha256)) {
    throw new Error('El instalador no tiene firma de seguridad (SHA-256). Actualización rechazada.');
  }
  const size = parseInt(datos.size, 10) || 0;
  if (!Number.isInteger(size) || size <= 0) {
    throw new Error('El manifiesto no indica el tamaño del instalador. Actualización rechazada.');
  }
  const required = datos.required === true || String(datos.required || '').toLowerCase() === 'true';

  // La firma criptográfica es obligatoria: un manifiesto sin firma se rechaza.
  const firma = String(datos.signature || '').trim();
  if (!firma) {
    throw new Error('El manifiesto no trae firma digital. Actualización rechazada.');
  }
  const resultado = verificarFirmaManifiesto(datos, firma);
  if (!resultado.ok) {
    throw new Error(
      resultado.motivo === 'sin_clave'
        ? 'Falta la clave pública para verificar actualizaciones. Instala una versión más reciente o contacta al proveedor.'
        : 'La firma del archivo de actualización no es válida. Actualización rechazada.'
    );
  }

  return {
    version,
    file: String(datos.file || '').trim(),
    sha256,
    size,
    notes: String(datos.notes || '').slice(0, 4000),
    fecha: String(datos.release || '').trim(),
    required,
    firmado: !!firma,
    origen
  };
}

function descargarHttp(url, destino, onProgress) {
  return new Promise((resolve, reject) => {
    let terminado = false;
    let salida = null;
    const fallar = (e) => {
      if (terminado) return;
      terminado = true;
      try { if (salida) salida.destroy(); } catch (_) {}
      try { fs.unlinkSync(destino); } catch (_) {}
      reject(e);
    };
    const req = net.request({ method: 'GET', url, redirect: 'follow' });
    const timer = setTimeout(() => {
      try { req.abort(); } catch (_) {}
      fallar(new Error('La descarga tardó demasiado. Revisa tu internet e intenta de nuevo.'));
    }, 10 * 60000);
    req.on('response', (res) => {
      if (res.statusCode !== 200) {
        clearTimeout(timer);
        try { res.resume(); } catch (_) {}
        return fallar(new Error('El servidor respondió con estado ' + res.statusCode + '.'));
      }
      const total = parseInt(res.headers['content-length'], 10) || 0;
      salida = fs.createWriteStream(destino);
      const hash = crypto.createHash('sha256');
      let recibido = 0;
      salida.on('error', (e) => { clearTimeout(timer); fallar(new Error('No se pudo guardar el instalador: ' + e.message)); });
      res.on('data', (chunk) => {
        recibido += chunk.length;
        hash.update(chunk);
        if (!salida.write(chunk)) res.pause();
        if (typeof onProgress === 'function') onProgress(recibido, total);
      });
      salida.on('drain', () => { try { res.resume(); } catch (_) {} });
      res.on('end', () => {
        if (terminado) return;
        salida.end(() => {
          if (terminado) return;
          terminado = true;
          clearTimeout(timer);
          resolve({ sha256: hash.digest('hex'), size: recibido });
        });
      });
      res.on('error', (e) => { clearTimeout(timer); fallar(new Error(e.message)); });
    });
    req.on('error', (e) => { clearTimeout(timer); fallar(new Error(e.message)); });
    req.end();
  });
}

function copiarLocal(origen, destino, onProgress) {
  return new Promise((resolve, reject) => {
    let terminado = false;
    const hash = crypto.createHash('sha256');
    let total = 0;
    let recibido = 0;
    try { total = fs.statSync(origen).size; } catch (_) {}
    const lectura = fs.createReadStream(origen);
    const salida = fs.createWriteStream(destino);
    const fallar = (e) => {
      if (terminado) return;
      terminado = true;
      try { lectura.destroy(); } catch (_) {}
      try { salida.destroy(); } catch (_) {}
      try { fs.unlinkSync(destino); } catch (_) {}
      reject(e);
    };
    lectura.on('error', (e) => fallar(new Error('No se pudo leer el instalador en la carpeta indicada: ' + e.message)));
    salida.on('error', (e) => fallar(new Error('No se pudo guardar el instalador: ' + e.message)));
    lectura.on('data', (chunk) => {
      recibido += chunk.length;
      hash.update(chunk);
      if (!salida.write(chunk)) lectura.pause();
      if (typeof onProgress === 'function') onProgress(recibido, total);
    });
    salida.on('drain', () => { try { lectura.resume(); } catch (_) {} });
    lectura.on('end', () => {
      salida.end(() => {
        if (terminado) return;
        terminado = true;
        resolve({ sha256: hash.digest('hex'), size: recibido });
      });
    });
  });
}

function hashArchivo(ruta) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const lectura = fs.createReadStream(ruta);
    lectura.on('data', (chunk) => hash.update(chunk));
    lectura.on('error', reject);
    lectura.on('end', () => resolve(hash.digest('hex')));
  });
}

function crearActualizaciones(ctx) {
  let autoRevisionTimer = null;
  const estado = {
    checking: false,
    downloading: false,
    installing: false,
    ultima: null,
    manifiesto: null,
    descargada: null,
    progreso: null
  };

  function avisar(canal, data) {
    avisarSinRomper(ctx.avisar, canal, data);
  }

  async function estadoResumen() {
    const cfg = await ctx.obtenerConfigMap().catch(() => ({}));
    return {
      version: versionActual(),
      packaged: app.isPackaged,
      feed: cfg.update_feed_url || '',
      auto: true,
      lastCheck: cfg.update_last_check || '',
      lastResult: cfg.update_last_result || '',
      checking: estado.checking,
      downloading: estado.downloading,
      installing: estado.installing,
      progreso: estado.progreso,
      ultima: estado.ultima,
      requerida: cfg.update_required_version || '',
      descargada: estado.descargada,
      carpetaCache: path.join(app.getPath('userData'), 'update_cache')
    };
  }

  async function buscar() {
    if (estado.downloading || estado.installing) {
      return { ok: false, error: 'Hay una descarga o instalación en curso.' };
    }
    if (estado.checking) return { ok: false, error: 'Ya se está buscando una actualización.' };
    estado.checking = true;
    avisar('update-progress', { phase: 'check' });
    const cfg = await ctx.obtenerConfigMap().catch(() => ({}));
    try {
      const manifiesto = await leerManifiesto(cfg.update_feed_url || '');
      const actual = versionActual();
      const disponible = compararVersiones(manifiesto.version, actual) > 0;
      estado.manifiesto = disponible ? manifiesto : null;
      estado.descargada = null;
      estado.ultima = {
        ok: true,
        current: actual,
        version: manifiesto.version,
        available: disponible,
        required: manifiesto.required,
        notes: manifiesto.notes,
        size: manifiesto.size,
        sha256: manifiesto.sha256,
        file: manifiesto.file,
        release: manifiesto.fecha,
        feed: cfg.update_feed_url || '',
        checkedAt: new Date().toISOString()
      };
      await ctx.guardarConfigValor('update_last_check', estado.ultima.checkedAt);
      await ctx.guardarConfigValor('update_required_version', disponible && manifiesto.required ? manifiesto.version : '').catch(() => {});
      if (disponible) avisar('update-available', estado.ultima);
      if (disponible && manifiesto.required) avisar('update-required', estado.ultima);
      return estado.ultima;
    } catch (e) {
      estado.manifiesto = null;
      estado.ultima = {
        ok: false,
        current: versionActual(),
        error: e.message,
        feed: cfg.update_feed_url || '',
        checkedAt: new Date().toISOString()
      };
      return estado.ultima;
    } finally {
      estado.checking = false;
      avisar('update-progress', { phase: 'idle' });
    }
  }

  async function descargar() {
    if (estado.downloading) return { success: false, error: 'Ya hay una descarga en curso.' };
    if (estado.installing) return { success: false, error: 'La actualización se está instalando.' };
    if (!estado.manifiesto) {
      const revision = await buscar();
      if (!revision.ok) return { success: false, error: revision.error };
      if (!revision.available) return { success: false, error: 'Ya tienes la última versión (' + revision.current + ').' };
    }
    const manifiesto = estado.manifiesto;
    const carpeta = path.join(app.getPath('userData'), 'update_cache');
    const destino = path.join(carpeta, 'LicorPOS-Setup-' + manifiesto.version + '.exe');
    const temporal = destino + '.part';
    estado.downloading = true;
    estado.progreso = { phase: 'download', received: 0, total: manifiesto.size || 0, percent: 0 };
    try {
      await fsp.mkdir(carpeta, { recursive: true });
      try { await fsp.unlink(temporal); } catch (_) {}
      const origenArchivo = resolverArchivo(manifiesto, manifiesto.origen);
      const progreso = (recibido, total) => {
        const pct = total ? Math.min(100, Math.round((recibido * 100) / total)) : 0;
        estado.progreso = { phase: 'download', received: recibido, total: total || manifiesto.size || 0, percent: pct };
        avisar('update-progress', estado.progreso);
      };
      const resultado = esHttp(origenArchivo)
        ? await descargarHttp(origenArchivo, temporal, progreso)
        : await copiarLocal(origenArchivo, temporal, progreso);
      if (manifiesto.size && resultado.size !== manifiesto.size) {
        throw new Error('El tamaño del archivo descargado no coincide con el publicado. Actualización cancelada.');
      }
      if (resultado.sha256 !== manifiesto.sha256) {
        throw new Error('La verificación de seguridad falló. El archivo está incompleto o fue alterado. Actualización cancelada.');
      }
      try { await fsp.unlink(destino); } catch (_) {}
      await fsp.rename(temporal, destino);
      try {
        const previos = await fsp.readdir(carpeta);
        for (const nombre of previos) {
          if (nombre !== path.basename(destino) && /\.(exe|part)$/i.test(nombre)) {
            await fsp.unlink(path.join(carpeta, nombre)).catch(() => {});
          }
        }
      } catch (_) {}
      estado.descargada = {
        version: manifiesto.version,
        path: destino,
        sha256: manifiesto.sha256,
        size: resultado.size,
        notes: manifiesto.notes
      };
      await ctx.guardarConfigValor('update_last_download', destino);
      estado.progreso = { phase: 'download-ok', percent: 100, received: resultado.size, total: resultado.size };
      return { success: true, ...estado.descargada };
    } catch (e) {
      estado.descargada = null;
      try { await fsp.unlink(temporal); } catch (_) {}
      estado.progreso = null;
      return { success: false, error: e.message };
    } finally {
      estado.downloading = false;
    }
  }

  async function instalar() {
    if (estado.installing) return { success: false, error: 'La actualización ya se está instalando.' };
    if (!estado.descargada) return { success: false, error: 'Primero descarga la actualización.' };
    const dryRun = process.env.LICORPOS_UPDATE_DRYRUN === '1';
    if (!app.isPackaged && !dryRun) {
      return { success: false, error: 'Las actualizaciones solo se instalan desde la aplicación instalada, no desde el modo de desarrollo.' };
    }
    const info = estado.descargada;
    estado.installing = true;
    try {
      const hash = await hashArchivo(info.path);
      if (hash !== info.sha256) {
        estado.descargada = null;
        throw new Error('El instalador descargado ya no coincide con la firma. Descárgalo de nuevo.');
      }

      const respaldo = await ctx.ejecutarRespaldo('manual');
      if (!respaldo || !respaldo.success) {
        throw new Error('No se pudo crear el respaldo de seguridad antes de actualizar. Intenta de nuevo.');
      }

      const carpetaSeguridad = path.join(app.getPath('userData'), 'update_safety');
      await fsp.mkdir(carpetaSeguridad, { recursive: true });
      const stamp = typeof ctx.fileStamp === 'function' ? ctx.fileStamp() : Date.now();
      const copiaSeguridad = path.join(carpetaSeguridad, 'licorpos_antes_de_actualizar_' + stamp + '.db');
      await ctx.snapshotBaseDatos(copiaSeguridad);

      await ctx.guardarConfigValor('update_pending_version', info.version);
      await ctx.guardarConfigValor('update_last_result', '');

      const script = path.join(app.getPath('temp'), 'licorpos_actualizar_' + Date.now() + '.cmd');
      const contenido = [
        '@echo off',
        'ping 127.0.0.1 -n 4 >nul',
        'start "" /wait "' + info.path + '" /S',
        'ping 127.0.0.1 -n 3 >nul',
        'start "" "' + process.execPath + '"',
        'del "%~f0"'
      ].join('\r\n');
      await fsp.writeFile(script, contenido, 'utf8');

      if (!dryRun) {
        let hijo;
        try {
          hijo = spawn(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', '""' + script + '""'], {
            detached: true,
            stdio: 'ignore',
            windowsHide: true,
            windowsVerbatimArguments: true
          });
        } catch (e) {
          estado.installing = false;
          throw new Error('No se pudo iniciar el instalador: ' + e.message);
        }
        hijo.unref();
        setTimeout(() => {
          try { if (typeof ctx.prepararSalida === 'function') ctx.prepararSalida(); } catch (_) {}
          try { app.quit(); } catch (_) {}
        }, 1200);
      } else {
        estado.installing = false;
      }

      return {
        success: true,
        installing: !dryRun,
        dryRun,
        version: info.version,
        script,
        backup: respaldo.file || respaldo.folder || '',
        safety: copiaSeguridad
      };
    } catch (e) {
      estado.installing = false;
      try { await ctx.guardarConfigValor('update_last_result', 'No se pudo actualizar: ' + e.message); } catch (_) {}
      return { success: false, error: e.message };
    }
  }

  async function registrarArranque() {
    try {
      const cfg = await ctx.obtenerConfigMap();
      const actual = versionActual();
      const requerida = String(cfg.update_required_version || '').trim();
      if (requerida && compararVersiones(requerida, actual) <= 0) {
        await ctx.guardarConfigValor('update_required_version', '');
      }
      const pendiente = String(cfg.update_pending_version || '').trim();
      if (!pendiente) return;
      const mensaje = pendiente === actual
        ? 'Sistema actualizado correctamente a la versión ' + actual + ' el ' + new Date().toLocaleString('es-CO') + '.'
        : 'La actualización a la versión ' + pendiente + ' no se completó. Vuelve a intentarlo desde Actualizaciones.';
      await ctx.guardarConfigValor('update_last_result', mensaje);
      await ctx.guardarConfigValor('update_pending_version', '');
    } catch (_) {}
  }

  async function revisarEInstalarAutomaticamente() {
    if (!app.isPackaged || estado.checking || estado.downloading || estado.installing) return;
    const cfg = await ctx.obtenerConfigMap().catch(() => ({}));
    if (!cfg.update_feed_url) return;
    const revision = await buscar();
    if (!revision || !revision.ok || !revision.available) return;
    if (revision.required) {
      const mensaje = 'Actualización obligatoria ' + revision.version + ' disponible. Debe instalarla para seguir usando el sistema.';
      await ctx.guardarConfigValor('update_last_result', mensaje).catch(() => {});
      avisar('update-required', revision);
      return;
    }
    avisar('update-auto-progress', { phase: 'download', version: revision.version });
    const descarga = await descargar();
    if (!descarga || !descarga.success) {
      const mensaje = 'No se pudo descargar automáticamente la actualización: ' + ((descarga && descarga.error) || 'error desconocido');
      await ctx.guardarConfigValor('update_last_result', mensaje).catch(() => {});
      avisar('update-auto-error', { error: mensaje });
      return;
    }
    // Se descarga en segundo plano, pero la instalación NO es automática:
    // instalar reinicia la aplicación y podría interrumpir una venta o un
    // cierre de caja en curso. El usuario (o el aviso de actualización
    // obligatoria) decide cuándo instalarla.
    avisar('update-auto-progress', { phase: 'downloaded', version: descarga.version });
    avisar('update-available', { ...revision, descargada: true });
  }

  function iniciarAutoRevision(retraso = 20000) {
    if (!app.isPackaged) return;
    setTimeout(() => revisarEInstalarAutomaticamente().catch(() => {}), retraso);
    if (autoRevisionTimer) clearInterval(autoRevisionTimer);
    autoRevisionTimer = setInterval(() => revisarEInstalarAutomaticamente().catch(() => {}), 30 * 60 * 1000);
  }

  return { estadoResumen, buscar, descargar, instalar, registrarArranque, iniciarAutoRevision, versionActual };
}

module.exports = { crearActualizaciones, versionActual, compararVersiones };
