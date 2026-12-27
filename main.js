const { app, BrowserWindow, ipcMain, Menu, dialog, shell, net: electronNet, Tray, nativeImage, safeStorage } = require('electron');
const path = require('path');
const fs = require('fs');
const fsp = fs.promises;
const crypto = require('crypto');
const { Worker } = require('worker_threads');
const { fileURLToPath } = require('url');
const sqlite3 = require('sqlite3').verbose();
const bcrypt = require('bcryptjs');
const QRCode = require('qrcode');
const { createFirebaseSync } = require('./firebase-sync');
const { crearActualizaciones, compararVersiones } = require('./actualizaciones');
const { firmarManifiesto } = require('./firma-actualizaciones');
const { cifrar, descifrar, configurarClave, esV1 } = require('./credenciales');
const { archivoEstaCifrado, cifrarArchivo, descifrarArchivo } = require('./seguridad-respaldos');
const {
  normalizarModulos: normalizarModulosDominio,
  intersecarModulos: intersecarModulosDominio,
  calcularVenta,
  prepararCompra,
  calcularTotalesCaja,
  prepararDevolucion,
  validarTransferencia,
  evaluarAccesoLicencia,
  limiteSucursalesAlcanzado,
  verificarConteosRespaldo
} = require('./flujos-criticos');
const { crearRegistroEventos, construirHealthcheck } = require('./observabilidad');

const CONTACTO_ACTIVACION = {
  whatsapp: '573226704428',
  correo: 'pacificcodee@gmail.com'
};

let tray = null;
let mainWindow = null;
let isQuitting = false;
let salidaPorActualizacion = false;
let quitPermitido = false;
let validandoSalida = false;
let trayHintShown = false;
let sesionRootActiva = false;
let sesionActual = { tipo: null, negocioId: null, usuarioId: null, rol: null };
let sesionCerradaPorCierreVentana = false;
let vistaRootActiva = null;
function esVistaRootActiva() { return !!vistaRootActiva; }
let productBackgroundWorker = null;

let productBackgroundRequestId = 0;
const productBackgroundRequests = new Map();
const codigosPendientes = new Map();
const intentosCodigoLicencia = new Map();


const MODULOS_SISTEMA = [
  { id: 'venta', nombre: 'Punto de Venta' },
  { id: 'caja', nombre: 'Caja y turnos' },
  { id: 'mesas', nombre: 'Mesas' },
  { id: 'meseros', nombre: 'Meseros' },
  { id: 'productos', nombre: 'Productos' },
  { id: 'categorias', nombre: 'Categorías' },
  { id: 'compras', nombre: 'Compras' },
  { id: 'gastos', nombre: 'Gastos operativos' },
  { id: 'clientes', nombre: 'Clientes y fiados' },
  { id: 'historial', nombre: 'Comprobantes y Ventas' },
  { id: 'reportes', nombre: 'Reportes' },
  { id: 'comisiones', nombre: 'Comisiones y servicio' },
  { id: 'sucursales', nombre: 'Sucursales' }
];
const MODULOS_IDS = MODULOS_SISTEMA.map((m) => m.id);
const MODULOS_CAJERO = ['venta', 'caja', 'mesas', 'meseros', 'clientes', 'historial'];
const MODULOS_ADMIN_LEGACY = MODULOS_IDS.filter((id) => id !== 'gastos' && id !== 'sucursales');
const MAX_SUCURSALES_ADICIONALES = 2;


function normalizarModulos(valor, rol) {
  return normalizarModulosDominio(valor, rol, MODULOS_IDS, MODULOS_CAJERO);
}

const MEMBRESIAS_BASE = [
  { nombre: 'Básica', descripcion: 'Ventas, caja, inventario, clientes y comprobantes', precio: 30000, max_sucursales: 0, modulos: ['venta', 'caja', 'productos', 'categorias', 'clientes', 'historial'] },
  { nombre: 'Estándar', descripcion: 'Básica + mesas, meseros, compras, gastos y reportes', precio: 55000, max_sucursales: 0, modulos: ['venta', 'caja', 'mesas', 'meseros', 'productos', 'categorias', 'compras', 'gastos', 'clientes', 'historial', 'reportes'] },
  { nombre: 'Premium', descripcion: 'Todos los módulos, incluye sucursales y bodegas', precio: 80000, max_sucursales: 2, modulos: MODULOS_IDS.slice() }
];

function modulosDeMembresia(valor) {
  return normalizarModulos(valor, 'cajero');
}

function intersecarModulos(solicitados, permitidos) {
  return intersecarModulosDominio(solicitados, permitidos, MODULOS_IDS, MODULOS_CAJERO);
}


Menu.setApplicationMenu(null);
app.setName('pos-licoreria');

if (process.env.LICORPOS_USERDATA) {
  try { app.setPath('userData', path.resolve(process.env.LICORPOS_USERDATA)); } catch (_) {}
}

const registroEventos = crearRegistroEventos({ carpeta: path.join(app.getPath('userData'), 'logs') });
function registrarEvento(nivel, evento, detalles) {
  try { registroEventos.registrar(nivel, evento, detalles).catch(() => {}); } catch (_) {}
}
// Rota los logs: conserva 30 días para que la carpeta no crezca sin límite.
try { registroEventos.limpiar(30).catch(() => {}); } catch (_) {}

// ==================== MANEJO GLOBAL DE ERRORES ====================
// Nunca dejar que la app muera en silencio: todo error inesperado queda en el log.
function avisarErrorInesperado(titulo, mensaje) {
  try {
    registrarEvento('error', 'error_inesperado', { titulo, mensaje });
  } catch (_) {}
  try {
    if (!app.isReady()) return;
    dialog.showErrorBox(titulo, mensaje);
  } catch (_) {}
}

process.on('uncaughtException', (error) => {
  const mensaje = (error && (error.stack || error.message)) || String(error);
  avisarErrorInesperado('LicorPOS encontró un error inesperado', mensaje + '\n\nLa información ya guardada está segura. Si el problema se repite, reinicia la aplicación.');
});

process.on('unhandledRejection', (motivo) => {
  const mensaje = (motivo && (motivo.stack || motivo.message)) || String(motivo);
  try { registrarEvento('error', 'promesa_rechazada', { mensaje }); } catch (_) {}
});

const rutaClaveCredenciales = path.join(app.getPath('userData'), 'credenciales.key');
try {
  fs.mkdirSync(app.getPath('userData'), { recursive: true });
  let claveCredenciales;
  try {
    claveCredenciales = fs.readFileSync(rutaClaveCredenciales);
  } catch (_) {
    claveCredenciales = crypto.randomBytes(32);
    fs.writeFileSync(rutaClaveCredenciales, claveCredenciales, { mode: 0o600 });
  }
  configurarClave(claveCredenciales);
} catch (e) {
  console.error('LicorPOS no pudo preparar la clave local de credenciales:', e.message);
}

function passwordSemilla(tipo) {
  if (process.env.LICORPOS_SEED_PASSWORDS === '1') return tipo === 'root' ? 'root123' : 'cajero123';
  return crypto.randomBytes(12).toString('base64url');
}

function guardarCredencialesIniciales(lineas) {
  if (process.env.LICORPOS_SEED_PASSWORDS === '1') return;
  try {
    const ruta = path.join(app.getPath('userData'), 'credenciales-iniciales.txt');
    const encabezado = 'Credenciales iniciales de LicorPOS\n\nGuarde este archivo en un lugar seguro y cámbielas después de iniciar sesión.\n\n';
    const existente = fs.existsSync(ruta) ? fs.readFileSync(ruta, 'utf8') : encabezado;
    fs.writeFileSync(ruta, existente + lineas.join('\n') + '\n', { mode: 0o600 });
  } catch (e) {
    console.error('LicorPOS no pudo guardar credenciales iniciales:', e.message);
  }
}

function safeStorageDisponible() {
  try { return !!(safeStorage && safeStorage.isEncryptionAvailable()); } catch (_) { return false; }
}

async function guardarValorSeguro(clave, valor) {
  const texto = valor === undefined || valor === null ? '' : String(valor);
  let guardado;
  if (safeStorageDisponible()) {
    guardado = 'safe:' + safeStorage.encryptString(texto).toString('base64');
  } else {
    guardado = cifrar(texto);
  }
  await run('INSERT OR REPLACE INTO config_sistema (clave, valor) VALUES (?, ?)', [clave, guardado]);
}

async function leerValorSeguro(clave) {
  const fila = await get('SELECT valor FROM config_sistema WHERE clave = ?', [clave]);
  const valor = fila && fila.valor;
  if (!valor) return '';
  if (String(valor).startsWith('safe:')) {
    if (!safeStorageDisponible()) return '';
    try { return safeStorage.decryptString(Buffer.from(String(valor).slice(5), 'base64')); } catch (_) { return ''; }
  }
  return descifrar(valor);
}

async function obtenerCredencialesSync() {
  await dbReady;
  return {
    syncEmail: await leerValorSeguro('sync_email'),
    syncPassword: await leerValorSeguro('sync_password')
  };
}

const dbPath = path.join(app.getPath('userData'), 'pos_master.db');
let dbNueva = true;
try {
  dbNueva = !fs.existsSync(dbPath) || fs.statSync(dbPath).size === 0;
} catch (_) {}
let db = new sqlite3.Database(dbPath);

// Integridad y resistencia ante cortes de energía / bloqueos:
// - WAL: sobrevive a apagones sin corromper el archivo y permite lecturas concurrentes.
// - synchronous (por defecto FULL): una venta confirmada nunca se pierde.
// - foreign_keys: protege los vínculos entre tablas.
// - busy_timeout: evita el error "database is locked" ante operaciones simultáneas.
function aplicarPragmasConexion(conexion) {
  if (!conexion) return;
  const ignorar = () => {};
  try {
    conexion.run('PRAGMA journal_mode = WAL', ignorar);
    conexion.run('PRAGMA foreign_keys = ON', ignorar);
    conexion.run('PRAGMA busy_timeout = 5000', ignorar);
  } catch (_) {}
}
aplicarPragmasConexion(db);

let dbReadyResolve;
const dbReady = new Promise((resolve) => { dbReadyResolve = resolve; });

// Mutex de transacciones: la base usa una sola conexión y sqlite3 serializa sentencias,
// pero dos BEGIN concurrentes se intercalarían y un ROLLBACK podría deshacer el trabajo
// de otra transacción. El turno se libera al hacer COMMIT o ROLLBACK.
let liberarTransaccion = null;
let turnoTransaccion = Promise.resolve();
let transaccionAbierta = false;
let cambioPendienteSync = false;

function notificarCambioSync() {
  if (!firebaseSync) return;
  // No avisar a la nube de escrituras aún no confirmadas: si la transacción
  // hace ROLLBACK, la nube subiría datos que nunca existieron.
  if (transaccionAbierta) { cambioPendienteSync = true; return; }
  try { firebaseSync.notifyChange(); } catch (_) {}
}

function vaciarCambioPendienteSync() {
  if (!cambioPendienteSync) return;
  cambioPendienteSync = false;
  try { firebaseSync.notifyChange(); } catch (_) {}
}

function ejecutarSql(sql, params) {
  return new Promise((resolve, reject) => {
    db.run(sql, params, function (err) {
      if (err) reject(err);
      else {
        const escritura = /^(?:INSERT(?:\s+OR\s+\w+)?\s+INTO|REPLACE\s+INTO|UPDATE|DELETE\s+FROM)\s+(?:(?:main|temp)\.)?["`\[]?([a-z0-9_]+)/i.exec(String(sql || '').trim());
        const tabla = escritura && escritura[1].toLowerCase();
        if (tabla && !['config_sistema', 'sync_ventas_pendientes', 'sqlite_sequence'].includes(tabla) && firebaseSync) {
          notificarCambioSync();
        }
        resolve(this);
      }
    });
  });
}

function run(sql, params = []) {
  const sentencia = String(sql || '').trim();
  if (/^BEGIN\b/i.test(sentencia)) {
    const turno = turnoTransaccion;
    let liberar;
    turnoTransaccion = new Promise((r) => { liberar = r; });
    return turno.then(() => ejecutarSql(sentencia, params)).then((res) => {
      liberarTransaccion = liberar;
      transaccionAbierta = true;
      return res;
    }, (e) => {
      liberar();
      throw e;
    });
  }
  if (/^(COMMIT|END|ROLLBACK)\b/i.test(sentencia)) {
    const esCierre = /^(COMMIT|END)\b/i.test(sentencia);
    return ejecutarSql(sentencia, params).catch(async (e) => {
      if (esCierre) { try { await ejecutarSql('ROLLBACK'); } catch (_) {} }
      if (/^ROLLBACK/i.test(sentencia) && /no transaction is active/i.test(String(e && e.message))) return {};
      throw e;
    }).finally(() => {
      const liberar = liberarTransaccion;
      liberarTransaccion = null;
      transaccionAbierta = false;
      vaciarCambioPendienteSync();
      if (liberar) liberar();
    });
  }
  return ejecutarSql(sql, params);
}

function get(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.get(sql, params, (err, row) => err ? reject(err) : resolve(row));
  });
}

function all(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.all(sql, params, (err, rows) => err ? reject(err) : resolve(rows || []));
  });
}

function fechaISO(date) {
  return date.toISOString().split('T')[0];
}

function fechaValidaISO(valor) {
  const partes = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(valor || ''));
  if (!partes) return false;
  const fecha = new Date(Date.UTC(Number(partes[1]), Number(partes[2]) - 1, Number(partes[3])));
  return fecha.getUTCFullYear() === Number(partes[1]) && fecha.getUTCMonth() + 1 === Number(partes[2]) && fecha.getUTCDate() === Number(partes[3]);
}

function hoyLocalISO() {
  const hoy = new Date();
  return [hoy.getFullYear(), String(hoy.getMonth() + 1).padStart(2, '0'), String(hoy.getDate()).padStart(2, '0')].join('-');
}

function fechaPasadaISO(valor) {
  if (!valor) return false;
  const dia = String(valor).slice(0, 10);
  if (!fechaValidaISO(dia)) return true;
  return dia < hoyLocalISO();
}

async function crearNotificacion(tipo, titulo, mensaje) {
  await run(
    'INSERT INTO notificaciones (tipo, titulo, mensaje, leida, creado_en) VALUES (?,?,?,0,?)',
    [tipo || 'info', titulo || '', mensaje || '', new Date().toISOString()]
  );
}

function mesesPorDias(dias) {
  return Math.max(1, Math.floor(Math.max(0, Number(dias) || 0) / 30));
}

function diasPorMeses(meses) {
  return Math.max(1, parseInt(meses, 10) || 1) * 30;
}

function montoPorMembresia(precio, meses) {
  return Math.round(Math.max(0, Number(precio) || 0) * Math.max(1, parseInt(meses, 10) || 1));
}

async function registrarIngreso(datos = {}) {
  const res = await run(
    `INSERT INTO ingresos (negocio_id, negocio_codigo, negocio_nombre, membresia_id, membresia_nombre, concepto, monto, metodo, referencia, fecha, created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
    [
      datos.negocio_id || null,
      datos.negocio_codigo || null,
      datos.negocio_nombre || null,
      datos.membresia_id || null,
      datos.membresia_nombre || null,
      datos.concepto || 'Ingreso',
      Math.round(Math.max(0, Number(datos.monto) || 0)),
      datos.metodo || 'efectivo',
      datos.referencia || null,
      datos.fecha || fechaISO(new Date()),
      new Date().toISOString()
    ]
  );
  return res.lastID;
}

async function modulosDeNegocio(negocioId) {
  if (!negocioId) return null;
  const fila = await get('SELECT membresia_id FROM negocios WHERE id = ?', [negocioId]);
  if (!fila || !fila.membresia_id) return null;
  const membresia = await get('SELECT modulos FROM membresias WHERE id = ? AND activa = 1', [fila.membresia_id]);
  return membresia ? modulosDeMembresia(membresia.modulos) : null;
}


// ==================== RESPALDOS / GOOGLE DRIVE ====================
const backupState = { running: false, last: null, lastFile: null, lastError: null };
let backupTimer = null;
let backupInitialTimer = null;
let pendingBackupTimer = null;
let lastAutoBackup = 0;
let firebaseSync = null;
let actualizaciones = null;

function backupPendingDir() {
  return path.join(app.getPath('userData'), 'backup_pending');
}

function backupLocalDir() {
  return path.join(app.getPath('userData'), 'backups');
}

function fileStamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}`;
}

function esRutaGoogleDrive(ruta) {
  const s = String(ruta || '').toLowerCase();
  return s.includes('google drive') || s.includes('googledrive') ||
    s.includes('my drive') || s.includes('mi unidad') || s.includes('drivefs');
}

function candidatosGoogleDrive() {
  const home = app.getPath('home');
  const bases = ['Google Drive', 'GoogleDrive', 'Google Drive File Stream'];
  const subs = ['Mi unidad', 'My Drive', ''];
  const lista = [];
  for (const base of bases) {
    for (const sub of subs) {
      lista.push(sub ? path.join(home, base, sub) : path.join(home, base));
    }
  }
  if (process.platform === 'win32') {
    for (let i = 67; i <= 90; i++) {
      const raiz = String.fromCharCode(i) + ':\\';
      try {
        if (!fs.existsSync(raiz)) continue;
        lista.push(path.join(raiz, 'Mi unidad'));
        lista.push(path.join(raiz, 'My Drive'));
      } catch (_) {}
    }
  }
  return [...new Set(lista.filter(Boolean))];
}

function detectarGoogleDriveRoot() {
  for (const candidato of candidatosGoogleDrive()) {
    try {
      if (fs.existsSync(candidato) && fs.statSync(candidato).isDirectory()) return candidato;
    } catch (_) {}
  }
  return null;
}

async function asegurarDir(dir) {
  await fsp.mkdir(dir, { recursive: true });
}

async function sePuedeEscribir(dir) {
  try {
    await asegurarDir(dir);
    const prueba = path.join(dir, '.licorpos_write_test');
    await fsp.writeFile(prueba, 'ok');
    await fsp.unlink(prueba);
    return true;
  } catch (_) {
    return false;
  }
}

async function obtenerConfigMap() {
  const filas = await all('SELECT clave, valor FROM config_sistema');
  const cfg = {};
  (filas || []).forEach(f => { cfg[f.clave] = f.valor; });
  return cfg;
}

async function guardarConfigValor(clave, valor) {
  await run('INSERT OR REPLACE INTO config_sistema (clave, valor) VALUES (?,?)',
    [clave, valor === undefined || valor === null ? '' : String(valor)]);
}

const IVA_CONFIG_DEFAULT = [
  { id: 'iva-5', nombre: 'IVA 5%', porcentaje: 5, activo: 1 },
  { id: 'iva-19', nombre: 'IVA 19%', porcentaje: 19, activo: 1 },
  { id: 'iva-0', nombre: 'Exento', porcentaje: 0, activo: 1 }
];
const IVA_CONFIG_CLAVE = 'iva_config';

function normalizarIvaConfig(raw) {
  let lista = raw;
  if (typeof lista === 'string') {
    try { lista = JSON.parse(lista); } catch (_) { lista = []; }
  }
  if (!Array.isArray(lista)) lista = [];
  return lista.map((r) => ({
    id: String((r && r.id) || '').trim(),
    nombre: String((r && r.nombre) || '').trim(),
    porcentaje: Number(r && r.porcentaje),
    activo: r && (r.activo === 0 || r.activo === '0' || r.activo === false) ? 0 : 1
  })).filter((r) => r.id && r.nombre && Number.isFinite(r.porcentaje) && r.porcentaje >= 0 && r.porcentaje <= 100);
}

async function obtenerIvaConfigLista() {
  const fila = await get('SELECT valor FROM config_sistema WHERE clave = ?', [IVA_CONFIG_CLAVE]);
  if (!fila || !fila.valor) {
    await guardarConfigValor(IVA_CONFIG_CLAVE, JSON.stringify(IVA_CONFIG_DEFAULT));
    return IVA_CONFIG_DEFAULT.map((r) => ({ ...r }));
  }
  const lista = normalizarIvaConfig(fila.valor);
  if (!lista.length) {
    await guardarConfigValor(IVA_CONFIG_CLAVE, JSON.stringify(IVA_CONFIG_DEFAULT));
    return IVA_CONFIG_DEFAULT.map((r) => ({ ...r }));
  }
  return lista;
}

async function guardarIvaConfigLista(lista) {
  const limpia = normalizarIvaConfig(lista);
  await guardarConfigValor(IVA_CONFIG_CLAVE, JSON.stringify(limpia));
  return limpia;
}

async function buscarIvaConfig(id) {
  const lista = await obtenerIvaConfigLista();
  return lista.find((r) => String(r.id) === String(id)) || null;
}

async function datosIvaCategoria(data, ivaPermitidoId) {
  const ivaId = String((data && data.iva_config_id) || '').trim();
  if (!ivaId) return { iva_config_id: null, iva_nombre: null, iva_porcentaje: 0 };
  const iva = await buscarIvaConfig(ivaId);
  if (!iva) return { error: 'La tasa de IVA seleccionada no existe.' };
  if (!iva.activo && String(iva.id) !== String(ivaPermitidoId || '')) {
    return { error: 'La tasa de IVA seleccionada está inactiva.' };
  }
  return { iva_config_id: iva.id, iva_nombre: iva.nombre, iva_porcentaje: iva.porcentaje };
}

function precioConIva(precio, porcentaje) {
  const base = Number(precio) || 0;
  const pct = Number(porcentaje) || 0;
  return Math.round(base * (1 + pct / 100) * 100) / 100;
}

async function autorizarSistemaEnNube() {
  try { await run("DELETE FROM config_sistema WHERE clave = 'cloud_sistema_pendiente'"); } catch (_) {}
}

async function autorizarSincronizacionInicial() {
  try { await run("DELETE FROM config_sistema WHERE clave = 'cloud_inicial_pendiente'"); } catch (_) {}
}

// cada negocio se marca hasta que sus datos se restauran de la nube (evita subir demos)
async function marcarNegocioPendiente(negocioId) {
  try { await guardarConfigValor('cloud_negocio_pendiente_' + negocioId, '1'); } catch (_) {}
}

async function autorizarNegocioEnNube(negocioId) {
  try { await run('DELETE FROM config_sistema WHERE clave = ?', ['cloud_negocio_pendiente_' + negocioId]); } catch (_) {}
}

async function marcarNegociosPendientes() {
  const filas = await all('SELECT id FROM negocios');
  for (const fila of filas) await marcarNegocioPendiente(fila.id);
}

async function autorizarTodosLosNegociosEnNube() {
  try { await run("DELETE FROM config_sistema WHERE clave LIKE 'cloud_negocio_pendiente_%'"); } catch (_) {}
}

async function negocioEstaPendienteEnNube(negocioId) {
  try {
    const fila = await get('SELECT valor FROM config_sistema WHERE clave = ?', ['cloud_negocio_pendiente_' + negocioId]);
    return !!(fila && String(fila.valor) === '1');
  } catch (_) {
    return false;
  }
}

async function resolverCarpetaRespaldo(cfg) {
  const configurada = String(cfg.backup_folder || '').trim();
  if (configurada && configurada !== 'auto') {
    if (await sePuedeEscribir(configurada)) {
      return { folder: configurada, isDrive: esRutaGoogleDrive(configurada), fallback: false };
    }
  }

  const driveRoot = detectarGoogleDriveRoot();
  if (driveRoot) {
    const carpetaDrive = path.join(driveRoot, 'LicorPOS Backups');
    if (await sePuedeEscribir(carpetaDrive)) {
      return { folder: carpetaDrive, isDrive: true, fallback: false };
    }
  }

  const local = backupLocalDir();
  await asegurarDir(local);
  return { folder: local, isDrive: false, fallback: true };
}

function sanitizarNombreCarpeta(nombre) {
  const limpio = String(nombre || '')
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s]+|[.\s]+$/g, '')
    .slice(0, 90);
  return limpio || 'Negocio';
}

function carpetaNegocio(negocio) {
  const codigo = negocio && negocio.codigo ? negocio.codigo : ('NEG-' + (negocio ? negocio.id : ''));
  const nombre = negocio && negocio.nombre_comercial ? negocio.nombre_comercial : 'Negocio';
  return sanitizarNombreCarpeta(codigo + ' - ' + nombre);
}

function snapshotBaseDatos(destino) {
  return new Promise((resolve, reject) => {
    const backup = db.backup(destino);
    backup.step(-1, (err) => {
      if (err) {
        try { backup.finish(() => {}); } catch (_) {}
        return reject(err);
      }
      backup.finish((errFin) => errFin ? reject(errFin) : resolve());
    });
  });
}

function codificarRel(rel) {
  return Buffer.from(rel || '', 'utf8').toString('base64')
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function decodificarRel(codigo) {
  let base = String(codigo || '').replace(/-/g, '+').replace(/_/g, '/');
  while (base.length % 4) base += '=';
  return Buffer.from(base, 'base64').toString('utf8');
}

async function listarArchivosRespaldo(carpeta) {
  try {
    const nombres = (await fsp.readdir(carpeta)).filter(n => /^licorpos_.*\.db$/i.test(n));
    const archivos = [];
    for (const nombre of nombres) {
      try {
        const st = await fsp.stat(path.join(carpeta, nombre));
        archivos.push({ name: nombre, path: path.join(carpeta, nombre), size: st.size, mtime: st.mtimeMs });
      } catch (_) {}
    }
    archivos.sort((a, b) => b.mtime - a.mtime);
    return archivos;
  } catch (_) {
    return [];
  }
}

async function listarArchivosRespaldoRec(carpetaBase) {
  const archivos = [];
  async function recorrer(dir) {
    let entradas = [];
    try { entradas = await fsp.readdir(dir, { withFileTypes: true }); } catch (_) { return; }
    for (const entrada of entradas) {
      const full = path.join(dir, entrada.name);
      if (entrada.isDirectory()) {
        await recorrer(full);
      } else if (/^licorpos_.*\.db$/i.test(entrada.name)) {
        try {
          const st = await fsp.stat(full);
          archivos.push({ name: entrada.name, path: full, size: st.size, mtime: st.mtimeMs });
        } catch (_) {}
      }
    }
  }
  await recorrer(carpetaBase);
  archivos.sort((a, b) => b.mtime - a.mtime);
  return archivos;
}

async function contarPendientes() {
  try {
    const nombres = await fsp.readdir(backupPendingDir());
    return nombres.filter(n => /^p_.*\.db$/i.test(n)).length;
  } catch (_) {
    return 0;
  }
}

async function publicarArchivo(origenTmp, destinoBase, carpetaRel, nombre) {
  const carpetaDestino = path.join(destinoBase, carpetaRel);
  await asegurarDir(carpetaDestino);
  const final = path.join(carpetaDestino, nombre);
  const parcial = final + '.part';
  try { await fsp.unlink(parcial); } catch (_) {}
  await fsp.copyFile(origenTmp, parcial);
  await fsp.rename(parcial, final);
  try { await fsp.unlink(origenTmp); } catch (_) {}
  return final;
}

async function guardarSnapshot(destinoBase, carpetaRel, nombre, generador) {
  await asegurarDir(backupPendingDir());
  const tmp = path.join(backupPendingDir(), 'tmp_' + Date.now() + '_' + Math.random().toString(36).slice(2) + '.db');
  try { await fsp.unlink(tmp); } catch (_) {}

  let archivo = tmp;
  try {
    await generador(tmp);
    const cifrado = await respaldoCifradoConfigurado();
    const password = cifrado ? await obtenerPasswordRespaldo() : '';
    if (cifrado && !password) {
      throw new Error('Los respaldos están configurados como cifrados, pero no se pudo recuperar la contraseña en este equipo. Vuelve a configurarla.');
    }
    if (password) {
      const tmpCifrado = tmp + '.enc';
      try { await fsp.unlink(tmpCifrado); } catch (_) {}
      await cifrarArchivo(tmp, password, tmpCifrado);
      try { await fsp.unlink(tmp); } catch (_) {}
      archivo = tmpCifrado;
    }
  } catch (e) {
    try { await fsp.unlink(tmp); } catch (_) {}
    try { await fsp.unlink(tmp + '.enc'); } catch (_) {}
    throw e;
  }

  try {
    return await publicarArchivo(archivo, destinoBase, carpetaRel, nombre);
  } catch (e) {
    const pendiente = path.join(backupPendingDir(), 'p_' + codificarRel(carpetaRel) + '~' + nombre);
    try {
      try { await fsp.unlink(pendiente); } catch (_) {}
      await fsp.rename(archivo, pendiente);
      return pendiente;
    } catch (e2) {
      try { await fsp.unlink(archivo); } catch (_) {}
      throw e2;
    }
  }
}

const CLAVE_PASSWORD_RESPALDO_ENC = 'backup_password_enc';
const CLAVE_PASSWORD_RESPALDO = 'backup_password';
const CLAVES_PASSWORD_RESPALDO = [CLAVE_PASSWORD_RESPALDO_ENC, CLAVE_PASSWORD_RESPALDO];

function respaldoSafeStorageDisponible() {
  try {
    return !!(safeStorage && typeof safeStorage.isEncryptionAvailable === 'function' && safeStorage.isEncryptionAvailable());
  } catch (_) {
    return false;
  }
}

async function guardarPasswordRespaldo(password) {
  const valor = String(password || '');
  if (!valor) {
    await run('DELETE FROM config_sistema WHERE clave IN (?, ?)', CLAVES_PASSWORD_RESPALDO);
    return { success: true, encrypted: false };
  }
  if (valor.length < 6) {
    return { success: false, error: 'La contraseña debe tener al menos 6 caracteres.' };
  }
  if (respaldoSafeStorageDisponible()) {
    const protegido = safeStorage.encryptString(valor).toString('base64');
    await guardarConfigValor(CLAVE_PASSWORD_RESPALDO_ENC, protegido);
    await run('DELETE FROM config_sistema WHERE clave = ?', [CLAVE_PASSWORD_RESPALDO]);
  } else {
    await guardarConfigValor(CLAVE_PASSWORD_RESPALDO, cifrar(valor));
    await run('DELETE FROM config_sistema WHERE clave = ?', [CLAVE_PASSWORD_RESPALDO_ENC]);
  }
  return { success: true, encrypted: true };
}

async function obtenerPasswordRespaldo() {
  const cfg = await obtenerConfigMap();
  const protegido = cfg[CLAVE_PASSWORD_RESPALDO_ENC];
  if (protegido && respaldoSafeStorageDisponible()) {
    try { return safeStorage.decryptString(Buffer.from(protegido, 'base64')); } catch (_) {}
  }
  const reversible = cfg[CLAVE_PASSWORD_RESPALDO];
  if (reversible) return descifrar(reversible);
  return '';
}

async function respaldoCifradoConfigurado() {
  const cfg = await obtenerConfigMap();
  return !!(cfg[CLAVE_PASSWORD_RESPALDO_ENC] || cfg[CLAVE_PASSWORD_RESPALDO]);
}

async function crearRespaldoNegocio(negocio, destinoBase, nombre) {
  const rel = carpetaNegocio(negocio);
  return guardarSnapshot(destinoBase, rel, nombre, async (tmp) => {
    try { await fsp.unlink(tmp); } catch (_) {}
    await run('ATTACH DATABASE ? AS backup_db', [tmp]);
    try {
      // Copia consistente: dentro de una transacción no pueden entrar escrituras
      // de una venta a mitad de la copia (el mutex serializa los BEGIN).
      await run('BEGIN IMMEDIATE');
      try {
        const id = negocio.id;
        await run('CREATE TABLE backup_db.negocios AS SELECT * FROM main.negocios WHERE id = ?', [id]);
        await run('CREATE TABLE backup_db.usuarios_negocio AS SELECT * FROM main.usuarios_negocio WHERE negocio_id = ?', [id]);
        await run('CREATE TABLE backup_db.categorias AS SELECT * FROM main.categorias WHERE negocio_id = ?', [id]);
        await run('CREATE TABLE backup_db.productos AS SELECT * FROM main.productos WHERE negocio_id = ?', [id]);
        await run('CREATE TABLE backup_db.ventas AS SELECT * FROM main.ventas WHERE negocio_id = ?', [id]);
        await run('CREATE TABLE backup_db.venta_detalle AS SELECT d.* FROM main.venta_detalle d JOIN main.ventas v ON v.id = d.venta_id WHERE v.negocio_id = ?', [id]);
        await run('CREATE TABLE backup_db.meseros AS SELECT * FROM main.meseros WHERE negocio_id = ?', [id]);
        await run('CREATE TABLE backup_db.mesas AS SELECT * FROM main.mesas WHERE negocio_id = ?', [id]);
        await run('CREATE TABLE backup_db.metodos_pago AS SELECT * FROM main.metodos_pago WHERE negocio_id = ?', [id]);
        await run('CREATE TABLE backup_db.proveedores AS SELECT * FROM main.proveedores WHERE negocio_id = ?', [id]);
        await run('CREATE TABLE backup_db.clientes AS SELECT * FROM main.clientes WHERE negocio_id = ?', [id]);
        await run('CREATE TABLE backup_db.cajas AS SELECT * FROM main.cajas WHERE negocio_id = ?', [id]);
        await run('CREATE TABLE backup_db.caja_movimientos AS SELECT * FROM main.caja_movimientos WHERE negocio_id = ?', [id]);
        await run('CREATE TABLE backup_db.compras AS SELECT * FROM main.compras WHERE negocio_id = ?', [id]);
        await run('CREATE TABLE backup_db.compra_detalle AS SELECT d.* FROM main.compra_detalle d JOIN main.compras c ON c.id = d.compra_id WHERE c.negocio_id = ?', [id]);
        await run('CREATE TABLE backup_db.lotes AS SELECT * FROM main.lotes WHERE negocio_id = ?', [id]);
        await run('CREATE TABLE backup_db.venta_pagos AS SELECT * FROM main.venta_pagos WHERE negocio_id = ?', [id]);
        await run('CREATE TABLE backup_db.auditoria AS SELECT * FROM main.auditoria WHERE negocio_id = ?', [id]);
        await run('CREATE TABLE backup_db.sucursales AS SELECT * FROM main.sucursales WHERE negocio_id = ?', [id]);
        await run('CREATE TABLE backup_db.bodegas AS SELECT * FROM main.bodegas WHERE negocio_id = ?', [id]);
        await run('CREATE TABLE backup_db.stock_bodega AS SELECT * FROM main.stock_bodega WHERE negocio_id = ?', [id]);
        await run('CREATE TABLE backup_db.transferencias AS SELECT * FROM main.transferencias WHERE negocio_id = ?', [id]);
        await run('CREATE TABLE backup_db.transferencia_detalle AS SELECT td.* FROM main.transferencia_detalle td JOIN main.transferencias t ON t.id = td.transferencia_id WHERE t.negocio_id = ?', [id]);
        await run('CREATE TABLE backup_db.devoluciones AS SELECT * FROM main.devoluciones WHERE negocio_id = ?', [id]);
        await run('CREATE TABLE backup_db.devolucion_detalle AS SELECT dd.* FROM main.devolucion_detalle dd JOIN main.devoluciones d ON d.id = dd.devolucion_id WHERE d.negocio_id = ?', [id]);
        await run('CREATE TABLE backup_db.proveedor_pagos AS SELECT * FROM main.proveedor_pagos WHERE negocio_id = ?', [id]);
        await run('CREATE TABLE backup_db.gastos AS SELECT * FROM main.gastos WHERE negocio_id = ?', [id]);
        await run('CREATE TABLE backup_db.info_respaldo AS SELECT ? AS negocio_id, ? AS negocio, ? AS generado_en',
          [id, negocio.nombre_comercial || '', new Date().toISOString()]);
        await run('COMMIT');
      } catch (e) {
        try { await run('ROLLBACK'); } catch (_) {}
        throw e;
      }
    } finally {
      try { await run('DETACH DATABASE backup_db'); } catch (_) {}
    }
  });
}

async function crearRespaldoSistema(destinoBase, nombre) {
  return guardarSnapshot(destinoBase, '_SISTEMA', nombre, async (tmp) => {
    try { await fsp.unlink(tmp); } catch (_) {}
    await run('ATTACH DATABASE ? AS backup_db', [tmp]);
    try {
      await run('BEGIN IMMEDIATE');
      try {
        await run('CREATE TABLE backup_db.usuarios_root AS SELECT * FROM main.usuarios_root');
        await run('CREATE TABLE backup_db.negocios AS SELECT * FROM main.negocios');
        await run('CREATE TABLE backup_db.usuarios_negocio AS SELECT * FROM main.usuarios_negocio');
        await run("CREATE TABLE backup_db.config_sistema AS SELECT * FROM main.config_sistema WHERE clave NOT IN ('backup_password','backup_password_enc')");
        await run('CREATE TABLE backup_db.info_respaldo AS SELECT ? AS generado_en', [new Date().toISOString()]);
        await run('COMMIT');
      } catch (e) {
        try { await run('ROLLBACK'); } catch (_) {}
        throw e;
      }
    } finally {
      try { await run('DETACH DATABASE backup_db'); } catch (_) {}
    }
  });
}

async function subirPendientes(carpetaBase) {
  await asegurarDir(backupPendingDir());
  let nombres = [];
  try { nombres = await fsp.readdir(backupPendingDir()); } catch (_) { return 0; }
  let subidos = 0;
  for (const nombre of nombres) {
    let codigoRel = '';
    let archivo = '';
    const nuevo = nombre.match(/^p_([A-Za-z0-9_-]+)~(.+\.db)$/i);
    if (nuevo) {
      codigoRel = nuevo[1];
      archivo = nuevo[2];
    } else {
      const marca = nombre.toLowerCase().indexOf('_licorpos_');
      if (marca < 3) continue;
      codigoRel = nombre.slice(2, marca);
      archivo = nombre.slice(marca + 1);
    }
    try {
      let rel = decodificarRel(codigoRel);
      if (rel.includes('..')) rel = '_SISTEMA';
      const carpetaDestino = path.join(carpetaBase, rel);
      await asegurarDir(carpetaDestino);
      const origen = path.join(backupPendingDir(), nombre);
      const destino = path.join(carpetaDestino, archivo);
      const parcial = destino + '.part';
      await fsp.copyFile(origen, parcial);
      await fsp.rename(parcial, destino);
      const [so, sd] = await Promise.all([fsp.stat(origen), fsp.stat(destino)]);
      if (sd.size === so.size) {
        await fsp.unlink(origen);
        subidos++;
      }
    } catch (_) {}
  }
  return subidos;
}

async function migrarRespaldosLocales(destinoBase) {
  const baseLocal = backupLocalDir();
  if (!fs.existsSync(baseLocal)) return 0;
  let total = 0;

  async function recorrer(dir) {
    let entradas = [];
    try { entradas = await fsp.readdir(dir, { withFileTypes: true }); } catch (_) { return; }
    for (const entrada of entradas) {
      const full = path.join(dir, entrada.name);
      if (entrada.isDirectory()) {
        await recorrer(full);
        continue;
      }
      if (!/^licorpos_.*\.db$/i.test(entrada.name)) continue;
      try {
        const rel = path.relative(baseLocal, dir);
        if (rel.includes('..')) continue;
        const carpetaDestino = path.join(destinoBase, rel);
        await asegurarDir(carpetaDestino);
        const destino = path.join(carpetaDestino, entrada.name);
        const parcial = destino + '.part';
        await fsp.copyFile(full, parcial);
        await fsp.rename(parcial, destino);
        await fsp.unlink(full);
        total++;
      } catch (_) {}
    }
  }

  try { await recorrer(baseLocal); } catch (_) {}
  return total;
}

async function limpiarRespaldosAntiguos(carpetaBase, conservar) {
  if (!conservar || conservar <= 0) return 0;
  let eliminados = 0;
  const carpetas = [carpetaBase];

  try {
    const entradas = await fsp.readdir(carpetaBase, { withFileTypes: true });
    for (const entrada of entradas) {
      if (entrada.isDirectory()) carpetas.push(path.join(carpetaBase, entrada.name));
    }
  } catch (_) {}

  for (const carpeta of carpetas) {
    const archivos = await listarArchivosRespaldo(carpeta);
    for (const archivo of archivos.slice(conservar)) {
      try {
        await fsp.unlink(archivo.path);
        eliminados++;
      } catch (_) {}
    }
  }
  return eliminados;
}

function hayInternet() {
  try {
    if (electronNet && typeof electronNet.isOnline === 'function') return electronNet.isOnline();
  } catch (_) {}
  return true;
}

async function construirEstadoRespaldo(cfgArg) {
  const cfg = cfgArg || await obtenerConfigMap();
  const destino = await resolverCarpetaRespaldo(cfg);
  const archivos = await listarArchivosRespaldoRec(destino.folder);
  const driveRoot = detectarGoogleDriveRoot();
  return {
    enabled: cfg.backup_enabled !== '0',
    interval: parseInt(cfg.backup_interval, 10) || 60,
    keep: parseInt(cfg.backup_keep, 10) || 30,
    folder: destino.folder,
    isDrive: destino.isDrive,
    fallback: destino.fallback,
    driveDetected: !!driveRoot,
    driveRoot: driveRoot || '',
    last: cfg.backup_last || null,
    lastFile: cfg.backup_last_file || null,
    pending: await contarPendientes(),
    running: backupState.running,
    lastError: backupState.lastError,
    online: hayInternet(),
    encrypted: !!(cfg[CLAVE_PASSWORD_RESPALDO_ENC] || cfg[CLAVE_PASSWORD_RESPALDO]),
    total: archivos.length,
    latest: archivos[0] ? archivos[0].name : null
  };
}

async function ejecutarRespaldo(motivo = 'auto') {
  if (backupState.running) {
    return { success: false, busy: true, ...(await construirEstadoRespaldo()) };
  }
  backupState.running = true;
  try {
    const cfg = await obtenerConfigMap();
    if (motivo !== 'manual' && cfg.backup_enabled === '0') {
      return { success: true, skipped: true, ...(await construirEstadoRespaldo(cfg)) };
    }
    if (!(await respaldoCifradoConfigurado()) || !(await obtenerPasswordRespaldo())) {
      return { success: false, error: 'Configura una contraseña de cifrado para respaldos antes de generar copias.' };
    }

    const destino = await resolverCarpetaRespaldo(cfg);
    await asegurarDir(destino.folder);
    await asegurarDir(backupPendingDir());

    const stamp = fileStamp();
    const negocios = await all('SELECT id, codigo, nombre_comercial FROM negocios ORDER BY id');
    const creados = [];
    const errores = [];

    for (const negocio of (negocios || [])) {
      const nombre = `licorpos_${stamp}_${sanitizarNombreCarpeta(negocio.codigo || ('NEG-' + negocio.id)).replace(/\s+/g, '_')}.db`;
      try {
        creados.push(await crearRespaldoNegocio(negocio, destino.folder, nombre));
      } catch (e) {
        errores.push((negocio.nombre_comercial || negocio.codigo || negocio.id) + ': ' + e.message);
      }
    }

    try {
      creados.push(await crearRespaldoSistema(destino.folder, `licorpos_sistema_${stamp}.db`));
    } catch (e) {
      errores.push('Sistema: ' + e.message);
    }

    const subidos = await subirPendientes(destino.folder);
    const migrados = (destino.isDrive && !destino.fallback) ? await migrarRespaldosLocales(destino.folder) : 0;
    const eliminados = await limpiarRespaldosAntiguos(destino.folder, parseInt(cfg.backup_keep, 10) || 30);

    backupState.last = new Date().toISOString();
    backupState.lastFile = creados.length ? creados[creados.length - 1] : null;
    backupState.lastError = errores.length ? errores.join(' | ') : null;
    await guardarConfigValor('backup_last', backupState.last);
    await guardarConfigValor('backup_last_file', backupState.lastFile || '');

    return {
      success: creados.length > 0,
      file: backupState.lastFile,
      files: creados,
      folder: destino.folder,
      isDrive: destino.isDrive,
      negocios: (negocios || []).length,
      pendingSubidos: subidos,
      migrados,
      eliminados,
      errores,
      ...(await construirEstadoRespaldo(cfg))
    };
  } catch (e) {
    backupState.lastError = e.message;
    return { success: false, error: e.message, ...(await construirEstadoRespaldo().catch(() => ({}))) };
  } finally {
    backupState.running = false;
  }
}

function programarRespaldoDiferido(urgente = false) {
  try {
    if (pendingBackupTimer) clearTimeout(pendingBackupTimer);
    pendingBackupTimer = setTimeout(async () => {
      try {
        const resultado = await ejecutarRespaldo('auto');
        if (resultado && resultado.busy) programarRespaldoDiferido();
      } catch (e) {
        console.error('LicorPOS respaldo diferido:', e.message);
      }
    }, 45000);
    if (firebaseSync) firebaseSync.notifyChange({ urgent: !!urgente });
  } catch (e) {
    console.error('LicorPOS respaldo diferido:', e.message);
  }
}

function iniciarProgramadorRespaldos() {
  if (backupTimer) clearInterval(backupTimer);
  backupTimer = setInterval(async () => {
    try {
      const cfg = await obtenerConfigMap();
      if (cfg.backup_enabled === '0') return;

      const pendientes = await contarPendientes();
      if (pendientes > 0 && hayInternet()) {
        const destino = await resolverCarpetaRespaldo(cfg);
        await subirPendientes(destino.folder);
      }

      const intervaloMin = Math.max(5, parseInt(cfg.backup_interval, 10) || 60);
      if (Date.now() - lastAutoBackup >= intervaloMin * 60000) {
        lastAutoBackup = Date.now();
        await ejecutarRespaldo('auto');
      }
    } catch (e) {
      console.error('LicorPOS programador respaldos:', e.message);
    }
  }, 60000);

  if (backupInitialTimer) clearTimeout(backupInitialTimer);
  backupInitialTimer = setTimeout(() => {
    lastAutoBackup = Date.now();
    ejecutarRespaldo('auto').catch((e) => console.error('LicorPOS respaldo inicial:', e.message));
  }, 8000);
}


function dbAll(instancia, sql, params = []) {
  return new Promise((resolve, reject) => {
    instancia.all(sql, params, (err, rows) => err ? reject(err) : resolve(rows || []));
  });
}

function dbGet(instancia, sql, params = []) {
  return new Promise((resolve, reject) => {
    instancia.get(sql, params, (err, row) => err ? reject(err) : resolve(row));
  });
}

function dbRun(instancia, sql, params = []) {
  return new Promise((resolve, reject) => {
    instancia.run(sql, params, function (err) { err ? reject(err) : resolve(this); });
  });
}

function dbExec(instancia, sql) {
  return new Promise((resolve, reject) => {
    instancia.exec(sql, (err) => err ? reject(err) : resolve());
  });
}

function dbCerrar(instancia) {
  return new Promise((resolve) => {
    try { instancia.close(() => resolve()); } catch (_) { resolve(); }
  });
}

function cerrarDbPrincipal() {
  return new Promise((resolve, reject) => {
    db.close((err) => err ? reject(err) : resolve());
  });
}

function detenerProgramadorRespaldos() {
  if (backupTimer) { clearInterval(backupTimer); backupTimer = null; }
  if (backupInitialTimer) { clearTimeout(backupInitialTimer); backupInitialTimer = null; }
  if (pendingBackupTimer) { clearTimeout(pendingBackupTimer); pendingBackupTimer = null; }
}

async function prepararArchivoRespaldo(ruta, password) {
  const cifrado = await archivoEstaCifrado(ruta);
  if (!cifrado) return { ruta, temporal: null, cifrado: false };
  let clave = password ? String(password) : await obtenerPasswordRespaldo();
  if (!clave) {
    const err = new Error('Este respaldo está cifrado. Ingresa la contraseña para poder abrirlo.');
    err.requierePassword = true;
    throw err;
  }
  const temporal = path.join(app.getPath('userData'), 'restore_dec_' + Date.now() + '_' + Math.random().toString(36).slice(2) + '.db');
  try {
    await descifrarArchivo(ruta, clave, temporal);
  } catch (e) {
    try { await fsp.unlink(temporal); } catch (_) {}
    const err = new Error(e.message || 'Contraseña incorrecta o respaldo dañado.');
    err.requierePassword = true;
    throw err;
  }
  return { ruta: temporal, temporal, cifrado: true, passwordUsado: clave };
}

async function inspeccionarRespaldo(ruta, password) {
  let preparado;
  try {
    preparado = await prepararArchivoRespaldo(ruta, password);
  } catch (e) {
    return {
      success: false,
      requierePassword: !!e.requierePassword,
      path: ruta,
      name: path.basename(ruta),
      error: e.message
    };
  }
  const objetivo = preparado.ruta;
  const ins = new sqlite3.Database(objetivo, sqlite3.OPEN_READONLY);
  try {
    const integridad = await dbGet(ins, 'PRAGMA integrity_check');
    if (!integridad || integridad.integrity_check !== 'ok') {
      throw new Error('El archivo está dañado o no es una base de datos SQLite válida');
    }
    const tablas = (await dbAll(ins, "SELECT name FROM sqlite_master WHERE type='table'")).map(r => r.name);
    const tiene = (t) => tablas.includes(t);
    let type = null;
    let business = null;
    let generated = null;
    if (tiene('usuarios_root') && tiene('negocios') && tiene('usuarios_negocio') && tiene('config_sistema')) {
      type = 'sistema';
      const total = await dbGet(ins, 'SELECT COUNT(*) AS c FROM negocios');
      business = { codigo: 'SISTEMA', nombre_comercial: 'Todos los negocios (' + ((total && total.c) || 0) + ')' };
    } else if (tiene('negocios') && tiene('info_respaldo')) {
      type = 'negocio';
      const n = await dbGet(ins, 'SELECT id, codigo, nombre_comercial FROM negocios LIMIT 1');
      if (!n) throw new Error('El respaldo no contiene datos del negocio');
      business = { id: n.id, codigo: n.codigo, nombre_comercial: n.nombre_comercial };
      const info = await dbGet(ins, 'SELECT generado_en FROM info_respaldo LIMIT 1');
      generated = info ? info.generado_en : null;
    }
    const st = await fsp.stat(ruta);
    return { success: true, path: ruta, name: path.basename(ruta), size: st.size, tables: tablas, type, business, generated, cifrado: !!preparado.temporal };
  } finally {
    await dbCerrar(ins);
    if (preparado.temporal) { try { await fsp.unlink(preparado.temporal); } catch (_) {} }
  }
}

async function crearRespaldoNubeEn(rutaDestino, data) {
  try { await fsp.unlink(rutaDestino); } catch (_) {}

  const inst = await new Promise((resolve, reject) => {
    const dbTemp = new sqlite3.Database(rutaDestino, (err) => err ? reject(err) : resolve(dbTemp));
  });

  try {
    await dbExec(inst, `
      CREATE TABLE negocios (id INTEGER PRIMARY KEY, codigo TEXT, razon_social TEXT, nombre_comercial TEXT, propietario TEXT, telefono TEXT, direccion TEXT, ciudad TEXT, correo TEXT, rfc TEXT, whatsapp_contacto TEXT, dias_activacion INTEGER, dias_mora INTEGER, fecha_registro TEXT, fecha_activacion TEXT, fecha_vencimiento TEXT, fecha_corte TEXT, estado TEXT, observaciones TEXT, password_maestra_hash TEXT, password_maestra_visible TEXT, membresia_id INTEGER, licencia_codigo_hash TEXT, licencia_codigo_visible TEXT, licencia_codigo_confirmado INTEGER DEFAULT 0, licencia_codigo_generado_en TEXT);
      CREATE TABLE usuarios_negocio (id INTEGER PRIMARY KEY, negocio_id INTEGER, sucursal_id INTEGER, username TEXT, password_hash TEXT, password_visible TEXT, nombre TEXT, rol TEXT, activo INTEGER, created_at TEXT, modulos TEXT, password_maestra_hash TEXT, password_maestra_visible TEXT);
      CREATE TABLE categorias (id INTEGER PRIMARY KEY, negocio_id INTEGER, nombre TEXT, descripcion TEXT, iva_config_id TEXT, iva_nombre TEXT, iva_porcentaje REAL);
      CREATE TABLE productos (id INTEGER PRIMARY KEY, negocio_id INTEGER, codigo TEXT, nombre TEXT, categoria_id INTEGER, precio_compra REAL, precio_venta REAL, stock REAL, stock_minimo REAL, imagen TEXT, activo INTEGER, created_at TEXT);
      CREATE TABLE ventas (id INTEGER PRIMARY KEY, negocio_id INTEGER, usuario_id INTEGER, cliente TEXT, cliente_id INTEGER, caja_id INTEGER, sucursal_id INTEGER, bodega_id INTEGER, subtotal REAL, descuento REAL, total REAL, pago_con REAL, cambio REAL, tipo_pago TEXT, tipo_venta TEXT, mesa_id INTEGER, mesa_nombre TEXT, mesero_id INTEGER, mesero_nombre TEXT, propina REAL, comision_porcentaje REAL, comision_monto REAL, comprador_tipo_documento TEXT, comprador_documento TEXT, fecha TEXT, actualizada_en TEXT);
      CREATE TABLE venta_detalle (id INTEGER PRIMARY KEY, venta_id INTEGER, producto_id INTEGER, nombre TEXT, cantidad REAL, precio_unitario REAL, costo_unitario REAL, subtotal REAL, codigo_producto TEXT, categoria_nombre TEXT, iva_nombre TEXT, iva_porcentaje REAL);
      CREATE TABLE meseros (id INTEGER PRIMARY KEY, negocio_id INTEGER, sucursal_id INTEGER, nombre TEXT, cedula TEXT, celular TEXT, comision_porcentaje REAL, activo INTEGER, created_at TEXT);
      CREATE TABLE mesas (id INTEGER PRIMARY KEY, negocio_id INTEGER, sucursal_id INTEGER, nombre TEXT, zona TEXT, capacidad INTEGER, mesero TEXT, mesero_id INTEGER, estado TEXT, activo INTEGER, created_at TEXT);
      CREATE TABLE metodos_pago (id INTEGER PRIMARY KEY, negocio_id INTEGER, nombre TEXT, icono TEXT, activo INTEGER, created_at TEXT);
      CREATE TABLE proveedores (id INTEGER PRIMARY KEY, negocio_id INTEGER, nombre TEXT, telefono TEXT, correo TEXT, direccion TEXT, notas TEXT, activo INTEGER, created_at TEXT);
      CREATE TABLE clientes (id INTEGER PRIMARY KEY, negocio_id INTEGER, nombre TEXT, tipo_documento TEXT, documento TEXT, telefono TEXT, correo TEXT, direccion TEXT, notas TEXT, permite_fiado INTEGER, activo INTEGER, created_at TEXT);
      CREATE TABLE cajas (id INTEGER PRIMARY KEY, negocio_id INTEGER, sucursal_id INTEGER, usuario_id INTEGER, usuario_nombre TEXT, base_inicial REAL, apertura_en TEXT, cierre_en TEXT, total_ventas REAL, cantidad_ventas INTEGER, efectivo_esperado REAL, efectivo_contado REAL, diferencia REAL, notas TEXT, estado TEXT);
      CREATE TABLE caja_movimientos (id INTEGER PRIMARY KEY, negocio_id INTEGER, caja_id INTEGER, tipo TEXT, monto REAL, motivo TEXT, usuario_id INTEGER, usuario_nombre TEXT, creado_en TEXT);
      CREATE TABLE compras (id INTEGER PRIMARY KEY, negocio_id INTEGER, proveedor_id INTEGER, proveedor_nombre TEXT, numero_factura TEXT, fecha TEXT, sucursal_id INTEGER, bodega_id INTEGER, subtotal REAL, total REAL, forma_pago TEXT, observaciones TEXT, usuario_id INTEGER, usuario_nombre TEXT, created_at TEXT);
      CREATE TABLE compra_detalle (id INTEGER PRIMARY KEY, compra_id INTEGER, producto_id INTEGER, nombre TEXT, cantidad REAL, costo_unitario REAL, subtotal REAL, lote TEXT, fecha_vencimiento TEXT);
      CREATE TABLE lotes (id INTEGER PRIMARY KEY, negocio_id INTEGER, producto_id INTEGER, producto_nombre TEXT, compra_id INTEGER, lote TEXT, cantidad REAL, cantidad_inicial REAL, fecha_vencimiento TEXT, created_at TEXT);
      CREATE TABLE venta_pagos (id INTEGER PRIMARY KEY, negocio_id INTEGER, venta_id INTEGER, cliente_id INTEGER, monto REAL, metodo TEXT, nota TEXT, usuario_id INTEGER, usuario_nombre TEXT, creado_en TEXT);
      CREATE TABLE auditoria (id INTEGER PRIMARY KEY, negocio_id INTEGER, sucursal_id INTEGER, usuario_tipo TEXT, usuario_id INTEGER, usuario_nombre TEXT, accion TEXT, entidad TEXT, entidad_id TEXT, detalle TEXT, creado_en TEXT);
      CREATE TABLE devoluciones (id INTEGER PRIMARY KEY, negocio_id INTEGER, venta_id INTEGER, caja_id INTEGER, sucursal_id INTEGER, bodega_id INTEGER, motivo TEXT, metodo TEXT, total REAL, usuario_id INTEGER, usuario_nombre TEXT, creado_en TEXT);
      CREATE TABLE devolucion_detalle (id INTEGER PRIMARY KEY, devolucion_id INTEGER, producto_id INTEGER, nombre TEXT, cantidad REAL, precio_unitario REAL, subtotal REAL);
      CREATE TABLE proveedor_pagos (id INTEGER PRIMARY KEY, negocio_id INTEGER, proveedor_id INTEGER, compra_id INTEGER, monto REAL, metodo TEXT, nota TEXT, usuario_id INTEGER, usuario_nombre TEXT, creado_en TEXT);
      CREATE TABLE gastos (id INTEGER PRIMARY KEY, negocio_id INTEGER, sucursal_id INTEGER, fecha TEXT, categoria TEXT, descripcion TEXT, monto REAL, metodo TEXT, usuario_id INTEGER, usuario_nombre TEXT, creado_en TEXT);
      CREATE TABLE sucursales (id INTEGER PRIMARY KEY, negocio_id INTEGER, sucursal_padre_id INTEGER, codigo TEXT, nombre TEXT, razon_social TEXT, propietario TEXT, direccion TEXT, ciudad TEXT, telefono TEXT, correo TEXT, rfc TEXT, whatsapp TEXT, activa INTEGER, es_principal INTEGER, password_maestra_hash TEXT, creado_en TEXT);
      CREATE TABLE bodegas (id INTEGER PRIMARY KEY, negocio_id INTEGER, sucursal_id INTEGER, codigo TEXT, nombre TEXT, tipo TEXT, activa INTEGER, creado_en TEXT);
      CREATE TABLE stock_bodega (id INTEGER PRIMARY KEY, negocio_id INTEGER, bodega_id INTEGER, producto_id INTEGER, cantidad REAL);
      CREATE TABLE transferencias (id INTEGER PRIMARY KEY, negocio_id INTEGER, sucursal_origen_id INTEGER, sucursal_destino_id INTEGER, bodega_origen_id INTEGER, bodega_destino_id INTEGER, fecha TEXT, estado TEXT, motivo TEXT, usuario_id INTEGER, usuario_nombre TEXT, creado_en TEXT);
      CREATE TABLE transferencia_detalle (id INTEGER PRIMARY KEY, transferencia_id INTEGER, producto_id INTEGER, nombre TEXT, cantidad REAL);
      CREATE TABLE info_respaldo (negocio_id INTEGER, negocio TEXT, generado_en TEXT);
      CREATE TABLE membresias (id INTEGER PRIMARY KEY, nombre TEXT, descripcion TEXT, dias INTEGER, precio REAL, modulos TEXT, activa INTEGER, max_sucursales INTEGER DEFAULT 0, created_at TEXT);
      CREATE TABLE ingresos (id INTEGER PRIMARY KEY, negocio_id INTEGER, negocio_codigo TEXT, negocio_nombre TEXT, membresia_id INTEGER, membresia_nombre TEXT, concepto TEXT, monto REAL, metodo TEXT, referencia TEXT, fecha TEXT, created_at TEXT);
      CREATE TABLE notificaciones (id INTEGER PRIMARY KEY, tipo TEXT, titulo TEXT, mensaje TEXT, leida INTEGER, creado_en TEXT);
    `);

    const insertar = (tabla, columnas, fila) => dbRun(
      inst,
      `INSERT INTO ${tabla} (${columnas.join(',')}) VALUES (${columnas.map(() => '?').join(',')})`,
      columnas.map((c) => fila[c] === undefined ? null : fila[c])
    );

    const business = data.business || {};
    await insertar('negocios', ['id', 'codigo', 'razon_social', 'nombre_comercial', 'propietario', 'telefono', 'direccion', 'ciudad', 'correo', 'rfc', 'whatsapp_contacto', 'dias_activacion', 'dias_mora', 'fecha_registro', 'fecha_activacion', 'fecha_vencimiento', 'fecha_corte', 'estado', 'observaciones', 'password_maestra_hash', 'password_maestra_visible', 'membresia_id', 'licencia_codigo_hash', 'licencia_codigo_visible', 'licencia_codigo_confirmado', 'licencia_codigo_generado_en'], Object.assign({ id: 1 }, business));

    const colecciones = data.colecciones || {};
    const membresiasNube = colecciones.membresias || [];
    for (const fila of membresiasNube) {
      await insertar('membresias', ['id', 'nombre', 'descripcion', 'dias', 'precio', 'modulos', 'activa', 'max_sucursales', 'created_at'], {
        ...fila,
        id: Number(fila.id) || null,
        modulos: typeof fila.modulos === 'string' ? fila.modulos : JSON.stringify(fila.modulos || [])
      });
    }
    const membresiasCloud = new Map(membresiasNube.map((f) => [String(f.id), Number(f.id)]));
    for (const fila of colecciones.ingresos || []) {
      await insertar('ingresos', ['id', 'negocio_id', 'negocio_codigo', 'negocio_nombre', 'membresia_id', 'membresia_nombre', 'concepto', 'monto', 'metodo', 'referencia', 'fecha', 'created_at'], {
        ...fila,
        id: Number(fila.id) || null,
        negocio_id: 1,
        membresia_id: membresiasCloud.has(String(fila.membresia_id)) ? membresiasCloud.get(String(fila.membresia_id)) : fila.membresia_id || null
      });
    }
    for (const fila of colecciones.notificaciones || []) {
      await insertar('notificaciones', ['id', 'tipo', 'titulo', 'mensaje', 'leida', 'creado_en'], {
        ...fila,
        id: Number(fila.id) || null
      });
    }

    const localNegocio = business.codigo ? await get('SELECT id FROM negocios WHERE codigo = ?', [business.codigo]) : null;
    const hashes = new Map();
    if (localNegocio) {
      const locales = await all('SELECT username, password_hash FROM usuarios_negocio WHERE negocio_id = ?', [localNegocio.id]);
      locales.forEach((u) => hashes.set(String(u.username), u.password_hash));
    }

    const crearAsignador = () => {
      const usados = new Set();
      return (valor) => {
        let n = parseInt(valor, 10);
        if (!Number.isFinite(n) || n <= 0 || usados.has(n)) {
          n = 1;
          while (usados.has(n)) n++;
        }
        usados.add(n);
        return n;
      };
    };
    const asignarIdCat = crearAsignador();
    const asignarIdProd = crearAsignador();
    const asignarIdMesero = crearAsignador();
    const asignarIdMesa = crearAsignador();
    const asignarIdMetodo = crearAsignador();
    const asignarIdUsuario = crearAsignador();
    const asignarIdSucursal = crearAsignador();
    const asignarIdBodega = crearAsignador();
    const asignarIdStockBodega = crearAsignador();
    const asignarIdTransferencia = crearAsignador();
    const asignarIdTransferenciaDetalle = crearAsignador();
    const asignarIdVenta = crearAsignador();
    const asignarIdProv = crearAsignador();
    const asignarIdCliente = crearAsignador();
    const asignarIdCaja = crearAsignador();
    const asignarIdCompra = crearAsignador();
    const asignarIdMov = crearAsignador();
    const asignarIdPago = crearAsignador();
    const asignarIdLote = crearAsignador();
    const asignarIdAudit = crearAsignador();
    const asignarIdDevolucion = crearAsignador();
    const asignarIdDevolucionDetalle = crearAsignador();
    const asignarIdProvPago = crearAsignador();
    const asignarIdGasto = crearAsignador();

    const catMap = new Map();
    for (const fila of colecciones.categorias || []) {
      const id = asignarIdCat(fila.id);
      catMap.set(String(fila.id), id);
      await insertar('categorias', ['id', 'negocio_id', 'nombre', 'descripcion', 'iva_config_id', 'iva_nombre', 'iva_porcentaje'], Object.assign({}, fila, { id, negocio_id: 1 }));
    }

    const prodMap = new Map();
    for (const fila of colecciones.productos || []) {
      const id = asignarIdProd(fila.id);
      prodMap.set(String(fila.id), id);
      await insertar('productos', ['id', 'negocio_id', 'codigo', 'nombre', 'categoria_id', 'precio_compra', 'precio_venta', 'stock', 'stock_minimo', 'imagen', 'activo', 'created_at'], Object.assign({}, fila, {
        id,
        negocio_id: 1,
        categoria_id: catMap.has(String(fila.categoria_id)) ? catMap.get(String(fila.categoria_id)) : null
      }));
    }

    const meseroMap = new Map();
    const meseroPorNombre = new Map();
    for (const fila of colecciones.meseros || []) {
      const id = asignarIdMesero(fila.id);
      meseroMap.set(String(fila.id), id);
      meseroPorNombre.set(String(fila.nombre || '').toLowerCase(), id);
      await insertar('meseros', ['id', 'negocio_id', 'nombre', 'cedula', 'celular', 'comision_porcentaje', 'activo', 'created_at'], Object.assign({}, fila, { id, negocio_id: 1 }));
    }

    const mesaMap = new Map();
    const mesaPorNombre = new Map();
    for (const fila of colecciones.mesas || []) {
      const id = asignarIdMesa(fila.id);
      mesaMap.set(String(fila.id), id);
      mesaPorNombre.set(String(fila.nombre || '').toLowerCase(), id);
      await insertar('mesas', ['id', 'negocio_id', 'nombre', 'zona', 'capacidad', 'mesero', 'mesero_id', 'estado', 'activo', 'created_at'], Object.assign({}, fila, {
        id,
        negocio_id: 1,
        mesero_id: meseroMap.has(String(fila.mesero_id)) ? meseroMap.get(String(fila.mesero_id)) : (fila.mesero ? meseroPorNombre.get(String(fila.mesero).toLowerCase()) || null : null)
      }));
    }

    for (const fila of colecciones.metodos_pago || []) {
      const id = asignarIdMetodo(fila.id);
      await insertar('metodos_pago', ['id', 'negocio_id', 'nombre', 'icono', 'activo', 'created_at'], Object.assign({}, fila, { id, negocio_id: 1 }));
    }

    const sucursalMap = new Map();
    for (const fila of colecciones.sucursales || []) {
      const id = asignarIdSucursal(fila.id);
      sucursalMap.set(String(fila.id), id);
      await insertar('sucursales', ['id', 'negocio_id', 'codigo', 'nombre', 'razon_social', 'propietario', 'direccion', 'ciudad', 'telefono', 'correo', 'rfc', 'whatsapp', 'activa', 'es_principal', 'password_maestra_hash', 'creado_en'], Object.assign({}, fila, { id, negocio_id: 1 }));
    }
    for (const fila of colecciones.sucursales || []) {
      const id = sucursalMap.get(String(fila.id));
      const padre = sucursalMap.get(String(fila.sucursal_padre_id));
      if (id && padre) await dbRun(inst, 'UPDATE sucursales SET sucursal_padre_id = ? WHERE id = ?', [padre, id]);
    }
    for (const fila of colecciones.meseros || []) {
      const id = meseroMap.get(String(fila.id));
      const sucursal = sucursalMap.get(String(fila.sucursal_id));
      if (id && sucursal) await dbRun(inst, 'UPDATE meseros SET sucursal_id = ? WHERE id = ?', [sucursal, id]);
    }
    for (const fila of colecciones.mesas || []) {
      const id = mesaMap.get(String(fila.id));
      const sucursal = sucursalMap.get(String(fila.sucursal_id));
      if (id && sucursal) await dbRun(inst, 'UPDATE mesas SET sucursal_id = ? WHERE id = ?', [sucursal, id]);
    }
    const bodegaMap = new Map();
    for (const fila of colecciones.bodegas || []) {
      const id = asignarIdBodega(fila.id);
      bodegaMap.set(String(fila.id), id);
      await insertar('bodegas', ['id', 'negocio_id', 'sucursal_id', 'codigo', 'nombre', 'tipo', 'activa', 'creado_en'], Object.assign({}, fila, {
        id,
        negocio_id: 1,
        sucursal_id: sucursalMap.has(String(fila.sucursal_id)) ? sucursalMap.get(String(fila.sucursal_id)) : null
      }));
    }
    for (const fila of colecciones.stock_bodega || []) {
      await insertar('stock_bodega', ['id', 'negocio_id', 'bodega_id', 'producto_id', 'cantidad'], Object.assign({}, fila, {
        id: asignarIdStockBodega(fila.id),
        negocio_id: 1,
        bodega_id: bodegaMap.has(String(fila.bodega_id)) ? bodegaMap.get(String(fila.bodega_id)) : null,
        producto_id: prodMap.has(String(fila.producto_id)) ? prodMap.get(String(fila.producto_id)) : null
      }));
    }

    const userMap = new Map();
    for (const fila of colecciones.usuarios || []) {
      const id = asignarIdUsuario(fila.id);
      userMap.set(String(fila.id), id);
      await insertar('usuarios_negocio', ['id', 'negocio_id', 'sucursal_id', 'username', 'password_hash', 'password_visible', 'nombre', 'rol', 'activo', 'created_at', 'modulos', 'password_maestra_hash', 'password_maestra_visible'], Object.assign({}, fila, {
        id,
        negocio_id: 1,
        sucursal_id: sucursalMap.has(String(fila.sucursal_id)) ? sucursalMap.get(String(fila.sucursal_id)) : null,
        password_hash: fila.password_hash || hashes.get(String(fila.username)) || '',
        modulos: JSON.stringify(normalizarModulos(fila.modulos, fila.rol))
      }));
    }
    let detalleId = 0;

    const provMap = new Map();
    for (const fila of colecciones.proveedores || []) {
      const id = asignarIdProv(fila.id);
      provMap.set(String(fila.id), id);
      await insertar('proveedores', ['id', 'negocio_id', 'nombre', 'telefono', 'correo', 'direccion', 'notas', 'activo', 'created_at'], Object.assign({}, fila, { id, negocio_id: 1 }));
    }

    const cliMap = new Map();
    for (const fila of colecciones.clientes || []) {
      const id = asignarIdCliente(fila.id);
      cliMap.set(String(fila.id), id);
      await insertar('clientes', ['id', 'negocio_id', 'nombre', 'tipo_documento', 'documento', 'telefono', 'correo', 'direccion', 'notas', 'permite_fiado', 'activo', 'created_at'], Object.assign({ permite_fiado: 1 }, fila, { id, negocio_id: 1 }));
    }

    const cajaMap = new Map();
    for (const fila of colecciones.cajas || []) {
      const id = asignarIdCaja(fila.id);
      cajaMap.set(String(fila.id), id);
      await insertar('cajas', ['id', 'negocio_id', 'sucursal_id', 'usuario_id', 'usuario_nombre', 'base_inicial', 'apertura_en', 'cierre_en', 'total_ventas', 'cantidad_ventas', 'efectivo_esperado', 'efectivo_contado', 'diferencia', 'notas', 'estado'], Object.assign({}, fila, {
        id,
        negocio_id: 1,
        sucursal_id: sucursalMap.has(String(fila.sucursal_id)) ? sucursalMap.get(String(fila.sucursal_id)) : null,
        usuario_id: userMap.has(String(fila.usuario_id)) ? userMap.get(String(fila.usuario_id)) : null
      }));
    }

    const ventaMap = new Map();
    for (const fila of colecciones.ventas || []) {
      const id = asignarIdVenta(fila.id);
      ventaMap.set(String(fila.id), id);
      await insertar('ventas', ['id', 'negocio_id', 'usuario_id', 'cliente', 'cliente_id', 'caja_id', 'sucursal_id', 'bodega_id', 'subtotal', 'descuento', 'total', 'pago_con', 'cambio', 'tipo_pago', 'tipo_venta', 'mesa_id', 'mesa_nombre', 'mesero_id', 'mesero_nombre', 'propina', 'comision_porcentaje', 'comision_monto', 'comprador_tipo_documento', 'comprador_documento', 'fecha', 'actualizada_en'], {
        id,
        negocio_id: 1,
        usuario_id: userMap.has(String(fila.usuario_id)) ? userMap.get(String(fila.usuario_id)) : null,
        sucursal_id: sucursalMap.has(String(fila.sucursal_id)) ? sucursalMap.get(String(fila.sucursal_id)) : null,
        bodega_id: bodegaMap.has(String(fila.bodega_id)) ? bodegaMap.get(String(fila.bodega_id)) : null,
        cliente: fila.cliente,
        cliente_id: cliMap.has(String(fila.cliente_id)) ? cliMap.get(String(fila.cliente_id)) : null,
        caja_id: cajaMap.has(String(fila.caja_id)) ? cajaMap.get(String(fila.caja_id)) : null,
        subtotal: fila.subtotal,
        descuento: fila.descuento,
        total: fila.total,
        pago_con: fila.pago_con,
        cambio: fila.cambio,
        tipo_pago: fila.tipo_pago,
        tipo_venta: fila.tipo_venta,
        mesa_id: mesaMap.has(String(fila.mesa_id)) ? mesaMap.get(String(fila.mesa_id)) : (fila.mesa_nombre ? mesaPorNombre.get(String(fila.mesa_nombre).toLowerCase()) || null : null),
        mesa_nombre: fila.mesa_nombre,
        mesero_id: meseroMap.has(String(fila.mesero_id)) ? meseroMap.get(String(fila.mesero_id)) : (fila.mesero_nombre ? meseroPorNombre.get(String(fila.mesero_nombre).toLowerCase()) || null : null),
        mesero_nombre: fila.mesero_nombre,
        propina: fila.propina === undefined ? 0 : fila.propina,
        comision_porcentaje: fila.comision_porcentaje === undefined ? 0 : fila.comision_porcentaje,
        comision_monto: fila.comision_monto === undefined ? 0 : fila.comision_monto,
        comprador_tipo_documento: fila.comprador_tipo_documento || null,
        comprador_documento: fila.comprador_documento || null,
        fecha: fila.fecha,
        actualizada_en: fila.actualizada_en || null
      });
      for (const item of fila.items || []) {
        detalleId++;
        await insertar('venta_detalle', ['id', 'venta_id', 'producto_id', 'nombre', 'cantidad', 'precio_unitario', 'costo_unitario', 'subtotal', 'codigo_producto', 'categoria_nombre', 'iva_nombre', 'iva_porcentaje'], {
          id: detalleId,
          venta_id: id,
          producto_id: prodMap.has(String(item.producto_id)) ? prodMap.get(String(item.producto_id)) : null,
          nombre: item.nombre,
          cantidad: item.cantidad,
          precio_unitario: item.precio_unitario,
          costo_unitario: item.costo_unitario,
          subtotal: item.subtotal,
          codigo_producto: item.codigo_producto || null,
          categoria_nombre: item.categoria_nombre || null,
          iva_nombre: item.iva_nombre || null,
          iva_porcentaje: item.iva_porcentaje === undefined ? null : item.iva_porcentaje
        });
      }
    }

    const compraMap = new Map();
    for (const fila of colecciones.compras || []) {
      const id = asignarIdCompra(fila.id);
      compraMap.set(String(fila.id), id);
      await insertar('compras', ['id', 'negocio_id', 'proveedor_id', 'proveedor_nombre', 'numero_factura', 'fecha', 'sucursal_id', 'bodega_id', 'subtotal', 'total', 'forma_pago', 'observaciones', 'usuario_id', 'usuario_nombre', 'created_at'], Object.assign({}, fila, {
        id,
        negocio_id: 1,
        proveedor_id: provMap.has(String(fila.proveedor_id)) ? provMap.get(String(fila.proveedor_id)) : null,
        sucursal_id: sucursalMap.has(String(fila.sucursal_id)) ? sucursalMap.get(String(fila.sucursal_id)) : null,
        bodega_id: bodegaMap.has(String(fila.bodega_id)) ? bodegaMap.get(String(fila.bodega_id)) : null,
        usuario_id: userMap.has(String(fila.usuario_id)) ? userMap.get(String(fila.usuario_id)) : null
      }));
    }

    for (const fila of colecciones.compra_detalle || []) {
      const compraNueva = compraMap.get(String(fila.compra_id));
      if (!compraNueva) continue;
      await insertar('compra_detalle', ['compra_id', 'producto_id', 'nombre', 'cantidad', 'costo_unitario', 'subtotal', 'lote', 'fecha_vencimiento'], Object.assign({}, fila, {
        compra_id: compraNueva,
        producto_id: prodMap.has(String(fila.producto_id)) ? prodMap.get(String(fila.producto_id)) : null
      }));
    }

    for (const fila of colecciones.lotes || []) {
      await insertar('lotes', ['id', 'negocio_id', 'producto_id', 'producto_nombre', 'compra_id', 'lote', 'cantidad', 'cantidad_inicial', 'fecha_vencimiento', 'created_at'], Object.assign({}, fila, {
        id: asignarIdLote(fila.id),
        negocio_id: 1,
        producto_id: prodMap.has(String(fila.producto_id)) ? prodMap.get(String(fila.producto_id)) : null,
        compra_id: compraMap.has(String(fila.compra_id)) ? compraMap.get(String(fila.compra_id)) : null
      }));
    }

    for (const fila of colecciones.caja_movimientos || []) {
      await insertar('caja_movimientos', ['id', 'negocio_id', 'caja_id', 'tipo', 'monto', 'motivo', 'usuario_id', 'usuario_nombre', 'creado_en'], Object.assign({}, fila, {
        id: asignarIdMov(fila.id),
        negocio_id: 1,
        caja_id: cajaMap.has(String(fila.caja_id)) ? cajaMap.get(String(fila.caja_id)) : null,
        usuario_id: userMap.has(String(fila.usuario_id)) ? userMap.get(String(fila.usuario_id)) : null
      }));
    }

    for (const fila of colecciones.venta_pagos || []) {
      await insertar('venta_pagos', ['id', 'negocio_id', 'venta_id', 'cliente_id', 'monto', 'metodo', 'nota', 'usuario_id', 'usuario_nombre', 'creado_en'], Object.assign({}, fila, {
        id: asignarIdPago(fila.id),
        negocio_id: 1,
        venta_id: ventaMap.has(String(fila.venta_id)) ? ventaMap.get(String(fila.venta_id)) : null,
        cliente_id: cliMap.has(String(fila.cliente_id)) ? cliMap.get(String(fila.cliente_id)) : null,
        usuario_id: userMap.has(String(fila.usuario_id)) ? userMap.get(String(fila.usuario_id)) : null
      }));
    }

    for (const fila of colecciones.auditoria || []) {
      await insertar('auditoria', ['id', 'negocio_id', 'sucursal_id', 'usuario_tipo', 'usuario_id', 'usuario_nombre', 'accion', 'entidad', 'entidad_id', 'detalle', 'creado_en'], Object.assign({}, fila, {
        id: asignarIdAudit(fila.id),
        negocio_id: 1,
        sucursal_id: sucursalMap.has(String(fila.sucursal_id)) ? sucursalMap.get(String(fila.sucursal_id)) : null
      }));
    }

    const devolucionMap = new Map();
    for (const fila of colecciones.devoluciones || []) {
      const id = asignarIdDevolucion(fila.id);
      devolucionMap.set(String(fila.id), id);
      await insertar('devoluciones', ['id', 'negocio_id', 'venta_id', 'caja_id', 'sucursal_id', 'bodega_id', 'motivo', 'metodo', 'total', 'usuario_id', 'usuario_nombre', 'creado_en'], Object.assign({}, fila, {
        id,
        negocio_id: 1,
        venta_id: ventaMap.has(String(fila.venta_id)) ? ventaMap.get(String(fila.venta_id)) : null,
        caja_id: cajaMap.has(String(fila.caja_id)) ? cajaMap.get(String(fila.caja_id)) : null,
        sucursal_id: sucursalMap.has(String(fila.sucursal_id)) ? sucursalMap.get(String(fila.sucursal_id)) : null,
        bodega_id: bodegaMap.has(String(fila.bodega_id)) ? bodegaMap.get(String(fila.bodega_id)) : null,
        usuario_id: userMap.has(String(fila.usuario_id)) ? userMap.get(String(fila.usuario_id)) : null
      }));
    }

    for (const fila of colecciones.devolucion_detalle || []) {
      const devolucionNueva = devolucionMap.get(String(fila.devolucion_id));
      if (!devolucionNueva) continue;
      await insertar('devolucion_detalle', ['id', 'devolucion_id', 'producto_id', 'nombre', 'cantidad', 'precio_unitario', 'subtotal'], Object.assign({}, fila, {
        id: asignarIdDevolucionDetalle(fila.id),
        devolucion_id: devolucionNueva,
        producto_id: prodMap.has(String(fila.producto_id)) ? prodMap.get(String(fila.producto_id)) : null
      }));
    }

    const transferenciaMap = new Map();
    for (const fila of colecciones.transferencias || []) {
      const id = asignarIdTransferencia(fila.id);
      transferenciaMap.set(String(fila.id), id);
      await insertar('transferencias', ['id', 'negocio_id', 'sucursal_origen_id', 'sucursal_destino_id', 'bodega_origen_id', 'bodega_destino_id', 'fecha', 'estado', 'motivo', 'usuario_id', 'usuario_nombre', 'creado_en'], Object.assign({}, fila, {
        id,
        negocio_id: 1,
        sucursal_origen_id: sucursalMap.has(String(fila.sucursal_origen_id)) ? sucursalMap.get(String(fila.sucursal_origen_id)) : null,
        sucursal_destino_id: sucursalMap.has(String(fila.sucursal_destino_id)) ? sucursalMap.get(String(fila.sucursal_destino_id)) : null,
        bodega_origen_id: bodegaMap.has(String(fila.bodega_origen_id)) ? bodegaMap.get(String(fila.bodega_origen_id)) : null,
        bodega_destino_id: bodegaMap.has(String(fila.bodega_destino_id)) ? bodegaMap.get(String(fila.bodega_destino_id)) : null,
        usuario_id: userMap.has(String(fila.usuario_id)) ? userMap.get(String(fila.usuario_id)) : null
      }));
    }
    for (const fila of colecciones.transferencia_detalle || []) {
      const transferenciaNueva = transferenciaMap.get(String(fila.transferencia_id));
      if (!transferenciaNueva) continue;
      await insertar('transferencia_detalle', ['id', 'transferencia_id', 'producto_id', 'nombre', 'cantidad'], Object.assign({}, fila, {
        id: asignarIdTransferenciaDetalle(fila.id),
        transferencia_id: transferenciaNueva,
        producto_id: prodMap.has(String(fila.producto_id)) ? prodMap.get(String(fila.producto_id)) : null
      }));
    }

    for (const fila of colecciones.proveedor_pagos || []) {
      await insertar('proveedor_pagos', ['id', 'negocio_id', 'proveedor_id', 'compra_id', 'monto', 'metodo', 'nota', 'usuario_id', 'usuario_nombre', 'creado_en'], Object.assign({}, fila, {
        id: asignarIdProvPago(fila.id),
        negocio_id: 1,
        proveedor_id: provMap.has(String(fila.proveedor_id)) ? provMap.get(String(fila.proveedor_id)) : null,
        compra_id: compraMap.has(String(fila.compra_id)) ? compraMap.get(String(fila.compra_id)) : null,
        usuario_id: userMap.has(String(fila.usuario_id)) ? userMap.get(String(fila.usuario_id)) : null
      }));
    }

    for (const fila of colecciones.gastos || []) {
      await insertar('gastos', ['id', 'negocio_id', 'sucursal_id', 'fecha', 'categoria', 'descripcion', 'monto', 'metodo', 'usuario_id', 'usuario_nombre', 'creado_en'], Object.assign({}, fila, {
        id: asignarIdGasto(fila.id),
        negocio_id: 1,
        sucursal_id: sucursalMap.has(String(fila.sucursal_id)) ? sucursalMap.get(String(fila.sucursal_id)) : null,
        usuario_id: userMap.has(String(fila.usuario_id)) ? userMap.get(String(fila.usuario_id)) : null
      }));
    }

    await insertar('info_respaldo', ['negocio_id', 'negocio', 'generado_en'], {
      negocio_id: 1,
      negocio: business.nombre_comercial || business.codigo || data.key || '',
      generado_en: new Date().toISOString()
    });

    return {
      categorias: (colecciones.categorias || []).length,
      productos: (colecciones.productos || []).length,
      meseros: (colecciones.meseros || []).length,
      mesas: (colecciones.mesas || []).length,
      metodos_pago: (colecciones.metodos_pago || []).length,
      usuarios: (colecciones.usuarios || []).length,
      ventas: (colecciones.ventas || []).length,
      proveedores: (colecciones.proveedores || []).length,
      clientes: (colecciones.clientes || []).length,
      cajas: (colecciones.cajas || []).length,
      compras: (colecciones.compras || []).length,
      venta_pagos: (colecciones.venta_pagos || []).length,
      devoluciones: (colecciones.devoluciones || []).length,
      proveedor_pagos: (colecciones.proveedor_pagos || []).length,
      gastos: (colecciones.gastos || []).length,
      auditoria: (colecciones.auditoria || []).length
    };
  } finally {
    await dbCerrar(inst);
  }
}

async function insertarFilaRestaurada(tabla, columnas, fila, idOriginal) {
  const cols = [];
  const vals = [];
  if (idOriginal !== undefined && idOriginal !== null) {
    const ocupa = await get(`SELECT 1 AS x FROM ${tabla} WHERE id = ?`, [idOriginal]);
    if (!ocupa) {
      cols.push('id');
      vals.push(idOriginal);
    }
  }
  for (const c of columnas) {
    if (c === 'id') continue;
    cols.push(c);
    vals.push(fila[c] === undefined ? null : fila[c]);
  }
  const res = await run(`INSERT INTO ${tabla} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`, vals);
  return res.lastID;
}

const CAMPOS_LICENCIA_NEGOCIO = ['dias_activacion', 'dias_mora', 'fecha_activacion', 'fecha_vencimiento', 'fecha_corte', 'estado', 'membresia_id', 'licencia_codigo_hash', 'licencia_codigo_visible', 'licencia_codigo_confirmado', 'licencia_codigo_generado_en'];

async function restaurarNegocioDesdeArchivo(ruta, opciones = {}) {
  const preservarLicencia = !!(opciones && opciones.preservarLicencia);
  await run('ATTACH DATABASE ? AS rest', [ruta]);
  try {
    const snapNeg = await get('SELECT * FROM rest.negocios LIMIT 1');
    if (!snapNeg) throw new Error('El respaldo no contiene datos del negocio');

    const tablasRest = new Set((await all("SELECT name FROM rest.sqlite_master WHERE type='table'")).map(r => r.name));
    const filasRest = async (tabla) => tablasRest.has(tabla) ? await all(`SELECT * FROM rest.${tabla} ORDER BY id`) : [];

    const colsNegocio = ['codigo', 'razon_social', 'nombre_comercial', 'propietario', 'telefono', 'direccion', 'ciudad', 'correo', 'rfc', 'whatsapp_contacto', 'dias_activacion', 'dias_mora', 'fecha_registro', 'fecha_activacion', 'fecha_vencimiento', 'fecha_corte', 'estado', 'observaciones', 'password_maestra_hash', 'password_maestra_visible', 'membresia_id', 'licencia_codigo_hash', 'licencia_codigo_visible', 'licencia_codigo_confirmado', 'licencia_codigo_generado_en'];
    const existente = snapNeg.codigo ? await get('SELECT * FROM negocios WHERE codigo = ?', [snapNeg.codigo]) : null;

    let targetId;
    let reemplazado = false;

    await run('BEGIN IMMEDIATE');
    try {
      if (existente) {
        targetId = existente.id;
        reemplazado = true;
        await run('DELETE FROM venta_pagos WHERE negocio_id = ?', [targetId]);
        await run('DELETE FROM transferencia_detalle WHERE transferencia_id IN (SELECT id FROM transferencias WHERE negocio_id = ?)', [targetId]);
        await run('DELETE FROM transferencias WHERE negocio_id = ?', [targetId]);
        await run('DELETE FROM devolucion_detalle WHERE devolucion_id IN (SELECT id FROM devoluciones WHERE negocio_id = ?)', [targetId]);
        await run('DELETE FROM devoluciones WHERE negocio_id = ?', [targetId]);
        await run('DELETE FROM proveedor_pagos WHERE negocio_id = ?', [targetId]);
        await run('DELETE FROM gastos WHERE negocio_id = ?', [targetId]);
        await run('DELETE FROM venta_detalle WHERE venta_id IN (SELECT id FROM ventas WHERE negocio_id = ?)', [targetId]);
        await run('DELETE FROM ventas WHERE negocio_id = ?', [targetId]);
        await run('DELETE FROM caja_movimientos WHERE negocio_id = ?', [targetId]);
        await run('DELETE FROM cajas WHERE negocio_id = ?', [targetId]);
        await run('DELETE FROM compra_detalle WHERE compra_id IN (SELECT id FROM compras WHERE negocio_id = ?)', [targetId]);
        await run('DELETE FROM compras WHERE negocio_id = ?', [targetId]);
        await run('DELETE FROM lotes WHERE negocio_id = ?', [targetId]);
        await run('DELETE FROM stock_bodega WHERE negocio_id = ?', [targetId]);
        await run('DELETE FROM bodegas WHERE negocio_id = ?', [targetId]);
        await run('DELETE FROM sucursales WHERE negocio_id = ?', [targetId]);
        await run('DELETE FROM proveedores WHERE negocio_id = ?', [targetId]);
        await run('DELETE FROM clientes WHERE negocio_id = ?', [targetId]);
        await run('DELETE FROM productos WHERE negocio_id = ?', [targetId]);
        await run('DELETE FROM categorias WHERE negocio_id = ?', [targetId]);
        await run('DELETE FROM mesas WHERE negocio_id = ?', [targetId]);
        await run('DELETE FROM meseros WHERE negocio_id = ?', [targetId]);
        await run('DELETE FROM metodos_pago WHERE negocio_id = ?', [targetId]);
        await run('DELETE FROM usuarios_negocio WHERE negocio_id = ?', [targetId]);
        try { await run('DELETE FROM sync_ventas_pendientes WHERE negocio_id = ?', [targetId]); } catch (_) {}
        const sets = colsNegocio.map(c => c + ' = ?').join(', ');
        const valoresNegocio = colsNegocio.map(c => {
          if (preservarLicencia && CAMPOS_LICENCIA_NEGOCIO.includes(c)) {
            return existente[c] === undefined ? null : existente[c];
          }
          return snapNeg[c] === undefined ? null : snapNeg[c];
        });
        await run(`UPDATE negocios SET ${sets} WHERE id = ?`, [...valoresNegocio, targetId]);
      } else {
        const nuevoNegocio = await run(
          `INSERT INTO negocios (${colsNegocio.join(', ')}) VALUES (${colsNegocio.map(() => '?').join(', ')})`,
          colsNegocio.map(c => snapNeg[c] === undefined ? null : snapNeg[c])
        );
        targetId = nuevoNegocio.lastID;
      }

      const membresiaMap = new Map();
      const membresias = preservarLicencia ? [] : await filasRest('membresias');
      for (const fila of membresias) {
        const nombre = fila.nombre || 'Membresía';
        const modulos = typeof fila.modulos === 'string' ? fila.modulos : JSON.stringify(modulosDeMembresia(fila.modulos));
        const existenteMembresia = await get('SELECT id FROM membresias WHERE lower(nombre) = lower(?)', [nombre]);
        let membresiaId;
        if (existenteMembresia) {
          membresiaId = existenteMembresia.id;
          await run('UPDATE membresias SET descripcion=?, dias=?, precio=?, modulos=?, activa=?, max_sucursales=?, created_at=? WHERE id=?', [
            fila.descripcion || null,
            Number(fila.dias) || 30,
            Number(fila.precio) || 0,
            modulos,
            fila.activa === undefined ? 1 : fila.activa,
            Number(fila.max_sucursales) || 0,
            fila.created_at || new Date().toISOString(),
            membresiaId
          ]);
        } else {
          membresiaId = await insertarFilaRestaurada('membresias', ['nombre', 'descripcion', 'dias', 'precio', 'modulos', 'activa', 'max_sucursales', 'created_at'], { ...fila, nombre, modulos }, fila.id);
        }
        membresiaMap.set(String(fila.id), membresiaId);
      }
      if (membresiaMap.size && !preservarLicencia) {
        const idMembresia = membresiaMap.get(String(snapNeg.membresia_id)) || snapNeg.membresia_id || null;
        await run('UPDATE negocios SET membresia_id = ? WHERE id = ?', [idMembresia, targetId]);
      }

      const counts = {};
      counts.membresias = membresias.length;
      const catMap = new Map();
      const categorias = await filasRest('categorias');
      for (const fila of categorias) {
        const nuevo = await insertarFilaRestaurada('categorias', ['negocio_id', 'nombre', 'descripcion', 'iva_config_id', 'iva_nombre', 'iva_porcentaje'], { ...fila, negocio_id: targetId }, fila.id);
        catMap.set(fila.id, nuevo);
      }
      counts.categorias = categorias.length;

      const prodMap = new Map();
      const productos = await filasRest('productos');
      for (const fila of productos) {
        const nuevo = await insertarFilaRestaurada('productos', ['negocio_id', 'codigo', 'nombre', 'categoria_id', 'precio_compra', 'precio_venta', 'stock', 'stock_minimo', 'imagen', 'activo', 'created_at'], {
          ...fila,
          negocio_id: targetId,
          categoria_id: catMap.has(fila.categoria_id) ? catMap.get(fila.categoria_id) : null
        }, fila.id);
        prodMap.set(fila.id, nuevo);
      }
      counts.productos = productos.length;

      const meseroMap = new Map();
      const meseroPorNombre = new Map();
      const meserosRest = await filasRest('meseros');
      for (const fila of meserosRest) {
        const nuevo = await insertarFilaRestaurada('meseros', ['negocio_id', 'nombre', 'cedula', 'celular', 'comision_porcentaje', 'activo', 'created_at'], { ...fila, negocio_id: targetId }, fila.id);
        meseroMap.set(fila.id, nuevo);
        meseroPorNombre.set(String(fila.nombre || '').toLowerCase(), nuevo);
      }
      counts.meseros = meserosRest.length;

      const mesaMap = new Map();
      const mesas = await filasRest('mesas');
      for (const fila of mesas) {
        const nuevo = await insertarFilaRestaurada('mesas', ['negocio_id', 'nombre', 'zona', 'capacidad', 'mesero', 'mesero_id', 'estado', 'activo', 'created_at'], {
          ...fila,
          negocio_id: targetId,
          mesero_id: meseroMap.has(fila.mesero_id) ? meseroMap.get(fila.mesero_id) : (fila.mesero ? meseroPorNombre.get(String(fila.mesero).toLowerCase()) || null : null)
        }, fila.id);
        mesaMap.set(fila.id, nuevo);
      }
      counts.mesas = mesas.length;

      const metodos = await filasRest('metodos_pago');
      for (const fila of metodos) {
        await insertarFilaRestaurada('metodos_pago', ['negocio_id', 'nombre', 'icono', 'activo', 'created_at'], { ...fila, negocio_id: targetId }, fila.id);
      }
      counts.metodos_pago = metodos.length;

      const sucursalMap = new Map();
      const sucursales = await filasRest('sucursales');
      for (const fila of sucursales) {
        const nuevo = await insertarFilaRestaurada('sucursales', ['negocio_id', 'codigo', 'nombre', 'razon_social', 'propietario', 'direccion', 'ciudad', 'telefono', 'correo', 'rfc', 'whatsapp', 'activa', 'es_principal', 'password_maestra_hash', 'creado_en'], { ...fila, negocio_id: targetId }, fila.id);
        sucursalMap.set(fila.id, nuevo);
      }
      for (const fila of sucursales) {
        const nuevoId = sucursalMap.get(fila.id);
        const padreId = sucursalMap.get(fila.sucursal_padre_id);
        if (nuevoId && padreId) await run('UPDATE sucursales SET sucursal_padre_id = ? WHERE id = ?', [padreId, nuevoId]);
      }
      for (const fila of meserosRest) {
        const nuevoId = meseroMap.get(fila.id);
        const sucursal = sucursalMap.get(fila.sucursal_id);
        if (nuevoId && sucursal) await run('UPDATE meseros SET sucursal_id = ? WHERE id = ?', [sucursal, nuevoId]);
      }
      for (const fila of mesas) {
        const nuevoId = mesaMap.get(fila.id);
        const sucursal = sucursalMap.get(fila.sucursal_id);
        if (nuevoId && sucursal) await run('UPDATE mesas SET sucursal_id = ? WHERE id = ?', [sucursal, nuevoId]);
      }
      counts.sucursales = sucursales.length;
      const bodegaMap = new Map();
      const bodegas = await filasRest('bodegas');
      for (const fila of bodegas) {
        const nuevo = await insertarFilaRestaurada('bodegas', ['negocio_id', 'sucursal_id', 'codigo', 'nombre', 'tipo', 'activa', 'creado_en'], {
          ...fila,
          negocio_id: targetId,
          sucursal_id: sucursalMap.has(fila.sucursal_id) ? sucursalMap.get(fila.sucursal_id) : null
        }, fila.id);
        bodegaMap.set(fila.id, nuevo);
      }
      counts.bodegas = bodegas.length;
      const stockBodega = await filasRest('stock_bodega');
      for (const fila of stockBodega) {
        await insertarFilaRestaurada('stock_bodega', ['negocio_id', 'bodega_id', 'producto_id', 'cantidad'], {
          ...fila,
          negocio_id: targetId,
          bodega_id: bodegaMap.has(fila.bodega_id) ? bodegaMap.get(fila.bodega_id) : null,
          producto_id: prodMap.has(fila.producto_id) ? prodMap.get(fila.producto_id) : null
        }, fila.id);
      }
      counts.stock_bodega = stockBodega.length;

      const userMap = new Map();
      const usuarios = await filasRest('usuarios_negocio');
      for (const fila of usuarios) {
        let username = fila.username || ('usuario_' + targetId + '_' + fila.id);
        if (await get('SELECT 1 AS x FROM usuarios_negocio WHERE username = ?', [username])) {
          const base = String(username) + '_r' + targetId;
          let candidato = base;
          let n = 1;
          while (await get('SELECT 1 AS x FROM usuarios_negocio WHERE username = ?', [candidato])) {
            candidato = base + '_' + n;
            n++;
            if (n > 999) { candidato = base + '_' + Date.now(); break; }
          }
          username = candidato;
        }
        const nuevo = await insertarFilaRestaurada('usuarios_negocio', ['negocio_id', 'sucursal_id', 'username', 'password_hash', 'password_visible', 'nombre', 'rol', 'activo', 'created_at', 'modulos', 'password_maestra_hash', 'password_maestra_visible'], { ...fila, negocio_id: targetId, sucursal_id: sucursalMap.has(fila.sucursal_id) ? sucursalMap.get(fila.sucursal_id) : null, username, password_hash: fila.password_hash || '', modulos: JSON.stringify(normalizarModulos(fila.modulos, fila.rol)) }, fila.id);
        userMap.set(fila.id, nuevo);
      }
      counts.usuarios = usuarios.length;

      const provMap = new Map();
      const proveedores = await filasRest('proveedores');
      for (const fila of proveedores) {
        const nuevo = await insertarFilaRestaurada('proveedores', ['negocio_id', 'nombre', 'telefono', 'correo', 'direccion', 'notas', 'activo', 'created_at'], { ...fila, negocio_id: targetId }, fila.id);
        provMap.set(fila.id, nuevo);
      }
      counts.proveedores = proveedores.length;

      const cliMap = new Map();
      const clientes = await filasRest('clientes');
      for (const fila of clientes) {
        const nuevo = await insertarFilaRestaurada('clientes', ['negocio_id', 'nombre', 'tipo_documento', 'documento', 'telefono', 'correo', 'direccion', 'notas', 'permite_fiado', 'activo', 'created_at'], { permite_fiado: 1, ...fila, negocio_id: targetId }, fila.id);
        cliMap.set(fila.id, nuevo);
      }
      counts.clientes = clientes.length;

      const cajaMap = new Map();
      const cajas = await filasRest('cajas');
      for (const fila of cajas) {
        const nuevo = await insertarFilaRestaurada('cajas', ['negocio_id', 'sucursal_id', 'usuario_id', 'usuario_nombre', 'base_inicial', 'apertura_en', 'cierre_en', 'total_ventas', 'cantidad_ventas', 'efectivo_esperado', 'efectivo_contado', 'diferencia', 'notas', 'estado'], {
          ...fila,
          negocio_id: targetId,
          sucursal_id: sucursalMap.has(fila.sucursal_id) ? sucursalMap.get(fila.sucursal_id) : null,
          usuario_id: userMap.has(fila.usuario_id) ? userMap.get(fila.usuario_id) : null
        }, fila.id);
        cajaMap.set(fila.id, nuevo);
      }
      counts.cajas = cajas.length;

      const ventaMap = new Map();
      const ventas = await filasRest('ventas');
      for (const fila of ventas) {
        const nuevo = await insertarFilaRestaurada('ventas', ['negocio_id', 'usuario_id', 'cliente', 'cliente_id', 'caja_id', 'sucursal_id', 'bodega_id', 'subtotal', 'descuento', 'total', 'pago_con', 'cambio', 'tipo_pago', 'tipo_venta', 'mesa_id', 'mesa_nombre', 'mesero_id', 'mesero_nombre', 'propina', 'comision_porcentaje', 'comision_monto', 'comprador_tipo_documento', 'comprador_documento', 'fecha', 'actualizada_en'], {
          ...fila,
          negocio_id: targetId,
          usuario_id: userMap.has(fila.usuario_id) ? userMap.get(fila.usuario_id) : null,
          sucursal_id: sucursalMap.has(fila.sucursal_id) ? sucursalMap.get(fila.sucursal_id) : null,
          bodega_id: bodegaMap.has(fila.bodega_id) ? bodegaMap.get(fila.bodega_id) : null,
          cliente_id: cliMap.has(fila.cliente_id) ? cliMap.get(fila.cliente_id) : null,
          caja_id: cajaMap.has(fila.caja_id) ? cajaMap.get(fila.caja_id) : null,
          mesa_id: mesaMap.has(fila.mesa_id) ? mesaMap.get(fila.mesa_id) : null,
          mesero_id: meseroMap.has(fila.mesero_id) ? meseroMap.get(fila.mesero_id) : (fila.mesero_nombre ? meseroPorNombre.get(String(fila.mesero_nombre).toLowerCase()) || null : null),
          propina: fila.propina === undefined ? 0 : fila.propina,
          comision_porcentaje: fila.comision_porcentaje === undefined ? 0 : fila.comision_porcentaje,
          comision_monto: fila.comision_monto === undefined ? 0 : fila.comision_monto,
          comprador_tipo_documento: fila.comprador_tipo_documento || null,
          comprador_documento: fila.comprador_documento || null
        }, fila.id);
        ventaMap.set(fila.id, nuevo);
      }
      counts.ventas = ventas.length;

      const detalles = await filasRest('venta_detalle');
      let detallesInsertados = 0;
      for (const fila of detalles) {
        const ventaNueva = ventaMap.get(fila.venta_id);
        if (!ventaNueva) continue;
        await insertarFilaRestaurada('venta_detalle', ['venta_id', 'producto_id', 'nombre', 'cantidad', 'precio_unitario', 'costo_unitario', 'subtotal', 'codigo_producto', 'categoria_nombre', 'iva_nombre', 'iva_porcentaje'], {
          ...fila,
          venta_id: ventaNueva,
          producto_id: prodMap.has(fila.producto_id) ? prodMap.get(fila.producto_id) : null,
          codigo_producto: fila.codigo_producto || null,
          categoria_nombre: fila.categoria_nombre || null,
          iva_nombre: fila.iva_nombre || null,
          iva_porcentaje: fila.iva_porcentaje === undefined ? null : fila.iva_porcentaje
        }, fila.id);
        detallesInsertados++;
      }
      counts.venta_detalle = detallesInsertados;

      const compraMap = new Map();
      const compras = await filasRest('compras');
      for (const fila of compras) {
        const nuevo = await insertarFilaRestaurada('compras', ['negocio_id', 'proveedor_id', 'proveedor_nombre', 'numero_factura', 'fecha', 'sucursal_id', 'bodega_id', 'subtotal', 'total', 'forma_pago', 'observaciones', 'usuario_id', 'usuario_nombre', 'created_at'], {
          ...fila,
          negocio_id: targetId,
          proveedor_id: provMap.has(fila.proveedor_id) ? provMap.get(fila.proveedor_id) : null,
          sucursal_id: sucursalMap.has(fila.sucursal_id) ? sucursalMap.get(fila.sucursal_id) : null,
          bodega_id: bodegaMap.has(fila.bodega_id) ? bodegaMap.get(fila.bodega_id) : null
        }, fila.id);
        compraMap.set(fila.id, nuevo);
      }
      counts.compras = compras.length;

      const compraDetalle = await filasRest('compra_detalle');
      let comprasDetalleInsertados = 0;
      for (const fila of compraDetalle) {
        const compraNueva = compraMap.get(fila.compra_id);
        if (!compraNueva) continue;
        await insertarFilaRestaurada('compra_detalle', ['compra_id', 'producto_id', 'nombre', 'cantidad', 'costo_unitario', 'subtotal', 'lote', 'fecha_vencimiento'], {
          ...fila,
          compra_id: compraNueva,
          producto_id: prodMap.has(fila.producto_id) ? prodMap.get(fila.producto_id) : null
        }, fila.id);
        comprasDetalleInsertados++;
      }
      counts.compra_detalle = comprasDetalleInsertados;

      const lotes = await filasRest('lotes');
      for (const fila of lotes) {
        await insertarFilaRestaurada('lotes', ['negocio_id', 'producto_id', 'producto_nombre', 'compra_id', 'lote', 'cantidad', 'cantidad_inicial', 'fecha_vencimiento', 'created_at'], {
          ...fila,
          negocio_id: targetId,
          producto_id: prodMap.has(fila.producto_id) ? prodMap.get(fila.producto_id) : null,
          compra_id: compraMap.has(fila.compra_id) ? compraMap.get(fila.compra_id) : null
        }, fila.id);
      }
      counts.lotes = lotes.length;

      const movimientos = await filasRest('caja_movimientos');
      for (const fila of movimientos) {
        await insertarFilaRestaurada('caja_movimientos', ['negocio_id', 'caja_id', 'tipo', 'monto', 'motivo', 'usuario_id', 'usuario_nombre', 'creado_en'], {
          ...fila,
          negocio_id: targetId,
          caja_id: cajaMap.has(fila.caja_id) ? cajaMap.get(fila.caja_id) : null,
          usuario_id: userMap.has(fila.usuario_id) ? userMap.get(fila.usuario_id) : null
        }, fila.id);
      }
      counts.caja_movimientos = movimientos.length;

      const pagos = await filasRest('venta_pagos');
      for (const fila of pagos) {
        await insertarFilaRestaurada('venta_pagos', ['negocio_id', 'venta_id', 'cliente_id', 'monto', 'metodo', 'nota', 'usuario_id', 'usuario_nombre', 'creado_en'], {
          ...fila,
          negocio_id: targetId,
          venta_id: ventaMap.has(fila.venta_id) ? ventaMap.get(fila.venta_id) : null,
          cliente_id: cliMap.has(fila.cliente_id) ? cliMap.get(fila.cliente_id) : null,
          usuario_id: userMap.has(fila.usuario_id) ? userMap.get(fila.usuario_id) : null
        }, fila.id);
      }
      counts.venta_pagos = pagos.length;

      const devolucionMap = new Map();
      const devolucionesRest = await filasRest('devoluciones');
      for (const fila of devolucionesRest) {
        const nuevo = await insertarFilaRestaurada('devoluciones', ['negocio_id', 'venta_id', 'caja_id', 'sucursal_id', 'bodega_id', 'motivo', 'metodo', 'total', 'usuario_id', 'usuario_nombre', 'creado_en'], {
          ...fila,
          negocio_id: targetId,
          venta_id: ventaMap.has(fila.venta_id) ? ventaMap.get(fila.venta_id) : null,
          caja_id: cajaMap.has(fila.caja_id) ? cajaMap.get(fila.caja_id) : null,
          sucursal_id: sucursalMap.has(fila.sucursal_id) ? sucursalMap.get(fila.sucursal_id) : null,
          bodega_id: bodegaMap.has(fila.bodega_id) ? bodegaMap.get(fila.bodega_id) : null,
          usuario_id: userMap.has(fila.usuario_id) ? userMap.get(fila.usuario_id) : null
        }, fila.id);
        devolucionMap.set(fila.id, nuevo);
      }
      counts.devoluciones = devolucionesRest.length;

      const devolucionDetalle = await filasRest('devolucion_detalle');
      let devolucionDetalleInsertados = 0;
      for (const fila of devolucionDetalle) {
        const devolucionNueva = devolucionMap.get(fila.devolucion_id);
        if (!devolucionNueva) continue;
        await insertarFilaRestaurada('devolucion_detalle', ['devolucion_id', 'producto_id', 'nombre', 'cantidad', 'precio_unitario', 'subtotal'], {
          ...fila,
          devolucion_id: devolucionNueva,
          producto_id: prodMap.has(fila.producto_id) ? prodMap.get(fila.producto_id) : null
        }, fila.id);
        devolucionDetalleInsertados++;
      }
      counts.devolucion_detalle = devolucionDetalleInsertados;

      const transferenciaMap = new Map();
      const transferencias = await filasRest('transferencias');
      for (const fila of transferencias) {
        const nuevo = await insertarFilaRestaurada('transferencias', ['negocio_id', 'sucursal_origen_id', 'sucursal_destino_id', 'bodega_origen_id', 'bodega_destino_id', 'fecha', 'estado', 'motivo', 'usuario_id', 'usuario_nombre', 'creado_en'], {
          ...fila,
          negocio_id: targetId,
          sucursal_origen_id: sucursalMap.has(fila.sucursal_origen_id) ? sucursalMap.get(fila.sucursal_origen_id) : null,
          sucursal_destino_id: sucursalMap.has(fila.sucursal_destino_id) ? sucursalMap.get(fila.sucursal_destino_id) : null,
          bodega_origen_id: bodegaMap.has(fila.bodega_origen_id) ? bodegaMap.get(fila.bodega_origen_id) : null,
          bodega_destino_id: bodegaMap.has(fila.bodega_destino_id) ? bodegaMap.get(fila.bodega_destino_id) : null,
          usuario_id: userMap.has(fila.usuario_id) ? userMap.get(fila.usuario_id) : null
        }, fila.id);
        transferenciaMap.set(fila.id, nuevo);
      }
      counts.transferencias = transferencias.length;
      const transferenciaDetalle = await filasRest('transferencia_detalle');
      let transferenciaDetalleInsertados = 0;
      for (const fila of transferenciaDetalle) {
        const transferenciaNueva = transferenciaMap.get(fila.transferencia_id);
        if (!transferenciaNueva) continue;
        await insertarFilaRestaurada('transferencia_detalle', ['transferencia_id', 'producto_id', 'nombre', 'cantidad'], {
          ...fila,
          transferencia_id: transferenciaNueva,
          producto_id: prodMap.has(fila.producto_id) ? prodMap.get(fila.producto_id) : null
        }, fila.id);
        transferenciaDetalleInsertados++;
      }
      counts.transferencia_detalle = transferenciaDetalleInsertados;

      const proveedorPagosRest = await filasRest('proveedor_pagos');
      for (const fila of proveedorPagosRest) {
        await insertarFilaRestaurada('proveedor_pagos', ['negocio_id', 'proveedor_id', 'compra_id', 'monto', 'metodo', 'nota', 'usuario_id', 'usuario_nombre', 'creado_en'], {
          ...fila,
          negocio_id: targetId,
          proveedor_id: provMap.has(fila.proveedor_id) ? provMap.get(fila.proveedor_id) : null,
          compra_id: compraMap.has(fila.compra_id) ? compraMap.get(fila.compra_id) : null,
          usuario_id: userMap.has(fila.usuario_id) ? userMap.get(fila.usuario_id) : null
        }, fila.id);
      }
      counts.proveedor_pagos = proveedorPagosRest.length;

      const gastosRest = await filasRest('gastos');
      for (const fila of gastosRest) {
        await insertarFilaRestaurada('gastos', ['negocio_id', 'sucursal_id', 'fecha', 'categoria', 'descripcion', 'monto', 'metodo', 'usuario_id', 'usuario_nombre', 'creado_en'], {
          ...fila,
          negocio_id: targetId,
          sucursal_id: sucursalMap.has(fila.sucursal_id) ? sucursalMap.get(fila.sucursal_id) : null,
          usuario_id: userMap.has(fila.usuario_id) ? userMap.get(fila.usuario_id) : null
        }, fila.id);
      }
      counts.gastos = gastosRest.length;

      const auditorias = await filasRest('auditoria');
      for (const fila of auditorias) {
        await insertarFilaRestaurada('auditoria', ['negocio_id', 'sucursal_id', 'usuario_tipo', 'usuario_id', 'usuario_nombre', 'accion', 'entidad', 'entidad_id', 'detalle', 'creado_en'], { ...fila, negocio_id: targetId, sucursal_id: sucursalMap.has(fila.sucursal_id) ? sucursalMap.get(fila.sucursal_id) : null }, fila.id);
      }
      counts.auditoria = auditorias.length;

      const ingresosRest = await filasRest('ingresos');
      for (const fila of ingresosRest) {
        const idMembresia = membresiaMap.has(String(fila.membresia_id)) ? membresiaMap.get(String(fila.membresia_id)) : fila.membresia_id;
        await insertarFilaRestaurada('ingresos', ['negocio_id', 'negocio_codigo', 'negocio_nombre', 'membresia_id', 'membresia_nombre', 'concepto', 'monto', 'metodo', 'referencia', 'fecha', 'created_at'], {
          ...fila,
          negocio_id: targetId,
          membresia_id: idMembresia || null
        }, fila.id);
      }
      counts.ingresos = ingresosRest.length;

      const notificaciones = await filasRest('notificaciones');
      for (const fila of notificaciones) {
        const datos = [
          fila.tipo || 'info',
          fila.titulo || 'Notificación',
          fila.mensaje || null,
          fila.leida === undefined ? 0 : fila.leida,
          fila.creado_en || new Date().toISOString()
        ];
        if (fila.id !== undefined && fila.id !== null && await get('SELECT 1 AS x FROM notificaciones WHERE id = ?', [fila.id])) {
          await run('UPDATE notificaciones SET tipo=?, titulo=?, mensaje=?, leida=?, creado_en=? WHERE id=?', [...datos, fila.id]);
        } else {
          await insertarFilaRestaurada('notificaciones', ['tipo', 'titulo', 'mensaje', 'leida', 'creado_en'], fila, fila.id);
        }
      }
      counts.notificaciones = notificaciones.length;

      await run('COMMIT');
      return {
        negocio: snapNeg.nombre_comercial || snapNeg.razon_social || 'Negocio',
        codigo: snapNeg.codigo || '',
        negocioId: targetId,
        reemplazado,
        counts
      };
    } catch (e) {
      try { await run('ROLLBACK'); } catch (_) {}
      throw e;
    }
  } finally {
    try { await run('DETACH DATABASE rest'); } catch (_) {}
  }
}

function esHashBcrypt(valor) {
  return typeof valor === 'string' && /^\$2[aby]\$\d{2}\$/.test(valor);
}

function generarCodigoLicencia() {
  let codigo = '';
  for (let i = 0; i < 20; i++) codigo += String(crypto.randomInt(0, 10));
  return codigo;
}

function datosCodigoLicencia() {
  const codigo = generarCodigoLicencia();
  return {
    codigo,
    hash: bcrypt.hashSync(codigo, 10),
    visible: cifrar(codigo),
    generadoEn: new Date().toISOString()
  };
}

async function renovarCodigoLicencia(negocioId) {
  const datos = datosCodigoLicencia();
  await run(
    'UPDATE negocios SET licencia_codigo_hash=?, licencia_codigo_visible=?, licencia_codigo_confirmado=0, licencia_codigo_generado_en=? WHERE id=?',
    [datos.hash, datos.visible, datos.generadoEn, negocioId]
  );
  return datos;
}

async function borrarDatosDelNegocio(negocioId) {
  await run('DELETE FROM venta_pagos WHERE negocio_id = ?', [negocioId]);
  await run('DELETE FROM transferencia_detalle WHERE transferencia_id IN (SELECT id FROM transferencias WHERE negocio_id = ?)', [negocioId]);
  await run('DELETE FROM transferencias WHERE negocio_id = ?', [negocioId]);
  await run('DELETE FROM devolucion_detalle WHERE devolucion_id IN (SELECT id FROM devoluciones WHERE negocio_id = ?)', [negocioId]);
  await run('DELETE FROM devoluciones WHERE negocio_id = ?', [negocioId]);
  await run('DELETE FROM proveedor_pagos WHERE negocio_id = ?', [negocioId]);
  await run('DELETE FROM gastos WHERE negocio_id = ?', [negocioId]);
  await run('DELETE FROM venta_detalle WHERE venta_id IN (SELECT id FROM ventas WHERE negocio_id = ?)', [negocioId]);
  await run('DELETE FROM ventas WHERE negocio_id = ?', [negocioId]);
  await run('DELETE FROM caja_movimientos WHERE negocio_id = ?', [negocioId]);
  await run('DELETE FROM cajas WHERE negocio_id = ?', [negocioId]);
  await run('DELETE FROM compra_detalle WHERE compra_id IN (SELECT id FROM compras WHERE negocio_id = ?)', [negocioId]);
  await run('DELETE FROM compras WHERE negocio_id = ?', [negocioId]);
  await run('DELETE FROM lotes WHERE negocio_id = ?', [negocioId]);
  await run('DELETE FROM stock_bodega WHERE negocio_id = ?', [negocioId]);
  await run('DELETE FROM bodegas WHERE negocio_id = ?', [negocioId]);
  await run('DELETE FROM sucursales WHERE negocio_id = ?', [negocioId]);
  await run('DELETE FROM proveedores WHERE negocio_id = ?', [negocioId]);
  await run('DELETE FROM clientes WHERE negocio_id = ?', [negocioId]);
  await run('DELETE FROM productos WHERE negocio_id = ?', [negocioId]);
  await run('DELETE FROM categorias WHERE negocio_id = ?', [negocioId]);
  await run('DELETE FROM mesas WHERE negocio_id = ?', [negocioId]);
  await run('DELETE FROM meseros WHERE negocio_id = ?', [negocioId]);
  await run('DELETE FROM metodos_pago WHERE negocio_id = ?', [negocioId]);
  await run('DELETE FROM usuarios_negocio WHERE negocio_id = ?', [negocioId]);
  await run('DELETE FROM auditoria WHERE negocio_id = ?', [negocioId]);
  await run('DELETE FROM ingresos WHERE negocio_id = ?', [negocioId]);
  try { await run('DELETE FROM info_respaldo WHERE negocio_id = ?', [negocioId]); } catch (_) {}
  try { await run('DELETE FROM sync_ventas_pendientes WHERE negocio_id = ?', [negocioId]); } catch (_) {}
  await run("DELETE FROM config_sistema WHERE clave IN (?, ?)", ['cloud_negocio_pendiente_' + negocioId, 'fb_last_venta_' + negocioId]);
}

async function conservarUsuariosRootLocales() {
  const fila = await get('SELECT COUNT(*) AS n FROM usuarios_root WHERE activo = 1');
  const total = Number(fila && fila.n ? fila.n : 0);
  if (!total) return { restaurados: 0, aviso: 'No hay usuarios ROOT activos en este equipo; conserva la copia de seguridad local.' };
  await autorizarSistemaEnNube();
  return { restaurados: total, aviso: 'Los usuarios ROOT de este equipo se conservaron; la nube no puede sobrescribirlos.' };
}

async function restaurarConfigDesdeNube(filas) {
  let aplicadas = 0;
  for (const fila of filas || []) {
    if (!fila || !firebaseSync || !firebaseSync.esConfigSincronizable(fila.clave)) continue;
    await guardarConfigValor(fila.clave, fila.valor === undefined ? '' : fila.valor);
    aplicadas++;
  }
  return aplicadas;
}

async function restaurarMembresiasDesdeNube(filas) {
  let aplicadas = 0;
  for (const fila of filas || []) {
    const nombre = fila && fila.nombre;
    if (!nombre) continue;
    const modulos = typeof fila.modulos === 'string' ? fila.modulos : JSON.stringify(modulosDeMembresia(fila.modulos));
    const datos = [
      fila.descripcion || null,
      Number(fila.dias) || 30,
      Number(fila.precio) || 0,
      modulos,
      fila.activa === undefined ? 1 : fila.activa,
      Number(fila.max_sucursales) || 0,
      fila.created_at || new Date().toISOString()
    ];
    const existente = await get('SELECT id FROM membresias WHERE lower(nombre) = lower(?)', [nombre]);
    if (existente) {
      await run('UPDATE membresias SET descripcion=?, dias=?, precio=?, modulos=?, activa=?, max_sucursales=?, created_at=? WHERE id=?', [...datos, existente.id]);
    } else {
      await insertarFilaRestaurada('membresias', ['nombre', 'descripcion', 'dias', 'precio', 'modulos', 'activa', 'max_sucursales', 'created_at'], { ...fila, nombre, modulos }, fila.id);
    }
    aplicadas++;
  }
  return aplicadas;
}

async function restaurarNotificacionesDesdeNube(filas) {
  let aplicadas = 0;
  for (const fila of filas || []) {
    if (!fila) continue;
    const datos = [
      fila.tipo || 'info',
      fila.titulo || 'Notificación',
      fila.mensaje || null,
      fila.leida === undefined ? 0 : fila.leida,
      fila.creado_en || new Date().toISOString()
    ];
    if (fila.id !== undefined && fila.id !== null && await get('SELECT 1 AS x FROM notificaciones WHERE id = ?', [fila.id])) {
      await run('UPDATE notificaciones SET tipo=?, titulo=?, mensaje=?, leida=?, creado_en=? WHERE id=?', [...datos, fila.id]);
    } else {
      await insertarFilaRestaurada('notificaciones', ['tipo', 'titulo', 'mensaje', 'leida', 'creado_en'], fila, fila.id);
    }
    aplicadas++;
  }
  return aplicadas;
}

async function restaurarSistemaCompletoDesdeNube() {
  if (!firebaseSync) throw new Error('La nube no está disponible');
  const sistema = await firebaseSync.fetchSystemData();

  const safetyDir = path.join(app.getPath('userData'), 'restore_safety');
  await asegurarDir(safetyDir);
  const safety = path.join(safetyDir, 'licorpos_antes_de_restaurar_' + fileStamp() + '_' + Date.now().toString().slice(-4) + '.db');
  await snapshotBaseDatos(safety);
  const membresiasAplicadas = await restaurarMembresiasDesdeNube(sistema.membresias);
  const notificacionesAplicadas = await restaurarNotificacionesDesdeNube(sistema.notificaciones);

  const negocios = await firebaseSync.listBusinesses();
  const stagingDir = path.join(app.getPath('userData'), 'restore_cloud');
  await asegurarDir(stagingDir);
  const restaurados = [];
  const errores = [];
  let indice = 0;

  for (const negocio of negocios) {
    const staging = path.join(stagingDir, 'nube_' + Date.now() + '_' + (indice++) + '.db');
    try {
      const data = await firebaseSync.fetchBusinessData(negocio.key);
      await crearRespaldoNubeEn(staging, data);
      const resultado = await restaurarNegocioDesdeArchivo(staging);
      const maxVenta = await get('SELECT MAX(id) AS m FROM ventas WHERE negocio_id = ?', [resultado.negocioId]);
      await run("INSERT OR REPLACE INTO config_sistema (clave, valor) VALUES (?,?)",
        ['fb_last_venta_' + resultado.negocioId, String((maxVenta && maxVenta.m) || 0)]);
      await autorizarNegocioEnNube(resultado.negocioId);
      restaurados.push({ key: negocio.key, nombre: resultado.negocio, counts: resultado.counts });
    } catch (e) {
      errores.push((negocio.nombre_comercial || negocio.key) + ': ' + e.message);
    } finally {
      try { await fsp.unlink(staging); } catch (_) {}
    }
  }

  const configAplicada = await restaurarConfigDesdeNube(sistema.config);
  const roots = await conservarUsuariosRootLocales();
  // Si algo falló, los negocios no restaurados siguen marcados como pendientes:
  // borrar esos flags permitiría que datos viejos borren la copia buena de la nube.
  if (!errores.length) {
    await autorizarTodosLosNegociosEnNube();
    await autorizarSincronizacionInicial();
  }
  iniciarProgramadorRespaldos();
  programarRespaldoDiferido();

  return {
    success: true,
    safety,
    negocios: restaurados,
    errores,
    config: configAplicada,
    membresias: membresiasAplicadas,
    notificaciones: notificacionesAplicadas,
    roots: roots.restaurados,
    aviso: roots.aviso
  };
}

// descarga un negocio de la nube y reemplaza sus datos locales (con copia de seguridad previa)
async function restaurarNegocioDesdeNube(businessKey, opciones = {}) {
  if (!firebaseSync) throw new Error('La nube no está disponible');
  const data = await firebaseSync.fetchBusinessData(businessKey);
  const staging = path.join(app.getPath('userData'), 'restore_nube_' + Date.now() + '_' + Math.floor(Math.random() * 1000) + '.db');
  try {
    const counts = await crearRespaldoNubeEn(staging, data);
    let safety = null;
    if (opciones.conCopia !== false) {
      const safetyDir = path.join(app.getPath('userData'), 'restore_safety');
      await asegurarDir(safetyDir);
      safety = opciones.safety || path.join(safetyDir, 'licorpos_antes_de_restaurar_nube_' + fileStamp() + '_' + Date.now().toString().slice(-4) + '.db');
      await snapshotBaseDatos(safety);
    }
    const restaurado = await restaurarNegocioDesdeArchivo(staging);
    const maxVenta = await get('SELECT MAX(id) AS m FROM ventas WHERE negocio_id = ?', [restaurado.negocioId]);
    await run("INSERT OR REPLACE INTO config_sistema (clave, valor) VALUES (?,?)",
      ['fb_last_venta_' + restaurado.negocioId, String((maxVenta && maxVenta.m) || 0)]);
    const maxAudit = await get('SELECT MAX(id) AS m FROM auditoria WHERE negocio_id = ?', [restaurado.negocioId]);
    await run("INSERT OR REPLACE INTO config_sistema (clave, valor) VALUES (?,?)",
      ['fb_last_auditoria_' + restaurado.negocioId, String((maxAudit && maxAudit.m) || 0)]);
    await autorizarNegocioEnNube(restaurado.negocioId);
    await autorizarSincronizacionInicial();
    return { safety, counts, negocio: data.business, ...restaurado };
  } finally {
    try { await fsp.unlink(staging); } catch (_) {}
  }
}

async function restaurarSistemaDesdeArchivo(ruta) {
  const staging = path.join(app.getPath('userData'), 'restore_staging.db');
  try { await fsp.unlink(staging); } catch (_) {}
  await fsp.copyFile(ruta, staging);
  let valido = false;
  try {
    const ins = new sqlite3.Database(staging, sqlite3.OPEN_READONLY);
    try {
      const integridad = await dbGet(ins, 'PRAGMA integrity_check');
      valido = !!(integridad && integridad.integrity_check === 'ok');
    } finally {
      await dbCerrar(ins);
    }
  } catch (_) {
    valido = false;
  }
  if (!valido) {
    try { await fsp.unlink(staging); } catch (_) {}
    throw new Error('El respaldo del sistema está dañado');
  }

  detenerProgramadorRespaldos();
  await cerrarDbPrincipal();
  for (const sufijo of ['-journal', '-wal', '-shm']) {
    try { await fsp.unlink(dbPath + sufijo); } catch (_) {}
  }
  try {
    try {
      await fsp.rename(staging, dbPath);
    } catch (_) {
      await fsp.copyFile(staging, dbPath);
      try { await fsp.unlink(staging); } catch (_) {}
    }
  } catch (e) {
    db = new sqlite3.Database(dbPath);
    aplicarPragmasConexion(db);
    iniciarProgramadorRespaldos();
    throw new Error('No se pudo reemplazar la base de datos: ' + e.message);
  }
  app.relaunch();
  setTimeout(() => app.exit(0), 1200);
}

function initDb() {
  db.serialize(() => {
    db.run(`CREATE TABLE IF NOT EXISTS usuarios_root (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      nombre TEXT,
      activo INTEGER DEFAULT 1,
      created_at TEXT DEFAULT (datetime('now'))
    )`);

    db.run(`CREATE TABLE IF NOT EXISTS negocios (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      codigo TEXT UNIQUE,
      razon_social TEXT NOT NULL,
      nombre_comercial TEXT NOT NULL,
      propietario TEXT,
      telefono TEXT,
      direccion TEXT,
      ciudad TEXT,
      correo TEXT,
      rfc TEXT,
      whatsapp_contacto TEXT DEFAULT '+0000000000',
      dias_activacion INTEGER DEFAULT 30,
      dias_mora INTEGER DEFAULT 5,
      fecha_registro TEXT DEFAULT (datetime('now')),
      fecha_activacion TEXT DEFAULT (datetime('now')),
      fecha_vencimiento TEXT,
      fecha_corte TEXT,
      estado TEXT DEFAULT 'ACTIVO',
      observaciones TEXT,
      password_maestra_hash TEXT,
      password_maestra_visible TEXT,
      membresia_id INTEGER
    )`);

    db.run(`CREATE TABLE IF NOT EXISTS usuarios_negocio (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      negocio_id INTEGER NOT NULL,
      username TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      nombre TEXT,
      rol TEXT DEFAULT 'cajero',
      activo INTEGER DEFAULT 1,
      created_at TEXT DEFAULT (datetime('now')),
      password_visible TEXT,
      modulos TEXT,
      password_maestra_hash TEXT,
      password_maestra_visible TEXT,
      FOREIGN KEY(negocio_id) REFERENCES negocios(id)
    )`);

    db.run(`CREATE TABLE IF NOT EXISTS config_sistema (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      clave TEXT UNIQUE,
      valor TEXT
    )`);

    db.run(`CREATE TABLE IF NOT EXISTS membresias (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      nombre TEXT UNIQUE NOT NULL,
      descripcion TEXT,
      dias INTEGER DEFAULT 30,
      precio REAL DEFAULT 0,
      modulos TEXT DEFAULT '[]',
      activa INTEGER DEFAULT 1,
      created_at TEXT DEFAULT (datetime('now'))
    )`);

    db.run(`CREATE TABLE IF NOT EXISTS ingresos (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      negocio_id INTEGER,
      negocio_codigo TEXT,
      negocio_nombre TEXT,
      membresia_id INTEGER,
      membresia_nombre TEXT,
      concepto TEXT NOT NULL,
      monto REAL NOT NULL DEFAULT 0,
      metodo TEXT DEFAULT 'efectivo',
      referencia TEXT,
      fecha TEXT,
      created_at TEXT DEFAULT (datetime('now'))
    )`);

    db.run(`CREATE TABLE IF NOT EXISTS notificaciones (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tipo TEXT DEFAULT 'info',
      titulo TEXT NOT NULL,
      mensaje TEXT,
      leida INTEGER DEFAULT 0,
      creado_en TEXT DEFAULT (datetime('now'))
    )`);

    db.run(`CREATE TABLE IF NOT EXISTS categorias (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      negocio_id INTEGER NOT NULL,
      nombre TEXT NOT NULL,
      descripcion TEXT,
      FOREIGN KEY(negocio_id) REFERENCES negocios(id)
    )`);

    db.run(`CREATE TABLE IF NOT EXISTS productos (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      negocio_id INTEGER NOT NULL,
      codigo TEXT,
      nombre TEXT NOT NULL,
      categoria_id INTEGER,
      precio_compra REAL DEFAULT 0,
      precio_venta REAL DEFAULT 0,
      stock INTEGER DEFAULT 0,
      stock_minimo INTEGER DEFAULT 5,
      imagen TEXT,
      activo INTEGER DEFAULT 1,
      created_at TEXT DEFAULT (datetime('now')),
      FOREIGN KEY(negocio_id) REFERENCES negocios(id),
      FOREIGN KEY(categoria_id) REFERENCES categorias(id)
    )`);

    db.run(`CREATE TABLE IF NOT EXISTS ventas (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      negocio_id INTEGER NOT NULL,
      usuario_id INTEGER,
      cliente TEXT,
      subtotal REAL DEFAULT 0,
      descuento REAL DEFAULT 0,
      total REAL DEFAULT 0,
      pago_con REAL DEFAULT 0,
      cambio REAL DEFAULT 0,
      tipo_pago TEXT DEFAULT 'efectivo',
      tipo_venta TEXT DEFAULT 'particular',
      mesa_id INTEGER,
      mesa_nombre TEXT,
      mesero_id INTEGER,
      mesero_nombre TEXT,
      propina REAL DEFAULT 0,
      comision_porcentaje REAL DEFAULT 0,
      comision_monto REAL DEFAULT 0,
      cliente_id INTEGER,
      caja_id INTEGER,
      comprador_tipo_documento TEXT,
      comprador_documento TEXT,
      fecha TEXT DEFAULT (datetime('now')),
      actualizada_en TEXT,
      FOREIGN KEY(negocio_id) REFERENCES negocios(id)
    )`);

    db.run(`CREATE TABLE IF NOT EXISTS meseros (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      negocio_id INTEGER NOT NULL,
      nombre TEXT NOT NULL,
      cedula TEXT,
      celular TEXT,
      comision_porcentaje REAL DEFAULT 0,
      activo INTEGER DEFAULT 1,
      created_at TEXT DEFAULT (datetime('now')),
      FOREIGN KEY(negocio_id) REFERENCES negocios(id)
    )`);

    db.run(`CREATE TABLE IF NOT EXISTS mesas (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      negocio_id INTEGER NOT NULL,
      nombre TEXT NOT NULL,
      zona TEXT DEFAULT 'Salón',
      capacidad INTEGER DEFAULT 4,
      mesero TEXT,
      mesero_id INTEGER,
      estado TEXT DEFAULT 'LIBRE',
      activo INTEGER DEFAULT 1,
      created_at TEXT DEFAULT (datetime('now')),
      FOREIGN KEY(negocio_id) REFERENCES negocios(id)
    )`);

    db.run(`CREATE TABLE IF NOT EXISTS metodos_pago (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      negocio_id INTEGER NOT NULL,
      nombre TEXT NOT NULL,
      icono TEXT DEFAULT 'ri-wallet-3-line',
      activo INTEGER DEFAULT 1,
      created_at TEXT DEFAULT (datetime('now')),
      FOREIGN KEY(negocio_id) REFERENCES negocios(id)
    )`);



    db.run(`CREATE TABLE IF NOT EXISTS venta_detalle (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      venta_id INTEGER NOT NULL,
      producto_id INTEGER,
      nombre TEXT,
      cantidad INTEGER DEFAULT 1,
      precio_unitario REAL DEFAULT 0,
      costo_unitario REAL DEFAULT 0,
      subtotal REAL DEFAULT 0,
      codigo_producto TEXT,
      categoria_nombre TEXT,
      iva_nombre TEXT,
      iva_porcentaje REAL,
      FOREIGN KEY(venta_id) REFERENCES ventas(id)
    )`);

    db.run(`CREATE TABLE IF NOT EXISTS sync_ventas_pendientes (
      venta_id INTEGER PRIMARY KEY,
      negocio_id INTEGER NOT NULL,
      accion TEXT NOT NULL,
      actualizado_en TEXT
    )`);

    db.get('SELECT COUNT(*) as count FROM usuarios_root', (err, row) => {
      if (!err && row.count === 0) {
        const passRoot = passwordSemilla('root');
        const hash = bcrypt.hashSync(passRoot, 10);
        db.run('INSERT INTO usuarios_root (username, password_hash, nombre) VALUES (?,?,?)', ['root', hash, 'SUPER ADMINISTRADOR']);
        guardarCredencialesIniciales(['ROOT (root): ' + passRoot]);
        console.log('USUARIO ROOT CREADO. Contraseña inicial guardada en credenciales-iniciales.txt');
      }
    });

    db.get("SELECT COUNT(*) as count FROM config_sistema WHERE clave='whatsapp_global'", (err, row) => {
      if (!err && row.count === 0) {
        db.run("INSERT INTO config_sistema (clave, valor) VALUES ('whatsapp_global','+0000000000')");
      }
    });

    migrateDb()
      .then(migrarCredencialesV1)
      .then(seedDemoData)
      .then(seedDemoV2)
      .then(migrarModuloSucursales)
      .then(migrarClavesMaestrasSucursal)
      .then(migrarStockSucursal)
      .then(migrarLimiteSucursalesMembresia)
      .then(migrarDatosOperativosSucursal)
      .then(migrarSucursalLegacy)
      .catch((e) => {
        console.error('LicorPOS migración/seed error:', e.message);
        registrarEvento('error', 'migracion_base', { mensaje: e.message });
        if (app.isReady()) {
          try {
            dialog.showMessageBox({ type: 'error', title: 'Base de datos', message: 'LicorPOS no pudo completar una actualización de la base de datos.', detail: e.message + '\n\nReinicia la aplicación. Si el problema continúa, restaura un respaldo reciente.' }).catch(() => {});
          } catch (_) {}
        }
      })
      .finally(() => dbReadyResolve());
  });
}

async function migrarCredencialesV1() {
  const campos = [
    ['usuarios_negocio', 'id', 'password_visible'],
    ['usuarios_negocio', 'id', 'password_maestra_visible'],
    ['negocios', 'id', 'password_maestra_visible'],
    ['negocios', 'id', 'licencia_codigo_visible'],
    ['config_sistema', 'id', 'valor']
  ];

  for (const [tabla, clave, columna] of campos) {
    const filas = await all(
      `SELECT ${clave} AS id, ${columna} AS valor FROM ${tabla} WHERE ${columna} LIKE 'enc:v1:%'`
    );
    for (const fila of filas) {
      const texto = descifrar(fila.valor);
      if (!texto) {
        throw new Error(`No se pudo descifrar una credencial heredada en ${tabla}.`);
      }

      const cifrado = cifrar(texto);
      if (typeof cifrado !== 'string' || !cifrado.startsWith('enc:v2:')) {
        throw new Error('No está disponible la clave local para completar la migración segura de credenciales.');
      }

      await run(`UPDATE ${tabla} SET ${columna}=? WHERE ${clave}=?`, [cifrado, fila.id]);
      const verificacion = await get(
        `SELECT ${columna} AS valor FROM ${tabla} WHERE ${clave}=?`,
        [fila.id]
      );
      if (!verificacion || verificacion.valor !== cifrado || descifrar(verificacion.valor) !== texto) {
        throw new Error(`No se pudo verificar la migración de credenciales en ${tabla}.`);
      }
    }

    const pendientes = await get(
      `SELECT COUNT(*) AS total FROM ${tabla} WHERE ${columna} LIKE 'enc:v1:%'`
    );
    if (pendientes && Number(pendientes.total) > 0) {
      throw new Error(`Quedaron credenciales heredadas sin migrar en ${tabla}.`);
    }
  }
}

async function seedDemoData() {
  try {
    const seeded = await get("SELECT valor FROM config_sistema WHERE clave='seed_demo_v1'");
    if (seeded) return;

    const passCajero = passwordSemilla('cajero');
    const hash = bcrypt.hashSync(passCajero, 10);
    const hoy = new Date();
    const fechaAct = fechaISO(hoy);
    const fechaVenc = fechaISO(new Date(hoy.getTime() + 30 * 86400000));

    const negocios = [
      {
        codigo: 'NEG-LICOR001',
        razon_social: 'Licorería El Buen Trago S.A. de C.V.',
        nombre_comercial: 'Licorería El Buen Trago',
        propietario: 'Carlos Mendoza',
        telefono: '555-100-2001',
        direccion: 'Av. Juárez 145, Col. Centro',
        ciudad: 'Ciudad de México',
        correo: 'contacto@elbuentrago.mx',
        rfc: 'LBT240101ABC',
        whatsapp: '+525551002001',
        prefijo: 'BT',
        cajero: { username: 'cajero1', nombre: 'Luis Ramírez' },
        productos: [
          { cat: 'Tequila', nombre: 'Tequila José Cuervo Especial 750ml', compra: 180, venta: 260, stock: 24, min: 6 },
          { cat: 'Tequila', nombre: 'Tequila Don Julio Reposado 750ml', compra: 520, venta: 720, stock: 12, min: 3 },
          { cat: 'Tequila', nombre: 'Tequila Herradura Plata 750ml', compra: 430, venta: 600, stock: 15, min: 4 },
          { cat: 'Tequila', nombre: 'Tequila El Jimador Reposado 750ml', compra: 280, venta: 390, stock: 18, min: 5 },
          { cat: 'Ron', nombre: 'Ron Bacardí Blanco 750ml', compra: 190, venta: 270, stock: 20, min: 6 },
          { cat: 'Ron', nombre: 'Ron Bacardí Añejo 750ml', compra: 230, venta: 320, stock: 16, min: 5 },
          { cat: 'Ron', nombre: 'Ron Captain Morgan 750ml', compra: 210, venta: 290, stock: 14, min: 4 },
          { cat: 'Ron', nombre: 'Ron Havana Club 7 Años 700ml', compra: 380, venta: 520, stock: 10, min: 3 },
          { cat: 'Whisky', nombre: "Whisky Jack Daniel's Old No. 7 750ml", compra: 380, venta: 520, stock: 12, min: 4 },
          { cat: 'Whisky', nombre: 'Whisky Johnnie Walker Red Label 750ml', compra: 340, venta: 470, stock: 13, min: 4 },
          { cat: 'Whisky', nombre: "Whisky Buchanan's Deluxe 12 Años 750ml", compra: 520, venta: 720, stock: 8, min: 3 },
          { cat: 'Cerveza', nombre: 'Cerveza Corona Extra 355ml', compra: 18, venta: 28, stock: 120, min: 24 },
          { cat: 'Cerveza', nombre: 'Cerveza Modelo Especial 355ml', compra: 20, venta: 30, stock: 100, min: 24 },
          { cat: 'Cerveza', nombre: 'Cerveza Victoria 355ml', compra: 17, venta: 26, stock: 90, min: 20 },
          { cat: 'Cerveza', nombre: 'Cerveza Tecate Light 355ml', compra: 16, venta: 25, stock: 80, min: 20 },
          { cat: 'Vinos', nombre: 'Vino Tinto Casillero del Diablo 750ml', compra: 160, venta: 230, stock: 22, min: 6 },
          { cat: 'Vinos', nombre: 'Vino Blanco Monte Xanic 750ml', compra: 220, venta: 310, stock: 10, min: 3 },
          { cat: 'Vodka', nombre: 'Vodka Absolut Original 750ml', compra: 230, venta: 320, stock: 14, min: 4 },
          { cat: 'Mezcal', nombre: 'Mezcal 400 Conejos 750ml', compra: 250, venta: 350, stock: 11, min: 3 },
          { cat: 'Licores', nombre: 'Licor Baileys Irish Cream 750ml', compra: 210, venta: 300, stock: 9, min: 3 }
        ]
      },
      {
        codigo: 'NEG-LICOR002',
        razon_social: 'Depósito La Esquina S.A. de C.V.',
        nombre_comercial: 'Depósito La Esquina',
        propietario: 'María González',
        telefono: '555-100-2002',
        direccion: 'Calle Hidalgo 88, Col. Roma',
        ciudad: 'Ciudad de México',
        correo: 'ventas@laesquina.mx',
        rfc: 'DLE240102XYZ',
        whatsapp: '+525551002002',
        prefijo: 'ES',
        cajero: { username: 'cajero2', nombre: 'Ana Torres' },
        productos: [
          { cat: 'Tequila', nombre: 'Tequila Patrón Reposado 750ml', compra: 650, venta: 890, stock: 8, min: 3 },
          { cat: 'Tequila', nombre: 'Tequila Centenario Reposado 750ml', compra: 300, venta: 420, stock: 14, min: 4 },
          { cat: 'Tequila', nombre: 'Tequila Cazadores Blanco 750ml', compra: 280, venta: 390, stock: 16, min: 5 },
          { cat: 'Tequila', nombre: 'Tequila Maestro Dobel Diamante 750ml', compra: 560, venta: 780, stock: 9, min: 3 },
          { cat: 'Ron', nombre: 'Ron Malibu 750ml', compra: 210, venta: 300, stock: 12, min: 4 },
          { cat: 'Ron', nombre: 'Ron Appleton Estate Signature 750ml', compra: 380, venta: 520, stock: 8, min: 3 },
          { cat: 'Ron', nombre: 'Ron Kraken Black Spiced 750ml', compra: 420, venta: 580, stock: 7, min: 2 },
          { cat: 'Whisky', nombre: 'Whisky Chivas Regal 12 Años 750ml', compra: 450, venta: 620, stock: 10, min: 3 },
          { cat: 'Whisky', nombre: "Whisky Jack Daniel's Honey 750ml", compra: 390, venta: 540, stock: 11, min: 3 },
          { cat: 'Whisky', nombre: 'Whisky Jameson Irish 750ml', compra: 400, venta: 550, stock: 9, min: 3 },
          { cat: 'Cerveza', nombre: 'Cerveza Heineken 355ml', compra: 19, venta: 29, stock: 110, min: 24 },
          { cat: 'Cerveza', nombre: 'Cerveza Stella Artois 330ml', compra: 21, venta: 32, stock: 90, min: 20 },
          { cat: 'Cerveza', nombre: 'Cerveza Michelob Ultra 355ml', compra: 20, venta: 30, stock: 100, min: 20 },
          { cat: 'Cerveza', nombre: 'Cerveza XX Lager 355ml', compra: 18, venta: 27, stock: 95, min: 20 },
          { cat: 'Vinos', nombre: 'Vino Rosado Mateus 750ml', compra: 120, venta: 180, stock: 18, min: 5 },
          { cat: 'Vinos', nombre: 'Vino Tinto Trapiche Malbec 750ml', compra: 180, venta: 260, stock: 16, min: 5 },
          { cat: 'Vodka', nombre: 'Vodka Smirnoff 750ml', compra: 190, venta: 280, stock: 15, min: 4 },
          { cat: 'Ron', nombre: 'Ron Bacardí Limón 750ml', compra: 200, venta: 290, stock: 13, min: 4 },
          { cat: 'Licores', nombre: 'Licor Jägermeister 700ml', compra: 380, venta: 530, stock: 8, min: 3 },
          { cat: 'Vinos', nombre: 'Sangría Viña Real 1L', compra: 90, venta: 140, stock: 20, min: 5 }
        ]
      }
    ];

    for (const n of negocios) {
      const existente = await get('SELECT id FROM negocios WHERE codigo = ?', [n.codigo]);
      let negocioId;

      if (existente) {
        negocioId = existente.id;
      } else {
        const res = await run(
          `INSERT INTO negocios (codigo, razon_social, nombre_comercial, propietario, telefono, direccion, ciudad, correo, rfc, whatsapp_contacto, dias_activacion, dias_mora, fecha_activacion, fecha_vencimiento, estado)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          [n.codigo, n.razon_social, n.nombre_comercial, n.propietario, n.telefono, n.direccion, n.ciudad, n.correo, n.rfc, n.whatsapp, 30, 5, fechaAct, fechaVenc, 'ACTIVO']
        );
        negocioId = res.lastID;
      }

      const cajeroExistente = await get('SELECT id FROM usuarios_negocio WHERE username = ?', [n.cajero.username]);
      if (!cajeroExistente) {
        await run(
          'INSERT INTO usuarios_negocio (negocio_id, username, password_hash, password_visible, nombre, rol, modulos) VALUES (?,?,?,?,?,?,?)',
          [negocioId, n.cajero.username, hash, cifrar(passCajero), n.cajero.nombre, 'cajero', JSON.stringify(MODULOS_CAJERO)]
        );
      }

      const totalProductos = await get('SELECT COUNT(*) as c FROM productos WHERE negocio_id = ?', [negocioId]);
      if (!totalProductos || totalProductos.c === 0) {
        const categorias = [...new Set(n.productos.map(p => p.cat))];
        const categoriaIds = {};

        for (const nombre of categorias) {
          const res = await run(
            'INSERT INTO categorias (negocio_id, nombre, descripcion) VALUES (?,?,?)',
            [negocioId, nombre, 'Categoría de ' + nombre.toLowerCase()]
          );
          categoriaIds[nombre] = res.lastID;
        }

        for (let i = 0; i < n.productos.length; i++) {
          const p = n.productos[i];
          const codigo = n.prefijo + '-' + String(i + 1).padStart(3, '0');
          await run(
            `INSERT INTO productos (negocio_id, codigo, nombre, categoria_id, precio_compra, precio_venta, stock, stock_minimo)
             VALUES (?,?,?,?,?,?,?,?)`,
            [negocioId, codigo, p.nombre, categoriaIds[p.cat], p.compra, p.venta, p.stock, p.min || 5]
          );
        }
      }
    }

    guardarCredencialesIniciales(negocios.map((n) => n.nombre_comercial + ' (' + n.cajero.username + '): ' + passCajero));
    await run("INSERT OR REPLACE INTO config_sistema (clave, valor) VALUES ('seed_demo_v1', ?)", [new Date().toISOString()]);
    console.log('LicorPOS: 2 negocios demo, 2 cajeros y 40 productos creados');
  } catch (e) {
    console.error('LicorPOS seed error:', e.message);
  }
}

async function agregarColumnasSiFaltan(tabla, columnas) {
  const info = await all(`PRAGMA table_info(${tabla})`);
  const existentes = new Set((info || []).map(c => c.name));
  for (const [nombre, definicion] of columnas) {
    if (!existentes.has(nombre)) {
      await run(`ALTER TABLE ${tabla} ADD COLUMN ${nombre} ${definicion}`);
    }
  }
}

async function migrateDb() {
  await agregarColumnasSiFaltan('negocios', [
    ['membresia_id', 'INTEGER'],
    ['licencia_codigo_hash', 'TEXT'],
    ['licencia_codigo_visible', 'TEXT'],
    ['licencia_codigo_confirmado', 'INTEGER DEFAULT 0'],
    ['licencia_codigo_generado_en', 'TEXT']
  ]);
  await agregarColumnasSiFaltan('productos', [['imagen', 'TEXT']]);
  await agregarColumnasSiFaltan('ventas', [
    ['tipo_venta', "TEXT DEFAULT 'particular'"],
    ['mesa_id', 'INTEGER'],
    ['mesa_nombre', 'TEXT'],
    ['actualizada_en', 'TEXT'],
    ['cliente_id', 'INTEGER'],
    ['caja_id', 'INTEGER'],
    ['mesero_id', 'INTEGER'],
    ['mesero_nombre', 'TEXT'],
    ['propina', 'REAL DEFAULT 0'],
    ['comision_porcentaje', 'REAL DEFAULT 0'],
    ['comision_monto', 'REAL DEFAULT 0'],
    ['comprador_tipo_documento', 'TEXT'],
    ['comprador_documento', 'TEXT']
  ]);
  await agregarColumnasSiFaltan('venta_detalle', [
    ['costo_unitario', 'REAL DEFAULT 0'],
    ['codigo_producto', 'TEXT'],
    ['categoria_nombre', 'TEXT'],
    ['iva_nombre', 'TEXT'],
    ['iva_porcentaje', 'REAL']
  ]);
  await agregarColumnasSiFaltan('mesas', [
    ['mesero', 'TEXT'],
    ['mesero_id', 'INTEGER']
  ]);
  await run(`CREATE TABLE IF NOT EXISTS meseros (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    negocio_id INTEGER NOT NULL,
    nombre TEXT NOT NULL,
    cedula TEXT,
    celular TEXT,
    comision_porcentaje REAL DEFAULT 0,
    activo INTEGER DEFAULT 1,
    created_at TEXT DEFAULT (datetime('now')),
    FOREIGN KEY(negocio_id) REFERENCES negocios(id)
  )`);
  await run('CREATE INDEX IF NOT EXISTS idx_meseros_negocio ON meseros(negocio_id, activo)');
  const meserosLegacy = await all(
    `SELECT DISTINCT negocio_id, trim(mesero) AS nombre
     FROM mesas WHERE trim(COALESCE(mesero, '')) <> ''`
  );
  for (const fila of meserosLegacy) {
    const existe = await get(
      'SELECT id FROM meseros WHERE negocio_id = ? AND lower(nombre) = lower(?)',
      [fila.negocio_id, fila.nombre]
    );
    if (!existe) {
      await run(
        'INSERT INTO meseros (negocio_id, nombre, comision_porcentaje, activo) VALUES (?,?,0,1)',
        [fila.negocio_id, fila.nombre]
      );
    }
  }
  await run(
    `UPDATE mesas
     SET mesero_id = (SELECT m.id FROM meseros m
                      WHERE m.negocio_id = mesas.negocio_id AND lower(m.nombre) = lower(trim(mesas.mesero))
                      LIMIT 1)
     WHERE mesero_id IS NULL AND trim(COALESCE(mesero, '')) <> ''`
  );
  await run('UPDATE ventas SET propina = COALESCE(propina, 0), comision_porcentaje = COALESCE(comision_porcentaje, 0), comision_monto = COALESCE(comision_monto, 0)');
  await agregarColumnasSiFaltan('categorias', [
    ['iva_config_id', 'TEXT'],
    ['iva_nombre', 'TEXT'],
    ['iva_porcentaje', 'REAL DEFAULT 0']
  ]);
  await run('UPDATE categorias SET iva_porcentaje = COALESCE(iva_porcentaje, 0)');
  await asegurarIvaColombia();
  await agregarColumnasSiFaltan('negocios', [
    ['password_maestra_hash', 'TEXT'],
    ['password_maestra_visible', 'TEXT']
  ]);
  await agregarColumnasSiFaltan('usuarios_negocio', [
    ['password_visible', 'TEXT'],
    ['modulos', 'TEXT'],
    ['password_maestra_hash', 'TEXT'],
    ['password_maestra_visible', 'TEXT'],
    ['sucursal_id', 'INTEGER']
  ]);
  await run("UPDATE usuarios_negocio SET modulos = ? WHERE modulos IS NULL AND rol = 'admin'", [JSON.stringify(MODULOS_IDS)]);
  const migrarGastos = await get("SELECT valor FROM config_sistema WHERE clave = 'migracion_modulos_admin_gastos'");
  if (!migrarGastos) {
    await run("UPDATE usuarios_negocio SET modulos = ? WHERE rol = 'admin' AND modulos = ?", [JSON.stringify(MODULOS_IDS), JSON.stringify(MODULOS_ADMIN_LEGACY)]);
    await run("INSERT OR REPLACE INTO config_sistema (clave, valor) VALUES ('migracion_modulos_admin_gastos', '1')");
  }
  await run("UPDATE usuarios_negocio SET modulos = ? WHERE modulos IS NULL AND rol <> 'admin'", [JSON.stringify(MODULOS_CAJERO)]);
  await run(`UPDATE venta_detalle SET costo_unitario = COALESCE((SELECT precio_compra FROM productos p WHERE p.id = venta_detalle.producto_id), 0)
           WHERE (costo_unitario IS NULL OR costo_unitario = 0) AND producto_id IS NOT NULL`);
  await run(`CREATE TABLE IF NOT EXISTS sync_ventas_pendientes (
    venta_id INTEGER PRIMARY KEY,
    negocio_id INTEGER NOT NULL,
    accion TEXT NOT NULL,
    actualizado_en TEXT
  )`);

  await run(`CREATE TABLE IF NOT EXISTS cajas (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    negocio_id INTEGER NOT NULL,
    usuario_id INTEGER,
    usuario_nombre TEXT,
    base_inicial REAL DEFAULT 0,
    apertura_en TEXT DEFAULT (datetime('now')),
    cierre_en TEXT,
    total_ventas REAL,
    cantidad_ventas INTEGER,
    efectivo_esperado REAL,
    efectivo_contado REAL,
    diferencia REAL,
    notas TEXT,
    estado TEXT DEFAULT 'ABIERTA',
    FOREIGN KEY(negocio_id) REFERENCES negocios(id)
  )`);
  await run(`CREATE TABLE IF NOT EXISTS caja_movimientos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    negocio_id INTEGER NOT NULL,
    caja_id INTEGER NOT NULL,
    tipo TEXT NOT NULL,
    monto REAL DEFAULT 0,
    motivo TEXT,
    usuario_id INTEGER,
    usuario_nombre TEXT,
    creado_en TEXT DEFAULT (datetime('now'))
  )`);
  await run(`CREATE TABLE IF NOT EXISTS proveedores (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    negocio_id INTEGER NOT NULL,
    nombre TEXT NOT NULL,
    telefono TEXT,
    correo TEXT,
    direccion TEXT,
    notas TEXT,
    activo INTEGER DEFAULT 1,
    created_at TEXT DEFAULT (datetime('now'))
  )`);
  await run(`CREATE TABLE IF NOT EXISTS compras (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    negocio_id INTEGER NOT NULL,
    proveedor_id INTEGER,
    proveedor_nombre TEXT,
    numero_factura TEXT,
    fecha TEXT DEFAULT (datetime('now')),
    subtotal REAL DEFAULT 0,
    total REAL DEFAULT 0,
    forma_pago TEXT,
    observaciones TEXT,
    usuario_id INTEGER,
    usuario_nombre TEXT,
    created_at TEXT DEFAULT (datetime('now'))
  )`);
  await run(`CREATE TABLE IF NOT EXISTS compra_detalle (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    compra_id INTEGER NOT NULL,
    producto_id INTEGER,
    nombre TEXT,
    cantidad REAL DEFAULT 0,
    costo_unitario REAL DEFAULT 0,
    subtotal REAL DEFAULT 0,
    lote TEXT,
    fecha_vencimiento TEXT
  )`);
  await run(`CREATE TABLE IF NOT EXISTS lotes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    negocio_id INTEGER NOT NULL,
    producto_id INTEGER,
    producto_nombre TEXT,
    compra_id INTEGER,
    lote TEXT,
    cantidad REAL DEFAULT 0,
    cantidad_inicial REAL DEFAULT 0,
    fecha_vencimiento TEXT,
    created_at TEXT DEFAULT (datetime('now'))
  )`);
  await run(`CREATE TABLE IF NOT EXISTS clientes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    negocio_id INTEGER NOT NULL,
    nombre TEXT NOT NULL,
    tipo_documento TEXT,
    documento TEXT,
    telefono TEXT,
    correo TEXT,
    direccion TEXT,
    notas TEXT,
    permite_fiado INTEGER DEFAULT 1,
    activo INTEGER DEFAULT 1,
    created_at TEXT DEFAULT (datetime('now'))
  )`);
  await agregarColumnasSiFaltan('clientes', [
    ['permite_fiado', 'INTEGER DEFAULT 1'],
    ['tipo_documento', 'TEXT'],
    ['documento', 'TEXT']
  ]);
  await run(`CREATE TABLE IF NOT EXISTS venta_pagos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    negocio_id INTEGER NOT NULL,
    venta_id INTEGER,
    cliente_id INTEGER,
    monto REAL DEFAULT 0,
    metodo TEXT,
    nota TEXT,
    usuario_id INTEGER,
    usuario_nombre TEXT,
    creado_en TEXT DEFAULT (datetime('now'))
  )`);
  await run(`CREATE TABLE IF NOT EXISTS auditoria (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    negocio_id INTEGER,
    sucursal_id INTEGER,
    usuario_tipo TEXT,
    usuario_id INTEGER,
    usuario_nombre TEXT,
    accion TEXT,
    entidad TEXT,
    entidad_id TEXT,
    detalle TEXT,
    creado_en TEXT DEFAULT (datetime('now'))
  )`);
  await run(`CREATE TABLE IF NOT EXISTS devoluciones (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    negocio_id INTEGER NOT NULL,
    venta_id INTEGER NOT NULL,
    caja_id INTEGER,
    motivo TEXT,
    metodo TEXT DEFAULT 'efectivo',
    total REAL DEFAULT 0,
    usuario_id INTEGER,
    usuario_nombre TEXT,
    creado_en TEXT DEFAULT (datetime('now'))
  )`);
  await run(`CREATE TABLE IF NOT EXISTS devolucion_detalle (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    devolucion_id INTEGER NOT NULL,
    producto_id INTEGER,
    nombre TEXT,
    cantidad REAL DEFAULT 0,
    precio_unitario REAL DEFAULT 0,
    subtotal REAL DEFAULT 0
  )`);
  await run(`CREATE TABLE IF NOT EXISTS proveedor_pagos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    negocio_id INTEGER NOT NULL,
    proveedor_id INTEGER NOT NULL,
    compra_id INTEGER,
    monto REAL DEFAULT 0,
    metodo TEXT,
    nota TEXT,
    usuario_id INTEGER,
    usuario_nombre TEXT,
    creado_en TEXT DEFAULT (datetime('now'))
  )`);
  await run(`CREATE TABLE IF NOT EXISTS gastos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    negocio_id INTEGER NOT NULL,
    sucursal_id INTEGER,
    fecha TEXT DEFAULT (datetime('now')),
    categoria TEXT,
    descripcion TEXT,
    monto REAL DEFAULT 0,
    metodo TEXT,
    usuario_id INTEGER,
    usuario_nombre TEXT,
    creado_en TEXT DEFAULT (datetime('now'))
  )`);
  await run(`CREATE TABLE IF NOT EXISTS sucursales (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    negocio_id INTEGER NOT NULL,
    sucursal_padre_id INTEGER,
    codigo TEXT,
    nombre TEXT NOT NULL,
    razon_social TEXT,
    propietario TEXT,
    direccion TEXT,
    ciudad TEXT,
    telefono TEXT,
    correo TEXT,
    rfc TEXT,
    whatsapp TEXT,
    activa INTEGER DEFAULT 1,
    es_principal INTEGER DEFAULT 0,
    password_maestra_hash TEXT,
    password_maestra_visible TEXT,
    creado_en TEXT DEFAULT (datetime('now'))
  )`);
  await run(`CREATE TABLE IF NOT EXISTS bodegas (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    negocio_id INTEGER NOT NULL,
    sucursal_id INTEGER NOT NULL,
    codigo TEXT,
    nombre TEXT NOT NULL,
    tipo TEXT DEFAULT 'principal',
    activa INTEGER DEFAULT 1,
    creado_en TEXT DEFAULT (datetime('now'))
  )`);
  await run(`CREATE TABLE IF NOT EXISTS stock_bodega (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    negocio_id INTEGER NOT NULL,
    bodega_id INTEGER NOT NULL,
    producto_id INTEGER NOT NULL,
    cantidad REAL DEFAULT 0,
    UNIQUE(bodega_id, producto_id)
  )`);
  await run(`CREATE TABLE IF NOT EXISTS transferencias (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    negocio_id INTEGER NOT NULL,
    sucursal_origen_id INTEGER NOT NULL,
    sucursal_destino_id INTEGER NOT NULL,
    bodega_origen_id INTEGER NOT NULL,
    bodega_destino_id INTEGER NOT NULL,
    fecha TEXT DEFAULT (datetime('now')),
    estado TEXT DEFAULT 'COMPLETADA',
    motivo TEXT,
    usuario_id INTEGER,
    usuario_nombre TEXT,
    creado_en TEXT DEFAULT (datetime('now'))
  )`);
  await run(`CREATE TABLE IF NOT EXISTS transferencia_detalle (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    transferencia_id INTEGER NOT NULL,
    producto_id INTEGER NOT NULL,
    nombre TEXT,
    cantidad REAL DEFAULT 0
  )`);
  await agregarColumnasSiFaltan('ventas', [['sucursal_id', 'INTEGER'], ['bodega_id', 'INTEGER']]);
  await agregarColumnasSiFaltan('cajas', [['sucursal_id', 'INTEGER']]);
  await agregarColumnasSiFaltan('compras', [['sucursal_id', 'INTEGER'], ['bodega_id', 'INTEGER']]);
  await agregarColumnasSiFaltan('devoluciones', [['sucursal_id', 'INTEGER'], ['bodega_id', 'INTEGER']]);
  await agregarColumnasSiFaltan('sucursales', [
    ['sucursal_padre_id', 'INTEGER'],
    ['password_maestra_hash', 'TEXT'],
    ['password_maestra_visible', 'TEXT'],
    ['razon_social', 'TEXT'],
    ['propietario', 'TEXT'],
    ['ciudad', 'TEXT'],
    ['correo', 'TEXT'],
    ['rfc', 'TEXT'],
    ['whatsapp', 'TEXT']
  ]);
  await agregarColumnasSiFaltan('membresias', [['max_sucursales', 'INTEGER DEFAULT 0']]);
  await agregarColumnasSiFaltan('gastos', [['sucursal_id', 'INTEGER']]);
  await agregarColumnasSiFaltan('mesas', [['sucursal_id', 'INTEGER']]);
  await agregarColumnasSiFaltan('meseros', [['sucursal_id', 'INTEGER']]);
  await agregarColumnasSiFaltan('auditoria', [['sucursal_id', 'INTEGER']]);
  await run('CREATE INDEX IF NOT EXISTS idx_cajas_negocio ON cajas(negocio_id, estado)');
  // Una sola caja ABIERTA por sucursal (si ya hubiera duplicados, el índice falla y se ignora).
  try { await run("CREATE UNIQUE INDEX IF NOT EXISTS idx_cajas_abierta_unica ON cajas(negocio_id, sucursal_id) WHERE estado = 'ABIERTA'"); } catch (_) {}
  await run('CREATE INDEX IF NOT EXISTS idx_caja_mov_caja ON caja_movimientos(caja_id)');
  await run('CREATE INDEX IF NOT EXISTS idx_compras_negocio ON compras(negocio_id, fecha)');
  await run('CREATE INDEX IF NOT EXISTS idx_compra_detalle_compra ON compra_detalle(compra_id)');
  await run('CREATE INDEX IF NOT EXISTS idx_clientes_negocio ON clientes(negocio_id, activo)');
  await run('CREATE INDEX IF NOT EXISTS idx_venta_pagos_venta ON venta_pagos(venta_id)');
  await run('CREATE INDEX IF NOT EXISTS idx_venta_pagos_cliente ON venta_pagos(cliente_id)');
  await run('CREATE INDEX IF NOT EXISTS idx_lotes_negocio ON lotes(negocio_id, fecha_vencimiento)');
  await run('CREATE INDEX IF NOT EXISTS idx_auditoria_negocio ON auditoria(negocio_id, creado_en)');
  await run('CREATE INDEX IF NOT EXISTS idx_devoluciones_negocio ON devoluciones(negocio_id, creado_en)');
  await run('CREATE INDEX IF NOT EXISTS idx_devoluciones_venta ON devoluciones(venta_id)');
  await run('CREATE INDEX IF NOT EXISTS idx_devolucion_detalle ON devolucion_detalle(devolucion_id)');
  await run('CREATE INDEX IF NOT EXISTS idx_proveedor_pagos_negocio ON proveedor_pagos(negocio_id, proveedor_id)');
  await run('CREATE INDEX IF NOT EXISTS idx_gastos_negocio ON gastos(negocio_id, fecha)');
  await run('CREATE INDEX IF NOT EXISTS idx_sucursales_negocio ON sucursales(negocio_id, activa)');
  await run('CREATE INDEX IF NOT EXISTS idx_bodegas_sucursal ON bodegas(sucursal_id, activa)');
  await run('CREATE INDEX IF NOT EXISTS idx_stock_bodega ON stock_bodega(bodega_id, producto_id)');
  await run('CREATE INDEX IF NOT EXISTS idx_transferencias_negocio ON transferencias(negocio_id, creado_en)');

  await run(`CREATE TABLE IF NOT EXISTS membresias (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    nombre TEXT UNIQUE NOT NULL,
    descripcion TEXT,
    dias INTEGER DEFAULT 30,
    precio REAL DEFAULT 0,
    modulos TEXT DEFAULT '[]',
    activa INTEGER DEFAULT 1,
    max_sucursales INTEGER DEFAULT 0,
    created_at TEXT DEFAULT (datetime('now'))
  )`);
  await run(`CREATE TABLE IF NOT EXISTS ingresos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    negocio_id INTEGER,
    negocio_codigo TEXT,
    negocio_nombre TEXT,
    membresia_id INTEGER,
    membresia_nombre TEXT,
    concepto TEXT NOT NULL,
    monto REAL NOT NULL DEFAULT 0,
    metodo TEXT DEFAULT 'efectivo',
    referencia TEXT,
    fecha TEXT,
    created_at TEXT DEFAULT (datetime('now'))
  )`);
  await run(`CREATE TABLE IF NOT EXISTS notificaciones (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tipo TEXT DEFAULT 'info',
    titulo TEXT NOT NULL,
    mensaje TEXT,
    leida INTEGER DEFAULT 0,
    creado_en TEXT DEFAULT (datetime('now'))
  )`);
  await run('CREATE INDEX IF NOT EXISTS idx_ingresos_negocio ON ingresos(negocio_id, fecha)');
  await run('CREATE INDEX IF NOT EXISTS idx_notificaciones_leida ON notificaciones(leida, creado_en)');

  const conteoMembresias = await get('SELECT COUNT(*) AS n FROM membresias');
  if (!Number(conteoMembresias && conteoMembresias.n)) {
    for (const membresia of MEMBRESIAS_BASE) {
      await run(
        'INSERT INTO membresias (nombre, descripcion, precio, modulos, activa, max_sucursales) VALUES (?,?,?,?,1,?)',
        [membresia.nombre, membresia.descripcion, membresia.precio, JSON.stringify(modulosDeMembresia(membresia.modulos)), Number(membresia.max_sucursales) || 0]
      );
    }
  }
  await completarCredencialesVisibles();
}

async function asegurarSucursalPrincipal(negocioId) {
  if (!negocioId) return null;
  let sucursal = await get('SELECT * FROM sucursales WHERE negocio_id = ? AND es_principal = 1 ORDER BY id LIMIT 1', [negocioId]);
  if (!sucursal) {
    const res = await run(
      "INSERT INTO sucursales (negocio_id, codigo, nombre, direccion, telefono, activa, es_principal) VALUES (?,?,?,?,?,1,1)",
      [negocioId, 'PRINCIPAL', 'Sucursal Principal', null, null]
    );
    sucursal = await get('SELECT * FROM sucursales WHERE id = ?', [res.lastID]);
  }
  await run(
    'UPDATE sucursales SET sucursal_padre_id = ? WHERE negocio_id = ? AND id <> ? AND COALESCE(sucursal_padre_id, 0) = 0',
    [sucursal.id, negocioId, sucursal.id]
  );
  const claveNegocio = await get('SELECT password_maestra_hash, password_maestra_visible FROM negocios WHERE id = ?', [negocioId]);
  if (claveNegocio && claveNegocio.password_maestra_hash) {
    await run(
      'UPDATE sucursales SET password_maestra_hash = ?, password_maestra_visible = ? WHERE id = ? AND password_maestra_hash IS NULL',
      [claveNegocio.password_maestra_hash, claveNegocio.password_maestra_visible || null, sucursal.id]
    );
  }
  let bodega = await get('SELECT * FROM bodegas WHERE negocio_id = ? AND sucursal_id = ? AND tipo = ? ORDER BY id LIMIT 1', [negocioId, sucursal.id, 'principal']);
  if (!bodega) {
    const resBodega = await run(
      "INSERT INTO bodegas (negocio_id, sucursal_id, codigo, nombre, tipo, activa) VALUES (?,?,?,?,?,1)",
      [negocioId, sucursal.id, 'PRINCIPAL', 'Bodega Principal', 'principal']
    );
    bodega = await get('SELECT * FROM bodegas WHERE id = ?', [resBodega.lastID]);
  }
  const productos = await all('SELECT id, stock FROM productos WHERE negocio_id = ?', [negocioId]);
  for (const producto of productos) {
    await run(
      'INSERT OR IGNORE INTO stock_bodega (negocio_id, bodega_id, producto_id, cantidad) VALUES (?,?,?,?)',
      [negocioId, bodega.id, producto.id, Math.max(0, Number(producto.stock) || 0)]
    );
  }
  return { sucursal, bodega };
}

async function sucursalPrincipalId(negocioId) {
  const fila = await get('SELECT id FROM sucursales WHERE negocio_id = ? AND es_principal = 1 ORDER BY id LIMIT 1', [negocioId]);
  return fila ? Number(fila.id) : null;
}

async function resolverSucursalUsuario(negocioId, sucursalId) {
  const principal = await sucursalPrincipalId(negocioId);
  const id = sucursalId ? Number(sucursalId) : principal;
  if (!id) return null;
  const fila = await get('SELECT id FROM sucursales WHERE id = ? AND negocio_id = ? AND activa = 1', [id, negocioId]);
  if (!fila) throw new Error('La sucursal seleccionada no existe o está inactiva.');
  return Number(fila.id);
}

function sucursalIdSesion() {
  return sesionActual.sucursal_id ? Number(sesionActual.sucursal_id) : null;
}

async function sucursalVistaSesion(negocioId) {
  const id = sesionActual.sucursal_vista_id ? Number(sesionActual.sucursal_vista_id) : null;
  if (!id) return null;
  const fila = await get('SELECT id FROM sucursales WHERE id = ? AND negocio_id = ?', [id, Number(negocioId)]);
  return fila ? Number(fila.id) : null;
}

async function sucursalDeSesion(negocioId) {
  const vista = await sucursalVistaSesion(negocioId);
  if (vista) return vista;
  const asignada = sucursalIdSesion();
  if (asignada) {
    const existe = await get('SELECT id FROM sucursales WHERE id = ? AND negocio_id = ?', [asignada, negocioId]);
    if (existe) return Number(asignada);
  }
  return await sucursalPrincipalId(negocioId);
}

async function bodegaPrincipalSucursal(negocioId, sucursalId) {
  if (!sucursalId) return null;
  const bodega = await get(
    'SELECT id FROM bodegas WHERE negocio_id = ? AND sucursal_id = ? AND activa = 1 ORDER BY id LIMIT 1',
    [negocioId, sucursalId]
  );
  return bodega ? Number(bodega.id) : null;
}

async function filtroSucursalVentas(negocioId, alias) {
  const visibles = await idsSucursalesVisibles(negocioId);
  if (!visibles) return { sql: '', params: [] };
  const principal = await sucursalPrincipalId(negocioId);
  const col = (alias ? alias + '.' : '') + 'sucursal_id';
  return {
    sql: ` AND (${col} IN (${visibles.map(() => '?').join(',')})${principal && visibles.includes(Number(principal)) ? ` OR ${col} IS NULL` : ''})`,
    params: visibles
  };
}

async function sesionEsAdminPrincipal(negocioId) {
  if (sesionActual.tipo === 'root') return true;
  if (sesionActual.tipo !== 'negocio' || sesionActual.rol !== 'admin') return false;
  const principal = await sucursalPrincipalId(negocioId);
  const asignada = sucursalIdSesion();
  return !principal || !asignada || asignada === principal;
}

async function idsSucursalesVisibles(negocioId, opciones = {}) {
  const vista = opciones.ignorarVista ? null : await sucursalVistaSesion(negocioId);
  if (vista) return [vista];
  if (sesionActual.tipo === 'root') return null;
  if (await sesionEsAdminPrincipal(negocioId) && opciones.todasSiPrincipal) return null;
  const propia = await sucursalDeSesion(negocioId);
  return propia ? [propia] : null;
}

async function puedeVerSucursal(negocioId, sucursalId) {
  const visibles = await idsSucursalesVisibles(negocioId, { todasSiPrincipal: true });
  return !visibles || visibles.includes(Number(sucursalId));
}

async function ventaVisibleParaSesion(negocioId, venta) {
  const visibles = await idsSucursalesVisibles(negocioId);
  if (!visibles) return true;
  const sucursalVenta = venta && venta.sucursal_id !== null && venta.sucursal_id !== undefined ? Number(venta.sucursal_id) : null;
  if (sucursalVenta === null) {
    const principal = await sucursalPrincipalId(negocioId);
    return !!(principal && visibles.includes(Number(principal)));
  }
  return visibles.includes(sucursalVenta);
}

async function resolverDestinoSucursal(negocioId, sucursalId, bodegaId) {
  const modulos = await modulosDeNegocio(negocioId);
  if (!modulos || !modulos.includes('sucursales')) return null;
  const visibles = await idsSucursalesVisibles(negocioId);
  if (visibles) {
    if (sucursalId && !visibles.includes(Number(sucursalId))) throw new Error('No tienes permiso para operar en esa sucursal');
    sucursalId = visibles[0];
  }
  let sucursal = sucursalId
    ? await get('SELECT * FROM sucursales WHERE id = ? AND negocio_id = ? AND activa = 1', [sucursalId, negocioId])
    : await get('SELECT * FROM sucursales WHERE negocio_id = ? AND activa = 1 ORDER BY es_principal DESC, id LIMIT 1', [negocioId]);
  if (!sucursal) throw new Error('Selecciona una sucursal válida');
  let bodega = bodegaId
    ? await get('SELECT * FROM bodegas WHERE id = ? AND negocio_id = ? AND sucursal_id = ? AND activa = 1', [bodegaId, negocioId, sucursal.id])
    : await get('SELECT * FROM bodegas WHERE negocio_id = ? AND sucursal_id = ? AND activa = 1 ORDER BY id LIMIT 1', [negocioId, sucursal.id]);
  if (!bodega) throw new Error('Selecciona una bodega válida');
  return { sucursal, bodega };
}

async function consumirStockBodega(destino, productoId, cantidad) {
  if (!destino) return;
  const fila = await get('SELECT cantidad FROM stock_bodega WHERE negocio_id = ? AND bodega_id = ? AND producto_id = ?', [destino.sucursal.negocio_id, destino.bodega.id, productoId]);
  const disponible = Number(fila && fila.cantidad) || 0;
  if (disponible < cantidad) throw new Error('Stock insuficiente en la bodega ' + destino.bodega.nombre);
  await run('UPDATE stock_bodega SET cantidad = cantidad - ? WHERE bodega_id = ? AND producto_id = ?', [cantidad, destino.bodega.id, productoId]);
}

async function reponerStockBodega(destino, productoId, cantidad) {
  if (!destino) return;
  await run(
    'INSERT OR IGNORE INTO stock_bodega (negocio_id, bodega_id, producto_id, cantidad) VALUES (?,?,?,0)',
    [destino.sucursal.negocio_id, destino.bodega.id, productoId]
  );
  await run('UPDATE stock_bodega SET cantidad = cantidad + ? WHERE bodega_id = ? AND producto_id = ?', [cantidad, destino.bodega.id, productoId]);
}

async function migrarModuloSucursales() {
  const marcador = await get("SELECT valor FROM config_sistema WHERE clave = 'modulo_sucursales_v1'");
  if (marcador) return;
  let premium = await get("SELECT id, modulos FROM membresias WHERE lower(nombre) = 'premium' ORDER BY id LIMIT 1");
  if (!premium) {
    const base = MEMBRESIAS_BASE.find((m) => m.nombre === 'Premium');
    const res = await run(
      'INSERT INTO membresias (nombre, descripcion, precio, modulos, activa) VALUES (?,?,?,?,1)',
      [base.nombre, base.descripcion, base.precio, JSON.stringify(modulosDeMembresia(base.modulos))]
    );
    premium = await get('SELECT id, modulos FROM membresias WHERE id = ?', [res.lastID]);
  } else {
    const actuales = normalizarModulos(premium.modulos, 'cajero');
    if (!actuales.includes('sucursales')) {
      actuales.push('sucursales');
      await run('UPDATE membresias SET modulos = ?, descripcion = ? WHERE id = ?', [JSON.stringify(actuales), MEMBRESIAS_BASE.find((m) => m.nombre === 'Premium').descripcion, premium.id]);
    }
  }
  const negocios = await all('SELECT id FROM negocios WHERE membresia_id = ?', [premium.id]);
  for (const negocio of negocios) {
    try {
      const principal = await asegurarSucursalPrincipal(negocio.id);
      await run('UPDATE usuarios_negocio SET sucursal_id = ? WHERE negocio_id = ? AND sucursal_id IS NULL', [principal.sucursal.id, negocio.id]);
    } catch (e) { registrarEvento('error', 'migracion_sucursales', { negocioId: negocio.id, error: e.message }); }
  }
  await guardarConfigValor('modulo_sucursales_v1', new Date().toISOString());
  registrarEvento('info', 'migracion_sucursales', { negocios: negocios.length });
}

async function migrarClavesMaestrasSucursal() {
  const marcador = await get("SELECT valor FROM config_sistema WHERE clave = 'clave_maestra_sucursal_v1'");
  if (marcador) return;
  await run(
    `UPDATE cajas SET sucursal_id = (
       SELECT s.id FROM sucursales s WHERE s.negocio_id = cajas.negocio_id AND s.es_principal = 1 ORDER BY s.id LIMIT 1
     ) WHERE sucursal_id IS NULL
       AND EXISTS (SELECT 1 FROM sucursales s2 WHERE s2.negocio_id = cajas.negocio_id AND s2.es_principal = 1)`
  );
  const conSucursales = await all('SELECT DISTINCT negocio_id AS id FROM sucursales WHERE es_principal = 1');
  for (const fila of conSucursales) {
    try {
      await asegurarSucursalPrincipal(fila.id);
    } catch (e) {
      registrarEvento('error', 'migracion_clave_sucursal', { negocioId: fila.id, error: e.message });
    }
  }
  await guardarConfigValor('clave_maestra_sucursal_v1', new Date().toISOString());
  registrarEvento('info', 'migracion_clave_sucursal', { negocios: conSucursales.length });
}

async function migrarStockSucursal() {
  const marcador = await get("SELECT valor FROM config_sistema WHERE clave = 'stock_sucursal_v1'");
  if (marcador) return;
  const principales = await all('SELECT negocio_id, id FROM sucursales WHERE es_principal = 1');
  let inicializados = 0;
  for (const sucursal of principales) {
    try {
      const bodegaId = await bodegaPrincipalSucursal(sucursal.negocio_id, sucursal.id);
      if (!bodegaId) continue;
      const productos = await all(
        `SELECT p.id, p.stock FROM productos p
         WHERE p.negocio_id = ? AND p.activo = 1
           AND NOT EXISTS (SELECT 1 FROM stock_bodega sb WHERE sb.producto_id = p.id AND sb.negocio_id = p.negocio_id)`,
        [sucursal.negocio_id]
      );
      for (const producto of productos) {
        await run(
          'INSERT OR IGNORE INTO stock_bodega (negocio_id, bodega_id, producto_id, cantidad) VALUES (?,?,?,?)',
          [sucursal.negocio_id, bodegaId, producto.id, Math.max(0, Number(producto.stock) || 0)]
        );
        inicializados++;
      }
    } catch (e) {
      registrarEvento('error', 'migracion_stock_sucursal', { negocioId: sucursal.negocio_id, error: e.message });
    }
  }
  await guardarConfigValor('stock_sucursal_v1', new Date().toISOString());
  registrarEvento('info', 'migracion_stock_sucursal', { productos: inicializados });
}

async function migrarLimiteSucursalesMembresia() {
  const marcador = await get("SELECT valor FROM config_sistema WHERE clave = 'limite_sucursales_membresia_v1'");
  if (marcador) return;
  const planes = await all('SELECT id, modulos, max_sucursales FROM membresias');
  for (const plan of planes) {
    const incluye = modulosDeMembresia(plan.modulos).includes('sucursales');
    if (incluye && !Number(plan.max_sucursales)) {
      await run('UPDATE membresias SET max_sucursales = ? WHERE id = ?', [MAX_SUCURSALES_ADICIONALES, plan.id]);
    }
  }
  await guardarConfigValor('limite_sucursales_membresia_v1', new Date().toISOString());
}

async function migrarSucursalLegacy() {
  const marcador = await get("SELECT valor FROM config_sistema WHERE clave = 'backfill_sucursal_legacy_v1'");
  if (marcador) return;
  for (const tabla of ['ventas', 'mesas', 'auditoria']) {
    await run(
      `UPDATE ${tabla} SET sucursal_id = (
         SELECT s.id FROM sucursales s WHERE s.negocio_id = ${tabla}.negocio_id AND s.es_principal = 1 ORDER BY s.id LIMIT 1
       ) WHERE sucursal_id IS NULL
         AND negocio_id IS NOT NULL
         AND EXISTS (SELECT 1 FROM sucursales s2 WHERE s2.negocio_id = ${tabla}.negocio_id AND s2.es_principal = 1)`
    );
  }
  await guardarConfigValor('backfill_sucursal_legacy_v1', new Date().toISOString());
}

async function limiteSucursalesNegocio(negocioId) {
  const fila = await get(
    `SELECT m.modulos, m.max_sucursales FROM negocios n
     LEFT JOIN membresias m ON m.id = n.membresia_id WHERE n.id = ?`,
    [Number(negocioId)]
  );
  if (!fila || !modulosDeMembresia(fila.modulos).includes('sucursales')) return 0;
  return Math.max(0, Number(fila.max_sucursales) || 0);
}

async function migrarDatosOperativosSucursal() {
  const marcador = await get("SELECT valor FROM config_sistema WHERE clave = 'datos_operativos_sucursal_v1'");
  if (marcador) return;
  for (const tabla of ['gastos', 'mesas', 'meseros', 'auditoria']) {
    await run(
      `UPDATE ${tabla} SET sucursal_id = (
         SELECT s.id FROM sucursales s WHERE s.negocio_id = ${tabla}.negocio_id AND s.es_principal = 1 ORDER BY s.id LIMIT 1
       ) WHERE sucursal_id IS NULL
         AND EXISTS (SELECT 1 FROM sucursales s2 WHERE s2.negocio_id = ${tabla}.negocio_id AND s2.es_principal = 1)`
    );
  }
  await guardarConfigValor('datos_operativos_sucursal_v1', new Date().toISOString());
}

// las contraseñas creadas antes de esta actualización solo existen como hash:
// se recuperan únicamente las que coinciden con las claves demo conocidas del sistema
async function completarCredencialesVisibles() {
  try {
    const marcador = await get("SELECT valor FROM config_sistema WHERE clave = 'credenciales_visibles_v1'");
    if (marcador) return;
    const usuarios = await all('SELECT id, password_hash FROM usuarios_negocio WHERE password_visible IS NULL');
    for (const u of usuarios) {
      if (!esHashBcrypt(u.password_hash)) continue;
      for (const intento of ['cajero123', 'admin123']) {
        if (bcrypt.compareSync(intento, u.password_hash)) {
          await run('UPDATE usuarios_negocio SET password_visible = ? WHERE id = ?', [cifrar(intento), u.id]);
          break;
        }
      }
    }
    await run("INSERT OR REPLACE INTO config_sistema (clave, valor) VALUES ('credenciales_visibles_v1', ?)", [new Date().toISOString()]);
  } catch (e) {
    console.error('LicorPOS credenciales visibles:', e.message);
  }
}

async function seedDemoV2() {
  try {
    const seeded = await get("SELECT valor FROM config_sistema WHERE clave='seed_demo_v2'");
    if (seeded) return;

    const claveAdmin = passwordSemilla('cajero');
    const hashAdmin = bcrypt.hashSync(claveAdmin, 10);
    const negocios = await all("SELECT id, nombre_comercial FROM negocios WHERE codigo IN ('NEG-LICOR001','NEG-LICOR002') ORDER BY id");
    const nombresMesas = ['Mesa 1', 'Mesa 2', 'Mesa 3', 'Mesa 4', 'Mesa 5', 'Mesa 6'];
    const lineasCredenciales = [];

    let indice = 1;
    for (const n of negocios) {
      const username = 'admin' + indice;
      const adminExistente = await get('SELECT id FROM usuarios_negocio WHERE username = ?', [username]);
      if (!adminExistente) {
        await run(
          'INSERT INTO usuarios_negocio (negocio_id, username, password_hash, password_visible, nombre, rol, modulos) VALUES (?,?,?,?,?,?,?)',
          [n.id, username, hashAdmin, cifrar(claveAdmin), 'Administrador ' + n.nombre_comercial, 'admin', JSON.stringify(MODULOS_IDS)]
        );
        lineasCredenciales.push('Usuario: ' + username + ' / Contraseña: ' + claveAdmin);
      }

      const totalMesas = await get('SELECT COUNT(*) as c FROM mesas WHERE negocio_id = ?', [n.id]);
      if (!totalMesas || totalMesas.c === 0) {
        for (const nombre of nombresMesas) {
          await run(
            'INSERT INTO mesas (negocio_id, nombre, zona, capacidad) VALUES (?,?,?,?)',
            [n.id, nombre, 'Salón principal', 4]
          );
        }
      }
      indice++;
    }

    await run("INSERT OR REPLACE INTO config_sistema (clave, valor) VALUES ('seed_demo_v2', ?)", [new Date().toISOString()]);
    if (lineasCredenciales.length) guardarCredencialesIniciales(lineasCredenciales);
    console.log('LicorPOS: mesas demo y usuarios administradores creados');
  } catch (e) {
    console.error('LicorPOS seed v2 error:', e.message);
  }
}

function mostrarVentana() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow();
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function crearTray() {
  if (tray) return;
  try {
    const icono = nativeImage.createFromPath(path.join(__dirname, 'assets', 'tray.png')).resize({ width: 16, height: 16 });
    tray = new Tray(icono);
    tray.setToolTip('LicorPOS · Sincronización en segundo plano');
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: 'Abrir LicorPOS', click: () => mostrarVentana() },
      {
        label: 'Sincronizar ahora',
        click: async () => {
          if (!firebaseSync) return;
          const r = await firebaseSync.syncNow('manual');
          if (tray && tray.displayBalloon) {
            tray.displayBalloon({
              title: 'LicorPOS',
              content: r.success ? `Datos sincronizados (${r.documentos || 0} documentos)` : `No se pudo sincronizar: ${r.error || 'sin conexión'}`
            });
          }
        }
      },
      { type: 'separator' },
      { label: 'Salir de LicorPOS', click: () => app.quit() }
    ]));
    tray.on('double-click', () => mostrarVentana());
    tray.on('click', () => mostrarVentana());
  } catch (e) {
    console.error('LicorPOS: no se pudo crear el icono de bandeja:', e.message);
  }
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 1280,
    minHeight: 800,
    frame: true,
    backgroundColor: '#0b1026',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      nodeIntegration: false,
      contextIsolation: true,
      devTools: false
    },
    title: 'LicorPOS | Punto de Venta y Licenciamiento'
  });
  mainWindow = win;
  win.on('close', (e) => {
    if (isQuitting) return;
    e.preventDefault();
    (async () => {
      try {
        await dbReady;
        const cajaAbierta = await get("SELECT id, negocio_id FROM cajas WHERE estado = 'ABIERTA' ORDER BY id LIMIT 1");
        if (cajaAbierta) {
          const negocio = await get('SELECT nombre_comercial FROM negocios WHERE id = ?', [cajaAbierta.negocio_id]);
          const mensaje = `No puedes cerrar LicorPOS mientras haya una caja abierta${negocio && negocio.nombre_comercial ? ` en ${negocio.nombre_comercial}` : ''}. Cierra la caja y vuelve a intentarlo.`;
          if (!win.isDestroyed()) {
            win.show();
            dialog.showMessageBox(win, { type: 'warning', title: 'Caja abierta', message: mensaje, buttons: ['Entendido'] }).catch(() => {});
          }
          return;
        }
        limpiarSesion();
        sesionCerradaPorCierreVentana = true;
        if (!win.isDestroyed()) {
          try { win.webContents.send('sesion-cerrada'); } catch (_) {}
          win.hide();
        }
        if (!trayHintShown && tray && tray.displayBalloon) {
          trayHintShown = true;
          tray.displayBalloon({ iconType: 'info', title: 'LicorPOS sigue activo', content: 'La app continúa sincronizando en segundo plano. Haz clic en el icono de la bandeja para abrirla o salir.' });
        }
      } catch (_) {
        if (!win.isDestroyed()) {
          win.show();
          dialog.showMessageBox(win, { type: 'warning', title: 'No se pudo comprobar la caja', message: 'LicorPOS seguirá abierto porque no se pudo verificar el estado local de la caja.', buttons: ['Entendido'] }).catch(() => {});
        }
      }
    })();
  });
  win.on('closed', () => { mainWindow = null; });
  win.webContents.on('did-navigate', (event, url) => {
    if (/login\.html(\?.*)?$/i.test(url)) {
      limpiarSesion();
      win.setTitle('LicorPOS - Acceso');
      if (sesionCerradaPorCierreVentana) {
        sesionCerradaPorCierreVentana = false;
        return;
      }
      if (!win.isVisible()) win.show();
      win.focus();
      win.webContents.focus();
    }
  });
  win.webContents.on('will-navigate', (event, url) => {
    if (!/^file:\/\//i.test(String(url))) event.preventDefault();
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('did-finish-load', () => {
    if (!/login\.html(\?.*)?$/i.test(win.webContents.getURL())) return;
    // Electron puede conservar la misma ventana al cerrar sesión; garantiza
    // que el formulario vuelva habilitado y listo para el siguiente usuario.
    win.webContents.executeJavaScript(`(() => {
      const formulario = document.getElementById('formLogin');
      const usuario = document.getElementById('usuario');
      const password = document.getElementById('password');
      [usuario, password].forEach((campo) => {
        if (!campo) return;
        campo.disabled = false;
        campo.readOnly = false;
        campo.removeAttribute('disabled');
        campo.removeAttribute('readonly');
      });
      if (formulario) formulario.reset();
      const bloqueo = document.getElementById('modalBloqueo');
      if (bloqueo) bloqueo.style.display = 'none';
      const codigo = document.getElementById('modalCodigoLicencia');
      if (codigo) codigo.style.display = 'none';
      if (usuario) usuario.focus({ preventScroll: true });
    })()`).catch(() => {});
  });
  Menu.setApplicationMenu(null);
  win.loadFile('login.html');
}

const instanciaUnica = app.requestSingleInstanceLock();
if (!instanciaUnica) {
  app.quit();
} else {
  app.on('second-instance', () => mostrarVentana());

  app.whenReady().then(async () => {
    initDb();
    await dbReady;
    if (dbNueva) {
      // equipo recién instalado: no subir demos ni el ROOT por defecto antes de restaurar
      await guardarConfigValor('cloud_inicial_pendiente', '1');
      await guardarConfigValor('cloud_sistema_pendiente', '1');
      await marcarNegociosPendientes();
    } else {
      const totalNegocios = await get('SELECT COUNT(*) AS c FROM negocios');
      if (!totalNegocios || Number(totalNegocios.c) === 0) {
        await guardarConfigValor('cloud_sistema_pendiente', '1');
        await marcarNegociosPendientes();
      }
    }
    iniciarProgramadorRespaldos();
    firebaseSync = createFirebaseSync({ appDir: __dirname, userDataDir: app.getPath('userData'), get, all, run, getCredentials: obtenerCredencialesSync });
    firebaseSync.start();
    actualizaciones = crearActualizaciones({
      obtenerConfigMap,
      guardarConfigValor,
      ejecutarRespaldo,
      snapshotBaseDatos,
      fileStamp,
      prepararSalida: () => { isQuitting = true; salidaPorActualizacion = true; quitPermitido = true; },
      avisar: (canal, data) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          try { mainWindow.webContents.send(canal, data); } catch (_) {}
        }
      }
    });
    actualizaciones.registrarArranque();
    actualizaciones.iniciarAutoRevision(20000);
    setInterval(() => { verificarBloqueoSesionActiva().catch(() => {}); }, 60000);
    crearTray();
    createWindow();
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
      else mostrarVentana();
    });
  });

  app.on('render-process-gone', (event, contenidos, detalles) => {
    try { registrarEvento('error', 'render_process_gone', { motivo: detalles && detalles.reason, codigo: detalles && detalles.exitCode }); } catch (_) {}
    if (salidaPorActualizacion || isQuitting) return;
    if (contenidos && !contenidos.isDestroyed() && detalles && detalles.reason !== 'clean-exit') {
      try { contenidos.reload(); } catch (_) {}
    }
  });

  app.on('child-process-gone', (event, detalles) => {
    try { registrarEvento('error', 'child_process_gone', { tipo: detalles && detalles.type, motivo: detalles && detalles.reason }); } catch (_) {}
  });

  app.on('before-quit', (event) => {
    if (salidaPorActualizacion) quitPermitido = true;
    if (!quitPermitido) {
      event.preventDefault();
      if (validandoSalida) return;
      validandoSalida = true;
      (async () => {
        try {
          await dbReady;
          const cajaAbierta = await get("SELECT id, negocio_id FROM cajas WHERE estado = 'ABIERTA' ORDER BY id LIMIT 1");
          if (cajaAbierta) {
            const negocio = await get('SELECT nombre_comercial FROM negocios WHERE id = ?', [cajaAbierta.negocio_id]);
            const mensaje = `No puedes cerrar LicorPOS mientras haya una caja abierta${negocio && negocio.nombre_comercial ? ` en ${negocio.nombre_comercial}` : ''}. Cierra la caja y vuelve a intentarlo.`;
            if (tray && tray.displayBalloon) tray.displayBalloon({ iconType: 'warning', title: 'Caja abierta', content: mensaje });
            if (mainWindow && !mainWindow.isDestroyed()) {
              mostrarVentana();
              dialog.showMessageBox(mainWindow, { type: 'warning', title: 'Caja abierta', message: mensaje, buttons: ['Entendido'] }).catch(() => {});
            }
            return;
          }
          quitPermitido = true;
          isQuitting = true;
          app.quit();
        } catch (error) {
          const mensaje = 'No se pudo comprobar el estado local de la caja. Cierra LicorPOS después de verificar que todas las cajas estén cerradas.';
          if (tray && tray.displayBalloon) tray.displayBalloon({ iconType: 'warning', title: 'No se pudo cerrar', content: mensaje });
          if (mainWindow && !mainWindow.isDestroyed()) {
            mostrarVentana();
            dialog.showMessageBox(mainWindow, { type: 'warning', title: 'No se pudo comprobar la caja', message: mensaje, buttons: ['Entendido'] }).catch(() => {});
          }
        } finally {
          validandoSalida = false;
        }
      })();
      return;
    }
    limpiarSesion();
    if (firebaseSync) firebaseSync.stop();
    if (productBackgroundWorker) productBackgroundWorker.terminate().catch(() => {});
  });

  app.on('will-quit', () => {
    limpiarSesion();
  });

  app.on('window-all-closed', () => {
    if (!tray && process.platform !== 'darwin') app.quit();
  });
}

// LOGIN UNIFICADO (detecta ROOT o usuario de negocio)
function respuestaBloqueoNegocio(datos, motivo) {
  return {
    success: false,
    bloqueado: true,
    motivo,
    negocio: datos.nombre_comercial,
    whatsapp: CONTACTO_ACTIVACION.whatsapp,
    correo: CONTACTO_ACTIVACION.correo,
    contacto: 'Pacific Code',
    vencimiento: datos.fecha_vencimiento
  };
}

function evaluarAccesoNegocio(datos, usuario) {
  const motivo = evaluarAccesoLicencia({
    estado: datos.estado,
    activo: usuario ? usuario.activo : undefined,
    fechaVencimiento: datos.fecha_vencimiento,
    diasMora: datos.dias_mora
  });
  if (motivo === 'SUSPENDIDO' || motivo === 'VENCIDO') return respuestaBloqueoNegocio(datos, motivo);
  if (motivo === 'INACTIVO') {
    return { success: false, encontrado: true, credencialValida: true, message: 'Tu usuario está inactivo. Contacta al administrador para activarlo.' };
  }
  return null;
}

async function verificarBloqueoSesionActiva() {
  if (sesionActual.tipo !== 'negocio' || !sesionActual.negocioId) return false;
  const [negocio, usuario] = await Promise.all([
    get('SELECT id, nombre_comercial, estado, fecha_vencimiento, dias_mora FROM negocios WHERE id = ?', [sesionActual.negocioId]),
    get('SELECT id, activo FROM usuarios_negocio WHERE id = ? AND negocio_id = ?', [sesionActual.usuarioId, sesionActual.negocioId])
  ]);
  if (!negocio) return false;
  const bloqueo = evaluarAccesoNegocio(negocio, usuario);
  if (!bloqueo) return false;
  limpiarSesion();
  const ventana = BrowserWindow.getFocusedWindow() || (mainWindow && !mainWindow.isDestroyed() ? mainWindow : null);
  if (ventana && !ventana.isDestroyed()) {
    try { ventana.webContents.send('licencia-bloqueada', bloqueo); } catch (_) {}
    setTimeout(() => {
      if (ventana.isDestroyed()) return;
      ventana.once('closed', () => createWindow());
      ventana.destroy();
    }, 150);
  } else {
    createWindow();
  }
  return true;
}

async function autenticarLocal(username, password) {
  const root = await get('SELECT * FROM usuarios_root WHERE lower(username) = lower(?) AND activo = 1', [username]);
  if (root && esHashBcrypt(root.password_hash) && bcrypt.compareSync(password, root.password_hash)) {
    sesionRootActiva = true;
    sesionActual = { tipo: 'root', negocioId: null, usuarioId: root.id, rol: 'root' };
    return {
      success: true,
      tipo: 'root',
      user: { id: root.id, username: root.username, nombre: root.nombre, tipo: 'root' }
    };
  }

  const user = await get(`SELECT un.*, un.sucursal_id, n.razon_social, n.nombre_comercial, n.fecha_vencimiento, n.dias_mora, n.estado, n.whatsapp_contacto, n.licencia_codigo_confirmado, n.licencia_codigo_hash
          FROM usuarios_negocio un
          JOIN negocios n ON n.id = un.negocio_id
          WHERE lower(un.username) = lower(?)`, [username]);
  if (!user) return { success: false, encontrado: false, message: 'Usuario o contraseña incorrectos' };
  if (!user.password_hash) return { success: false, encontrado: true, message: 'Tu contraseña no está disponible en este equipo. Pide al administrador que te asigne una nueva.' };
  if (!bcrypt.compareSync(password, user.password_hash)) return { success: false, encontrado: true, message: 'Usuario o contraseña incorrectos' };

  const bloqueo = evaluarAccesoNegocio(user, user);
  if (bloqueo) return bloqueo;

  if (user.licencia_codigo_hash && !user.licencia_codigo_confirmado) {
    codigosPendientes.set(String(username).trim().toLowerCase(), {
      negocioId: user.negocio_id,
      expira: Date.now() + 10 * 60 * 1000
    });
    return {
      success: false,
      requiere_codigo: true,
      negocio_id: user.negocio_id,
      negocio: user.nombre_comercial,
      message: 'Ingresa el código de licencia de 20 dígitos que te entregó Pacific Code.'
    };
  }

  sesionRootActiva = false;
  sesionActual = { tipo: 'negocio', negocioId: user.negocio_id, usuarioId: user.id, rol: user.rol, sucursal_id: user.sucursal_id || null };
  return {
    success: true,
    tipo: 'negocio',
    user: {
      id: user.id,
      username: user.username,
      nombre: user.nombre,
      rol: user.rol,
      tipo: 'negocio',
      negocio_id: user.negocio_id,
      sucursal_id: user.sucursal_id || null,
      negocio_nombre: user.nombre_comercial,
      modulos: await modulosEfectivosUsuario(user.negocio_id, user)
    }
  };
}

ipcMain.handle('confirmar-codigo-licencia', async (event, data = {}) => {
  try {
    const usuario = String(data.usuario || '').trim().toLowerCase();
    const negocioId = parseInt(data.negocioId, 10);
    const clave = usuario || 'negocio:' + negocioId;
    const ahora = Date.now();
    const pendiente = codigosPendientes.get(clave);
    if (!pendiente || pendiente.expira < ahora || Number(pendiente.negocioId) !== negocioId) {
      return { success: false, error: 'Inicia sesión nuevamente para solicitar el código de activación.' };
    }
    const registro = intentosCodigoLicencia.get(clave) || { fallos: 0, bloqueadoHasta: 0 };
    if (registro.bloqueadoHasta > ahora) {
      return { success: false, error: 'Demasiados intentos fallidos. Espera unos minutos o reinicia el programa.' };
    }
    const fallar = (mensaje) => {
      registro.fallos += 1;
      if (registro.fallos >= 5) {
        registro.bloqueadoHasta = ahora + 15 * 60 * 1000;
        registro.fallos = 0;
      }
      intentosCodigoLicencia.set(clave, registro);
      return { success: false, error: mensaje };
    };
    const codigo = String(data.codigo || '').replace(/\D/g, '');
    if (!negocioId) return fallar('Negocio inválido');
    if (codigo.length !== 20) return fallar('El código debe tener 20 dígitos');
    const negocio = await get(
      'SELECT id, codigo, licencia_codigo_hash FROM negocios WHERE id=?',
      [negocioId]
    );
    if (!negocio || !negocio.licencia_codigo_hash) {
      return fallar('Este negocio no tiene un código de licencia asignado');
    }
    const hashLicencia = negocio.licencia_codigo_hash;
    if (!bcrypt.compareSync(codigo, hashLicencia)) {
      return fallar('El código no es correcto. Solicítalo a Pacific Code.');
    }
    if (process.env.LICORPOS_LICENSE_LOCAL_ONLY !== '1' && nubeDisponible() && electronNet.isOnline()) {
      try {
        const remoto = await firebaseSync.verificarLicencia(hashLicencia, negocioId, negocio.codigo);
        if (!remoto.ok && remoto.motivo === 'negocio-no-coincide') {
          return fallar('La licencia pertenece a otro negocio. Solicítala a Pacific Code.');
        }
      } catch (_) {}
    }
    await run('UPDATE negocios SET licencia_codigo_confirmado=1 WHERE id=?', [negocioId]);
    codigosPendientes.delete(clave);
    intentosCodigoLicencia.delete(clave);
    programarRespaldoDiferido();
    return { success: true };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

const CLOUD_LOGIN_TIMEOUT = 15000;

function esperar(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function conLimiteDeTiempo(promesa, ms, mensaje) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(mensaje)), ms);
    promesa.then(
      (v) => { clearTimeout(timer); resolve(v); },
      (e) => { clearTimeout(timer); reject(e); }
    );
  });
}

function nubeDisponible() {
  if (!firebaseSync) return false;
  firebaseSync.loadConfig();
  return !!firebaseSync.status().configured;
}

async function esperarOperacionLibre(ms) {
  const limite = Date.now() + ms;
  while (backupState.running && Date.now() < limite) await esperar(400);
  return !backupState.running;
}

async function conSincronizacionPausada(tarea) {
  firebaseSync.stop();
  try {
    // Esperar de verdad a que termine el sync en curso: restaurar o borrar
    // con un sync a medias puede subir a la nube un estado mezclado.
    const limite = Date.now() + 60000;
    while (firebaseSync.status().syncing && Date.now() < limite) await esperar(500);
    if (firebaseSync.status().syncing) {
      return { success: false, busy: true, error: 'La sincronización con la nube sigue en curso. Intenta de nuevo en unos segundos.' };
    }
    return await tarea();
  } finally {
    firebaseSync.start();
  }
}

async function restaurarSistemaBloqueando() {
  if (!(await esperarOperacionLibre(20000))) {
    return { success: false, busy: true, error: 'Hay un respaldo en curso. Intenta de nuevo en unos segundos.' };
  }
  backupState.running = true;
  try {
    const resultado = await conSincronizacionPausada(() => restaurarSistemaCompletoDesdeNube());
    if (resultado && resultado.success) firebaseSync.notifyChange({ urgent: true, full: true });
    return resultado;
  } catch (e) {
    return { success: false, error: e.message };
  } finally {
    backupState.running = false;
  }
}

async function restaurarNegocioBloqueando(businessKey) {
  if (!(await esperarOperacionLibre(20000))) {
    return { success: false, busy: true, error: 'Hay un respaldo en curso. Intenta de nuevo en unos segundos.' };
  }
  backupState.running = true;
  try {
    const resultado = await conSincronizacionPausada(() => restaurarNegocioDesdeNube(businessKey));
    if (resultado && resultado.success) firebaseSync.notifyChange({ urgent: true, full: true });
    return resultado;
  } catch (e) {
    return { success: false, error: e.message };
  } finally {
    backupState.running = false;
  }
}

// PC nuevo: al entrar como ROOT se restaura todo solo, sin pulsar nada
async function restaurarSistemaSiProcede() {
  const inicial = await get("SELECT valor FROM config_sistema WHERE clave = 'cloud_inicial_pendiente'");
  const sistema = await get("SELECT valor FROM config_sistema WHERE clave = 'cloud_sistema_pendiente'");
  const pendiente = (inicial && String(inicial.valor) === '1') || (sistema && String(sistema.valor) === '1');
  if (!pendiente) return null;
  if (!nubeDisponible()) return { success: false, error: 'La nube no está configurada en este equipo.' };
  return await restaurarSistemaBloqueando();
}

// usuario que ya existe en este equipo pero con contraseña distinta: se actualiza su acceso sin tocar las ventas locales
async function sincronizarCredencialUsuarioDesdeNube(negocioLocal, negocioNube, usuarioNube) {
  if (!negocioLocal || !usuarioNube || !esHashBcrypt(usuarioNube.password_hash)) return false;
  const activo = Number(usuarioNube.activo) === 0 ? 0 : 1;
  const existente = await get('SELECT id FROM usuarios_negocio WHERE negocio_id = ? AND username = ?', [negocioLocal.id, usuarioNube.username]);
  if (existente) {
    await run('UPDATE usuarios_negocio SET password_hash = ?, password_visible = ?, nombre = ?, rol = ?, activo = ?, modulos = ?, password_maestra_hash = ?, password_maestra_visible = ? WHERE id = ?', [
      usuarioNube.password_hash,
      usuarioNube.password_visible || null,
      usuarioNube.nombre || '',
      usuarioNube.rol || 'cajero',
      activo,
      JSON.stringify(normalizarModulos(usuarioNube.modulos, usuarioNube.rol)),
      usuarioNube.password_maestra_hash || null,
      usuarioNube.password_maestra_visible || null,
      existente.id
    ]);
  } else {
    await run('INSERT INTO usuarios_negocio (negocio_id, username, password_hash, password_visible, nombre, rol, activo, modulos, password_maestra_hash, password_maestra_visible) VALUES (?,?,?,?,?,?,?,?,?,?)', [
      negocioLocal.id,
      usuarioNube.username,
      usuarioNube.password_hash,
      usuarioNube.password_visible || null,
      usuarioNube.nombre || '',
      usuarioNube.rol || 'cajero',
      activo,
      JSON.stringify(normalizarModulos(usuarioNube.modulos, usuarioNube.rol)),
      usuarioNube.password_maestra_hash || null,
      usuarioNube.password_maestra_visible || null
    ]);
  }
  const nube = negocioNube || {};
  await run('UPDATE negocios SET estado = ?, fecha_vencimiento = ?, dias_mora = ?, whatsapp_contacto = ?, password_maestra_hash = ?, password_maestra_visible = ?, licencia_codigo_hash = ?, licencia_codigo_visible = ?, licencia_codigo_confirmado = ?, licencia_codigo_generado_en = ? WHERE id = ?', [
    nube.estado || negocioLocal.estado,
    nube.fecha_vencimiento || negocioLocal.fecha_vencimiento,
    nube.dias_mora === undefined ? negocioLocal.dias_mora : nube.dias_mora,
    nube.whatsapp_contacto || negocioLocal.whatsapp_contacto,
    nube.password_maestra_hash || negocioLocal.password_maestra_hash || null,
    nube.password_maestra_visible || negocioLocal.password_maestra_visible || null,
    nube.licencia_codigo_hash || negocioLocal.licencia_codigo_hash || null,
    nube.licencia_codigo_visible || negocioLocal.licencia_codigo_visible || null,
    nube.licencia_codigo_confirmado === undefined ? negocioLocal.licencia_codigo_confirmado : nube.licencia_codigo_confirmado,
    nube.licencia_codigo_generado_en || negocioLocal.licencia_codigo_generado_en || null,
    negocioLocal.id
  ]);
  return true;
}

// valida usuario/contraseña en la nube y restaura los datos de ese usuario
async function autenticarEnNube(username, password, opciones = {}) {
  if (!nubeDisponible()) return null;

  let cuenta;
  try {
    cuenta = await conLimiteDeTiempo(
      firebaseSync.authenticateUser(username, password),
      CLOUD_LOGIN_TIMEOUT,
      'La nube no respondió'
    );
  } catch (error) {
    const codigo = String(error && error.code || '').toUpperCase();
    const estado = Number(error && error.status) || 0;

    // Migración de una instalación ROOT ya existente: se publica una sola vez
    // el hash bcrypt local mediante el canal antiguo y luego se exige token ROOT.
    if (opciones.rootLocal && codigo === 'UNAUTHENTICATED') {
      try {
        const migracion = await conLimiteDeTiempo(
          firebaseSync.bootstrapRootCredentials(username),
          CLOUD_LOGIN_TIMEOUT * 3,
          'La migración inicial de ROOT tardó demasiado'
        );
        if (migracion && migracion.success) {
          cuenta = await conLimiteDeTiempo(
            firebaseSync.authenticateUser(username, password),
            CLOUD_LOGIN_TIMEOUT,
            'La nube no respondió después de migrar ROOT'
          );
        } else {
          return { success: false, message: 'No se pudo preparar la autenticación segura de ROOT: ' + ((migracion && migracion.error) || 'sin detalles') };
        }
      } catch (migracionError) {
        if (!migracionError.status && !migracionError.code) return { sinConexion: true };
        return { success: false, message: 'No se pudo validar ROOT en Firebase: ' + (migracionError.message || 'error de autenticación') };
      }
    } else if ((!estado && !codigo) || estado === 404 || estado === 503 || estado === 504) {
      try { firebaseSync.clearIdentity(); } catch (_) {}
      return { sinConexion: true };
    } else {
      return {
        success: false,
        credencialValida: codigo === 'UNAUTHENTICATED',
        message: codigo === 'PERMISSION_DENIED'
          ? (error.message || 'El usuario o el negocio no tienen permiso para acceder.')
          : (codigo === 'UNAUTHENTICATED' ? 'Usuario o contraseña incorrectos.' : (error.message || 'No se pudo validar el acceso en la nube.'))
      };
    }
  }

  if (!cuenta || !cuenta.role) {
    return { success: false, message: 'Firebase no devolvió una identidad válida.' };
  }

  if (cuenta.role === 'root') {
    try {
      await firebaseSync.migrateLegacyTenantAuthData();
    } catch (error) {
      return {
        success: false,
        message: 'ROOT fue autenticado, pero no se pudo proteger la colección de usuarios antiguos: ' + (error.message || 'error de migración')
      };
    }

    const pendientes = await get("SELECT valor FROM config_sistema WHERE clave = 'cloud_sistema_pendiente'");
    const inicial = await get("SELECT valor FROM config_sistema WHERE clave = 'cloud_inicial_pendiente'");
    const necesitaRestaurar = (pendientes && String(pendientes.valor) === '1') ||
      (inicial && String(inicial.valor) === '1') ||
      !(await get('SELECT id FROM usuarios_root WHERE lower(username) = lower(?) LIMIT 1', [username]));

    if (necesitaRestaurar) {
      const restauracion = await restaurarSistemaBloqueando();
      if (!restauracion || !restauracion.success) {
        return { success: false, message: 'ROOT fue autenticado, pero no se pudo restaurar el sistema: ' + ((restauracion && restauracion.error) || 'intenta nuevamente') };
      }
    }

    const local = await autenticarLocal(username, password);
    if (!local.success || local.tipo !== 'root') {
      return { success: false, message: 'La cuenta ROOT de la nube fue validada, pero no se pudo sincronizar la sesión local. Cierra e inicia sesión nuevamente.' };
    }
    return Object.assign(local, { restauradoSistema: !!necesitaRestaurar });
  }

  if (cuenta.role !== 'business' || !cuenta.businessKey || !cuenta.user) {
    return { success: false, message: 'La cuenta de negocio no tiene una identidad completa.' };
  }

  const codigoNegocio = String(cuenta.business.codigo || cuenta.businessKey);
  let negocioLocal = await get('SELECT * FROM negocios WHERE codigo = ? LIMIT 1', [codigoNegocio]);
  const inicial = await get("SELECT valor FROM config_sistema WHERE clave = 'cloud_inicial_pendiente'");
  const equipoNuevo = !!(inicial && String(inicial.valor) === '1');
  const pendiente = negocioLocal ? await negocioEstaPendienteEnNube(negocioLocal.id) : false;
  let restaurado = false;

  if (!negocioLocal || pendiente || equipoNuevo) {
    const resultado = await restaurarNegocioBloqueando(cuenta.businessKey);
    if (!resultado || !resultado.success) {
      return { success: false, message: 'El usuario fue autenticado, pero no se pudieron restaurar los datos del negocio: ' + ((resultado && resultado.error) || 'intenta nuevamente') };
    }
    restaurado = true;
    negocioLocal = await get('SELECT * FROM negocios WHERE codigo = ? LIMIT 1', [codigoNegocio]);
  }

  if (!negocioLocal) {
    return { success: false, message: 'No se encontró el negocio después de la restauración.' };
  }

  const usuarioLocal = await get(
    'SELECT id FROM usuarios_negocio WHERE negocio_id = ? AND lower(username) = lower(?) LIMIT 1',
    [negocioLocal.id, cuenta.user.username || username]
  );
  if (!usuarioLocal) {
    return { success: false, message: 'El usuario autenticado no existe dentro de los datos locales del negocio.' };
  }

  // El backend nunca devuelve hashes. La contraseña ya fue verificada por
  // Firebase; se actualiza el hash local con bcrypt para mantener el acceso offline.
  await run(
    'UPDATE usuarios_negocio SET password_hash = ?, nombre = ?, rol = ?, activo = ?, modulos = ? WHERE id = ? AND negocio_id = ?',
    [
      bcrypt.hashSync(password, 10),
      cuenta.user.nombre || '',
      cuenta.user.rol || 'cajero',
      Number(cuenta.user.activo) === 0 ? 0 : 1,
      JSON.stringify(normalizarModulos(cuenta.user.modulos, cuenta.user.rol)),
      usuarioLocal.id,
      negocioLocal.id
    ]
  );

  await run(
    'UPDATE negocios SET estado = ?, fecha_vencimiento = ?, dias_mora = ? WHERE id = ?',
    [
      cuenta.business.estado || negocioLocal.estado,
      cuenta.business.fecha_vencimiento || negocioLocal.fecha_vencimiento,
      cuenta.business.dias_mora === undefined ? negocioLocal.dias_mora : cuenta.business.dias_mora,
      negocioLocal.id
    ]
  );

  const local = await autenticarLocal(username, password);
  if (!local.success) return local;
  return Object.assign(local, { restaurado, soloAcceso: !restaurado });
}

function limpiarSesion() {
  vistaRootActiva = null;
  sesionActual = { tipo: null, negocioId: null, usuarioId: null, rol: null };
  sesionRootActiva = false;
  // Evita que una sesión anterior siga sincronizando al volver a la pantalla de acceso.
  try { if (firebaseSync) firebaseSync.clearIdentity(); } catch (_) {}
}

// Mantiene disponibles en ROOT las tarifas colombianas de uso común y asigna
// las categorías inequívocas de cada negocio. Las categorías genéricas no se
// tocan porque pueden mezclar productos con tratamientos tributarios distintos.
// Solo se ejecuta una vez por base: nunca reescribe tasas que ROOT ya editó.
async function asegurarIvaColombia() {
  const lista = await obtenerIvaConfigLista();
  let cambio = false;
  const marcadorTasas = await get("SELECT valor FROM config_sistema WHERE clave = 'iva_colombia_tasas_v1'");
  if (!marcadorTasas) {
    const tasas = [
      { id: 'iva-5', nombre: 'IVA 5%', porcentaje: 5, activo: 1 },
      { id: 'iva-19', nombre: 'IVA 19%', porcentaje: 19, activo: 1 }
    ];
    for (const tasa of tasas) {
      if (!lista.some((r) => r.nombre.toLowerCase() === tasa.nombre.toLowerCase())) {
        lista.push(tasa);
        cambio = true;
      }
    }
    const tasaAnterior = lista.find((r) => r.id === 'iva-16' && r.porcentaje === 16);
    if (tasaAnterior && tasaAnterior.activo) {
      tasaAnterior.activo = 0;
      cambio = true;
    }
    await run("INSERT OR REPLACE INTO config_sistema (clave, valor) VALUES ('iva_colombia_tasas_v1', ?)", [new Date().toISOString()]);
  }
  if (cambio) await guardarIvaConfigLista(lista);

  const iva5 = lista.find((r) => r.nombre.toLowerCase() === 'iva 5%');
  const iva19 = lista.find((r) => r.nombre.toLowerCase() === 'iva 19%');
  const categorias = await all('SELECT id, nombre, iva_config_id FROM categorias WHERE iva_config_id = ?', ['iva-16']);
  let categoriasActualizadas = 0;
  for (const categoria of categorias) {
    const nombre = String(categoria.nombre || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    let tasa = null;
    const esLicor = /\b(licor|licores|vino|vinos|aperitivo|aperitivos|aguardiente|ron|whisky|whiskey|vodka|tequila|brandy|ginebra|gin|vermouth|vermut)\b/.test(nombre);
    const esCerveza = /\b(cerveza|cervezas|lager)\b/.test(nombre);
    const esSnack = /\b(snack|snacks|mecato|pasabocas|botana|botanas|papas fritas|frituras)\b/.test(nombre);
    if (esLicor && !esCerveza && !esSnack) tasa = iva5;
    else if (esCerveza && !esLicor && !esSnack) tasa = iva19;
    else if (esSnack && !esLicor && !esCerveza) tasa = iva19;
    else if (String(categoria.iva_config_id || '') === 'iva-16') tasa = iva19;
    if (!tasa || String(categoria.iva_config_id || '') === String(tasa.id)) continue;
    await run('UPDATE categorias SET iva_config_id = ?, iva_nombre = ?, iva_porcentaje = ? WHERE id = ?',
      [tasa.id, tasa.nombre, tasa.porcentaje, categoria.id]);
    categoriasActualizadas++;
  }
  if (cambio || categoriasActualizadas) {
    await autorizarSistemaEnNube();
    programarRespaldoDiferido();
  }
}

ipcMain.handle('logout', (event) => {
  limpiarSesion();
  const ventana = BrowserWindow.fromWebContents(event.sender);
  if (ventana && !ventana.isDestroyed()) {
    setTimeout(() => {
      if (ventana.isDestroyed()) return;
      // Una ventana nueva descarta cualquier estado del formulario o del
      // renderer anterior y evita que los campos queden bloqueados al salir.
      ventana.once('closed', () => createWindow());
      ventana.destroy();
    }, 150);
  }
  return { success: true };
});

ipcMain.handle('root-iniciar-vista-usuario', async (event, negocioId, usuarioId) => {
  if (!sesionRootActiva || sesionActual.tipo !== 'root') return { success: false, error: 'La sesión ROOT no está activa.' };
  const negocio = await get('SELECT id, nombre_comercial, estado, fecha_vencimiento, dias_mora FROM negocios WHERE id = ?', [Number(negocioId)]);
  const usuario = await get('SELECT id, negocio_id, username, nombre, rol, activo, modulos, sucursal_id FROM usuarios_negocio WHERE id = ? AND negocio_id = ?', [Number(usuarioId), Number(negocioId)]);
  if (!negocio || !usuario) return { success: false, error: 'No se encontró el negocio o usuario seleccionado.' };
  if (Number(usuario.activo) !== 1) return { success: false, error: 'Ese usuario está inactivo.' };
  const bloqueo = evaluarAccesoNegocio(negocio, usuario);
  if (bloqueo) return { success: false, error: bloqueo.motivo === 'SUSPENDIDO' ? 'El negocio está suspendido.' : 'La licencia del negocio está vencida.' };
  const root = await get('SELECT id, username, nombre FROM usuarios_root WHERE id = ?', [Number(sesionActual.usuarioId)]);
  if (!root) return { success: false, error: 'No se pudo validar la sesión ROOT.' };
  vistaRootActiva = { rootId: root.id, rootNombre: root.nombre || root.username, negocioId: negocio.id, usuarioId: usuario.id };
  await run(`INSERT INTO auditoria (negocio_id, usuario_tipo, usuario_id, usuario_nombre, accion, entidad, entidad_id, detalle) VALUES (?,?,?,?,?,?,?,?)`,
    [negocio.id, 'root', root.id, root.nombre || root.username, 'iniciar_vista_usuario', 'usuario', String(usuario.id), 'ROOT inició vista operativa como ' + (usuario.nombre || usuario.username) + ' (' + usuario.username + ')']);
  sesionActual = { tipo: 'negocio', negocioId: usuario.negocio_id, usuarioId: usuario.id, rol: usuario.rol, sucursal_id: usuario.sucursal_id || null };
  sesionRootActiva = false;
    return { success: true, user: { id: usuario.id, username: usuario.username, nombre: usuario.nombre, rol: usuario.rol, tipo: 'negocio', negocio_id: usuario.negocio_id, sucursal_id: usuario.sucursal_id || null, negocio_nombre: negocio.nombre_comercial, modulos: await modulosEfectivosUsuario(usuario.negocio_id, usuario), root_view: true } };
});

ipcMain.handle('root-terminar-vista-usuario', async () => {
  if (!vistaRootActiva) return { success: false, error: 'No hay una vista ROOT activa.' };
  const vista = vistaRootActiva;
  await run(`INSERT INTO auditoria (negocio_id, usuario_tipo, usuario_id, usuario_nombre, accion, entidad, entidad_id, detalle) VALUES (?,?,?,?,?,?,?,?)`,
    [vista.negocioId, 'root', vista.rootId, vista.rootNombre, 'finalizar_vista_usuario', 'usuario', String(vista.usuarioId), 'ROOT cerró la vista operativa del usuario']);
  sesionActual = { tipo: 'root', negocioId: null, usuarioId: vista.rootId, rol: 'root' };
  vistaRootActiva = null;
  sesionRootActiva = true;
  const root = await get('SELECT id, username, nombre FROM usuarios_root WHERE id = ?', [sesionActual.usuarioId]);
  if (!root) return { success: false, error: 'No se pudo validar la sesión ROOT.' };
  return { success: true, user: { id: root.id, username: root.username, nombre: root.nombre, tipo: 'root' } };
});

// Protección básica contra fuerza bruta: bloquea temporalmente tras varios fallos.
const LOGIN_MAX_INTENTOS = 5;
const LOGIN_VENTANA_MS = 15 * 60 * 1000;
const LOGIN_BLOQUEO_MS = 2 * 60 * 1000;
const intentosLogin = new Map();

function claveIntentoLogin(nombre) {
  return String(nombre || '').trim().toLowerCase() || '(vacio)';
}

function verificarBloqueoLogin(nombre) {
  const clave = claveIntentoLogin(nombre);
  const registro = intentosLogin.get(clave);
  if (!registro) return null;
  const ahora = Date.now();
  if (registro.bloqueadoHasta && ahora < registro.bloqueadoHasta) {
    const segundos = Math.ceil((registro.bloqueadoHasta - ahora) / 1000);
    return {
      success: false,
      encontrado: true,
      bloqueadoPorIntentos: true,
      message: `Demasiados intentos fallidos. Espera ${segundos} segundo(s) e inténtalo de nuevo.`
    };
  }
  if (registro.bloqueadoHasta && ahora >= registro.bloqueadoHasta) {
    intentosLogin.delete(clave);
  } else if (ahora - registro.primero > LOGIN_VENTANA_MS) {
    intentosLogin.delete(clave);
  }
  return null;
}

function registrarLoginFallido(nombre) {
  const clave = claveIntentoLogin(nombre);
  const ahora = Date.now();
  let registro = intentosLogin.get(clave);
  if (!registro || ahora - registro.primero > LOGIN_VENTANA_MS) {
    registro = { primero: ahora, fallos: 0, bloqueadoHasta: 0 };
  }
  registro.fallos += 1;
  if (registro.fallos >= LOGIN_MAX_INTENTOS) {
    registro.bloqueadoHasta = ahora + LOGIN_BLOQUEO_MS;
    registro.fallos = 0;
    registro.primero = ahora;
  }
  intentosLogin.set(clave, registro);
}

function registrarLoginExitoso(nombre) {
  intentosLogin.delete(claveIntentoLogin(nombre));
}

async function procesarLogin(nombre, password) {
  const local = await autenticarLocal(nombre, password);

  if (local.success) {
    const nube = await autenticarEnNube(nombre, password, { rootLocal: local.tipo === 'root' });
    if (nube && nube.sinConexion) return local;
    if (nube && !nube.success) return nube;
    if (nube && nube.success) {
      if (firebaseSync) firebaseSync.notifyChange({ urgent: true, full: true });
      if (nube.restauradoSistema && local.tipo === 'root') {
        return Object.assign(nube, {
          avisoRestauracion: 'Sistema restaurado desde la nube. Usa las credenciales ROOT vigentes.'
        });
      }
      if (nube.restaurado) return Object.assign(local, {
        restaurado: true,
        avisoRestauracion: 'Los datos del negocio se restauraron desde la nube.'
      });
    }
    return local;
  }

  if (local.bloqueado || local.credencialValida || local.requiere_codigo) return local;

  const nube = await autenticarEnNube(nombre, password);
  if (nube && nube.sinConexion) {
    return {
      success: false,
      sinConexion: true,
      message: 'Este equipo todavía no tiene tus datos. Conéctate a internet para el primer inicio de sesión; después podrás entrar sin conexión.'
    };
  }
  if (nube && nube.success && firebaseSync) firebaseSync.notifyChange({ urgent: true, full: true });
  return nube || local;
}

ipcMain.handle('login', async (event, { username, password } = {}) => {
  limpiarSesion();
  const nombre = String(username || '').trim();
  const bloqueo = verificarBloqueoLogin(nombre);
  if (bloqueo) return bloqueo;
  let resultado;
  try {
    resultado = await procesarLogin(nombre, password);
  } catch (e) {
    resultado = { success: false, message: 'No se pudo iniciar sesión: ' + (e && e.message ? e.message : 'error inesperado') };
  }
  const falloReal = resultado && !resultado.success && !resultado.bloqueado && !resultado.credencialValida && !resultado.requiere_codigo && !resultado.sinConexion && !resultado.bloqueadoPorIntentos;
  if (resultado && resultado.success) registrarLoginExitoso(nombre);
  else if (falloReal) registrarLoginFallido(nombre);
  return resultado;
});

// ROOT - CRUD NEGOCIOS
ipcMain.handle('get-negocios', () => {
  if (!sesionRootActiva) return [];
  return new Promise((resolve) => {
    db.all(`SELECT n.*, m.nombre AS membresia_nombre, m.modulos AS membresia_modulos
            FROM negocios n LEFT JOIN membresias m ON m.id = n.membresia_id
            ORDER BY n.fecha_registro DESC`, [], (err, rows) => {
      const hoy = new Date();
      const data = (rows || []).map(n => {
        const venc = new Date(n.fecha_vencimiento + 'T23:59:59');
        const corte = new Date(venc);
        corte.setDate(corte.getDate() + (n.dias_mora || 0));
        let estatus = 'ACTIVO';
        if (hoy > corte) estatus = 'VENCIDO';
        else if (hoy > venc) estatus = 'EN_MORA';
        const fila = { ...n, estatus };
        fila.membresia_modulos = fila.membresia_id
          ? modulosDeMembresia(fila.membresia_modulos)
          : MODULOS_IDS.slice();
        fila.password_maestra = sesionRootActiva ? descifrar(n.password_maestra_visible) : '';
        fila.licencia_codigo = sesionRootActiva ? descifrar(n.licencia_codigo_visible) : '';
        delete fila.password_maestra_hash;
        delete fila.password_maestra_visible;
        delete fila.licencia_codigo_hash;
        delete fila.licencia_codigo_visible;
        return fila;
      });
      resolve(data);
    });
  });
});

ipcMain.handle('crear-negocio', async (event, data) => {
  if (!sesionRootActiva) return { success: false, error: 'Solo ROOT puede crear negocios.' };
  try {
    if (fechaPasadaISO(data.fecha_activacion)) {
      return { success: false, error: 'La fecha de activación no puede ser anterior a hoy. La licencia se cuenta desde la fecha actual hacia adelante.' };
    }
    const membresia = data.membresia_id
      ? await get('SELECT * FROM membresias WHERE id = ? AND activa = 1', [data.membresia_id])
      : await get('SELECT * FROM membresias WHERE activa = 1 ORDER BY id LIMIT 1');
    if (!membresia) return { success: false, error: 'Seleccione una membresía válida' };

    const hoy = new Date();
    const activacion = data.fecha_activacion ? new Date(data.fecha_activacion + 'T00:00:00') : hoy;
    const diasSolicitados = parseInt(data.dias_activacion, 10) || 30;
    const meses = data.meses !== undefined && data.meses !== '' ? Math.max(1, parseInt(data.meses, 10) || 1) : mesesPorDias(diasSolicitados);
    const dias = diasPorMeses(meses);
    const precioMensual = Math.max(0, Number(membresia.precio) || 0);
    const monto = montoPorMembresia(precioMensual, meses);
    const mora = parseInt(data.dias_mora) || 5;
    const venc = new Date(activacion);
    venc.setDate(venc.getDate() + dias);
    const codigo = 'NEG-' + Date.now().toString().slice(-8);
    const fechaVenc = venc.toISOString().split('T')[0];
    const licencia = datosCodigoLicencia();

    const guardado = await run(`INSERT INTO negocios (codigo, razon_social, nombre_comercial, propietario, telefono, direccion, ciudad, correo, rfc, whatsapp_contacto, dias_activacion, dias_mora, fecha_activacion, fecha_vencimiento, estado, membresia_id, licencia_codigo_hash, licencia_codigo_visible, licencia_codigo_confirmado, licencia_codigo_generado_en)
            VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [codigo, data.razon_social, data.nombre_comercial, data.propietario, data.telefono, data.direccion, data.ciudad, data.correo, data.rfc, data.whatsapp_contacto || '+0000000000', dias, mora, activacion.toISOString().split('T')[0], fechaVenc, 'ACTIVO', membresia.id, licencia.hash, licencia.visible, 0, licencia.generadoEn]);

    try {
      await registrarIngreso({
        negocio_id: guardado.lastID,
        negocio_codigo: codigo,
        negocio_nombre: data.nombre_comercial,
        membresia_id: membresia.id,
        membresia_nombre: membresia.nombre,
        concepto: 'Alta de negocio - ' + data.nombre_comercial + ' (' + meses + ' mes(es) x $' + precioMensual.toFixed(2) + ')',
        monto,
        referencia: codigo + ' · ' + meses + ' mes(es)',
        metodo: data.metodo_pago || 'efectivo'
      });
      await crearNotificacion('negocio', 'Negocio registrado',
        (data.nombre_comercial || codigo) + ' quedó registrado con la membresía ' + membresia.nombre + '. Código ' + codigo + '.');
    } catch (e) {
      console.error('No se pudo registrar el ingreso/aviso del negocio:', e.message);
    }
    if (modulosDeMembresia(membresia.modulos).includes('sucursales')) {
      try { await asegurarSucursalPrincipal(guardado.lastID); } catch (e) { registrarEvento('error', 'sucursal_principal', { negocioId: guardado.lastID, error: e.message }); }
    }

    Promise.all([autorizarSistemaEnNube(), autorizarSincronizacionInicial()]).finally(() => programarRespaldoDiferido());
    return { success: true, id: guardado.lastID, codigo, fecha_vencimiento: fechaVenc, codigo_licencia: licencia.codigo, membresia_nombre: membresia.nombre, meses, monto: Number(monto) || 0 };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('actualizar-negocio', async (event, data) => {
  if (!sesionRootActiva) return respuestaSinPermiso();
  try {
    const actual = await get(
      'SELECT codigo, nombre_comercial, fecha_vencimiento, dias_activacion, fecha_activacion, membresia_id FROM negocios WHERE id=?',
      [data.id]
    );
    const fechaActAnterior = String((actual && actual.fecha_activacion) || '').slice(0, 10);
    const fechaVencAnterior = String((actual && actual.fecha_vencimiento) || '').slice(0, 10);
    if (String(data.fecha_activacion || '').slice(0, 10) !== fechaActAnterior && fechaPasadaISO(data.fecha_activacion)) {
      return { success: false, error: 'La fecha de activación no puede ser anterior a hoy. La licencia se cuenta desde la fecha actual hacia adelante.' };
    }
    if (String(data.fecha_vencimiento || '').slice(0, 10) !== fechaVencAnterior && fechaPasadaISO(data.fecha_vencimiento)) {
      return { success: false, error: 'La fecha de vencimiento no puede ser anterior a hoy. Para reactivar usa la renovación de licencia.' };
    }
    const cambioFechas = !actual || (
      String(actual.fecha_vencimiento || '').slice(0, 10) !== String(data.fecha_vencimiento || '').slice(0, 10) ||
      parseInt(actual.dias_activacion || 0, 10) !== parseInt(data.dias_activacion || 0, 10) ||
      String(actual.fecha_activacion || '').slice(0, 10) !== String(data.fecha_activacion || '').slice(0, 10)
    );
    const cambioMembresia = data.membresia_id !== undefined && Number(actual && actual.membresia_id || 0) !== Number(data.membresia_id || 0);
    let membresia = null;
    if (cambioMembresia && data.membresia_id) {
      membresia = await get('SELECT id, nombre, modulos FROM membresias WHERE id = ? AND activa = 1', [data.membresia_id]);
      if (!membresia) return { success: false, error: 'La membresía seleccionada no existe o está inactiva' };
    }

    const vencAnterior = new Date(String((actual && actual.fecha_vencimiento) || '').slice(0, 10) + 'T00:00:00');
    const vencNuevo = new Date(String(data.fecha_vencimiento || '').slice(0, 10) + 'T00:00:00');
    const extensionPorVencimiento = Number.isNaN(vencAnterior.getTime()) || Number.isNaN(vencNuevo.getTime())
      ? 0
      : Math.max(0, Math.round((vencNuevo - vencAnterior) / 86400000));
    const extensionDias = Math.max(
      0,
      parseInt(data.dias_activacion, 10) - parseInt((actual && actual.dias_activacion) || 0, 10) || 0,
      extensionPorVencimiento
    );
    const mesesCobrados = extensionDias > 0 ? mesesPorDias(extensionDias) : (cambioMembresia ? 1 : 0);
    const membresiaIdIngreso = data.membresia_id !== undefined ? data.membresia_id : (actual && actual.membresia_id);
    const membresiaIngreso = mesesCobrados > 0 && membresiaIdIngreso
      ? await get('SELECT id, nombre, precio FROM membresias WHERE id = ? AND activa = 1', [membresiaIdIngreso])
      : null;
    const licencia = cambioFechas ? datosCodigoLicencia() : null;
    const campos = [
      'codigo=?', 'razon_social=?', 'nombre_comercial=?', 'propietario=?', 'telefono=?',
      'direccion=?', 'ciudad=?', 'correo=?', 'rfc=?', 'whatsapp_contacto=?',
      'dias_activacion=?', 'dias_mora=?', 'fecha_activacion=?', 'fecha_vencimiento=?',
      'estado=?', 'observaciones=?'
    ];
    const valores = [
      data.codigo || null, data.razon_social, data.nombre_comercial, data.propietario,
      data.telefono, data.direccion, data.ciudad, data.correo, data.rfc,
      data.whatsapp_contacto, data.dias_activacion, data.dias_mora, data.fecha_activacion,
      data.fecha_vencimiento, data.estado, data.observaciones
    ];
    if (data.membresia_id !== undefined) {
      campos.push('membresia_id=?');
      valores.push(data.membresia_id || null);
    }
    if (licencia) {
      campos.push('licencia_codigo_hash=?', 'licencia_codigo_visible=?', 'licencia_codigo_confirmado=0', 'licencia_codigo_generado_en=?');
      valores.push(licencia.hash, licencia.visible, licencia.generadoEn);
    }
    valores.push(data.id);
    await run(`UPDATE negocios SET ${campos.join(', ')} WHERE id=?`, valores);

    if (cambioMembresia) {
      const permitidos = membresia ? modulosDeMembresia(membresia.modulos) : null;
      const usuarios = await all('SELECT id, modulos, rol FROM usuarios_negocio WHERE negocio_id = ?', [data.id]);
      for (const usuario of usuarios) {
        const nuevos = intersecarModulos(usuario.modulos, permitidos);
        if (nuevos.length) await run('UPDATE usuarios_negocio SET modulos = ? WHERE id = ?', [JSON.stringify(nuevos), usuario.id]);
      }
      await crearNotificacion('membresia', 'Membresía actualizada',
        (data.nombre_comercial || 'Negocio') + ' ahora usa la membresía ' + (membresia ? membresia.nombre : 'sin membresía') + '.');
      if (membresia && modulosDeMembresia(membresia.modulos).includes('sucursales')) {
        try { await asegurarSucursalPrincipal(Number(data.id)); } catch (e) { registrarEvento('error', 'sucursal_principal', { negocioId: data.id, error: e.message }); }
      }
    }

    let montoIngreso = 0;
    if (membresiaIngreso) {
      const precioMensual = Math.max(0, Number(membresiaIngreso.precio) || 0);
      montoIngreso = montoPorMembresia(precioMensual, mesesCobrados);
      await registrarIngreso({
        negocio_id: data.id,
        negocio_codigo: actual && actual.codigo,
        negocio_nombre: data.nombre_comercial || (actual && actual.nombre_comercial),
        membresia_id: membresiaIngreso.id,
        membresia_nombre: membresiaIngreso.nombre,
        concepto: (cambioMembresia ? 'Cambio de membresía' : 'Renovación de licencia') + ' - ' + (data.nombre_comercial || (actual && actual.nombre_comercial) || ('Negocio #' + data.id)) + ' (' + mesesCobrados + ' mes(es) x $' + precioMensual.toFixed(2) + ')',
        monto: montoIngreso,
        referencia: (actual && actual.codigo) + ' · ' + mesesCobrados + ' mes(es)'
      });
      await crearNotificacion('renovacion', 'Ingreso por membresía registrado',
        (data.nombre_comercial || (actual && actual.nombre_comercial) || ('Negocio #' + data.id)) + ' · ' + mesesCobrados + ' mes(es) de ' + membresiaIngreso.nombre + ' por $' + Math.round(montoIngreso));
    }
    programarRespaldoDiferido();
    return {
      success: true,
      ...(licencia ? { codigo_licencia: licencia.codigo } : {}),
      meses: mesesCobrados,
      monto: Number(montoIngreso) || 0
    };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('suspender-negocio', async (event, id) => {
  if (!sesionRootActiva) return respuestaSinPermiso();
  try {
    await run(`UPDATE negocios SET estado='SUSPENDIDO' WHERE id=?`, [id]);
    const activosPrevios = await all('SELECT id FROM usuarios_negocio WHERE negocio_id=? AND activo=1', [id]);
    await run('UPDATE usuarios_negocio SET activo=0 WHERE negocio_id=?', [id]);
    await run("INSERT OR REPLACE INTO config_sistema (clave, valor) VALUES (?, ?)", ['usuarios_suspendidos_' + id, JSON.stringify(activosPrevios.map((u) => u.id))]);
    const negocio = await get('SELECT nombre_comercial FROM negocios WHERE id = ?', [id]);
    await crearNotificacion('estado', 'Negocio suspendido', (negocio && negocio.nombre_comercial) || ('Negocio #' + id));
    programarRespaldoDiferido();
    return { success: true };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('eliminar-negocio', async (event, id) => {
  if (!sesionRootActiva) return respuestaSinPermiso();
  try {
    const negocioId = parseInt(id, 10);
    if (!negocioId) return { success: false, error: 'Negocio no válido' };
    const negocio = await get('SELECT id, codigo, nombre_comercial, licencia_codigo_hash FROM negocios WHERE id = ?', [negocioId]);
    if (!negocio) return { success: false, error: 'El negocio no existe' };

    let avisoNube = '';
    const pausa = await conSincronizacionPausada(async () => {
      await borrarDatosDelNegocio(negocioId);
      await run('DELETE FROM negocios WHERE id = ?', [negocioId]);
      if (firebaseSync && nubeDisponible()) {
        try {
          await firebaseSync.eliminarNegocio(negocio.codigo, negocio.licencia_codigo_hash);
        } catch (e) {
          avisoNube = ' No se pudo eliminar su copia en la nube: ' + e.message;
        }
      }
      return { success: true };
    });
    if (pausa && pausa.busy) return pausa;

    await crearNotificacion('negocio', 'Negocio eliminado', (negocio.nombre_comercial || negocio.codigo) + ' fue eliminado del sistema.');
    programarRespaldoDiferido(true);
    try { firebaseSync.notifyChange({ urgent: true }); } catch (_) {}
    return { success: true, aviso: avisoNube };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('activar-negocio', async (event, data) => {
  if (!sesionRootActiva) return respuestaSinPermiso();
  try {
    const hoy = new Date();
    const negocio = await get(`SELECT n.id, n.codigo, n.nombre_comercial, n.membresia_id, n.estado, m.nombre AS membresia_nombre, m.precio
                               FROM negocios n LEFT JOIN membresias m ON m.id = n.membresia_id WHERE n.id = ?`, [data.id]);
    const diasSolicitados = parseInt(data.dias, 10) || 30;
    const meses = data.meses !== undefined && data.meses !== '' ? Math.max(1, parseInt(data.meses, 10) || 1) : mesesPorDias(diasSolicitados);
    const dias = diasPorMeses(meses);
    const precioMensual = Math.max(0, Number(negocio && negocio.precio) || 0);
    const venc = new Date(hoy);
    venc.setDate(venc.getDate() + dias);
    const licencia = datosCodigoLicencia();
    await run(
      `UPDATE negocios SET estado='ACTIVO', fecha_activacion=?, fecha_vencimiento=?, dias_activacion=?, licencia_codigo_hash=?, licencia_codigo_visible=?, licencia_codigo_confirmado=0, licencia_codigo_generado_en=? WHERE id=?`,
      [hoy.toISOString().split('T')[0], venc.toISOString().split('T')[0], dias, licencia.hash, licencia.visible, licencia.generadoEn, data.id]
    );
    const guardados = await get('SELECT valor FROM config_sistema WHERE clave = ?', ['usuarios_suspendidos_' + data.id]);
    let idsSuspendidos = [];
    try { idsSuspendidos = JSON.parse((guardados && guardados.valor) || '[]'); } catch (_) { idsSuspendidos = []; }
    idsSuspendidos = (Array.isArray(idsSuspendidos) ? idsSuspendidos : []).map(Number).filter((n) => Number.isInteger(n) && n > 0);
    if (idsSuspendidos.length) {
      await run(`UPDATE usuarios_negocio SET activo=1 WHERE negocio_id=? AND id IN (${idsSuspendidos.map(() => '?').join(',')})`, [data.id, ...idsSuspendidos]);
      await run('DELETE FROM config_sistema WHERE clave = ?', ['usuarios_suspendidos_' + data.id]);
    } else if (String((negocio && negocio.estado) || '').toUpperCase() === 'SUSPENDIDO') {
      await run('UPDATE usuarios_negocio SET activo=1 WHERE negocio_id=?', [data.id]);
    }

    const monto = montoPorMembresia(precioMensual, meses);
    try {
      await registrarIngreso({
        negocio_id: data.id,
        negocio_codigo: negocio && negocio.codigo,
        negocio_nombre: negocio && negocio.nombre_comercial,
        membresia_id: negocio && negocio.membresia_id,
        membresia_nombre: negocio && negocio.membresia_nombre,
        concepto: 'Renovación de licencia - ' + ((negocio && negocio.nombre_comercial) || ('Negocio #' + data.id)) + ' (' + meses + ' mes(es) x $' + precioMensual.toFixed(2) + ')',
        monto,
        metodo: data.metodo_pago || 'efectivo',
        referencia: licencia.codigo + ' · ' + meses + ' mes(es)'
      });
      await crearNotificacion('renovacion', 'Licencia renovada',
        ((negocio && negocio.nombre_comercial) || ('Negocio #' + data.id)) + ' renovó su licencia por ' + dias + ' días. Nueva clave: ' + licencia.codigo);
    } catch (e) {
      console.error('No se pudo registrar el ingreso/aviso de renovación:', e.message);
    }

    programarRespaldoDiferido();
    return { success: true, fecha_vencimiento: venc.toISOString().split('T')[0], codigo_licencia: licencia.codigo, membresia_nombre: (negocio && negocio.membresia_nombre) || '', meses, monto: Number(monto) || 0 };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('generar-codigo-licencia', async (event, id) => {
  if (!sesionRootActiva) return respuestaSinPermiso();
  try {
    const negocioId = parseInt(id, 10);
    if (!negocioId) return { success: false, error: 'Negocio inválido' };
    const licencia = await renovarCodigoLicencia(negocioId);
    const negocio = await get('SELECT nombre_comercial FROM negocios WHERE id = ?', [negocioId]);
    await crearNotificacion('licencia', 'Nueva clave de activación',
      (negocio && negocio.nombre_comercial) + ' tiene una nueva clave: ' + licencia.codigo);
    programarRespaldoDiferido();
    return { success: true, codigo_licencia: licencia.codigo };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('cambiar-password-root', async (event, data = {}) => {
  if (!sesionRootActiva) return respuestaSinPermiso();
  try {
    const actual = String(data.actual || '');
    const nueva = String(data.nueva || '');
    if (nueva.length < 8) return { success: false, error: 'La nueva contraseña debe tener al menos 8 caracteres' };
    if (nueva === actual) return { success: false, error: 'La nueva contraseña debe ser diferente' };
    const root = await get(
      'SELECT id, password_hash FROM usuarios_root WHERE id=? AND activo=1',
      [Number(sesionActual.usuarioId)]
    );
    if (!root || !esHashBcrypt(root.password_hash) || !bcrypt.compareSync(actual, root.password_hash)) {
      return { success: false, error: 'La contraseña actual de ROOT no es correcta' };
    }
    await run('UPDATE usuarios_root SET password_hash=? WHERE id=?', [bcrypt.hashSync(nueva, 10), root.id]);
    programarRespaldoDiferido();
    return { success: true };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('onboarding-estado', async () => {
  if (!sesionRootActiva) return respuestaSinPermiso();
  try {
    const cfg = await obtenerConfigMap();
    return { success: true, done: cfg.onboarding_done === '1' };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('onboarding-finalizar', async () => {
  if (!sesionRootActiva) return respuestaSinPermiso();
  try {
    await guardarConfigValor('onboarding_done', '1');
    await run("UPDATE negocios SET estado='SUSPENDIDO' WHERE codigo IN ('NEG-LICOR001','NEG-LICOR002')");
    await run("UPDATE usuarios_negocio SET activo=0 WHERE negocio_id IN (SELECT id FROM negocios WHERE codigo IN ('NEG-LICOR001','NEG-LICOR002'))");
    programarRespaldoDiferido();
    return { success: true };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('crear-usuario-negocio', async (event, data = {}) => {
  if (!sesionRootActiva) return respuestaSinPermiso();
  try {
    const negocioId = parseInt(data.negocio_id, 10);
    const username = String(data.username || '').trim();
    const password = String(data.password || '');
    const nombre = String(data.nombre || '').trim();
    if (!negocioId) return { success: false, error: 'Selecciona un negocio' };
    if (username.length < 3) return { success: false, error: 'El usuario debe tener al menos 3 caracteres' };
    if (/\s/.test(username)) return { success: false, error: 'El usuario no puede tener espacios' };
    if (password.length < 4) return { success: false, error: 'La contraseña debe tener al menos 4 caracteres' };
    const negocio = await get('SELECT estado, membresia_id FROM negocios WHERE id = ?', [negocioId]);
    if (!negocio) return { success: false, error: 'El negocio no existe' };
    const repetido = await get('SELECT id FROM usuarios_negocio WHERE lower(username) = lower(?)', [username]);
    if (repetido) return { success: false, error: 'Ya existe un usuario con ese nombre' };
    const reservado = await get('SELECT id FROM usuarios_root WHERE lower(username) = lower(?)', [username]);
    if (reservado) return { success: false, error: 'Ese nombre de usuario está reservado para el administrador general' };
    const activo = negocio.estado === 'SUSPENDIDO' ? 0 : 1;
    const rol = data.rol === 'admin' ? 'admin' : 'cajero';
    const passwordMaestra = String(data.password_maestra || '');
    const permitidos = await modulosDeNegocio(negocioId);
    const modulosBase = data.modulos === undefined || data.modulos === null
      ? (rol === 'admin' ? MODULOS_IDS.slice() : MODULOS_CAJERO.slice())
      : data.modulos;
    const modulos = intersecarModulos(modulosBase, permitidos);
    if (!modulos.length) return { success: false, error: 'Seleccione al menos un módulo permitido por la membresía del negocio' };
    if (rol === 'admin' && !passwordMaestra) return { success: false, error: 'La clave maestra del administrador es obligatoria' };
    if (passwordMaestra && rol !== 'admin') return { success: false, error: 'La clave maestra solo se registra para administradores' };
    if (passwordMaestra && passwordMaestra.length < 8) return { success: false, error: 'La clave maestra debe tener al menos 8 caracteres' };
    const hash = bcrypt.hashSync(password, 10);
    const sucursalId = await resolverSucursalUsuario(negocioId, data.sucursal_id);
    const res = await run(
      `INSERT INTO usuarios_negocio (negocio_id, sucursal_id, username, password_hash, password_visible, nombre, rol, activo, modulos, password_maestra_hash, password_maestra_visible)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
      [
        negocioId, sucursalId, username, hash, cifrar(password), nombre || username, rol, activo, JSON.stringify(modulos),
        passwordMaestra ? bcrypt.hashSync(passwordMaestra, 10) : null,
        passwordMaestra ? cifrar(passwordMaestra) : null
      ]
    );
    await registrarAuditoria(negocioId, 'crear_usuario', 'usuario', res.lastID, 'Usuario ' + username + ' (' + rol + ')' + (passwordMaestra ? ' con clave maestra' : ''));
    programarRespaldoDiferido();
    return { success: true, id: res.lastID };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('get-usuarios-negocio', async (event, negocio_id) => {
  if (!sesionRootActiva) return [];
  try {
    const filas = await all(
      `SELECT u.id, u.username, u.nombre, u.rol, u.activo, u.created_at, u.password_visible, u.modulos, u.password_maestra_visible,
              u.sucursal_id, s.nombre AS sucursal_nombre
       FROM usuarios_negocio u LEFT JOIN sucursales s ON s.id = u.sucursal_id
       WHERE u.negocio_id=? ORDER BY u.username`,
      [negocio_id]
    );
    return filas.map((u) => {
      const fila = { id: u.id, username: u.username, nombre: u.nombre, rol: u.rol, activo: u.activo, created_at: u.created_at, modulos: normalizarModulos(u.modulos, u.rol), sucursal_id: u.sucursal_id || null, sucursal_nombre: u.sucursal_nombre || 'Sucursal Principal' };
      fila.password = sesionRootActiva ? descifrar(u.password_visible) : '';
      fila.password_disponible = !!(sesionRootActiva && fila.password);
      fila.password_maestra = sesionRootActiva ? descifrar(u.password_maestra_visible) : '';
      fila.password_maestra_disponible = !!(sesionRootActiva && fila.password_maestra);
      return fila;
    });
  } catch (e) {
    return [];
  }
});

ipcMain.handle('actualizar-usuario-negocio', async (event, data = {}) => {
  if (!sesionRootActiva) return respuestaSinPermiso();
  try {
    const id = parseInt(data.id, 10);
    const username = String(data.username || '').trim();
    const nombre = String(data.nombre || '').trim();
    const password = String(data.password || '');
    const passwordMaestra = String(data.password_maestra || '');
    const rol = data.rol === 'admin' ? 'admin' : (data.rol === 'cajero' ? 'cajero' : null);
    const activo = data.activo === undefined ? null : (Number(data.activo) === 0 ? 0 : 1);
    if (!id) return { success: false, error: 'Usuario no válido' };
    if (username.length < 3) return { success: false, error: 'El usuario debe tener al menos 3 caracteres' };
    if (/\s/.test(username)) return { success: false, error: 'El usuario no puede tener espacios' };
    if (password && password.length < 4) return { success: false, error: 'La contraseña debe tener al menos 4 caracteres' };
    if (passwordMaestra && passwordMaestra.length < 8) return { success: false, error: 'La clave maestra debe tener al menos 8 caracteres' };

    const actual = await get('SELECT id, negocio_id, rol, activo, password_maestra_hash, sucursal_id FROM usuarios_negocio WHERE id = ?', [id]);
    if (!actual) return { success: false, error: 'El usuario no existe' };

    const repetido = await get('SELECT id FROM usuarios_negocio WHERE lower(username) = lower(?) AND id <> ?', [username, id]);
    if (repetido) return { success: false, error: 'Ya existe otro usuario con ese nombre' };

    const reservado = await get('SELECT id FROM usuarios_root WHERE lower(username) = lower(?)', [username]);
    if (reservado) return { success: false, error: 'Ese nombre de usuario está reservado para el administrador general' };

    const nuevoRol = rol || actual.rol;
    const nuevoActivo = activo === null ? (Number(actual.activo) === 0 ? 0 : 1) : activo;
    if (passwordMaestra && nuevoRol !== 'admin') return { success: false, error: 'La clave maestra solo se registra para administradores' };
    if (actual.rol !== 'admin' && nuevoRol === 'admin' && !passwordMaestra && !esHashBcrypt(actual.password_maestra_hash)) {
      return { success: false, error: 'La clave maestra del administrador es obligatoria' };
    }

    const sucursalId = await resolverSucursalUsuario(actual.negocio_id, data.sucursal_id === undefined ? actual.sucursal_id : data.sucursal_id);
    const campos = ['username = ?', 'nombre = ?', 'rol = ?', 'activo = ?', 'sucursal_id = ?'];
    const params = [username, nombre || username, nuevoRol, nuevoActivo, sucursalId];
    if (password) {
      campos.push('password_hash = ?', 'password_visible = ?');
      params.push(bcrypt.hashSync(password, 10), cifrar(password));
    }
    if (passwordMaestra) {
      campos.push('password_maestra_hash = ?', 'password_maestra_visible = ?');
      params.push(bcrypt.hashSync(passwordMaestra, 10), cifrar(passwordMaestra));
    } else if (actual.rol === 'admin' && nuevoRol !== 'admin') {
      campos.push('password_maestra_hash = NULL', 'password_maestra_visible = NULL');
    }
    if (data.modulos !== undefined) {
      const permitidos = await modulosDeNegocio(actual.negocio_id);
      const modulos = intersecarModulos(data.modulos, permitidos);
      if (!modulos.length) return { success: false, error: 'Seleccione al menos un módulo permitido por la membresía del negocio' };
      campos.push('modulos = ?');
      params.push(JSON.stringify(modulos));
    }
    params.push(id);
    await run(`UPDATE usuarios_negocio SET ${campos.join(', ')} WHERE id = ?`, params);
    const detalle = ['Usuario ' + username];
    if (password) detalle.push('contraseña actualizada');
    if (passwordMaestra) detalle.push('clave maestra actualizada');
    if (nuevoRol !== actual.rol) detalle.push('rol ' + nuevoRol);
    if (nuevoActivo !== Number(actual.activo)) detalle.push(nuevoActivo ? 'activado' : 'desactivado');
    await registrarAuditoria(actual.negocio_id, 'editar_usuario', 'usuario', id, detalle.join(' · '));
    programarRespaldoDiferido();
    return { success: true, username, rol: nuevoRol, activo: nuevoActivo };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('eliminar-usuario-negocio', async (event, id) => {
  if (!sesionRootActiva) return respuestaSinPermiso();
  try {
    const usuarioId = parseInt(id, 10);
    if (!usuarioId) return { success: false, error: 'Usuario no válido' };
    const actual = await get('SELECT id, negocio_id, username, rol, activo FROM usuarios_negocio WHERE id = ?', [usuarioId]);
    if (!actual) return { success: false, error: 'El usuario no existe' };
    await run('DELETE FROM usuarios_negocio WHERE id = ?', [usuarioId]);
    await registrarAuditoria(actual.negocio_id, 'eliminar_usuario', 'usuario', usuarioId, 'Usuario ' + actual.username + ' eliminado por ROOT');
    programarRespaldoDiferido(true);
    return { success: true };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

function filtroIngresosSql(filtro = {}) {
  const condiciones = [];
  const params = [];
  if (filtro && filtro.negocio_id) { condiciones.push('negocio_id = ?'); params.push(filtro.negocio_id); }
  if (filtro && filtro.desde) { condiciones.push('date(fecha) >= date(?)'); params.push(filtro.desde); }
  if (filtro && filtro.hasta) { condiciones.push('date(fecha) <= date(?)'); params.push(filtro.hasta); }
  return { sql: condiciones.length ? ' WHERE ' + condiciones.join(' AND ') : '', params };
}

async function totalesIngresos(filtro = {}) {
  const { sql, params } = filtroIngresosSql(filtro);
  const fila = await get(
    `SELECT COUNT(*) AS cantidad,
            COALESCE(SUM(monto), 0) AS total,
            COALESCE(SUM(CASE WHEN substr(fecha,1,7) = strftime('%Y-%m','now') THEN monto ELSE 0 END), 0) AS mes
     FROM ingresos${sql}`,
    params
  );
  return {
    cantidad: Number(fila && fila.cantidad) || 0,
    total: Number(fila && fila.total) || 0,
    mes: Number(fila && fila.mes) || 0
  };
}

ipcMain.handle('get-stats-root', async () => {
  if (!sesionRootActiva) return { success: false, error: 'Solo ROOT puede consultar estas estadísticas.' };
  try {
    const [r1, r2, r3, rows, ingresos] = await Promise.all([
      get('SELECT COUNT(*) as total FROM negocios'),
      get("SELECT COUNT(*) as activos FROM negocios WHERE estado='ACTIVO'"),
      get("SELECT COUNT(*) as suspendidos FROM negocios WHERE estado='SUSPENDIDO'"),
      all('SELECT * FROM negocios'),
      totalesIngresos()
    ]);
    const hoy = new Date();
    let vencidos = 0, enmora = 0;
    (rows || []).forEach(n => {
      const venc = new Date(n.fecha_vencimiento + 'T23:59:59');
      const corte = new Date(venc); corte.setDate(corte.getDate() + (n.dias_mora || 0));
      if (hoy > corte) vencidos++;
      else if (hoy > venc) enmora++;
    });
    return {
      total: Number((r1 && r1.total) || 0),
      activos: Number((r2 && r2.activos) || 0),
      suspendidos: Number((r3 && r3.suspendidos) || 0),
      vencidos,
      enmora,
      ingresos: ingresos.total,
      ingresosMes: ingresos.mes
    };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('get-membresias', async () => {
  if (!sesionRootActiva) return [];
  try {
    const filas = await all('SELECT id, nombre, descripcion, precio, modulos, activa, max_sucursales, created_at FROM membresias ORDER BY activa DESC, id ASC');
    return filas.map((m) => ({ ...m, modulos: modulosDeMembresia(m.modulos) }));
  } catch (e) {
    return [];
  }
});

ipcMain.handle('crear-membresia', async (event, data = {}) => {
  if (!sesionRootActiva) return respuestaSinPermiso();
  try {
    const nombre = String(data.nombre || '').trim();
    if (!nombre) return { success: false, error: 'El nombre de la membresía es obligatorio' };
    const repetida = await get('SELECT id FROM membresias WHERE lower(nombre) = lower(?)', [nombre]);
    if (repetida) return { success: false, error: 'Ya existe una membresía con ese nombre' };
    const modulos = modulosDeMembresia(data.modulos);
    if (!modulos.length) return { success: false, error: 'Seleccione al menos un módulo' };
    const maxSucursales = data.max_sucursales === undefined || data.max_sucursales === ''
      ? (modulos.includes('sucursales') ? MAX_SUCURSALES_ADICIONALES : 0)
      : Math.max(0, parseInt(data.max_sucursales, 10) || 0);
    const res = await run(
      'INSERT INTO membresias (nombre, descripcion, precio, modulos, activa, max_sucursales) VALUES (?,?,?,?,?,?)',
      [nombre, String(data.descripcion || '').trim(), Math.round(Math.max(0, Number(data.precio) || 0)), JSON.stringify(modulos), data.activa === false ? 0 : 1, maxSucursales]
    );
    return { success: true, id: res.lastID };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('actualizar-membresia', async (event, data = {}) => {
  if (!sesionRootActiva) return respuestaSinPermiso();
  try {
    const id = parseInt(data.id, 10);
    const nombre = String(data.nombre || '').trim();
    if (!id) return { success: false, error: 'Membresía no válida' };
    if (!nombre) return { success: false, error: 'El nombre de la membresía es obligatorio' };
    const repetida = await get('SELECT id FROM membresias WHERE lower(nombre) = lower(?) AND id <> ?', [nombre, id]);
    if (repetida) return { success: false, error: 'Ya existe otra membresía con ese nombre' };
    const modulos = modulosDeMembresia(data.modulos);
    if (!modulos.length) return { success: false, error: 'Seleccione al menos un módulo' };
    const maxSucursales = data.max_sucursales === undefined || data.max_sucursales === ''
      ? (modulos.includes('sucursales') ? MAX_SUCURSALES_ADICIONALES : 0)
      : Math.max(0, parseInt(data.max_sucursales, 10) || 0);
    await run(
      'UPDATE membresias SET nombre=?, descripcion=?, precio=?, modulos=?, activa=?, max_sucursales=? WHERE id=?',
      [nombre, String(data.descripcion || '').trim(), Math.round(Math.max(0, Number(data.precio) || 0)), JSON.stringify(modulos), data.activa === false ? 0 : 1, maxSucursales, id]
    );
    const usos = await all('SELECT id, modulos FROM usuarios_negocio WHERE negocio_id IN (SELECT id FROM negocios WHERE membresia_id = ?)', [id]);
    for (const usuario of usos) {
      const permitidos = modulosDeMembresia(modulos);
      const nuevos = intersecarModulos(usuario.modulos, permitidos);
      if (nuevos.length) await run('UPDATE usuarios_negocio SET modulos = ? WHERE id = ?', [JSON.stringify(nuevos), usuario.id]);
    }
    return { success: true };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('eliminar-membresia', async (event, id) => {
  if (!sesionRootActiva) return respuestaSinPermiso();
  try {
    const membresiaId = parseInt(id, 10);
    if (!membresiaId) return { success: false, error: 'Membresía no válida' };
    const uso = await get('SELECT COUNT(*) AS n FROM negocios WHERE membresia_id = ?', [membresiaId]);
    if (Number(uso && uso.n)) return { success: false, error: 'No se puede eliminar: hay negocios asignados a esta membresía' };
    await run('DELETE FROM membresias WHERE id = ?', [membresiaId]);
    return { success: true };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('get-ingresos', async (event, filtro = {}) => {
  if (!sesionRootActiva) return [];
  try {
    const { sql, params } = filtroIngresosSql(filtro);
    return await all(`SELECT * FROM ingresos${sql} ORDER BY id DESC LIMIT 500`, params);
  } catch (e) {
    return [];
  }
});

ipcMain.handle('get-totales-ingresos', async (event, filtro = {}) => {
  if (!sesionRootActiva) return { total: 0, mes: 0, cantidad: 0 };
  try {
    return await totalesIngresos(filtro);
  } catch (e) {
    return { total: 0, mes: 0, cantidad: 0 };
  }
});

ipcMain.handle('crear-ingreso', async (event, data = {}) => {
  if (!sesionRootActiva) return respuestaSinPermiso();
  try {
    const monto = Math.round(Number(data.monto));
    if (!(monto > 0)) return { success: false, error: 'El monto debe ser un entero mayor a cero' };
    const concepto = String(data.concepto || '').trim();
    if (!concepto) return { success: false, error: 'El concepto es obligatorio' };
    const negocioId = parseInt(data.negocio_id, 10) || null;
    let negocio = null;
    if (negocioId) {
      negocio = await get('SELECT id, codigo, nombre_comercial, membresia_id FROM negocios WHERE id = ?', [negocioId]);
      if (!negocio) return { success: false, error: 'El negocio no existe' };
    }
    let membresia = null;
    if (negocio && negocio.membresia_id) membresia = await get('SELECT id, nombre FROM membresias WHERE id = ?', [negocio.membresia_id]);
    const id = await registrarIngreso({
      negocio_id: negocioId,
      negocio_codigo: negocio && negocio.codigo,
      negocio_nombre: negocio && negocio.nombre_comercial,
      membresia_id: membresia && membresia.id,
      membresia_nombre: membresia && membresia.nombre,
      concepto,
      monto,
      metodo: data.metodo || 'efectivo',
      referencia: data.referencia || null,
      fecha: data.fecha || fechaISO(new Date())
    });
    await crearNotificacion('ingreso', 'Ingreso registrado', concepto + ' · $' + Math.round(Number(monto) || 0));
    return { success: true, id };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('eliminar-ingreso', async (event, id) => {
  if (!sesionRootActiva) return respuestaSinPermiso();
  try {
    const ingresoId = parseInt(id, 10);
    if (!ingresoId) return { success: false, error: 'Ingreso no válido' };
    const ingreso = await get('SELECT concepto FROM ingresos WHERE id = ?', [ingresoId]);
    if (!ingreso) return { success: false, error: 'El ingreso no existe' };
    await run('DELETE FROM ingresos WHERE id = ?', [ingresoId]);
    await crearNotificacion('ingreso', 'Ingreso eliminado', ingreso.concepto);
    return { success: true };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('get-notificaciones', async () => {
  if (!sesionRootActiva) return [];
  try {
    return await all('SELECT * FROM notificaciones ORDER BY leida ASC, id DESC LIMIT 50');
  } catch (e) {
    return [];
  }
});

ipcMain.handle('marcar-notificacion-leida', async (event, id) => {
  if (!sesionRootActiva) return respuestaSinPermiso();
  try {
    await run('UPDATE notificaciones SET leida = 1 WHERE id = ?', [parseInt(id, 10)]);
    return { success: true };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('leer-todas-notificaciones', async () => {
  if (!sesionRootActiva) return respuestaSinPermiso();
  try {
    await run('UPDATE notificaciones SET leida = 1 WHERE leida = 0');
    return { success: true };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('limpiar-notificaciones', async () => {
  if (!sesionRootActiva) return respuestaSinPermiso();
  try {
    await run('DELETE FROM notificaciones WHERE leida = 1');
    return { success: true };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('get-config', () => {
  if (!sesionRootActiva) return { success: false, error: 'Solo ROOT puede consultar esta configuración.' };
  return new Promise((resolve) => {
    db.all(`SELECT * FROM config_sistema`, [], (err, rows) => {
      const cfg={}; (rows||[]).forEach(r=>cfg[r.clave]=r.valor);
      resolve(cfg);
    });
  });
});

ipcMain.handle('set-config', (event, data) => {
  if (!sesionRootActiva) return { success: false, error: 'Solo ROOT puede cambiar esta configuración.' };
  return new Promise((resolve) => {
    db.run(`INSERT OR REPLACE INTO config_sistema (clave, valor) VALUES (?,?)`, [data.clave, data.valor], function(err){
      if (!err) autorizarSistemaEnNube().finally(() => programarRespaldoDiferido());
      resolve({success: !err});
    });
  });
});

ipcMain.handle('get-iva-config', async () => {
  if (!sesionActual || !sesionActual.tipo) return [];
  try {
    return await obtenerIvaConfigLista();
  } catch (e) {
    return [];
  }
});

ipcMain.handle('add-iva', async (event, data = {}) => {
  if (sesionActual.tipo !== 'root') return { success: false, error: 'Solo el usuario ROOT puede administrar el IVA.' };
  try {
    const nombre = String(data.nombre || '').trim();
    if (!nombre) return { success: false, error: 'El nombre de la tasa de IVA es requerido.' };
    if (nombre.length > 60) return { success: false, error: 'El nombre no puede superar 60 caracteres.' };
    const porcentaje = Number(data.porcentaje);
    if (!Number.isFinite(porcentaje) || porcentaje < 0 || porcentaje > 100) {
      return { success: false, error: 'El porcentaje de IVA debe estar entre 0 y 100.' };
    }
    const lista = await obtenerIvaConfigLista();
    if (lista.some((r) => r.nombre.toLowerCase() === nombre.toLowerCase())) {
      return { success: false, error: 'Ya existe una tasa de IVA con ese nombre.' };
    }
    const id = 'iva-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6);
    lista.push({ id, nombre, porcentaje, activo: data.activo === 0 || data.activo === '0' || data.activo === false ? 0 : 1 });
    await guardarIvaConfigLista(lista);
    await autorizarSistemaEnNube();
    programarRespaldoDiferido();
    return { success: true, id };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('update-iva', async (event, data = {}) => {
  if (sesionActual.tipo !== 'root') return { success: false, error: 'Solo el usuario ROOT puede administrar el IVA.' };
  try {
    const id = String(data.id || '').trim();
    if (!id) return { success: false, error: 'Tasa de IVA no válida.' };
    const nombre = String(data.nombre || '').trim();
    if (!nombre) return { success: false, error: 'El nombre de la tasa de IVA es requerido.' };
    if (nombre.length > 60) return { success: false, error: 'El nombre no puede superar 60 caracteres.' };
    const porcentaje = Number(data.porcentaje);
    if (!Number.isFinite(porcentaje) || porcentaje < 0 || porcentaje > 100) {
      return { success: false, error: 'El porcentaje de IVA debe estar entre 0 y 100.' };
    }
    const lista = await obtenerIvaConfigLista();
    const actual = lista.find((r) => String(r.id) === id);
    if (!actual) return { success: false, error: 'La tasa de IVA no existe.' };
    if (lista.some((r) => String(r.id) !== id && r.nombre.toLowerCase() === nombre.toLowerCase())) {
      return { success: false, error: 'Ya existe una tasa de IVA con ese nombre.' };
    }
    actual.nombre = nombre;
    actual.porcentaje = porcentaje;
    if (data.activo !== undefined && data.activo !== null) {
      actual.activo = data.activo === 0 || data.activo === '0' || data.activo === false ? 0 : 1;
    }
    await guardarIvaConfigLista(lista);
    await run('UPDATE categorias SET iva_nombre = ?, iva_porcentaje = ? WHERE iva_config_id = ?', [actual.nombre, actual.porcentaje, id]);
    await autorizarSistemaEnNube();
    programarRespaldoDiferido();
    return { success: true };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('delete-iva', async (event, id) => {
  if (sesionActual.tipo !== 'root') return { success: false, error: 'Solo el usuario ROOT puede administrar el IVA.' };
  try {
    const ivaId = String(id || '').trim();
    if (!ivaId) return { success: false, error: 'Tasa de IVA no válida.' };
    const usos = await get('SELECT COUNT(*) AS c FROM categorias WHERE iva_config_id = ?', [ivaId]);
    if (usos && Number(usos.c) > 0) {
      return { success: false, error: 'Esta tasa está asignada a ' + usos.c + ' categoría(s). Reasígnalas antes de eliminarla.' };
    }
    const lista = await obtenerIvaConfigLista();
    const siguiente = lista.filter((r) => String(r.id) !== ivaId);
    if (siguiente.length === lista.length) return { success: false, error: 'La tasa de IVA no existe.' };
    if (!siguiente.length) return { success: false, error: 'Debe existir al menos una tasa de IVA registrada.' };
    await guardarIvaConfigLista(siguiente);
    await autorizarSistemaEnNube();
    programarRespaldoDiferido();
    return { success: true };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

// ---------- RESPALDOS AUTOMÁTICOS / GOOGLE DRIVE ----------
function respuestaSoloRootRespaldos() {
  return { success: false, error: 'Solo el usuario ROOT puede administrar respaldos.' };
}
function sesionPuedeRespaldos() {
  return sesionRootActiva && sesionActual.tipo === 'root';
}

ipcMain.handle('backup-status', () => {
  if (!sesionPuedeRespaldos()) return respuestaSoloRootRespaldos();
  return construirEstadoRespaldo();
});

ipcMain.handle('backup-now', () => {
  if (!sesionPuedeRespaldos()) return respuestaSoloRootRespaldos();
  return ejecutarRespaldo('manual');
});

ipcMain.handle('backup-choose-folder', async () => {
  if (!sesionPuedeRespaldos()) return respuestaSoloRootRespaldos();
  try {
    const resultado = await dialog.showOpenDialog({
      title: 'Seleccionar carpeta para los respaldos',
      buttonLabel: 'Usar esta carpeta',
      properties: ['openDirectory', 'createDirectory']
    });
    if (resultado.canceled || !resultado.filePaths.length) {
      return { success: false, canceled: true };
    }
    await guardarConfigValor('backup_folder', resultado.filePaths[0]);
    return { success: true, folder: resultado.filePaths[0], status: await construirEstadoRespaldo() };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('backup-set-config', async (event, data = {}) => {
  if (!sesionPuedeRespaldos()) return respuestaSoloRootRespaldos();
  try {
    if (data.enabled !== undefined) await guardarConfigValor('backup_enabled', data.enabled ? '1' : '0');
    if (data.interval !== undefined) await guardarConfigValor('backup_interval', Math.max(5, parseInt(data.interval, 10) || 60));
    if (data.keep !== undefined) await guardarConfigValor('backup_keep', Math.max(1, parseInt(data.keep, 10) || 30));
    if (data.folder !== undefined) await guardarConfigValor('backup_folder', data.folder || '');
    iniciarProgramadorRespaldos();
    return { success: true, status: await construirEstadoRespaldo() };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('backup-set-password', async (event, data = {}) => {
  try {
    if (!sesionRootActiva) return { success: false, error: 'Solo ROOT puede administrar el cifrado de respaldos.' };
    const resultado = await guardarPasswordRespaldo(data.password);
    if (!resultado.success) return resultado;
    return { success: true, encrypted: resultado.encrypted, status: await construirEstadoRespaldo() };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('backup-open-folder', async () => {
  if (!sesionPuedeRespaldos()) return respuestaSoloRootRespaldos();
  try {
    const estado = await construirEstadoRespaldo();
    await asegurarDir(estado.folder);
    const error = await shell.openPath(estado.folder);
    return { success: !error, error: error || null, folder: estado.folder };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('backup-inspect', async (event, data = {}) => {
  if (!sesionPuedeRespaldos()) return respuestaSoloRootRespaldos();
  try {
    let ruta = data && data.path;
    if (!ruta) {
      const resultado = await dialog.showOpenDialog({
        title: 'Seleccionar archivo de respaldo',
        buttonLabel: 'Inspeccionar respaldo',
        properties: ['openFile'],
        filters: [{ name: 'Respaldos LicorPOS', extensions: ['db'] }]
      });
      if (resultado.canceled || !resultado.filePaths.length) {
        return { success: false, canceled: true };
      }
      ruta = resultado.filePaths[0];
    }
    const info = await inspeccionarRespaldo(ruta, data && data.password);
    return info;
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('backup-verify', async (event, data = {}) => {
  if (!sesionPuedeRespaldos()) return respuestaSoloRootRespaldos();
  try {
    const cfg = await obtenerConfigMap();
    const resuelta = await resolverCarpetaRespaldo(cfg);
    const carpeta = resuelta.folder;
    if (!carpeta) return { success: false, error: 'Configura una carpeta de respaldos primero.' };
    let archivos = [];
    try {
      archivos = await listarArchivosRespaldoRec(carpeta);
    } catch (e) {
      return { success: false, error: 'No se pudo leer la carpeta de respaldos: ' + e.message };
    }
    if (!archivos.length) return { success: false, error: 'No hay respaldos en la carpeta configurada.' };
    const ultimo = archivos[0];
    if (!ultimo) return { success: false, error: 'No se pudo leer ningún respaldo.' };
    let preparado;
    try {
      preparado = await prepararArchivoRespaldo(ultimo.path, data && data.password);
    } catch (e) {
      return { success: false, requierePassword: !!e.requierePassword, archivo: ultimo.name, error: e.message };
    }
    try {
      const info = await inspeccionarRespaldo(preparado.ruta);
      const tablasCriticas = ['negocios', 'usuarios_negocio', 'productos', 'ventas', 'venta_detalle', 'compras', 'clientes', 'gastos', 'devoluciones', 'sucursales', 'bodegas', 'stock_bodega', 'transferencias'];
      const conteos = {};
      const conteosActuales = {};
      let integridadOk = false;
      if (info && info.type) {
        const ins = new sqlite3.Database(preparado.ruta, sqlite3.OPEN_READONLY);
        try {
          const integridad = await dbGet(ins, 'PRAGMA integrity_check');
          integridadOk = !!(integridad && integridad.integrity_check === 'ok');
          for (const tabla of tablasCriticas) {
            try {
              const fila = await dbGet(ins, `SELECT COUNT(*) AS c FROM ${tabla}`);
              conteos[tabla] = fila ? Number(fila.c) : 0;
            } catch (_) {
              conteos[tabla] = null;
            }
          }
        } finally {
          await dbCerrar(ins);
        }
        for (const tabla of tablasCriticas) {
          try {
            const fila = await get(`SELECT COUNT(*) AS c FROM ${tabla}`);
            conteosActuales[tabla] = fila ? Number(fila.c) : 0;
          } catch (_) {
            conteosActuales[tabla] = null;
          }
        }
      }
      const verificacion = verificarConteosRespaldo(conteos, conteosActuales, tablasCriticas);
      const sano = !!(info && info.success && info.type) && integridadOk;
      return {
        success: sano,
        archivo: ultimo.name,
        tipo: info ? info.type : null,
        negocio: info && info.business ? info.business : null,
        tamano: ultimo.size,
        fecha: new Date(ultimo.mtime).toISOString(),
        cifrado: !!preparado.temporal,
        integridad: integridadOk ? 'ok' : 'dañado',
        conteos,
        conteosActuales,
        verificacion,
        error: sano ? undefined : (integridadOk ? 'El respaldo más reciente no es válido.' : 'El respaldo está dañado (integrity_check falló).')
      };
    } finally {
      if (preparado.temporal) { try { await fsp.unlink(preparado.temporal); } catch (_) {} }
    }
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('backup-restore', async (event, data = {}) => {
  if (!sesionPuedeRespaldos() && !(sesionActual.tipo === 'negocio' && sesionActual.rol === 'admin')) {
    return { success: false, error: 'Solo ROOT o el administrador del negocio pueden restaurar respaldos.' };
  }
  const ruta = data && data.path;
  if (!ruta) return { success: false, error: 'Archivo no especificado' };
  if (backupState.running) {
    return { success: false, busy: true, error: 'Hay un respaldo en proceso. Intente de nuevo en unos segundos.' };
  }
  backupState.running = true;
  let preparado = null;
  try {
    try {
      preparado = await prepararArchivoRespaldo(ruta, data.password);
    } catch (e) {
      return { success: false, requierePassword: !!e.requierePassword, error: e.message };
    }
    const rutaEfectiva = preparado.ruta;
    const info = await inspeccionarRespaldo(rutaEfectiva);
    if (!info.type) throw new Error('El archivo seleccionado no es un respaldo válido de LicorPOS');
    if (info.type === 'sistema' && !sesionRootActiva) return { success: false, error: 'Solo ROOT puede restaurar un respaldo completo del sistema.' };
    if (info.type === 'negocio' && !sesionRootActiva) {
      const negocioSesion = sesionActual.tipo === 'negocio' && sesionActual.rol === 'admin'
        ? await get('SELECT codigo FROM negocios WHERE id = ?', [sesionActual.negocioId])
        : null;
      if (!negocioSesion || String(negocioSesion.codigo || '') !== String(info.business.codigo || '')) {
        return { success: false, error: 'Solo el administrador del negocio puede restaurar su respaldo.' };
      }
    }
    const safetyDir = path.join(app.getPath('userData'), 'restore_safety');
    await asegurarDir(safetyDir);
    const safety = path.join(safetyDir, 'licorpos_antes_de_restaurar_' + fileStamp() + '_' + Date.now().toString().slice(-4) + '.db');
    await snapshotBaseDatos(safety);
    // La sincronización se pausa durante la restauración: escribir o leer la
    // base mientras se reemplaza puede dejar la nube con un estado mezclado.
    const resultado = await conSincronizacionPausada(async () => {
      if (info.type === 'sistema') {
        await restaurarSistemaDesdeArchivo(rutaEfectiva);
        return { success: true, type: 'sistema', relaunch: true, safety };
      }
      const restaurado = await restaurarNegocioDesdeArchivo(rutaEfectiva, { preservarLicencia: !sesionRootActiva });
      await registrarAuditoria(restaurado.negocioId, 'restaurar_respaldo', 'negocio', restaurado.negocioId, 'Respaldo restaurado desde archivo local');
      await run("INSERT OR REPLACE INTO config_sistema (clave, valor) VALUES (?, '0')", ['fb_last_venta_' + restaurado.negocioId]);
      await run("INSERT OR REPLACE INTO config_sistema (clave, valor) VALUES (?, '0')", ['fb_last_auditoria_' + restaurado.negocioId]);
      programarRespaldoDiferido();
      return { success: true, type: 'negocio', safety, ...restaurado };
    });
    return resultado;
  } catch (e) {
    return { success: false, error: e.message };
  } finally {
    if (preparado && preparado.temporal) { try { await fsp.unlink(preparado.temporal); } catch (_) {} }
    backupState.running = false;
  }
});

// ---------- ACTUALIZACIONES REMOTAS ----------
function motorActualizaciones() {
  if (!actualizaciones) throw new Error('El sistema todavía se está iniciando. Intenta de nuevo en unos segundos.');
  return actualizaciones;
}

function sesionPuedeGestionarActualizaciones() {
  return !!sesionActual.tipo && (sesionRootActiva || sesionActual.rol === 'admin');
}

ipcMain.handle('update-status', () => {
  if (!sesionActual.tipo) return { version: app.getVersion(), feed: '', auto: true, ready: false };
  if (!actualizaciones) return { version: app.getVersion(), feed: '', auto: true, ready: false };
  return actualizaciones.estadoResumen();
});

ipcMain.handle('update-check', async () => {
  if (!sesionActual.tipo) return { ok: false, error: 'Inicia sesión para revisar actualizaciones.' };
  try { return await motorActualizaciones().buscar(); }
  catch (e) { return { ok: false, error: e.message }; }
});

ipcMain.handle('update-download', async () => {
  if (!sesionPuedeGestionarActualizaciones()) return { success: false, error: 'Solo ROOT o el administrador del negocio pueden descargar actualizaciones.' };
  try { return await motorActualizaciones().descargar(); }
  catch (e) { return { success: false, error: e.message }; }
});

ipcMain.handle('update-install', async () => {
  if (!sesionPuedeGestionarActualizaciones()) return { success: false, error: 'Solo ROOT o el administrador del negocio pueden instalar actualizaciones.' };
  try { return await motorActualizaciones().instalar(); }
  catch (e) { return { success: false, error: e.message }; }
});

ipcMain.handle('update-set-config', async (event, data = {}) => {
  if (!sesionRootActiva) return { success: false, error: 'Solo ROOT puede administrar actualizaciones.' };
  try {
    if (data.feed !== undefined) await guardarConfigValor('update_feed_url', String(data.feed || '').trim());
    if (actualizaciones && data.feed) actualizaciones.iniciarAutoRevision(1000);
    return { success: true, status: actualizaciones ? await actualizaciones.estadoResumen() : null };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('update-choose-folder', async () => {
  if (!sesionRootActiva) return { success: false, error: 'Solo ROOT puede administrar actualizaciones.' };
  try {
    const resultado = await dialog.showOpenDialog({
      title: 'Carpeta donde están latest.json y el instalador',
      buttonLabel: 'Usar esta carpeta',
      properties: ['openDirectory', 'createDirectory']
    });
    if (resultado.canceled || !resultado.filePaths.length) return { success: false, canceled: true };
    const carpeta = resultado.filePaths[0];
    const manifiesto = path.join(carpeta, 'latest.json');
    let tieneManifiesto = false;
    try { tieneManifiesto = fs.existsSync(manifiesto); } catch (_) {}
    await guardarConfigValor('update_feed_url', manifiesto);
    if (actualizaciones) actualizaciones.iniciarAutoRevision(1000);
    return { success: true, folder: carpeta, manifest: manifiesto, hasManifest: tieneManifiesto, status: actualizaciones ? await actualizaciones.estadoResumen() : null };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

async function carpetaPublicacionActualizaciones() {
  const cfg = await obtenerConfigMap();
  const feed = String(cfg.update_feed_url || '').trim();
  if (feed) {
    if (/^https?:\/\//i.test(feed)) {
      return { error: 'El origen actual es una dirección web. Configura una carpeta local o compartida para publicar desde ROOT.' };
    }
    const archivoFeed = /^file:\/\//i.test(feed) ? fileURLToPath(feed) : feed;
    const esArchivo = /\.json$/i.test(archivoFeed);
    const carpeta = esArchivo ? path.dirname(archivoFeed) : archivoFeed;
    return { folder: carpeta, manifest: esArchivo ? archivoFeed : path.join(carpeta, 'latest.json') };
  }
  const resultado = await dialog.showOpenDialog({
    title: 'Carpeta donde se publicarán latest.json y el instalador',
    buttonLabel: 'Usar esta carpeta',
    properties: ['openDirectory', 'createDirectory']
  });
  if (resultado.canceled || !resultado.filePaths.length) return { canceled: true };
  const carpeta = resultado.filePaths[0];
  const manifiesto = path.join(carpeta, 'latest.json');
  await guardarConfigValor('update_feed_url', manifiesto);
  return { folder: carpeta, manifest: manifiesto };
}

async function hashArchivo(ruta) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(ruta);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}

ipcMain.handle('update-publish-exe', async (event, data = {}) => {
  if (!sesionRootActiva) return { success: false, error: 'Solo ROOT puede publicar actualizaciones.' };
  try {
    const seleccion = await dialog.showOpenDialog({
      title: 'Seleccionar instalador nuevo',
      buttonLabel: 'Publicar instalador',
      filters: [
        { name: 'Instaladores LicorPOS', extensions: ['exe'] },
        { name: 'Todos los archivos', extensions: ['*'] }
      ],
      properties: ['openFile']
    });
    if (seleccion.canceled || !seleccion.filePaths.length) return { success: false, canceled: true };
    const origen = seleccion.filePaths[0];
    const nombre = path.basename(origen);
    const coincidencia = /^LicorPOS-Setup-(\d+(?:\.\d+)*(?:-[0-9A-Za-z.-]+)?)\.exe$/i.exec(nombre);
    if (!coincidencia) {
      return { success: false, error: 'El instalador debe llamarse LicorPOS-Setup-<version>.exe, por ejemplo LicorPOS-Setup-1.0.4.exe.' };
    }
    const version = coincidencia[1];
    if (compararVersiones(version, app.getVersion()) <= 0) {
      return { success: false, error: 'La versión del instalador (' + version + ') debe ser mayor a la instalada (' + app.getVersion() + ').' };
    }
    const destino = await carpetaPublicacionActualizaciones();
    if (destino.canceled) return { success: false, canceled: true };
    if (destino.error) return { success: false, error: destino.error };
    await fsp.mkdir(destino.folder, { recursive: true });
    const exePublicado = path.join(destino.folder, nombre);
    await fsp.copyFile(origen, exePublicado);
    const sha256 = await hashArchivo(exePublicado);
    const estadistica = await fsp.stat(exePublicado);
    const notas = String(data.notes || '').trim().slice(0, 4000);
    const manifiesto = {
      version,
      file: nombre,
      size: estadistica.size,
      sha256,
      release: new Date().toISOString(),
      notes: notas || 'Actualización obligatoria publicada desde el panel ROOT.',
      required: true
    };
    const rutaPrivada = process.env.LICORPOS_UPDATE_KEY || path.join(__dirname, 'build', 'update-private-key.pem');
    let privada;
    try {
      privada = await fsp.readFile(rutaPrivada, 'utf8');
    } catch (_) {
      return { success: false, error: 'No se encontró la clave privada para firmar actualizaciones: ' + rutaPrivada };
    }
    try {
      manifiesto.signature = firmarManifiesto(manifiesto, privada);
    } catch (e) {
      return { success: false, error: 'No se pudo firmar el manifiesto: ' + e.message };
    }
    const temporal = destino.manifest + '.tmp';
    await fsp.writeFile(temporal, JSON.stringify(manifiesto, null, 2), 'utf8');
    await fsp.rename(temporal, destino.manifest);
    if (actualizaciones) actualizaciones.iniciarAutoRevision(1000);
    return {
      success: true,
      version,
      file: nombre,
      folder: destino.folder,
      manifest: destino.manifest,
      status: actualizaciones ? await actualizaciones.estadoResumen() : null
    };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('update-open-folder', async () => {
  if (!sesionRootActiva) return { success: false, error: 'Solo ROOT puede administrar actualizaciones.' };
  try {
    const cfg = await obtenerConfigMap();
    const feed = String(cfg.update_feed_url || '');
    if (!feed) return { success: false, error: 'Todavía no has configurado la carpeta de actualizaciones.' };
    let destino;
    if (/^https?:\/\//i.test(feed)) return { success: false, error: 'El origen es una dirección de internet; ábrela en el navegador.' };
    if (/^file:\/\//i.test(feed)) destino = path.dirname(fileURLToPath(feed));
    else destino = path.dirname(feed);
    const error = await shell.openPath(destino);
    return { success: !error, error: error || null, folder: destino };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

async function obtenerConteosCriticos() {
  const tablas = ['negocios', 'productos', 'ventas', 'compras', 'devoluciones', 'sucursales', 'bodegas', 'stock_bodega', 'transferencias'];
  const conteos = {};
  for (const tabla of tablas) {
    try {
      const fila = await get('SELECT COUNT(*) AS c FROM ' + tabla);
      conteos[tabla] = Number(fila && fila.c) || 0;
    } catch (_) {
      conteos[tabla] = null;
    }
  }
  return conteos;
}

ipcMain.handle('healthcheck', async () => {
  if (!sesionRootActiva) return { success: false, error: 'Solo ROOT puede consultar el diagnóstico del sistema.' };
  return construirHealthcheck({
    version: app.getVersion(),
    archivoBaseDatos: dbPath,
    obtenerConteos: obtenerConteosCriticos,
    estadoRespaldo: () => construirEstadoRespaldo(),
    firebaseSync,
    actualizaciones,
    registro: registroEventos
  });
});

ipcMain.handle('logs-list', async (event, limite = 50) => {
  if (sesionActual.tipo !== 'root' && !esVistaRootActiva()) return [];
  try {
    const lineas = await registroEventos.listar(limite);
    return lineas.map((linea) => {
      try { return JSON.parse(linea); } catch (_) { return { nivel: 'info', evento: 'linea', detalles: { valor: linea.slice(0, 500) } }; }
    });
  } catch (e) {
    await registrarEvento('error', 'logs_list_error', { error: e.message });
    return [];
  }
});

ipcMain.handle('renderer-error', async (event, detalles = {}) => {
  await registrarEvento('error', 'renderer_error', detalles);
  return { success: true };
});

// ---------- BASE DE DATOS EN LA NUBE (FIREBASE) ----------
ipcMain.handle('firebase-status', () => {
  if (!sesionActual.tipo) return { configured: false, syncing: false, lastSync: null, lastError: null };
  return firebaseSync ? firebaseSync.status() : { configured: false, syncing: false, lastSync: null, lastError: null };
});

ipcMain.handle('firebase-set-credentials', async (event, datos = {}) => {
  if (!sesionRootActiva) return { success: false, error: 'Solo ROOT puede configurar la sincronización.' };
  const email = String(datos.email || '').trim();
  const password = String(datos.password || '');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { success: false, error: 'Correo de sincronización inválido.' };
  if (password.length < 8) return { success: false, error: 'La contraseña de sincronización debe tener al menos 8 caracteres.' };
  try {
    await guardarValorSeguro('sync_email', email);
    await guardarValorSeguro('sync_password', password);
    if (firebaseSync) {
      firebaseSync.loadConfig();
      try { await firebaseSync.syncNow('credenciales'); } catch (_) {}
    }
    return { success: true };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('firebase-sync-now', () => {
  if (!sesionActual.tipo) return { success: false, error: 'Inicia sesión para sincronizar.' };
  if (!firebaseSync) return { success: false, error: 'Firebase no está inicializado' };
  return firebaseSync.syncNow('manual');
});

ipcMain.handle('firebase-list-businesses', async () => {
  if (!sesionRootActiva) return { success: false, error: 'Solo ROOT puede consultar negocios en Firebase.' };
  if (!firebaseSync) return { success: false, error: 'Firebase no está inicializado' };
  try {
    const negocios = await firebaseSync.listBusinesses();
    negocios.sort((a, b) => String(a.nombre_comercial || a.key).localeCompare(String(b.nombre_comercial || b.key)));
    return { success: true, negocios };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('firebase-download-business', async (event, businessKey) => {
  if (!sesionRootActiva) return { success: false, error: 'Solo ROOT puede descargar respaldos de negocios.' };
  if (!firebaseSync) return { success: false, error: 'Firebase no está inicializado' };
  try {
    const data = await firebaseSync.fetchBusinessData(businessKey);
    const nombre = 'respaldo_nube_' + String(businessKey).replace(/[^a-zA-Z0-9._-]/g, '-') + '_' + fileStamp() + '.db';
    const guardado = await dialog.showSaveDialog({
      title: 'Guardar copia de seguridad de la nube',
      buttonLabel: 'Guardar respaldo',
      defaultPath: path.join(app.getPath('downloads'), nombre),
      filters: [{ name: 'Respaldo LicorPOS', extensions: ['db'] }]
    });
    if (guardado.canceled || !guardado.filePath) return { success: false, canceled: true };

    const parcial = guardado.filePath + '.part';
    try { await fsp.unlink(parcial); } catch (_) {}
    let counts;
    let password = '';
    try {
      counts = await crearRespaldoNubeEn(parcial, data);
      const cifrado = await respaldoCifradoConfigurado();
      password = cifrado ? await obtenerPasswordRespaldo() : '';
      if (cifrado && !password) {
        throw new Error('Los respaldos están configurados como cifrados, pero no se pudo recuperar la contraseña en este equipo. Vuelve a configurarla.');
      }
      if (password) {
        await cifrarArchivo(parcial, password, guardado.filePath);
      } else {
        await fsp.rename(parcial, guardado.filePath);
      }
    } finally {
      try { await fsp.unlink(parcial); } catch (_) {}
    }
    const info = await inspeccionarRespaldo(guardado.filePath, password);
    if (info.type !== 'negocio') throw new Error('El archivo generado no es un respaldo válido');
    shell.showItemInFolder(guardado.filePath);
    return { success: true, path: guardado.filePath, counts, negocio: data.business, encrypted: !!password };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('firebase-restore-business', async (event, businessKey) => {
  if (!sesionRootActiva) return { success: false, error: 'Solo ROOT puede restaurar negocios desde Firebase.' };
  if (!firebaseSync) return { success: false, error: 'Firebase no está inicializado' };
  if (backupState.running) {
    return { success: false, busy: true, error: 'Hay un respaldo en proceso. Intente de nuevo en unos segundos.' };
  }
  backupState.running = true;
  try {
    const restaurado = await conSincronizacionPausada(() => restaurarNegocioDesdeNube(businessKey));
    if (restaurado && restaurado.busy) return restaurado;
    await autorizarSincronizacionInicial();
    firebaseSync.notifyChange({ urgent: true, full: true });
    programarRespaldoDiferido();
    return {
      success: true,
      type: 'nube',
      safety: restaurado.safety,
      counts: restaurado.counts,
      negocio: restaurado.negocio,
      negocioId: restaurado.negocioId,
      codigo: restaurado.codigo,
      reemplazado: restaurado.reemplazado
    };
  } catch (e) {
    return { success: false, error: e.message };
  } finally {
    backupState.running = false;
  }
});

ipcMain.handle('firebase-restore-system', async () => {
  if (!sesionRootActiva) return { success: false, error: 'Solo el ROOT puede restaurar el sistema completo.' };
  if (!firebaseSync) return { success: false, error: 'Firebase no está inicializado' };
  if (backupState.running) {
    return { success: false, busy: true, error: 'Hay un respaldo en proceso. Intente de nuevo en unos segundos.' };
  }
  backupState.running = true;
  firebaseSync.stop();
  let sincronizarLuego = false;
  try {
    for (let i = 0; i < 30 && firebaseSync.status().syncing; i++) {
      await new Promise((r) => setTimeout(r, 500));
    }
    const resultado = await restaurarSistemaCompletoDesdeNube();
    sincronizarLuego = !!(resultado && resultado.success);
    return resultado;
  } catch (e) {
    return { success: false, error: e.message };
  } finally {
    firebaseSync.start();
    if (sincronizarLuego) firebaseSync.notifyChange({ urgent: true, full: true });
    backupState.running = false;
  }
});

// ---------- INVENTARIO Y PUNTO DE VENTA (POR NEGOCIO) ----------
ipcMain.handle('get-categorias', async (event, negocioId) => {
  if (!(await sesionPuedeModulo(negocioId, 'categorias', 'productos', 'venta'))) return [];
  try {
    return await all('SELECT * FROM categorias WHERE negocio_id = ? ORDER BY nombre', [negocioId]);
  } catch (e) {
    return [];
  }
});

ipcMain.handle('add-categoria', async (event, negocioId, data = {}) => {
  if (!(await sesionPuedeModulo(negocioId, 'categorias'))) return respuestaSinPermiso();
  try {
    const nombre = String(data.nombre || '').trim();
    if (!nombre) return { success: false, error: 'El nombre de la categoría es requerido' };
    if (nombre.length > 60) return { success: false, error: 'El nombre no puede superar 60 caracteres' };
    const duplicada = await get('SELECT id FROM categorias WHERE negocio_id = ? AND lower(nombre) = lower(?)', [negocioId, nombre]);
    if (duplicada) return { success: false, error: 'Ya existe una categoría con ese nombre' };
    const descripcion = String(data.descripcion || '').trim();
    const iva = await datosIvaCategoria(data);
    if (iva.error) return { success: false, error: iva.error };
    const res = await run(
      'INSERT INTO categorias (negocio_id, nombre, descripcion, iva_config_id, iva_nombre, iva_porcentaje) VALUES (?,?,?,?,?,?)',
      [negocioId, nombre, descripcion || null, iva.iva_config_id, iva.iva_nombre, iva.iva_porcentaje]
    );
    await registrarAuditoria(negocioId, 'crear_categoria', 'categoria', res.lastID, 'Categoría ' + nombre + (iva.iva_nombre ? ' · IVA: ' + iva.iva_nombre : ''));
    programarRespaldoDiferido();
    return { success: true, id: res.lastID };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('update-categoria', async (event, negocioId, data = {}) => {
  if (!(await sesionPuedeModulo(negocioId, 'categorias'))) return respuestaSinPermiso();
  try {
    const id = Number(data.id);
    if (!id) return { success: false, error: 'Categoría no válida' };
    const actual = await get('SELECT id, nombre, iva_config_id FROM categorias WHERE id = ? AND negocio_id = ?', [id, negocioId]);
    if (!actual) return { success: false, error: 'La categoría no existe' };
    const nombre = String(data.nombre || '').trim();
    if (!nombre) return { success: false, error: 'El nombre de la categoría es requerido' };
    if (nombre.length > 60) return { success: false, error: 'El nombre no puede superar 60 caracteres' };
    const duplicada = await get('SELECT id FROM categorias WHERE negocio_id = ? AND lower(nombre) = lower(?) AND id <> ?', [negocioId, nombre, id]);
    if (duplicada) return { success: false, error: 'Ya existe una categoría con ese nombre' };
    const descripcion = String(data.descripcion || '').trim();
    const iva = await datosIvaCategoria(data, actual.iva_config_id);
    if (iva.error) return { success: false, error: iva.error };
    await run(
      'UPDATE categorias SET nombre = ?, descripcion = ?, iva_config_id = ?, iva_nombre = ?, iva_porcentaje = ? WHERE id = ? AND negocio_id = ?',
      [nombre, descripcion || null, iva.iva_config_id, iva.iva_nombre, iva.iva_porcentaje, id, negocioId]
    );
    await registrarAuditoria(negocioId, 'editar_categoria', 'categoria', id, actual.nombre + ' → ' + nombre);
    programarRespaldoDiferido();
    return { success: true };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('delete-categoria', async (event, negocioId, id) => {
  if (!(await sesionPuedeModulo(negocioId, 'categorias'))) return respuestaSinPermiso();
  try {
    const categoriaId = Number(id);
    if (!categoriaId) return { success: false, error: 'Categoría no válida' };
    const actual = await get('SELECT id, nombre FROM categorias WHERE id = ? AND negocio_id = ?', [categoriaId, negocioId]);
    if (!actual) return { success: false, error: 'La categoría no existe' };
    await run('UPDATE productos SET categoria_id = NULL WHERE categoria_id = ? AND negocio_id = ?', [categoriaId, negocioId]);
    await run('DELETE FROM categorias WHERE id = ? AND negocio_id = ?', [categoriaId, negocioId]);
    await registrarAuditoria(negocioId, 'eliminar_categoria', 'categoria', categoriaId, 'Categoría ' + actual.nombre + ' eliminada');
    programarRespaldoDiferido();
    return { success: true };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('get-productos', async (event, negocioId) => {
  if (!(await sesionPuedeModulo(negocioId, 'productos', 'venta', 'compras'))) return [];
  try {
    const sucursalId = await sucursalDeSesion(negocioId);
    const filas = await all(
      `SELECT p.*, c.nombre AS categoria_nombre,
              c.iva_config_id AS iva_config_id,
              c.iva_nombre AS iva_nombre,
              COALESCE(c.iva_porcentaje, 0) AS iva_porcentaje,
              (SELECT MIN(l.fecha_vencimiento) FROM lotes l
               WHERE l.negocio_id = p.negocio_id AND l.producto_id = p.id
                 AND l.compra_id IS NULL AND l.lote = 'Inventario inicial') AS fecha_vencimiento,
              ROUND(p.precio_venta * (1 + COALESCE(c.iva_porcentaje, 0) / 100.0), 2) AS precio_final,
              ${sucursalId
                ? `(SELECT COALESCE(SUM(sb.cantidad), 0) FROM stock_bodega sb
                    JOIN bodegas b ON b.id = sb.bodega_id
                    WHERE b.sucursal_id = ? AND sb.producto_id = p.id)`
                : 'p.stock'} AS stock_sucursal
       FROM productos p
       LEFT JOIN categorias c ON c.id = p.categoria_id
       WHERE p.negocio_id = ? AND p.activo = 1
         ${sucursalId ? `AND EXISTS (SELECT 1 FROM stock_bodega sb3 JOIN bodegas b3 ON b3.id = sb3.bodega_id WHERE b3.sucursal_id = ? AND sb3.producto_id = p.id)` : ''}
       ORDER BY p.nombre`,
      sucursalId ? [sucursalId, negocioId, sucursalId] : [negocioId]
    );
    return filas.map((fila) => {
      fila.stock = Number(fila.stock_sucursal) || 0;
      delete fila.stock_sucursal;
      return fila;
    });
  } catch (e) {
    return [];
  }
});

function obtenerWorkerQuitarFondo() {
  if (productBackgroundWorker) return productBackgroundWorker;
  const worker = new Worker(path.join(__dirname, 'background-removal-worker.js'));
  productBackgroundWorker = worker;
  worker.on('message', (mensaje) => {
    const solicitud = productBackgroundRequests.get(mensaje && mensaje.id);
    if (!solicitud) return;
    clearTimeout(solicitud.timer);
    productBackgroundRequests.delete(mensaje.id);
    if (!mensaje.success) solicitud.reject(new Error(mensaje.error || 'No se pudo quitar el fondo.'));
    else solicitud.resolve({ success: true, width: mensaje.width, height: mensaje.height, data: new Uint8Array(mensaje.data) });
  });
  const fallarWorker = (error) => {
    if (productBackgroundWorker !== worker) return;
    productBackgroundWorker = null;
    for (const [id, solicitud] of productBackgroundRequests) {
      clearTimeout(solicitud.timer);
      solicitud.reject(error instanceof Error ? error : new Error(String(error)));
      productBackgroundRequests.delete(id);
    }
  };
  worker.on('error', fallarWorker);
  worker.on('exit', (code) => {
    if (productBackgroundWorker === worker) productBackgroundWorker = null;
    if (code !== 0) fallarWorker(new Error('El proceso de quitar fondo se cerró inesperadamente.'));
  });
  return worker;
}

function quitarFondoEnWorker(filePath) {
  const worker = obtenerWorkerQuitarFondo();
  const id = ++productBackgroundRequestId;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      productBackgroundRequests.delete(id);
      reject(new Error('El proceso de quitar fondo tardó demasiado.'));
    }, 120000);
    productBackgroundRequests.set(id, { resolve, reject, timer });
    worker.postMessage({ id, filePath, cacheDir: path.join(app.getPath('userData'), 'model-cache') });
  });
}

ipcMain.handle('quitar-fondo-imagen-producto', async (event, negocioId, dataUrl) => {
  if (!(await sesionPuedeModulo(negocioId, 'productos'))) return { success: false, error: 'No tienes permiso para editar productos.' };
  let temporal = null;
  try {
    const match = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ''));
    if (!match) return { success: false, error: 'El archivo de imagen no es válido.' };
    const buffer = Buffer.from(match[2], 'base64');
    if (!buffer.length || buffer.length > 9000000) return { success: false, error: 'La imagen debe pesar menos de 9 MB.' };
    temporal = path.join(app.getPath('temp'), 'licorpos-product-' + Date.now() + '-' + Math.random().toString(36).slice(2) + '.' + (match[1] === 'jpeg' ? 'jpg' : match[1]));
    await fsp.writeFile(temporal, buffer);
    return await quitarFondoEnWorker(temporal);
  } catch (e) {
    console.error('LicorPOS: error al quitar fondo de producto:', e.message);
    return { success: false, error: 'No se pudo quitar el fondo. Revisa la conexión a internet la primera vez y vuelve a intentarlo. ' + e.message };
  } finally {
    if (temporal) { try { await fsp.unlink(temporal); } catch (_) {} }
  }
});

async function normalizarProducto(negocioId, p, idExcluir) {
  const nombre = String((p && p.nombre) || '').trim();
  if (!nombre) return { error: 'El nombre del producto es requerido' };
  if (nombre.length > 120) return { error: 'El nombre no puede superar 120 caracteres' };
  const codigo = String((p && p.codigo) || '').trim();
  const fechaVencimiento = String((p && p.fecha_vencimiento) || '').trim();
  if (!idExcluir && !fechaVencimiento) return { error: 'La fecha de vencimiento es obligatoria para registrar un producto nuevo.' };
  if (fechaVencimiento && !fechaValidaISO(fechaVencimiento)) return { error: 'La fecha de vencimiento no es válida.' };
  if (fechaVencimiento && (!/^\d{4}-\d{2}-\d{2}$/.test(fechaVencimiento) || Number.isNaN(new Date(fechaVencimiento + 'T00:00:00').getTime()))) {
    return { error: 'La fecha de vencimiento no es válida.' };
  }
  if (codigo.length > 60) return { error: 'El código no puede superar 60 caracteres' };
  const numero = (valor, etiqueta, permitirCero) => {
    if (valor === '' || valor === null || valor === undefined) return 0;
    const n = Number(valor);
    if (!Number.isFinite(n) || n < 0 || (!permitirCero && n === 0)) return null;
    return n;
  };
  const precioCompra = numero(p.precio_compra, 'precio de compra', true);
  const precioVenta = numero(p.precio_venta, 'precio de venta', true);
  const stock = numero(p.stock, 'stock', true);
  const stockMinimo = p.stock_minimo === '' || p.stock_minimo === null || p.stock_minimo === undefined ? 5 : numero(p.stock_minimo, 'stock mínimo', true);
  if (precioCompra === null) return { error: 'El precio de compra debe ser un número mayor o igual a 0' };
  if (precioVenta === null) return { error: 'El precio de venta debe ser un número mayor o igual a 0' };
  if (stock === null) return { error: 'El stock debe ser un número mayor o igual a 0' };
  if (stockMinimo === null) return { error: 'El stock mínimo debe ser un número mayor o igual a 0' };
  const categoriaId = p.categoria_id ? Number(p.categoria_id) : null;
  if (categoriaId) {
    const cat = await get('SELECT id FROM categorias WHERE id = ? AND negocio_id = ?', [categoriaId, negocioId]);
    if (!cat) return { error: 'La categoría seleccionada no existe' };
  }
  if (codigo) {
    const duplicado = await get(
      'SELECT id FROM productos WHERE negocio_id = ? AND lower(codigo) = lower(?) AND activo = 1' + (idExcluir ? ' AND id <> ?' : ''),
      idExcluir ? [negocioId, codigo, idExcluir] : [negocioId, codigo]
    );
    if (duplicado) return { error: 'Ya existe un producto con el código ' + codigo };
  }
  const imagen = String((p && p.imagen) || '');
  if (imagen && (!/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(imagen) || imagen.length > 750000)) {
    return { error: 'La imagen PNG es demasiado pesada. Vuelve a elegir una imagen más pequeña.' };
  }
  return {
    datos: {
      codigo: codigo || null,
      nombre,
      categoria_id: categoriaId,
      precio_compra: precioCompra,
      precio_venta: precioVenta,
      stock,
      stock_minimo: stockMinimo,
      fecha_vencimiento: fechaVencimiento || null,
      imagen: imagen || null
    }
  };
}

ipcMain.handle('actualizar-imagen-producto', async (event, negocioId, data = {}) => {
  if (!(await sesionPuedeModulo(negocioId, 'productos'))) return respuestaSinPermiso();
  try {
    const id = Number(data.id);
    const imagen = String(data.imagen || '');
    if (!id || !/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(imagen) || imagen.length > 750000) {
      return { success: false, error: 'La imagen procesada no es válida o supera el tamaño permitido.' };
    }
    const actual = await get('SELECT id FROM productos WHERE id = ? AND negocio_id = ? AND activo = 1', [id, negocioId]);
    if (!actual) return { success: false, error: 'El producto ya no está disponible para actualizar su imagen.' };
    await run('UPDATE productos SET imagen = ? WHERE id = ? AND negocio_id = ? AND activo = 1', [imagen, id, negocioId]);
    programarRespaldoDiferido();
    return { success: true };
  } catch (e) { return { success: false, error: e.message }; }
});

ipcMain.handle('add-producto', async (event, negocioId, p = {}) => {
  if (!(await sesionPuedeModulo(negocioId, 'productos'))) return respuestaSinPermiso();
  try {
    const norm = await normalizarProducto(negocioId, p, null);
    if (norm.error) return { success: false, error: norm.error };
    const d = norm.datos;
    const bodegaId = await bodegaPrincipalSucursal(negocioId, await sucursalDeSesion(negocioId));
    await run('BEGIN IMMEDIATE');
    let res;
    try {
      res = await run(
        `INSERT INTO productos (negocio_id, codigo, nombre, categoria_id, precio_compra, precio_venta, stock, stock_minimo, imagen)
         VALUES (?,?,?,?,?,?,?,?,?)`,
        [negocioId, d.codigo, d.nombre, d.categoria_id, d.precio_compra, d.precio_venta, d.stock, d.stock_minimo, d.imagen]
      );
      await run(
        'INSERT INTO lotes (negocio_id, producto_id, producto_nombre, compra_id, lote, cantidad, cantidad_inicial, fecha_vencimiento) VALUES (?,?,?,NULL,?,?,?,?)',
        [negocioId, res.lastID, d.nombre, 'Inventario inicial', d.stock, d.stock, d.fecha_vencimiento]
      );
      if (bodegaId) {
        await run('INSERT OR IGNORE INTO stock_bodega (negocio_id, bodega_id, producto_id, cantidad) VALUES (?,?,?,0)', [negocioId, bodegaId, res.lastID]);
        if (Number(d.stock) > 0) {
          await run('UPDATE stock_bodega SET cantidad = cantidad + ? WHERE bodega_id = ? AND producto_id = ?', [d.stock, bodegaId, res.lastID]);
        }
      }
      await run('COMMIT');
    } catch (error) {
      try { await run('ROLLBACK'); } catch (_) {}
      throw error;
    }
    await registrarAuditoria(negocioId, 'crear_producto', 'producto', res.lastID, d.nombre);
    programarRespaldoDiferido();
    return { success: true, id: res.lastID };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('update-producto', async (event, negocioId, p = {}) => {
  if (!(await sesionPuedeModulo(negocioId, 'productos'))) return respuestaSinPermiso();
  try {
    const id = Number(p.id);
    if (!id) return { success: false, error: 'Producto no válido' };
    const actual = await get('SELECT id, nombre, stock FROM productos WHERE id = ? AND negocio_id = ? AND activo = 1', [id, negocioId]);
    if (!actual) return { success: false, error: 'El producto no existe' };
    const norm = await normalizarProducto(negocioId, p, id);
    if (norm.error) return { success: false, error: norm.error };
    const d = norm.datos;
    const sucursalSesion = await sucursalDeSesion(negocioId);
    const bodegaId = await bodegaPrincipalSucursal(negocioId, sucursalSesion);
    let stockGlobal = Number(d.stock) || 0;
    if (bodegaId) {
      // El formulario muestra el stock de TODAS las bodegas de la sucursal:
      // se resta el total anterior, no solo el de la primera bodega.
      const enSucursal = await get(
        `SELECT COALESCE(SUM(sb.cantidad), 0) AS total FROM stock_bodega sb
         JOIN bodegas b ON b.id = sb.bodega_id
         WHERE b.negocio_id = ? AND b.sucursal_id = ? AND sb.producto_id = ?`,
        [negocioId, sucursalSesion, id]
      );
      const anteriorSucursal = Number(enSucursal && enSucursal.total) || 0;
      stockGlobal = Math.max(0, Number(actual.stock || 0) + (Number(d.stock) || 0) - anteriorSucursal);
    }
    await run('BEGIN IMMEDIATE');
    try {
      await run(
        `UPDATE productos
         SET codigo = ?, nombre = ?, categoria_id = ?, precio_compra = ?, precio_venta = ?, stock = ?, stock_minimo = ?, imagen = ?
         WHERE id = ? AND negocio_id = ?`,
        [d.codigo, d.nombre, d.categoria_id, d.precio_compra, d.precio_venta, stockGlobal, d.stock_minimo, d.imagen, id, negocioId]
      );
      if (bodegaId) {
        await run('INSERT OR IGNORE INTO stock_bodega (negocio_id, bodega_id, producto_id, cantidad) VALUES (?,?,?,0)', [negocioId, bodegaId, id]);
        await run('UPDATE stock_bodega SET cantidad = ? WHERE bodega_id = ? AND producto_id = ?', [Math.max(0, Number(d.stock) || 0), bodegaId, id]);
      }
      if (d.fecha_vencimiento) {
        const loteInicial = await get('SELECT id FROM lotes WHERE negocio_id = ? AND producto_id = ? AND compra_id IS NULL AND lote = ? ORDER BY id LIMIT 1', [negocioId, id, 'Inventario inicial']);
        if (loteInicial) {
          await run('UPDATE lotes SET fecha_vencimiento = ?, producto_nombre = ? WHERE id = ? AND negocio_id = ?', [d.fecha_vencimiento, d.nombre, loteInicial.id, negocioId]);
        }
      }
      await run('COMMIT');
    } catch (e) {
      try { await run('ROLLBACK'); } catch (_) {}
      throw e;
    }
    await registrarAuditoria(negocioId, 'editar_producto', 'producto', id, actual.nombre + ' → ' + d.nombre);
    programarRespaldoDiferido();
    return { success: true };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('delete-producto', async (event, negocioId, id) => {
  if (!(await sesionPuedeModulo(negocioId, 'productos'))) return respuestaSinPermiso();
  try {
    const productoId = Number(id);
    if (!productoId) return { success: false, error: 'Producto no válido' };
    const actual = await get('SELECT id, nombre FROM productos WHERE id = ? AND negocio_id = ? AND activo = 1', [productoId, negocioId]);
    if (!actual) return { success: false, error: 'El producto no existe o ya fue eliminado' };
    await run('UPDATE productos SET activo = 0 WHERE id = ? AND negocio_id = ?', [productoId, negocioId]);
    await registrarAuditoria(negocioId, 'eliminar_producto', 'producto', productoId, actual.nombre + ' eliminado');
    programarRespaldoDiferido();
    return { success: true };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('get-usuarios', async (event, negocioId) => {
  if (!sesionEsAdminNegocio(negocioId)) return [];
  try {
    const visibles = await idsSucursalesVisibles(negocioId, { todasSiPrincipal: true });
    const principal = await sucursalPrincipalId(negocioId);
    let filas = await all(`SELECT u.id, u.username, u.nombre, u.rol, u.activo, u.created_at, u.modulos, u.password_visible, u.sucursal_id, s.nombre AS sucursal_nombre
                           FROM usuarios_negocio u LEFT JOIN sucursales s ON s.id = u.sucursal_id
                           WHERE u.negocio_id = ? ORDER BY u.username`, [negocioId]);
    if (visibles) filas = filas.filter((u) => visibles.includes(Number(u.sucursal_id) || principal));
    return filas.map((u) => {
      const fila = {
        id: u.id,
        username: u.username,
        nombre: u.nombre,
        rol: u.rol,
        activo: Number(u.activo) === 0 ? 0 : 1,
        created_at: u.created_at,
        modulos: normalizarModulos(u.modulos, u.rol),
        sucursal_id: u.sucursal_id || null,
        sucursal_nombre: u.sucursal_nombre || 'Sucursal Principal'
      };
      fila.password = descifrar(u.password_visible) || '';
      fila.password_disponible = !!fila.password;
      return fila;
    });
  } catch (e) {
    return [];
  }
});

ipcMain.handle('add-usuario', async (event, negocioId, data) => {
  if (!(await sesionEsAdminNegocio(negocioId))) return respuestaSinPermiso();
  try {
    const username = String((data && data.username) || '').trim();
    const password = String((data && data.password) || '');
    const rol = data && data.rol === 'admin' ? 'admin' : 'cajero';
    if (username.length < 3) return { success: false, error: 'El usuario debe tener al menos 3 caracteres' };
    if (/\s/.test(username)) return { success: false, error: 'El usuario no puede tener espacios' };
    if (password.length < 4) return { success: false, error: 'La contraseña debe tener al menos 4 caracteres' };
    const repetido = await get('SELECT id FROM usuarios_negocio WHERE lower(username) = lower(?)', [username]);
    if (repetido) return { success: false, error: 'Ya existe un usuario con ese nombre' };
    const reservado = await get('SELECT id FROM usuarios_root WHERE lower(username) = lower(?)', [username]);
    if (reservado) return { success: false, error: 'Ese nombre de usuario está reservado para el administrador general' };
    const permitidos = await modulosDeSesion(negocioId);
    const modulos = rol === 'admin'
      ? permitidos
      : intersecarModulos(normalizarModulos(data && data.modulos, 'cajero'), permitidos);
    if (!modulos.length) return { success: false, error: 'Seleccione al menos un módulo para el usuario' };
    const principal = await sucursalPrincipalId(negocioId);
    const sucursalId = data && data.sucursal_id !== undefined && data.sucursal_id !== ''
      ? Number(data.sucursal_id)
      : (await sucursalDeSesion(negocioId) || principal);
    if (sucursalId) {
      const sucursal = await get('SELECT id FROM sucursales WHERE id = ? AND negocio_id = ? AND activa = 1', [sucursalId, negocioId]);
      if (!sucursal) return { success: false, error: 'La sucursal seleccionada no existe o está inactiva.' };
      if (!(await puedeVerSucursal(negocioId, sucursalId))) {
        return { success: false, error: 'Solo puedes registrar usuarios en tu propia sucursal.' };
      }
    }
    const hash = bcrypt.hashSync(password, 10);
    const activo = data && Number(data.activo) === 0 ? 0 : 1;
    const res = await run(
      'INSERT INTO usuarios_negocio (negocio_id, sucursal_id, username, password_hash, password_visible, nombre, rol, activo, modulos) VALUES (?,?,?,?,?,?,?,?,?)',
      [negocioId, sucursalId || null, username, hash, cifrar(password), data.nombre || username, rol, activo, JSON.stringify(modulos)]
    );
    await registrarAuditoria(negocioId, 'crear_usuario', 'usuario', res.lastID, 'Usuario ' + username + ' (' + rol + ')');
    programarRespaldoDiferido();
    return { success: true, id: res.lastID, modulos };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('actualizar-usuario', async (event, negocioId, data = {}) => {
  if (!(await sesionEsAdminNegocio(negocioId))) return respuestaSinPermiso();
  try {
    const id = parseInt(data.id, 10);
    const username = String(data.username || '').trim();
    const nombre = String(data.nombre || '').trim();
    const password = String(data.password || '');
    if (!id) return { success: false, error: 'Usuario no válido' };
    if (username.length < 3) return { success: false, error: 'El usuario debe tener al menos 3 caracteres' };
    if (/\s/.test(username)) return { success: false, error: 'El usuario no puede tener espacios' };
    if (password && password.length < 4) return { success: false, error: 'La contraseña debe tener al menos 4 caracteres' };

    const actual = await get('SELECT * FROM usuarios_negocio WHERE id = ? AND negocio_id = ?', [id, negocioId]);
    if (!actual) return { success: false, error: 'El usuario no existe en este negocio' };
    // Si el formulario no envía rol/activo, se conserva lo que ya tiene el usuario:
    // antes un payload parcial lo degradaba a cajero y lo reactivaba.
    const rol = data.rol === undefined || data.rol === null || data.rol === ''
      ? actual.rol
      : (data.rol === 'admin' ? 'admin' : 'cajero');
    const activo = data.activo === undefined || data.activo === null || data.activo === ''
      ? Number(actual.activo)
      : (Number(data.activo) === 0 ? 0 : 1);
    if (!(await puedeVerSucursal(negocioId, actual.sucursal_id))) {
      return { success: false, error: 'Solo puedes administrar usuarios de tu propia sucursal.' };
    }
    const esMismoUsuario = Number(sesionActual.usuarioId) === Number(id);
    if (esMismoUsuario && activo === 0) {
      return { success: false, error: 'No puedes desactivar tu propio usuario mientras tienes la sesión abierta.' };
    }
    if (esMismoUsuario && actual.rol === 'admin' && rol !== 'admin') {
      return { success: false, error: 'No puedes quitarte a ti mismo el rol de administrador.' };
    }

    const repetido = await get('SELECT id FROM usuarios_negocio WHERE lower(username) = lower(?) AND id <> ?', [username, id]);
    if (repetido) return { success: false, error: 'Ya existe otro usuario con ese nombre' };
    const reservado = await get('SELECT id FROM usuarios_root WHERE lower(username) = lower(?)', [username]);
    if (reservado) return { success: false, error: 'Ese nombre está reservado para el administrador general' };

    if (actual.rol === 'admin' && Number(actual.activo) !== 0 && (rol !== 'admin' || activo === 0)) {
      const otros = await get(
        `SELECT COUNT(*) AS c FROM usuarios_negocio
         WHERE negocio_id = ? AND rol = 'admin' AND activo = 1 AND id <> ?`,
        [negocioId, id]
      );
      if (!otros || Number(otros.c) === 0) {
        return { success: false, error: 'Debe quedar al menos un administrador activo. Crea otro administrador antes de cambiar este usuario.' };
      }
    }

    const principal = await sucursalPrincipalId(negocioId);
    const sucursalId = data.sucursal_id !== undefined && data.sucursal_id !== '' ? Number(data.sucursal_id) : (await sucursalDeSesion(negocioId) || principal);
    if (sucursalId) {
      const sucursal = await get('SELECT id FROM sucursales WHERE id = ? AND negocio_id = ? AND activa = 1', [sucursalId, negocioId]);
      if (!sucursal) return { success: false, error: 'La sucursal seleccionada no existe o está inactiva.' };
      if (!(await puedeVerSucursal(negocioId, sucursalId))) {
        return { success: false, error: 'Solo puedes mover usuarios dentro de tu propia sucursal.' };
      }
    }
    const campos = ['username = ?', 'nombre = ?', 'rol = ?', 'activo = ?', 'sucursal_id = ?'];
    const params = [username, nombre || username, rol, activo, sucursalId || null];
    if (password) {
      campos.push('password_hash = ?', 'password_visible = ?');
      params.push(bcrypt.hashSync(password, 10), cifrar(password));
    }
    if (rol === 'admin' && actual.rol !== 'admin') {
      campos.push('modulos = ?');
      params.push(JSON.stringify(await modulosDeSesion(negocioId)));
    } else if (rol !== 'admin' && (Array.isArray(data.modulos) || actual.rol === 'admin')) {
      // Al degradar de admin (o si se envían módulos) se recorta a lo permitido,
      // para que no conserve los módulos completos del rol administrador.
      const solicitados = Array.isArray(data.modulos) ? data.modulos : actual.modulos;
      const modulos = intersecarModulos(normalizarModulos(solicitados, rol), await modulosDeSesion(negocioId));
      if (!modulos.length) return { success: false, error: 'Seleccione al menos un módulo para el usuario' };
      campos.push('modulos = ?');
      params.push(JSON.stringify(modulos));
    }
    params.push(id, negocioId);
    await run(`UPDATE usuarios_negocio SET ${campos.join(', ')} WHERE id = ? AND negocio_id = ?`, params);
    const detalle = ['Usuario ' + username];
    if (password) detalle.push('contraseña actualizada');
    if (rol !== actual.rol) detalle.push('rol ' + rol);
    if (activo !== Number(actual.activo)) detalle.push(activo ? 'activado' : 'desactivado');
    await registrarAuditoria(negocioId, 'editar_usuario', 'usuario', id, detalle.join(' · '));
    programarRespaldoDiferido();
    return { success: true };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('eliminar-usuario', async (event, negocioId, id) => {
  if (!(await sesionEsAdminNegocio(negocioId))) return respuestaSinPermiso();
  try {
    const usuarioId = parseInt(id, 10);
    if (!usuarioId) return { success: false, error: 'Usuario no válido' };
    if (Number(sesionActual.usuarioId) === usuarioId) {
      return { success: false, error: 'No puedes eliminar tu propio usuario.' };
    }
    const actual = await get('SELECT id, username, rol, activo, sucursal_id FROM usuarios_negocio WHERE id = ? AND negocio_id = ?', [usuarioId, negocioId]);
    if (!actual) return { success: false, error: 'El usuario no existe en este negocio' };
    if (!(await puedeVerSucursal(negocioId, actual.sucursal_id))) {
      return { success: false, error: 'Solo puedes eliminar usuarios de tu propia sucursal.' };
    }
    if (actual.rol === 'admin' && Number(actual.activo) !== 0) {
      const otros = await get(
        `SELECT COUNT(*) AS c FROM usuarios_negocio
         WHERE negocio_id = ? AND rol = 'admin' AND activo = 1 AND id <> ?`,
        [negocioId, usuarioId]
      );
      if (!otros || Number(otros.c) === 0) {
        return { success: false, error: 'No puedes eliminar al último administrador activo. Crea otro administrador primero.' };
      }
    }
    await run('DELETE FROM usuarios_negocio WHERE id = ? AND negocio_id = ?', [usuarioId, negocioId]);
    await registrarAuditoria(negocioId, 'eliminar_usuario', 'usuario', usuarioId, 'Usuario ' + actual.username + ' eliminado');
    programarRespaldoDiferido(true);
    return { success: true };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('actualizar-modulos-usuario', async (event, negocioId, data = {}) => {
  if (!(await sesionEsAdminNegocio(negocioId))) return respuestaSinPermiso();
  try {
    const id = parseInt(data.id, 10);
    const usuario = await get('SELECT id, rol, sucursal_id FROM usuarios_negocio WHERE id = ? AND negocio_id = ?', [id, negocioId]);
    if (!usuario) return { success: false, error: 'El usuario no existe en este negocio' };
    if (!(await puedeVerSucursal(negocioId, usuario.sucursal_id))) {
      return { success: false, error: 'Solo puedes administrar usuarios de tu propia sucursal.' };
    }
    if (usuario.rol === 'admin') return { success: false, error: 'Los módulos de los administradores los configura el usuario ROOT' };
    const modulos = intersecarModulos(normalizarModulos(data.modulos, 'cajero'), await modulosDeSesion(negocioId));
    if (!modulos.length) return { success: false, error: 'Seleccione al menos un módulo' };
    await run('UPDATE usuarios_negocio SET modulos = ? WHERE id = ? AND negocio_id = ?', [JSON.stringify(modulos), id, negocioId]);
    programarRespaldoDiferido();
    return { success: true, modulos };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

async function resolverMeseroMesa(negocioId, data = {}) {
  const meseroId = Number(data.mesero_id) || null;
  if (meseroId) {
    const mesero = await get(
      'SELECT id, nombre FROM meseros WHERE id = ? AND negocio_id = ? AND activo = 1',
      [meseroId, negocioId]
    );
    if (!mesero) throw new Error('El mesero seleccionado no existe o fue eliminado');
    return mesero;
  }
  const nombre = String(data.mesero || '').trim();
  if (!nombre) return { id: null, nombre: null };
  const mesero = await get(
    'SELECT id, nombre FROM meseros WHERE negocio_id = ? AND lower(nombre) = lower(?) AND activo = 1',
    [negocioId, nombre]
  );
  return mesero || { id: null, nombre };
}

ipcMain.handle('get-meseros', async (event, negocioId) => {
  if (!sesionPermiteNegocio(negocioId)) return [];
  try {
    const visibles = await idsSucursalesVisibles(negocioId);
    const condiciones = ['negocio_id = ?', 'activo = 1'];
    const params = [negocioId];
    if (visibles) { condiciones.push(`sucursal_id IN (${visibles.map(() => '?').join(',')})`); params.push(...visibles); }
    return await all(`SELECT * FROM meseros WHERE ${condiciones.join(' AND ')} ORDER BY nombre`, params);
  } catch (e) {
    return [];
  }
});

ipcMain.handle('add-mesero', async (event, negocioId, data = {}) => {
  if (!(await sesionPuedeModulo(negocioId, 'meseros'))) return respuestaSinPermiso();
  try {
    const nombre = String(data.nombre || '').trim();
    if (!nombre) return { success: false, error: 'El nombre del mesero es requerido' };
    const cedula = String(data.cedula || '').trim();
    const celular = String(data.celular || '').trim();
    const porcentaje = Number(data.comision_porcentaje);
    if (!Number.isFinite(porcentaje) || porcentaje < 0 || porcentaje > 100) {
      return { success: false, error: 'El porcentaje de comisión debe estar entre 0 y 100.' };
    }
    const duplicado = await get(
      'SELECT id FROM meseros WHERE negocio_id = ? AND lower(nombre) = lower(?) AND activo = 1',
      [negocioId, nombre]
    );
    if (duplicado) return { success: false, error: 'Ya existe un mesero con ese nombre' };
    const res = await run(
      'INSERT INTO meseros (negocio_id, sucursal_id, nombre, cedula, celular, comision_porcentaje, activo) VALUES (?,?,?,?,?,?,1)',
      [negocioId, await sucursalDeSesion(negocioId), nombre, cedula || null, celular || null, porcentaje]
    );
    await registrarAuditoria(negocioId, 'crear_mesero', 'mesero', res.lastID, nombre);
    programarRespaldoDiferido();
    return { success: true, id: res.lastID };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('update-mesero', async (event, negocioId, data = {}) => {
  if (!(await sesionPuedeModulo(negocioId, 'meseros'))) return respuestaSinPermiso();
  try {
    const id = Number(data.id);
    const actual = await get('SELECT * FROM meseros WHERE id = ? AND negocio_id = ? AND activo = 1', [id, negocioId]);
    if (!actual) return { success: false, error: 'El mesero no existe o ya fue eliminado' };
    if (!(await puedeVerSucursal(negocioId, actual.sucursal_id))) return { success: false, error: 'No tienes permiso para editar meseros de otra sucursal.' };
    const nombre = String(data.nombre || '').trim();
    if (!nombre) return { success: false, error: 'El nombre del mesero es requerido' };
    const cedula = String(data.cedula || '').trim();
    const celular = String(data.celular || '').trim();
    const porcentaje = Number(data.comision_porcentaje);
    if (!Number.isFinite(porcentaje) || porcentaje < 0 || porcentaje > 100) {
      return { success: false, error: 'El porcentaje de comisión debe estar entre 0 y 100.' };
    }
    const duplicado = await get(
      'SELECT id FROM meseros WHERE negocio_id = ? AND lower(nombre) = lower(?) AND id <> ? AND activo = 1',
      [negocioId, nombre, id]
    );
    if (duplicado) return { success: false, error: 'Ya existe un mesero con ese nombre' };
    await run(
      'UPDATE meseros SET nombre = ?, cedula = ?, celular = ?, comision_porcentaje = ? WHERE id = ? AND negocio_id = ?',
      [nombre, cedula || null, celular || null, porcentaje, id, negocioId]
    );
    await run('UPDATE mesas SET mesero = ? WHERE negocio_id = ? AND mesero_id = ?', [nombre, negocioId, id]);
    await registrarAuditoria(negocioId, 'editar_mesero', 'mesero', id, nombre);
    programarRespaldoDiferido();
    return { success: true };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('delete-mesero', async (event, negocioId, id) => {
  if (!(await sesionPuedeModulo(negocioId, 'meseros'))) return respuestaSinPermiso();
  try {
    const meseroId = Number(id);
    const actual = await get('SELECT id, nombre, sucursal_id FROM meseros WHERE id = ? AND negocio_id = ? AND activo = 1', [meseroId, negocioId]);
    if (!actual) return { success: false, error: 'El mesero no existe o ya fue eliminado' };
    if (!(await puedeVerSucursal(negocioId, actual.sucursal_id))) return { success: false, error: 'No tienes permiso para eliminar meseros de otra sucursal.' };
    await run('UPDATE meseros SET activo = 0 WHERE id = ? AND negocio_id = ?', [meseroId, negocioId]);
    await run('UPDATE mesas SET mesero_id = NULL, mesero = NULL WHERE negocio_id = ? AND mesero_id = ?', [negocioId, meseroId]);
    await registrarAuditoria(negocioId, 'eliminar_mesero', 'mesero', meseroId, actual.nombre);
    programarRespaldoDiferido();
    return { success: true };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('get-comisiones', async (event, negocioId, filtro = {}) => {
  if (!(await sesionPuedeModulo(negocioId, 'comisiones'))) return [];
  try {
    const condiciones = ['v.negocio_id = ?', 'v.mesero_id IS NOT NULL'];
    const params = [negocioId];
    const visibles = await idsSucursalesVisibles(negocioId);
    if (visibles) {
      const principal = await sucursalPrincipalId(negocioId);
      condiciones.push(`(v.sucursal_id IN (${visibles.map(() => '?').join(',')})${principal && visibles.includes(Number(principal)) ? ' OR v.sucursal_id IS NULL' : ''})`);
      params.push(...visibles);
    }
    const desde = String(filtro.desde || '').slice(0, 10);
    const hasta = String(filtro.hasta || '').slice(0, 10);
    if (desde) { condiciones.push("date(v.fecha, 'localtime') >= ?"); params.push(desde); }
    if (hasta) { condiciones.push("date(v.fecha, 'localtime') <= ?"); params.push(hasta); }
    if (filtro.mesero_id) { condiciones.push('v.mesero_id = ?'); params.push(Number(filtro.mesero_id)); }
    return await all(
      `SELECT v.id, v.fecha, datetime(v.fecha, 'localtime') AS fecha_local,
              v.mesero_id, v.mesero_nombre, v.mesa_nombre, v.subtotal, v.descuento,
              v.propina, v.comision_porcentaje, v.comision_monto, v.total, v.tipo_pago
       FROM ventas v
       WHERE ${condiciones.join(' AND ')}
       ORDER BY v.fecha DESC, v.id DESC`,
      params
    );
  } catch (e) {
    return [];
  }
});

ipcMain.handle('get-mesas', async (event, negocioId) => {
  if (!(await sesionPuedeModulo(negocioId, 'mesas', 'venta'))) return [];
  try {
    const visibles = await idsSucursalesVisibles(negocioId);
    const condiciones = ['m.negocio_id = ?', 'm.activo = 1'];
    const params = [negocioId];
    if (visibles) { condiciones.push(`m.sucursal_id IN (${visibles.map(() => '?').join(',')})`); params.push(...visibles); }
    return await all(
      `SELECT m.*, me.nombre AS mesero_registrado
       FROM mesas m
       LEFT JOIN meseros me ON me.id = m.mesero_id
       WHERE ${condiciones.join(' AND ')}
       ORDER BY m.nombre`,
      params
    );
  } catch (e) {
    return [];
  }
});

ipcMain.handle('add-mesa', async (event, negocioId, data) => {
  if (!(await sesionPuedeModulo(negocioId, 'mesas'))) return respuestaSinPermiso();
  try {
    const nombre = (data.nombre || '').trim();
    if (!nombre) return { success: false, error: 'El nombre de la mesa es requerido' };
    const duplicada = await get('SELECT id FROM mesas WHERE negocio_id = ? AND lower(nombre) = lower(?) AND activo = 1', [negocioId, nombre]);
    if (duplicada) return { success: false, error: 'Ya existe una mesa con ese nombre' };
    const mesero = await resolverMeseroMesa(negocioId, data);
    const res = await run(
      'INSERT INTO mesas (negocio_id, sucursal_id, nombre, zona, capacidad, mesero, mesero_id) VALUES (?,?,?,?,?,?,?)',
      [negocioId, await sucursalDeSesion(negocioId), nombre, data.zona || 'Salón', Math.max(1, parseInt(data.capacidad, 10) || 4), mesero.nombre, mesero.id]
    );
    await registrarAuditoria(negocioId, 'crear_mesa', 'mesa', res.lastID, 'Mesa ' + nombre + (mesero.nombre ? ' · Mesero: ' + mesero.nombre : ''));
    programarRespaldoDiferido();
    return { success: true, id: res.lastID };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('update-mesa', async (event, negocioId, data) => {
  if (!(await sesionPuedeModulo(negocioId, 'mesas'))) return respuestaSinPermiso();
  try {
    const nombre = (data.nombre || '').trim();
    if (!nombre) return { success: false, error: 'El nombre de la mesa es requerido' };
    const mesaActual = await get('SELECT id, sucursal_id FROM mesas WHERE id = ? AND negocio_id = ? AND activo = 1', [data.id, negocioId]);
    if (!mesaActual) return { success: false, error: 'La mesa no existe o ya fue eliminada' };
    if (!(await puedeVerSucursal(negocioId, mesaActual.sucursal_id))) return { success: false, error: 'No tienes permiso para editar mesas de otra sucursal.' };
    const duplicada = await get('SELECT id FROM mesas WHERE negocio_id = ? AND lower(nombre) = lower(?) AND id <> ? AND activo = 1', [negocioId, nombre, data.id]);
    if (duplicada) return { success: false, error: 'Ya existe una mesa con ese nombre' };
    const mesero = await resolverMeseroMesa(negocioId, data);
    await run(
      'UPDATE mesas SET nombre = ?, zona = ?, capacidad = ?, mesero = ?, mesero_id = ? WHERE id = ? AND negocio_id = ?',
      [nombre, data.zona || 'Salón', Math.max(1, parseInt(data.capacidad, 10) || 4), mesero.nombre, mesero.id, data.id, negocioId]
    );
    await registrarAuditoria(negocioId, 'editar_mesa', 'mesa', data.id, 'Mesa ' + nombre + (mesero.nombre ? ' · Mesero: ' + mesero.nombre : ''));
    programarRespaldoDiferido();
    return { success: true };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('delete-mesa', async (event, negocioId, id) => {
  if (!(await sesionPuedeModulo(negocioId, 'mesas'))) return respuestaSinPermiso();
  try {
    const mesaId = Number(id);
    if (!mesaId) return { success: false, error: 'Mesa no válida' };
    const actual = await get('SELECT id, nombre, sucursal_id FROM mesas WHERE id = ? AND negocio_id = ? AND activo = 1', [mesaId, negocioId]);
    if (!actual) return { success: false, error: 'La mesa no existe o ya fue eliminada' };
    if (!(await puedeVerSucursal(negocioId, actual.sucursal_id))) return { success: false, error: 'No tienes permiso para eliminar mesas de otra sucursal.' };
    await run('UPDATE mesas SET activo = 0 WHERE id = ? AND negocio_id = ?', [mesaId, negocioId]);
    await registrarAuditoria(negocioId, 'eliminar_mesa', 'mesa', mesaId, 'Mesa ' + actual.nombre + ' eliminada');
    programarRespaldoDiferido();
    return { success: true };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

const METODOS_PAGO_DEFAULT = [
  { nombre: 'Efectivo', icono: 'ri-money-dollar-circle-line' },
  { nombre: 'Tarjeta', icono: 'ri-bank-card-line' },
  { nombre: 'Transferencia', icono: 'ri-bank-line' }
];

async function asegurarMetodosPago(negocioId) {
  const total = await get('SELECT COUNT(*) as c FROM metodos_pago WHERE negocio_id = ?', [negocioId]);
  if (total && total.c > 0) return;
  for (const m of METODOS_PAGO_DEFAULT) {
    await run(
      'INSERT INTO metodos_pago (negocio_id, nombre, icono, activo) VALUES (?,?,?,1)',
      [negocioId, m.nombre, m.icono]
    );
  }
  programarRespaldoDiferido();
}

ipcMain.handle('get-metodos-pago', async (event, negocioId) => {
  if (!(await sesionPuedeModulo(negocioId, 'venta'))) return [];
  try {
    await asegurarMetodosPago(negocioId);
    return await all('SELECT * FROM metodos_pago WHERE negocio_id = ? ORDER BY activo DESC, id', [negocioId]);
  } catch (e) {
    return [];
  }
});

ipcMain.handle('add-metodo-pago', async (event, negocioId, data) => {
  if (!sesionEsAdminNegocio(negocioId)) return respuestaSinPermiso();
  try {
    const nombre = (data.nombre || '').trim();
    if (!nombre) return { success: false, error: 'El nombre del método de pago es requerido' };
    const duplicado = await get(
      'SELECT id FROM metodos_pago WHERE negocio_id = ? AND lower(nombre) = lower(?)',
      [negocioId, nombre]
    );
    if (duplicado) return { success: false, error: 'Ya existe un método de pago con ese nombre' };
    const res = await run(
      'INSERT INTO metodos_pago (negocio_id, nombre, icono, activo) VALUES (?,?,?,1)',
      [negocioId, nombre, data.icono || 'ri-wallet-3-line']
    );
    programarRespaldoDiferido();
    return { success: true, id: res.lastID };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('update-metodo-pago', async (event, negocioId, data) => {
  if (!sesionEsAdminNegocio(negocioId)) return respuestaSinPermiso();
  try {
    const nombre = (data.nombre || '').trim();
    if (!nombre) return { success: false, error: 'El nombre del método de pago es requerido' };
    const actual = await get('SELECT * FROM metodos_pago WHERE id = ? AND negocio_id = ?', [data.id, negocioId]);
    if (!actual) return { success: false, error: 'Método de pago no encontrado' };
    const duplicado = await get(
      'SELECT id FROM metodos_pago WHERE negocio_id = ? AND lower(nombre) = lower(?) AND id <> ?',
      [negocioId, nombre, data.id]
    );
    if (duplicado) return { success: false, error: 'Ya existe un método de pago con ese nombre' };

    const activo = data.activo === undefined ? actual.activo : (data.activo ? 1 : 0);
    if (!activo) {
      const otrosActivos = await get(
        'SELECT COUNT(*) as c FROM metodos_pago WHERE negocio_id = ? AND activo = 1 AND id <> ?',
        [negocioId, data.id]
      );
      if (!otrosActivos || otrosActivos.c === 0) {
        return { success: false, error: 'Debe quedar al menos un método de pago activo' };
      }
    }

    await run(
      'UPDATE metodos_pago SET nombre = ?, icono = ?, activo = ? WHERE id = ? AND negocio_id = ?',
      [nombre, data.icono || actual.icono || 'ri-wallet-3-line', activo, data.id, negocioId]
    );
    programarRespaldoDiferido();
    return { success: true };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('delete-metodo-pago', async (event, negocioId, id) => {
  if (!sesionEsAdminNegocio(negocioId)) return respuestaSinPermiso();
  try {
    const actual = await get('SELECT * FROM metodos_pago WHERE id = ? AND negocio_id = ?', [id, negocioId]);
    if (!actual) return { success: false, error: 'Método de pago no encontrado' };
    if (actual.activo) {
      const otrosActivos = await get(
        'SELECT COUNT(*) as c FROM metodos_pago WHERE negocio_id = ? AND activo = 1 AND id <> ?',
        [negocioId, id]
      );
      if (!otrosActivos || otrosActivos.c === 0) {
        return { success: false, error: 'Debe quedar al menos un método de pago activo' };
      }
    }
    await run('DELETE FROM metodos_pago WHERE id = ? AND negocio_id = ?', [id, negocioId]);
    programarRespaldoDiferido();
    return { success: true };
  } catch (e) {
    return { success: false, error: e.message };
  }
});



ipcMain.handle('get-ventas', async (event, negocioId, filtro = {}) => {
  if (!(await sesionPuedeModulo(negocioId, 'historial'))) return [];
  try {
    const condiciones = ['v.negocio_id = ?'];
    const params = [negocioId];
    const visibles = await idsSucursalesVisibles(negocioId);
    if (visibles) {
      const principal = await sucursalPrincipalId(negocioId);
      condiciones.push(`(v.sucursal_id IN (${visibles.map(() => '?').join(',')})${principal && visibles.includes(Number(principal)) ? ' OR v.sucursal_id IS NULL' : ''})`);
      params.push(...visibles);
    }
    if (filtro.fecha) {
      condiciones.push("date(v.fecha, 'localtime') = ?");
      params.push(filtro.fecha);
    }
    const q = String(filtro.q || '').trim();
    if (q) {
      condiciones.push('(CAST(v.id AS TEXT) LIKE ? OR v.cliente LIKE ? OR v.mesa_nombre LIKE ?)');
      params.push('%' + q + '%', '%' + q + '%', '%' + q + '%');
    }
    const limite = Math.min(500, Math.max(1, parseInt(filtro.limit, 10) || 300));
    const desplazamiento = Math.max(0, parseInt(filtro.offset, 10) || 0);
    return await all(
      `SELECT v.*, datetime(v.fecha, 'localtime') AS fecha, u.nombre AS cajero,
              COALESCE((SELECT SUM(p.monto) FROM venta_pagos p WHERE p.venta_id = v.id AND p.negocio_id = v.negocio_id), 0) AS monto_abonado
       FROM ventas v
       LEFT JOIN usuarios_negocio u ON u.id = v.usuario_id
       WHERE ${condiciones.join(' AND ')}
       ORDER BY v.fecha DESC, v.id DESC
       LIMIT ? OFFSET ?`,
      [...params, limite, desplazamiento]
    );
  } catch (e) {
    return [];
  }
});

ipcMain.handle('get-venta-detalle', async (event, negocioId, ventaId) => {
  if (!(await sesionPuedeModulo(negocioId, 'historial'))) return [];
  try {
    const venta = await get('SELECT id, sucursal_id FROM ventas WHERE id = ? AND negocio_id = ?', [ventaId, negocioId]);
    if (!venta) return [];
    const visibles = await idsSucursalesVisibles(negocioId);
    if (visibles && venta.sucursal_id && !visibles.includes(Number(venta.sucursal_id))) return [];
    return await all(
      `SELECT d.*
       FROM venta_detalle d
       JOIN ventas v ON v.id = d.venta_id
       WHERE d.venta_id = ? AND v.negocio_id = ?`,
      [ventaId, negocioId]
    );
  } catch (e) {
    return [];
  }
});

async function consumirLotes(negocioId, productoId, cantidad) {
  let restante = Number(cantidad) || 0;
  if (restante <= 0) return;
  const lotes = await all(
    `SELECT id, cantidad FROM lotes
     WHERE negocio_id = ? AND producto_id = ? AND cantidad > 0
     ORDER BY COALESCE(fecha_vencimiento, '9999-12-31') ASC, id ASC`,
    [negocioId, productoId]
  );
  for (const lote of lotes) {
    if (restante <= 0) break;
    const disponible = Number(lote.cantidad) || 0;
    const usar = Math.min(disponible, restante);
    await run('UPDATE lotes SET cantidad = cantidad - ? WHERE id = ?', [usar, lote.id]);
    restante -= usar;
  }
}

async function devolverLotes(negocioId, productoId, cantidad) {
  let restante = Number(cantidad) || 0;
  if (restante <= 0) return;
  const lotes = await all(
    'SELECT id, cantidad, cantidad_inicial FROM lotes WHERE negocio_id = ? AND producto_id = ? ORDER BY id DESC',
    [negocioId, productoId]
  );
  for (const lote of lotes) {
    if (restante <= 0) break;
    const espacio = Math.max(0, (Number(lote.cantidad_inicial) || 0) - (Number(lote.cantidad) || 0));
    if (!espacio) continue;
    const usar = Math.min(espacio, restante);
    await run('UPDATE lotes SET cantidad = cantidad + ? WHERE id = ?', [usar, lote.id]);
    restante -= usar;
  }
}

ipcMain.handle('registrar-venta', async (event, negocioId, venta = {}) => {
  if (!(await sesionPuedeModulo(negocioId, 'venta'))) return respuestaSinPermiso();
  const items = Array.isArray(venta.items) ? venta.items : [];
  if (!items.length) return { success: false, error: 'El carrito está vacío' };

  const tipoVenta = venta.tipo_venta === 'mesa' ? 'mesa' : 'particular';
  let mesaId = null;
  let mesaNombre = null;
  let meseroId = null;
  let meseroNombre = null;
  let comisionPorcentaje = 0;
  let mesero = null;

  try {
    let caja = null;
    if (sesionActual.tipo !== 'root' && !esVistaRootActiva()) {
      caja = await cajaAbiertaDeSesion(negocioId);
      if (!caja) return { success: false, codigo: 'CAJA_CERRADA', error: 'Abre la caja para registrar la venta.' };
    }

    if (tipoVenta === 'mesa') {
      if (!venta.mesa_id) return { success: false, error: 'Seleccione una mesa registrada' };
      const mesa = await get(
        'SELECT id, nombre, mesero, mesero_id FROM mesas WHERE id = ? AND negocio_id = ? AND activo = 1',
        [venta.mesa_id, negocioId]
      );
      if (!mesa) return { success: false, error: 'La mesa seleccionada no está registrada' };
      mesaId = mesa.id;
      mesaNombre = mesa.nombre;
      const meseroElegido = Number(venta.mesero_id) || Number(mesa.mesero_id) || null;
      if (meseroElegido) {
        mesero = await get(
          'SELECT id, nombre, comision_porcentaje FROM meseros WHERE id = ? AND negocio_id = ? AND activo = 1',
          [meseroElegido, negocioId]
        );
        if (!mesero) return { success: false, error: 'El mesero seleccionado no existe o fue eliminado' };
      } else if (mesa.mesero) {
        meseroNombre = mesa.mesero;
      }
      if (mesero) {
        meseroId = mesero.id;
        meseroNombre = mesero.nombre;
        comisionPorcentaje = Number(mesero.comision_porcentaje) || 0;
      }
    }

    const esFiado = String(venta.tipo_pago || '').toLowerCase() === 'fiado';
    let clienteId = venta.cliente_id ? Number(venta.cliente_id) : null;
    let clienteNombre = String(venta.cliente || '').trim();
    let compradorTipoDocumento = null;
    let compradorDocumento = null;
    if (esFiado) {
      if (!clienteId) return { success: false, error: 'Para vender fiado seleccione un cliente registrado' };
    }
    if (clienteId) {
      const cliente = await get('SELECT id, nombre, tipo_documento, documento, permite_fiado FROM clientes WHERE id = ? AND negocio_id = ? AND activo = 1', [clienteId, negocioId]);
      if (!cliente) return { success: false, error: 'El cliente seleccionado no existe o está inactivo' };
      if (esFiado && Number(cliente.permite_fiado) !== 1) return { success: false, error: 'Cliente no autorizado para comprar fiado' };
      clienteNombre = cliente.nombre;
      compradorTipoDocumento = cliente.tipo_documento || null;
      compradorDocumento = cliente.documento || null;
    }
    if (!clienteNombre) clienteNombre = 'Público General';

    const preparados = [];
    let subtotal = 0;
    for (const item of items) {
      const producto = await get(
        `SELECT p.id, p.codigo, p.nombre, p.precio_venta, p.precio_compra, p.stock,
                COALESCE(c.nombre, '') AS categoria_nombre,
                COALESCE(c.iva_nombre, CASE WHEN COALESCE(c.iva_porcentaje, 0) = 0 THEN 'IVA 0%' ELSE 'IVA ' || c.iva_porcentaje || '%' END) AS iva_nombre,
                COALESCE(c.iva_porcentaje, 0) AS iva_porcentaje
         FROM productos p
         LEFT JOIN categorias c ON c.id = p.categoria_id
         WHERE p.id = ? AND p.negocio_id = ? AND p.activo = 1`,
        [Number(item.id), negocioId]
      );
      if (!producto) return { success: false, error: 'Uno de los productos ya no está disponible' };
      const cantidad = Number(item.cantidad);
      if (!Number.isFinite(cantidad) || cantidad <= 0) return { success: false, error: 'Cantidad inválida para ' + producto.nombre };
      if (Number(producto.stock) < cantidad) return { success: false, error: 'Stock insuficiente para ' + producto.nombre };
      const precio = precioConIva(producto.precio_venta, producto.iva_porcentaje);
      const importe = precio * cantidad;
      subtotal += importe;
      preparados.push({
        id: producto.id,
        nombre: producto.nombre,
        cantidad,
        precio,
        costo: Number(producto.precio_compra) || 0,
        importe,
        codigo: producto.codigo || '',
        categoria_nombre: producto.categoria_nombre || '',
        iva_nombre: producto.iva_nombre || 'IVA 0%',
        iva_porcentaje: Number(producto.iva_porcentaje) || 0
      });
    }

    const pagoCon = esFiado ? 0 : (Number(venta.pago_con) || 0);
    if (!esFiado && pagoCon < subtotal) return { success: false, error: 'El monto ingresado es insuficiente' };
    const incluyeServicio = !esFiado && (
      venta.servicio_incluido === true || String(venta.servicio_incluido || '').toLowerCase() === 'si'
    );
    const calculoVenta = calcularVenta({
      items: preparados,
      esFiado,
      pagoCon,
      incluirServicio: incluyeServicio,
      comisionPorcentaje,
      conMesero: !!meseroId
    });
    subtotal = calculoVenta.subtotal;
    const propina = calculoVenta.propina;
    const total = calculoVenta.total;
    const cambio = calculoVenta.cambio;
    const comisionMonto = calculoVenta.comisionMonto;
    const destino = await resolverDestinoSucursal(negocioId, venta.sucursal_id, venta.bodega_id);

    await run('BEGIN IMMEDIATE');
    let ventaId;
    try {
      const res = await run(
        `INSERT INTO ventas (negocio_id, usuario_id, cliente, cliente_id, caja_id, sucursal_id, bodega_id, subtotal, descuento, total, pago_con, cambio, tipo_pago, tipo_venta, mesa_id, mesa_nombre, mesero_id, mesero_nombre, propina, comision_porcentaje, comision_monto, comprador_tipo_documento, comprador_documento)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [negocioId, sesionActual.usuarioId || venta.usuario_id || null, clienteNombre, clienteId, caja ? caja.id : null, destino ? destino.sucursal.id : null, destino ? destino.bodega.id : null, subtotal, 0, total, pagoCon, cambio, esFiado ? 'fiado' : (venta.tipo_pago || 'efectivo'), tipoVenta, mesaId, mesaNombre, meseroId, meseroNombre, propina, comisionPorcentaje, comisionMonto, compradorTipoDocumento, compradorDocumento]
      );
      ventaId = res.lastID;

      for (const item of preparados) {
        await run(
          `INSERT INTO venta_detalle (venta_id, producto_id, nombre, cantidad, precio_unitario, costo_unitario, subtotal, codigo_producto, categoria_nombre, iva_nombre, iva_porcentaje)
           VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
          [ventaId, item.id, item.nombre, item.cantidad, item.precio, item.costo, item.importe, item.codigo, item.categoria_nombre, item.iva_nombre, item.iva_porcentaje]
        );
        await consumirStockBodega(destino, item.id, item.cantidad);
        const update = await run(
          'UPDATE productos SET stock = stock - ? WHERE id = ? AND negocio_id = ? AND stock >= ?',
          [item.cantidad, item.id, negocioId, item.cantidad]
        );
        if (!update.changes) throw new Error('Stock insuficiente para ' + item.nombre);
        await consumirLotes(negocioId, item.id, item.cantidad);
      }
      await run('COMMIT');
    } catch (e) {
      try { await run('ROLLBACK'); } catch (_) {}
      throw e;
    }

    await registrarAuditoria(
      negocioId,
      'registrar_venta',
      'venta',
      ventaId,
      'Total: $' + total.toFixed(2) + (propina > 0 ? ' · Servicio: $' + propina.toFixed(2) : '') +
      (meseroNombre ? ' · Mesero: ' + meseroNombre : '') +
      ' · Pago: ' + (esFiado ? 'fiado · ' + clienteNombre : (venta.tipo_pago || 'efectivo')) + ' · ' + preparados.length + ' producto(s)'
    );
    programarRespaldoDiferido(true);
    return {
      success: true,
      ventaId,
      tipo_venta: tipoVenta,
      mesa_nombre: mesaNombre,
      mesero_nombre: meseroNombre,
      propina,
      comision_monto: comisionMonto,
      total,
      caja_id: caja ? caja.id : null
    };
  } catch (e) {
    // La transacción (si seguía abierta) ya se revirtió en su propio catch.
    // No se hace ROLLBACK aquí: podría revertir la transacción de otra acción.
    return { success: false, error: e.message };
  }
});

ipcMain.handle('get-reporte', async (event, negocioId, filtro = {}) => {
  const vacio = { hoy: {}, productos: {}, stockBajo: {}, valorInventario: {}, tipos: [], resumen: {}, porCajero: [], porMetodo: [], productosTop: [], porDia: [], gastos: {}, gastosPorCategoria: [], comparativo: {}, rango: {} };
  if (!(await sesionPuedeModulo(negocioId, 'reportes'))) return vacio;
  try {
    const now = new Date();
    const hoy = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const desde = String(filtro.desde || hoy).slice(0, 10);
    const hasta = String(filtro.hasta || hoy).slice(0, 10);
    const visiblesReporte = await idsSucursalesVisibles(negocioId);
    const principalReporte = visiblesReporte ? await sucursalPrincipalId(negocioId) : null;
    const incluyePrincipal = !!(principalReporte && visiblesReporte && visiblesReporte.includes(Number(principalReporte)));
    const filtroSucursalV = visiblesReporte
      ? ` AND (v.sucursal_id IN (${visiblesReporte.map(() => '?').join(',')})${incluyePrincipal ? ' OR v.sucursal_id IS NULL' : ''})`
      : '';
    const filtroSucursalDirecta = visiblesReporte
      ? ` AND (sucursal_id IN (${visiblesReporte.map(() => '?').join(',')})${incluyePrincipal ? ' OR sucursal_id IS NULL' : ''})`
      : '';
    const filtroGastoSucursal = visiblesReporte
      ? ` AND (sucursal_id IN (${visiblesReporte.map(() => '?').join(',')})${incluyePrincipal ? ' OR sucursal_id IS NULL' : ''})`
      : '';
    const extraSucursal = visiblesReporte || [];
    const sucursalReporte = visiblesReporte && visiblesReporte.length === 1 ? Number(visiblesReporte[0]) : null;
    const stockSucursalExpr = sucursalReporte
      ? `(SELECT COALESCE(SUM(sb.cantidad), 0) FROM stock_bodega sb JOIN bodegas b ON b.id = sb.bodega_id WHERE b.sucursal_id = ${sucursalReporte} AND sb.producto_id = p.id)`
      : 'p.stock';

    const dia = await get(
      `SELECT COUNT(*) as totalVentas, COALESCE(SUM(total), 0) as totalVendido
       FROM ventas WHERE negocio_id = ? AND date(fecha, 'localtime') = ?${filtroSucursalDirecta}`,
      [negocioId, hoy, ...extraSucursal]
    );
    const productos = await get('SELECT COUNT(*) as productos FROM productos WHERE negocio_id = ? AND activo = 1', [negocioId]);
    const stockBajo = sucursalReporte
      ? await get(
        `SELECT COUNT(*) as stockBajo FROM productos p
         WHERE p.negocio_id = ? AND p.activo = 1
           AND EXISTS (SELECT 1 FROM stock_bodega sb2 JOIN bodegas b2 ON b2.id = sb2.bodega_id WHERE b2.sucursal_id = ? AND sb2.producto_id = p.id)
           AND ${stockSucursalExpr} < p.stock_minimo`,
        [negocioId, sucursalReporte]
      )
      : await get('SELECT COUNT(*) as stockBajo FROM productos WHERE negocio_id = ? AND activo = 1 AND stock < stock_minimo', [negocioId]);
    const valorInventario = sucursalReporte
      ? await get(
        `SELECT COALESCE(SUM(p.precio_compra * ${stockSucursalExpr}), 0) as valorInventario FROM productos p
         WHERE p.negocio_id = ? AND p.activo = 1
           AND EXISTS (SELECT 1 FROM stock_bodega sb2 JOIN bodegas b2 ON b2.id = sb2.bodega_id WHERE b2.sucursal_id = ? AND sb2.producto_id = p.id)`,
        [negocioId, sucursalReporte]
      )
      : await get('SELECT COALESCE(SUM(precio_compra * stock), 0) as valorInventario FROM productos WHERE negocio_id = ? AND activo = 1', [negocioId]);
    const tipos = await all(
      `SELECT tipo_venta, COUNT(*) as cantidad, COALESCE(SUM(total), 0) as total
       FROM ventas
       WHERE negocio_id = ? AND date(fecha, 'localtime') = ?${filtroSucursalDirecta}
       GROUP BY tipo_venta`,
      [negocioId, hoy, ...extraSucursal]
    );

    const filtroFecha = "date(v.fecha, 'localtime') BETWEEN ? AND ?";
    const resumen = (await get(
      `SELECT COUNT(*) AS cantidad, COALESCE(SUM(v.total), 0) AS total,
              COALESCE(SUM((SELECT COALESCE(SUM(d.subtotal - d.costo_unitario * d.cantidad), 0) FROM venta_detalle d WHERE d.venta_id = v.id)), 0) AS utilidad
       FROM ventas v WHERE v.negocio_id = ? AND ${filtroFecha}${filtroSucursalV}`,
      [negocioId, desde, hasta, ...extraSucursal]
    )) || {};
    resumen.ticketPromedio = resumen.cantidad ? resumen.total / resumen.cantidad : 0;

    const porCajero = await all(
      `SELECT COALESCE(u.nombre, 'Sin usuario') AS cajero, COUNT(*) AS cantidad, COALESCE(SUM(v.total), 0) AS total,
              COALESCE(SUM((SELECT COALESCE(SUM(d.subtotal - d.costo_unitario * d.cantidad), 0) FROM venta_detalle d WHERE d.venta_id = v.id)), 0) AS utilidad
       FROM ventas v LEFT JOIN usuarios_negocio u ON u.id = v.usuario_id
       WHERE v.negocio_id = ? AND ${filtroFecha}${filtroSucursalV}
       GROUP BY u.id ORDER BY total DESC`,
      [negocioId, desde, hasta, ...extraSucursal]
    );
    const porMetodo = await all(
      `SELECT COALESCE(v.tipo_pago, 'efectivo') AS metodo, COUNT(*) AS cantidad, COALESCE(SUM(v.total), 0) AS total,
              COALESCE(SUM((SELECT COALESCE(SUM(d.subtotal - d.costo_unitario * d.cantidad), 0) FROM venta_detalle d WHERE d.venta_id = v.id)), 0) AS utilidad
       FROM ventas v
       WHERE v.negocio_id = ? AND ${filtroFecha}${filtroSucursalV}
       GROUP BY v.tipo_pago ORDER BY total DESC`,
      [negocioId, desde, hasta, ...extraSucursal]
    );
    const productosTop = await all(
      `SELECT d.nombre, SUM(d.cantidad) AS cantidad, SUM(d.subtotal) AS total,
              SUM(d.subtotal - d.costo_unitario * d.cantidad) AS utilidad
       FROM venta_detalle d JOIN ventas v ON v.id = d.venta_id
       WHERE v.negocio_id = ? AND ${filtroFecha}${filtroSucursalV}
       GROUP BY d.nombre ORDER BY total DESC LIMIT 25`,
      [negocioId, desde, hasta, ...extraSucursal]
    );
    const porDia = await all(
      `SELECT date(v.fecha, 'localtime') AS dia, COUNT(*) AS cantidad, COALESCE(SUM(v.total), 0) AS total,
              COALESCE(SUM((SELECT COALESCE(SUM(d.subtotal - d.costo_unitario * d.cantidad), 0) FROM venta_detalle d WHERE d.venta_id = v.id)), 0) AS utilidad
       FROM ventas v WHERE v.negocio_id = ? AND ${filtroFecha}${filtroSucursalV}
       GROUP BY dia ORDER BY dia ASC`,
      [negocioId, desde, hasta, ...extraSucursal]
    );
    const gastos = (await get(
      `SELECT COUNT(*) AS cantidad, COALESCE(SUM(monto), 0) AS total FROM gastos
       WHERE negocio_id = ? AND date(fecha, 'localtime') BETWEEN ? AND ?${filtroGastoSucursal}`,
      [negocioId, desde, hasta, ...extraSucursal]
    )) || { cantidad: 0, total: 0 };
    const gastosPorCategoria = await all(
      `SELECT COALESCE(NULLIF(categoria, ''), 'General') AS categoria, COUNT(*) AS cantidad, COALESCE(SUM(monto), 0) AS total
       FROM gastos WHERE negocio_id = ? AND date(fecha, 'localtime') BETWEEN ? AND ?${filtroGastoSucursal}
       GROUP BY categoria ORDER BY total DESC`,
      [negocioId, desde, hasta, ...extraSucursal]
    );
    resumen.gastos = Number(gastos.total) || 0;
    resumen.utilidadNeta = Number(resumen.utilidad || 0) - resumen.gastos;

    const aFecha = (texto) => {
      const partes = String(texto || '').split('-').map(Number);
      return new Date(partes[0] || 1970, (partes[1] || 1) - 1, partes[2] || 1);
    };
    const formatearFecha = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    const inicioActual = aFecha(desde);
    const finActual = aFecha(hasta);
    const diasPeriodo = Math.max(1, Math.round((finActual.getTime() - inicioActual.getTime()) / 86400000) + 1);
    const finPrevio = new Date(inicioActual.getTime() - 86400000);
    const inicioPrevio = new Date(finPrevio.getTime() - (diasPeriodo - 1) * 86400000);
    const desdePrevio = formatearFecha(inicioPrevio);
    const hastaPrevio = formatearFecha(finPrevio);
    const previo = (await get(
      `SELECT COUNT(*) AS cantidad, COALESCE(SUM(v.total), 0) AS total,
              COALESCE(SUM((SELECT COALESCE(SUM(d.subtotal - d.costo_unitario * d.cantidad), 0) FROM venta_detalle d WHERE d.venta_id = v.id)), 0) AS utilidad
       FROM ventas v WHERE v.negocio_id = ? AND date(v.fecha, 'localtime') BETWEEN ? AND ?${filtroSucursalV}`,
      [negocioId, desdePrevio, hastaPrevio, ...extraSucursal]
    )) || {};
    const previoGastos = (await get(
      `SELECT COALESCE(SUM(monto), 0) AS total FROM gastos
       WHERE negocio_id = ? AND date(fecha, 'localtime') BETWEEN ? AND ?${filtroGastoSucursal}`,
      [negocioId, desdePrevio, hastaPrevio, ...extraSucursal]
    )) || {};
    const variacion = (actual, anterior) => {
      const a = Number(actual) || 0;
      const b = Number(anterior) || 0;
      if (b === 0) return a === 0 ? 0 : 100;
      return ((a - b) / Math.abs(b)) * 100;
    };
    const comparativo = {
      desde: desdePrevio,
      hasta: hastaPrevio,
      cantidad: Number(previo.cantidad) || 0,
      total: Number(previo.total) || 0,
      utilidad: Number(previo.utilidad) || 0,
      gastos: Number(previoGastos.total) || 0,
      utilidadNeta: (Number(previo.utilidad) || 0) - (Number(previoGastos.total) || 0),
      variacionTotal: variacion(resumen.total, previo.total),
      variacionUtilidad: variacion(resumen.utilidad, previo.utilidad),
      variacionGastos: variacion(resumen.gastos, previoGastos.total)
    };

    return {
      hoy: dia || {},
      productos: productos || {},
      stockBajo: stockBajo || {},
      valorInventario: valorInventario || {},
      tipos: tipos || [],
      rango: { desde, hasta },
      resumen,
      porCajero,
      porMetodo,
      productosTop,
      porDia,
      gastos,
      gastosPorCategoria,
      comparativo
    };
  } catch (e) {
    return vacio;
  }
});

function htmlReporte(data) {
  const esc = (valor) => String(valor === undefined || valor === null ? '' : valor).replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
  const dinero = (n) => '$' + Number(n || 0).toFixed(2);
  const filas = (lista, columnas) => lista.map((fila) => '<tr>' + columnas.map((c) => '<td>' + esc(c.valor(fila)) + '</td>').join('') + '</tr>').join('');
  const r = data.resumen || {};
  return '<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><title>Reporte ' + esc(data.rango.desde) + ' a ' + esc(data.rango.hasta) + '</title><style>' +
    'body{font-family:Inter,Arial,sans-serif;color:#1a1a1a;margin:24px;font-size:12px}h1{font-size:20px;margin:0 0 4px}' +
    'h2{font-size:14px;margin:24px 0 8px;border-bottom:1px solid #ccc;padding-bottom:4px}.sub{color:#666;font-size:11px;margin-bottom:18px}' +
    '.tarjetas{display:flex;gap:10px;flex-wrap:wrap;margin:14px 0}.tarjeta{border:1px solid #ddd;border-radius:8px;padding:10px 14px;min-width:120px}' +
    '.tarjeta span{display:block;color:#666;font-size:10px;text-transform:uppercase}.tarjeta strong{font-size:16px}' +
    'table{width:100%;border-collapse:collapse;margin-bottom:8px}th{text-align:left;background:#f3f3f3;padding:6px}td{padding:5px 6px;border-bottom:1px solid #eee}' +
    'td:last-child,th:last-child{text-align:right}</style></head><body>' +
    '<h1>Reporte de ventas</h1><div class="sub">Del ' + esc(data.rango.desde) + ' al ' + esc(data.rango.hasta) + ' · Generado ' + esc(new Date().toLocaleString('es-ES')) + '</div>' +
    '<div class="tarjetas">' +
    '<div class="tarjeta"><span>Ventas</span><strong>' + Number(r.cantidad || 0) + '</strong></div>' +
    '<div class="tarjeta"><span>Total vendido</span><strong>' + dinero(r.total) + '</strong></div>' +
    '<div class="tarjeta"><span>Utilidad bruta</span><strong>' + dinero(r.utilidad) + '</strong></div>' +
    '<div class="tarjeta"><span>Gastos</span><strong>' + dinero(r.gastos) + '</strong></div>' +
    '<div class="tarjeta"><span>Utilidad neta</span><strong>' + dinero(r.utilidadNeta) + '</strong></div>' +
    '<div class="tarjeta"><span>Ticket promedio</span><strong>' + dinero(r.ticketPromedio) + '</strong></div>' +
    '</div>' +
    (data.comparativo ? '<h2>Comparativo con periodo anterior</h2><table><thead><tr><th>Indicador</th><th>Periodo actual</th><th>Periodo anterior</th><th>Variación</th></tr></thead><tbody>' +
      '<tr><td>Total vendido</td><td>' + dinero(r.total) + '</td><td>' + dinero(data.comparativo.total) + '</td><td>' + Number(data.comparativo.variacionTotal || 0).toFixed(1) + '%</td></tr>' +
      '<tr><td>Utilidad bruta</td><td>' + dinero(r.utilidad) + '</td><td>' + dinero(data.comparativo.utilidad) + '</td><td>' + Number(data.comparativo.variacionUtilidad || 0).toFixed(1) + '%</td></tr>' +
      '<tr><td>Gastos</td><td>' + dinero(r.gastos) + '</td><td>' + dinero(data.comparativo.gastos) + '</td><td>' + Number(data.comparativo.variacionGastos || 0).toFixed(1) + '%</td></tr>' +
      '<tr><td>Utilidad neta</td><td>' + dinero(r.utilidadNeta) + '</td><td>' + dinero(data.comparativo.utilidadNeta) + '</td><td>-</td></tr>' +
      '</tbody></table>' : '') +
    '<h2>Gastos por categoría</h2><table><thead><tr><th>Categoría</th><th>Registros</th><th>Total</th></tr></thead><tbody>' +
    filas(data.gastosPorCategoria || [], [
      { valor: (f) => f.categoria }, { valor: (f) => f.cantidad }, { valor: (f) => dinero(f.total) }
    ]) + '</tbody></table>' +
    '<h2>Ventas por cajero</h2><table><thead><tr><th>Cajero</th><th>Ventas</th><th>Total</th><th>Utilidad</th></tr></thead><tbody>' +
    filas(data.porCajero || [], [
      { valor: (f) => f.cajero }, { valor: (f) => f.cantidad }, { valor: (f) => dinero(f.total) }, { valor: (f) => dinero(f.utilidad) }
    ]) + '</tbody></table>' +
    '<h2>Ventas por método de pago</h2><table><thead><tr><th>Método</th><th>Ventas</th><th>Total</th><th>Utilidad</th></tr></thead><tbody>' +
    filas(data.porMetodo || [], [
      { valor: (f) => f.metodo }, { valor: (f) => f.cantidad }, { valor: (f) => dinero(f.total) }, { valor: (f) => dinero(f.utilidad) }
    ]) + '</tbody></table>' +
    '<h2>Ventas por día</h2><table><thead><tr><th>Día</th><th>Ventas</th><th>Total</th><th>Utilidad</th></tr></thead><tbody>' +
    filas(data.porDia || [], [
      { valor: (f) => f.dia }, { valor: (f) => f.cantidad }, { valor: (f) => dinero(f.total) }, { valor: (f) => dinero(f.utilidad) }
    ]) + '</tbody></table>' +
    '<h2>Productos más vendidos</h2><table><thead><tr><th>Producto</th><th>Cantidad</th><th>Total</th><th>Utilidad</th></tr></thead><tbody>' +
    filas(data.productosTop || [], [
      { valor: (f) => f.nombre }, { valor: (f) => f.cantidad }, { valor: (f) => dinero(f.total) }, { valor: (f) => dinero(f.utilidad) }
    ]) + '</tbody></table>' +
    '</body></html>';
}

function htmlReporteTabla(titulo, desde, hasta, negocio, columnas, filas) {
  const esc = (v) => String(v === undefined || v === null ? '' : v).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const th = columnas.map(c => '<th>' + esc(c.nombre) + '</th>').join('');
  const tr = filas.length ? filas.map(f => '<tr>' + columnas.map(c => '<td>' + esc(c.valor(f)) + '</td>').join('') + '</tr>').join('') : '<tr><td colspan="' + columnas.length + '" class="empty">Sin registros para el periodo seleccionado</td></tr>';
  return '<!doctype html><html lang="es"><head><meta charset="utf-8"><title>' + esc(titulo) + '</title><style>' +
    '@page{size:A4 landscape;margin:18mm 14mm}body{font-family:Arial,sans-serif;color:#172033;margin:0;font-size:11px}h1{font-size:22px;margin:0}p{color:#64748b;margin:7px 0 18px}table{border-collapse:collapse;width:100%}th{background:#ede9fe;color:#312e81;text-align:left}th,td{padding:8px;border-bottom:1px solid #e2e8f0}tr:nth-child(even){background:#f8fafc}.empty{text-align:center;color:#64748b;padding:24px}.marca{position:fixed;z-index:-1;top:40%;left:8%;width:84%;text-align:center;font-size:48px;font-weight:800;color:#4f46e5;opacity:.08;transform:rotate(-28deg);white-space:nowrap}</style></head><body>' +
    '<div class="marca">' + esc(negocio || 'Negocio') + '</div><h1>' + esc(titulo) + '</h1><p>' + esc(negocio || 'Negocio') + ' · Periodo: ' + esc(desde) + ' a ' + esc(hasta) + ' · Generado: ' + esc(new Date().toLocaleString('es-CO')) + '</p><table><thead><tr>' + th + '</tr></thead><tbody>' + tr + '</tbody></table></body></html>';
}

ipcMain.handle('exportar-reporte', async (event, negocioId, payload = {}) => {
  if (!(await sesionPuedeModulo(negocioId, 'reportes'))) return respuestaSinPermiso();
  try {
    const formato = String(payload.formato || 'csv').toLowerCase() === 'pdf' ? 'pdf' : 'csv';
    const rango = payload.rango || {};
    const ahoraReporte = new Date();
    const hoyReporte = ahoraReporte.getFullYear() + '-' + String(ahoraReporte.getMonth() + 1).padStart(2, '0') + '-' + String(ahoraReporte.getDate()).padStart(2, '0');
    const desde = String(rango.desde || hoyReporte).slice(0, 10);
    const hasta = String(rango.hasta || hoyReporte).slice(0, 10);
    if (desde > hoyReporte || hasta > hoyReporte) return { success: false, error: 'El periodo no puede terminar después de hoy.' };
    if (desde > hasta) return { success: false, error: 'La fecha inicial debe ser anterior o igual a la fecha final.' };
    const tipo = String(payload.tipo || 'ventas').toLowerCase();
    const titulos = { ventas: 'Reporte de ventas', inventario: 'Reporte de inventario', fiados: 'Reporte de fiados y saldos', compras: 'Reporte de compras', gastos: 'Reporte de gastos operativos', caja: 'Reporte de turnos de caja', comisiones: 'Reporte de comisiones y servicio', auditoria: 'Reporte de auditoría' };
    if (!titulos[tipo]) return { success: false, error: 'Tipo de reporte no válido.' };
    if (formato === 'csv' && tipo !== 'ventas') return { success: false, error: 'La exportación CSV está disponible para el reporte de ventas. Para otros tipos, selecciona PDF.' };
    const nombreBase = titulos[tipo].replace(/[^a-z0-9]+/gi, '-') + '-' + desde + '_' + hasta;
    const opciones = formato === 'pdf'
      ? { title: 'Guardar reporte PDF', defaultPath: nombreBase + '.pdf', filters: [{ name: 'PDF', extensions: ['pdf'] }] }
      : { title: 'Guardar reporte Excel/CSV', defaultPath: nombreBase + '.csv', filters: [{ name: 'CSV', extensions: ['csv'] }] };
    const elegido = mainWindow && !mainWindow.isDestroyed()
      ? await dialog.showSaveDialog(mainWindow, opciones)
      : await dialog.showSaveDialog(opciones);
    if (elegido.canceled || !elegido.filePath) return { success: false, canceled: true };

    let datos = payload.datos || {};
    let filasReporte = [];
    // Los reportes también respetan la sucursal de la sesión: antes un admin de
    // sucursal podía exportar compras, gastos o caja de todas las sucursales.
    const visiblesExport = await idsSucursalesVisibles(negocioId);
    const principalExport = visiblesExport ? await sucursalPrincipalId(negocioId) : null;
    const filtroSucExport = (alias) => {
      if (!visiblesExport) return { sql: '', params: [] };
      const col = (alias ? alias + '.' : '') + 'sucursal_id';
      return {
        sql: ` AND (${col} IN (${visiblesExport.map(() => '?').join(',')})${principalExport && visiblesExport.includes(Number(principalExport)) ? ` OR ${col} IS NULL` : ''})`,
        params: visiblesExport
      };
    };
    const columnasReporte = {
      inventario: [
        { nombre: 'Código', valor: f => f.codigo }, { nombre: 'Producto', valor: f => f.nombre }, { nombre: 'Categoría', valor: f => f.categoria },
        { nombre: 'Stock', valor: f => f.stock }, { nombre: 'Mínimo', valor: f => f.stock_minimo }, { nombre: 'Costo unitario', valor: f => '$' + Number(f.precio_compra || 0).toFixed(2) }, { nombre: 'Valor en stock', valor: f => '$' + Number(f.valor || 0).toFixed(2) }
      ],
      fiados: [
        { nombre: 'Cliente', valor: f => f.nombre }, { nombre: 'Teléfono', valor: f => f.telefono }, { nombre: 'Fiado acumulado', valor: f => '$' + Number(f.fiado || 0).toFixed(2) }, { nombre: 'Abonado', valor: f => '$' + Number(f.abonado || 0).toFixed(2) }, { nombre: 'Saldo pendiente actual', valor: f => '$' + Number(f.saldo || 0).toFixed(2) }
      ],
      compras: [
        { nombre: 'Fecha', valor: f => f.fecha }, { nombre: 'Proveedor', valor: f => f.proveedor }, { nombre: 'Factura', valor: f => f.numero_factura }, { nombre: 'Forma de pago', valor: f => f.forma_pago }, { nombre: 'Total', valor: f => '$' + Number(f.total || 0).toFixed(2) }, { nombre: 'Registró', valor: f => f.usuario }
      ],
      gastos: [
        { nombre: 'Fecha', valor: f => f.fecha }, { nombre: 'Categoría', valor: f => f.categoria }, { nombre: 'Descripción', valor: f => f.descripcion }, { nombre: 'Método', valor: f => f.metodo }, { nombre: 'Monto', valor: f => '$' + Number(f.monto || 0).toFixed(2) }, { nombre: 'Registró', valor: f => f.usuario_nombre }
      ],
      caja: [
        { nombre: 'Apertura', valor: f => f.apertura_en }, { nombre: 'Cierre', valor: f => f.cierre_en }, { nombre: 'Cajero', valor: f => f.usuario_nombre }, { nombre: 'Base', valor: f => '$' + Number(f.base_inicial || 0).toFixed(2) }, { nombre: 'Ventas', valor: f => '$' + Number(f.total_ventas || 0).toFixed(2) }, { nombre: 'Esperado', valor: f => '$' + Number(f.efectivo_esperado || 0).toFixed(2) }, { nombre: 'Contado', valor: f => '$' + Number(f.efectivo_contado || 0).toFixed(2) }, { nombre: 'Diferencia', valor: f => '$' + Number(f.diferencia || 0).toFixed(2) }
      ],
      comisiones: [
        { nombre: 'Mesero', valor: f => f.mesero }, { nombre: 'Ventas', valor: f => f.ventas }, { nombre: 'Base comisionable', valor: f => '$' + Number(f.base || 0).toFixed(2) }, { nombre: 'Comisión', valor: f => '$' + Number(f.comision || 0).toFixed(2) }, { nombre: 'Servicio', valor: f => '$' + Number(f.servicio || 0).toFixed(2) }
      ],
      auditoria: [
        { nombre: 'Fecha', valor: f => f.creado_en }, { nombre: 'Usuario', valor: f => f.usuario_nombre }, { nombre: 'Acción', valor: f => f.accion }, { nombre: 'Entidad', valor: f => f.entidad }, { nombre: 'ID', valor: f => f.entidad_id }, { nombre: 'Detalle', valor: f => f.detalle }
      ]
    };
    if (tipo === 'inventario') {
      filasReporte = await all(`SELECT p.codigo,p.nombre,COALESCE(c.nombre,'-') AS categoria,p.stock,p.stock_minimo,p.precio_compra,(p.stock*p.precio_compra) AS valor FROM productos p LEFT JOIN categorias c ON c.id=p.categoria_id WHERE p.negocio_id=? AND p.activo=1 ORDER BY p.nombre`, [negocioId]);
    } else if (tipo === 'fiados') {
      filasReporte = await all(`SELECT c.nombre,c.telefono,COALESCE(SUM(v.total),0) AS fiado,COALESCE(SUM(COALESCE(p.pagado,0)),0) AS abonado,COALESCE(SUM(v.total-COALESCE(p.pagado,0)),0) AS saldo FROM clientes c LEFT JOIN ventas v ON v.cliente_id=c.id AND v.negocio_id=c.negocio_id AND lower(v.tipo_pago) LIKE 'fiado%' LEFT JOIN (SELECT venta_id,SUM(monto) AS pagado FROM venta_pagos GROUP BY venta_id) p ON p.venta_id=v.id WHERE c.negocio_id=? AND c.activo=1 GROUP BY c.id,c.nombre,c.telefono ORDER BY saldo DESC,c.nombre`, [negocioId]);
    } else if (tipo === 'compras') {
      const f = filtroSucExport('c');
      filasReporte = await all(`SELECT date(c.fecha,'localtime') AS fecha,COALESCE(c.proveedor_nombre,'-') AS proveedor,c.numero_factura,c.forma_pago,c.total,COALESCE(c.usuario_nombre,'-') AS usuario FROM compras c WHERE c.negocio_id=? AND date(c.fecha,'localtime') BETWEEN ? AND ?${f.sql} ORDER BY c.fecha DESC`, [negocioId, desde, hasta, ...f.params]);
    } else if (tipo === 'gastos') {
      const f = filtroSucExport('g');
      filasReporte = await all(`SELECT date(g.fecha,'localtime') AS fecha,COALESCE(NULLIF(g.categoria,''),'General') AS categoria,g.descripcion,g.metodo,g.monto,COALESCE(g.usuario_nombre,'-') AS usuario_nombre FROM gastos g WHERE g.negocio_id=? AND date(g.fecha,'localtime') BETWEEN ? AND ?${f.sql} ORDER BY g.fecha DESC,g.id DESC`, [negocioId, desde, hasta, ...f.params]);
    } else if (tipo === 'caja') {
      const f = filtroSucExport('');
      filasReporte = await all(`SELECT * FROM cajas WHERE negocio_id=? AND date(COALESCE(cierre_en,apertura_en),'localtime') BETWEEN ? AND ?${f.sql} ORDER BY apertura_en DESC`, [negocioId, desde, hasta, ...f.params]);
    } else if (tipo === 'comisiones') {
      const f = filtroSucExport('');
      filasReporte = await all(`SELECT COALESCE(mesero_nombre,'Sin mesero') AS mesero,COUNT(*) AS ventas,COALESCE(SUM(subtotal-descuento),0) AS base,COALESCE(SUM(comision_monto),0) AS comision,COALESCE(SUM(propina),0) AS servicio FROM ventas WHERE negocio_id=? AND date(fecha,'localtime') BETWEEN ? AND ? AND (mesero_id IS NOT NULL OR COALESCE(mesero_nombre,'')<>'')${f.sql} GROUP BY mesero_id,mesero_nombre ORDER BY comision DESC`, [negocioId, desde, hasta, ...f.params]);
    } else if (tipo === 'auditoria') {
      const f = filtroSucExport('');
      filasReporte = await all(`SELECT datetime(creado_en,'localtime') AS creado_en,usuario_nombre,accion,entidad,entidad_id,detalle FROM auditoria WHERE negocio_id=? AND date(creado_en,'localtime') BETWEEN ? AND ?${f.sql} ORDER BY creado_en DESC`, [negocioId, desde, hasta, ...f.params]);
    } else if (tipo === 'ventas') {
      datos = await (async () => {
        const filtro = payload.rango || {};
        const d = String(filtro.desde || desde), h = String(filtro.hasta || hasta);
        const f = filtroSucExport('');
        const resumen = await get(`SELECT COUNT(*) AS cantidad,COALESCE(SUM(total),0) AS total FROM ventas WHERE negocio_id=? AND date(fecha,'localtime') BETWEEN ? AND ?${f.sql}`,[negocioId,d,h,...f.params]);
        return Object.assign({}, payload.datos || {}, { resumen: Object.assign({}, (payload.datos || {}).resumen || {}, resumen || {}), rango:{desde:d,hasta:h} });
      })();
    }
    const negocioReporte = await get('SELECT nombre_comercial, razon_social FROM negocios WHERE id=?', [negocioId]);
    const nombreNegocioReporte = negocioReporte && (negocioReporte.nombre_comercial || negocioReporte.razon_social) || 'Negocio';
    if (formato === 'csv') {
      const fila = (valores) => valores.map((v) => {
        const texto = String(v === undefined || v === null ? '' : v);
        return /[",;\n]/.test(texto) ? '"' + texto.replace(/"/g, '""') + '"' : texto;
      }).join(';');
      const lineas = [];
      lineas.push(fila(['REPORTE DE VENTAS']));
      lineas.push(fila(['Desde', desde, 'Hasta', hasta]));
      lineas.push([]);
      const r = datos.resumen || {};
      lineas.push(fila(['RESUMEN']));
      lineas.push(fila(['Ventas', 'Total vendido', 'Utilidad bruta', 'Gastos', 'Utilidad neta', 'Ticket promedio']));
      lineas.push(fila([r.cantidad || 0, Number(r.total || 0).toFixed(2), Number(r.utilidad || 0).toFixed(2), Number(r.gastos || 0).toFixed(2), Number(r.utilidadNeta || 0).toFixed(2), Number(r.ticketPromedio || 0).toFixed(2)]));
      lineas.push([]);
      if (datos.comparativo) {
        lineas.push(fila(['COMPARATIVO CON PERIODO ANTERIOR', datos.comparativo.desde + ' a ' + datos.comparativo.hasta]));
        lineas.push(fila(['Indicador', 'Periodo actual', 'Periodo anterior', 'Variacion %']));
        lineas.push(fila(['Total vendido', Number(r.total || 0).toFixed(2), Number(datos.comparativo.total || 0).toFixed(2), Number(datos.comparativo.variacionTotal || 0).toFixed(1)]));
        lineas.push(fila(['Utilidad bruta', Number(r.utilidad || 0).toFixed(2), Number(datos.comparativo.utilidad || 0).toFixed(2), Number(datos.comparativo.variacionUtilidad || 0).toFixed(1)]));
        lineas.push(fila(['Gastos', Number(r.gastos || 0).toFixed(2), Number(datos.comparativo.gastos || 0).toFixed(2), Number(datos.comparativo.variacionGastos || 0).toFixed(1)]));
        lineas.push(fila(['Utilidad neta', Number(r.utilidadNeta || 0).toFixed(2), Number(datos.comparativo.utilidadNeta || 0).toFixed(2), '']));
        lineas.push([]);
      }
      lineas.push(fila(['GASTOS POR CATEGORIA']));
      lineas.push(fila(['Categoría', 'Registros', 'Total']));
      (datos.gastosPorCategoria || []).forEach((f) => lineas.push(fila([f.categoria, f.cantidad, Number(f.total || 0).toFixed(2)])));
      lineas.push([]);
      lineas.push(fila(['VENTAS POR CAJERO']));
      lineas.push(fila(['Cajero', 'Ventas', 'Total', 'Utilidad']));
      (datos.porCajero || []).forEach((f) => lineas.push(fila([f.cajero, f.cantidad, Number(f.total || 0).toFixed(2), Number(f.utilidad || 0).toFixed(2)])));
      lineas.push([]);
      lineas.push(fila(['VENTAS POR METODO DE PAGO']));
      lineas.push(fila(['Método', 'Ventas', 'Total', 'Utilidad']));
      (datos.porMetodo || []).forEach((f) => lineas.push(fila([f.metodo, f.cantidad, Number(f.total || 0).toFixed(2), Number(f.utilidad || 0).toFixed(2)])));
      lineas.push([]);
      lineas.push(fila(['VENTAS POR DIA']));
      lineas.push(fila(['Día', 'Ventas', 'Total', 'Utilidad']));
      (datos.porDia || []).forEach((f) => lineas.push(fila([f.dia, f.cantidad, Number(f.total || 0).toFixed(2), Number(f.utilidad || 0).toFixed(2)])));
      lineas.push([]);
      lineas.push(fila(['PRODUCTOS MAS VENDIDOS']));
      lineas.push(fila(['Producto', 'Cantidad', 'Total', 'Utilidad']));
      (datos.productosTop || []).forEach((f) => lineas.push(fila([f.nombre, f.cantidad, Number(f.total || 0).toFixed(2), Number(f.utilidad || 0).toFixed(2)])));
      await fsp.writeFile(elegido.filePath, '\ufeff' + lineas.join('\r\n'), 'utf8');
      return { success: true, path: elegido.filePath };
    }

    const win = new BrowserWindow({ show: false, webPreferences: { nodeIntegration: false, contextIsolation: true } });
    try {
      let html = tipo === 'ventas'
        ? htmlReporte(datos)
        : htmlReporteTabla(titulos[tipo], desde, hasta, nombreNegocioReporte, columnasReporte[tipo], filasReporte);
      if (tipo === 'ventas') {
        const marca = String(nombreNegocioReporte).replace(/[^a-zA-Z0-9 áéíóúÁÉÍÓÚñÑ._-]/g, '').slice(0, 80);
        html = html.replace('</style>', 'body:before{content:"' + marca + '";position:fixed;z-index:-1;top:40%;left:0;width:100%;text-align:center;font-size:52px;font-weight:800;color:#4f46e5;opacity:.08;transform:rotate(-28deg)}@page{margin:16mm}</style>');
      }
      await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
      const pdf = await win.webContents.printToPDF({ printBackground: true, pageSize: 'A4' });
      await fsp.writeFile(elegido.filePath, pdf);
    } finally {
      if (!win.isDestroyed()) win.destroy();
    }
    return { success: true, path: elegido.filePath };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

// ==================== CAJA / COMPRAS / CLIENTES / AUDITORÍA ====================
ipcMain.handle('caja-estado', async (event, negocioId) => {
  if (!(await sesionPuedeModulo(negocioId, 'caja', 'venta'))) return respuestaSinPermiso();
  try {
    const caja = await cajaAbiertaDeSesion(negocioId);
    const visibles = await idsSucursalesVisibles(negocioId);
    const condHistorial = ["negocio_id = ?", "estado = 'CERRADA'"];
    const paramsHistorial = [negocioId];
    if (visibles) {
      condHistorial.push(`sucursal_id IN (${visibles.map(() => '?').join(',')})`);
      paramsHistorial.push(...visibles);
    }
    const historial = await all(
      `SELECT * FROM cajas WHERE ${condHistorial.join(' AND ')} ORDER BY cierre_en DESC, id DESC LIMIT 12`,
      paramsHistorial
    );
    if (!caja) return { success: true, abierta: false, caja: null, totales: null, movimientos: [], historial };
    const movimientos = await all(
      'SELECT * FROM caja_movimientos WHERE caja_id = ? ORDER BY id DESC LIMIT 60',
      [caja.id]
    );
    return { success: true, abierta: true, caja, totales: await totalesCaja(caja), movimientos, historial };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('abrir-caja', async (event, negocioId, data = {}) => {
  if (!(await sesionPuedeModulo(negocioId, 'caja', 'venta'))) return respuestaSinPermiso();
  try {
    if (!esVistaRootActiva()) {
      const claveValida = await verificarClaveMaestraNegocio(negocioId, data.password_maestra);
      if (!claveValida.success) return claveValida;
    }
    const abierta = await cajaAbiertaDeSesion(negocioId);

    if (abierta) return { success: false, error: 'Ya hay una caja abierta en esta sucursal. Ciérrala antes de abrir otra.', caja: abierta };
    const base = Number(data.base_inicial);
    if (!Number.isFinite(base) || base < 0) return { success: false, error: 'Escriba una base inicial válida' };
    const nombre = await nombreUsuarioSesion();
    const sucursalId = await sucursalDeSesion(negocioId);
    let res;
    await run('BEGIN IMMEDIATE');
    try {
      // Se vuelve a comprobar dentro de la transacción: dos aperturas
      // simultáneas no pueden crear dos cajas abiertas.
      const abiertaTx = await cajaAbiertaDeSesion(negocioId);
      if (abiertaTx) {
        await run('ROLLBACK');
        return { success: false, error: 'Ya hay una caja abierta en esta sucursal. Ciérrala antes de abrir otra.', caja: abiertaTx };
      }
      res = await run(
        'INSERT INTO cajas (negocio_id, sucursal_id, usuario_id, usuario_nombre, base_inicial, estado) VALUES (?,?,?,?,?,?)',
        [negocioId, sucursalId, sesionActual.usuarioId || null, nombre, base, 'ABIERTA']
      );
      await run('COMMIT');
    } catch (e) {
      try { await run('ROLLBACK'); } catch (_) {}
      throw e;
    }
    await registrarAuditoria(negocioId, 'abrir_caja', 'caja', res.lastID, 'Base inicial: $' + base.toFixed(2));
    programarRespaldoDiferido();
    return { success: true, cajaId: res.lastID };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('cerrar-caja', async (event, negocioId, data = {}) => {
  if (!(await sesionPuedeModulo(negocioId, 'caja', 'venta'))) return respuestaSinPermiso();
  try {
    if (!esVistaRootActiva()) {
      const claveValida = await verificarClaveMaestraNegocio(negocioId, data.password_maestra);
      if (!claveValida.success) return claveValida;
    }
    const caja = await get(
      "SELECT * FROM cajas WHERE id = ? AND negocio_id = ? AND estado = 'ABIERTA'",

      [Number(data.caja_id), negocioId]
    );
    if (!caja) return { success: false, error: 'No se encontró una caja abierta' };
    if (!(await puedeVerSucursal(negocioId, caja.sucursal_id))) return { success: false, error: 'No tienes permiso para cerrar la caja de esa sucursal.' };
    const contado = Number(data.efectivo_contado);
    if (!Number.isFinite(contado) || contado < 0) return { success: false, error: 'Escriba el efectivo contado' };
    await run('BEGIN IMMEDIATE');
    let t;
    let diferencia;
    try {
      t = await totalesCaja(caja);
      diferencia = contado - t.esperado;
      const res = await run(
        `UPDATE cajas SET cierre_en = datetime('now'), total_ventas = ?, cantidad_ventas = ?,
          efectivo_esperado = ?, efectivo_contado = ?, diferencia = ?, notas = ?, estado = 'CERRADA'
         WHERE id = ? AND negocio_id = ? AND estado = 'ABIERTA'`,
        [t.totalVentas, t.cantidadVentas, t.esperado, contado, diferencia, data.notas || null, caja.id, negocioId]
      );
      if (!res.changes) throw new Error('La caja ya fue cerrada por otra ventana.');
      await run('COMMIT');
    } catch (e) {
      try { await run('ROLLBACK'); } catch (_) {}
      throw e;
    }
    await registrarAuditoria(
      negocioId,
      'cerrar_caja',
      'caja',
      caja.id,
      'Esperado: $' + t.esperado.toFixed(2) + ' · Contado: $' + contado.toFixed(2) + ' · Diferencia: $' + diferencia.toFixed(2)
    );
    programarRespaldoDiferido();
    return { success: true, totales: t, efectivo_contado: contado, diferencia };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('add-caja-movimiento', async (event, negocioId, data = {}) => {
  if (!(await sesionPuedeModulo(negocioId, 'caja', 'venta'))) return respuestaSinPermiso();
  try {
    if (!esVistaRootActiva()) {
      const verificacionClave = await verificarClaveMaestraNegocio(negocioId, data.password_maestra);
      if (!verificacionClave.success) return { success: false, error: verificacionClave.error || 'La contraseña maestra no es correcta' };
    }
    const caja = await cajaAbiertaDeSesion(negocioId);

    if (!caja) return { success: false, error: 'Abre la caja antes de registrar un movimiento' };
    const tipo = String(data.tipo || '').toUpperCase() === 'RETIRO' ? 'RETIRO' : 'INGRESO';
    const monto = Number(data.monto);
    if (!Number.isFinite(monto) || monto <= 0) return { success: false, error: 'Escriba un monto válido' };
    const motivo = String(data.motivo || '').trim();
    if (!motivo) return { success: false, error: 'Escriba el motivo del movimiento' };
    const nombre = await nombreUsuarioSesion();
    const res = await run(
      'INSERT INTO caja_movimientos (negocio_id, caja_id, tipo, monto, motivo, usuario_id, usuario_nombre) VALUES (?,?,?,?,?,?,?)',
      [negocioId, caja.id, tipo, monto, motivo, sesionActual.usuarioId || null, nombre]
    );
    await registrarAuditoria(negocioId, tipo === 'INGRESO' ? 'ingreso_caja' : 'retiro_caja', 'caja_movimiento', res.lastID, motivo + ' · $' + monto.toFixed(2));
    programarRespaldoDiferido();
    return { success: true, id: res.lastID };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('get-cajas', async (event, negocioId) => {
  if (!(await sesionPuedeModulo(negocioId, 'caja', 'venta'))) return [];
  try {
    const visibles = await idsSucursalesVisibles(negocioId);
    if (visibles) {
      return await all(
        `SELECT * FROM cajas WHERE negocio_id = ? AND sucursal_id IN (${visibles.map(() => '?').join(',')}) ORDER BY id DESC LIMIT 200`,
        [negocioId, ...visibles]
      );
    }
    return await all('SELECT * FROM cajas WHERE negocio_id = ? ORDER BY id DESC LIMIT 200', [negocioId]);
  } catch (e) {
    return [];
  }
});

// ---------- PROVEEDORES Y COMPRAS ----------
ipcMain.handle('get-proveedores', async (event, negocioId) => {
  if (!(await sesionPuedeModulo(negocioId, 'compras'))) return [];
  try {
    return await all('SELECT * FROM proveedores WHERE negocio_id = ? AND activo = 1 ORDER BY nombre', [negocioId]);
  } catch (e) {
    return [];
  }
});

ipcMain.handle('add-proveedor', async (event, negocioId, data = {}) => {
  if (!(await sesionPuedeModulo(negocioId, 'compras'))) return respuestaSinPermiso();
  try {
    const nombre = String(data.nombre || '').trim();
    if (nombre.length < 2) return { success: false, error: 'Escriba el nombre del proveedor' };
    const res = await run(
      'INSERT INTO proveedores (negocio_id, nombre, telefono, correo, direccion, notas) VALUES (?,?,?,?,?,?)',
      [negocioId, nombre, data.telefono || null, data.correo || null, data.direccion || null, data.notas || null]
    );
    await registrarAuditoria(negocioId, 'crear_proveedor', 'proveedor', res.lastID, nombre);
    programarRespaldoDiferido();
    return { success: true, id: res.lastID };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('update-proveedor', async (event, negocioId, data = {}) => {
  if (!(await sesionPuedeModulo(negocioId, 'compras'))) return respuestaSinPermiso();
  try {
    const nombre = String(data.nombre || '').trim();
    if (!data.id || nombre.length < 2) return { success: false, error: 'Datos del proveedor incompletos' };
    await run(
      'UPDATE proveedores SET nombre=?, telefono=?, correo=?, direccion=?, notas=? WHERE id=? AND negocio_id=?',
      [nombre, data.telefono || null, data.correo || null, data.direccion || null, data.notas || null, data.id, negocioId]
    );
    await registrarAuditoria(negocioId, 'editar_proveedor', 'proveedor', data.id, nombre);
    programarRespaldoDiferido();
    return { success: true };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('delete-proveedor', async (event, negocioId, id) => {
  if (!(await sesionPuedeModulo(negocioId, 'compras'))) return respuestaSinPermiso();
  try {
    const prov = await get('SELECT nombre FROM proveedores WHERE id = ? AND negocio_id = ?', [id, negocioId]);
    await run('UPDATE proveedores SET activo = 0 WHERE id = ? AND negocio_id = ?', [id, negocioId]);
    await registrarAuditoria(negocioId, 'eliminar_proveedor', 'proveedor', id, prov ? prov.nombre : '');
    programarRespaldoDiferido();
    return { success: true };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('registrar-compra', async (event, negocioId, data = {}) => {
  if (!(await sesionPuedeModulo(negocioId, 'compras'))) return respuestaSinPermiso();
  const items = Array.isArray(data.items) ? data.items : [];
  try {
    const preparacion = prepararCompra(items);
    const preparados = preparacion.items;
    const total = preparacion.total;
    for (const item of preparados) {
      const producto = await get('SELECT id, nombre FROM productos WHERE id = ? AND negocio_id = ?', [item.producto_id, negocioId]);
      if (!producto) return { success: false, error: 'Uno de los productos no existe en este negocio' };
      item.nombre = producto.nombre;
    }
    let proveedorId = data.proveedor_id ? Number(data.proveedor_id) : null;
    let proveedorNombre = String(data.proveedor_nombre || '').trim();
    if (proveedorId) {
      const prov = await get('SELECT id, nombre FROM proveedores WHERE id = ? AND negocio_id = ? AND activo = 1', [proveedorId, negocioId]);
      if (!prov) return { success: false, error: 'El proveedor no existe' };
      proveedorNombre = prov.nombre;
    }
    if (!proveedorNombre) return { success: false, error: 'Seleccione o escriba el proveedor' };


    const nombreUsuario = await nombreUsuarioSesion();
    const destino = await resolverDestinoSucursal(negocioId, data.sucursal_id, data.bodega_id);
    await run('BEGIN IMMEDIATE');
    let compraId;
    try {
      const res = await run(
        `INSERT INTO compras (negocio_id, proveedor_id, proveedor_nombre, numero_factura, fecha, sucursal_id, bodega_id, subtotal, total, forma_pago, observaciones, usuario_id, usuario_nombre)
         VALUES (?,?,?,?,COALESCE(?, datetime('now')),?,?,?,?,?,?,?,?)`,
        [negocioId, proveedorId, proveedorNombre, data.numero_factura || null, data.fecha || null, destino ? destino.sucursal.id : null, destino ? destino.bodega.id : null, total, total, data.forma_pago || 'efectivo', data.observaciones || null, sesionActual.usuarioId || null, nombreUsuario]
      );
      compraId = res.lastID;
      for (const item of preparados) {
        await run(
          'INSERT INTO compra_detalle (compra_id, producto_id, nombre, cantidad, costo_unitario, subtotal, lote, fecha_vencimiento) VALUES (?,?,?,?,?,?,?,?)',
          [compraId, item.producto_id, item.nombre, item.cantidad, item.costo_unitario, item.subtotal, item.lote, item.fecha_vencimiento]
        );
        await run(
          'UPDATE productos SET stock = stock + ?, precio_compra = ? WHERE id = ? AND negocio_id = ?',
          [item.cantidad, item.costo_unitario, item.producto_id, negocioId]
        );
        await reponerStockBodega(destino, item.producto_id, item.cantidad);
        if (item.lote || item.fecha_vencimiento) {
          await run(
            'INSERT INTO lotes (negocio_id, producto_id, producto_nombre, compra_id, lote, cantidad, cantidad_inicial, fecha_vencimiento) VALUES (?,?,?,?,?,?,?,?)',
            [negocioId, item.producto_id, item.nombre, compraId, item.lote, item.cantidad, item.cantidad, item.fecha_vencimiento]
          );
        }
      }
      await run('COMMIT');
    } catch (e) {
      try { await run('ROLLBACK'); } catch (_) {}
      throw e;
    }
    await registrarAuditoria(negocioId, 'registrar_compra', 'compra', compraId, proveedorNombre + ' · ' + preparados.length + ' producto(s) · $' + total.toFixed(2));
    programarRespaldoDiferido(true);
    return { success: true, compraId, total };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('get-compras', async (event, negocioId, filtro = {}) => {
  if (!(await sesionPuedeModulo(negocioId, 'compras'))) return [];
  try {
    const condiciones = ['c.negocio_id = ?'];
    const params = [negocioId];
    const visibles = await idsSucursalesVisibles(negocioId);
    if (visibles) {
      const principal = await sucursalPrincipalId(negocioId);
      condiciones.push(`(c.sucursal_id IN (${visibles.map(() => '?').join(',')})${principal && visibles.includes(Number(principal)) ? ' OR c.sucursal_id IS NULL' : ''})`);
      params.push(...visibles);
    }
    if (filtro.desde) { condiciones.push('date(c.fecha) >= ?'); params.push(filtro.desde); }
    if (filtro.hasta) { condiciones.push('date(c.fecha) <= ?'); params.push(filtro.hasta); }
    return await all(
      `SELECT c.*, datetime(c.fecha, 'localtime') AS fecha_local,
              (SELECT COUNT(*) FROM compra_detalle d WHERE d.compra_id = c.id) AS productos
       FROM compras c WHERE ${condiciones.join(' AND ')}
       ORDER BY c.fecha DESC, c.id DESC LIMIT 300`,
      params
    );
  } catch (e) {
    return [];
  }
});

ipcMain.handle('get-compra-detalle', async (event, negocioId, compraId) => {
  if (!(await sesionPuedeModulo(negocioId, 'compras'))) return [];
  try {
    return await all(
      `SELECT d.* FROM compra_detalle d JOIN compras c ON c.id = d.compra_id
       WHERE d.compra_id = ? AND c.negocio_id = ? ORDER BY d.id`,
      [compraId, negocioId]
    );
  } catch (e) {
    return [];
  }
});

ipcMain.handle('get-lotes', async (event, negocioId) => {
  if (!(await sesionPuedeModulo(negocioId, 'compras', 'reportes', 'productos'))) return [];
  try {
    return await all(
      `SELECT *, CAST(julianday(fecha_vencimiento) - julianday(date('now')) AS INTEGER) AS dias_restantes
       FROM lotes WHERE negocio_id = ? AND cantidad > 0 AND fecha_vencimiento IS NOT NULL
       ORDER BY fecha_vencimiento ASC LIMIT 300`,
      [negocioId]
    );
  } catch (e) {
    return [];
  }
});

// ---------- DEVOLUCIONES ----------
ipcMain.handle('registrar-devolucion', async (event, negocioId, data = {}) => {
  if (!(await sesionPuedeModulo(negocioId, 'historial', 'venta', 'reportes'))) return respuestaSinPermiso();
  try {
    const ventaId = Number(data.venta_id);
    const venta = await get('SELECT * FROM ventas WHERE id = ? AND negocio_id = ?', [ventaId, negocioId]);
    if (!venta) return { success: false, error: 'La venta no existe' };
    const items = Array.isArray(data.items) ? data.items : [];
    const originales = await all('SELECT * FROM venta_detalle WHERE venta_id = ? ORDER BY id', [ventaId]);
    const devueltosPrevios = await all(
      `SELECT dd.producto_id, COALESCE(SUM(dd.cantidad), 0) AS cantidad
       FROM devolucion_detalle dd JOIN devoluciones d ON d.id = dd.devolucion_id
       WHERE d.venta_id = ? AND d.negocio_id = ? GROUP BY dd.producto_id`,
      [ventaId, negocioId]
    );
    const preparacion = prepararDevolucion(items, originales, devueltosPrevios);
    const preparados = preparacion.items;
    const total = preparacion.total;
    const metodo = String(data.metodo || 'efectivo').toLowerCase() === 'nota_credito' ? 'nota_credito' : 'efectivo';
    const nombre = await nombreUsuarioSesion();
    const caja = metodo === 'efectivo' ? await cajaAbiertaDeSesion(negocioId) : null;
    if (metodo === 'efectivo' && sesionActual.tipo !== 'root' && !esVistaRootActiva() && !caja) {
      return { success: false, codigo: 'CAJA_CERRADA', error: 'Abre la caja para devolver dinero en efectivo.' };
    }
    const destino = await resolverDestinoSucursal(negocioId, venta.sucursal_id, venta.bodega_id);
    await run('BEGIN IMMEDIATE');
    let devolucionId;
    try {
      const res = await run(
        `INSERT INTO devoluciones (negocio_id, venta_id, caja_id, sucursal_id, bodega_id, motivo, metodo, total, usuario_id, usuario_nombre)
         VALUES (?,?,?,?,?,?,?,?,?,?)`,
        [negocioId, ventaId, caja ? caja.id : null, destino ? destino.sucursal.id : null, destino ? destino.bodega.id : null, String(data.motivo || '').trim() || null, metodo, total, sesionActual.usuarioId || null, nombre]
      );
      devolucionId = res.lastID;
      const previosTx = await all(
        `SELECT dd.producto_id, COALESCE(SUM(dd.cantidad), 0) AS cantidad
         FROM devolucion_detalle dd JOIN devoluciones d ON d.id = dd.devolucion_id
         WHERE d.venta_id = ? AND d.negocio_id = ? GROUP BY dd.producto_id`,
        [ventaId, negocioId]
      );
      prepararDevolucion(items, originales, previosTx);
      for (const item of preparados) {
        await run(
          'INSERT INTO devolucion_detalle (devolucion_id, producto_id, nombre, cantidad, precio_unitario, subtotal) VALUES (?,?,?,?,?,?)',
          [devolucionId, item.producto_id, item.nombre, item.cantidad, item.precio_unitario, item.subtotal]
        );
        await run('UPDATE productos SET stock = stock + ? WHERE id = ? AND negocio_id = ?', [item.cantidad, item.producto_id, negocioId]);
        await reponerStockBodega(destino, item.producto_id, item.cantidad);
        await devolverLotes(negocioId, item.producto_id, item.cantidad);
      }
      await run('COMMIT');
    } catch (e) {
      try { await run('ROLLBACK'); } catch (_) {}
      throw e;
    }
    await registrarAuditoria(negocioId, 'registrar_devolucion', 'devolucion', devolucionId, 'Venta #' + ventaId + ' · ' + preparados.length + ' producto(s) · $' + total.toFixed(2));
    programarRespaldoDiferido(true);
    return { success: true, devolucionId, total, metodo };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('get-devoluciones', async (event, negocioId, filtro = {}) => {
  if (!(await sesionPuedeModulo(negocioId, 'historial', 'reportes', 'venta'))) return [];
  try {
    const condiciones = ['d.negocio_id = ?'];
    const params = [negocioId];
    const visibles = await idsSucursalesVisibles(negocioId);
    if (visibles) {
      const principal = await sucursalPrincipalId(negocioId);
      condiciones.push(`(d.sucursal_id IN (${visibles.map(() => '?').join(',')})${principal && visibles.includes(Number(principal)) ? ' OR d.sucursal_id IS NULL' : ''})`);
      params.push(...visibles);
    }
    if (filtro.desde) { condiciones.push("date(d.creado_en, 'localtime') >= ?"); params.push(filtro.desde); }
    if (filtro.hasta) { condiciones.push("date(d.creado_en, 'localtime') <= ?"); params.push(filtro.hasta); }
    if (filtro.venta_id) { condiciones.push('d.venta_id = ?'); params.push(Number(filtro.venta_id)); }
    const filas = await all(
      `SELECT d.*, datetime(d.creado_en, 'localtime') AS fecha_local,
              (SELECT COUNT(*) FROM devolucion_detalle dd WHERE dd.devolucion_id = d.id) AS productos
       FROM devoluciones d WHERE ${condiciones.join(' AND ')}
       ORDER BY d.id DESC LIMIT 200`,
      params
    );
    for (const fila of filas) {
      fila.items = await all('SELECT * FROM devolucion_detalle WHERE devolucion_id = ? ORDER BY id', [fila.id]);
    }
    return filas;
  } catch (e) {
    return [];
  }
});

async function puedeGestionarSucursales(negocioId) {
  return (await sesionPuedeModulo(negocioId, 'sucursales')) && sesionEsAdminNegocio(negocioId) && await sesionEsAdminPrincipal(negocioId);
}

ipcMain.handle('sucursales-permisos', async (event, negocioId) => {
  const puedeVer = await sesionPuedeModulo(negocioId, 'sucursales');

  // No consultar ni devolver metadatos de un negocio si la sesión no puede verlo.
  if (!puedeVer) {
    return {
      puedeVer: false,
      puedeEditar: false,
      esPrincipal: false,
      sucursalId: null,
      maxAdicionales: 0,
      registradas: 0
    };
  }

  const idNegocio = Number(negocioId);
  const maxAdicionales = await limiteSucursalesNegocio(idNegocio);
  const conteo = await get(
    'SELECT COUNT(*) AS c FROM sucursales WHERE negocio_id = ? AND es_principal = 0',
    [idNegocio]
  );
  return {
    puedeVer: true,
    puedeEditar: await puedeGestionarSucursales(idNegocio),
    esPrincipal: await sesionEsAdminPrincipal(idNegocio),
    sucursalId: sucursalIdSesion(),
    maxAdicionales,
    registradas: Number(conteo && conteo.c) || 0
  };
});

ipcMain.handle('sucursal-vista-estado', async () => {
  try {
    const negocioId = Number(sesionActual.negocioId);
    const id = negocioId ? await sucursalVistaSesion(negocioId) : null;
    if (!id) return { success: true, sucursalId: null, nombre: '' };
    const s = await get('SELECT id, nombre FROM sucursales WHERE id = ?', [id]);
    return { success: true, sucursalId: id, nombre: s ? s.nombre : '' };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('sucursal-vista-entrar', async (event, negocioId, sucursalId) => {
  try {
    const idNegocio = Number(negocioId);
    if (!(await puedeGestionarSucursales(idNegocio))) return respuestaSinPermiso();
    const sucursal = await get('SELECT id, nombre FROM sucursales WHERE id = ? AND negocio_id = ?', [Number(sucursalId), idNegocio]);
    if (!sucursal) return { success: false, error: 'La sucursal no existe en este negocio.' };
    sesionActual.sucursal_vista_id = Number(sucursal.id);
    return { success: true, sucursalId: Number(sucursal.id), nombre: sucursal.nombre };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('sucursal-vista-salir', async () => {
  if (sesionActual.tipo !== 'negocio' && sesionActual.tipo !== 'root') return { success: false, error: 'Sesión no válida.' };
  sesionActual.sucursal_vista_id = null;
  return { success: true };
});

ipcMain.handle('get-sucursales', async (event, negocioId) => {
  if (!(await sesionPuedeModulo(negocioId, 'sucursales'))) return [];
  try {
    const visibles = await idsSucursalesVisibles(negocioId, { ignorarVista: true, todasSiPrincipal: true });
    let filas = await all(
      `SELECT s.*,
              (SELECT sp.nombre FROM sucursales sp WHERE sp.id = s.sucursal_padre_id) AS sucursal_padre_nombre,
              (SELECT COUNT(*) FROM bodegas b WHERE b.sucursal_id = s.id AND b.activa = 1) AS bodegas
       FROM sucursales s WHERE s.negocio_id = ? ORDER BY s.es_principal DESC, COALESCE(s.sucursal_padre_id, 0) ASC, s.nombre`,
      [negocioId]
    );
    if (visibles) filas = filas.filter((s) => visibles.includes(Number(s.id)));
    return filas.map((fila) => {
      const { password_maestra_hash, password_maestra_visible, ...resto } = fila;
      return Object.assign(resto, { clave_maestra_configurada: !!password_maestra_hash });
    });
  } catch (e) {
    return [];
  }
});

ipcMain.handle('add-sucursal', async (event, negocioId, data = {}) => {
  if (!(await puedeGestionarSucursales(negocioId)) || !(await sesionEsAdminPrincipal(negocioId))) return respuestaSinPermiso();
  const nombre = String(data.nombre || '').trim();
  if (!nombre) return { success: false, error: 'El nombre de la sucursal es obligatorio.' };
  try {
    const modulosNegocio = await modulosDeNegocio(negocioId);
    if (!modulosNegocio || !modulosNegocio.includes('sucursales')) {
      return { success: false, error: 'La membresía del negocio no incluye el módulo de sucursales.' };
    }
    let principalId = await sucursalPrincipalId(negocioId);
    if (!principalId) {
      const principal = await asegurarSucursalPrincipal(negocioId);
      principalId = principal && principal.sucursal ? principal.sucursal.id : null;
    }
    const maximo = await limiteSucursalesNegocio(negocioId);
    const conteo = await get('SELECT COUNT(*) AS c FROM sucursales WHERE negocio_id = ? AND es_principal = 0', [negocioId]);
    if (limiteSucursalesAlcanzado(conteo && conteo.c, maximo)) {
      return { success: false, error: maximo > 0
        ? 'La membresía permite máximo ' + maximo + ' sucursales adicionales a la principal (' + (maximo + 1) + ' en total). Elimina una sucursal para registrar otra.'
        : 'La membresía de este negocio no permite registrar sucursales adicionales.' };
    }
    const res = await run(
      'INSERT INTO sucursales (negocio_id, sucursal_padre_id, codigo, nombre, razon_social, propietario, direccion, ciudad, telefono, correo, rfc, whatsapp, activa, es_principal) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,0)',
      [
        negocioId, principalId, String(data.codigo || '').trim() || null, nombre,
        String(data.razon_social || '').trim() || null,
        String(data.propietario || '').trim() || null,
        String(data.direccion || '').trim() || null,
        String(data.ciudad || '').trim() || null,
        String(data.telefono || '').trim() || null,
        String(data.correo || '').trim() || null,
        String(data.rfc || '').trim() || null,
        String(data.whatsapp || '').trim() || null,
        data.activa === false || data.activa === '0' ? 0 : 1
      ]
    );
    await registrarAuditoria(negocioId, 'crear_sucursal', 'sucursal', res.lastID, nombre);
    programarRespaldoDiferido();
    return { success: true, id: res.lastID };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('update-sucursal', async (event, negocioId, data = {}) => {
  if (!(await puedeGestionarSucursales(negocioId)) || !(await sesionEsAdminPrincipal(negocioId))) return respuestaSinPermiso();
  const id = Number(data.id);
  try {
    const actual = await get('SELECT * FROM sucursales WHERE id = ? AND negocio_id = ?', [id, negocioId]);
    if (!actual) return { success: false, error: 'La sucursal no existe.' };
    const activa = data.activa === false || data.activa === '0' ? 0 : 1;
    if (Number(actual.es_principal) === 1 && !activa) return { success: false, error: 'La sucursal principal no se puede desactivar.' };
    const nombre = String(data.nombre || '').trim();
    if (!nombre) return { success: false, error: 'El nombre de la sucursal es obligatorio.' };
    await run(
      `UPDATE sucursales SET codigo = ?, nombre = ?, razon_social = ?, propietario = ?, direccion = ?, ciudad = ?,
         telefono = ?, correo = ?, rfc = ?, whatsapp = ?, activa = ? WHERE id = ? AND negocio_id = ?`,
      [
        String(data.codigo || '').trim() || null, nombre,
        String(data.razon_social || '').trim() || null,
        String(data.propietario || '').trim() || null,
        String(data.direccion || '').trim() || null,
        String(data.ciudad || '').trim() || null,
        String(data.telefono || '').trim() || null,
        String(data.correo || '').trim() || null,
        String(data.rfc || '').trim() || null,
        String(data.whatsapp || '').trim() || null,
        activa, id, negocioId
      ]
    );
    await registrarAuditoria(negocioId, 'editar_sucursal', 'sucursal', id, nombre);
    programarRespaldoDiferido();
    return { success: true };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('delete-sucursal', async (event, negocioId, id) => {
  if (!(await puedeGestionarSucursales(negocioId)) || !(await sesionEsAdminPrincipal(negocioId))) return respuestaSinPermiso();
  const sucursalId = Number(id);
  try {
    const actual = await get('SELECT * FROM sucursales WHERE id = ? AND negocio_id = ?', [sucursalId, negocioId]);
    if (!actual) return { success: false, error: 'La sucursal no existe.' };
    if (Number(actual.es_principal) === 1) return { success: false, error: 'La sucursal principal no se puede eliminar.' };
    const bodegas = await get('SELECT COUNT(*) AS c FROM bodegas WHERE sucursal_id = ?', [sucursalId]);
    if (bodegas && Number(bodegas.c) > 0) return { success: false, error: 'Elimina primero las bodegas de esta sucursal.' };
    await run('DELETE FROM sucursales WHERE id = ? AND negocio_id = ?', [sucursalId, negocioId]);
    await registrarAuditoria(negocioId, 'eliminar_sucursal', 'sucursal', sucursalId, actual.nombre);
    programarRespaldoDiferido();
    return { success: true };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('get-bodegas', async (event, negocioId, filtro = {}) => {
  if (!(await sesionPuedeModulo(negocioId, 'sucursales'))) return [];
  try {
    const condiciones = ['b.negocio_id = ?'];
    const params = [negocioId];
    const sucursalId = filtro && typeof filtro === 'object' ? filtro.sucursal_id : filtro;
    if (sucursalId) { condiciones.push('b.sucursal_id = ?'); params.push(Number(sucursalId)); }
    const visibles = await idsSucursalesVisibles(negocioId, { todasSiPrincipal: true });
    if (visibles) condiciones.push(`b.sucursal_id IN (${visibles.map(() => '?').join(',')})`), params.push(...visibles);
    return await all(
      `SELECT b.*, s.nombre AS sucursal_nombre,
              (SELECT COALESCE(SUM(sb.cantidad), 0) FROM stock_bodega sb WHERE sb.bodega_id = b.id) AS unidades
       FROM bodegas b JOIN sucursales s ON s.id = b.sucursal_id
       WHERE ${condiciones.join(' AND ')} ORDER BY s.nombre, b.nombre`,
      params
    );
  } catch (e) {
    return [];
  }
});

ipcMain.handle('add-bodega', async (event, negocioId, data = {}) => {
  if (!(await puedeGestionarSucursales(negocioId))) return respuestaSinPermiso();
  const nombre = String(data.nombre || '').trim();
  const sucursalId = Number(data.sucursal_id);
  if (!nombre) return { success: false, error: 'El nombre de la bodega es obligatorio.' };
  try {
    const sucursal = await get('SELECT id FROM sucursales WHERE id = ? AND negocio_id = ? AND activa = 1', [sucursalId, negocioId]);
    if (!sucursal) return { success: false, error: 'La sucursal seleccionada no existe.' };
    if (!(await puedeVerSucursal(negocioId, sucursalId))) return { success: false, error: 'No tienes permiso para crear bodegas en esa sucursal.' };
    const res = await run(
      'INSERT INTO bodegas (negocio_id, sucursal_id, codigo, nombre, tipo, activa) VALUES (?,?,?,?,?,1)',
      [negocioId, sucursalId, String(data.codigo || '').trim() || null, nombre, String(data.tipo || 'general').trim() || 'general']
    );
    await registrarAuditoria(negocioId, 'crear_bodega', 'bodega', res.lastID, nombre);
    programarRespaldoDiferido();
    return { success: true, id: res.lastID };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('update-bodega', async (event, negocioId, data = {}) => {
  if (!(await puedeGestionarSucursales(negocioId))) return respuestaSinPermiso();
  const id = Number(data.id);
  try {
    const actual = await get('SELECT * FROM bodegas WHERE id = ? AND negocio_id = ?', [id, negocioId]);
    if (!actual) return { success: false, error: 'La bodega no existe.' };
    if (!(await puedeVerSucursal(negocioId, actual.sucursal_id))) return { success: false, error: 'No tienes permiso para editar esa bodega.' };
    const activa = data.activa === false || data.activa === '0' ? 0 : 1;
    if (String(actual.tipo || '').toLowerCase() === 'principal' && !activa) return { success: false, error: 'La bodega principal no se puede desactivar.' };
    const nombre = String(data.nombre || '').trim();
    if (!nombre) return { success: false, error: 'El nombre de la bodega es obligatorio.' };
    await run(
      'UPDATE bodegas SET codigo = ?, nombre = ?, tipo = ?, activa = ? WHERE id = ? AND negocio_id = ?',
      [String(data.codigo || '').trim() || null, nombre, String(data.tipo || actual.tipo || 'general').trim() || 'general', activa, id, negocioId]
    );
    await registrarAuditoria(negocioId, 'editar_bodega', 'bodega', id, nombre);
    programarRespaldoDiferido();
    return { success: true };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('delete-bodega', async (event, negocioId, id) => {
  if (!(await puedeGestionarSucursales(negocioId))) return respuestaSinPermiso();
  const bodegaId = Number(id);
  try {
    const actual = await get('SELECT * FROM bodegas WHERE id = ? AND negocio_id = ?', [bodegaId, negocioId]);
    if (!actual) return { success: false, error: 'La bodega no existe.' };
    if (!(await puedeVerSucursal(negocioId, actual.sucursal_id))) return { success: false, error: 'No tienes permiso para eliminar esa bodega.' };
    if (String(actual.tipo || '').toLowerCase() === 'principal') return { success: false, error: 'La bodega principal no se puede eliminar.' };
    const stock = await get('SELECT COALESCE(SUM(cantidad), 0) AS c FROM stock_bodega WHERE bodega_id = ?', [bodegaId]);
    if (stock && Number(stock.c) > 0.0001) return { success: false, error: 'La bodega aún tiene inventario. Transfiere el stock antes de eliminarla.' };
    await run('DELETE FROM stock_bodega WHERE bodega_id = ?', [bodegaId]);
    await run('DELETE FROM bodegas WHERE id = ? AND negocio_id = ?', [bodegaId, negocioId]);
    await registrarAuditoria(negocioId, 'eliminar_bodega', 'bodega', bodegaId, actual.nombre);
    programarRespaldoDiferido();
    return { success: true };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('get-stock-bodegas', async (event, negocioId) => {
  if (!(await sesionPuedeModulo(negocioId, 'sucursales'))) return [];
  try {
    const visibles = await idsSucursalesVisibles(negocioId, { todasSiPrincipal: true });
    const condiciones = ['sb.negocio_id = ?', 'b.activa = 1', 's.activa = 1'];
    const params = [negocioId];
    if (visibles) {
      condiciones.push(`s.id IN (${visibles.map(() => '?').join(',')})`);
      params.push(...visibles);
    }
    return await all(
      `SELECT sb.bodega_id, b.nombre AS bodega_nombre, b.sucursal_id, s.nombre AS sucursal_nombre,
              sb.producto_id, p.nombre AS producto_nombre, sb.cantidad
       FROM stock_bodega sb
       JOIN bodegas b ON b.id = sb.bodega_id
       JOIN sucursales s ON s.id = b.sucursal_id
       JOIN productos p ON p.id = sb.producto_id
       WHERE ${condiciones.join(' AND ')}
       ORDER BY s.nombre, b.nombre, p.nombre`,
      params
    );
  } catch (e) {
    return [];
  }
});

ipcMain.handle('registrar-transferencia', async (event, negocioId, data = {}) => {
  if (!(await puedeGestionarSucursales(negocioId))) return respuestaSinPermiso();
  try {
    const origenId = Number(data.bodega_origen_id);
    const destinoBodegaId = Number(data.bodega_destino_id);
    if (!origenId || !destinoBodegaId || origenId === destinoBodegaId) return { success: false, error: 'Selecciona bodegas de origen y destino diferentes.' };
    const origen = await get('SELECT * FROM bodegas WHERE id = ? AND negocio_id = ? AND activa = 1', [origenId, negocioId]);
    const destinoBodega = await get('SELECT * FROM bodegas WHERE id = ? AND negocio_id = ? AND activa = 1', [destinoBodegaId, negocioId]);
    if (!origen || !destinoBodega) return { success: false, error: 'Una de las bodegas seleccionadas no existe o está inactiva.' };
    if (!(await puedeVerSucursal(negocioId, origen.sucursal_id)) || !(await puedeVerSucursal(negocioId, destinoBodega.sucursal_id))) {
      return { success: false, error: 'No tienes permiso para transferir entre esas sucursales.' };
    }
    const stock = await all('SELECT producto_id, cantidad FROM stock_bodega WHERE negocio_id = ? AND bodega_id = ?', [negocioId, origenId]);
    const preparados = validarTransferencia(data.items, stock);
    for (const item of preparados) {
      const producto = await get('SELECT nombre FROM productos WHERE id = ? AND negocio_id = ? AND activo = 1', [item.producto_id, negocioId]);
      if (!producto) return { success: false, error: 'Uno de los productos no existe en este negocio.' };
      item.nombre = producto.nombre;
    }
    const nombre = await nombreUsuarioSesion();
    await run('BEGIN IMMEDIATE');
    let transferenciaId;
    try {
      const res = await run(
        `INSERT INTO transferencias (negocio_id, sucursal_origen_id, sucursal_destino_id, bodega_origen_id, bodega_destino_id, fecha, estado, motivo, usuario_id, usuario_nombre)
         VALUES (?,?,?,?,?,COALESCE(?, datetime('now')),'COMPLETADA',?,?,?)`,
        [negocioId, origen.sucursal_id, destinoBodega.sucursal_id, origenId, destinoBodegaId, data.fecha || null, String(data.motivo || '').trim() || null, sesionActual.usuarioId || null, nombre]
      );
      transferenciaId = res.lastID;
      for (const item of preparados) {
        const actual = await get('SELECT cantidad FROM stock_bodega WHERE bodega_id = ? AND producto_id = ?', [origenId, item.producto_id]);
        if (Number(actual && actual.cantidad) < item.cantidad) throw new Error('Stock insuficiente en la bodega de origen para ' + item.nombre);
        await run('UPDATE stock_bodega SET cantidad = cantidad - ? WHERE bodega_id = ? AND producto_id = ?', [item.cantidad, origenId, item.producto_id]);
        await run(
          'INSERT OR IGNORE INTO stock_bodega (negocio_id, bodega_id, producto_id, cantidad) VALUES (?,?,?,0)',
          [negocioId, destinoBodegaId, item.producto_id]
        );
        await run('UPDATE stock_bodega SET cantidad = cantidad + ? WHERE bodega_id = ? AND producto_id = ?', [item.cantidad, destinoBodegaId, item.producto_id]);
        await run(
          'INSERT INTO transferencia_detalle (transferencia_id, producto_id, nombre, cantidad) VALUES (?,?,?,?)',
          [transferenciaId, item.producto_id, item.nombre, item.cantidad]
        );
      }
      await run('COMMIT');
    } catch (e) {
      try { await run('ROLLBACK'); } catch (_) {}
      throw e;
    }
    await registrarAuditoria(negocioId, 'registrar_transferencia', 'transferencia', transferenciaId, origen.nombre + ' → ' + destinoBodega.nombre + ' · ' + preparados.length + ' producto(s)');
    programarRespaldoDiferido(true);
    return { success: true, transferenciaId };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('get-transferencias', async (event, negocioId) => {
  if (!(await sesionPuedeModulo(negocioId, 'sucursales'))) return [];
  try {
    const visibles = await idsSucursalesVisibles(negocioId, { todasSiPrincipal: true });
    const condiciones = ['t.negocio_id = ?'];
    const params = [negocioId];
    if (visibles) {
      condiciones.push(`(t.sucursal_origen_id IN (${visibles.map(() => '?').join(',')}) OR t.sucursal_destino_id IN (${visibles.map(() => '?').join(',')}))`);
      params.push(...visibles, ...visibles);
    }
    const filas = await all(
      `SELECT t.*, datetime(t.creado_en, 'localtime') AS fecha_local,
              so.nombre AS sucursal_origen, sd.nombre AS sucursal_destino,
              bo.nombre AS bodega_origen, bd.nombre AS bodega_destino
       FROM transferencias t
       JOIN sucursales so ON so.id = t.sucursal_origen_id
       JOIN sucursales sd ON sd.id = t.sucursal_destino_id
       JOIN bodegas bo ON bo.id = t.bodega_origen_id
       JOIN bodegas bd ON bd.id = t.bodega_destino_id
       WHERE ${condiciones.join(' AND ')} ORDER BY t.id DESC LIMIT 200`,
      params
    );
    for (const fila of filas) {
      fila.items = await all('SELECT * FROM transferencia_detalle WHERE transferencia_id = ? ORDER BY id', [fila.id]);
    }
    return filas;
  } catch (e) {
    return [];
  }
});

// ---------- CUENTAS POR PAGAR (PROVEEDORES) ----------
ipcMain.handle('get-cuentas-por-pagar', async (event, negocioId) => {
  if (!(await sesionPuedeModulo(negocioId, 'compras', 'reportes'))) return [];
  try {
    const filas = await all(
      `SELECT p.id, p.nombre, p.telefono,
              COALESCE((SELECT SUM(c.total) FROM compras c
                        WHERE c.proveedor_id = p.id AND c.negocio_id = p.negocio_id
                          AND lower(COALESCE(c.forma_pago,'')) LIKE '%credito%'), 0) AS total_credito,
              COALESCE((SELECT SUM(pp.monto) FROM proveedor_pagos pp
                        WHERE pp.proveedor_id = p.id AND pp.negocio_id = p.negocio_id), 0) AS total_pagado
       FROM proveedores p WHERE p.negocio_id = ? AND p.activo = 1 ORDER BY p.nombre`,
      [negocioId]
    );
    return filas.map((f) => ({
      ...f,
      saldo: Math.max(0, Number(f.total_credito || 0) - Number(f.total_pagado || 0))
    })).filter((f) => Number(f.total_credito) > 0.009 || f.saldo > 0.009);
  } catch (e) {
    return [];
  }
});

ipcMain.handle('add-pago-proveedor', async (event, negocioId, data = {}) => {
  if (!(await sesionPuedeModulo(negocioId, 'compras'))) return respuestaSinPermiso();
  try {
    const proveedorId = Number(data.proveedor_id);
    const prov = await get('SELECT id, nombre FROM proveedores WHERE id = ? AND negocio_id = ?', [proveedorId, negocioId]);
    if (!prov) return { success: false, error: 'Selecciona un proveedor válido' };
    const monto = Number(data.monto);
    if (!Number.isFinite(monto) || monto <= 0) return { success: false, error: 'Escribe un monto válido' };
    const compraId = data.compra_id ? Number(data.compra_id) : null;
    if (compraId) {
      const compra = await get('SELECT id FROM compras WHERE id = ? AND negocio_id = ? AND proveedor_id = ?', [compraId, negocioId, proveedorId]);
      if (!compra) return { success: false, error: 'La compra indicada no pertenece a este proveedor' };
    }
    // El saldo se valida aquí, no solo en la interfaz.
    const saldos = await get(
      `SELECT COALESCE((SELECT SUM(c.total) FROM compras c
                        WHERE c.proveedor_id = ? AND c.negocio_id = ?
                          AND lower(COALESCE(c.forma_pago,'')) LIKE '%credito%'), 0) AS total_credito,
              COALESCE((SELECT SUM(pp.monto) FROM proveedor_pagos pp
                        WHERE pp.proveedor_id = ? AND pp.negocio_id = ?), 0) AS total_pagado`,
      [proveedorId, negocioId, proveedorId, negocioId]
    );
    const saldo = Math.max(0, Number(saldos.total_credito || 0) - Number(saldos.total_pagado || 0));
    if (monto > saldo + 0.01) {
      return { success: false, error: 'El abono supera el saldo pendiente ($' + saldo.toFixed(2) + ')' };
    }
    const nombre = await nombreUsuarioSesion();
    const res = await run(
      `INSERT INTO proveedor_pagos (negocio_id, proveedor_id, compra_id, monto, metodo, nota, usuario_id, usuario_nombre)
       VALUES (?,?,?,?,?,?,?,?)`,
      [negocioId, proveedorId, compraId, monto, data.metodo || 'efectivo', String(data.nota || '').trim() || null, sesionActual.usuarioId || null, nombre]
    );
    await registrarAuditoria(negocioId, 'pago_proveedor', 'proveedor_pago', res.lastID, prov.nombre + ' · $' + monto.toFixed(2));
    programarRespaldoDiferido(true);
    return { success: true, id: res.lastID };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('get-pagos-proveedor', async (event, negocioId, proveedorId) => {
  if (!(await sesionPuedeModulo(negocioId, 'compras', 'reportes'))) return [];
  try {
    return await all(
      `SELECT pp.*, datetime(pp.creado_en, 'localtime') AS fecha_local, c.numero_factura
       FROM proveedor_pagos pp LEFT JOIN compras c ON c.id = pp.compra_id
       WHERE pp.negocio_id = ? AND pp.proveedor_id = ? ORDER BY pp.id DESC LIMIT 200`,
      [negocioId, Number(proveedorId)]
    );
  } catch (e) {
    return [];
  }
});

// ---------- GASTOS OPERATIVOS ----------
ipcMain.handle('get-gastos', async (event, negocioId, filtro = {}) => {
  if (!(await sesionPuedeModulo(negocioId, 'gastos', 'reportes'))) return [];
  try {
    const condiciones = ['g.negocio_id = ?'];
    const params = [negocioId];
    const visibles = await idsSucursalesVisibles(negocioId);
    if (visibles) {
      const principal = await sucursalPrincipalId(negocioId);
      condiciones.push(`(g.sucursal_id IN (${visibles.map(() => '?').join(',')})${principal && visibles.includes(Number(principal)) ? ' OR g.sucursal_id IS NULL' : ''})`);
      params.push(...visibles);
    }
    if (filtro.desde) { condiciones.push("date(g.fecha, 'localtime') >= ?"); params.push(filtro.desde); }
    if (filtro.hasta) { condiciones.push("date(g.fecha, 'localtime') <= ?"); params.push(filtro.hasta); }
    if (filtro.categoria) { condiciones.push('g.categoria = ?'); params.push(filtro.categoria); }
    return await all(
      `SELECT g.*, datetime(g.fecha, 'localtime') AS fecha_local FROM gastos g
       WHERE ${condiciones.join(' AND ')} ORDER BY g.fecha DESC, g.id DESC LIMIT 400`,
      params
    );
  } catch (e) {
    return [];
  }
});

ipcMain.handle('add-gasto', async (event, negocioId, data = {}) => {
  if (!(await sesionPuedeModulo(negocioId, 'gastos'))) return respuestaSinPermiso();
  try {
    const descripcion = String(data.descripcion || '').trim();
    const categoria = String(data.categoria || '').trim() || 'General';
    const monto = Number(data.monto);
    if (descripcion.length < 2) return { success: false, error: 'Escribe una descripción del gasto' };
    if (!Number.isFinite(monto) || monto <= 0) return { success: false, error: 'Escribe un monto válido' };
    const nombre = await nombreUsuarioSesion();
    const sucursalId = await sucursalDeSesion(negocioId);
    const res = await run(
      `INSERT INTO gastos (negocio_id, sucursal_id, fecha, categoria, descripcion, monto, metodo, usuario_id, usuario_nombre)
       VALUES (?, ?, COALESCE(?, datetime('now')), ?, ?, ?, ?, ?, ?)`,
      [negocioId, sucursalId, data.fecha || null, categoria, descripcion, monto, data.metodo || 'efectivo', sesionActual.usuarioId || null, nombre]
    );
    await registrarAuditoria(negocioId, 'registrar_gasto', 'gasto', res.lastID, categoria + ' · ' + descripcion + ' · $' + monto.toFixed(2));
    programarRespaldoDiferido(true);
    return { success: true, id: res.lastID };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('update-gasto', async (event, negocioId, data = {}) => {
  if (!(await sesionPuedeModulo(negocioId, 'gastos'))) return respuestaSinPermiso();
  try {
    const id = Number(data.id);
    const gasto = await get('SELECT * FROM gastos WHERE id = ? AND negocio_id = ?', [id, negocioId]);
    if (!gasto) return { success: false, error: 'El gasto no existe' };
    if (!(await puedeVerSucursal(negocioId, gasto.sucursal_id))) return { success: false, error: 'No tienes permiso para editar gastos de otra sucursal.' };
    const descripcion = String(data.descripcion || '').trim();
    const categoria = String(data.categoria || '').trim() || 'General';
    const monto = Number(data.monto);
    if (descripcion.length < 2) return { success: false, error: 'Escribe una descripción del gasto' };
    if (!Number.isFinite(monto) || monto <= 0) return { success: false, error: 'Escribe un monto válido' };
    await run(
      `UPDATE gastos SET fecha = COALESCE(?, fecha), categoria = ?, descripcion = ?, monto = ?, metodo = ? WHERE id = ? AND negocio_id = ?`,
      [data.fecha || null, categoria, descripcion, monto, data.metodo || gasto.metodo || 'efectivo', id, negocioId]
    );
    await registrarAuditoria(negocioId, 'editar_gasto', 'gasto', id, categoria + ' · ' + descripcion + ' · $' + monto.toFixed(2));
    programarRespaldoDiferido(true);
    return { success: true };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('delete-gasto', async (event, negocioId, id) => {
  if (!(await sesionPuedeModulo(negocioId, 'gastos'))) return respuestaSinPermiso();
  try {
    const gasto = await get('SELECT descripcion, monto, sucursal_id FROM gastos WHERE id = ? AND negocio_id = ?', [id, negocioId]);
    if (!gasto) return { success: false, error: 'El gasto no existe' };
    if (!(await puedeVerSucursal(negocioId, gasto.sucursal_id))) return { success: false, error: 'No tienes permiso para eliminar gastos de otra sucursal.' };
    await run('DELETE FROM gastos WHERE id = ? AND negocio_id = ?', [id, negocioId]);
    await registrarAuditoria(negocioId, 'eliminar_gasto', 'gasto', id, gasto.descripcion + ' · $' + Number(gasto.monto || 0).toFixed(2));
    programarRespaldoDiferido(true);
    return { success: true };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

// ---------- DASHBOARD DEL NEGOCIO ----------
ipcMain.handle('get-dashboard-negocio', async (event, negocioId) => {
  if (!sesionPermiteNegocio(negocioId)) return respuestaSinPermiso();
  try {
    const utilidadSub = `(SELECT COALESCE(SUM(d.subtotal - d.costo_unitario * d.cantidad), 0) FROM venta_detalle d WHERE d.venta_id = v.id)`;
    const visiblesDash = await idsSucursalesVisibles(negocioId);
    const principalDash = visiblesDash ? await sucursalPrincipalId(negocioId) : null;
    const incluyePrincipalDash = !!(principalDash && visiblesDash && visiblesDash.includes(Number(principalDash)));
    const filtroSucursalDash = visiblesDash
      ? ` AND (v.sucursal_id IN (${visiblesDash.map(() => '?').join(',')})${incluyePrincipalDash ? ' OR v.sucursal_id IS NULL' : ''})`
      : '';
    const extraDash = visiblesDash || [];
    const sucursalDash = await sucursalDeSesion(negocioId);
    const filtroGastoSucursalDash = visiblesDash
      ? ` AND (sucursal_id IN (${visiblesDash.map(() => '?').join(',')})${incluyePrincipalDash ? ' OR sucursal_id IS NULL' : ''})`
      : '';
    const ventasHoy = await get(
      `SELECT COUNT(*) AS cantidad, COALESCE(SUM(v.total), 0) AS total, COALESCE(SUM(${utilidadSub}), 0) AS utilidad
       FROM ventas v WHERE v.negocio_id = ? AND date(v.fecha, 'localtime') = date('now', 'localtime')${filtroSucursalDash}`,
      [negocioId, ...extraDash]
    );
    const ventasAyer = await get(
      `SELECT COUNT(*) AS cantidad, COALESCE(SUM(v.total), 0) AS total
       FROM ventas v WHERE v.negocio_id = ? AND date(v.fecha, 'localtime') = date('now', 'localtime', '-1 day')${filtroSucursalDash}`,
      [negocioId, ...extraDash]
    );
    const gastosHoy = await get(
      `SELECT COALESCE(SUM(monto), 0) AS total FROM gastos
       WHERE negocio_id = ? AND date(fecha, 'localtime') = date('now', 'localtime')${filtroGastoSucursalDash}`,
      [negocioId, ...extraDash]
    );
    const gastosMes = await get(
      `SELECT COALESCE(SUM(monto), 0) AS total FROM gastos
       WHERE negocio_id = ? AND strftime('%Y-%m', fecha, 'localtime') = strftime('%Y-%m', 'now', 'localtime')${filtroGastoSucursalDash}`,
      [negocioId, ...extraDash]
    );
    const porDia = await all(
      `SELECT date(v.fecha, 'localtime') AS dia, COUNT(*) AS cantidad, COALESCE(SUM(v.total), 0) AS total,
              COALESCE(SUM(${utilidadSub}), 0) AS utilidad
       FROM ventas v WHERE v.negocio_id = ? AND date(v.fecha, 'localtime') >= date('now', 'localtime', '-6 days')${filtroSucursalDash}
       GROUP BY dia ORDER BY dia ASC`,
      [negocioId, ...extraDash]
    );
    const topProductos = await all(
      `SELECT d.nombre, SUM(d.cantidad) AS cantidad, SUM(d.subtotal) AS total
       FROM venta_detalle d JOIN ventas v ON v.id = d.venta_id
       WHERE v.negocio_id = ? AND date(v.fecha, 'localtime') >= date('now', 'localtime', '-6 days')${filtroSucursalDash}
       GROUP BY d.nombre ORDER BY cantidad DESC LIMIT 6`,
      [negocioId, ...extraDash]
    );
    const stockBajo = sucursalDash
      ? await all(
        `SELECT * FROM (
           SELECT p.id, p.nombre, p.stock_minimo,
                  (SELECT COALESCE(SUM(sb.cantidad), 0) FROM stock_bodega sb
                   JOIN bodegas b ON b.id = sb.bodega_id
                   WHERE b.sucursal_id = ? AND sb.producto_id = p.id) AS stock
           FROM productos p WHERE p.negocio_id = ? AND p.activo = 1
             AND EXISTS (SELECT 1 FROM stock_bodega sb2 JOIN bodegas b2 ON b2.id = sb2.bodega_id
                         WHERE b2.sucursal_id = ? AND sb2.producto_id = p.id)
         ) WHERE stock < stock_minimo ORDER BY (stock_minimo - stock) DESC LIMIT 8`,
        [sucursalDash, negocioId, sucursalDash]
      )
      : await all(
        `SELECT id, nombre, stock, stock_minimo FROM productos
         WHERE negocio_id = ? AND activo = 1 AND stock < stock_minimo
         ORDER BY (stock_minimo - stock) DESC LIMIT 8`,
        [negocioId]
      );
    const fiados = await get(
      `SELECT COALESCE(SUM(v.total - COALESCE((SELECT SUM(p.monto) FROM venta_pagos p WHERE p.venta_id = v.id), 0)), 0) AS saldo,
              COUNT(DISTINCT v.cliente_id) AS clientes
       FROM ventas v WHERE v.negocio_id = ? AND lower(v.tipo_pago) LIKE 'fiado%' AND v.cliente_id IS NOT NULL${filtroSucursalDash}`,
      [negocioId, ...extraDash]
    );
    const lotesPorVencer = sucursalDash
      ? await get(
        `SELECT COUNT(*) AS c FROM lotes l WHERE l.negocio_id = ? AND l.cantidad > 0
           AND l.fecha_vencimiento IS NOT NULL AND date(l.fecha_vencimiento) <= date('now', 'localtime', '+30 days')
           AND EXISTS (SELECT 1 FROM stock_bodega sb JOIN bodegas b ON b.id = sb.bodega_id
                       WHERE b.sucursal_id = ? AND sb.producto_id = l.producto_id)`,
        [negocioId, sucursalDash]
      )
      : await get(
        `SELECT COUNT(*) AS c FROM lotes WHERE negocio_id = ? AND cantidad > 0
           AND fecha_vencimiento IS NOT NULL AND date(fecha_vencimiento) <= date('now', 'localtime', '+30 days')`,
        [negocioId]
      );
    const caja = await cajaAbiertaDeSesion(negocioId);
    const cajaTotales = caja ? await totalesCaja(caja) : null;
    return {
      success: true,
      hoy: {
        ventas: Number(ventasHoy && ventasHoy.cantidad) || 0,
        total: Number(ventasHoy && ventasHoy.total) || 0,
        utilidad: Number(ventasHoy && ventasHoy.utilidad) || 0,
        gastos: Number(gastosHoy && gastosHoy.total) || 0
      },
      ayer: { ventas: Number(ventasAyer && ventasAyer.cantidad) || 0, total: Number(ventasAyer && ventasAyer.total) || 0 },
      gastosMes: Number(gastosMes && gastosMes.total) || 0,
      caja: caja ? { ...caja, totales: cajaTotales } : null,
      porDia,
      topProductos,
      stockBajo,
      fiados: { saldo: Number(fiados && fiados.saldo) || 0, clientes: Number(fiados && fiados.clientes) || 0 },
      lotesPorVencer: Number(lotesPorVencer && lotesPorVencer.c) || 0
    };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

// ---------- CLIENTES Y FIADOS ----------
ipcMain.handle('get-clientes', async (event, negocioId) => {
  if (!(await sesionPuedeModulo(negocioId, 'clientes', 'venta'))) return [];
  try {
    const filtroV = await filtroSucursalVentas(negocioId, 'v');
    return await all(
      `SELECT c.*, COALESCE((
         SELECT SUM(v.total - COALESCE((SELECT SUM(p.monto) FROM venta_pagos p WHERE p.venta_id = v.id), 0))
         FROM ventas v WHERE v.cliente_id = c.id AND v.negocio_id = c.negocio_id AND lower(v.tipo_pago) LIKE 'fiado%'${filtroV.sql}
       ), 0) AS saldo
       FROM clientes c WHERE c.negocio_id = ? AND c.activo = 1 ORDER BY c.nombre`,
      [negocioId, ...filtroV.params]
    );
  } catch (e) {
    return [];
  }
});

ipcMain.handle('add-cliente', async (event, negocioId, data = {}) => {
  if (!sesionEsAdminNegocio(negocioId)) return respuestaSinPermiso();
  try {
    const nombre = String(data.nombre || '').trim();
    if (nombre.length < 2) return { success: false, error: 'Escriba el nombre del cliente' };
    const res = await run(
      'INSERT INTO clientes (negocio_id, nombre, tipo_documento, documento, telefono, correo, direccion, notas, permite_fiado) VALUES (?,?,?,?,?,?,?,?,?)',
      [negocioId, nombre, data.tipo_documento || null, data.documento || null, data.telefono || null, data.correo || null, data.direccion || null, data.notas || null, data.permite_fiado === false || data.permite_fiado === 0 ? 0 : 1]
    );
    await registrarAuditoria(negocioId, 'crear_cliente', 'cliente', res.lastID, nombre);
    programarRespaldoDiferido();
    return { success: true, id: res.lastID };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('update-cliente', async (event, negocioId, data = {}) => {
  if (!sesionEsAdminNegocio(negocioId)) return respuestaSinPermiso();
  try {
    const nombre = String(data.nombre || '').trim();
    if (!data.id || nombre.length < 2) return { success: false, error: 'Datos del cliente incompletos' };
    await run(
      'UPDATE clientes SET nombre=?, tipo_documento=?, documento=?, telefono=?, correo=?, direccion=?, notas=?, permite_fiado=? WHERE id=? AND negocio_id=?',
      [nombre, data.tipo_documento || null, data.documento || null, data.telefono || null, data.correo || null, data.direccion || null, data.notas || null, data.permite_fiado === false || data.permite_fiado === 0 ? 0 : 1, data.id, negocioId]
    );
    await registrarAuditoria(negocioId, 'editar_cliente', 'cliente', data.id, nombre);
    programarRespaldoDiferido();
    return { success: true };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('delete-cliente', async (event, negocioId, id) => {
  if (!sesionEsAdminNegocio(negocioId)) return respuestaSinPermiso();
  try {
    const saldo = await get(
      `SELECT COALESCE(SUM(v.total - COALESCE((SELECT SUM(p.monto) FROM venta_pagos p WHERE p.venta_id = v.id), 0)), 0) AS saldo
       FROM ventas v WHERE v.cliente_id = ? AND v.negocio_id = ? AND lower(v.tipo_pago) LIKE 'fiado%'`,
      [id, negocioId]
    );
    if (saldo && Number(saldo.saldo) > 0.009) {
      return { success: false, error: 'El cliente tiene saldo pendiente. Cobre el fiado antes de eliminarlo.' };
    }
    const cli = await get('SELECT nombre FROM clientes WHERE id = ? AND negocio_id = ?', [id, negocioId]);
    await run('UPDATE clientes SET activo = 0 WHERE id = ? AND negocio_id = ?', [id, negocioId]);
    await registrarAuditoria(negocioId, 'eliminar_cliente', 'cliente', id, cli ? cli.nombre : '');
    programarRespaldoDiferido();
    return { success: true };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('get-cuenta-cliente', async (event, negocioId, clienteId) => {
  if (!(await sesionPuedeModulo(negocioId, 'clientes', 'venta'))) return { ventas: [], pagos: [], saldo: 0 };
  try {
    const filtroV = await filtroSucursalVentas(negocioId, 'v');
    const ventas = await all(
      `SELECT v.id, datetime(v.fecha, 'localtime') AS fecha, v.total, v.tipo_pago,
              COALESCE((SELECT SUM(p.monto) FROM venta_pagos p WHERE p.venta_id = v.id), 0) AS pagado
       FROM ventas v
       WHERE v.negocio_id = ? AND v.cliente_id = ? AND lower(v.tipo_pago) LIKE 'fiado%'${filtroV.sql}
       ORDER BY v.fecha ASC, v.id ASC`,
      [negocioId, clienteId, ...filtroV.params]
    );
    const pagos = await all(
      `SELECT p.*, datetime(p.creado_en, 'localtime') AS fecha_local FROM venta_pagos p
       JOIN ventas v ON v.id = p.venta_id
       WHERE p.negocio_id = ? AND p.cliente_id = ?${filtroV.sql} ORDER BY p.id DESC LIMIT 100`,
      [negocioId, clienteId, ...filtroV.params]
    );
    let saldo = 0;
    ventas.forEach((v) => {
      v.saldo = Math.max(0, Number(v.total) - Number(v.pagado));
      saldo += v.saldo;
    });
    return { ventas, pagos, saldo };
  } catch (e) {
    return { ventas: [], pagos: [], saldo: 0, error: e.message };
  }
});

ipcMain.handle('add-pago-cliente', async (event, negocioId, data = {}) => {
  if (!(await sesionPuedeModulo(negocioId, 'clientes', 'venta'))) return respuestaSinPermiso();
  try {
    const clienteId = Number(data.cliente_id);
    const monto = Number(data.monto);
    if (!clienteId) return { success: false, error: 'Seleccione el cliente' };
    if (!Number.isFinite(monto) || monto <= 0) return { success: false, error: 'Escriba un monto válido' };
    const cliente = await get('SELECT nombre FROM clientes WHERE id = ? AND negocio_id = ? AND activo = 1', [clienteId, negocioId]);
    if (!cliente) return { success: false, error: 'El cliente no existe' };
    const metodo = String(data.metodo || 'Efectivo');
    const nombre = await nombreUsuarioSesion();
    let restante = monto;
    const aplicados = [];
    let totalPendiente = 0;
    await run('BEGIN IMMEDIATE');
    try {
      // Saldos y validación DENTRO de la transacción: dos abonos simultáneos
      // leían el mismo saldo y ambos pasaban la validación (cliente sobrepagado).
      const filtroV = await filtroSucursalVentas(negocioId, 'v');
      const ventas = await all(
        `SELECT v.id, v.total,
                COALESCE((SELECT SUM(p.monto) FROM venta_pagos p WHERE p.venta_id = v.id), 0) AS pagado
         FROM ventas v
         WHERE v.negocio_id = ? AND v.cliente_id = ? AND lower(v.tipo_pago) LIKE 'fiado%'${filtroV.sql}
         ORDER BY v.fecha ASC, v.id ASC`,
        [negocioId, clienteId, ...filtroV.params]
      );
      const pendientes = ventas.map((v) => ({ id: v.id, saldo: Math.max(0, Number(v.total) - Number(v.pagado)) }))
        .filter((v) => v.saldo > 0.009);
      totalPendiente = pendientes.reduce((s, v) => s + v.saldo, 0);
      if (!pendientes.length) throw new Error('Este cliente no tiene fiados pendientes');
      if (monto > totalPendiente + 0.009) {
        throw new Error('El abono supera el saldo pendiente ($' + totalPendiente.toFixed(2) + ')');
      }
      for (const venta of pendientes) {
        if (restante <= 0.009) break;
        const aplicar = Math.min(restante, venta.saldo);
        await run(
          'INSERT INTO venta_pagos (negocio_id, venta_id, cliente_id, monto, metodo, nota, usuario_id, usuario_nombre) VALUES (?,?,?,?,?,?,?,?)',
          [negocioId, venta.id, clienteId, aplicar, metodo, data.nota || null, sesionActual.usuarioId || null, nombre]
        );
        venta.saldo -= aplicar;
        restante -= aplicar;
        const saldoVentaRestante = Math.max(0, venta.saldo);
        if (saldoVentaRestante <= 0.009) {
          await run("UPDATE ventas SET tipo_pago = 'Fiado · saldo pagado' WHERE id = ? AND negocio_id = ?", [venta.id, negocioId]);
          await marcarVentaPendiente(venta.id, negocioId, 'actualizar');
        }
        aplicados.push({ venta_id: venta.id, monto: aplicar, saldo_pagado: saldoVentaRestante <= 0.009 });
      }
      const aplicado = Math.round((monto - restante) * 100) / 100;
      const caja = await cajaAbiertaDeSesion(negocioId);
      if (caja && /efectivo/i.test(metodo) && aplicado > 0) {
        await run(
          'INSERT INTO caja_movimientos (negocio_id, caja_id, tipo, monto, motivo, usuario_id, usuario_nombre) VALUES (?,?,?,?,?,?,?)',
          [negocioId, caja.id, 'INGRESO', aplicado, 'Abono fiado · ' + cliente.nombre, sesionActual.usuarioId || null, nombre]
        );
      }
      await run('COMMIT');
    } catch (e) {
      try { await run('ROLLBACK'); } catch (_) {}
      throw e;
    }
    await registrarAuditoria(negocioId, 'abono_fiado', 'cliente', clienteId, cliente.nombre + ' · $' + monto.toFixed(2) + ' · ' + aplicados.length + ' comprobante(s)');
    programarRespaldoDiferido(true);
    return { success: true, aplicados, restante: Math.max(0, totalPendiente - monto) };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

// ---------- AUDITORÍA ----------
ipcMain.handle('get-auditoria', async (event, negocioId, filtro = {}) => {
  if (!sesionEsAdminNegocio(negocioId)) return [];
  try {
    const condiciones = ['negocio_id = ?'];
    const params = [negocioId];
    const visibles = await idsSucursalesVisibles(negocioId);
    if (visibles) {
      const principal = await sucursalPrincipalId(negocioId);
      condiciones.push(`(sucursal_id IN (${visibles.map(() => '?').join(',')})${principal && visibles.includes(Number(principal)) ? ' OR sucursal_id IS NULL' : ''})`);
      params.push(...visibles);
    }
    if (filtro.desde) { condiciones.push('date(creado_en) >= ?'); params.push(filtro.desde); }
    if (filtro.hasta) { condiciones.push('date(creado_en) <= ?'); params.push(filtro.hasta); }
    const q = String(filtro.q || '').trim();
    if (q) {
      condiciones.push('(usuario_nombre LIKE ? OR accion LIKE ? OR detalle LIKE ? OR entidad LIKE ?)');
      params.push('%' + q + '%', '%' + q + '%', '%' + q + '%', '%' + q + '%');
    }
    const limite = Math.min(1000, Math.max(1, parseInt(filtro.limit, 10) || 500));
    const desplazamiento = Math.max(0, parseInt(filtro.offset, 10) || 0);
    return await all(
      `SELECT *, datetime(creado_en, 'localtime') AS fecha_local FROM auditoria
       WHERE ${condiciones.join(' AND ')} ORDER BY id DESC LIMIT ? OFFSET ?`,
      [...params, limite, desplazamiento]
    );
  } catch (e) {
    return [];
  }
});

// ==================== COMPROBANTES / CONTRASEÑA MAESTRA ====================
function sesionPermiteNegocio(negocioId) {
  return sesionActual.tipo === 'root' ||
    (sesionActual.tipo === 'negocio' && Number(sesionActual.negocioId) === Number(negocioId));
}

async function modulosDeSesion(negocioId) {
  if (sesionActual.tipo === 'root') return MODULOS_IDS.slice();
  if (!sesionPermiteNegocio(negocioId)) return [];
  const fila = await get('SELECT modulos, rol, sucursal_id FROM usuarios_negocio WHERE id = ? AND negocio_id = ?', [sesionActual.usuarioId, negocioId]);
  return await modulosEfectivosUsuario(negocioId, fila);
}

async function modulosEfectivosUsuario(negocioId, usuario) {
  const rol = usuario && usuario.rol;
  if (rol === 'admin') {
    const principal = await sucursalPrincipalId(Number(negocioId));
    const asignada = usuario.sucursal_id ? Number(usuario.sucursal_id) : null;
    const esPrincipal = !principal || !asignada || asignada === principal;
    if (esPrincipal) {
      const plan = await modulosDeNegocio(Number(negocioId));
      // Sin membresía activa no se habilitan todos los módulos (antes era fail-open).
      return normalizarModulos(plan || [], 'admin');
    }
  }
  return normalizarModulos(usuario && usuario.modulos, rol);
}

async function sesionPuedeModulo(negocioId, ...modulos) {
  if (!sesionPermiteNegocio(negocioId)) return false;
  if (await verificarBloqueoSesionActiva()) return false;
  if (sesionActual.tipo === 'root') return true;
  const permitidos = await modulosDeSesion(negocioId);
  return modulos.some((m) => permitidos.includes(m));
}

function sesionEsAdminNegocio(negocioId) {
  return sesionActual.tipo === 'root' ||
    (sesionActual.tipo === 'negocio' && Number(sesionActual.negocioId) === Number(negocioId) && sesionActual.rol === 'admin');
}

ipcMain.handle('get-perfil-admin', async () => {
  const negocioId = Number(sesionActual.negocioId);
  if (!sesionEsAdminNegocio(negocioId) || sesionActual.tipo !== 'negocio') return respuestaSinPermiso();
  const [negocio, usuario] = await Promise.all([
    get('SELECT id, codigo, razon_social, nombre_comercial, propietario, telefono, direccion, ciudad, correo, rfc, whatsapp_contacto, dias_activacion, dias_mora, fecha_activacion, fecha_vencimiento, estado, observaciones FROM negocios WHERE id = ?', [negocioId]),
    get('SELECT id, username, nombre FROM usuarios_negocio WHERE id = ? AND negocio_id = ?', [sesionActual.usuarioId, negocioId])
  ]);
  if (!negocio || !usuario) return { success: false, error: 'No se encontraron los datos del administrador.' };
  return { success: true, negocio, usuario };
});

ipcMain.handle('actualizar-perfil-negocio-admin', async (event, data = {}) => {
  const negocioId = Number(sesionActual.negocioId);
  if (!sesionEsAdminNegocio(negocioId) || sesionActual.tipo !== 'negocio') return respuestaSinPermiso();
  try {
    const campos = ['razon_social', 'nombre_comercial', 'propietario', 'telefono', 'direccion', 'ciudad', 'correo', 'rfc', 'whatsapp_contacto'];
    const valores = campos.map((campo) => String(data[campo] || '').trim());
    if (!valores[0] || !valores[1]) return { success: false, error: 'La razón social y el nombre comercial son obligatorios.' };
    await run(`UPDATE negocios SET ${campos.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`, [...valores, negocioId]);
    await registrarAuditoria(negocioId, 'editar_perfil_negocio', 'negocio', negocioId, 'Datos del negocio actualizados por su administrador');
    programarRespaldoDiferido();
    return { success: true };
  } catch (e) { return { success: false, error: e.message }; }
});

ipcMain.handle('actualizar-perfil-admin', async (event, data = {}) => {
  const negocioId = Number(sesionActual.negocioId);
  const id = Number(sesionActual.usuarioId);
  if (!sesionEsAdminNegocio(negocioId) || sesionActual.tipo !== 'negocio') return respuestaSinPermiso();
  try {
    const username = String(data.username || '').trim();
    const nombre = String(data.nombre || '').trim();
    const password = String(data.password || '');
    const confirmar = String(data.confirmar || '');
    if (username.length < 3 || /\s/.test(username)) return { success: false, error: 'El usuario debe tener al menos 3 caracteres y no puede contener espacios.' };
    if (password && password.length < 4) return { success: false, error: 'La contraseña debe tener al menos 4 caracteres.' };
    if (password !== confirmar) return { success: false, error: 'Las contraseñas no coinciden.' };
    const repetido = await get('SELECT id FROM usuarios_negocio WHERE lower(username) = lower(?) AND id <> ?', [username, id]);
    const reservado = await get('SELECT id FROM usuarios_root WHERE lower(username) = lower(?)', [username]);
    if (repetido || reservado) return { success: false, error: 'Ese nombre de usuario ya está en uso.' };
    if (password) {
      await run('UPDATE usuarios_negocio SET username = ?, nombre = ?, password_hash = ?, password_visible = ? WHERE id = ? AND negocio_id = ?',
        [username, nombre || username, bcrypt.hashSync(password, 10), cifrar(password), id, negocioId]);
    } else {
      await run('UPDATE usuarios_negocio SET username = ?, nombre = ? WHERE id = ? AND negocio_id = ?', [username, nombre || username, id, negocioId]);
    }
    await registrarAuditoria(negocioId, 'editar_perfil_admin', 'usuario', id, 'Credenciales del administrador actualizadas');
    programarRespaldoDiferido();
    return { success: true, usuario: { id, username, nombre: nombre || username } };
  } catch (e) { return { success: false, error: e.message }; }
});

function respuestaSinPermiso() {
  return { success: false, error: 'No tienes permiso para realizar esta acción en este negocio.' };
}

async function nombreUsuarioSesion() {
  if (sesionActual.tipo === 'root') return 'ROOT';
  if (!sesionActual.usuarioId) return 'Sistema';
  try {
    const u = await get('SELECT username, nombre FROM usuarios_negocio WHERE id = ?', [sesionActual.usuarioId]);
    return u ? (u.nombre || u.username) : 'Usuario';
  } catch (_) {
    return 'Usuario';
  }
}

async function registrarAuditoria(negocioId, accion, entidad, entidadId, detalle) {
  try {
    const rootView = vistaRootActiva;
    const nombre = rootView ? rootView.rootNombre + ' (ROOT)' : await nombreUsuarioSesion();
    const sucursalId = negocioId === null || negocioId === undefined ? null : await sucursalDeSesion(Number(negocioId));
    await run(
      `INSERT INTO auditoria (negocio_id, sucursal_id, usuario_tipo, usuario_id, usuario_nombre, accion, entidad, entidad_id, detalle)
       VALUES (?,?,?,?,?,?,?,?,?)`,
      [
        negocioId === null || negocioId === undefined ? null : Number(negocioId),
        sucursalId,
        rootView ? 'root' : (sesionActual.tipo || 'sistema'),
        rootView ? rootView.rootId : (sesionActual.usuarioId || null),
        nombre,
        String(accion || ''),
        entidad ? String(entidad) : null,
        entidadId === null || entidadId === undefined ? null : String(entidadId),
        (rootView ? '[Vista Root como usuario ' + rootView.usuarioId + '] ' : '') + (detalle ? String(detalle).slice(0, 1300) : '') || null
      ]
    );
  } catch (_) {}
}

async function cajaAbiertaDeSesion(negocioId) {
  // Cada sucursal opera su propia caja; la sucursal principal ve todas.
  if (!sesionPermiteNegocio(negocioId)) return null;
  const sucursalId = await sucursalDeSesion(negocioId);
  const visibles = await idsSucursalesVisibles(negocioId);
  if (!sucursalId && !visibles) {
    return await get(
      "SELECT * FROM cajas WHERE negocio_id = ? AND estado = 'ABIERTA' ORDER BY id DESC LIMIT 1",
      [negocioId]
    );
  }
  if (!sucursalId) return null;
  return await get(
    "SELECT * FROM cajas WHERE negocio_id = ? AND estado = 'ABIERTA' AND sucursal_id = ? ORDER BY id DESC LIMIT 1",
    [negocioId, sucursalId]
  );
}

async function totalesCaja(caja) {
  const ventas = await get(
    `SELECT COUNT(*) AS cantidad, COALESCE(SUM(total), 0) AS total,
            COALESCE(SUM(CASE WHEN lower(tipo_pago) LIKE '%efectivo%' THEN total ELSE 0 END), 0) AS efectivo
     FROM ventas WHERE caja_id = ? AND negocio_id = ?`,
    [caja.id, caja.negocio_id]
  );
  const movimientos = await get(
    `SELECT COALESCE(SUM(CASE WHEN tipo = 'INGRESO' THEN monto ELSE 0 END), 0) AS ingresos,
            COALESCE(SUM(CASE WHEN tipo = 'RETIRO' THEN monto ELSE 0 END), 0) AS retiros
     FROM caja_movimientos WHERE caja_id = ?`,
    [caja.id]
  );
  const devoluciones = await get(
    `SELECT COALESCE(SUM(CASE WHEN lower(COALESCE(metodo,'')) LIKE '%efectivo%' THEN total ELSE 0 END), 0) AS efectivo
     FROM devoluciones WHERE caja_id = ? AND negocio_id = ?`,
    [caja.id, caja.negocio_id]
  );
  const calculo = calcularTotalesCaja({
    base: caja.base_inicial,
    efectivoVentas: ventas && ventas.efectivo,
    ingresos: movimientos && movimientos.ingresos,
    retiros: movimientos && movimientos.retiros,
    devolucionesEfectivo: devoluciones && devoluciones.efectivo
  });
  return {
    ...calculo,
    cantidadVentas: Number(ventas && ventas.cantidad) || 0,
    totalVentas: Number(ventas && ventas.total) || 0
  };
}

function tokenPendiente() {
  return new Date().toISOString() + ':' + Math.random().toString(36).slice(2);
}

async function marcarVentaPendiente(ventaId, negocioId, accion) {
  await run(
    'INSERT OR REPLACE INTO sync_ventas_pendientes (venta_id, negocio_id, accion, actualizado_en) VALUES (?,?,?,?)',
    [ventaId, negocioId, accion, tokenPendiente()]
  );
}

async function autorizarGestionFactura(negocioId, passwordMaestra) {
  if (!sesionPermiteNegocio(negocioId)) return respuestaSinPermiso();
  if (sesionActual.tipo === 'root') return { success: true };
  if (sesionActual.rol === 'admin' && await sesionEsAdminPrincipal(negocioId)) return { success: true };
  return validarClaveMaestraGuardada(negocioId, passwordMaestra);
}

async function validarClaveMaestraAdmin(negocioId, passwordMaestra) {
  if (typeof passwordMaestra !== 'string' || passwordMaestra.length === 0) return null;
  const principal = await sucursalPrincipalId(Number(negocioId));
  const admins = await all(
    `SELECT id, password_maestra_hash, password_maestra_visible
     FROM usuarios_negocio
     WHERE negocio_id = ? AND rol = 'admin' AND activo = 1 AND password_maestra_hash IS NOT NULL
       AND (sucursal_id IS NULL OR sucursal_id = ?)`,
    [Number(negocioId), principal]
  );
  for (const admin of admins || []) {
    if (!esHashBcrypt(admin.password_maestra_hash)) continue;
    let coincide = false;
    try { coincide = bcrypt.compareSync(passwordMaestra, admin.password_maestra_hash); } catch (_) {}
    if (!coincide) continue;
    if (String(admin.password_maestra_visible || '').startsWith('enc:v1:')) {
      const guardada = descifrar(admin.password_maestra_visible);
      if (!guardada || guardada !== passwordMaestra) continue;
    }
    return { success: true, adminId: admin.id };
  }
  return null;
}

async function validarClaveMaestraGuardada(negocioId, passwordMaestra) {
  if (typeof passwordMaestra !== 'string' || passwordMaestra.length === 0) {
    return { success: false, error: 'Escriba la contraseña maestra del administrador para continuar.' };
  }
  const sucursalId = await sucursalDeSesion(Number(negocioId));
  if (sucursalId) {
    const sucursal = await get('SELECT id, nombre, password_maestra_hash, password_maestra_visible FROM sucursales WHERE id = ?', [sucursalId]);
    if (sucursal && esHashBcrypt(sucursal.password_maestra_hash)) {
      let coincide = false;
      try { coincide = bcrypt.compareSync(passwordMaestra, sucursal.password_maestra_hash); } catch (_) {}
      if (!coincide) return { success: false, error: 'Contraseña maestra incorrecta para la sucursal ' + (sucursal.nombre || '') + '.' };
      if (String(sucursal.password_maestra_visible || '').startsWith('enc:v1:')) {
        const guardada = descifrar(sucursal.password_maestra_visible);
        if (!guardada || guardada !== passwordMaestra) {
          return { success: false, error: 'La contraseña maestra guardada de la sucursal está inconsistente. Vuelve a guardarla desde Sucursales.' };
        }
      }
      return { success: true, sucursalId };
    }
  }
  const maestraAdmin = await validarClaveMaestraAdmin(negocioId, passwordMaestra);
  if (maestraAdmin) return maestraAdmin;

  const negocio = await get('SELECT password_maestra_hash, password_maestra_visible FROM negocios WHERE id = ?', [Number(negocioId)]);
  if (!negocio || !esHashBcrypt(negocio.password_maestra_hash)) {
    return { success: false, error: 'El administrador todavía no ha configurado la contraseña maestra del negocio.' };
  }
  let coincideHash = false;
  try { coincideHash = bcrypt.compareSync(passwordMaestra, negocio.password_maestra_hash); } catch (_) {}
  if (!coincideHash) {
    return { success: false, error: 'Contraseña maestra incorrecta.' };
  }
  // Cuando existe la copia cifrada, exigir que ambos valores guardados coincidan.
  // Así una sincronización incompleta o una base inconsistente nunca valida otra clave.
  if (String(negocio.password_maestra_visible || '').startsWith('enc:v1:')) {
    const claveGuardada = descifrar(negocio.password_maestra_visible);
    if (!claveGuardada || claveGuardada !== passwordMaestra) {
      return { success: false, error: 'La contraseña maestra guardada está inconsistente. Vuelve a guardarla desde Configuración.' };
    }
  }
  return { success: true };
}

async function verificarClaveMaestraNegocio(negocioId, passwordMaestra) {
  if (!sesionPermiteNegocio(negocioId)) return respuestaSinPermiso();
  return validarClaveMaestraGuardada(negocioId, passwordMaestra);
}

async function obtenerFacturaCompleta(negocioId, ventaId) {
  const venta = await get(
    `SELECT v.*, datetime(v.fecha, 'localtime') AS fecha_local, u.nombre AS cajero,
            COALESCE((SELECT SUM(p.monto) FROM venta_pagos p WHERE p.venta_id = v.id AND p.negocio_id = v.negocio_id), 0) AS monto_abonado
     FROM ventas v
     LEFT JOIN usuarios_negocio u ON u.id = v.usuario_id
     WHERE v.id = ? AND v.negocio_id = ?`,
    [ventaId, negocioId]
  );
  if (!venta) return null;
  if (!(await ventaVisibleParaSesion(negocioId, venta))) return null;
  const items = await all('SELECT * FROM venta_detalle WHERE venta_id = ? ORDER BY id', [ventaId]);
  const negocio = await get('SELECT id, codigo, razon_social, nombre_comercial, propietario, telefono, direccion, ciudad, correo, rfc, whatsapp_contacto FROM negocios WHERE id = ?', [negocioId]);
  const sucursal = venta.sucursal_id
    ? await get('SELECT id, nombre, razon_social, propietario, direccion, ciudad, telefono, correo, rfc, whatsapp FROM sucursales WHERE id = ? AND negocio_id = ?', [venta.sucursal_id, negocioId])
    : null;
  let comprador = venta.cliente_id
    ? await get('SELECT nombre, tipo_documento, documento, correo, direccion FROM clientes WHERE id = ? AND negocio_id = ?', [venta.cliente_id, negocioId])
    : null;
  if (comprador && venta.comprador_documento) {
    comprador = Object.assign({}, comprador, {
      tipo_documento: venta.comprador_tipo_documento || comprador.tipo_documento,
      documento: venta.comprador_documento
    });
  }
  return { venta, items, negocio, comprador, sucursal };
}

async function puedeGestionarClavesSucursal(negocioId) {
  if (sesionActual.tipo === 'root') return true;
  return sesionActual.tipo === 'negocio' && sesionActual.rol === 'admin' &&
    Number(sesionActual.negocioId) === Number(negocioId) && await sesionEsAdminPrincipal(negocioId);
}

ipcMain.handle('sucursal-clave-estado', async (event, negocioId, sucursalId) => {
  try {
    if (!(await puedeGestionarClavesSucursal(Number(negocioId)))) return respuestaSinPermiso();
    const id = Number(sucursalId) || await sucursalPrincipalId(Number(negocioId));
    const sucursal = await get(
      'SELECT id, nombre, es_principal, password_maestra_hash, password_maestra_visible FROM sucursales WHERE id = ? AND negocio_id = ?',
      [id, Number(negocioId)]
    );
    if (!sucursal) return { success: false, error: 'La sucursal no existe.' };
    return {
      success: true,
      sucursalId: sucursal.id,
      nombre: sucursal.nombre,
      esPrincipal: Number(sucursal.es_principal) === 1,
      configurada: !!esHashBcrypt(sucursal.password_maestra_hash),
      password: descifrar(sucursal.password_maestra_visible) || ''
    };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('sucursal-clave-cambiar', async (event, data = {}) => {
  try {
    const negocioId = Number(data.negocioId);
    if (!(await puedeGestionarClavesSucursal(negocioId))) return respuestaSinPermiso();
    const id = Number(data.sucursalId) || await sucursalPrincipalId(negocioId);
    const sucursal = await get('SELECT id, nombre, es_principal FROM sucursales WHERE id = ? AND negocio_id = ?', [id, negocioId]);
    if (!sucursal) return { success: false, error: 'La sucursal no existe.' };
    if (data.quitar) {
      await run('UPDATE sucursales SET password_maestra_hash = NULL, password_maestra_visible = NULL WHERE id = ?', [id]);
      await registrarAuditoria(negocioId, 'quitar_clave_maestra_sucursal', 'sucursal', id, 'Contraseña maestra eliminada de ' + sucursal.nombre);
      if (firebaseSync) firebaseSync.notifyChange({ urgent: true });
      programarRespaldoDiferido();
      return { success: true, configurada: false };
    }
    const password = String(data.password || '');
    if (password.length < 8) return { success: false, error: 'La contraseña maestra debe tener al menos 8 caracteres.' };
    const otras = await all(
      'SELECT id, nombre, password_maestra_hash FROM sucursales WHERE negocio_id = ? AND id <> ? AND password_maestra_hash IS NOT NULL',
      [negocioId, id]
    );
    for (const otra of otras) {
      let coincide = false;
      try { coincide = bcrypt.compareSync(password, otra.password_maestra_hash); } catch (_) {}
      if (coincide) {
        return { success: false, error: 'Esa clave ya la usa la sucursal "' + (otra.nombre || '') + '". Cada sucursal debe tener una clave diferente.' };
      }
    }
    if (Number(sucursal.es_principal) !== 1) {
      const negocio = await get('SELECT password_maestra_hash FROM negocios WHERE id = ?', [negocioId]);
      let coincideNegocio = false;
      if (negocio && esHashBcrypt(negocio.password_maestra_hash)) {
        try { coincideNegocio = bcrypt.compareSync(password, negocio.password_maestra_hash); } catch (_) {}
      }
      if (coincideNegocio) {
        return { success: false, error: 'Esa clave es la del negocio. Asigna una clave diferente a la sucursal.' };
      }
    }
    await run('UPDATE sucursales SET password_maestra_hash = ?, password_maestra_visible = ? WHERE id = ?', [
      bcrypt.hashSync(password, 10), cifrar(password), id
    ]);
    await registrarAuditoria(negocioId, 'cambiar_clave_maestra_sucursal', 'sucursal', id, 'Contraseña maestra actualizada de ' + sucursal.nombre);
    if (firebaseSync) firebaseSync.notifyChange({ urgent: true });
    programarRespaldoDiferido();
    return { success: true, configurada: true };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('password-maestra-estado', async (event, negocioId) => {
  try {
    if (!sesionPermiteNegocio(negocioId)) return respuestaSinPermiso();
    const negocio = await get('SELECT password_maestra_hash, password_maestra_visible FROM negocios WHERE id = ?', [negocioId]);
    const principal = await sucursalPrincipalId(Number(negocioId));
    const esDueno = sesionActual.tipo === 'root' || (sesionActual.tipo === 'negocio' &&
      Number(sesionActual.negocioId) === Number(negocioId) && sesionActual.rol === 'admin' && await sesionEsAdminPrincipal(negocioId));
    const admin = await get(
      `SELECT id, password_maestra_hash, password_maestra_visible FROM usuarios_negocio
       WHERE negocio_id = ? AND rol = 'admin' AND password_maestra_hash IS NOT NULL
         AND (sucursal_id IS NULL OR sucursal_id = ?) ORDER BY id LIMIT 1`,
      [negocioId, principal]
    );
    const adminConfigurada = !!(admin && esHashBcrypt(admin.password_maestra_hash));
    const negocioConfigurada = !!(negocio && esHashBcrypt(negocio.password_maestra_hash));
    const configurada = adminConfigurada || negocioConfigurada;
    const visible = adminConfigurada ? admin.password_maestra_visible : (negocio && negocio.password_maestra_visible);
    return {
      success: true,
      configurada,
      // Solo ROOT y el administrador del negocio pueden cargar la clave guardada.
      password: configurada && esDueno ? descifrar(visible) : ''
    };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('password-maestra-cambiar', async (event, data = {}) => {
  try {
    const negocioId = Number(data.negocioId);
    const esRoot = sesionActual.tipo === 'root';
    const esDueno = sesionActual.tipo === 'negocio' &&
      Number(sesionActual.negocioId) === negocioId && sesionActual.rol === 'admin' && await sesionEsAdminPrincipal(negocioId);
    if (!esRoot && !esDueno) {
      return { success: false, error: 'Solo el dueño del negocio o el ROOT puede cambiar la contraseña maestra.' };
    }
    const negocio = await get('SELECT id FROM negocios WHERE id = ?', [negocioId]);
    if (!negocio) return { success: false, error: 'El negocio no existe.' };

    const usuarioId = data.usuarioId ? Number(data.usuarioId) : null;
    if (usuarioId) {
      const principal = await sucursalPrincipalId(negocioId);
      const objetivo = await get(`SELECT id, negocio_id, rol, username, sucursal_id FROM usuarios_negocio
                                  WHERE id = ? AND (sucursal_id IS NULL OR sucursal_id = ?)`, [usuarioId, principal]);
      if (!objetivo || Number(objetivo.negocio_id) !== negocioId || objetivo.rol !== 'admin') {
        return { success: false, error: 'La clave maestra solo se registra para el administrador de la sucursal principal.' };
      }
      if (data.quitar) {
        await run('UPDATE usuarios_negocio SET password_maestra_hash = NULL, password_maestra_visible = NULL WHERE id = ?', [usuarioId]);
        await registrarAuditoria(negocioId, 'quitar_clave_maestra', 'usuario', usuarioId, 'Contraseña maestra eliminada de ' + objetivo.username);
        if (firebaseSync) firebaseSync.notifyChange({ urgent: true });
        programarRespaldoDiferido();
        return { success: true, configurada: false };
      }
      const passwordAdmin = String(data.password || '');
      if (passwordAdmin.length < 8) return { success: false, error: 'La contraseña maestra debe tener al menos 8 caracteres.' };
      await run('UPDATE usuarios_negocio SET password_maestra_hash = ?, password_maestra_visible = ? WHERE id = ?', [
        bcrypt.hashSync(passwordAdmin, 10), cifrar(passwordAdmin), usuarioId
      ]);
      await registrarAuditoria(negocioId, 'cambiar_clave_maestra', 'usuario', usuarioId, 'Contraseña maestra actualizada de ' + objetivo.username);
      if (firebaseSync) firebaseSync.notifyChange({ urgent: true });
      programarRespaldoDiferido();
      return { success: true, configurada: true };
    }

    if (data.quitar) {
      await run('UPDATE negocios SET password_maestra_hash = NULL, password_maestra_visible = NULL WHERE id = ?', [negocioId]);
      await registrarAuditoria(negocioId, 'quitar_clave_maestra', 'negocio', negocioId, 'Contraseña maestra eliminada');
      if (firebaseSync) firebaseSync.notifyChange({ urgent: true });
      programarRespaldoDiferido();
      return { success: true, configurada: false };
    }
    const password = String(data.password || '');
    if (password.length < 8) return { success: false, error: 'La clave maestra debe tener al menos 8 caracteres.' };
    await run('UPDATE negocios SET password_maestra_hash = ?, password_maestra_visible = ? WHERE id = ?', [
      bcrypt.hashSync(password, 10),
      cifrar(password),
      negocioId
    ]);
    await registrarAuditoria(negocioId, 'cambiar_clave_maestra', 'negocio', negocioId, 'Contraseña maestra actualizada');
    if (firebaseSync) firebaseSync.notifyChange({ urgent: true });
    programarRespaldoDiferido();
    return { success: true, configurada: true };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('factura-verificar-clave', async (event, negocioId, passwordMaestra) => {
  try {
    return await autorizarGestionFactura(Number(negocioId), passwordMaestra);
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('factura-obtener', async (event, negocioId, ventaId) => {
  if (!(await sesionPuedeModulo(negocioId, 'historial', 'venta'))) return respuestaSinPermiso();
  try {
    if (!sesionPermiteNegocio(negocioId)) return respuestaSinPermiso();
    const data = await obtenerFacturaCompleta(Number(negocioId), Number(ventaId));
    if (!data) return { success: false, error: 'El comprobante no existe o fue eliminado.' };
    const negocio = await get('SELECT password_maestra_hash FROM negocios WHERE id = ?', [negocioId]);
    const puedeSinClave = sesionActual.tipo === 'root' || (sesionActual.rol === 'admin' && await sesionEsAdminPrincipal(negocioId));
    return Object.assign({ success: true }, data, {
      configurada: !!(negocio && esHashBcrypt(negocio.password_maestra_hash)),
      puede_sin_clave: puedeSinClave
    });
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('factura-actualizar', async (event, negocioId, ventaId, data = {}) => {
  if (!(await sesionPuedeModulo(negocioId, 'historial'))) return respuestaSinPermiso();
  if (sesionActual.tipo === 'negocio' && sesionActual.rol === 'cajero') {
    const ventaProtegida = await get('SELECT tipo_pago FROM ventas WHERE id = ? AND negocio_id = ?', [ventaId, negocioId]);
    if (ventaProtegida && String(ventaProtegida.tipo_pago || '').toLowerCase().startsWith('fiado')) {
      return { success: false, error: 'El cajero no puede modificar un comprobante fiado. Solo puede registrar abonos en el módulo Fiados.' };
    }
  }
  const auth = await autorizarGestionFactura(negocioId, data.password_maestra);
  if (!auth.success) return auth;
  try {
    const venta = await get('SELECT * FROM ventas WHERE id = ? AND negocio_id = ?', [ventaId, negocioId]);
    if (!venta) return { success: false, error: 'El comprobante no existe o fue eliminado.' };
    if (!(await ventaVisibleParaSesion(negocioId, venta))) return { success: false, error: 'El comprobante no existe o fue eliminado.' };
    const tieneDevoluciones = await get(
      'SELECT COUNT(*) AS total FROM devoluciones WHERE venta_id = ? AND negocio_id = ?',
      [ventaId, negocioId]
    );
    if (tieneDevoluciones && Number(tieneDevoluciones.total) > 0) {
      return { success: false, error: 'Este comprobante tiene devoluciones registradas. No se puede editar porque el stock ya fue devuelto.' };
    }
    if (!Array.isArray(data.items) || !data.items.length) {
      return { success: false, error: 'El comprobante debe conservar al menos un producto.' };
    }

    const originales = await all('SELECT * FROM venta_detalle WHERE venta_id = ? ORDER BY id', [ventaId]);
    const originalPorProducto = new Map();
    for (const item of originales) {
      const clave = item.producto_id === null ? 'n:' + item.nombre : String(item.producto_id);
      if (!originalPorProducto.has(clave)) {
        originalPorProducto.set(clave, {
          cantidad: 0,
          precio: Number(item.precio_unitario) || 0,
          nombre: item.nombre,
          costo: Number(item.costo_unitario) || 0,
          codigo: item.codigo_producto || '',
          categoria_nombre: item.categoria_nombre || '',
          iva_nombre: item.iva_nombre || '',
          iva_porcentaje: item.iva_porcentaje === null ? null : Number(item.iva_porcentaje)
        });
      }
      originalPorProducto.get(clave).cantidad += Number(item.cantidad) || 0;
    }

    const deseados = new Map();
    for (const raw of data.items) {
      const productoId = parseInt(raw.producto_id, 10);
      const cantidad = Math.floor(Number(raw.cantidad));
      if (!productoId || !Number.isFinite(cantidad) || cantidad <= 0) {
        return { success: false, error: 'Hay una cantidad no válida en el comprobante.' };
      }
      const producto = await get(
        `SELECT p.id, p.codigo, p.nombre, p.precio_venta, p.stock, COALESCE(c.nombre, '') AS categoria_nombre,
                COALESCE(c.iva_nombre, '') AS iva_nombre, COALESCE(c.iva_porcentaje, 0) AS iva_porcentaje
         FROM productos p
         LEFT JOIN categorias c ON c.id = p.categoria_id
         WHERE p.id = ? AND p.negocio_id = ?`,
        [productoId, negocioId]
      );
      if (!producto) return { success: false, error: 'Uno de los productos ya no existe en este negocio.' };
      const clave = String(productoId);
      const previo = deseados.get(clave);
      if (previo) {
        previo.cantidad += cantidad;
      } else {
        const original = originalPorProducto.get(clave);
        deseados.set(clave, {
          producto_id: productoId,
          cantidad,
          nombre: producto.nombre,
          stock: Number(producto.stock) || 0,
          precio: original ? original.precio : precioConIva(producto.precio_venta, producto.iva_porcentaje),
          codigo: original && original.codigo ? original.codigo : (producto.codigo || ''),
          categoria_nombre: original && original.categoria_nombre ? original.categoria_nombre : (producto.categoria_nombre || ''),
          iva_nombre: original && original.iva_nombre ? original.iva_nombre : (producto.iva_nombre || 'IVA ' + Number(producto.iva_porcentaje || 0) + '%'),
          iva_porcentaje: original && original.iva_porcentaje !== null ? original.iva_porcentaje : Number(producto.iva_porcentaje) || 0
        });
      }
    }

    for (const [clave, item] of deseados) {
      const anterior = originalPorProducto.get(clave);
      const delta = item.cantidad - (anterior ? anterior.cantidad : 0);
      if (delta > 0 && item.stock < delta) {
        return { success: false, error: 'Stock insuficiente para ' + item.nombre + '. Disponible: ' + item.stock + '.' };
      }
    }

    await run('BEGIN IMMEDIATE');
    let confirmada = false;
    const ventaDestino = await get('SELECT bodega_id FROM ventas WHERE id = ? AND negocio_id = ?', [ventaId, negocioId]);
    const bodegaVenta = ventaDestino && ventaDestino.bodega_id ? Number(ventaDestino.bodega_id) : null;
    try {
      for (const [clave, item] of deseados) {
        const anterior = originalPorProducto.get(clave);
        const delta = item.cantidad - (anterior ? anterior.cantidad : 0);
        if (delta > 0) {
          const actualizado = await run(
            'UPDATE productos SET stock = stock - ? WHERE id = ? AND negocio_id = ? AND stock >= ?',
            [delta, item.producto_id, negocioId, delta]
          );
          if (!actualizado.changes) throw new Error('Stock insuficiente para ' + item.nombre);
          if (bodegaVenta) {
            const bodegaOk = await run(
              'UPDATE stock_bodega SET cantidad = cantidad - ? WHERE bodega_id = ? AND producto_id = ? AND cantidad >= ?',
              [delta, bodegaVenta, item.producto_id, delta]
            );
            if (!bodegaOk.changes) throw new Error('Stock insuficiente en la bodega para ' + item.nombre);
          }
          await consumirLotes(negocioId, item.producto_id, delta);
        } else if (delta < 0) {
          await run('UPDATE productos SET stock = stock + ? WHERE id = ? AND negocio_id = ?', [-delta, item.producto_id, negocioId]);
          if (bodegaVenta) {
            await run('INSERT OR IGNORE INTO stock_bodega (negocio_id, bodega_id, producto_id, cantidad) VALUES (?,?,?,0)', [negocioId, bodegaVenta, item.producto_id]);
            await run('UPDATE stock_bodega SET cantidad = cantidad + ? WHERE bodega_id = ? AND producto_id = ?', [-delta, bodegaVenta, item.producto_id]);
          }
          await devolverLotes(negocioId, item.producto_id, -delta);
        }
      }
      for (const [clave, anterior] of originalPorProducto) {
        if (deseados.has(clave)) continue;
        if (!clave.startsWith('n:')) {
          await run('UPDATE productos SET stock = stock + ? WHERE id = ? AND negocio_id = ?', [anterior.cantidad, Number(clave), negocioId]);
          if (bodegaVenta) {
            await run('INSERT OR IGNORE INTO stock_bodega (negocio_id, bodega_id, producto_id, cantidad) VALUES (?,?,?,0)', [negocioId, bodegaVenta, Number(clave)]);
            await run('UPDATE stock_bodega SET cantidad = cantidad + ? WHERE bodega_id = ? AND producto_id = ?', [anterior.cantidad, bodegaVenta, Number(clave)]);
          }
          await devolverLotes(negocioId, Number(clave), anterior.cantidad);
        }
      }

      await run('DELETE FROM venta_detalle WHERE venta_id = ?', [ventaId]);
      let subtotal = 0;
      for (const item of deseados.values()) {
        const original = originalPorProducto.get(String(item.producto_id));
        const costo = original
          ? Number(original.costo) || 0
          : Number((await get('SELECT precio_compra FROM productos WHERE id = ? AND negocio_id = ?', [item.producto_id, negocioId]) || {}).precio_compra) || 0;
        const linea = item.precio * item.cantidad;
        subtotal += linea;
        await run(
          'INSERT INTO venta_detalle (venta_id, producto_id, nombre, cantidad, precio_unitario, costo_unitario, subtotal, codigo_producto, categoria_nombre, iva_nombre, iva_porcentaje) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
          [ventaId, item.producto_id, item.nombre, item.cantidad, item.precio, costo, linea, item.codigo, item.categoria_nombre, item.iva_nombre, item.iva_porcentaje]
        );
      }

      const descuento = Math.min(Number(venta.descuento) || 0, subtotal);
      const esFiado = /fiado/i.test(String(venta.tipo_pago || ''));
      const baseComision = Math.max(0, subtotal - descuento);
      const pagoAnterior = Number(venta.pago_con) || 0;
      // Solo se conserva el servicio si la venta original lo cobró: inferirlo
      // del cambio de un billete mayor creaba una propina que nunca se cobró.
      const servicioOriginal = Number(venta.propina) || 0;
      const propina = esFiado || servicioOriginal <= 0
        ? 0
        : Math.min(
            Math.round(subtotal * 0.10 * 100) / 100,
            Math.max(0, Math.round((pagoAnterior - baseComision) * 100) / 100)
          );
      const total = Math.round((baseComision + propina) * 100) / 100;
      if (!esFiado && pagoAnterior < total) {
        throw new Error('El nuevo total supera el monto originalmente pagado. Anula la venta y vuelve a cobrarla.');
      }
      const comisionPorcentaje = Number(venta.comision_porcentaje) || 0;
      const comisionMonto = venta.mesero_id
        ? Math.round(baseComision * comisionPorcentaje) / 100
        : 0;
      const pagoCon = esFiado ? total : pagoAnterior;
      const cambio = esFiado ? 0 : Math.round((pagoCon - total) * 100) / 100;
      const cliente = String(data.cliente || venta.cliente || 'Público General').trim() || 'Público General';

      await run(
        `UPDATE ventas SET cliente = ?, subtotal = ?, descuento = ?, total = ?, pago_con = ?, cambio = ?,
                propina = ?, comision_monto = ?, actualizada_en = datetime('now')
         WHERE id = ? AND negocio_id = ?`,
        [cliente, subtotal, descuento, total, pagoCon, cambio, propina, comisionMonto, ventaId, negocioId]
      );
      await marcarVentaPendiente(ventaId, negocioId, 'actualizar');
      await run('COMMIT');
      confirmada = true;
    } catch (e) {
      if (!confirmada) { try { await run('ROLLBACK'); } catch (_) {} }
      return { success: false, error: e.message };
    }
    await registrarAuditoria(negocioId, 'editar_factura', 'venta', ventaId, 'Nuevo total: $' + total.toFixed(2) + (propina > 0 ? ' · Servicio: $' + propina.toFixed(2) : '') + ' · Cliente: ' + cliente);
    programarRespaldoDiferido(true);
    return { success: true, ventaId, subtotal, descuento, propina, total, pago_con: pagoCon, cambio, cliente };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('factura-eliminar', async (event, negocioId, ventaId, data = {}) => {
  if (!(await sesionPuedeModulo(negocioId, 'historial'))) return respuestaSinPermiso();
  if (sesionActual.tipo === 'negocio' && sesionActual.rol === 'cajero') {
    const ventaProtegida = await get('SELECT tipo_pago FROM ventas WHERE id = ? AND negocio_id = ?', [ventaId, negocioId]);
    if (ventaProtegida && String(ventaProtegida.tipo_pago || '').toLowerCase().startsWith('fiado')) {
      return { success: false, error: 'El cajero no puede eliminar un comprobante fiado. Solo puede registrar abonos en el módulo Fiados.' };
    }
  }
  const auth = await autorizarGestionFactura(negocioId, data.password_maestra);
  if (!auth.success) return auth;
  try {
    const venta = await get('SELECT id, bodega_id, sucursal_id, tipo_pago, total FROM ventas WHERE id = ? AND negocio_id = ?', [ventaId, negocioId]);
    if (!venta) return { success: false, error: 'El comprobante no existe o ya fue eliminado.' };
    if (!(await ventaVisibleParaSesion(negocioId, venta))) return { success: false, error: 'El comprobante no existe o ya fue eliminado.' };
    // Una venta fiada con abonos no se puede borrar sin más: se perdería la
    // deuda del cliente aunque el dinero ya entró a la caja.
    if (/fiado/i.test(String(venta.tipo_pago || ''))) {
      const abonos = await get(
        'SELECT COUNT(*) AS c FROM venta_pagos WHERE venta_id = ? AND negocio_id = ?',
        [ventaId, negocioId]
      );
      if (abonos && Number(abonos.c) > 0) {
        return { success: false, error: 'Este comprobante fiado tiene abonos registrados. No se puede eliminar porque se borraría la deuda del cliente; edita el comprobante en su lugar.' };
      }
    }
    const bodegaVenta = venta.bodega_id ? Number(venta.bodega_id) : null;
    const tieneDevoluciones = await get(
      'SELECT COUNT(*) AS total FROM devoluciones WHERE venta_id = ? AND negocio_id = ?',
      [ventaId, negocioId]
    );
    if (tieneDevoluciones && Number(tieneDevoluciones.total) > 0) {
      return { success: false, error: 'Este comprobante tiene devoluciones registradas. No se puede eliminar porque el stock ya fue devuelto.' };
    }
    const items = await all('SELECT * FROM venta_detalle WHERE venta_id = ?', [ventaId]);

    await run('BEGIN IMMEDIATE');
    let confirmada = false;
    try {
      for (const item of items) {
        if (!item.producto_id) continue;
        await run('UPDATE productos SET stock = stock + ? WHERE id = ? AND negocio_id = ?', [
          Number(item.cantidad) || 0,
          item.producto_id,
          negocioId
        ]);
        if (bodegaVenta) {
          await run('INSERT OR IGNORE INTO stock_bodega (negocio_id, bodega_id, producto_id, cantidad) VALUES (?,?,?,0)', [negocioId, bodegaVenta, item.producto_id]);
          await run('UPDATE stock_bodega SET cantidad = cantidad + ? WHERE bodega_id = ? AND producto_id = ?', [Number(item.cantidad) || 0, bodegaVenta, item.producto_id]);
        }
        await devolverLotes(negocioId, item.producto_id, item.cantidad);
      }
      await run('DELETE FROM venta_pagos WHERE venta_id = ? AND negocio_id = ?', [ventaId, negocioId]);
      await run('DELETE FROM venta_detalle WHERE venta_id = ?', [ventaId]);
      await run('DELETE FROM ventas WHERE id = ? AND negocio_id = ?', [ventaId, negocioId]);
      await marcarVentaPendiente(ventaId, negocioId, 'eliminar');
      await run('COMMIT');
      confirmada = true;
    } catch (e) {
      if (!confirmada) { try { await run('ROLLBACK'); } catch (_) {} }
      return { success: false, error: e.message };
    }
    await registrarAuditoria(negocioId, 'eliminar_factura', 'venta', ventaId, 'Comprobante eliminado');
    programarRespaldoDiferido(true);
    return { success: true, ventaId };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

function altoTicketMm(data) {
  const items = (data && data.items) || [];
  const lineas = items.reduce((total, item) => {
    const nombre = String(item.nombre || '');
    return total + (nombre.length > 34 ? 2 : 1);
  }, 0);
  return Math.min(1000, Math.max(140, 96 + lineas * 9 + 50));
}

async function altoRealTicketMm(win, data) {
  try {
    const px = await win.webContents.executeJavaScript(
      'new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => {' +
      ' const pie = document.querySelector(".pie");' +
      ' resolve(pie ? pie.getBoundingClientRect().bottom + window.scrollY' +
      '   : Math.max(document.body.scrollHeight, document.body.getBoundingClientRect().height));' +
      '})))'
    );
    if (Number.isFinite(px) && px > 0) return Math.min(1000, Math.ceil((px * 25.4) / 96) + 8);
  } catch (_) {}
  return altoTicketMm(data);
}

function htmlFactura(data, altoPaginaMm) {
  const { venta, items, negocio, comprador, sucursal } = data;
  const emisor = sucursal ? Object.assign({}, negocio, {
    razon_social: sucursal.razon_social || (negocio && negocio.razon_social),
    rfc: sucursal.rfc || (negocio && negocio.rfc),
    direccion: sucursal.direccion || (negocio && negocio.direccion),
    ciudad: sucursal.ciudad || (negocio && negocio.ciudad),
    telefono: sucursal.telefono || (negocio && negocio.telefono)
  }) : negocio;
  const mesaNumero = String((venta && venta.mesa_nombre) || '').trim().replace(/^(?:mesa\s*)+/i, '').trim();
  const etiquetaMesa = mesaNumero ? 'Mesa ' + mesaNumero : 'Mesa';
  const qr = data.qrDataUrl
    ? '<div class="qr"><img src="' + data.qrDataUrl + '" alt="QR informativo"><div class="small">QR informativo del recibo · No valida ante la DIAN</div></div>'
    : '';
  const esc = (valor) => String(valor === undefined || valor === null ? '' : valor).replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
  const dinero = (n) => Number(n || 0).toFixed(2);
  const resumenImpuestos = new Map();
  let baseGravable = 0;
  let lineasSinImpuestoRegistrado = 0;
  (items || []).forEach((item) => {
    const tarifaRegistrada = item.iva_porcentaje !== null && item.iva_porcentaje !== undefined && item.iva_porcentaje !== '';
    if (!tarifaRegistrada) {
      lineasSinImpuestoRegistrado++;
      item._impuesto = null;
      return;
    }
    const porcentaje = Math.max(0, Number(item.iva_porcentaje) || 0);
    const bruto = Number(item.subtotal) || 0;
    const base = porcentaje ? bruto / (1 + porcentaje / 100) : bruto;
    const impuesto = bruto - base;
    baseGravable += base;
    const nombre = item.iva_nombre || ('IVA ' + porcentaje + '%');
    const clave = porcentaje + '|' + nombre;
    const actual = resumenImpuestos.get(clave) || { nombre, porcentaje, base: 0, impuesto: 0 };
    actual.base += base;
    actual.impuesto += impuesto;
    resumenImpuestos.set(clave, actual);
    item._baseImponible = base;
    item._impuesto = impuesto;
  });
  const capital = (texto) => {
    const s = String(texto || '');
    return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
  };
  const lineas = (items || []).map((item) => (
    '<tr><td class="c">' + (item.cantidad || 0) + '</td>' +
    '<td><div class="prod">' + esc(item.nombre) + '</div><div class="sub">Cód. ' + esc(item.codigo_producto || item.producto_id || '-') + ' · ' + esc(item.categoria_nombre || 'Sin categoría') + ' · UND</div><div class="sub">$' + dinero(item.precio_unitario) + ' c/u · ' + (item.iva_porcentaje === null || item.iva_porcentaje === undefined ? 'IVA no registrado' : esc(item.iva_nombre || ('IVA ' + (Number(item.iva_porcentaje) || 0) + '%')) + ' · IVA $' + dinero(item._impuesto)) + '</div></td>' +
    '<td class="r">$' + dinero(item.subtotal) + '</td></tr>'
  )).join('');
  const contacto = [emisor && emisor.direccion, emisor && emisor.ciudad, emisor && emisor.telefono].filter(Boolean).join(' · ');
  const esFiado = /fiado/i.test(String(venta.tipo_pago || ''));
  const abonoRegistrado = Number(venta.monto_abonado) || 0;
  const pagoCompleto = esFiado && (/saldo pagado/i.test(String(venta.tipo_pago || '')) || abonoRegistrado + 0.009 >= Number(venta.total || 0));
  const descuento = Number(venta.descuento) || 0;
  const propina = Number(venta.propina) || 0;
  const pagoCon = Number(venta.pago_con) || 0;
  const cambio = Number(venta.cambio) || 0;
  return '<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><title>Ticket #' + esc(venta.id) + '</title><style>' +
    '@page{size:80mm ' + (altoPaginaMm ? altoPaginaMm + 'mm' : 'auto') + ';margin:0}' +
    '*{box-sizing:border-box}' +
    'html,body{margin:0;padding:0;background:#fff;color:#000}' +
    'body{width:80mm;font-family:Consolas,"Courier New",monospace;font-size:11px;line-height:1.32;padding:4mm 3mm 76px}' +
    '.dato{font-size:9.5px;text-align:center;margin:1px 0;color:#222}' +
    '.titulo{text-align:center;font-size:11px;font-weight:700;letter-spacing:1px;border-top:1px dashed #000;border-bottom:1px dashed #000;padding:5px 0;margin:7px 0}' +
    '.titulo small{display:block;font-size:8.5px;font-weight:600;letter-spacing:.5px;margin-top:1px}' +
    '.meta div{display:flex;justify-content:space-between;gap:6px;font-size:10.5px;margin:1.5px 0}' +
    '.meta span:first-child{color:#333}' +
    '.meta strong{font-weight:700}' +
    'table{width:100%;border-collapse:collapse;font-size:10.5px;margin-top:2px}' +
    'th{font-size:9px;text-transform:uppercase;letter-spacing:.4px;border-bottom:1px dashed #000;padding:3px 0;text-align:left}' +
    'th.c,td.c{text-align:center}th.r,td.r{text-align:right;white-space:nowrap}' +
    'td{padding:4px 0;border-bottom:1px dotted #999;vertical-align:top}' +
    'tr,.totales,.pie{page-break-inside:avoid}' +
    'thead{display:table-header-group}' +
    '.prod{font-weight:700;line-height:1.25;word-break:break-word}' +
    '.sub{font-size:9px;color:#333;margin-top:1px}' +
    '.totales{margin-top:7px;font-size:11px}' +
    '.totales div{display:flex;justify-content:space-between;padding:1.5px 0}' +
    '.total{font-size:15px;font-weight:800;border-top:1px solid #000;border-bottom:1px solid #000;padding:5px 0;margin:4px 0}' +
    '.pie{text-align:center;font-size:9.5px;line-height:1.45;border-top:1px dashed #000;margin-top:8px;padding-top:6px}' +
    '.qr{text-align:center;margin:9px auto 0;page-break-inside:avoid}.qr img{width:30mm;height:30mm;image-rendering:pixelated}.qr .small{margin-top:3px}' +
    '.pie strong{font-size:10px}' +
    '.small{font-size:8.5px;color:#222}' +
    '.acciones{position:fixed;left:0;right:0;bottom:0;display:flex;gap:8px;justify-content:center;align-items:center;padding:10px 12px;background:#0f172a;box-shadow:0 -6px 18px rgba(0,0,0,.28);z-index:9}' +
    '.acciones button{appearance:none;border:0;border-radius:9px;padding:10px 14px;font:700 12px Arial,sans-serif;cursor:pointer}' +
    '.acciones .primario{background:#22c55e;color:#04250f}' +
    '.acciones .secundario{background:#f1f5f9;color:#0f172a}' +
    '.acciones .cerrar{background:rgba(255,255,255,.14);color:#fff}' +
    '.aviso-ticket{position:fixed;left:10px;right:10px;bottom:62px;background:#7f1d1d;color:#fff;border-radius:8px;padding:9px 11px;font:12px/1.35 Arial,sans-serif;display:none;z-index:10;box-shadow:0 6px 16px rgba(0,0,0,.3)}' +
    '@media print{body{padding:4mm 3mm 5mm}.acciones,.aviso-ticket{display:none!important}}' +
    '</style></head><body>' +
    (emisor && emisor.razon_social ? '<div class="dato">' + esc(emisor.razon_social) + '</div>' : '') +
    (sucursal && sucursal.nombre ? '<div class="dato">Sucursal: ' + esc(sucursal.nombre) + '</div>' : '') +
    (contacto ? '<div class="dato">' + esc(contacto) + '</div>' : '') +
    (emisor && emisor.rfc ? '<div class="dato">NIT: ' + esc(emisor.rfc) + '</div>' : '') +
    '<div class="titulo">' + (venta.actualizada_en ? 'RECIBO DE VENTA CORREGIDO' : 'RECIBO DE VENTA') + '<small>COPIA DEL CLIENTE · FOLIO INTERNO</small></div>' +
    '<div class="meta">' +
    '<div><span>Folio interno</span><strong>#' + esc(venta.id) + '</strong></div>' +
    '<div><span>Fecha y hora</span><span>' + esc(venta.fecha_local || venta.fecha) + '</span></div>' +
    '<div><span>Atendió</span><span>' + esc(venta.cajero || '-') + '</span></div>' +
    '<div><span>Cliente</span><span>' + esc((comprador && comprador.nombre) || venta.cliente || 'Consumidor final') + '</span></div>' +
    (comprador && comprador.documento ? '<div><span>' + esc(comprador.tipo_documento || 'Documento') + '</span><span>' + esc(comprador.documento) + '</span></div>' : '') +
    '<div><span>Tipo</span><span>' + esc(venta.tipo_venta === 'mesa' ? etiquetaMesa : 'Particular') + '</span></div>' +
    (venta.mesero_nombre ? '<div><span>Mesero</span><span>' + esc(venta.mesero_nombre) + '</span></div>' : '') +
    '<div><span>Pago</span><span>' + esc(pagoCompleto ? 'Fiado · saldo pagado' : (esFiado ? 'Fiado (crédito)' : capital(venta.tipo_pago || 'Efectivo'))) + '</span></div>' +
    '</div>' +
    '<table><thead><tr><th class="c" style="width:13%">Cant</th><th>Descripción</th><th class="r" style="width:28%">Importe</th></tr></thead><tbody>' + lineas + '</tbody></table>' +
    '<div class="totales">' +
    (lineasSinImpuestoRegistrado ? '<div><span>Impuestos</span><span>Sin desglose histórico (' + lineasSinImpuestoRegistrado + ' línea(s))</span></div>' : '') +
    '<div><span>Base antes de IVA</span><span>$' + dinero(baseGravable) + '</span></div>' +
    Array.from(resumenImpuestos.values()).map((impuesto) => '<div><span>' + esc(impuesto.nombre) + ' (' + dinero(impuesto.porcentaje) + '%)</span><span>$' + dinero(impuesto.impuesto) + '</span></div>').join('') +
    (descuento > 0.009 ? '<div><span>Descuento</span><span>-$' + dinero(descuento) + '</span></div>' : '') +
    (propina > 0.009 ? '<div><span>Servicio</span><span>$' + dinero(propina) + '</span></div>' : '') +
    '<div class="total"><span>TOTAL PAGADO</span><span>$' + dinero(venta.total) + '</span></div>' +
    (esFiado ? '<div><span>Crédito</span><span>$' + dinero(venta.total) + '</span></div>' : '') +
    (!esFiado && pagoCon > 0 ? '<div><span>Paga con</span><span>$' + dinero(pagoCon) + '</span></div><div><span>Cambio</span><span>$' + dinero(cambio) + '</span></div>' : '') +
    '<div><span>Artículos</span><span>' + (items || []).reduce((n, i) => n + (Number(i.cantidad) || 0), 0) + '</span></div>' +
    '</div>' +
    '<div class="pie"><strong>¡GRACIAS POR SU COMPRA!</strong><br>Conserve este comprobante de venta' +
    (venta.actualizada_en ? '<br><span class="small">Ticket corregido el ' + esc(venta.actualizada_en) + '</span>' : '') +
    '<br><span class="small">LicorPOS · Punto de Venta</span></div>' +
    qr +
    '<div class="aviso-ticket" id="avisoTicket"></div>' +
    '<div class="acciones">' +
    '<button class="primario" onclick="imprimirTicket()">Imprimir</button>' +
    '<button class="secundario" onclick="guardarPdfTicket()">Guardar PDF</button>' +
    '<button class="cerrar" onclick="window.close()">Cerrar</button>' +
    '</div>' +
    '<script>' +
    'function mostrarAvisoTicket(t){var e=document.getElementById("avisoTicket");if(!e)return;e.textContent=t||"";e.style.display=t?"block":"none";}' +
    'async function imprimirTicket(){if(!window.ticketApi){mostrarAvisoTicket("La impresión no está disponible en esta ventana.");return;}' +
    'mostrarAvisoTicket("Abriendo la ventana de impresión de Windows...");' +
    'try{var r=await window.ticketApi.imprimir();' +
    'if(r&&r.success){mostrarAvisoTicket("");}else if(r&&r.canceled){mostrarAvisoTicket("Impresión cancelada.");}' +
    'else{mostrarAvisoTicket((r&&r.error)||"No se pudo imprimir.");}}catch(e){mostrarAvisoTicket("No se pudo imprimir: "+e.message);}}' +
    'async function guardarPdfTicket(){if(!window.ticketApi){mostrarAvisoTicket("Guardar PDF no está disponible en esta ventana.");return;}' +
    'mostrarAvisoTicket("Elige dónde guardar el PDF...");' +
    'try{var r=await window.ticketApi.guardarPdf();' +
    'if(r&&r.success){mostrarAvisoTicket("Copia guardada en: "+r.path);}else if(r&&r.canceled){mostrarAvisoTicket("");}' +
    'else{mostrarAvisoTicket((r&&r.error)||"No se pudo guardar el PDF.");}}catch(e){mostrarAvisoTicket("No se pudo guardar el PDF: "+e.message);}}' +
    '</scr' + 'ipt>' +
    '</body></html>';
}

function ventanaTicket(html) {
  const win = new BrowserWindow({
    width: 400,
    height: 760,
    minWidth: 340,
    minHeight: 480,
    show: true,
    autoHideMenuBar: true,
    backgroundColor: '#ffffff',
    title: 'Ticket POS',
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: path.join(__dirname, 'ticket-preload.js')
    }
  });
  if (html) win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
  return win;
}

const ALTO_PAGINA_TICKET_MM = 340;

async function prepararTicket(win, data) {
  const payload = {
    tipo: 'recibo_interno_informativo',
    validacion_dian: false,
    negocio: (data.negocio && (data.negocio.nombre_comercial || data.negocio.razon_social)) || 'LicorPOS',
    nit: (data.negocio && data.negocio.rfc) || null,
    folio: data.venta && data.venta.id,
    fecha: data.venta && (data.venta.fecha_local || data.venta.fecha),
    total_cop: Number(data.venta && data.venta.total) || 0,
    comprador: (data.comprador && data.comprador.documento) || null
  };
  data.qrDataUrl = await QRCode.toDataURL(JSON.stringify(payload), { errorCorrectionLevel: 'M', margin: 1, width: 240 });
  await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(htmlFactura(data)));
  const alto = await altoRealTicketMm(win, data);
  if (alto <= ALTO_PAGINA_TICKET_MM) return alto;
  const paginado = htmlFactura(data, ALTO_PAGINA_TICKET_MM);
  await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(paginado));
  return ALTO_PAGINA_TICKET_MM;
}

const ticketsAbiertos = new Map();

function avisoEnTicket(win, texto) {
  if (!win || win.isDestroyed()) return;
  win.webContents
    .executeJavaScript('typeof mostrarAvisoTicket === "function" && mostrarAvisoTicket(' + JSON.stringify(String(texto || '')) + ')')
    .catch(() => {});
}

async function abrirVentanaTicket(negocioId, ventaId, data) {
  const win = ventanaTicket();
  const clave = win.webContents.id;
  ticketsAbiertos.set(clave, { negocioId: Number(negocioId), ventaId: Number(ventaId), alto: 0 });
  win.on('closed', () => ticketsAbiertos.delete(clave));
  try {
    const alto = await prepararTicket(win, data);
    ticketsAbiertos.set(clave, { negocioId: Number(negocioId), ventaId: Number(ventaId), alto });
  } catch (e) {
    ticketsAbiertos.delete(clave);
    if (!win.isDestroyed()) win.destroy();
    throw e;
  }
  win.show();
  win.focus();
  try { win.moveTop(); } catch (_) {}
  return win;
}

function imprimirTicketEnVentana(win) {
  return new Promise((resolve) => {
    const info = win && !win.isDestroyed() ? ticketsAbiertos.get(win.webContents.id) : null;
    if (!info || !info.alto) {
      const error = 'La vista del ticket no está lista. Cierra la ventana y vuelve a intentarlo.';
      avisoEnTicket(win, error);
      return resolve({ success: false, error });
    }
    const opciones = {
      silent: false,
      printBackground: true,
      margins: { marginType: 'none' },
      pageSize: { width: 80000, height: info.alto * 1000 }
    };
    win.webContents.print(opciones, (ok, motivo) => {
      const cancelado = /cancel/i.test(String(motivo || ''));
      if (!ok && !cancelado) {
        const error = 'Windows no pudo abrir la impresión: ' + (motivo || 'verifica que haya una impresora instalada y activa.') +
          ' Puedes revisar la impresora y usar el botón Imprimir de nuevo.';
        avisoEnTicket(win, error);
        return resolve({ success: false, error });
      }
      if (!ok && cancelado) avisoEnTicket(win, 'Impresión cancelada.');
      resolve({ success: !!ok, canceled: cancelado });
    });
  });
}

async function guardarPdfFactura(negocioId, ventaId, ventanaPadre) {
  const data = await obtenerFacturaCompleta(Number(negocioId), Number(ventaId));
  if (!data) return { success: false, error: 'El comprobante no existe.' };
  const opcionesPdf = {
    title: 'Guardar ticket en PDF',
    defaultPath: 'Ticket-' + data.venta.id + '.pdf',
    filters: [{ name: 'PDF', extensions: ['pdf'] }]
  };
  const padre = ventanaPadre && !ventanaPadre.isDestroyed()
    ? ventanaPadre
    : (mainWindow && !mainWindow.isDestroyed() ? mainWindow : null);
  const elegido = padre ? await dialog.showSaveDialog(padre, opcionesPdf) : await dialog.showSaveDialog(opcionesPdf);
  if (elegido.canceled || !elegido.filePath) return { success: false, canceled: true };
  const win = new BrowserWindow({ show: false, webPreferences: { nodeIntegration: false, contextIsolation: true } });
  try {
    const alto = await prepararTicket(win, data);
    const pdf = await win.webContents.printToPDF({
      printBackground: true,
      margins: { top: 0, bottom: 0, left: 0, right: 0 },
      pageSize: { width: 80000, height: alto * 1000 }
    });
    await fsp.writeFile(elegido.filePath, pdf);
  } finally {
    if (!win.isDestroyed()) win.destroy();
  }
  return { success: true, path: elegido.filePath };
}

ipcMain.handle('ticket-imprimir-actual', async (event) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win || !ticketsAbiertos.has(event.sender.id)) {
    return { success: false, error: 'La vista del ticket no está disponible.' };
  }
  return imprimirTicketEnVentana(win);
});

ipcMain.handle('ticket-pdf-actual', async (event) => {
  const info = ticketsAbiertos.get(event.sender.id);
  if (!info) return { success: false, error: 'La vista del ticket no está disponible.' };
  return guardarPdfFactura(info.negocioId, info.ventaId, BrowserWindow.fromWebContents(event.sender));
});

ipcMain.handle('factura-imprimir', async (event, negocioId, ventaId) => {
  if (!(await sesionPuedeModulo(negocioId, 'historial', 'venta'))) return respuestaSinPermiso();
  try {
    if (!sesionPermiteNegocio(negocioId)) return respuestaSinPermiso();
    const data = await obtenerFacturaCompleta(Number(negocioId), Number(ventaId));
    if (!data) return { success: false, error: 'El comprobante no existe.' };
    const win = await abrirVentanaTicket(negocioId, ventaId, data);
    setTimeout(() => {
      if (!win.isDestroyed()) imprimirTicketEnVentana(win);
    }, 600);
    return { success: true };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('factura-pdf', async (event, negocioId, ventaId) => {
  if (!(await sesionPuedeModulo(negocioId, 'historial', 'venta'))) return respuestaSinPermiso();
  try {
    if (!sesionPermiteNegocio(negocioId)) return respuestaSinPermiso();
    return await guardarPdfFactura(negocioId, ventaId, null);
  } catch (e) {
    return { success: false, error: e.message };
  }
});

function htmlComprobanteRoot(comprobante) {
  const c = comprobante || {};
  const esc = (valor) => String(valor === undefined || valor === null ? '' : valor)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
  const numero = String(c.id || '0').padStart(6, '0');
  const fecha = esc(c.fecha || new Date().toISOString().split('T')[0]);
  const total = Math.round(Number(c.monto) || 0);
  return `<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8">
  <title>Comprobante #${numero}</title>
  <style>
    @page { size: A4; margin: 16mm; }
    * { box-sizing: border-box; }
    body { font-family: Arial, Helvetica, sans-serif; color: #111827; margin: 0; font-size: 13px; }
    .head { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 3px solid #d97706; padding-bottom: 16px; margin-bottom: 22px; }
    .brand { font-size: 20px; font-weight: 800; color: #b45309; }
    .brand small { display: block; font-size: 11px; font-weight: 400; color: #6b7280; margin-top: 4px; }
    .num { text-align: right; font-size: 12px; color: #4b5563; line-height: 1.6; }
    .num strong { font-size: 15px; color: #111827; }
    h1 { font-size: 16px; margin: 0 0 16px; }
    .box { border: 1px solid #e5e7eb; border-radius: 8px; padding: 14px 16px; margin-bottom: 18px; }
    .box strong { display: block; margin-bottom: 6px; color: #374151; }
    .row { display: flex; gap: 18px; margin-bottom: 9px; }
    .row span { min-width: 95px; color: #6b7280; }
    .row b { color: #111827; }
    .total { border-top: 2px solid #111827; margin-top: 18px; padding-top: 12px; display: flex; justify-content: flex-end; font-size: 17px; }
    .total strong { color: #b45309; }
    .foot { margin-top: 36px; border-top: 1px solid #e5e7eb; padding-top: 12px; font-size: 10.5px; color: #6b7280; text-align: center; line-height: 1.6; }
  </style>
</head>
<body>
  <div class="head">
    <div class="brand">Pacific Code<small>Licor POS · Comprobante de pago</small></div>
    <div class="num">Comprobante<br><strong>#${numero}</strong><br>${fecha}</div>
  </div>
  <h1>Detalle del pago</h1>
  <div class="box">
    <strong>Cliente</strong>
    <div class="row"><span>Nombre:</span><b>${esc(c.cliente || 'Cliente general')}</b></div>
    <div class="row"><span>Documento:</span><b>${esc(c.documento || '-')}</b></div>
    <div class="row"><span>Dirección:</span><b>${esc([c.direccion, c.ciudad].filter(Boolean).join(', ') || '-')}</b></div>
    <div class="row"><span>Correo:</span><b>${esc(c.correo || '-')}</b></div>
    <div class="row"><span>WhatsApp:</span><b>${esc(c.whatsapp || '-')}</b></div>
  </div>
  <div class="box">
    <strong>Concepto</strong>
    <div class="row"><span>Detalle:</span><b>${esc(c.concepto || '-')}</b></div>
    <div class="row"><span>Membresía:</span><b>${esc(c.membresia || '-')}</b></div>
    <div class="row"><span>Método:</span><b>${esc(c.metodo || '-')}</b></div>
    <div class="row"><span>Referencia:</span><b>${esc(c.referencia || '-')}</b></div>
  </div>
  <div class="total">Total pagado: <strong>&nbsp;$${total}</strong></div>
  <div class="foot">Comprobante generado por Pacific Code · Licor POS<br>Este documento acredita el pago registrado en el sistema.</div>
</body>
</html>`;
}

async function ventanaComprobanteRoot(comprobante) {
  const win = new BrowserWindow({ show: false, width: 794, height: 1123, webPreferences: { nodeIntegration: false, contextIsolation: true } });
  try {
    await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(htmlComprobanteRoot(comprobante)));
    return win;
  } catch (e) {
    if (!win.isDestroyed()) win.destroy();
    throw e;
  }
}

async function guardarComprobanteRootPdf(comprobante, ruta) {
  const win = await ventanaComprobanteRoot(comprobante);
  try {
    const pdf = await win.webContents.printToPDF({
      printBackground: true,
      pageSize: 'A4',
      margins: { top: 0, bottom: 0, left: 0, right: 0 }
    });
    await fsp.writeFile(ruta, pdf);
  } finally {
    if (!win.isDestroyed()) win.destroy();
  }
}

ipcMain.handle('comprobante-root-imprimir', async (event, comprobante) => {
  if (!sesionRootActiva) return respuestaSinPermiso();
  let win = null;
  try {
    win = await ventanaComprobanteRoot(comprobante);
    return await new Promise((resolve) => {
      win.webContents.print({ printBackground: true }, (ok, motivo) => {
        const cancelado = /cancel/i.test(String(motivo || ''));
        resolve(ok
          ? { success: true }
          : { success: false, canceled: cancelado, error: cancelado ? '' : (motivo || 'No se pudo abrir la impresión') });
      });
    });
  } catch (e) {
    return { success: false, error: e.message };
  } finally {
    setTimeout(() => { if (win && !win.isDestroyed()) win.destroy(); }, 800);
  }
});

ipcMain.handle('comprobante-root-pdf', async (event, comprobante) => {
  if (!sesionRootActiva) return respuestaSinPermiso();
  try {
    const numero = String((comprobante && comprobante.id) || '0').replace(/\D/g, '').slice(0, 12).padStart(6, '0');
    const elegido = await dialog.showSaveDialog(mainWindow, {
      title: 'Guardar comprobante',
      defaultPath: 'Comprobante-' + numero + '.pdf',
      filters: [{ name: 'PDF', extensions: ['pdf'] }]
    });
    if (elegido.canceled || !elegido.filePath) return { success: false, canceled: true };
    await guardarComprobanteRootPdf(comprobante, elegido.filePath);
    return { success: true, path: elegido.filePath };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('comprobante-root-enviar', async (event, comprobante, canal) => {
  if (!sesionRootActiva) return respuestaSinPermiso();
  try {
    const datos = comprobante || {};
    const numero = String(datos.id || '0').replace(/\D/g, '').slice(0, 12).padStart(6, '0');
    const dir = path.join(app.getPath('userData'), 'comprobantes');
    await asegurarDir(dir);
    const pdfPath = path.join(dir, 'Comprobante-' + numero + '.pdf');
    await guardarComprobanteRootPdf(datos, pdfPath);

    const detalle = [
      'Comprobante #' + numero + ' · Pacific Code · Licor POS',
      'Fecha: ' + String(datos.fecha || ''),
      'Cliente: ' + String(datos.cliente || 'Cliente general'),
      'Concepto: ' + String(datos.concepto || ''),
      'Total: $' + Math.round(Number(datos.monto) || 0),
      '',
      'El PDF del comprobante quedó guardado en:',
      pdfPath
    ].join('\n');
    const asunto = 'Comprobante #' + numero + ' · Licor POS';

    if (canal === 'whatsapp') {
      const telefono = String(datos.whatsapp || '').replace(/\D/g, '');
      if (!telefono) return { success: false, error: 'El negocio no tiene WhatsApp registrado' };
      await shell.openExternal('https://wa.me/' + telefono + '?text=' + encodeURIComponent(detalle));
    } else {
      const correo = String(datos.correo || '').trim();
      if (!correo) return { success: false, error: 'El negocio no tiene correo registrado' };
      await shell.openExternal('mailto:' + encodeURIComponent(correo) + '?subject=' + encodeURIComponent(asunto) + '&body=' + encodeURIComponent(detalle));
    }
    return { success: true, path: pdfPath };
  } catch (e) {
    return { success: false, error: e.message };
  }
});
