let user = {};
try { user = JSON.parse(sessionStorage.getItem('user') || '{}') || {}; } catch (e) { user = {}; }
if (!user.id || user.tipo !== 'negocio') {
  window.location.replace('login.html');
  user = { id: null, tipo: 'negocio', nombre: 'Invitado', username: 'invitado', rol: '' };
}
const negocioId = user.negocio_id;
if (user.root_view) {
  const volverRoot = document.getElementById('rootViewExit');
  if (volverRoot) volverRoot.style.display = '';
}

document.getElementById('userDisplay').textContent = user.root_view ? 'ROOT · Vista de ' + (user.nombre || user.username) : (user.nombre || user.username);
document.getElementById('userRol').textContent = user.root_view ? 'VISTA SUPERVISADA' : user.rol;
document.getElementById('avatar').textContent = (user.nombre||user.username).charAt(0).toUpperCase();

if(window.api && window.api.onSesionCerrada){
  window.api.onSesionCerrada(() => {
    try { sessionStorage.clear(); } catch (e) {}
    try { window.location.replace('login.html?salir=' + Date.now()); } catch (e) { window.location.href = 'login.html'; }
  });
}
if(window.api && window.api.onLicenciaBloqueada){
  window.api.onLicenciaBloqueada((info) => {
    try { sessionStorage.clear(); } catch (e) {}
    try { sessionStorage.setItem('licenciaBloqueo', JSON.stringify(info || {})); } catch (e) {}
    try { window.location.replace('login.html?bloqueo=' + Date.now()); } catch (e) { window.location.href = 'login.html'; }
  });
}

let cerrandoSesion = false;
async function logout(){
  if(cerrandoSesion) return;
  cerrandoSesion = true;
  if(user.root_view){ await salirVistaRoot(); return; }
  let sesionCerrada = false;
  try { const res = await window.api.logout(); sesionCerrada = !!(res && res.success); } catch (e) {}
  try { sessionStorage.clear(); } catch (e) {}
  if(!sesionCerrada) try { window.location.replace('login.html?salir=' + Date.now()); } catch (e) { window.location.href = 'login.html'; }
}

async function salirVistaRoot(){
  if(cerrandoSesion && !user.root_view) return;
  cerrandoSesion = true;
  const res = await window.api.rootTerminarVistaUsuario();
  if(!res || !res.success){ cerrandoSesion = false; alert(res && res.error ? res.error : 'No se pudo volver al panel ROOT.'); return; }
  sessionStorage.setItem('user', JSON.stringify(res.user));
  window.location.replace('root.html');
}

function actualizarReloj(){
  const el = document.getElementById('reloj');
  if(el) el.textContent = new Date().toLocaleString('es-ES', { weekday:'long', year:'numeric', month:'long', day:'numeric', hour:'2-digit', minute:'2-digit' });
}
actualizarReloj();
setInterval(actualizarReloj, 1000);

const navItems = document.querySelectorAll('.nav-item');
const views = document.querySelectorAll('.view');
const pageTitle = document.getElementById('pageTitle');
const esAdmin = user.rol === 'admin';
const esVistaRoot = !!user.root_view;
const MODULOS_SISTEMA = [
  { id: 'venta', nombre: 'Punto de Venta', icono: 'ri-shopping-cart-2-line' },
  { id: 'caja', nombre: 'Caja y turnos', icono: 'ri-wallet-3-line' },
  { id: 'mesas', nombre: 'Mesas', icono: 'ri-table-line' },
  { id: 'meseros', nombre: 'Meseros', icono: 'ri-user-star-line' },
  { id: 'productos', nombre: 'Productos', icono: 'ri-box-3-line' },
  { id: 'categorias', nombre: 'Categorías', icono: 'ri-price-tag-3-line' },
  { id: 'compras', nombre: 'Compras', icono: 'ri-truck-line' },
  { id: 'gastos', nombre: 'Gastos operativos', icono: 'ri-wallet-3-line' },
  { id: 'clientes', nombre: 'Fiados', icono: 'ri-hand-coin-line' },
  { id: 'historial', nombre: 'Comprobantes y Ventas', icono: 'ri-file-list-3-line' },
  { id: 'reportes', nombre: 'Reportes', icono: 'ri-bar-chart-box-line' },
  { id: 'comisiones', nombre: 'Comisiones y servicio', icono: 'ri-hand-coin-line' },
  { id: 'sucursales', nombre: 'Sucursales', icono: 'ri-store-3-line' }
];
const modulosBase = esVistaRoot ? MODULOS_SISTEMA.map(m => m.id) : (Array.isArray(user.modulos) ? user.modulos : (esAdmin ? MODULOS_SISTEMA.map(m => m.id) : ['venta', 'caja', 'historial']));
const modulosAsignados = modulosBase.includes('venta') && !modulosBase.includes('caja') ? modulosBase.concat('caja') : modulosBase;
const titulos = {inicio:'Inicio', venta:'Punto de Venta', caja:'Caja y turnos', mesas:'Mesas', meseros:'Meseros', productos:'Productos', categorias:'Categorías', compras:'Compras', gastos:'Gastos operativos', clientes:'Clientes y fiados', usuarios:'Usuarios', auditoria:'Auditoría', configuracion:'Configuración', historial:'Comprobantes y Ventas', reportes:'Reportes y Estadísticas', comisiones:'Comisiones y servicio', sucursales:'Sucursales'};
const iconosModulo = {inicio:'ri-dashboard-3-line', venta:'ri-shopping-cart-2-line', caja:'ri-wallet-3-line', mesas:'ri-table-line', meseros:'ri-user-star-line', productos:'ri-box-3-line', categorias:'ri-price-tag-3-line', compras:'ri-truck-line', gastos:'ri-wallet-3-line', clientes:'ri-user-3-line', usuarios:'ri-user-settings-line', auditoria:'ri-shield-check-line', configuracion:'ri-settings-4-line', historial:'ri-file-list-3-line', reportes:'ri-bar-chart-box-line', comisiones:'ri-hand-coin-line', sucursales:'ri-store-3-line'};
let usuariosCache = [];
let clientesCache = [];
let clientesCobro = [];
let cajaActual = null;
let cajaGuardando = false;
let cajaCargaSeq = 0;
let proveedoresCache = [];
let productosCompras = [];
let compraItems = [];
let reporteActual = null;
let gastosCache = [];
let cuentasPorPagarCache = [];
let devolucionesCache = [];
let devolucionActual = null;
let sucursalesCache = [];
let bodegasCache = [];
let transferenciasCache = [];
let transferenciaItems = [];
let permisosSucursales = { puedeVer: false, puedeEditar: false, esPrincipal: false, sucursalId: null, maxAdicionales: 0, registradas: 0 };

function fechaHoyLocal(){
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
}

function puedeVerVista(vista){
  if (vista === 'inicio') return true;
  if (vista === 'usuarios' || vista === 'configuracion' || vista === 'auditoria') return esAdmin;
  return modulosAsignados.includes(vista);
}

const cargasVista = new Map();
let barraCargaGlobal = null;
let timerBarraCargaGlobal = null;
function mostrarCargaGlobal(activa){
  if(!barraCargaGlobal){
    barraCargaGlobal = document.createElement('div');
    barraCargaGlobal.className = 'system-loading-bar';
    barraCargaGlobal.setAttribute('aria-hidden', 'true');
    document.body.appendChild(barraCargaGlobal);
  }
  clearTimeout(timerBarraCargaGlobal);
  if(activa){
    timerBarraCargaGlobal = setTimeout(() => barraCargaGlobal.classList.add('active'), 140);
  } else {
    barraCargaGlobal.classList.remove('active');
  }
}
if(window.api && typeof window.api.onBusyChange === 'function') window.api.onBusyChange(mostrarCargaGlobal);
if(window.api && typeof window.api.rendererError === 'function'){
  window.addEventListener('error', function(event){
    window.api.rendererError({ origen: 'app', mensaje: event.message || 'error', archivo: event.filename || '', linea: event.lineno || 0 });
  });
  window.addEventListener('unhandledrejection', function(event){
    var motivo = event.reason && event.reason.message ? event.reason.message : String(event.reason || 'promesa rechazada');
    window.api.rendererError({ origen: 'app', mensaje: motivo });
  });
}

async function cargarVistaConIndicador(vista, cargar){
  const contenedor = document.getElementById('view-' + vista);
  if(!contenedor || typeof cargar !== 'function') return;
  const version = (cargasVista.get(vista)?.version || 0) + 1;
  const estado = {version, timer:null};
  cargasVista.set(vista, estado);
  estado.timer = setTimeout(() => {
    if(cargasVista.get(vista)?.version !== version) return;
    contenedor.setAttribute('aria-busy', 'true');
    let indicador = contenedor.querySelector(':scope > .view-loading');
    if(!indicador){
      indicador = document.createElement('div');
      indicador.className = 'view-loading';
      indicador.setAttribute('role', 'status');
      indicador.setAttribute('aria-live', 'polite');
      indicador.innerHTML = '<div class="view-loading-card"><span class="view-loading-spinner" aria-hidden="true"></span><span>Cargando módulo...</span></div>';
      contenedor.appendChild(indicador);
    }
    indicador.hidden = false;
  }, 160);
  try { await cargar(); }
  catch(error){ console.error('No se pudo cargar el módulo ' + vista + ':', error); }
  finally {
    clearTimeout(estado.timer);
    if(cargasVista.get(vista)?.version === version){
      contenedor.removeAttribute('aria-busy');
      const indicador = contenedor.querySelector(':scope > .view-loading');
      if(indicador) indicador.hidden = true;
    }
  }
}

function activarVista(vista){
  const item = document.querySelector('.nav-item[data-view="' + vista + '"]');
  const contenedor = document.getElementById('view-' + vista);
  if (!item || !contenedor) return;
  navItems.forEach(i => i.classList.remove('active'));
  item.classList.add('active');
  views.forEach(v => v.classList.remove('active'));
  contenedor.classList.add('active');
  pageTitle.innerHTML = `<i class="${iconosModulo[vista] || 'ri-apps-2-line'}"></i><span>${escapeHtml(titulos[vista] || '')}</span>`;
  const cargas = {
    inicio: cargarInicio,
    mesas: cargarMesas, meseros: cargarMeseros, productos: cargarProductos,
    categorias: cargarCategorias, usuarios: cargarUsuarios, configuracion: cargarConfiguracion,
    historial: cargarHistorial, reportes: cargarReportes, comisiones: cargarComisiones,
    caja: cargarCaja, compras: cargarCompras, gastos: cargarGastos, clientes: cargarClientes, auditoria: cargarAuditoria,
    sucursales: cargarSucursales
  };
  if(cargas[vista]) cargarVistaConIndicador(vista, cargas[vista]);
}

function aplicarPermisosMenu(){
  navItems.forEach(item => {
    if (!puedeVerVista(item.dataset.view)) item.style.display = 'none';
  });
  document.querySelectorAll('.nav-section').forEach(seccion => {
    let el = seccion.nextElementSibling;
    let visible = false;
    while (el && !el.classList.contains('nav-section')) {
      if (el.classList.contains('nav-item') && el.style.display !== 'none') visible = true;
      el = el.nextElementSibling;
    }
    seccion.style.display = visible ? '' : 'none';
  });
  const inicial = ['inicio', 'venta', 'historial', 'productos', 'mesas', 'meseros', 'categorias', 'reportes'].find(v => puedeVerVista(v));
  if (inicial) activarVista(inicial);
}

navItems.forEach(item=>{
  item.addEventListener('click', ()=>{
    if (!puedeVerVista(item.dataset.view)) return;
    activarVista(item.dataset.view);
  });
});

function organizarMenuModulos(){
  const nav = document.querySelector('.sidebar .nav');
  if(!nav) return;
  nav.querySelectorAll('.nav-section').forEach(encabezado => encabezado.remove());
  const grupos = [
    ['Operación', ['inicio', 'venta', 'caja', 'clientes', 'mesas']],
    ['Inventario y compras', ['productos', 'categorias', 'compras', 'gastos', 'sucursales']],
    ['Personal', ['meseros', 'usuarios']],
    ['Informes y seguimiento', ['historial', 'reportes', 'comisiones', 'auditoria']],
    ['Sistema', ['configuracion']]
  ];
  const elementos = new Map(Array.from(nav.querySelectorAll('.nav-item[data-view]')).map(item => [item.dataset.view, item]));
  grupos.forEach(([titulo, vistas]) => {
    const encabezado = document.createElement('div');
    encabezado.className = 'nav-section';
    encabezado.textContent = titulo;
    nav.appendChild(encabezado);
    vistas.forEach(vista => { if(elementos.has(vista)) nav.appendChild(elementos.get(vista)); });
  });
}
organizarMenuModulos();
aplicarPermisosMenu();
cargarVistaSucursalBanner();

let productos = [], carrito = [], categorias = [], mesas = [], meseros = [], metodosPago = [], notificaciones = [], ivaConfigs = [];
let imagenProductoData = '';
let imagenProductoProcesando = false;
let imagenProductoTareaActual = null;
let imagenProductoVersion = 0;
const imagenProductoUltimaVersionPorProducto = new Map();
let tipoVenta = 'particular';
let modalidadCobroVenta = 'particular';
let ventaEnProceso = false;
let devolucionEnProceso = false;
let mesaOrigen = 'mesas';

async function cargarMesasVenta(){
  mesas = await window.api.getMesas(negocioId);
  const sel = document.getElementById('selMesaVenta');
  const actual = sel.value;
  sel.innerHTML = '<option value="">Seleccione una mesa...</option>' + mesas
    .map(m => {
      const mesero = m.mesero_registrado || m.mesero;
      return `<option value="${m.id}">${escapeHtml(m.nombre)} · ${escapeHtml(m.zona || 'Salón')} (${m.capacidad} pers.)${mesero ? ' · Mesero: ' + escapeHtml(mesero) : ''}</option>`;
    })
    .join('');
  if (actual && mesas.some(m => String(m.id) === String(actual))) sel.value = actual;
}

async function setTipoVenta(tipo){
  if(modalidadCobroVenta === 'fiado') setModoCobroVenta();
  tipoVenta = tipo === 'mesa' ? 'mesa' : 'particular';
  document.getElementById('modeParticular').classList.toggle('active', tipoVenta === 'particular');
  document.getElementById('modeMesa').classList.toggle('active', tipoVenta === 'mesa');
  document.getElementById('mesaSelectWrap').style.display = tipoVenta === 'mesa' ? 'flex' : 'none';
  if (tipoVenta === 'mesa') await cargarMesasVenta();
  actualizarInfoMesa();
}

function actualizarInfoMesa(){
  const info = document.getElementById('saleModeInfo');
  if (tipoVenta === 'particular') {
    info.innerHTML = '<i class="ri-information-line"></i> Venta directa sin mesa';
    return;
  }
  const sel = document.getElementById('selMesaVenta');
  const mesa = mesas.find(m => String(m.id) === String(sel.value));
  const mesero = mesa && (mesa.mesero_registrado || mesa.mesero);
  info.innerHTML = mesa
    ? `<i class="ri-table-line"></i> Mesa seleccionada: <b style="color: var(--text-primary);">${escapeHtml(mesa.nombre)}</b>${mesero ? ' · Atiende: <b style="color: var(--text-primary);">' + escapeHtml(mesero) + '</b>' : ''}`
    : '<i class="ri-error-warning-line"></i> Seleccione una mesa registrada';
}

function escapeHtml(valor){
  return String(valor ?? '').replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}

function etiquetaMesaComprobante(nombre){
  const numero = String(nombre || '').trim().replace(/^(?:mesa\s*)+/i, '').trim();
  return numero ? 'Mesa ' + numero : 'Mesa';
}

function capitalizar(texto){
  const s = String(texto || '');
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}

async function cargarMetodosPago(){
  try { metodosPago = await window.api.getMetodosPago(negocioId); }
  catch (e) { metodosPago = []; }
  actualizarSelectMetodosPago();
  renderTablaMetodosPago();
  renderPreviewMetodosPago();
}

function actualizarSelectMetodosPago(){
  const sel = document.getElementById('cobroMetodo');
  if(!sel) return;
  const activos = metodosPago.filter(m => Number(m.activo) === 1);
  const actual = sel.value;
  const opciones = activos.length
    ? activos.filter(m => !/fiado/i.test(m.nombre || '')).map(m => `<option value="${escapeHtml(m.nombre)}">${escapeHtml(m.nombre)}</option>`).join('')
    : '<option value="Efectivo">Efectivo</option>';
  sel.innerHTML = opciones || '<option value="Efectivo">Efectivo</option>';
  if(actual && activos.some(m => m.nombre === actual)) sel.value = actual;
}

function renderTablaMetodosPago(){
  const tbody = document.getElementById('tablaMetodosPago');
  if(!tbody) return;
  if(!metodosPago.length){
    tbody.innerHTML = '<tr><td colspan="3"><div style="padding: 28px; text-align: center; color: var(--text-tertiary);"><i class="ri-wallet-3-line" style="font-size: 36px; display: block; margin-bottom: 8px; opacity: 0.5;"></i>No hay métodos de pago registrados</div></td></tr>';
    return;
  }
  tbody.innerHTML = metodosPago.map(m => {
    const activo = Number(m.activo) === 1;
    const estado = activo
      ? '<span class="badge badge-success"><i class="ri-checkbox-circle-line"></i> Activo</span>'
      : '<span class="badge badge-danger"><i class="ri-forbid-line"></i> Inactivo</span>';
    return `<tr>
      <td><div class="method-name"><span class="method-icon"><i class="${escapeHtml(m.icono || 'ri-wallet-3-line')}"></i></span><span>${escapeHtml(m.nombre)}</span></div></td>
      <td>${estado}</td>
      <td><div class="method-actions">
        <button class="btn btn-ghost method-action" onclick="editarMetodoPago(${m.id})" title="Editar"><i class="ri-edit-line"></i></button>
        <button class="btn btn-ghost method-action" onclick="toggleMetodoPago(${m.id})" title="${activo ? 'Desactivar' : 'Activar'}"><i class="${activo ? 'ri-toggle-fill' : 'ri-toggle-line'}"></i></button>
        <button class="btn btn-ghost method-action" style="color: var(--danger);" onclick="eliminarMetodoPago(${m.id})" title="Eliminar"><i class="ri-delete-bin-line"></i></button>
      </div></td>
    </tr>`;
  }).join('');
}

function renderPreviewMetodosPago(){
  const cont = document.getElementById('configPreviewMetodos');
  if(!cont) return;
  const activos = metodosPago.filter(m => Number(m.activo) === 1);
  cont.innerHTML = activos.length
    ? activos.map(m => `<div class="preview-method"><i class="${escapeHtml(m.icono || 'ri-wallet-3-line')}"></i><span>${escapeHtml(m.nombre)}</span></div>`).join('')
    : '<div class="notification-empty" style="padding: 18px 0;"><i class="ri-wallet-3-line"></i>Sin métodos activos</div>';
  const activosEl = document.getElementById('cfgMetodosActivos');
  const totalEl = document.getElementById('cfgMetodosTotal');
  if(activosEl) activosEl.textContent = activos.length;
  if(totalEl) totalEl.textContent = metodosPago.length;
}

async function cargarConfiguracion(){
  if(!esAdmin) return;
  await cargarPerfilAdmin();
  await cargarMetodosPago();
  await cargarClaveMaestra();
}

async function cargarRespaldoApp(){
  try {
    const st = await window.api.backupStatus();
    const net = document.getElementById('appNetStatus');
    if(net){
      net.classList.toggle('offline', !st.online);
      net.innerHTML = st.online
        ? '<i class="ri-wifi-line"></i><span>En línea · respaldo activo</span>'
        : '<i class="ri-wifi-off-line"></i><span>Sin internet · guardando local</span>';
    }
    const cont = document.getElementById('appBackupStatus');
    if(!cont) return;
    const partes = [];
    partes.push(st.isDrive ? 'Google Drive detectado' : 'Carpeta local (se subirá a Drive al reconectar)');
    partes.push(`Carpeta del negocio: ${st.folder}`);
    if(st.pending) partes.push(`${st.pending} respaldo(s) pendiente(s) de subir`);
    if(st.last) partes.push('Último respaldo: ' + new Date(st.last).toLocaleString('es-ES'));
    if(st.lastError) partes.push('Error: ' + st.lastError);
    const tono = st.online ? 'var(--success)' : 'var(--warning)';
    cont.innerHTML = '<i class="ri-cloud-line" style="color:' + tono + ';"></i><span>' + escapeHtml(partes.join(' · ')) + '</span>';
  } catch(e) {
    const cont = document.getElementById('appBackupStatus');
    if(cont) cont.innerHTML = '<i class="ri-error-warning-line"></i><span>No se pudo leer el estado del respaldo.</span>';
  }
}

async function cargarFirebaseApp(){
  const cont = document.getElementById('appFirebaseStatus');
  if(!cont) return;
  try {
    const st = await window.api.firebaseStatus();
    let clase, icono, texto;
    if(!st.configured){
      clase = 'background:rgba(245,158,11,0.08);border:1px solid rgba(245,158,11,0.25);color:#fbbf24;';
      icono = 'ri-cloud-off-line';
      texto = 'La base de datos en la nube todavía no está configurada.';
    } else if(st.syncing){
      clase = 'background:rgba(99,102,241,0.08);border:1px solid rgba(99,102,241,0.25);color:#a5b4fc;';
      icono = 'ri-loader-4-line';
      texto = 'Sincronizando con Firebase...';
    } else if(st.lastError){
      clase = 'background:rgba(248,113,113,0.08);border:1px solid rgba(248,113,113,0.25);color:#f87171;';
      icono = 'ri-error-warning-line';
      texto = 'No se pudo sincronizar: ' + escapeHtml(st.lastError) + ' · Se reintentará automáticamente.';
    } else {
      clase = 'background:rgba(16,185,129,0.08);border:1px solid rgba(16,185,129,0.25);color:#34d399;';
      icono = 'ri-checkbox-circle-line';
      const ultima = st.lastSync ? new Date(st.lastSync).toLocaleString('es-ES') : 'pendiente';
      texto = 'Conectado a Firebase · Proyecto: ' + escapeHtml(st.projectId || '-') + ' · Última sincronización: ' + ultima;
      if(st.pending) texto += ' · Hay cambios esperando subir';
    }
    cont.setAttribute('style', 'display:flex;gap:10px;align-items:flex-start;border-radius:11px;padding:13px 15px;font-size:12px;line-height:1.5;' + clase);
    cont.innerHTML = '<i class="' + icono + '"></i><span>' + texto + '</span>';
  } catch(e) {
    cont.innerHTML = '<i class="ri-error-warning-line"></i><span>No se pudo leer el estado de la nube.</span>';
  }
}

async function sincronizarFirebaseApp(){
  const cont = document.getElementById('appFirebaseStatus');
  if(cont) cont.innerHTML = '<i class="ri-loader-4-line"></i><span>Sincronizando con Firebase...</span>';
  try {
    const res = await window.api.firebaseSyncNow();
    if(res.success){
      alert('Datos sincronizados con Firebase correctamente.');
    } else if(res.busy){
      alert('Ya hay una sincronización en proceso. Intente de nuevo en unos segundos.');
    } else {
      alert('No se pudo sincronizar: ' + (res.error || 'intente de nuevo'));
    }
  } catch(e) {
    alert('Error: ' + e.message);
  }
  await cargarFirebaseApp();
}

async function respaldarAhoraApp(){
  const cont = document.getElementById('appBackupStatus');
  if(cont) cont.innerHTML = '<i class="ri-loader-4-line"></i><span>Creando respaldo...</span>';
  try {
    const res = await window.api.backupNow();
    if(res.success){
      alert('Copia de seguridad creada correctamente.\n\nCada negocio se guarda en su propia carpeta dentro de Google Drive.');
    } else if(res.busy){
      alert('Ya hay un respaldo en proceso. Intente de nuevo en unos segundos.');
    } else {
      alert('Error al respaldar: ' + (res.error || 'intente de nuevo'));
    }
  } catch(e) {
    alert('Error: ' + e.message);
  }
  await cargarRespaldoApp();
}

async function abrirCarpetaBackupApp(){
  try {
    const res = await window.api.backupOpenFolder();
    if(!res.success) alert('No se pudo abrir la carpeta: ' + (res.error || ''));
  } catch(e) {
    alert('Error: ' + e.message);
  }
}

async function abrirModalMetodoPago(id){
  let metodo = id ? metodosPago.find(m => String(m.id) === String(id)) : null;
  if(id && !metodo){ await cargarMetodosPago(); metodo = metodosPago.find(m => String(m.id) === String(id)); }
  document.getElementById('modalMetodoTitle').textContent = metodo ? 'Editar Método de Pago' : 'Nuevo Método de Pago';
  document.getElementById('metodoPagoId').value = metodo ? metodo.id : '';
  document.getElementById('metodoPagoNombre').value = metodo ? metodo.nombre : '';
  document.getElementById('metodoPagoIcono').value = metodo ? (metodo.icono || 'ri-wallet-3-line') : 'ri-wallet-3-line';
  actualizarPreviewMetodoPago();
  document.getElementById('modalMetodoPago').classList.add('active');
  setTimeout(() => document.getElementById('metodoPagoNombre').focus(), 60);
}

function editarMetodoPago(id){ abrirModalMetodoPago(id); }

function actualizarPreviewMetodoPago(){
  const nombre = document.getElementById('metodoPagoNombre').value.trim();
  const icono = document.getElementById('metodoPagoIcono').value || 'ri-wallet-3-line';
  document.getElementById('metodoPagoPreviewName').textContent = nombre || 'Nuevo método';
  document.getElementById('metodoPagoPreviewIcon').className = icono;
}

async function guardarMetodoPago(){
  const id = document.getElementById('metodoPagoId').value;
  const data = {
    id: id ? Number(id) : null,
    nombre: document.getElementById('metodoPagoNombre').value.trim(),
    icono: document.getElementById('metodoPagoIcono').value
  };
  if(!data.nombre) return alert('El nombre del método de pago es requerido');
  const res = id
    ? await window.api.updateMetodoPago(negocioId, data)
    : await window.api.addMetodoPago(negocioId, data);
  if(!res.success) return alert('Error: ' + (res.error || 'no se pudo guardar el método de pago'));
  cerrarModal('modalMetodoPago');
  await cargarMetodosPago();
  cargarNotificaciones();
}

async function toggleMetodoPago(id){
  const metodo = metodosPago.find(m => String(m.id) === String(id));
  if(!metodo) return;
  const res = await window.api.updateMetodoPago(negocioId, {
    id: metodo.id,
    nombre: metodo.nombre,
    icono: metodo.icono,
    activo: Number(metodo.activo) === 1 ? 0 : 1
  });
  if(!res.success) return alert('Error: ' + (res.error || 'no se pudo actualizar el método de pago'));
  await cargarMetodosPago();
  cargarNotificaciones();
}

async function eliminarMetodoPago(id){
  const metodo = metodosPago.find(m => String(m.id) === String(id));
  if(!metodo) return;
  if(!confirm(`¿Eliminar el método de pago "${metodo.nombre}"? Las ventas anteriores conservarán el nombre.`)) return;
  const res = await window.api.deleteMetodoPago(negocioId, id);
  if(!res.success) return alert('Error: ' + (res.error || 'no se pudo eliminar el método de pago'));
  await cargarMetodosPago();
  cargarNotificaciones();
}

const NOTIF_LEIDAS_KEY = 'licorpos_notif_leidas';

function leerNotifLeidas(){
  try {
    const valor = JSON.parse(localStorage.getItem(NOTIF_LEIDAS_KEY) || '{}');
    return valor && typeof valor === 'object' ? valor : {};
  } catch (e) {
    return {};
  }
}

function guardarNotifLeidas(mapa){
  const vigentes = new Set(notificaciones.map(n => n.id));
  Object.keys(mapa).forEach(clave => { if(!vigentes.has(clave)) delete mapa[clave]; });
  try { localStorage.setItem(NOTIF_LEIDAS_KEY, JSON.stringify(mapa)); } catch (e) {}
}

async function cargarNotificaciones(){
  const [reporte, listaProductos, estadoCaja, lotes, clientes, listaMetodos] = await Promise.all([
    window.api.getReporte(negocioId).catch(() => null),
    window.api.getProductos(negocioId).catch(() => []),
    window.api.cajaEstado(negocioId).catch(() => null),
    window.api.getLotes(negocioId).catch(() => []),
    window.api.getClientes(negocioId).catch(() => []),
    window.api.getMetodosPago(negocioId).catch(() => metodosPago || [])
  ]);

  const leidas = leerNotifLeidas();
  const lista = [];
  const push = (n) => lista.push(Object.assign({ unread: !leidas[n.id] }, n));

  if(!esVistaRoot && estadoCaja && estadoCaja.success !== false){
    if(!estadoCaja.abierta && puedeVerVista('caja')){
      push({
        id: 'caja-cerrada-' + fechaHoyLocal(),
        tone: 'warning',
        icon: 'ri-lock-unlock-line',
        title: 'Caja cerrada',
        text: 'Abre tu turno con la base inicial en efectivo para poder cobrar.',
        time: 'Acción requerida',
        vista: 'caja',
        accion: 'abrirCaja'
      });
    } else if(estadoCaja.abierta){
      const t = estadoCaja.totales || {};
      push({
        id: 'caja-abierta-' + estadoCaja.caja.id,
        tone: 'info',
        icon: 'ri-wallet-3-line',
        title: 'Caja abierta',
        text: `Turno de ${estadoCaja.caja.usuario_nombre || 'usuario'} · efectivo esperado $${Number(t.esperado || 0).toFixed(2)}.`,
        time: 'Caja',
        vista: 'caja',
        accion: 'verCaja'
      });
    }
  }

  const vencidos = (lotes || []).filter(l => Number(l.dias_restantes) < 0);
  const porVencer = (lotes || []).filter(l => Number(l.dias_restantes) >= 0 && Number(l.dias_restantes) <= 30);
  if(vencidos.length){
    push({
      id: 'lotes-vencidos-' + vencidos.length,
      tone: 'warning',
      icon: 'ri-error-warning-line',
      title: `${vencidos.length} lote${vencidos.length === 1 ? '' : 's'} vencido${vencidos.length === 1 ? '' : 's'}`,
      text: 'Hay producto vencido en inventario. Revisa los lotes y retíralo antes de venderlo.',
      time: 'Inventario',
      vista: 'compras',
      accion: 'lotes'
    });
  } else if(porVencer.length){
    push({
      id: 'lotes-por-vencer-' + porVencer.length,
      tone: 'warning',
      icon: 'ri-calendar-alert-line',
      title: `${porVencer.length} lote${porVencer.length === 1 ? '' : 's'} por vencer`,
      text: 'Vence en los próximos 30 días. Prioriza su venta o revisa el inventario.',
      time: 'Inventario',
      vista: 'compras',
      accion: 'lotes'
    });
  }

  const stockBajo = (listaProductos || []).filter(p => Number(p.stock) < Number(p.stock_minimo));
  if(stockBajo.length){
    const nombres = stockBajo.slice(0, 3).map(p => p.nombre).join(', ');
    push({
      id: 'stock-bajo-' + stockBajo.length,
      tone: stockBajo.length >= 5 ? 'warning' : 'info',
      icon: 'ri-alert-line',
      title: `${stockBajo.length} producto${stockBajo.length === 1 ? '' : 's'} con stock bajo`,
      text: `${nombres}${stockBajo.length > 3 ? ' y más' : ''}. Repón en Productos o registra una compra.`,
      time: 'Inventario',
      vista: 'productos',
      accion: 'productos'
    });
  }

  const deudores = (clientes || []).filter(c => Number(c.saldo) > 0.009);
  if(deudores.length){
    const totalFiado = deudores.reduce((suma, c) => suma + Number(c.saldo || 0), 0);
    const principal = deudores.slice().sort((a, b) => Number(b.saldo) - Number(a.saldo))[0];
    push({
      id: 'fiados-' + deudores.length + '-' + Math.round(totalFiado * 100),
      tone: 'warning',
      icon: 'ri-hand-coin-line',
      title: `${deudores.length} cliente${deudores.length === 1 ? '' : 's'} con fiado`,
      text: `Saldo pendiente total $${totalFiado.toFixed(2)}. Mayor deuda: ${principal.nombre} ($${Number(principal.saldo).toFixed(2)}).`,
      time: 'Crédito',
      vista: 'clientes',
      accion: deudores.length === 1 ? 'abono' : 'clientes',
      clienteId: deudores.length === 1 ? deudores[0].id : null
    });
  }

  const activos = (listaMetodos || []).filter(m => Number(m.activo) === 1);
  if(!activos.length){
    push({
      id: 'metodos-inactivos',
      tone: 'warning',
      icon: 'ri-wallet-3-line',
      title: 'Sin métodos de pago activos',
      text: esAdmin ? 'Activa al menos un método de pago para poder cobrar.' : 'Avisa al administrador para habilitar los métodos de pago.',
      time: 'Configuración',
      vista: esAdmin ? 'configuracion' : null,
      accion: null
    });
  }

  const ventasHoy = Number(reporte?.hoy?.totalVentas);
  const totalHoy = Number(reporte?.hoy?.totalVendido);
  if(Number.isFinite(ventasHoy) && ventasHoy > 0){
    push({
      id: 'ventas-hoy-' + fechaHoyLocal(),
      tone: 'success',
      icon: 'ri-shopping-bag-3-line',
      title: 'Ventas de hoy',
      text: `${ventasHoy} venta${ventasHoy === 1 ? '' : 's'} registrada${ventasHoy === 1 ? '' : 's'} por $${totalHoy.toFixed(2)}.`,
      time: 'Hoy',
      vista: 'reportes',
      accion: null
    });
  }

  if(!lista.length){
    push({
      id: 'todo-ok-' + fechaHoyLocal(),
      tone: 'success',
      icon: 'ri-checkbox-circle-line',
      title: 'Todo en orden',
      text: 'No hay alertas de caja, stock, vencimientos ni fiados pendientes.',
      time: 'Hoy',
      vista: null,
      accion: null
    });
  }

  notificaciones = lista;
  renderNotificaciones();
}

function renderNotificaciones(){
  const list = document.getElementById('notificationList');
  if(!list) return;
  const pendientes = notificaciones.filter(n => n.unread).length;
  const badge = document.getElementById('notificationCount');
  if(badge){
    badge.textContent = pendientes > 9 ? '9+' : pendientes;
    badge.style.display = pendientes ? 'flex' : 'none';
  }
  if(!notificaciones.length){
    list.innerHTML = '<div class="notification-empty"><i class="ri-notification-off-line"></i>Sin notificaciones por ahora</div>';
    return;
  }
  list.innerHTML = notificaciones.map(n => `
    <div class="notification-item ${n.tone} ${n.unread ? 'unread' : ''}" data-notif-id="${escapeHtml(n.id)}" onclick="irANotificacion(this.dataset.notifId)">
      <div class="notification-icon"><i class="${n.icon}"></i></div>
      <div class="notification-content">
        <div class="notification-title">${escapeHtml(n.title)}</div>
        <div class="notification-text">${escapeHtml(n.text)}</div>
        <div class="notification-time">${escapeHtml(n.time)}${n.vista ? ' · <span style="color:#a5b4fc;">Abrir</span>' : ''}</div>
      </div>
    </div>`).join('');
}

function toggleNotificaciones(event){
  if(event) event.stopPropagation();
  const panel = document.getElementById('notificationPanel');
  const btn = document.getElementById('notificationBtn');
  if(panel.classList.contains('active')){
    cerrarNotificaciones();
    return;
  }
  panel.classList.add('active');
  btn.classList.add('active');
  marcarNotificacionesLeidas();
}

function cerrarNotificaciones(){
  const panel = document.getElementById('notificationPanel');
  const btn = document.getElementById('notificationBtn');
  if(panel) panel.classList.remove('active');
  if(btn) btn.classList.remove('active');
}

function marcarNotificacionLeida(id){
  const leidas = leerNotifLeidas();
  leidas[id] = Date.now();
  guardarNotifLeidas(leidas);
  const n = notificaciones.find(x => x.id === id);
  if(n) n.unread = false;
  renderNotificaciones();
}

function marcarNotificacionesLeidas(){
  const leidas = leerNotifLeidas();
  notificaciones.forEach(n => { n.unread = false; leidas[n.id] = Date.now(); });
  guardarNotifLeidas(leidas);
  renderNotificaciones();
}

async function irANotificacion(id){
  const n = notificaciones.find(x => x.id === id);
  if(!n) return;
  marcarNotificacionLeida(id);
  cerrarNotificaciones();
  if(n.vista && !puedeVerVista(n.vista)) return;
  if(n.vista) activarVista(n.vista);
  try {
    if(n.vista === 'clientes') await cargarClientes();
    if(n.vista === 'compras') await cargarCompras();
    if(n.vista === 'productos') await cargarProductos();
  } catch (e) {}
  if(n.accion === 'abrirCaja') abrirModalCaja();
  else if(n.accion === 'abono' && n.clienteId) abrirModalAbono(n.clienteId);
  else if(n.accion === 'lotes') document.getElementById('tablaLotes')?.closest('.card')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  else if(n.accion === 'productos') document.getElementById('tablaProductos')?.closest('.card')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function miniaturaProducto(nombre){
  const n = String(nombre || '').toLowerCase();
  if(/cerveza|corona|modelo|tecate|victoria|heineken|budweiser/.test(n)) return '🍺';
  if(/vino|tinto|blanco|rosado|casillero|monte xanic/.test(n)) return '🍷';
  if(/whisky|whiskey|jack daniel|johnnie|buchanan/.test(n)) return '🥃';
  if(/vodka|absolut/.test(n)) return '🍸';
  if(/tequila|mezcal|ron |bacard|licor|baileys|crema/.test(n)) return '🍾';
  if(/agua|refresco|soda|jugo|cola/.test(n)) return '🥤';
  return '🍾';
}

function imagenProductoSegura(producto){
  const imagen = String(producto && producto.imagen || '');
  return /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(imagen) ? imagen : '';
}

function precioVentaFinal(p){
  return Number(p && (p.precio_final ?? p.precio_venta)) || 0;
}

function servicioRecalculadoFactura(subtotal, descuento, pagoCon, tipoPago){
  if(/fiado/i.test(String(tipoPago || ''))) return 0;
  const base = Math.max(0, subtotal - descuento);
  return Math.min(
    Math.round(base * 0.10 * 100) / 100,
    Math.max(0, Math.round(((Number(pagoCon) || 0) - base) * 100) / 100)
  );
}

async function cargarIvaConfigs(){
  ivaConfigs = await window.api.getIvaConfig().catch(()=>[]);
  return ivaConfigs;
}

function mostrarImagenProducto(src){
  const img = document.getElementById('prodImagenPreview');
  if (!img) return;
  const segura = /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(String(src || '')) ? src : '';
  img.src = segura;
  img.style.display = segura ? '' : 'none';
}

function reducirImagenProducto(dataUrl){
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const escala = Math.min(1, 800 / Math.max(img.naturalWidth, img.naturalHeight));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(img.naturalWidth * escala));
      canvas.height = Math.max(1, Math.round(img.naturalHeight * escala));
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      resolve({ png: codificarImagenProducto(canvas) });
    };
    img.onerror = () => reject(new Error('No se pudo abrir la imagen.'));
    img.src = dataUrl;
  });
}

function reducirEntradaQuitarFondo(dataUrl){
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      // 384 px bastan para el recorte que se muestra en el punto de venta y
      // reducen el trabajo de preparacion en equipos modestos.
      const escala = Math.min(1, 384 / Math.max(img.naturalWidth, img.naturalHeight));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(img.naturalWidth * escala));
      canvas.height = Math.max(1, Math.round(img.naturalHeight * escala));
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      resolve(canvas.toDataURL('image/png'));
    };
    img.onerror = () => reject(new Error('No se pudo preparar la imagen para quitar el fondo.'));
    img.src = dataUrl;
  });
}

function codificarImagenProducto(canvas){
  let ancho = canvas.width;
  let alto = canvas.height;
  while (Math.max(ancho, alto) >= 96) {
    const salida = document.createElement('canvas');
    salida.width = ancho;
    salida.height = alto;
    salida.getContext('2d').drawImage(canvas, 0, 0, ancho, alto);
    const png = salida.toDataURL('image/png');
    if (png.length <= 700000) return png;
    ancho = Math.round(ancho * 0.8);
    alto = Math.round(alto * 0.8);
  }
  const salida = document.createElement('canvas');
  salida.width = Math.max(1, ancho);
  salida.height = Math.max(1, alto);
  const contexto = salida.getContext('2d');
  contexto.fillStyle = '#ffffff';
  contexto.fillRect(0, 0, salida.width, salida.height);
  contexto.drawImage(canvas, 0, 0, salida.width, salida.height);
  const jpg = salida.toDataURL('image/jpeg', 0.78);
  if (jpg.length <= 700000) return jpg;
  throw new Error('La imagen sigue siendo demasiado pesada después de optimizarla.');
}

async function persistirImagenProductoTarea(tarea){
  if(!tarea || !tarea.productoId || !tarea.imagen) return;
  tarea.persistPromise = (tarea.persistPromise || Promise.resolve()).then(async () => {
    if(imagenProductoUltimaVersionPorProducto.get(Number(tarea.productoId)) !== tarea.version) return;
    const res = await window.api.actualizarImagenProducto(negocioId, {id:tarea.productoId, imagen:tarea.imagen});
    if(!res || !res.success){ console.error('No se pudo guardar la imagen procesada:', res && res.error); return; }
    actualizarImagenProductoEnVista(tarea.productoId, tarea.imagen);
  }).catch(error => console.error('No se pudo guardar la imagen procesada:', error));
  return tarea.persistPromise;
}

function actualizarImagenProductoEnVista(id, imagen){
  const producto = productos.find(p => Number(p.id) === Number(id));
  if(producto) producto.imagen = imagen;
  const tarjeta = document.querySelector(`.product-card[data-product-id="${Number(id)}"] .product-thumb`);
  if(tarjeta){
    const nombre = producto ? escapeHtml(producto.nombre) : 'Producto';
    tarjeta.innerHTML = `<img src="${imagen}" alt="${nombre}">`;
  }
  renderTablaProductos();
}

function procesarImagenProducto(event){
  const archivo = event && event.target && event.target.files && event.target.files[0];
  if (!archivo) return;
  if (!(archivo.type ? archivo.type.startsWith('image/') : /\.(png|jpe?g|webp|gif|bmp|avif|svg|tiff?)$/i.test(archivo.name)) || archivo.size > 20000000) {
    event.target.value = '';
    return alert('Elige un archivo de imagen valido de menos de 20 MB.');
  }
  const tarea = {version: ++imagenProductoVersion, productoId: null, imagen: null, persistPromise: Promise.resolve()};
  imagenProductoTareaActual = tarea;
  imagenProductoProcesando = true;
  const estado = document.getElementById('prodImagenEstado');
  const lector = new FileReader();
  lector.onload = async () => {
    try {
      const reducido = await reducirImagenProducto(lector.result);
      const originalOptimizada = reducido.png;
      tarea.imagen = originalOptimizada;
      if(imagenProductoTareaActual === tarea){
        imagenProductoData = originalOptimizada;
        document.getElementById('prodImagenData').value = originalOptimizada;
        mostrarImagenProducto(originalOptimizada);
        estado.textContent = 'Quitando el fondo automaticamente...';
      }
      persistirImagenProductoTarea(tarea);
      try {
        const entradaModelo = await reducirEntradaQuitarFondo(originalOptimizada);
        const resultado = await window.api.quitarFondoImagenProducto(negocioId, entradaModelo);
        if (!resultado || !resultado.success) throw new Error(resultado && resultado.error ? resultado.error : 'No se pudo quitar el fondo.');
        const canvas = document.createElement('canvas');
        canvas.width = resultado.width;
        canvas.height = resultado.height;
        canvas.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(resultado.data), resultado.width, resultado.height), 0, 0);
        tarea.imagen = codificarImagenProducto(canvas);
        if(imagenProductoTareaActual === tarea){
          imagenProductoData = tarea.imagen;
          document.getElementById('prodImagenData').value = tarea.imagen;
          mostrarImagenProducto(tarea.imagen);
          estado.textContent = 'Fondo eliminado. Guardando la imagen actualizada...';
        }
      } catch (errorFondo) {
        tarea.imagen = originalOptimizada;
        if(imagenProductoTareaActual === tarea) estado.textContent = 'No se pudo quitar el fondo; se conservara la imagen original optimizada.';
      }
      await persistirImagenProductoTarea(tarea);
    } catch (error) {
      if(imagenProductoTareaActual === tarea){
        estado.textContent = 'No se pudo procesar la imagen seleccionada.';
        alert(error.message);
      }
    } finally {
      event.target.value = '';
      if(imagenProductoTareaActual === tarea) imagenProductoProcesando = false;
    }
  };
  lector.onerror = () => {
    if(imagenProductoTareaActual === tarea) imagenProductoProcesando = false;
    event.target.value = '';
    alert('No se pudo leer el archivo de imagen.');
  };
  lector.readAsDataURL(archivo);
}

function quitarImagenProducto(){
  imagenProductoTareaActual = null;
  imagenProductoProcesando = false;
  imagenProductoData = '';
  document.getElementById('prodImagenData').value = '';
  document.getElementById('prodImagenArchivo').value = '';
  document.getElementById('prodImagenEstado').textContent = '';
  mostrarImagenProducto('');
}

function cantidadEnCarrito(productoId){
  return carrito.reduce((total, item) => total + (Number(item.id) === Number(productoId) ? Number(item.cantidad || 0) : 0), 0);
}

function stockEnVivo(producto){
  return Math.max(0, Number(producto.stock || 0) - cantidadEnCarrito(producto.id));
}

function actualizarStocksEnVivo(){
  document.querySelectorAll('#productosGrid .product-card').forEach(card => {
    const producto = productos.find(p => Number(p.id) === Number(card.dataset.productId));
    if(!producto) return;
    const etiqueta = card.querySelector('.product-stock');
    if(etiqueta) etiqueta.innerHTML = `<i class="ri-stack-line"></i> Stock: ${stockEnVivo(producto)}`;
  });
}

async function cargarProductos(){
  productos = await window.api.getProductos(negocioId);
  const grid = document.getElementById('productosGrid');
  grid.innerHTML = '';
  productos.forEach(p=>{
    const div = document.createElement('div');
    div.className='product-card';
    div.dataset.productId = p.id;
    const imagen = imagenProductoSegura(p);
    div.innerHTML = `<div class="product-info"><div class="product-name">${escapeHtml(p.nombre)}</div><div class="product-price">$${precioVentaFinal(p).toFixed(2)}</div><div class="product-stock"><i class="ri-stack-line"></i> Stock: ${Number(p.stock)}</div></div><div class="product-thumb">${imagen ? `<img src="${imagen}" alt="${escapeHtml(p.nombre)}">` : miniaturaProducto(p.nombre)}</div>`;
    div.onclick = ()=>agregarCarrito(p);
    grid.appendChild(div);
  });
  actualizarStocksEnVivo();
  renderTablaProductos();
}

function agregarProductoAlCarrito(producto, cantidad = 1){
  const disponible = Number(producto.stock || 0) - cantidadEnCarrito(producto.id);
  if(disponible <= 0){ alert('Producto sin stock disponible'); return false; }
  const unidades = Number(cantidad);
  if(!Number.isInteger(unidades) || unidades <= 0){ alert('Cantidad inválida'); return false; }
  if(unidades > disponible){ alert(`Solo quedan ${disponible} unidad(es) disponible(s)`); return false; }
  const existe = carrito.find(x=>Number(x.id)===Number(producto.id));
  if(existe) existe.cantidad += unidades;
  else carrito.push({...producto, cantidad:unidades});
  renderCarrito();
  return true;
}

function agregarCarrito(producto){
  agregarProductoAlCarrito(producto, 1);
}

function renderCarrito(){
  const items = document.getElementById('carritoItems');
  items.innerHTML='';
  let subtotal=0;
  if(carrito.length===0){
    items.innerHTML = '<div class="cart-empty"><i class="ri-shopping-cart-line"></i>Tu carrito está vacío<br><span style="font-size:11px;opacity:.75">Agrega productos para comenzar</span></div>';
  }
  carrito.forEach((item,idx)=>{
    const precio = precioVentaFinal(item);
    subtotal += item.cantidad * precio;
    const div = document.createElement('div');
    div.className='cart-item';
    const imagen = imagenProductoSegura(item);
    div.innerHTML = `<div class="cart-thumb">${imagen ? `<img src="${imagen}" alt="">` : miniaturaProducto(item.nombre)}</div><div class="cart-item-info"><div class="cart-item-name">${escapeHtml(item.nombre)}</div><div class="cart-item-price">$${precio.toFixed(2)} c/u</div><div class="qty-control"><button class="qty-btn" onclick="cambiarCant(${idx},-1)"><i class="ri-subtract-line"></i></button><span class="qty-value">${item.cantidad}</span><button class="qty-btn" onclick="cambiarCant(${idx},1)"><i class="ri-add-line"></i></button></div></div><div class="cart-item-side"><button class="remove-btn" onclick="eliminarItem(${idx})" title="Quitar"><i class="ri-close-line"></i></button><div class="cart-item-total">$${(item.cantidad*precio).toFixed(2)}</div></div>`;
    items.appendChild(div);
  });
  document.getElementById('subtotal').textContent = '$'+subtotal.toFixed(2);
  document.getElementById('total').textContent = '$'+subtotal.toFixed(2);
  window._subtotal = subtotal;
  actualizarStocksEnVivo();
}

function cambiarCant(idx,delta){
  const item = carrito[idx];
  if(!item) return;
  const prod = productos.find(p=>Number(p.id)===Number(item.id));
  if(delta > 0 && !prod){ alert('El producto ya no está disponible'); return; }
  item.cantidad += delta;
  if(item.cantidad > 0 && prod){
    const disponible = Number(prod.stock || 0) - (cantidadEnCarrito(item.id) - Number(item.cantidad || 0));
    if(item.cantidad > disponible){ item.cantidad = disponible; alert('No hay suficiente stock'); }
  }
  if(item.cantidad <= 0) carrito.splice(idx,1);
  renderCarrito();
}

function eliminarItem(idx){ carrito.splice(idx,1); renderCarrito(); }

function nuevaVentaPOS(){
  if(!carrito.length) return;
  if(!confirm('¿Vaciar el carrito y empezar una venta nueva?')) return;
  carrito = [];
  renderCarrito();
}

function abrirModalAtajos(){
  const modal = document.getElementById('modalAtajos');
  if(modal) modal.classList.add('active');
}

async function abrirCobro(){
  if(carrito.length===0){ alert('Agregue productos al carrito'); return; }
  // Se refresca el estado real de la caja: pudo abrirse o cerrarse en otra terminal.
  await cargarCaja();
  if(!cajaActual && !esVistaRoot){
    alert('Abre la caja antes de cobrar. Se abrirá el formulario de apertura.');
    abrirModalCaja();
    return;
  }
  const selectMesa = document.getElementById('selMesaVenta');
  if(tipoVenta === 'mesa' && !selectMesa.value){
    alert('Seleccione una mesa registrada o registre una nueva');
    return;
  }
  const paga = document.getElementById('cobroPaga');
  paga.value = '';
  paga.disabled = modalidadCobroVenta === 'fiado';
  paga.readOnly = false;
  document.getElementById('cobroServicio').value = 'no';
  document.getElementById('cobroCambio').textContent = '$0.00';
  document.getElementById('cobroCambio').style.color = 'var(--text-primary)';
  await cargarClientesCobro();
  actualizarModoCobro();
  if(!meseros.length) await cargarMeseros();
  const selMesero = document.getElementById('cobroMesero');
  const wrapMesero = document.getElementById('cobroMeseroWrap');
  const mesa = tipoVenta === 'mesa' ? mesas.find(m => String(m.id) === String(selectMesa.value)) : null;
  if(wrapMesero) wrapMesero.style.display = tipoVenta === 'mesa' ? '' : 'none';
  if(selMesero){
    selMesero.innerHTML = '<option value="">Sin mesero asignado</option>' + meseros
      .filter(m => Number(m.activo) !== 0)
      .map(m => `<option value="${m.id}">${escapeHtml(m.nombre)}${Number(m.comision_porcentaje) > 0 ? ' · ' + Number(m.comision_porcentaje) + '% comisión' : ''}</option>`)
      .join('');
    selMesero.value = mesa && mesa.mesero_id ? String(mesa.mesero_id) : '';
  }
  actualizarModoCobro();
  const modo = document.getElementById('cobroModo');
  if(tipoVenta === 'mesa'){
    const meseroMesa = mesa && (mesa.mesero_registrado || mesa.mesero);
    modo.innerHTML = `<i class="ri-table-line" style="font-size: 17px; color: var(--warning);"></i><span>Venta en mesa: <b style="color: var(--text-primary);">${mesa ? escapeHtml(mesa.nombre) : 'Mesa'}</b>${meseroMesa ? ' · Mesero: <b style="color: var(--text-primary);">' + escapeHtml(meseroMesa) + '</b>' : ''}</span>`;
  } else {
    modo.innerHTML = '<i class="ri-user-line" style="font-size: 17px; color: var(--info);"></i><span>Venta particular (sin mesa)</span>';
  }
  actualizarTotalesCobro();
  document.getElementById('modalCobro').classList.add('active');
  if(modalidadCobroVenta !== 'fiado') setTimeout(() => paga.focus(), 0);
}

function servicioBaseCalculado(){
  return Math.round((Number(window._subtotal) || 0) * 0.10 * 100) / 100;
}

function servicioMaximoPermitido(){
  const base = Number(window._subtotal) || 0;
  const pagaInput = document.getElementById('cobroPaga');
  const paga = Number(pagaInput && pagaInput.value);
  // Sin monto ingresado no hay servicio posible: finalizarVenta también lo
  // limita a 0, así el preview no muestra un total que luego no se cobra.
  if(!Number.isFinite(paga) || paga <= 0) return 0;
  return Math.max(0, Math.round((paga - base) * 100) / 100);
}

function servicioIncluido(){
  if(modalidadCobroVenta === 'fiado') return false;
  const input = document.getElementById('cobroServicio');
  return !!input && String(input.value).toLowerCase() === 'si';
}

function servicioActual(){
  if(!servicioIncluido()) return 0;
  return Math.min(servicioBaseCalculado(), servicioMaximoPermitido());
}

function ajustarServicioAlCambio(){
  if(!servicioIncluido()) return false;
  const max = servicioMaximoPermitido();
  if(Number.isFinite(max) && servicioBaseCalculado() > max){
    const input = document.getElementById('cobroServicio');
    if(input) input.value = 'no';
    return true;
  }
  return false;
}

function actualizarTotalesCobro(excedeServicio = false){
  const base = Number(window._subtotal) || 0;
  const servicio = servicioActual();
  const total = base + servicio;
  const totalEl = document.getElementById('cobroTotal');
  if(totalEl) totalEl.textContent = '$' + total.toFixed(2);
  const desglose = document.getElementById('cobroDesglose');
  if(desglose){
    desglose.textContent = servicio > 0
      ? 'Subtotal $' + base.toFixed(2) + ' + servicio 10% $' + servicio.toFixed(2)
      : 'Subtotal $' + base.toFixed(2) + (excedeServicio ? ' · Servicio no aplicado: supera el cambio' : '');
  }
  return { base, servicio, total };
}

function actualizarModoCobro(){
  const esFiado = modalidadCobroVenta === 'fiado';
  const modoElegido = true;
  const clienteWrap = document.getElementById('cobroClienteWrap');
  const metodoWrap = document.getElementById('cobroMetodoWrap');
  const servicioWrap = document.getElementById('cobroServicioWrap');
  const pagaWrap = document.getElementById('cobroPagaWrap');
  const resumenFiado = document.getElementById('cobroClienteFiadoResumen');
  const selectorCliente = document.getElementById('cobroCliente');
  if(clienteWrap) clienteWrap.style.display = modoElegido ? '' : 'none';
  if(metodoWrap) metodoWrap.style.display = modoElegido && !esFiado ? '' : 'none';
  if(servicioWrap) servicioWrap.style.display = modoElegido && !esFiado ? '' : 'none';
  if(pagaWrap) pagaWrap.style.display = modoElegido && !esFiado ? '' : 'none';
  if(selectorCliente) selectorCliente.style.display = esFiado ? 'none' : '';
  if(resumenFiado){
    const cliente = clientesCobro.find(c => selectorCliente && String(c.id) === selectorCliente.value);
    resumenFiado.textContent = cliente ? `Cliente seleccionado: ${cliente.nombre} · ${cliente.tipo_documento || 'Documento'} ${cliente.documento || ''}` : 'Selecciona el cliente desde el buscador del Punto de venta.';
    resumenFiado.style.display = esFiado ? 'block' : 'none';
  }
  actualizarClientesPorModoCobro();
  const labelCliente = document.querySelector('#cobroClienteWrap label');
  if(labelCliente) labelCliente.textContent = esFiado ? 'Cliente autorizado para fiado *' : 'Cliente';
  const paga = document.getElementById('cobroPaga');
  const servicio = document.getElementById('cobroServicio');
  const aviso = document.getElementById('cobroFiadoAviso');
  if(paga) { paga.disabled = esFiado; paga.readOnly = false; if(esFiado) paga.value = ''; }
  if(servicio) { servicio.disabled = esFiado; if(esFiado) servicio.value = 'no'; }
  actualizarTotalesCobro();
  if(esFiado){
    const cambio = document.getElementById('cobroCambio');
    cambio.textContent = 'A crédito';
    cambio.style.color = 'var(--warning)';
  } else {
    calcularCambio();
  }
  if(aviso) aviso.style.display = esFiado ? 'flex' : 'none';
}

async function cargarPerfilAdmin(){
  const res = await window.api.getPerfilAdmin();
  if(!res || !res.success) return;
  const n = res.negocio || {}, u = res.usuario || {};
  const campos = {perfilRazonSocial:n.razon_social, perfilNombreComercial:n.nombre_comercial, perfilPropietario:n.propietario, perfilNit:n.rfc, perfilTelefono:n.telefono, perfilWhatsapp:n.whatsapp_contacto, perfilCorreo:n.correo, perfilCiudad:n.ciudad, perfilDireccion:n.direccion, perfilCodigo:n.codigo, perfilEstadoLicencia:n.estado, perfilDiasActivacion:n.dias_activacion, perfilDiasMora:n.dias_mora, perfilFechaActivacion:n.fecha_activacion, perfilFechaVencimiento:n.fecha_vencimiento, perfilObservaciones:n.observaciones, perfilAdminUsuario:u.username, perfilAdminNombre:u.nombre};
  Object.entries(campos).forEach(([id, valor])=>{ const el=document.getElementById(id); if(el) el.value=valor||''; });
}

async function guardarPerfilNegocioAdmin(){
  const data={razon_social:document.getElementById('perfilRazonSocial').value,nombre_comercial:document.getElementById('perfilNombreComercial').value,propietario:document.getElementById('perfilPropietario').value,rfc:document.getElementById('perfilNit').value,telefono:document.getElementById('perfilTelefono').value,whatsapp_contacto:document.getElementById('perfilWhatsapp').value,correo:document.getElementById('perfilCorreo').value,ciudad:document.getElementById('perfilCiudad').value,direccion:document.getElementById('perfilDireccion').value};
  const res=await window.api.actualizarPerfilNegocioAdmin(data);
  if(!res || !res.success){ alert(res && res.error || 'No se pudieron guardar los datos del negocio.'); return; }
  alert('Datos del negocio guardados. Se sincronizarán automáticamente cuando haya internet.');
}

async function guardarPerfilAdmin(){
  const password=document.getElementById('perfilAdminPassword').value;
  const confirmar=document.getElementById('perfilAdminConfirmar').value;
  const res=await window.api.actualizarPerfilAdmin({username:document.getElementById('perfilAdminUsuario').value,nombre:document.getElementById('perfilAdminNombre').value,password,confirmar});
  if(!res || !res.success){ alert(res && res.error || 'No se pudieron guardar los datos de acceso.'); return; }
  user={...user,username:res.usuario.username,nombre:res.usuario.nombre};
  sessionStorage.setItem('user',JSON.stringify(user));
  document.getElementById('userDisplay').textContent=user.nombre||user.username;
  document.getElementById('avatar').textContent=(user.nombre||user.username).charAt(0).toUpperCase();
  document.getElementById('perfilAdminPassword').value='';
  document.getElementById('perfilAdminConfirmar').value='';
  alert('Usuario y contraseña guardados.');
}

function setModoCobroVenta(){
  modalidadCobroVenta = modalidadCobroVenta === 'fiado' ? 'particular' : 'fiado';
  document.getElementById('modeFiado').classList.toggle('active', modalidadCobroVenta === 'fiado');
  const wrap = document.getElementById('posBuscarFiadoWrap');
  const input = document.getElementById('posBuscarFiado');
  const resultados = document.getElementById('posResultadosFiado');
  const elegido = document.getElementById('posClienteFiadoElegido');
  if(wrap) wrap.style.display = modalidadCobroVenta === 'fiado' ? '' : 'none';
  if(input) input.value = '';
  if(resultados){ resultados.innerHTML = ''; resultados.style.display = 'none'; }
  if(elegido){ elegido.textContent = ''; elegido.style.display = 'none'; }
  const selector = document.getElementById('cobroCliente');
  if(selector) selector.value = '';
  actualizarModoCobro();
  if(modalidadCobroVenta === 'fiado' && input) input.focus();
}

function buscarClienteFiado(){
  const input = document.getElementById('posBuscarFiado');
  const resultados = document.getElementById('posResultadosFiado');
  const sel = document.getElementById('cobroCliente');
  const elegido = document.getElementById('posClienteFiadoElegido');
  if(!input || !resultados || !sel) return;
  sel.value = '';
  if(elegido){ elegido.textContent = ''; elegido.style.display = 'none'; }
  const termino = String(input.value || '').trim().toLowerCase();
  const documentoBuscado = termino.replace(/[^a-z0-9]/gi, '');
  if(!documentoBuscado){ resultados.innerHTML = ''; resultados.style.display = 'none'; return; }
  const encontrados = clientesCobro.filter(c => Number(c.activo) !== 0 && Number(c.permite_fiado) === 1 &&
    String(c.documento || '').toLowerCase().replace(/[^a-z0-9]/gi, '').includes(documentoBuscado));
  if(!encontrados.length){
    resultados.innerHTML = '<div style="padding:11px 12px;color:var(--text-secondary);">No hay clientes autorizados con ese documento. Registra o actualiza el cliente.</div>';
  } else {
    resultados.innerHTML = encontrados.slice(0, 8).map(c =>
      `<button type="button" onclick="seleccionarClienteFiado(${Number(c.id)})"><strong>${escapeHtml(c.nombre)}</strong><br><small>${escapeHtml(c.tipo_documento || 'Documento')} ${escapeHtml(c.documento || '')}</small></button>`
    ).join('');
  }
  resultados.style.display = 'block';
}

function seleccionarClienteFiado(id){
  const cliente = clientesCobro.find(c => Number(c.id) === Number(id) && Number(c.activo) !== 0 && Number(c.permite_fiado) === 1);
  const sel = document.getElementById('cobroCliente');
  const input = document.getElementById('posBuscarFiado');
  const resultados = document.getElementById('posResultadosFiado');
  const elegido = document.getElementById('posClienteFiadoElegido');
  if(!cliente || !sel) return;
  sel.value = String(cliente.id);
  if(input) input.value = cliente.documento || '';
  if(resultados){ resultados.innerHTML = ''; resultados.style.display = 'none'; }
  if(elegido){ elegido.textContent = `Cliente seleccionado: ${cliente.nombre} · ${cliente.tipo_documento || 'Documento'} ${cliente.documento || ''}`; elegido.style.display = 'block'; }
  const resumen = document.getElementById('cobroClienteFiadoResumen');
  if(resumen){ resumen.textContent = `Cliente seleccionado: ${cliente.nombre} · ${cliente.tipo_documento || 'Documento'} ${cliente.documento || ''}`; resumen.style.display = 'block'; }
}

async function cargarClientesCobro(){
  try { clientesCobro = await window.api.getClientes(negocioId); }
  catch (e) { clientesCobro = []; }
  const sel = document.getElementById('cobroCliente');
  if(!sel) return;
  const actual = sel.value;
  sel.innerHTML = '<option value="">Público General</option>' + clientesCobro
    .filter(c => Number(c.activo) !== 0)
    .map(c => `<option value="${c.id}">${escapeHtml(c.nombre)}${Number(c.saldo) > 0 ? ' · debe $' + Number(c.saldo).toFixed(2) : ''}</option>`)
    .join('');
  if(actual && Array.from(sel.options).some(o => o.value === actual)) sel.value = actual;
}

function actualizarClientesPorModoCobro(){
  const sel = document.getElementById('cobroCliente');
  if(!sel) return;
  const actual = sel.value;
  const fiado = modalidadCobroVenta === 'fiado';
  const lista = clientesCobro.filter(c => Number(c.activo) !== 0 && (!fiado || Number(c.permite_fiado) === 1));
  sel.innerHTML = '<option value="">Público General</option>' + lista.map(c =>
    `<option value="${c.id}">${escapeHtml(c.nombre)}${Number(c.saldo) > 0 ? ' · debe $' + Number(c.saldo).toFixed(2) : ''}</option>`
  ).join('');
  if(actual && Array.from(sel.options).some(o => o.value === actual)) sel.value = actual;
  else if(actual) sel.value = '';
}

function calcularCambio(){
  const excedeServicio = ajustarServicioAlCambio();
  const { total } = actualizarTotalesCobro(excedeServicio);
  const pagaInput = document.getElementById('cobroPaga');
  const paga = Math.max(0, parseFloat(pagaInput && pagaInput.value) || 0);
  const cambio = Math.max(0, Math.round((paga - total) * 100) / 100);
  const cambioEl = document.getElementById('cobroCambio');
  if(paga < total){
    cambioEl.textContent = 'Falta $' + (Math.round((total - paga) * 100) / 100).toFixed(2);
    cambioEl.style.color = 'var(--danger)';
  } else {
    cambioEl.textContent = '$' + cambio.toFixed(2);
    cambioEl.style.color = 'var(--success)';
  }
  return { total, paga, cambio };
}

async function finalizarVenta(){
  if(ventaEnProceso) return;
  ventaEnProceso = true;
  const confirmarBtn = document.getElementById('confirmarVentaBtn');
  if(confirmarBtn) confirmarBtn.disabled = true;
  try {
  const subtotal = Number(window._subtotal) || 0;
  const pagaInput = document.getElementById('cobroPaga');
  const paga = Math.max(0, parseFloat(pagaInput && pagaInput.value) || 0);
  const esFiado = modalidadCobroVenta === 'fiado';
  const incluyeServicio = !esFiado && servicioIncluido();
  const servicioBase = incluyeServicio ? Math.round(subtotal * 0.10 * 100) / 100 : 0;
  const maxServicio = esFiado ? 0 : Math.max(0, Math.round((paga - subtotal) * 100) / 100);
  const servicio = Math.min(servicioBase, maxServicio);
  const servicioInput = document.getElementById('cobroServicio');
  if(servicioInput && incluyeServicio && servicioBase > maxServicio) servicioInput.value = 'no';
  const servicioFinal = servicioInput && servicioInput.value === 'no' ? 0 : servicio;
  const incluyeServicioFinal = servicioFinal > 0;
  const total = subtotal + servicioFinal;
  const mesaId = tipoVenta === 'mesa' ? document.getElementById('selMesaVenta').value : null;
  if(tipoVenta === 'mesa' && !mesaId){ alert('Seleccione una mesa registrada'); return; }
  const meseroId = tipoVenta === 'mesa'
    ? (Number((document.getElementById('cobroMesero') || {}).value) || null)
    : null;
  const metodoPago = esFiado ? 'fiado' : (document.getElementById('cobroMetodo') || {}).value;
  if(!metodoPago){ alert('No hay un medio de pago disponible. Configúralo en el módulo Configuración.'); return; }
  const selCliente = document.getElementById('cobroCliente');
  const clienteId = selCliente && selCliente.value ? Number(selCliente.value) : null;
  const clienteNombre = selCliente && selCliente.selectedIndex > 0
    ? (clientesCobro.find(c => String(c.id) === selCliente.value) || {}).nombre || 'Cliente'
    : 'Público General';
  if(esFiado && !clienteId){ alert('Para vender fiado selecciona un cliente registrado. Puedes crearlo con el botón "Nuevo cliente".'); return; }
  if(!esFiado && paga < subtotal){ alert('El monto ingresado es insuficiente'); return; }
  const venta = {
    usuario_id: user.id,
    cliente: clienteNombre,
    cliente_id: clienteId,
    subtotal,
    descuento: 0,
    propina: esFiado ? 0 : servicioFinal,
    servicio_incluido: esFiado ? false : incluyeServicioFinal,
    total,
    pago_con: esFiado ? 0 : paga,
    cambio: esFiado ? 0 : Math.max(0, Math.round((paga - total) * 100) / 100),
    tipo_pago: esFiado ? 'fiado' : metodoPago,
    tipo_venta: tipoVenta,
    mesa_id: mesaId,
    mesero_id: meseroId,
    items: carrito.map(i => ({ id: i.id, cantidad: i.cantidad })),
    ...obtenerDestinoVenta()
  };
  const res = await window.api.registrarVenta(negocioId, venta);
  if(res.success){
    const detalle = res.tipo_venta === 'mesa' ? '\nMesa: ' + res.mesa_nombre : '\nTipo: Particular';
    const mesero = res.mesero_nombre ? '\nMesero: ' + res.mesero_nombre : '';
    const servicioTexto = Number(res.propina) > 0 ? '\nServicio: $' + Number(res.propina).toFixed(2) : '';
    alert('Venta registrada exitosamente\nFolio: #' + res.ventaId + detalle + mesero + servicioTexto + '\nPago: ' + (esFiado ? 'Fiado · ' + clienteNombre : metodoPago));
    carrito=[]; renderCarrito();
    limpiarCamposVenta();
    cerrarModal('modalCobro');
    cargarProductos();
    cargarReportes();
    cargarVentas();
    cargarClientes();
    cargarCaja();
    cargarNotificaciones();
    abrirFactura(res.ventaId);
  } else if(res.codigo === 'CAJA_CERRADA'){
    cerrarModal('modalCobro');
    alert(res.error);
    abrirModalCaja();
  } else alert('Error al registrar la venta: ' + (res.error || 'intente de nuevo'));
  } finally {
    ventaEnProceso = false;
    if(confirmarBtn) confirmarBtn.disabled = false;
  }
}

function limpiarCamposVenta(){
  const buscarProducto = document.getElementById('buscarProducto');
  if(buscarProducto){ buscarProducto.value = ''; buscarProducto.dispatchEvent(new Event('input', { bubbles: true })); }
  const mesa = document.getElementById('selMesaVenta');
  if(mesa) mesa.value = '';
  const mesero = document.getElementById('cobroMesero');
  if(mesero) mesero.value = '';
  const cliente = document.getElementById('cobroCliente');
  if(cliente) cliente.value = '';
  const metodo = document.getElementById('cobroMetodo');
  if(metodo && metodo.options.length) metodo.selectedIndex = 0;
  const paga = document.getElementById('cobroPaga');
  if(paga) paga.value = '';
  const servicio = document.getElementById('cobroServicio');
  if(servicio) servicio.value = 'no';
  const nota = document.getElementById('cobroNota');
  if(nota) nota.value = '';
  modalidadCobroVenta = 'particular';
  const modoFiado = document.getElementById('modeFiado');
  if(modoFiado) modoFiado.classList.remove('active');
  const buscarFiado = document.getElementById('posBuscarFiado');
  const wrapFiado = document.getElementById('posBuscarFiadoWrap');
  const resultadosFiado = document.getElementById('posResultadosFiado');
  const clienteFiado = document.getElementById('posClienteFiadoElegido');
  if(buscarFiado) buscarFiado.value = '';
  if(wrapFiado) wrapFiado.style.display = 'none';
  if(resultadosFiado){ resultadosFiado.innerHTML = ''; resultadosFiado.style.display = 'none'; }
  if(clienteFiado){ clienteFiado.textContent = ''; clienteFiado.style.display = 'none'; }
  tipoVenta = 'particular';
  document.getElementById('modeParticular').classList.add('active');
  document.getElementById('modeMesa').classList.remove('active');
  document.getElementById('mesaSelectWrap').style.display = 'none';
  actualizarModoCobro();
  actualizarInfoMesa();
  document.getElementById('cobroCambio').textContent = '$0.00';
  document.getElementById('cobroCambio').style.color = 'var(--text-primary)';
}

async function cargarCategorias(){
  categorias = await window.api.getCategorias(negocioId).catch(()=>[]);
  cargarListaCategorias();
  const tbody = document.getElementById('tablaCategorias');
  if(!tbody) return;
  if(!categorias.length){
    tbody.innerHTML = '<tr><td colspan="5"><div style="padding: 24px; text-align: center; color: var(--text-tertiary);">Crea categorías para organizar tus productos</div></td></tr>';
  } else {
    tbody.innerHTML = categorias.map(c=>`<tr>
      <td style="color: var(--text-tertiary);">#${c.id}</td>
      <td style="font-weight: 500;">${escapeHtml(c.nombre)}</td>
      <td style="color: var(--text-secondary);">${escapeHtml(c.descripcion || '-')}</td>
      <td>${c.iva_nombre ? `<span class="badge badge-info">${escapeHtml(c.iva_nombre)} (${Number(c.iva_porcentaje || 0)}%)</span>` : '<span style="color: var(--text-tertiary);">Sin IVA</span>'}</td>
      <td style="text-align: right; white-space: nowrap;">
        <button class="btn btn-ghost" style="padding: 7px 10px;" onclick="abrirModalCategoria(${c.id})"><i class="ri-edit-line"></i> Editar</button>
        <button class="btn btn-ghost" style="padding: 7px 10px; color: var(--danger);" onclick="eliminarCategoriaApp(${c.id})"><i class="ri-delete-bin-line"></i> Eliminar</button>
      </td>
    </tr>`).join('');
  }
}

function cargarListaCategorias(){
  const sel = document.getElementById('prodCategoria');
  if(!sel) return;
  const actual = sel.value;
  sel.innerHTML = '<option value="">Sin categoría</option>';
  categorias.forEach(c=> sel.innerHTML += `<option value="${c.id}">${escapeHtml(c.nombre)}</option>`);
  if(actual && categorias.some(c => String(c.id) === String(actual))) sel.value = actual; else sel.value = '';
}

async function abrirModalCategoria(id){
  const c = id ? categorias.find(x => Number(x.id) === Number(id)) : null;
  await cargarIvaConfigs();
  const sel = document.getElementById('catIva');
  if(sel){
    const activos = ivaConfigs.filter(r => Number(r.activo) !== 0);
    const actualInactivo = c && c.iva_config_id && !activos.some(r => String(r.id) === String(c.iva_config_id))
      ? ivaConfigs.find(r => String(r.id) === String(c.iva_config_id))
      : null;
    sel.innerHTML = '<option value="">Sin IVA</option>' + activos
      .map(r => `<option value="${escapeHtml(r.id)}">${escapeHtml(r.nombre)} (${Number(r.porcentaje)}%)</option>`)
      .join('') + (actualInactivo
        ? `<option value="${escapeHtml(actualInactivo.id)}">${escapeHtml(actualInactivo.nombre)} (${Number(actualInactivo.porcentaje)}%) · Inactiva</option>`
        : '');
    sel.value = c && c.iva_config_id ? c.iva_config_id : '';
  }
  document.getElementById('catModalTitle').innerHTML = `<i class="ri-price-tag-3-line" style="color: var(--accent);"></i> ${c ? 'Editar Categoría' : 'Nueva Categoría'}`;
  document.getElementById('catId').value = c ? c.id : '';
  document.getElementById('catNombre').value = c ? c.nombre || '' : '';
  document.getElementById('catDesc').value = c ? c.descripcion || '' : '';
  document.getElementById('modalCategoria').classList.add('active');
  setTimeout(()=>document.getElementById('catNombre').focus(), 60);
}

async function guardarCategoria(){
  const id = document.getElementById('catId').value;
  const nombre = document.getElementById('catNombre').value.trim();
  const descripcion = document.getElementById('catDesc').value.trim();
  const ivaConfigId = document.getElementById('catIva') ? document.getElementById('catIva').value : '';
  if(!nombre) return alert('El nombre de la categoría es requerido');
  const payload = { nombre, descripcion, iva_config_id: ivaConfigId || null };
  const res = id
    ? await window.api.updateCategoria(negocioId, {id: Number(id), ...payload})
    : await window.api.addCategoria(negocioId, payload);
  if(!res || !res.success) return alert('No se pudo guardar la categoría: ' + ((res && res.error) || 'intente de nuevo'));
  cerrarModal('modalCategoria');
  cargarCategorias();
  cargarProductos();
}

async function eliminarCategoriaApp(id){
  const c = categorias.find(x => Number(x.id) === Number(id));
  const nombre = c ? c.nombre : 'esta categoría';
  if(!confirm(`¿Eliminar la categoría "${nombre}"? Los productos que la usan quedarán sin categoría.`)) return;
  const res = await window.api.deleteCategoria(negocioId, id);
  if(!res || !res.success) return alert('No se pudo eliminar la categoría: ' + ((res && res.error) || 'intente de nuevo'));
  cargarCategorias();
  cargarProductos();
}

function llenarSelectSucursalUsuario(selected){
  const sel = document.getElementById('usrSucursal');
  if(!sel) return;
  const sucursales = Array.isArray(sucursalesCache) ? sucursalesCache : [];
  const miSucursalId = user && user.sucursal_id ? Number(user.sucursal_id) : null;
  const miSucursal = miSucursalId ? sucursales.find(s => Number(s.id) === miSucursalId) : null;
  const esPrincipal = !miSucursalId || !!(miSucursal && Number(miSucursal.es_principal) === 1) || !!(user && user.root_view);
  if(esPrincipal){
    sel.innerHTML = '<option value="">Sucursal Principal</option>' + sucursales
      .filter(s => Number(s.es_principal) !== 1 && Number(s.activa) !== 0)
      .map(s => `<option value="${s.id}">${escapeHtml(s.nombre)}</option>`).join('');
  } else {
    const propia = miSucursal || { id: miSucursalId, nombre: 'Mi sucursal' };
    sel.innerHTML = `<option value="${propia.id}">${escapeHtml(propia.nombre)}</option>`;
    if(!selected) selected = miSucursalId;
  }
  if(selected) sel.value = String(selected);
}

async function cargarUsuarios(){
  usuariosCache = await window.api.getUsuarios(negocioId);
  if(puedeVerVista('sucursales')) sucursalesCache = await window.api.getSucursales(negocioId);
  const tbody = document.getElementById('tablaUsuarios');
  tbody.innerHTML='';
  if(!usuariosCache.length){
    tbody.innerHTML = '<tr><td colspan="9"><div style="padding: 28px; text-align: center; color: var(--text-tertiary);">No hay usuarios registrados</div></td></tr>';
    return;
  }
  usuariosCache.forEach(u=>{
    const nombres = u.rol==='admin'
      ? 'Todos'
      : (u.modulos||[]).map(id=>{ const m = MODULOS_SISTEMA.find(x=>x.id===id); return m ? m.nombre : id; }).join(', ') || 'Sin módulos';
    const activo = Number(u.activo) !== 0;
    const esPropio = Number(u.id) === Number(user.id);
    const clave = u.password_disponible
      ? `<span style="font-family: ui-monospace, monospace; background: rgba(255,255,255,0.07); border: 1px solid var(--border); padding: 2px 7px; border-radius: 6px; font-size: 12px;">${escapeHtml(u.password || '')}</span>`
      : '<span style="color: var(--text-tertiary); font-size: 11px;">No recuperable</span>';
    const tr = document.createElement('tr');
    tr.innerHTML = `<td style="font-weight: 500;">${escapeHtml(u.username)}${esPropio ? ' <span class="badge badge-info" style="font-size: 10px;">Tú</span>' : ''}</td>
      <td>${escapeHtml(u.nombre||'-')}</td>
      <td>${escapeHtml(u.sucursal_nombre || 'Sucursal Principal')}</td>
      <td>${clave}</td>
      <td><span class="badge ${u.rol==='admin'?'badge-warning':'badge-info'}"><i class="ri-shield-user-line"></i> ${escapeHtml(u.rol)}</span></td>
      <td style="color: var(--text-secondary); font-size: 12px;">${escapeHtml(nombres)}</td>
      <td><span class="badge ${activo?'badge-success':'badge-danger'}"><i class="${activo?'ri-checkbox-circle-line':'ri-forbid-line'}"></i> ${activo?'Activo':'Inactivo'}</span></td>
      <td style="color: var(--text-secondary);">${escapeHtml(u.created_at||'')}</td>
      <td style="text-align: right; white-space: nowrap;">
        <button class="btn btn-ghost" style="padding: 7px 10px;" onclick="editarUsuarioApp(${u.id})"><i class="ri-edit-line"></i> Editar</button>
        ${esPropio ? '' : `<button class="btn btn-ghost" style="padding: 7px 10px;" onclick="cambiarEstadoUsuario(${u.id})"><i class="${activo?'ri-toggle-fill':'ri-toggle-line'}"></i> ${activo?'Desactivar':'Activar'}</button><button class="btn btn-ghost" style="padding: 7px 10px; color: var(--danger);" onclick="eliminarUsuarioApp(${u.id})"><i class="ri-delete-bin-line"></i> Eliminar</button>`}
      </td>`;
    tbody.appendChild(tr);
  });

}

function renderModulosSeleccion(seleccionados){
  const cont = document.getElementById('usrModulos');
  cont.innerHTML = '';
  MODULOS_SISTEMA.forEach(m=>{
    const label = document.createElement('label');
    label.className = 'module-option';
    label.innerHTML = `<input type="checkbox" value="${m.id}" ${seleccionados.includes(m.id)?'checked':''}> <i class="${m.icono}"></i><span>${m.nombre}</span>`;
    label.querySelector('input').addEventListener('change', actualizarDependenciaModulos);
    cont.appendChild(label);
  });
}

function modulosSeleccionados(){
  return Array.from(document.querySelectorAll('#usrModulos input:checked')).map(i=>i.value);
}

function actualizarModulosPorRol(){
  const admin = document.getElementById('usrRol').value === 'admin';
  document.querySelectorAll('#usrModulos input').forEach(i=>{
    if(admin) i.checked = true;
    i.disabled = admin;
    i.closest('.module-option')?.classList.toggle('disabled', admin);
  });
  document.getElementById('usrAdminNotice').style.display = admin ? 'flex' : 'none';
  document.getElementById('usrModulosHint').style.display = admin ? 'none' : '';
  actualizarDependenciaModulos();
}

function actualizarDependenciaModulos(){
  if(document.getElementById('usrRol').value === 'admin') return;
  const venta = document.querySelector('#usrModulos input[value="venta"]');
  const caja = document.querySelector('#usrModulos input[value="caja"]');
  if(!venta || !caja) return;
  if(venta.checked) caja.checked = true;
  caja.disabled = venta.checked;
  caja.closest('.module-option')?.classList.toggle('disabled', venta.checked);
}

function abrirModalUsuario(){
  document.getElementById('modalUsuarioTitle').textContent = 'Nuevo Usuario';
  document.getElementById('usrId').value = '';
  document.getElementById('usrUser').value = '';
  document.getElementById('usrUser').disabled = false;
  document.getElementById('usrNombre').value = '';
  document.getElementById('usrNombre').disabled = false;
  document.getElementById('usrPass').value = '';
  document.getElementById('usrPass').placeholder = 'Mínimo 4 caracteres';
  document.getElementById('usrPassLabel').textContent = 'Contraseña *';
  document.getElementById('usrPassHint').textContent = 'Mínimo 4 caracteres. El usuario la usará para iniciar sesión.';
  document.getElementById('usrPassGroup').style.display = '';
  document.getElementById('usrRol').value = 'cajero';
  document.getElementById('usrEstado').value = '1';
  llenarSelectSucursalUsuario('');
  renderModulosSeleccion(['venta', 'historial']);
  actualizarModulosPorRol();
  document.getElementById('usrGuardarBtn').innerHTML = '<i class="ri-user-follow-line"></i> Crear Usuario';
  document.getElementById('modalUsuario').classList.add('active');
  setTimeout(() => document.getElementById('usrUser').focus(), 60);
}

async function editarUsuarioApp(id){
  let u = usuariosCache.find(x => Number(x.id) === Number(id));
  if(!u){ await cargarUsuarios(); u = usuariosCache.find(x => Number(x.id) === Number(id)); }
  if(!u) return alert('No se encontró el usuario. Actualiza la lista e intente de nuevo.');
  document.getElementById('modalUsuarioTitle').textContent = 'Editar Usuario · ' + (u.nombre || u.username);
  document.getElementById('usrId').value = u.id;
  document.getElementById('usrUser').value = u.username;
  document.getElementById('usrUser').disabled = false;
  document.getElementById('usrNombre').value = u.nombre || '';
  document.getElementById('usrNombre').disabled = false;
  document.getElementById('usrPass').value = '';
  document.getElementById('usrPassLabel').textContent = 'Nueva contraseña (opcional)';
  document.getElementById('usrPassHint').textContent = 'Déjala vacía para conservar la contraseña actual. Mínimo 4 caracteres si escribes una nueva.';
  document.getElementById('usrPass').placeholder = 'Dejar vacío para conservar la actual';
  document.getElementById('usrPassGroup').style.display = '';
  document.getElementById('usrRol').value = u.rol;
  document.getElementById('usrEstado').value = Number(u.activo) !== 0 ? '1' : '0';
  llenarSelectSucursalUsuario(u.sucursal_id || '');
  renderModulosSeleccion(u.modulos || []);
  actualizarModulosPorRol();
  document.getElementById('usrGuardarBtn').innerHTML = '<i class="ri-save-3-line"></i> Guardar cambios';
  document.getElementById('modalUsuario').classList.add('active');
  setTimeout(() => document.getElementById('usrUser').focus(), 60);
}

async function guardarUsuario(){
  const id = document.getElementById('usrId').value;
  const username = document.getElementById('usrUser').value.trim();
  const nombre = document.getElementById('usrNombre').value.trim();
  const password = document.getElementById('usrPass').value;
  const rol = document.getElementById('usrRol').value;
  const activo = Number(document.getElementById('usrEstado').value);
  const sucursalId = document.getElementById('usrSucursal').value;
  const modulos = modulosSeleccionados();

  if(!username) return alert('El nombre de usuario es requerido');
  if(username.length < 3) return alert('El usuario debe tener al menos 3 caracteres');
  if(/\s/.test(username)) return alert('El usuario no puede tener espacios');
  if(rol !== 'admin' && !modulos.length) return alert('Selecciona al menos un módulo para este usuario');

  if(id){
    if(password && password.length < 4) return alert('La contraseña debe tener al menos 4 caracteres');
    const res = await window.api.actualizarUsuario(negocioId, { id: Number(id), username, nombre, password, rol, activo, modulos, sucursal_id: sucursalId || null });
    if(!res.success) return alert('Error: ' + (res.error || 'no se pudo actualizar el usuario'));
    if(Number(id) === Number(user.id)){
      user.username = username;
      user.nombre = nombre || username;
      user.rol = rol;
      try { sessionStorage.setItem('user', JSON.stringify(user)); } catch (e) {}
      document.getElementById('userDisplay').textContent = user.nombre || user.username;
      document.getElementById('userRol').textContent = user.rol;
      document.getElementById('avatar').textContent = (user.nombre || user.username).charAt(0).toUpperCase();
    }
    alert('Usuario actualizado correctamente');
    cerrarModal('modalUsuario');
    cargarUsuarios();
    return;
  }

  if(!password) return alert('La contraseña es requerida para un usuario nuevo');
  if(password.length < 4) return alert('La contraseña debe tener al menos 4 caracteres');
  const res = await window.api.addUsuario(negocioId, { username, nombre, password, rol, activo, modulos, sucursal_id: sucursalId || null });
  if(res.success){ alert('Usuario creado correctamente'); cerrarModal('modalUsuario'); cargarUsuarios(); }
  else alert('Error al crear usuario: ' + (res.error || 'intente de nuevo'));
}

async function cambiarEstadoUsuario(id){
  const u = usuariosCache.find(x => Number(x.id) === Number(id));
  if(!u) return;
  if(Number(id) === Number(user.id)) return alert('No puedes desactivar tu propio usuario.');
  const activar = Number(u.activo) === 0;
  const pregunta = activar
    ? '¿Activar el acceso de ' + (u.nombre || u.username) + '?'
    : '¿Desactivar el acceso de ' + (u.nombre || u.username) + '?\n\nNo podrá iniciar sesión hasta que lo actives de nuevo.';
  if(!confirm(pregunta)) return;
  const res = await window.api.actualizarUsuario(negocioId, {
    id: Number(id),
    username: u.username,
    nombre: u.nombre || '',
    password: '',
    rol: u.rol,
    activo: activar ? 1 : 0,
    modulos: u.modulos || [],
    sucursal_id: u.sucursal_id || null
  });
  if(!res.success) return alert('Error: ' + (res.error || 'no se pudo cambiar el estado'));
  cargarUsuarios();
}

async function eliminarUsuarioApp(id){
  const u = usuariosCache.find(x => Number(x.id) === Number(id));
  if(!u) return;
  if(Number(id) === Number(user.id)) return alert('No puedes eliminar tu propio usuario.');
  if(!confirm('¿Eliminar definitivamente al usuario "' + (u.nombre || u.username) + '"?\n\nNo podrá iniciar sesión y desaparecerá de la lista. Las ventas y registros históricos se conservan.')) return;
  const res = await window.api.eliminarUsuario(negocioId, Number(id));
  if(!res.success) return alert('Error: ' + (res.error || 'no se pudo eliminar el usuario'));
  alert('Usuario eliminado.');
  cargarUsuarios();
}

async function cargarMesas(){
  if(!puedeVerVista('mesas')) return;
  mesas = await window.api.getMesas(negocioId);
  const tbody = document.getElementById('tablaMesas');
  tbody.innerHTML = '';
  if(!mesas.length){
    tbody.innerHTML = '<tr><td colspan="6"><div style="padding: 30px; text-align: center; color: var(--text-tertiary);"><i class="ri-table-line" style="font-size: 40px; display: block; margin-bottom: 10px; opacity: 0.5;"></i>No hay mesas registradas</div></td></tr>';
    return;
  }
  mesas.forEach(m=>{
    const tr = document.createElement('tr');
    const estado = m.estado === 'OCUPADA'
      ? '<span class="badge badge-warning"><i class="ri-time-line"></i> Ocupada</span>'
      : '<span class="badge badge-success"><i class="ri-checkbox-circle-line"></i> Disponible</span>';
    tr.innerHTML = `<td style="font-weight: 600;">${escapeHtml(m.nombre)}</td><td style="color: var(--text-secondary);">${escapeHtml(m.zona || '-')}</td><td>${Number(m.capacidad || 0)} personas</td><td style="color: var(--text-secondary);">${escapeHtml(m.mesero_registrado || m.mesero || '-')}</td><td>${estado}</td><td style="text-align: right;"><button class="btn btn-ghost" style="padding: 7px 12px;" onclick="editarMesa(${m.id})" title="Editar"><i class="ri-edit-line"></i></button> <button class="btn btn-ghost" style="padding: 7px 12px; color: var(--danger);" onclick="eliminarMesa(${m.id})" title="Eliminar"><i class="ri-delete-bin-line"></i></button></td>`;
    tbody.appendChild(tr);
  });
}

async function cargarMeseros(){
  meseros = await window.api.getMeseros(negocioId).catch(()=>[]);
  renderTablaMeseros();
  llenarSelectMesaMesero();
  llenarSelectComisionesMesero();
  return meseros;
}

function renderTablaMeseros(){
  const tbody = document.getElementById('tablaMeseros');
  if(!tbody) return;
  if(!meseros.length){
    tbody.innerHTML = '<tr><td colspan="6"><div style="padding: 30px; text-align: center; color: var(--text-tertiary);"><i class="ri-user-star-line" style="font-size: 40px; display: block; margin-bottom: 10px; opacity: 0.5;"></i>No hay meseros registrados</div></td></tr>';
    return;
  }
  tbody.innerHTML = meseros.map(m => `<tr>
    <td style="font-weight: 600;">${escapeHtml(m.nombre)}</td>
    <td style="color: var(--text-secondary);">${escapeHtml(m.cedula || '-')}</td>
    <td style="color: var(--text-secondary);">${escapeHtml(m.celular || '-')}</td>
    <td><span class="badge badge-info">${Number(m.comision_porcentaje || 0)}%</span></td>
    <td><span class="badge badge-success"><i class="ri-checkbox-circle-line"></i> Activo</span></td>
    <td style="text-align: right; white-space: nowrap;">
      <button class="btn btn-ghost" style="padding: 7px 10px;" onclick="editarMesero(${m.id})" title="Editar"><i class="ri-edit-line"></i></button>
      <button class="btn btn-ghost" style="padding: 7px 10px; color: var(--danger);" onclick="eliminarMeseroApp(${m.id})" title="Eliminar"><i class="ri-delete-bin-line"></i></button>
    </td>
  </tr>`).join('');
}

function llenarSelectMesaMesero(){
  const sel = document.getElementById('mesaMeseroId');
  if(!sel) return;
  const actual = sel.value;
  sel.innerHTML = '<option value="">Sin mesero asignado</option>' + meseros
    .map(m => `<option value="${m.id}">${escapeHtml(m.nombre)}${Number(m.comision_porcentaje) > 0 ? ' · ' + Number(m.comision_porcentaje) + '%' : ''}</option>`)
    .join('');
  if(actual && meseros.some(m => String(m.id) === String(actual))) sel.value = actual;
}

async function cargarListaMeseros(){
  if(!meseros.length) await cargarMeseros();
  else llenarSelectMesaMesero();
}

function abrirModalMesero(id){
  const m = id ? meseros.find(x => Number(x.id) === Number(id)) : null;
  document.getElementById('meseroModalTitle').textContent = m ? 'Editar Mesero' : 'Nuevo Mesero';
  document.getElementById('meseroId').value = m ? m.id : '';
  document.getElementById('meseroNombre').value = m ? m.nombre || '' : '';
  document.getElementById('meseroCedula').value = m ? m.cedula || '' : '';
  document.getElementById('meseroCelular').value = m ? m.celular || '' : '';
  document.getElementById('meseroComision').value = m ? Number(m.comision_porcentaje || 0) : 0;
  document.getElementById('modalMesero').classList.add('active');
  setTimeout(()=>document.getElementById('meseroNombre').focus(), 60);
}

function editarMesero(id){ abrirModalMesero(id); }

async function guardarMesero(){
  const id = document.getElementById('meseroId').value;
  const data = {
    id: id ? Number(id) : null,
    nombre: document.getElementById('meseroNombre').value.trim(),
    cedula: document.getElementById('meseroCedula').value.trim(),
    celular: document.getElementById('meseroCelular').value.trim(),
    comision_porcentaje: Number(document.getElementById('meseroComision').value) || 0
  };
  if(!data.nombre) return alert('El nombre del mesero es requerido');
  if(data.comision_porcentaje < 0 || data.comision_porcentaje > 100) return alert('La comisión debe estar entre 0 y 100%');
  const res = id
    ? await window.api.updateMesero(negocioId, data)
    : await window.api.addMesero(negocioId, data);
  if(!res || !res.success) return alert('No se pudo guardar el mesero: ' + ((res && res.error) || 'intente de nuevo'));
  cerrarModal('modalMesero');
  await cargarMeseros();
  await cargarMesasVenta();
  if(puedeVerVista('mesas')) cargarMesas();
}

async function eliminarMeseroApp(id){
  const m = meseros.find(x => Number(x.id) === Number(id));
  if(!m) return;
  if(!confirm('¿Eliminar al mesero "' + (m.nombre || '') + '"? Las mesas que lo tengan asignado quedarán sin mesero.')) return;
  const res = await window.api.deleteMesero(negocioId, id);
  if(!res || !res.success) return alert('No se pudo eliminar el mesero: ' + ((res && res.error) || 'intente de nuevo'));
  await cargarMeseros();
  await cargarMesasVenta();
  if(puedeVerVista('mesas')) cargarMesas();
}

function llenarSelectComisionesMesero(){
  const sel = document.getElementById('comisionesMesero');
  if(!sel) return;
  const actual = sel.value;
  sel.innerHTML = '<option value="">Todos los meseros</option>' + meseros
    .map(m => `<option value="${m.id}">${escapeHtml(m.nombre)}</option>`)
    .join('');
  if(actual && meseros.some(m => String(m.id) === String(actual))) sel.value = actual;
}

function fechaInicioMesLocal(){
  const d = new Date();
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-01';
}

async function cargarComisiones(){
  if(!puedeVerVista('comisiones')) return;
  if(!meseros.length) await cargarMeseros();
  const hoy = fechaHoyLocal();
  const desdeEl = document.getElementById('comisionesDesde');
  const hastaEl = document.getElementById('comisionesHasta');
  if(desdeEl && !desdeEl.value) desdeEl.value = fechaInicioMesLocal();
  if(hastaEl && !hastaEl.value) hastaEl.value = hoy;
  if(desdeEl) desdeEl.max = hoy;
  if(hastaEl) hastaEl.max = hoy;
  if(desdeEl && hastaEl && desdeEl.value > hastaEl.value) desdeEl.value = hastaEl.value;
  const filtro = {
    desde: desdeEl ? desdeEl.value : '',
    hasta: hastaEl ? hastaEl.value : '',
    mesero_id: (document.getElementById('comisionesMesero') || {}).value || ''
  };
  const filas = await window.api.getComisiones(negocioId, filtro).catch(()=>[]);
  renderComisiones(filas || []);
}

function renderComisiones(filas){
  const totalBase = filas.reduce((s, f) => s + Number(f.subtotal || 0) - Number(f.descuento || 0), 0);
  const totalComision = filas.reduce((s, f) => s + Number(f.comision_monto || 0), 0);
  const totalServicio = filas.reduce((s, f) => s + Number(f.propina || 0), 0);
  const resumen = document.getElementById('comisionesResumen');
  if(resumen){
    resumen.innerHTML = `
      <div class="stat-card"><div class="stat-icon blue"><i class="ri-shopping-bag-3-line"></i></div><div class="stat-label">Ventas con mesero</div><div class="stat-value">${filas.length}</div></div>
      <div class="stat-card"><div class="stat-icon green"><i class="ri-money-dollar-circle-line"></i></div><div class="stat-label">Base vendida</div><div class="stat-value">$${totalBase.toFixed(2)}</div></div>
      <div class="stat-card"><div class="stat-icon purple"><i class="ri-hand-coin-line"></i></div><div class="stat-label">Comisiones</div><div class="stat-value">$${totalComision.toFixed(2)}</div></div>
      <div class="stat-card"><div class="stat-icon orange"><i class="ri-gift-line"></i></div><div class="stat-label">Servicio</div><div class="stat-value">$${totalServicio.toFixed(2)}</div></div>`;
  }
  const porMesero = new Map();
  filas.forEach(f => {
    const clave = f.mesero_id || f.mesero_nombre || 'sin';
    const actual = porMesero.get(clave) || { nombre: f.mesero_nombre || 'Sin mesero', ventas: 0, base: 0, comision: 0, propina: 0, total: 0 };
    actual.ventas += 1;
    actual.base += Number(f.subtotal || 0) - Number(f.descuento || 0);
    actual.comision += Number(f.comision_monto || 0);
    actual.propina += Number(f.propina || 0);
    actual.total += Number(f.total || 0);
    porMesero.set(clave, actual);
  });
  const tbodyResumen = document.getElementById('tablaResumenComisiones');
  if(tbodyResumen){
    const datos = Array.from(porMesero.values()).sort((a, b) => b.comision - a.comision);
    tbodyResumen.innerHTML = datos.length ? datos.map(m => `<tr>
      <td style="font-weight: 600;">${escapeHtml(m.nombre)}</td>
      <td>${m.ventas}</td>
      <td>$${m.base.toFixed(2)}</td>
      <td style="color: var(--warning); font-weight: 600;">$${m.comision.toFixed(2)}</td>
      <td style="color: var(--info);">$${m.propina.toFixed(2)}</td>
      <td style="font-weight: 600;">$${m.total.toFixed(2)}</td>
    </tr>`).join('') : '<tr><td colspan="6" style="text-align: center; color: var(--text-tertiary); padding: 20px;">Sin comisiones en el rango seleccionado</td></tr>';
  }
  const tbody = document.getElementById('tablaComisiones');
  if(tbody){
    tbody.innerHTML = filas.length ? filas.map(f => {
      const base = Number(f.subtotal || 0) - Number(f.descuento || 0);
      const fecha = String(f.fecha_local || f.fecha || '').slice(0, 16);
      return `<tr>
        <td style="color: var(--text-secondary); white-space: nowrap;">${escapeHtml(fecha)}</td>
        <td style="font-weight: 600;">#${f.id}</td>
        <td>${escapeHtml(f.mesero_nombre || '-')}</td>
        <td style="color: var(--text-secondary);">${escapeHtml(f.mesa_nombre || 'Particular')}</td>
        <td>$${base.toFixed(2)}</td>
        <td><span class="badge badge-warning">$${Number(f.comision_monto || 0).toFixed(2)} · ${Number(f.comision_porcentaje || 0)}%</span></td>
        <td style="color: var(--info);">$${Number(f.propina || 0).toFixed(2)}</td>
        <td style="font-weight: 600;">$${Number(f.total || 0).toFixed(2)}</td>
      </tr>`;
    }).join('') : '<tr><td colspan="8" style="text-align: center; color: var(--text-tertiary); padding: 20px;">Sin ventas con mesero en el rango seleccionado</td></tr>';
  }
}

async function abrirModalMesa(origen){
  mesaOrigen = origen || 'mesas';
  document.getElementById('modalMesaTitle').textContent = 'Nueva Mesa';
  document.getElementById('mesaId').value = '';
  document.getElementById('mesaNombre').value = '';
  document.getElementById('mesaZona').value = 'Salón principal';
  document.getElementById('mesaCapacidad').value = 4;
  const selMesero = document.getElementById('mesaMeseroId');
  if(selMesero) selMesero.value = '';
  await cargarListaMeseros();
  document.getElementById('modalMesa').classList.add('active');
  setTimeout(()=>document.getElementById('mesaNombre').focus(), 60);
}

async function editarMesa(id){
  let m = mesas.find(x => Number(x.id) === Number(id));
  if(!m){ await cargarMesas(); m = mesas.find(x => Number(x.id) === Number(id)); }
  if(!m) return alert('No se encontró la mesa. Actualiza la lista e intenta de nuevo.');
  mesaOrigen = 'mesas';
  document.getElementById('modalMesaTitle').textContent = 'Editar Mesa';
  document.getElementById('mesaId').value = m.id;
  document.getElementById('mesaNombre').value = m.nombre;
  document.getElementById('mesaZona').value = m.zona || 'Salón principal';
  document.getElementById('mesaCapacidad').value = m.capacidad || 4;
  await cargarListaMeseros();
  const selMesero = document.getElementById('mesaMeseroId');
  if(selMesero) selMesero.value = m.mesero_id ? String(m.mesero_id) : '';
  document.getElementById('modalMesa').classList.add('active');
}

async function guardarMesa(){
  const id = document.getElementById('mesaId').value;
  const data = {
    id: id || null,
    nombre: document.getElementById('mesaNombre').value.trim(),
    zona: document.getElementById('mesaZona').value.trim(),
    capacidad: parseInt(document.getElementById('mesaCapacidad').value) || 4,
    mesero_id: document.getElementById('mesaMeseroId').value || null
  };
  if(!data.nombre) return alert('El nombre o número de mesa es requerido');
  const res = id
    ? await window.api.updateMesa(negocioId, data)
    : await window.api.addMesa(negocioId, data);
  if(!res.success) return alert('Error: ' + (res.error || 'no se pudo guardar la mesa'));
  cerrarModal('modalMesa');
  await cargarMesasVenta();
  if(mesaOrigen === 'venta' && !id && res.id){
    await setTipoVenta('mesa');
    document.getElementById('selMesaVenta').value = res.id;
    actualizarInfoMesa();
  }
  if(puedeVerVista('mesas')) cargarMesas();
}

async function eliminarMesa(id){
  if(!confirm('¿Eliminar esta mesa? Las ventas históricas conservarán su nombre.')) return;
  const res = await window.api.deleteMesa(negocioId, id);
  if(!res || !res.success) return alert('No se pudo eliminar la mesa: ' + ((res && res.error) || 'intente de nuevo'));
  await cargarMesas();
  await cargarMesasVenta();
}

function renderTablaProductos(){
  const tbody = document.getElementById('tablaProductos');
  if(!tbody) return;
  if(!productos.length){
    tbody.innerHTML = '<tr><td colspan="11"><div style="padding: 24px; text-align: center; color: var(--text-tertiary);">Registra tu primer producto para empezar a vender</div></td></tr>';
    return;
  }
  tbody.innerHTML = productos.map(p=>{
    const bajo = Number(p.stock) < Number(p.stock_minimo);
    const stockBadge = bajo ? '<span class="badge badge-danger"><i class="ri-error-warning-line"></i> Bajo</span>' : '<span class="badge badge-success"><i class="ri-check-line"></i> Normal</span>';
    const iva = Number(p.iva_porcentaje || 0);
    const imagen = imagenProductoSegura(p);
    return `<tr>
      <td style="color: var(--text-tertiary);">${escapeHtml(p.codigo || '-')}</td>
      <td style="font-weight: 500;"><span style="display:inline-flex;width:36px;height:36px;align-items:center;justify-content:center;vertical-align:middle;margin-right:8px;border-radius:8px;background:rgba(255,255,255,.05);overflow:hidden;">${imagen ? `<img src="${imagen}" alt="" style="width:100%;height:100%;object-fit:contain">` : `<span aria-hidden="true">${miniaturaProducto(p.nombre)}</span>`}</span>${escapeHtml(p.nombre)}</td>
      <td style="color: var(--text-secondary);">${escapeHtml(p.categoria_nombre || '-')}</td>
      <td>$${Number(p.precio_compra || 0).toFixed(2)}</td>
      <td>$${Number(p.precio_venta || 0).toFixed(2)}</td>
      <td>${iva > 0 ? `<span class="badge badge-info">${iva}%</span>` : '<span style="color: var(--text-tertiary);">0%</span>'}</td>
      <td style="color: var(--success); font-weight: 600;">$${precioVentaFinal(p).toFixed(2)}</td>
      <td>${Number(p.stock || 0)}</td>
      <td>${Number(p.stock_minimo || 0)}</td>
      <td>${stockBadge}</td>
      <td style="text-align: right; white-space: nowrap;">
        <button class="btn btn-ghost" style="padding: 7px 10px;" onclick="editarProducto(${p.id})" title="Editar"><i class="ri-edit-line"></i></button>
        <button class="btn btn-ghost" style="padding: 7px 10px; color: var(--danger);" onclick="eliminarProd(${p.id})" title="Eliminar"><i class="ri-delete-bin-line"></i></button>
      </td>
    </tr>`;
  }).join('');
}

async function abrirModalProducto(){
  await cargarCategorias();
  imagenProductoTareaActual = null;
  imagenProductoProcesando = false;
  document.getElementById('modalProdTitle').textContent = 'Nuevo Producto';
  imagenProductoData = '';
  document.getElementById('prodImagenData').value = '';
  document.getElementById('prodImagenEstado').textContent = '';
  mostrarImagenProducto('');
  document.getElementById('prodId').value = '';
  document.getElementById('prodCodigo').value = '';
  document.getElementById('prodNombre').value = '';
  document.getElementById('prodCategoria').value = '';
  document.getElementById('prodCompra').value = '';
  document.getElementById('prodVenta').value = '';
  document.getElementById('prodStock').value = '';
  document.getElementById('prodMin').value = '5';
  document.getElementById('prodVencimiento').value = '';
  document.getElementById('prodVencimiento').required = true;
  document.getElementById('prodVencimientoHint').textContent = 'Obligatoria al crear. Se usará para avisarte cuando el inventario inicial esté próximo a vencer.';
  document.getElementById('modalProducto').classList.add('active');
  setTimeout(()=>document.getElementById('prodNombre').focus(), 60);
}

async function editarProducto(id){
  await cargarCategorias();
  imagenProductoTareaActual = null;
  imagenProductoProcesando = false;
  let p = productos.find(x => Number(x.id) === Number(id));
  if(!p){ await cargarProductos(); p = productos.find(x => Number(x.id) === Number(id)); }
  if(!p) return alert('No se encontró el producto. Actualiza la lista e intenta de nuevo.');
  document.getElementById('modalProdTitle').textContent = 'Editar Producto';
  document.getElementById('prodId').value = p.id;
  document.getElementById('prodCodigo').value = p.codigo || '';
  document.getElementById('prodNombre').value = p.nombre || '';
  document.getElementById('prodCategoria').value = p.categoria_id || '';
  document.getElementById('prodCompra').value = p.precio_compra ?? 0;
  document.getElementById('prodVenta').value = p.precio_venta ?? 0;
  document.getElementById('prodStock').value = p.stock ?? 0;
  document.getElementById('prodMin').value = p.stock_minimo ?? 5;
  document.getElementById('prodVencimiento').value = p.fecha_vencimiento || '';
  document.getElementById('prodVencimiento').required = false;
  document.getElementById('prodVencimientoHint').textContent = 'Al editar, puedes cambiar o dejar sin fecha. Los vencimientos de compras se manejan por lote.';
  imagenProductoData = imagenProductoSegura(p);
  document.getElementById('prodImagenData').value = imagenProductoData;
  document.getElementById('prodImagenEstado').textContent = imagenProductoData ? 'Imagen guardada del producto.' : '';
  mostrarImagenProducto(imagenProductoData);
  document.getElementById('modalProducto').classList.add('active');
  setTimeout(()=>document.getElementById('prodNombre').focus(), 60);
}

async function guardarProducto(){
  const tareaImagen = imagenProductoTareaActual;
  const id = document.getElementById('prodId').value;
  const texto = (el) => document.getElementById(el).value.trim();
  const numero = (el) => {
    const v = document.getElementById(el).value;
    return v === '' ? 0 : Number(v);
  };
  const p = {
    id: id || null,
    codigo: texto('prodCodigo'),
    nombre: texto('prodNombre'),
    categoria_id: document.getElementById('prodCategoria').value || null,
    precio_compra: numero('prodCompra'),
    precio_venta: numero('prodVenta'),
    stock: numero('prodStock'),
    stock_minimo: document.getElementById('prodMin').value === '' ? 5 : numero('prodMin'),
    fecha_vencimiento: document.getElementById('prodVencimiento').value || null,
    imagen: imagenProductoData || document.getElementById('prodImagenData').value || null
  };
  if(!p.nombre) return alert('Escribe el nombre del producto');
  if(!id && !p.fecha_vencimiento) return alert('Selecciona la fecha de vencimiento del producto.');
  if(!Number.isFinite(p.precio_compra) || p.precio_compra < 0) return alert('El precio de compra debe ser un número mayor o igual a 0');
  if(!Number.isFinite(p.precio_venta) || p.precio_venta <= 0) return alert('El precio de venta debe ser mayor a 0');
  if(!Number.isFinite(p.stock) || p.stock < 0) return alert('El stock debe ser un número mayor o igual a 0');
  if(!Number.isFinite(p.stock_minimo) || p.stock_minimo < 0) return alert('El stock mínimo debe ser un número mayor o igual a 0');
  const res = id
    ? await window.api.updateProducto(negocioId, p)
    : await window.api.addProducto(negocioId, p);
  if(!res || !res.success) return alert('No se pudo guardar el producto: ' + ((res && res.error) || 'intente de nuevo'));
  const productoIdGuardado = Number(id || res.id);
  if(productoIdGuardado){
    if(tareaImagen){
      tareaImagen.productoId = productoIdGuardado;
      imagenProductoUltimaVersionPorProducto.set(productoIdGuardado, tareaImagen.version);
      persistirImagenProductoTarea(tareaImagen);
    } else {
      imagenProductoUltimaVersionPorProducto.set(productoIdGuardado, ++imagenProductoVersion);
    }
  }
  imagenProductoTareaActual = null;
  imagenProductoProcesando = false;
  cerrarModal('modalProducto');
  await cargarProductos();
  await cargarCategorias();
}

async function eliminarProd(id){
  const p = productos.find(x => Number(x.id) === Number(id));
  const nombre = p ? p.nombre : 'este producto';
  if(!confirm(`¿Eliminar el producto "${nombre}"? Dejará de aparecer en ventas.`)) return;
  const res = await window.api.deleteProducto(negocioId, id);
  if(!res || !res.success) return alert('No se pudo eliminar el producto: ' + ((res && res.error) || 'intente de nuevo'));
  await cargarProductos();
}

const VENTAS_PAGINA = 300;
let ventasOffset = 0;
let ventasSeq = 0;
async function cargarVentas(){
  ventasOffset = 0;
  await cargarVentasPagina(true);
}
async function cargarMasVentas(){
  await cargarVentasPagina(false);
}
async function cargarVentasPagina(reemplazar){
  const seq = ++ventasSeq;
  const q = document.getElementById('filtroFactura').value.trim();
  const fechaEl = document.getElementById('filtroFecha');
  fechaEl.max = fechaHoyLocal();
  if(fechaEl.value > fechaEl.max) fechaEl.value = fechaEl.max;
  const fecha = fechaEl.value;
  const ventas = await window.api.getVentas(negocioId, {fecha, q, limit: VENTAS_PAGINA, offset: ventasOffset});
  // Si llegó una respuesta vieja (doble clic o cambio de filtro), se descarta.
  if(seq !== ventasSeq) return;
  const tbody = document.getElementById('tablaVentas');
  const wrap = document.getElementById('masVentasWrap');
  if(reemplazar) tbody.innerHTML='';
  if(!ventas.length && reemplazar){
    tbody.innerHTML = '<tr><td colspan="8"><div style="padding: 30px; text-align: center; color: var(--text-tertiary);"><i class="ri-file-list-3-line" style="font-size: 40px; display: block; margin-bottom: 10px; opacity: 0.5;"></i>' + (q ? 'No hay comprobantes con ese criterio' : 'Todavía no hay comprobantes registrados') + '</div></td></tr>';
    if(wrap) wrap.style.display = 'none';
    return;
  }
  ventasOffset += ventas.length;
  if(wrap) wrap.style.display = ventas.length === VENTAS_PAGINA ? '' : 'none';
  ventas.forEach(v=>{
    const tr = document.createElement('tr');
    const tipo = v.tipo_venta === 'mesa'
      ? `<span class="badge badge-warning"><i class="ri-table-line"></i> ${escapeHtml(v.mesa_nombre || 'Mesa')}</span>`
      : '<span class="badge badge-info"><i class="ri-user-line"></i> Particular</span>';
    const marca = v.actualizada_en ? ' <span class="badge badge-warning" title="Comprobante corregido"><i class="ri-edit-line"></i></span>' : '';
    tr.innerHTML = `<td style="font-weight: 600; color: var(--accent);">#${v.id}${marca}</td><td style="color: var(--text-secondary);">${escapeHtml(v.fecha)}</td><td>${escapeHtml(v.cajero||'-')}</td><td>${escapeHtml(v.cliente||'Público General')}</td><td>${tipo}</td><td style="font-weight: 600; color: var(--success);">$${Number(v.total).toFixed(2)}</td><td><span class="badge badge-info"><i class="ri-money-dollar-circle-line"></i> ${escapeHtml(capitalizar(v.tipo_pago || 'efectivo'))}</span></td><td style="text-align: right; white-space: nowrap;"><button class="btn btn-ghost" style="padding: 7px 10px;" title="Ver comprobante" onclick="verFactura(${v.id})"><i class="ri-eye-line"></i></button><button class="btn btn-ghost" style="padding: 7px 10px;" title="Imprimir" onclick="imprimirFactura(${v.id})"><i class="ri-printer-line"></i></button><button class="btn btn-ghost" style="padding: 7px 10px;" title="Guardar PDF" onclick="pdfFactura(${v.id})"><i class="ri-file-pdf-line"></i></button><button class="btn btn-ghost" style="padding: 7px 10px;" title="Devolución / nota de crédito" onclick="abrirModalDevolucion(${v.id})"><i class="ri-arrow-go-back-line"></i></button><button class="btn btn-ghost" style="padding: 7px 10px;" title="Modificar comprobante" onclick="editarFactura(${v.id})"><i class="ri-edit-line"></i></button><button class="btn btn-ghost" style="padding: 7px 10px; color: var(--danger);" title="Eliminar comprobante" onclick="eliminarFacturaRapida(${v.id})"><i class="ri-delete-bin-line"></i></button></td>`;
    const tipoPagoNormalizado = String(v.tipo_pago || '').toLowerCase();
    const pagoFiado = tipoPagoNormalizado.startsWith('fiado');
    if(pagoFiado && !esAdmin){
      tr.querySelectorAll('button[onclick*="editarFactura"], button[onclick*="eliminarFacturaRapida"]').forEach(b => b.style.display = 'none');
    }
    const metodo = tr.querySelector('td:nth-child(7) .badge');
    if(metodo) metodo.textContent = etiquetaTipoPago(v);
    tbody.appendChild(tr);
  });
}

let buscadorFacturasTimer = null;
async function cargarHistorial(){
  await Promise.all([cargarVentas(), cargarDevoluciones()]);
}
let facturaActual = null;
let facturaBorrador = null;
let facturaClave = '';
let claveMaestraAccion = null;

function programarBusquedaFacturas(){
  clearTimeout(buscadorFacturasTimer);
  buscadorFacturasTimer = setTimeout(cargarVentas, 300);
}

function limpiarFiltroFacturas(){
  document.getElementById('filtroFactura').value = '';
  document.getElementById('filtroFecha').value = '';
  cargarVentas();
}

function dineroFactura(n){ return '$' + Number(n || 0).toFixed(2); }

function fiadoSaldoPagado(venta){
  if(!String(venta && venta.tipo_pago || '').toLowerCase().startsWith('fiado')) return false;
  if(/saldo pagado/i.test(String(venta.tipo_pago || ''))) return true;
  const abonado = Number(venta.monto_abonado ?? venta.pagado) || 0;
  return Number(venta.total) > 0 && abonado + 0.009 >= Number(venta.total);
}

function etiquetaTipoPago(venta){
  if(String(venta && venta.tipo_pago || '').toLowerCase().startsWith('fiado')){
    return fiadoSaldoPagado(venta) ? 'Fiado · saldo pagado' : 'Fiado · saldo pendiente';
  }
  return 'Contado · ' + capitalizar(venta && venta.tipo_pago || 'efectivo');
}

async function abrirFactura(id){
  const data = await window.api.facturaObtener(negocioId, id);
  if(!data.success){ alert(data.error || 'No se pudo abrir el comprobante'); return false; }
  facturaActual = data;
  facturaClave = '';
  facturaBorrador = null;
  document.getElementById('facturaTitulo').textContent = 'Comprobante #' + data.venta.id;
  document.getElementById('facturaVista').style.display = 'block';
  document.getElementById('facturaEdicion').style.display = 'none';
  document.getElementById('facturaFooterVista').style.display = 'flex';
  document.getElementById('facturaFooterEdicion').style.display = 'none';
  const protegerEdicionFiado = !esAdmin && String(data.venta && data.venta.tipo_pago || '').toLowerCase().startsWith('fiado');
  document.querySelectorAll('#facturaFooterVista [data-accion-editar-fiado]').forEach(b => b.style.display = protegerEdicionFiado ? 'none' : '');
  renderFacturaVista();
  document.getElementById('modalFactura').classList.add('active');
  return true;
}

function verFactura(id){ abrirFactura(id); }

function renderFacturaVista(){
  const d = facturaActual;
  if(!d) return;
  const v = d.venta || {};
  const esFiado = /fiado/i.test(String(v.tipo_pago || ''));
  const neg = d.negocio || {};
  const suc = d.sucursal || null;
  const emisor = suc ? Object.assign({}, neg, {
    nombre_comercial: suc.nombre || neg.nombre_comercial,
    razon_social: suc.razon_social || neg.razon_social,
    rfc: suc.rfc || neg.rfc,
    direccion: suc.direccion || neg.direccion,
    ciudad: suc.ciudad || neg.ciudad,
    telefono: suc.telefono || neg.telefono,
    whatsapp_contacto: suc.whatsapp || neg.whatsapp_contacto
  }) : neg;
  const comprador = d.comprador || null;
  const items = d.items || [];
  const contacto = [emisor.nombre_comercial, emisor.razon_social, emisor.rfc ? 'NIT ' + emisor.rfc : '', emisor.direccion, emisor.ciudad, emisor.telefono].filter(Boolean).join(' · ');
  const tipo = v.tipo_venta === 'mesa' ? etiquetaMesaComprobante(v.mesa_nombre) : 'Particular';
  const impuestos = new Map();
  let baseGravable = 0;
  let lineasSinImpuestoRegistrado = 0;
  items.forEach((item) => {
    if (item.iva_porcentaje === null || item.iva_porcentaje === undefined || item.iva_porcentaje === '') {
      lineasSinImpuestoRegistrado++;
      return;
    }
    const porcentaje = Math.max(0, Number(item.iva_porcentaje) || 0);
    const importe = Number(item.subtotal) || 0;
    const base = porcentaje ? importe / (1 + porcentaje / 100) : importe;
    const impuesto = importe - base;
    baseGravable += base;
    const nombre = item.iva_nombre || ('IVA ' + porcentaje + '%');
    const clave = porcentaje + '|' + nombre;
    const fila = impuestos.get(clave) || { nombre, porcentaje, impuesto: 0 };
    fila.impuesto += impuesto;
    impuestos.set(clave, fila);
  });
  const filas = items.map((item) => `
    <tr><td style="font-weight: 500;">${escapeHtml(item.nombre)}<small style="display:block;color:var(--text-tertiary);font-weight:400;">Cód. ${escapeHtml(item.codigo_producto || item.producto_id || '-')} · ${escapeHtml(item.categoria_nombre || 'Sin categoría')} · UND · ${item.iva_porcentaje === null || item.iva_porcentaje === undefined ? 'IVA no registrado históricamente' : escapeHtml(item.iva_nombre || ('IVA ' + (Number(item.iva_porcentaje) || 0) + '%'))}</small></td>
    <td style="text-align: center;">${item.cantidad}</td>
    <td style="text-align: right;">${dineroFactura(item.precio_unitario)}</td>
    <td style="text-align: right; font-weight: 600;">${dineroFactura(item.subtotal)}</td></tr>`).join('');
  document.getElementById('facturaVista').innerHTML = `
    <div style="display: flex; justify-content: space-between; gap: 18px; flex-wrap: wrap; border-bottom: 1px dashed var(--border); padding-bottom: 14px; margin-bottom: 14px;">
      <div>
        <div style="font-size: 12px; color: var(--text-tertiary); margin-top: 3px;">${escapeHtml(contacto)}</div>
      </div>
      <div style="text-align: right; font-size: 12px; color: var(--text-secondary); line-height: 1.7;">
        <div><b style="color: var(--text-primary);">Folio #${v.id}</b></div>
        <div>${escapeHtml(v.fecha_local || v.fecha || '')}</div>
        <div>Atendió: ${escapeHtml(v.cajero || '-')}</div>
      </div>
    </div>
    ${v.actualizada_en ? '<div style="display: flex; gap: 8px; align-items: center; background: rgba(245,158,11,0.1); border: 1px solid rgba(245,158,11,0.3); border-radius: 10px; padding: 10px 13px; color: #fbbf24; font-size: 12px; margin-bottom: 14px;"><i class="ri-edit-line"></i><span>Comprobante modificado el ' + escapeHtml(v.actualizada_en) + '</span></div>' : ''}
    <div style="display: flex; gap: 18px; flex-wrap: wrap; font-size: 12px; color: var(--text-secondary); margin-bottom: 14px;">
      <span>Cliente: <b style="color: var(--text-primary);">${escapeHtml((comprador && comprador.nombre) || v.cliente || 'Consumidor final')}</b></span>
      ${comprador && comprador.documento ? `<span>${escapeHtml(comprador.tipo_documento || 'Documento')}: <b style="color:var(--text-primary);">${escapeHtml(comprador.documento)}</b></span>` : ''}
      <span>Tipo: <b style="color: var(--text-primary);">${escapeHtml(tipo)}</b></span>
      <span>Sucursal: <b style="color: var(--text-primary);">${escapeHtml(suc ? suc.nombre : 'Principal')}</b></span>
      ${v.mesero_nombre ? `<span>Mesero: <b style="color: var(--text-primary);">${escapeHtml(v.mesero_nombre)}</b></span>` : ''}
      <span>Pago: <b style="color: var(--text-primary);">${escapeHtml(etiquetaTipoPago(v))}</b></span>
    </div>
    <div class="table-container" style="border: 1px solid var(--border); border-radius: 12px; overflow: hidden;">
      <table class="table" style="font-size: 13px;">
        <thead><tr><th>Producto</th><th style="text-align: center;">Cant.</th><th style="text-align: right;">Precio</th><th style="text-align: right;">Importe</th></tr></thead>
        <tbody>${filas}</tbody>
      </table>
    </div>
    <div style="margin-top: 14px; background: rgba(15,16,38,0.45); border: 1px solid var(--border); border-radius: 12px; padding: 16px 18px; font-size: 13px;">
      <div style="display: flex; justify-content: space-between; color: var(--text-secondary); margin-bottom: 8px;"><span>Base antes de IVA</span><span>${dineroFactura(baseGravable)}</span></div>
      ${Array.from(impuestos.values()).map(i => `<div style="display:flex;justify-content:space-between;color:var(--text-secondary);margin-bottom:8px;"><span>${escapeHtml(i.nombre)} (${i.porcentaje}%)</span><span>${dineroFactura(i.impuesto)}</span></div>`).join('')}
      ${lineasSinImpuestoRegistrado ? `<div style="display:flex;justify-content:space-between;color:var(--warning);margin-bottom:8px;"><span>Impuesto de ventas anteriores</span><span>Sin desglose (${lineasSinImpuestoRegistrado} línea(s))</span></div>` : ''}
      <div style="display: flex; justify-content: space-between; color: var(--text-secondary); margin-bottom: 8px;"><span>Descuento</span><span>${dineroFactura(v.descuento)}</span></div>
      ${Number(v.propina) > 0.009 ? `<div style="display: flex; justify-content: space-between; color: var(--text-secondary); margin-bottom: 8px;"><span>Servicio</span><span>${dineroFactura(v.propina)}</span></div>` : ''}
      <div style="display: flex; justify-content: space-between; font-size: 17px; font-weight: 700; border-top: 1px solid var(--border); padding-top: 10px;"><span>TOTAL PAGADO</span><span style="color: var(--success);">${dineroFactura(v.total)}</span></div>
      ${esFiado ? `<div style="display: flex; justify-content: space-between; color: var(--text-secondary); margin-top: 8px;"><span>Abonado</span><span>${dineroFactura(v.monto_abonado)}</span></div><div style="display: flex; justify-content: space-between; color: var(--text-secondary); margin-top: 6px;"><span>Saldo pendiente</span><span>${dineroFactura(Math.max(0, (Number(v.total) || 0) - (Number(v.monto_abonado) || 0)))}</span></div>` : `
      <div style="display: flex; justify-content: space-between; color: var(--text-secondary); margin-top: 8px;"><span>Paga con</span><span>${dineroFactura(v.pago_con)}</span></div>
      <div style="display: flex; justify-content: space-between; color: var(--text-secondary); margin-top: 6px;"><span>Cambio</span><span>${dineroFactura(v.cambio)}</span></div>`}
    </div>
    <div class="notice" style="margin-top:12px;"><i class="ri-information-line"></i><span>Recibo interno de venta: se conserva en este sistema y no se transmite a la DIAN. No reemplaza una factura o documento equivalente electrónico validado.</span></div>
    <div style="margin-top: 12px; font-size: 12px; color: var(--text-tertiary); display: flex; gap: 8px; align-items: center;">
      <i class="${d.puede_sin_clave ? 'ri-shield-check-line' : 'ri-lock-line'}"></i>
      <span>${d.puede_sin_clave ? 'Puedes modificar o eliminar este comprobante directamente.' : (d.configurada ? 'Para modificar o eliminar se pedirá la contraseña maestra del negocio.' : 'No hay contraseña maestra configurada: solo el dueño puede modificar o eliminar comprobantes.')}</span>
    </div>`;
}

function stockDisponibleFactura(productoId, cantidadOriginal){
  const producto = (productos || []).find((p) => Number(p.id) === Number(productoId));
  const stock = producto ? Number(producto.stock) || 0 : 0;
  return stock + (Number(cantidadOriginal) || 0);
}

function iniciarEdicionFactura(){
  const d = facturaActual;
  if(!d) return;
  facturaBorrador = {
    cliente: d.venta.cliente || 'Público General',
    descuento: Number(d.venta.descuento) || 0,
    items: (d.items || []).map((item) => ({
      producto_id: item.producto_id,
      nombre: item.nombre,
      cantidad: Number(item.cantidad) || 0,
      original: Number(item.cantidad) || 0,
      precio: Number(item.precio_unitario) || 0,
      disponible: stockDisponibleFactura(item.producto_id, item.cantidad)
    }))
  };
  document.getElementById('facturaCliente').value = facturaBorrador.cliente;
  document.getElementById('facturaTipo').value = d.venta.tipo_venta === 'mesa'
    ? etiquetaMesaComprobante(d.venta.mesa_nombre)
    : 'Particular';
  llenarSelectProductosFactura();
  renderFacturaEdicion();
  document.getElementById('facturaVista').style.display = 'none';
  document.getElementById('facturaEdicion').style.display = 'block';
  document.getElementById('facturaFooterVista').style.display = 'none';
  document.getElementById('facturaFooterEdicion').style.display = 'flex';
}

function cancelarEdicionFactura(){
  facturaBorrador = null;
  document.getElementById('facturaVista').style.display = 'block';
  document.getElementById('facturaEdicion').style.display = 'none';
  document.getElementById('facturaFooterVista').style.display = 'flex';
  document.getElementById('facturaFooterEdicion').style.display = 'none';
}

function llenarSelectProductosFactura(){
  const sel = document.getElementById('facturaAddProducto');
  const activos = (productos || []).filter((p) => Number(p.activo) !== 0);
  sel.innerHTML = activos.length
    ? activos.map((p) => `<option value="${p.id}">${escapeHtml(p.nombre)} · $${precioVentaFinal(p).toFixed(2)} (stock ${p.stock})</option>`).join('')
    : '<option value="">No hay productos disponibles</option>';
}

function renderFacturaEdicion(){
  if(!facturaBorrador) return;
  const tbody = document.getElementById('facturaItems');
  tbody.innerHTML = facturaBorrador.items.map((item, idx) => `
    <tr>
      <td style="font-weight: 500;">${escapeHtml(item.nombre)}<div style="font-size: 11px; color: var(--text-tertiary); margin-top: 2px;">${item.producto_id ? 'Disponible: ' + item.disponible : 'Producto ya no existe en el catálogo'}</div></td>
      <td style="text-align: center;">
        <div class="qty-control" style="display: inline-flex;">
          <button class="qty-btn" onclick="cambiarCantidadFactura(${idx}, -1)"><i class="ri-subtract-line"></i></button>
          <span class="qty-value">${item.cantidad}</span>
          <button class="qty-btn" onclick="cambiarCantidadFactura(${idx}, 1)"><i class="ri-add-line"></i></button>
        </div>
      </td>
      <td style="text-align: right;">${dineroFactura(item.precio)}</td>
      <td style="text-align: right; font-weight: 600;">${dineroFactura(item.precio * item.cantidad)}</td>
      <td style="text-align: right;"><button class="btn btn-ghost" style="padding: 7px 10px; color: var(--danger);" title="Quitar del comprobante" onclick="quitarItemFactura(${idx})"><i class="ri-delete-bin-line"></i></button></td>
    </tr>`).join('');

  const subtotal = facturaBorrador.items.reduce((acc, item) => acc + item.precio * item.cantidad, 0);
  const descuento = Math.min(facturaBorrador.descuento || 0, subtotal);
  const venta = (facturaActual && facturaActual.venta) || {};
  const esFiado = /fiado/i.test(String(venta.tipo_pago || ''));
  const servicio = servicioRecalculadoFactura(subtotal, descuento, venta.pago_con, venta.tipo_pago);
  const total = Math.round((Math.max(0, subtotal - descuento) + servicio) * 100) / 100;
  const excedePago = !esFiado && (Number(venta.pago_con) || 0) < total;
  document.getElementById('facturaTotales').innerHTML = `
    <div style="display: flex; justify-content: space-between; color: var(--text-secondary); margin-bottom: 8px;"><span>Subtotal</span><span>${dineroFactura(subtotal)}</span></div>
    <div style="display: flex; justify-content: space-between; color: var(--text-secondary); margin-bottom: 8px;"><span>Descuento</span><span>${dineroFactura(descuento)}</span></div>
    ${servicio > 0 ? `<div style="display: flex; justify-content: space-between; color: var(--text-secondary); margin-bottom: 8px;"><span>Servicio</span><span>${dineroFactura(servicio)}</span></div>` : ''}
    <div style="display: flex; justify-content: space-between; font-size: 17px; font-weight: 700;"><span>Nuevo total</span><span style="color: var(--success);">${dineroFactura(total)}</span></div>
    ${excedePago ? '<div style="color: var(--danger); font-size: 12px; margin-top: 8px;">El nuevo total supera el pago registrado. Anula la venta y vuelve a cobrarla.</div>' : ''}`;
}

function cambiarCantidadFactura(idx, delta){
  if(!facturaBorrador) return;
  const item = facturaBorrador.items[idx];
  if(!item) return;
  const nueva = item.cantidad + delta;
  if(nueva < 1) return;
  if(delta > 0 && item.producto_id && nueva > item.disponible){
    return alert('Stock insuficiente para ' + item.nombre + '. Disponible: ' + item.disponible + '.');
  }
  item.cantidad = nueva;
  renderFacturaEdicion();
}

function quitarItemFactura(idx){
  if(!facturaBorrador) return;
  if(facturaBorrador.items.length <= 1){
    return alert('El comprobante debe conservar al menos un producto. Si deseas anularla, usa Eliminar comprobante.');
  }
  facturaBorrador.items.splice(idx, 1);
  renderFacturaEdicion();
}

function agregarProductoFactura(){
  if(!facturaBorrador) return;
  const productoId = Number(document.getElementById('facturaAddProducto').value);
  const cantidad = Math.floor(Number(document.getElementById('facturaAddCantidad').value));
  if(!productoId) return alert('Selecciona un producto');
  if(!Number.isFinite(cantidad) || cantidad < 1) return alert('La cantidad debe ser mayor a cero');
  const producto = (productos || []).find((p) => Number(p.id) === productoId);
  if(!producto) return alert('El producto ya no está disponible');

  const existente = facturaBorrador.items.find((item) => Number(item.producto_id) === productoId);
  if(existente){
    const nueva = existente.cantidad + cantidad;
    if(nueva > existente.disponible){
      return alert('Stock insuficiente para ' + existente.nombre + '. Disponible: ' + existente.disponible + '.');
    }
    existente.cantidad = nueva;
  } else {
    if(cantidad > Number(producto.stock)){
      return alert('Stock insuficiente para ' + producto.nombre + '. Disponible: ' + producto.stock + '.');
    }
    facturaBorrador.items.push({
      producto_id: producto.id,
      nombre: producto.nombre,
      cantidad,
      original: 0,
      precio: precioVentaFinal(producto),
      disponible: Number(producto.stock) || 0
    });
  }
  document.getElementById('facturaAddCantidad').value = '1';
  renderFacturaEdicion();
}

async function editarFactura(id){
  if(!facturaActual || Number(facturaActual.venta.id) !== Number(id)){
    const abierta = await abrirFactura(id);
    if(!abierta) return;
  }
  editarFacturaActual();
}

function editarFacturaActual(){
  if(!facturaActual) return;
  if(facturaActual.puede_sin_clave){
    iniciarEdicionFactura();
    return;
  }
  if(!facturaActual.configurada){
    return alert('El administrador del negocio todavía no ha configurado la contraseña maestra para comprobantes.');
  }
  pedirClaveMaestra(
    'Modificar comprobante',
    'Escribe la contraseña maestra del negocio para modificar el comprobante #' + facturaActual.venta.id + '.',
    (password) => {
      facturaClave = password;
      iniciarEdicionFactura();
    }
  );
}

async function guardarFacturaEditada(){
  if(!facturaActual || !facturaBorrador) return;
  if(!facturaBorrador.items.length) return alert('El comprobante debe conservar al menos un producto');
  const payload = {
    cliente: document.getElementById('facturaCliente').value.trim(),
    password_maestra: facturaClave || undefined,
    items: facturaBorrador.items.map((item) => ({ producto_id: item.producto_id, cantidad: item.cantidad }))
  };
  const res = await window.api.facturaActualizar(negocioId, facturaActual.venta.id, payload);
  if(!res.success){
    alert(res.error || 'No se pudo guardar el comprobante');
    return;
  }
  alert('Comprobante #' + facturaActual.venta.id + ' actualizado.\n\nNuevo total: ' + dineroFactura(res.total) + '\nLos productos se ajustaron en el inventario.');
  cerrarModal('modalFactura');
  refrescarDespuesFactura();
}

function eliminarFacturaRapida(id){
  abrirFactura(id).then((abierta) => {
    if(abierta) eliminarFacturaActual();
  });
}

function eliminarFacturaActual(){
  if(!facturaActual) return;
  const id = facturaActual.venta.id;
  if(facturaActual.puede_sin_clave){
    confirmarEliminarFactura(id, '');
    return;
  }
  if(!facturaActual.configurada){
    return alert('El administrador del negocio todavía no ha configurado la contraseña maestra para comprobantes.');
  }
  pedirClaveMaestra(
    'Eliminar comprobante',
    'Escribe la contraseña maestra del negocio para eliminar el comprobante #' + id + '. Todos los productos volverán al inventario.',
    (password) => confirmarEliminarFactura(id, password)
  );
}

async function confirmarEliminarFactura(id, password){
  if(!confirm('¿Eliminar el comprobante #' + id + '?\n\nTodos los productos volverán al inventario y el comprobante desaparecerá del sistema.')) return;
  const res = await window.api.facturaEliminar(negocioId, id, { password_maestra: password || undefined });
  if(!res.success){
    alert(res.error || 'No se pudo eliminar el comprobante');
    return;
  }
  alert('Comprobante #' + id + ' eliminado. Los productos volvieron al inventario.');
  cerrarModal('modalFactura');
  refrescarDespuesFactura();
}

async function imprimirFactura(id){
  const res = await window.api.facturaImprimir(negocioId, id);
  if(!res.success) alert(res.error || 'No se pudo abrir la impresión');
}

async function pdfFactura(id){
  const res = await window.api.facturaPdf(negocioId, id);
  if(res.success) alert('Copia guardada en PDF:\n' + res.path);
  else if(!res.canceled) alert(res.error || 'No se pudo generar el PDF');
}

function imprimirFacturaActual(){ if(facturaActual) imprimirFactura(facturaActual.venta.id); }
function pdfFacturaActual(){ if(facturaActual) pdfFactura(facturaActual.venta.id); }

function refrescarDespuesFactura(){
  cargarProductos();
  cargarReportes();
  cargarVentas();
  cargarNotificaciones();
  cargarCaja();
  cargarClientes();
  cargarClientesCobro();
  if(tipoVenta === 'mesa') cargarMesasVenta();
}

function pedirClaveMaestra(titulo, texto, accion){
  claveMaestraAccion = accion;
  document.getElementById('claveMaestraTitulo').textContent = titulo;
  document.getElementById('claveMaestraTexto').textContent = texto;
  document.getElementById('claveMaestraInput').value = '';
  document.getElementById('claveMaestraError').style.display = 'none';
  document.getElementById('modalClaveMaestra').classList.add('active');
  setTimeout(() => document.getElementById('claveMaestraInput').focus(), 80);
}

async function confirmarClaveMaestra(){
  const input = document.getElementById('claveMaestraInput');
  const error = document.getElementById('claveMaestraError');
  const password = input.value;
  if(!password){ error.textContent = 'Escribe la contraseña maestra.'; error.style.display = 'block'; return; }
  const res = await window.api.facturaVerificarClave(negocioId, password);
  if(!res.success){
    error.textContent = res.error || 'Contraseña maestra incorrecta.';
    error.style.display = 'block';
    input.select();
    return;
  }
  const accion = claveMaestraAccion;
  claveMaestraAccion = null;
  cerrarModal('modalClaveMaestra');
  if(accion) accion(password);
}

function toggleClaveMaestraVisibilidad(inputId, btn){
  const input = document.getElementById(inputId);
  if(!input || !btn) return;
  const visible = input.type === 'password';
  input.type = visible ? 'text' : 'password';
  btn.innerHTML = visible ? '<i class="ri-eye-line"></i>' : '<i class="ri-eye-off-line"></i>';
  btn.title = visible ? 'Ocultar contraseña maestra' : 'Ver contraseña maestra';
  btn.setAttribute('aria-label', btn.title);
}

async function cargarClaveMaestra(){
  const badge = document.getElementById('claveMaestraBadge');
  if(!badge) return;
  try {
    const st = await window.api.passwordMaestraEstado(negocioId);
    const configurada = !!(st.success && st.configurada);
    const actual = document.getElementById('claveMaestraActual');
    if(actual){
      actual.value = configurada ? String(st.password || '') : '';
      actual.placeholder = configurada ? (st.password ? '' : 'Configurada; vuelve a guardarla para recuperarla') : 'Sin configurar';
    }
    badge.className = 'badge ' + (configurada ? 'badge-success' : 'badge-warning');
    badge.innerHTML = configurada
      ? '<i class="ri-lock-line"></i> Configurada'
      : '<i class="ri-lock-unlock-line"></i> Sin configurar';
    const cont = document.getElementById('claveMaestraEstado');
    if(cont){
      cont.style.background = configurada ? 'rgba(16,185,129,0.08)' : 'rgba(245,158,11,0.08)';
      cont.style.borderColor = configurada ? 'rgba(16,185,129,0.25)' : 'rgba(245,158,11,0.25)';
      cont.innerHTML = configurada
        ? '<i class="ri-shield-check-line" style="color: #34d399;"></i><span style="color: #34d399;">Protegida. Los cajeros deberán escribirla para modificar o eliminar comprobantes.</span>'
        : '<i class="ri-error-warning-line"></i><span>Sin contraseña maestra, solo el dueño puede modificar o eliminar comprobantes.</span>';
    }
  } catch (e) {}
}

async function guardarClaveMaestra(){
  const nueva = document.getElementById('claveMaestraNueva').value;
  const repetida = document.getElementById('claveMaestraNueva2').value;
  if(nueva.length < 8) return alert('La contraseña maestra debe tener al menos 8 caracteres');
  if(nueva !== repetida) return alert('Las contraseñas no coinciden');
  const payload = { negocioId, password: nueva };
  if(user.rol === 'admin' && user.id) payload.usuarioId = user.id;
  const res = await window.api.passwordMaestraCambiar(payload);
  if(!res.success) return alert(res.error || 'No se pudo guardar la contraseña maestra');
  document.getElementById('claveMaestraNueva').value = '';
  document.getElementById('claveMaestraNueva2').value = '';
  await cargarClaveMaestra();
  alert('Contraseña maestra guardada. Se sincronizará con la nube.');
}

async function quitarClaveMaestra(){
  if(!confirm('¿Quitar la contraseña maestra?\n\nLos cajeros ya no podrán modificar ni eliminar comprobantes hasta que configures una nueva.')) return;
  const payload = { negocioId, quitar: true };
  if(user.rol === 'admin' && user.id) payload.usuarioId = user.id;
  const res = await window.api.passwordMaestraCambiar(payload);
  if(!res.success) return alert(res.error || 'No se pudo quitar la contraseña maestra');
  await cargarClaveMaestra();
  alert('Contraseña maestra eliminada.');
}

function cerrarModal(id){ document.getElementById(id).classList.remove('active'); }

function normalizarBusqueda(texto){
  return String(texto || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

function puntajeBusqueda(texto, consulta){
  const t = normalizarBusqueda(texto);
  const q = normalizarBusqueda(consulta);
  if(!q) return 1;
  if(t === q) return 1000;
  if(t.startsWith(q)) return 800 - t.length;
  const incluye = t.indexOf(q);
  if(incluye !== -1) return 600 - incluye;
  let indice = 0;
  let puntaje = 0;
  for(const caracter of q){
    const pos = t.indexOf(caracter, indice);
    if(pos === -1) return -1;
    puntaje += 10 - Math.min(9, pos - indice);
    indice = pos + 1;
  }
  return puntaje;
}

document.getElementById('buscarProducto').addEventListener('input', e=>{
  const consulta = e.target.value.trim();
  const grid = document.getElementById('productosGrid');
  grid.innerHTML='';
  let lista = productos;
  if(consulta){
    lista = productos
      .map(p => {
        const porNombre = puntajeBusqueda(p.nombre, consulta);
        const porCodigo = puntajeBusqueda(p.codigo || '', consulta);
        const puntaje = Math.max(porNombre, porCodigo > 0 ? porCodigo + 50 : -1);
        return { p, puntaje };
      })
      .filter(x => x.puntaje >= 0)
      .sort((a, b) => b.puntaje - a.puntaje)
      .map(x => x.p);
  }
  lista.forEach(p=>{
    const div = document.createElement('div');
    div.className='product-card';
    div.dataset.productId = p.id;
    const imagen = imagenProductoSegura(p);
    div.innerHTML = `<div class="product-info"><div class="product-name">${escapeHtml(p.nombre)}</div><div class="product-price">$${precioVentaFinal(p).toFixed(2)}</div><div class="product-stock"><i class="ri-stack-line"></i> Stock: ${Number(p.stock)}</div></div><div class="product-thumb">${imagen ? `<img src="${imagen}" alt="${escapeHtml(p.nombre)}">` : miniaturaProducto(p.nombre)}</div>`;
    div.onclick = ()=>agregarCarrito(p);
    grid.appendChild(div);
  });
  actualizarStocksEnVivo();
});

document.addEventListener && document.addEventListener('click', (e) => {
  const panel = document.getElementById('notificationPanel');
  const btn = document.getElementById('notificationBtn');
  if(panel && panel.classList.contains('active') && !panel.contains(e.target) && !btn.contains(e.target)){
    cerrarNotificaciones();
  }
});

document.addEventListener && document.addEventListener('keydown', (e) => {
  if(e.key === 'Escape'){
    cerrarNotificaciones();
    // Cierra cualquier modal abierto (antes solo una lista fija de 11 de 24).
    // La actualización obligatoria no se puede cerrar.
    document.querySelectorAll('.modal.active').forEach(el => {
      if(el.id === 'modalUpdateRequired') return;
      el.classList.remove('active');
    });
    return;
  }
  const activo = document.activeElement;
  const enCampo = activo && (activo.tagName === 'INPUT' || activo.tagName === 'TEXTAREA' || activo.tagName === 'SELECT' || activo.isContentEditable);
  if(e.key === 'Enter' && activo && activo.id === 'cobroPaga'){
    const modalCobro = document.getElementById('modalCobro');
    if(modalCobro && modalCobro.classList.contains('active')){
      e.preventDefault();
      finalizarVenta();
      return;
    }
  }
  if(e.key === 'F1'){
    e.preventDefault();
    const ayuda = document.getElementById('modalAtajos');
    if(ayuda) ayuda.classList.toggle('active');
    return;
  }
  // Las teclas de función no escriben texto: funcionan aunque el cursor esté en un campo.
  if(/^F\d{1,2}$/.test(e.key)){
    if(document.querySelector('.modal.active')) return;
    switch(e.key){
      case 'F2':
        e.preventDefault();
        if(puedeVerVista('venta')){ activarVista('venta'); abrirCobro(); }
        break;
      case 'F3': {
        e.preventDefault();
        if(puedeVerVista('venta')){
          activarVista('venta');
          const buscador = document.getElementById('buscarProducto');
          if(buscador){ buscador.focus(); buscador.select(); }
        }
        break;
      }
      case 'F4':
        e.preventDefault();
        if(puedeVerVista('venta')){ activarVista('venta'); const fiado = document.getElementById('modeFiado'); if(fiado) fiado.click(); }
        break;
      case 'F6':
        e.preventDefault();
        nuevaVentaPOS();
        break;
      case 'F7':
        e.preventDefault();
        if(puedeVerVista('caja')){ activarVista('caja'); if(!cajaActual) abrirModalCaja(); }
        break;
      case 'F9':
        e.preventDefault();
        if(puedeVerVista('historial')) activarVista('historial');
        break;
    }
  }
});

// ==================== CAJA ====================
async function cargarCaja(){
  if(!puedeVerVista('caja') && !puedeVerVista('venta')) return false;
  const seq = ++cajaCargaSeq;
  let estado = null;
  for(let intento = 0; intento < 3; intento++){
    try { estado = await window.api.cajaEstado(negocioId); }
    catch (e) { estado = null; }
    if(estado && estado.success !== false) break;
    if(intento < 2) await new Promise(r => setTimeout(r, 400 * (intento + 1)));
  }
  if(seq !== cajaCargaSeq) return false;
  if(!estado || estado.success === false) return false;
  cajaActual = estado.abierta ? estado.caja : null;
  const cont = document.getElementById('cajaResumen');
  if(cont){
    if(esVistaRoot){
      cont.innerHTML = '<div style="padding:24px;text-align:center;color:var(--text-secondary);"><i class="ri-shield-star-line" style="font-size:38px;display:block;margin-bottom:10px;opacity:.5;"></i>La caja la gestionan los usuarios del negocio. ROOT solo supervisa y no necesita abrir ni cerrar turnos.</div>';
      document.getElementById('cajaAcciones').innerHTML = '';
    } else if(estado.abierta){
      const t = estado.totales || {};
      cont.innerHTML = `
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px;">
          ${tarjetaCaja('Base inicial', t.base, 'var(--text-primary)')}
          ${tarjetaCaja('Ventas del turno', t.totalVentas, 'var(--accent)', (t.cantidadVentas || 0) + ' venta(s)')}
          ${tarjetaCaja('Ventas en efectivo', t.efectivoVentas, 'var(--success)')}
          ${tarjetaCaja('Devoluciones', t.devolucionesEfectivo, 'var(--danger)')}
          ${tarjetaCaja('Ingresos', t.ingresos, 'var(--info)')}
          ${tarjetaCaja('Retiros', t.retiros, 'var(--warning)')}
          ${tarjetaCaja('Efectivo esperado', t.esperado, 'var(--success)', 'En caja física')}
        </div>
        <div style="margin-top:16px;font-size:12.5px;color:var(--text-secondary);display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
          <i class="ri-user-line"></i> Turno abierto por <b>${escapeHtml(estado.caja.usuario_nombre || '')}</b>
          <span style="opacity:.6;">·</span> ${escapeHtml(fechaBonita(estado.caja.apertura_en))}
        </div>`;
      document.getElementById('cajaAcciones').innerHTML = `
        <button class="btn btn-ghost" onclick="abrirModalMovimiento('INGRESO')"><i class="ri-add-circle-line"></i> Ingreso</button>
        <button class="btn btn-ghost" onclick="abrirModalMovimiento('RETIRO')"><i class="ri-indeterminate-circle-line"></i> Retiro</button>
        <button class="btn btn-danger" onclick="abrirModalCerrarCaja()"><i class="ri-lock-line"></i> Cerrar caja</button>`;
    } else {
      cont.innerHTML = '<div style="padding:24px;text-align:center;color:var(--text-secondary);"><i class="ri-lock-2-line" style="font-size:38px;display:block;margin-bottom:10px;opacity:.5;"></i>No hay una caja abierta en este negocio. Abre un turno con la base inicial en efectivo para empezar a cobrar.</div>';
      document.getElementById('cajaAcciones').innerHTML = '<button class="btn btn-success" onclick="abrirModalCaja()"><i class="ri-lock-unlock-line"></i> Abrir caja</button>';
    }
  }
  const mov = document.getElementById('tablaCajaMov');
  if(mov){
    const filas = estado.movimientos || [];
    mov.innerHTML = filas.length ? filas.map(m => `<tr>
      <td style="color:var(--text-secondary);font-size:12px;">${escapeHtml(fechaBonita(m.creado_en))}</td>
      <td><span class="badge ${m.tipo === 'INGRESO' ? 'badge-success' : 'badge-warning'}"><i class="${m.tipo === 'INGRESO' ? 'ri-arrow-down-line' : 'ri-arrow-up-line'}"></i> ${escapeHtml(m.tipo)}</span></td>
      <td style="font-weight:600;">$${Number(m.monto||0).toFixed(2)}</td>
      <td>${escapeHtml(m.motivo || '-')}</td>
      <td style="color:var(--text-secondary);font-size:12px;">${escapeHtml(m.usuario_nombre || '-')}</td>
    </tr>`).join('') : '<tr><td colspan="5"><div style="padding:22px;text-align:center;color:var(--text-tertiary);">Sin movimientos en este turno</div></td></tr>';
  }
  const hist = document.getElementById('tablaCajaHistorial');
  if(hist){
    const filas = estado.historial || [];
    hist.innerHTML = filas.length ? filas.map(c => {
      const dif = Number(c.diferencia || 0);
      const tono = Math.abs(dif) < 0.01 ? 'badge-success' : (dif > 0 ? 'badge-info' : 'badge-danger');
      return `<tr>
        <td>${escapeHtml(fechaBonita(c.apertura_en))}</td>
        <td>${escapeHtml(c.cierre_en ? fechaBonita(c.cierre_en) : '—')}</td>
        <td>${escapeHtml(c.usuario_nombre || '-')}</td>
        <td>$${Number(c.base_inicial||0).toFixed(2)}</td>
        <td>$${Number(c.total_ventas||0).toFixed(2)} <span style="color:var(--text-tertiary);font-size:11px;">(${Number(c.cantidad_ventas||0)})</span></td>
        <td>$${Number(c.efectivo_esperado||0).toFixed(2)}</td>
        <td>$${Number(c.efectivo_contado||0).toFixed(2)}</td>
        <td><span class="badge ${tono}">${dif >= 0 ? '+' : ''}$${dif.toFixed(2)}</span></td>
      </tr>`;
    }).join('') : '<tr><td colspan="8"><div style="padding:22px;text-align:center;color:var(--text-tertiary);">Todavía no hay cierres registrados</div></td></tr>';
  }
  return true;
}

function tarjetaCaja(etiqueta, valor, color, extra){
  return `<div style="background:var(--surface);border:1px solid var(--border);border-radius:12px;padding:14px 16px;">
    <div style="font-size:11px;text-transform:uppercase;letter-spacing:.4px;color:var(--text-tertiary);margin-bottom:6px;">${escapeHtml(etiqueta)}</div>
    <div style="font-size:22px;font-weight:700;color:${color};">$${Number(valor||0).toFixed(2)}</div>
    ${extra ? `<div style="font-size:11px;color:var(--text-tertiary);margin-top:3px;">${escapeHtml(extra)}</div>` : ''}
  </div>`;
}

function fechaBonita(valor){
  if(!valor) return '—';
  const texto = String(valor).includes('T') ? valor : String(valor).replace(' ', 'T');
  const d = new Date(texto);
  return isNaN(d.getTime()) ? String(valor) : d.toLocaleString('es-ES', { day:'2-digit', month:'2-digit', year:'numeric', hour:'2-digit', minute:'2-digit' });
}

function abrirModalCaja(){
  const baseInput = document.getElementById('cajaBase');
  baseInput.disabled = false;
  baseInput.readOnly = false;
  baseInput.removeAttribute('disabled');
  baseInput.removeAttribute('readonly');
  baseInput.value = '';
  document.getElementById('cajaClaveMaestraAbrir').value = '';
  const modal = document.getElementById('modalCajaAbrir');
  modal.classList.add('active');
  requestAnimationFrame(() => baseInput.focus());
  setTimeout(()=>baseInput.focus(), 100);
}

async function guardarAbrirCaja(){
  if(cajaGuardando) return;
  const textoBase = document.getElementById('cajaBase').value.trim().replace(/\s/g, '').replace(',', '.');
  if(!textoBase){ alert('Escribe la base inicial en efectivo.'); document.getElementById('cajaBase').focus(); return; }
  const base = Number(textoBase);
  if(!Number.isFinite(base) || base < 0){ alert('Escribe una base inicial válida'); return; }
  const passwordMaestra = document.getElementById('cajaClaveMaestraAbrir').value;
  if(!esVistaRoot && !passwordMaestra){ alert('Escribe la contraseña secreta del administrador para abrir la caja.'); document.getElementById('cajaClaveMaestraAbrir').focus(); return; }
  cajaGuardando = true;
  try {
    const res = await window.api.abrirCaja(negocioId, { base_inicial: base, password_maestra: passwordMaestra });
    if(!res.success){
      document.getElementById('cajaClaveMaestraAbrir').value = '';
      if(/ya hay una caja abierta/i.test(res.error || '')){
        cerrarModal('modalCajaAbrir');
        await cargarCaja();
      } else {
        document.getElementById('cajaClaveMaestraAbrir').focus();
      }
      alert(res.error || 'No se pudo abrir la caja');
      return;
    }
    document.getElementById('cajaClaveMaestraAbrir').value = '';
    cerrarModal('modalCajaAbrir');
    await cargarCaja();
    alert('Caja abierta. Ya puedes registrar ventas.');
  } catch (e) {
    await cargarCaja();
    alert('No se pudo abrir la caja: ' + (e && e.message ? e.message : 'error inesperado'));
  } finally {
    cajaGuardando = false;
  }
}

async function abrirModalCerrarCaja(){
  if(cajaGuardando) return;
  if(!cajaActual){
    await cargarCaja();
    if(!cajaActual){ alert('No hay una caja abierta'); return; }
  }
  let estado = null;
  try { estado = await window.api.cajaEstado(negocioId); }
  catch (e) { estado = null; }
  if(!estado || estado.success === false || !estado.abierta){
    await cargarCaja();
    alert('No se pudo cargar la información de la caja. Intenta de nuevo.');
    return;
  }
  cajaActual = estado.caja;
  const t = estado.totales || {};
  document.getElementById('cajaCerrarResumen').innerHTML = `
    <div style="display:flex;justify-content:space-between;padding:5px 0;"><span>Base inicial</span><b>$${Number(t.base||0).toFixed(2)}</b></div>
    <div style="display:flex;justify-content:space-between;padding:5px 0;"><span>Ventas en efectivo</span><b>$${Number(t.efectivoVentas||0).toFixed(2)}</b></div>
    <div style="display:flex;justify-content:space-between;padding:5px 0;"><span>Ingresos</span><b>$${Number(t.ingresos||0).toFixed(2)}</b></div>
    <div style="display:flex;justify-content:space-between;padding:5px 0;"><span>Retiros</span><b>- $${Number(t.retiros||0).toFixed(2)}</b></div>
    <div style="display:flex;justify-content:space-between;padding:8px 0 0;margin-top:6px;border-top:1px dashed var(--border);font-size:15px;"><span>Esperado en caja</span><b style="color:var(--success);">$${Number(t.esperado||0).toFixed(2)}</b></div>`;
  document.getElementById('cajaContado').value = Number(t.esperado||0).toFixed(2);
  document.getElementById('cajaNotas').value = '';
  document.getElementById('cajaClaveMaestra').value = '';
  document.getElementById('modalCajaCerrar').classList.add('active');
  setTimeout(()=>document.getElementById('cajaClaveMaestra').focus(), 60);
}

async function guardarCerrarCaja(){
  if(cajaGuardando) return;
  const contado = parseFloat(document.getElementById('cajaContado').value);
  if(!Number.isFinite(contado) || contado < 0){ alert('Escribe el efectivo contado'); return; }
  const passwordMaestra = document.getElementById('cajaClaveMaestra').value;
  if(!esVistaRoot && !passwordMaestra){ alert('Escribe la contraseña maestra del administrador para cerrar la caja.'); document.getElementById('cajaClaveMaestra').focus(); return; }
  cajaGuardando = true;
  try {
    const res = await window.api.cerrarCaja(negocioId, {
      caja_id: cajaActual ? cajaActual.id : null,
      efectivo_contado: contado,
      notas: document.getElementById('cajaNotas').value,
      password_maestra: passwordMaestra
    });
    if(!res.success){
      document.getElementById('cajaClaveMaestra').value = '';
      if(/no se encontró una caja abierta/i.test(res.error || '')){
        cerrarModal('modalCajaCerrar');
        await cargarCaja();
      } else {
        document.getElementById('cajaClaveMaestra').focus();
      }
      alert(res.error || 'No se pudo cerrar la caja');
      return;
    }
    document.getElementById('cajaClaveMaestra').value = '';
    cerrarModal('modalCajaCerrar');
    await cargarCaja();
    const dif = Number(res.diferencia || 0);
    alert('Caja cerrada.\nEsperado: $' + Number(res.totales.esperado).toFixed(2) + '\nContado: $' + contado.toFixed(2) + '\nDiferencia: ' + (dif >= 0 ? '+' : '') + '$' + dif.toFixed(2));
  } catch (e) {
    await cargarCaja();
    alert('No se pudo cerrar la caja: ' + (e && e.message ? e.message : 'error inesperado'));
  } finally {
    cajaGuardando = false;
  }
}

function abrirModalMovimiento(tipo){
  if(!cajaActual){ alert('Abre la caja primero'); return; }
  document.getElementById('cajaMovTipo').value = tipo;
  document.getElementById('cajaMovTitle').textContent = tipo === 'INGRESO' ? 'Ingreso de efectivo' : 'Retiro de efectivo';
  document.getElementById('cajaMovMonto').value = '';
  document.getElementById('cajaMovMotivo').value = '';
  document.getElementById('cajaMovClaveMaestra').value = '';
  document.getElementById('modalCajaMov').classList.add('active');
  setTimeout(()=>document.getElementById('cajaMovMonto').focus(), 60);
}

async function guardarMovimientoCaja(){
  const monto = parseFloat(document.getElementById('cajaMovMonto').value);
  const motivo = document.getElementById('cajaMovMotivo').value.trim();
  const passwordMaestra = document.getElementById('cajaMovClaveMaestra').value;
  if(!Number.isFinite(monto) || monto <= 0){ alert('Escribe un monto válido'); return; }
  if(!motivo){ alert('Escribe el motivo del movimiento'); return; }
  if(!esVistaRoot && !passwordMaestra){ alert('Escribe la contraseña maestra del administrador para confirmar el movimiento.'); document.getElementById('cajaMovClaveMaestra').focus(); return; }

  const res = await window.api.addCajaMovimiento(negocioId, {
    tipo: document.getElementById('cajaMovTipo').value,
    monto,
    motivo,
    password_maestra: passwordMaestra
  });
  if(!res.success){ document.getElementById('cajaMovClaveMaestra').value = ''; alert(res.error || 'No se pudo registrar el movimiento'); document.getElementById('cajaMovClaveMaestra').focus(); return; }
  document.getElementById('cajaMovClaveMaestra').value = '';
  cerrarModal('modalCajaMov');
  cargarCaja();
}

// ==================== PROVEEDORES Y COMPRAS ====================
async function cargarCompras(){
  const [proveedores, compras, lotes, productos] = await Promise.all([
    window.api.getProveedores(negocioId).catch(()=>[]),
    window.api.getCompras(negocioId).catch(()=>[]),
    window.api.getLotes(negocioId).catch(()=>[]),
    window.api.getProductos(negocioId).catch(()=>[])
  ]);
  proveedoresCache = proveedores || [];
  productosCompras = (productos || []).filter(p => Number(p.activo) !== 0);

  const tp = document.getElementById('tablaProveedores');
  if(tp){
    tp.innerHTML = proveedoresCache.length ? proveedoresCache.map(p => `<tr>
      <td style="font-weight:500;">${escapeHtml(p.nombre)}</td>
      <td>${escapeHtml(p.telefono || '-')}</td>
      <td>${escapeHtml(p.correo || '-')}</td>
      <td>${escapeHtml(p.direccion || '-')}</td>
      <td style="text-align:right;white-space:nowrap;">
        <button class="btn btn-ghost" style="padding:6px 10px;" onclick="abrirModalProveedor(${p.id})"><i class="ri-edit-line"></i></button>
        <button class="btn btn-ghost" style="padding:6px 10px;color:var(--danger);" onclick="eliminarProveedor(${p.id})"><i class="ri-delete-bin-line"></i></button>
      </td>
    </tr>`).join('') : '<tr><td colspan="5"><div style="padding:22px;text-align:center;color:var(--text-tertiary);">Registra tus proveedores para controlar las compras</div></td></tr>';
  }

  const tc = document.getElementById('tablaCompras');
  if(tc){
    tc.innerHTML = (compras || []).length ? compras.map(c => `<tr>
      <td style="color:var(--text-tertiary);">#${c.id}</td>
      <td>${escapeHtml(fechaBonita(c.fecha))}</td>
      <td>${escapeHtml(c.proveedor_nombre || '-')}</td>
      <td>${escapeHtml(c.numero_factura || '-')}</td>
      <td>${escapeHtml(c.forma_pago || '-')}</td>
      <td style="font-weight:600;">$${Number(c.total||0).toFixed(2)}</td>
      <td style="text-align:right;"><button class="btn btn-ghost" style="padding:6px 10px;" onclick="verCompra(${c.id})"><i class="ri-eye-line"></i> Ver</button></td>
    </tr>`).join('') : '<tr><td colspan="7"><div style="padding:22px;text-align:center;color:var(--text-tertiary);">Sin compras registradas</div></td></tr>';
  }

  const tl = document.getElementById('tablaLotes');
  if(tl){
    tl.innerHTML = (lotes || []).length ? lotes.map(l => {
      const dias = l.dias_restantes;
      const tono = dias === null || dias === undefined ? 'badge-info' : (dias < 0 ? 'badge-danger' : (dias <= 30 ? 'badge-warning' : 'badge-success'));
      const texto = dias === null || dias === undefined ? 'Sin fecha' : (dias < 0 ? 'Vencido' : dias + ' días');
      return `<tr>
        <td style="font-weight:500;">${escapeHtml(l.producto_nombre || '-')}</td>
        <td>${escapeHtml(l.lote || '-')}</td>
        <td>${escapeHtml(l.fecha_vencimiento || '-')}</td>
        <td>${Number(l.cantidad||0)}</td>
        <td><span class="badge ${tono}">${escapeHtml(texto)}</span></td>
      </tr>`;
    }).join('') : '<tr><td colspan="5"><div style="padding:22px;text-align:center;color:var(--text-tertiary);">Registra lotes con fecha de vencimiento al comprar</div></td></tr>';
  }
  cargarCuentasPorPagar();
}

async function abrirModalProveedor(id){
  let prov = id ? proveedoresCache.find(p => Number(p.id) === Number(id)) : null;
  if(id && !prov){ await cargarCompras(); prov = proveedoresCache.find(p => Number(p.id) === Number(id)); }
  document.getElementById('provTitle').textContent = prov ? 'Editar proveedor' : 'Nuevo proveedor';
  document.getElementById('provId').value = prov ? prov.id : '';
  document.getElementById('provNombre').value = prov ? prov.nombre || '' : '';
  document.getElementById('provTelefono').value = prov ? prov.telefono || '' : '';
  document.getElementById('provCorreo').value = prov ? prov.correo || '' : '';
  document.getElementById('provDireccion').value = prov ? prov.direccion || '' : '';
  document.getElementById('provNotas').value = prov ? prov.notas || '' : '';
  document.getElementById('modalProveedor').classList.add('active');
  setTimeout(()=>document.getElementById('provNombre').focus(), 60);
}

async function guardarProveedor(){
  const data = {
    id: document.getElementById('provId').value || undefined,
    nombre: document.getElementById('provNombre').value.trim(),
    telefono: document.getElementById('provTelefono').value.trim(),
    correo: document.getElementById('provCorreo').value.trim(),
    direccion: document.getElementById('provDireccion').value.trim(),
    notas: document.getElementById('provNotas').value.trim()
  };
  if(data.nombre.length < 2){ alert('Escribe el nombre del proveedor'); return; }
  const res = data.id ? await window.api.updateProveedor(negocioId, data) : await window.api.addProveedor(negocioId, data);
  if(!res.success){ alert(res.error || 'No se pudo guardar el proveedor'); return; }
  cerrarModal('modalProveedor');
  cargarCompras();
}

async function eliminarProveedor(id){
  if(!confirm('¿Desactivar este proveedor?')) return;
  const res = await window.api.deleteProveedor(negocioId, id);
  if(!res.success){ alert(res.error || 'No se pudo eliminar'); return; }
  cargarCompras();
}

async function abrirModalCompra(){
  if(!proveedoresCache.length){ alert('Primero registra un proveedor.'); abrirModalProveedor(); return; }
  compraItems = [];
  await prepararDestinoCompra();
  document.getElementById('compraProveedor').innerHTML = '<option value="">Selecciona un proveedor</option>' + proveedoresCache.map(p => `<option value="${p.id}">${escapeHtml(p.nombre)}</option>`).join('');
  document.getElementById('compraFactura').value = '';
  const fechaCompra = document.getElementById('compraFecha');
  fechaCompra.max = fechaHoyLocal();
  fechaCompra.value = fechaHoyLocal();
  document.getElementById('compraObservaciones').value = '';
  document.getElementById('compraProductosLista').innerHTML = productosCompras.map(p => {
    const etiqueta = etiquetaProductoCompra(p);
    return `<option value="${escapeHtml(etiqueta)}"></option>`;
  }).join('');
  document.getElementById('compraProductoBuscar').value = '';
  document.getElementById('compraProductoId').value = '';
  document.getElementById('compraCantidad').value = '';
  document.getElementById('compraCosto').value = '';
  document.getElementById('compraLote').value = '';
  document.getElementById('compraVencimiento').value = '';
  renderCompraLineas();
  document.getElementById('modalCompra').classList.add('active');
}

function etiquetaProductoCompra(producto){
  return `${producto.nombre} · ${producto.codigo || 'ID ' + producto.id}`;
}

function seleccionarProductoCompraPorBusqueda(){
  const entrada = document.getElementById('compraProductoBuscar');
  const id = document.getElementById('compraProductoId');
  const texto = entrada.value.trim().toLocaleLowerCase();
  const producto = productosCompras.find(p => etiquetaProductoCompra(p).toLocaleLowerCase() === texto);
  id.value = producto ? String(producto.id) : '';
  actualizarCostoCompra();
}

function actualizarCostoCompra(){
  const id = document.getElementById('compraProductoId').value;
  const prod = productosCompras.find(p => String(p.id) === String(id));
  document.getElementById('compraCosto').value = prod ? Number(prod.precio_compra || 0).toFixed(2) : '';
}

function agregarLineaCompra(){
  const productoId = document.getElementById('compraProductoId').value;
  const prod = productosCompras.find(p => String(p.id) === String(productoId));
  const cantidad = parseFloat(document.getElementById('compraCantidad').value);
  const costo = parseFloat(document.getElementById('compraCosto').value);
  if(!prod){ alert('Selecciona un producto'); return; }
  if(!Number.isFinite(cantidad) || cantidad <= 0){ alert('Escribe una cantidad válida'); return; }
  if(!Number.isFinite(costo) || costo < 0){ alert('Escribe un costo válido'); return; }
  compraItems.push({
    producto_id: Number(prod.id),
    nombre: prod.nombre,
    cantidad,
    costo_unitario: costo,
    lote: document.getElementById('compraLote').value.trim(),
    fecha_vencimiento: document.getElementById('compraVencimiento').value || ''
  });
  document.getElementById('compraCantidad').value = '';
  document.getElementById('compraProductoBuscar').value = '';
  document.getElementById('compraProductoId').value = '';
  document.getElementById('compraCosto').value = '';
  document.getElementById('compraLote').value = '';
  document.getElementById('compraVencimiento').value = '';
  renderCompraLineas();
}

function quitarLineaCompra(idx){ compraItems.splice(idx, 1); renderCompraLineas(); }

function renderCompraLineas(){
  const tb = document.getElementById('compraLineas');
  const total = compraItems.reduce((s, i) => s + i.cantidad * i.costo_unitario, 0);
  document.getElementById('compraTotal').textContent = '$' + total.toFixed(2);
  if(!tb) return;
  tb.innerHTML = compraItems.length ? compraItems.map((i, idx) => `<tr>
    <td>${escapeHtml(i.nombre)}</td>
    <td>${i.cantidad}</td>
    <td>$${Number(i.costo_unitario).toFixed(2)}</td>
    <td>$${(i.cantidad * i.costo_unitario).toFixed(2)}</td>
    <td>${escapeHtml(i.lote || '-')}${i.fecha_vencimiento ? ' · ' + escapeHtml(i.fecha_vencimiento) : ''}</td>
    <td style="text-align:right;"><button class="btn btn-ghost" style="padding:4px 8px;color:var(--danger);" onclick="quitarLineaCompra(${idx})"><i class="ri-close-line"></i></button></td>
  </tr>`).join('') : '<tr><td colspan="6"><div style="padding:18px;text-align:center;color:var(--text-tertiary);">Agrega productos a la compra</div></td></tr>';
}

async function guardarCompra(){
  const proveedorId = document.getElementById('compraProveedor').value;
  if(!proveedorId){ alert('Selecciona el proveedor'); return; }
  if(!compraItems.length){ alert('Agrega al menos un producto'); return; }
  const res = await window.api.registrarCompra(negocioId, {
    proveedor_id: proveedorId,
    numero_factura: document.getElementById('compraFactura').value.trim(),
    fecha: document.getElementById('compraFecha').value || null,
    forma_pago: document.getElementById('compraFormaPago').value,
    observaciones: document.getElementById('compraObservaciones').value.trim(),
    items: compraItems,
    ...obtenerDestinoCompra()
  });
  if(!res.success){ alert(res.error || 'No se pudo registrar la compra'); return; }
  cerrarModal('modalCompra');
  cargarCompras();
  cargarProductos();
  alert('Compra registrada. El stock se actualizó correctamente.');
}

async function verCompra(id){
  const detalle = await window.api.getCompraDetalle(negocioId, id).catch(()=>[]);
  const html = (detalle || []).map(d => `<tr><td>${escapeHtml(d.nombre)}</td><td>${d.cantidad}</td><td>$${Number(d.costo_unitario||0).toFixed(2)}</td><td>$${Number(d.subtotal||0).toFixed(2)}</td><td>${escapeHtml(d.lote || '-')}</td></tr>`).join('')
    || '<tr><td colspan="5" style="text-align:center;color:var(--text-tertiary);padding:16px;">Sin detalle</td></tr>';
  document.getElementById('verCompraContenido').innerHTML = `<table class="table"><thead><tr><th>Producto</th><th>Cantidad</th><th>Costo</th><th>Subtotal</th><th>Lote</th></tr></thead><tbody>${html}</tbody></table>`;
  document.getElementById('modalVerCompra').classList.add('active');
}

// ==================== CLIENTES Y FIADOS ====================
async function cargarClientes(){
  clientesCache = await window.api.getClientes(negocioId).catch(()=>[]);
  const btnNuevo = document.getElementById('btnNuevoClienteFiado');
  if(btnNuevo) btnNuevo.style.display = esAdmin ? '' : 'none';
  const btnCobro = document.getElementById('btnClienteDesdeCobro');
  if(btnCobro) btnCobro.style.display = esAdmin ? '' : 'none';
  const tb = document.getElementById('tablaClientes');
  if(!tb) return;
  tb.innerHTML = clientesCache.length ? clientesCache.map(c => {
    const saldo = Number(c.saldo || 0);
    const accionesAdmin = esAdmin ? `<button class="btn btn-ghost" style="padding:6px 10px;" onclick="abrirModalCliente(${c.id})"><i class="ri-edit-line"></i></button><button class="btn btn-ghost" style="padding:6px 10px;color:var(--danger);" onclick="eliminarClienteApp(${c.id})"><i class="ri-delete-bin-line"></i></button>` : '';
    return `<tr>
      <td style="font-weight:500;">${escapeHtml(c.nombre)}</td>
      <td>${escapeHtml(c.telefono || '-')}</td>
      <td>${escapeHtml(c.direccion || '-')}</td>
      <td>${Number(c.permite_fiado) === 1 ? '<span class="badge badge-success">Autorizado</span>' : '<span class="badge badge-warning">Solo contado</span>'}</td>
      <td>${saldo > 0.009 ? `<span class="badge badge-danger">Debe $${saldo.toFixed(2)}</span>` : '<span class="badge badge-success">Sin saldo</span>'}</td>
      <td style="text-align:right;white-space:nowrap;">
        ${esAdmin ? `<button class="btn btn-ghost" style="padding:6px 10px;" onclick="verCuentaCliente(${c.id})"><i class="ri-eye-line"></i> Cuenta</button>` : ''}
        <button class="btn btn-ghost" style="padding:6px 10px;" ${saldo <= 0.009 ? 'disabled' : ''} onclick="abrirModalAbono(${c.id})"><i class="ri-hand-coin-line"></i> Abonar</button>
        ${accionesAdmin}
      </td>
    </tr>`;
  }).join('') : '<tr><td colspan="6"><div style="padding:24px;text-align:center;color:var(--text-tertiary);">Registra clientes para manejar fiados y abonos</div></td></tr>';
}

async function abrirModalCliente(id){
  if(!esAdmin) return alert('Solo el administrador puede registrar o editar clientes autorizados para fiado.');
  let c = id ? clientesCache.find(x => Number(x.id) === Number(id)) : null;
  if(id && !c){ await cargarClientes(); c = clientesCache.find(x => Number(x.id) === Number(id)); }
  document.getElementById('cliTitle').textContent = c ? 'Editar cliente' : 'Nuevo cliente';
  document.getElementById('cliId').value = c ? c.id : '';
  document.getElementById('cliNombre').value = c ? c.nombre || '' : '';
  document.getElementById('cliTipoDocumento').value = c ? c.tipo_documento || '' : '';
  document.getElementById('cliDocumento').value = c ? c.documento || '' : '';
  document.getElementById('cliTelefono').value = c ? c.telefono || '' : '';
  document.getElementById('cliCorreo').value = c ? c.correo || '' : '';
  document.getElementById('cliDireccion').value = c ? c.direccion || '' : '';
  document.getElementById('cliNotas').value = c ? c.notas || '' : '';
  document.getElementById('cliPermiteFiado').checked = !c || Number(c.permite_fiado) === 1;
  document.getElementById('modalCliente').classList.add('active');
  setTimeout(()=>document.getElementById('cliNombre').focus(), 60);
}

async function guardarClienteApp(){
  const data = {
    id: document.getElementById('cliId').value || undefined,
    nombre: document.getElementById('cliNombre').value.trim(),
    tipo_documento: document.getElementById('cliTipoDocumento').value,
    documento: document.getElementById('cliDocumento').value.trim(),
    telefono: document.getElementById('cliTelefono').value.trim(),
    correo: document.getElementById('cliCorreo').value.trim(),
    direccion: document.getElementById('cliDireccion').value.trim(),
    notas: document.getElementById('cliNotas').value.trim(),
    permite_fiado: document.getElementById('cliPermiteFiado').checked ? 1 : 0
  };
  if(data.nombre.length < 2){ alert('Escribe el nombre del cliente'); return; }
  const res = data.id ? await window.api.updateCliente(negocioId, data) : await window.api.addCliente(negocioId, data);
  if(!res.success){ alert(res.error || 'No se pudo guardar el cliente'); return; }
  cerrarModal('modalCliente');
  cargarClientes();
  cargarClientesCobro();
  if(data.id) verCuentaCliente(data.id);
}

async function eliminarClienteApp(id){
  if(!confirm('¿Eliminar este cliente?')) return;
  const res = await window.api.deleteCliente(negocioId, id);
  if(!res.success){ alert(res.error || 'No se pudo eliminar'); return; }
  cargarClientes();
  cargarClientesCobro();
}

async function verCuentaCliente(id){
  const c = clientesCache.find(x => Number(x.id) === Number(id)) || { nombre: 'Cliente', saldo: 0 };
  const data = await window.api.getCuentaCliente(negocioId, id).catch(()=>({ventas:[],pagos:[],saldo:0}));
  (data.ventas || []).forEach(v => {
    if(Number(v.saldo) <= 0.009) v.tipo_pago = 'Fiado · saldo pagado';
  });
  document.getElementById('cuentaClienteNombre').textContent = c.nombre;
  document.getElementById('cuentaClienteSaldo').textContent = '$' + Number(data.saldo || 0).toFixed(2);
  document.getElementById('cuentaClienteVentas').innerHTML = (data.ventas || []).length ? data.ventas.map(v => `<tr>
    <td>#${v.id}</td><td>${escapeHtml(fechaBonita(v.fecha))}</td><td>${/saldo pagado/i.test(v.tipo_pago || '') ? 'Fiado · saldo pagado' : 'Fiado · saldo pendiente'}</td><td>$${Number(v.total||0).toFixed(2)}</td>
    <td>$${Number(v.pagado||0).toFixed(2)}</td><td><b style="color:${Number(v.saldo)>0?'var(--danger)':'var(--success)'};">$${Number(v.saldo||0).toFixed(2)}</b></td>
  </tr>`).join('') : '<tr><td colspan="6" style="text-align:center;color:var(--text-tertiary);padding:16px;">Sin fiados registrados</td></tr>';
  document.getElementById('cuentaClientePagos').innerHTML = (data.pagos || []).length ? data.pagos.map(p => `<tr>
    <td>${escapeHtml(fechaBonita(p.fecha_local || p.creado_en))}</td><td>$${Number(p.monto||0).toFixed(2)}</td>
    <td>${escapeHtml(p.metodo || '-')}</td><td>${escapeHtml(p.nota || '-')}</td>
  </tr>`).join('') : '<tr><td colspan="4" style="text-align:center;color:var(--text-tertiary);padding:16px;">Sin abonos registrados</td></tr>';
  document.getElementById('cuentaClienteAbonar').onclick = () => abrirModalAbono(id);
  document.getElementById('modalCuentaCliente').classList.add('active');
}

async function abrirModalAbono(id){
  let c = clientesCache.find(x => Number(x.id) === Number(id));
  if(!c){ await cargarClientes(); c = clientesCache.find(x => Number(x.id) === Number(id)); }
  if(!c) return alert('No se encontró el cliente. Actualiza la lista e intenta de nuevo.');
  cerrarModal('modalCuentaCliente');
  document.getElementById('abonoClienteId').value = c.id;
  document.getElementById('abonoClienteNombre').textContent = c.nombre;
  document.getElementById('abonoSaldo').textContent = '$' + Number(c.saldo || 0).toFixed(2);
  document.getElementById('abonoMonto').value = Number(c.saldo || 0).toFixed(2);
  document.getElementById('abonoMetodo').value = 'Efectivo';
  document.getElementById('abonoNota').value = '';
  document.getElementById('modalAbono').classList.add('active');
  setTimeout(()=>document.getElementById('abonoMonto').focus(), 60);
}

async function guardarAbono(){
  const monto = parseFloat(document.getElementById('abonoMonto').value);
  if(!Number.isFinite(monto) || monto <= 0){ alert('Escribe un monto válido'); return; }
  const res = await window.api.addPagoCliente(negocioId, {
    cliente_id: Number(document.getElementById('abonoClienteId').value),
    monto,
    metodo: document.getElementById('abonoMetodo').value,
    nota: document.getElementById('abonoNota').value.trim()
  });
  if(!res.success){ alert(res.error || 'No se pudo registrar el abono'); return; }
  cerrarModal('modalAbono');
  cargarClientes();
  cargarClientesCobro();
  cargarCaja();
  alert('Abono registrado. Saldo restante: $' + Number(res.restante || 0).toFixed(2));
}

// ==================== AUDITORÍA ====================
let auditTimer = null;
function programarBusquedaAuditoria(){
  clearTimeout(auditTimer);
  auditTimer = setTimeout(cargarAuditoria, 350);
}

const AUDITORIA_PAGINA = 500;
let auditoriaOffset = 0;
let auditoriaSeq = 0;
async function cargarAuditoria(acumular = false){
  if(!esAdmin) return;
  const seq = ++auditoriaSeq;
  const hoy = fechaHoyLocal();
  const hastaEl = document.getElementById('auditHasta');
  const desdeEl = document.getElementById('auditDesde');
  if(desdeEl){ desdeEl.max = hoy; if(desdeEl.value > hoy) desdeEl.value = hoy; }
  if(hastaEl){
    hastaEl.max = hoy;
    if(hastaEl.value > hoy) hastaEl.value = hoy;
  }
  if(desdeEl && hastaEl && desdeEl.value && hastaEl.value && desdeEl.value > hastaEl.value) desdeEl.value = hastaEl.value;
  const desde = (document.getElementById('auditDesde') || {}).value || '';
  const hasta = (document.getElementById('auditHasta') || {}).value || '';
  const q = (document.getElementById('auditBuscar') || {}).value || '';
  if(!acumular) auditoriaOffset = 0;
  const filas = await window.api.getAuditoria(negocioId, { desde, hasta, q, limit: AUDITORIA_PAGINA, offset: auditoriaOffset }).catch(()=>[]);
  if(seq !== auditoriaSeq) return;
  const tb = document.getElementById('tablaAuditoria');
  if(!tb) return;
  auditoriaOffset += filas.length;
  const wrap = document.getElementById('masAuditoriaWrap');
  if(wrap) wrap.style.display = filas.length === AUDITORIA_PAGINA ? '' : 'none';
  if(acumular && !filas.length) return;
  const nombres = { abrir_caja:'Apertura de caja', cerrar_caja:'Cierre de caja', ingreso_caja:'Ingreso de caja', retiro_caja:'Retiro de caja', registrar_venta:'Venta registrada', editar_factura:'Comprobante editado', eliminar_factura:'Comprobante eliminado', registrar_compra:'Compra registrada', crear_cliente:'Cliente creado', editar_cliente:'Cliente editado', eliminar_cliente:'Cliente eliminado', abono_fiado:'Abono de fiado', crear_producto:'Producto creado', editar_producto:'Producto editado', eliminar_producto:'Producto eliminado', crear_categoria:'Categoría creada', editar_categoria:'Categoría editada', eliminar_categoria:'Categoría eliminada', eliminar_mesa:'Mesa eliminada', crear_usuario:'Usuario creado', editar_usuario:'Usuario editado', eliminar_usuario:'Usuario eliminado', cambiar_clave_maestra:'Contraseña maestra cambiada', quitar_clave_maestra:'Contraseña maestra eliminada' };
  const html = (filas || []).length ? filas.map(f => `<tr>
    <td style="color:var(--text-secondary);font-size:12px;white-space:nowrap;">${escapeHtml(fechaBonita(f.fecha_local || f.creado_en))}</td>
    <td><span class="badge badge-info">${escapeHtml(nombres[f.accion] || f.accion || '-')}</span></td>
    <td>${escapeHtml(f.usuario_nombre || '-')}</td>
    <td>${escapeHtml(f.entidad || '-')}${f.entidad_id ? ' #' + escapeHtml(f.entidad_id) : ''}</td>
    <td style="color:var(--text-secondary);">${escapeHtml(f.detalle || '-')}</td>
  </tr>`).join('') : '';
  if(acumular) tb.insertAdjacentHTML('beforeend', html);
  else tb.innerHTML = html || '<tr><td colspan="5"><div style="padding:24px;text-align:center;color:var(--text-tertiary);">Sin registros para este filtro</div></td></tr>';
}
function cargarMasAuditoria(){ return cargarAuditoria(true); }

// ==================== REPORTES (RANGO Y EXPORTACIÓN) ====================
async function cargarReportes(){
  const hoy = fechaHoyLocal();
  const desdeEl = document.getElementById('repDesde');
  const hastaEl = document.getElementById('repHasta');
  const periodo = document.getElementById('repPeriodo');
  const tipo = document.getElementById('repTipo');
  const csvBtn = document.getElementById('repCsvBtn');
  if(csvBtn) csvBtn.style.display = !tipo || tipo.value === 'ventas' ? '' : 'none';
  if(hastaEl){
    hastaEl.max = hoy;
    if(hastaEl.value > hoy) hastaEl.value = hoy;
  }
  if(desdeEl){ desdeEl.max = hoy; if(desdeEl.value > hoy) desdeEl.value = hoy; }
  if(desdeEl && !desdeEl.value) desdeEl.value = hoy;
  if(hastaEl && !hastaEl.value) hastaEl.value = hoy;
  if(desdeEl && hastaEl && desdeEl.value > hastaEl.value) desdeEl.value = hastaEl.value;
  const filtro = (desdeEl || hastaEl) ? { desde: desdeEl ? desdeEl.value : hoy, hasta: hastaEl ? hastaEl.value : hoy } : {};
  const r = await window.api.getReporte(negocioId, filtro);
  reporteActual = r;
  document.getElementById('rVentasHoy').textContent = r.hoy.totalVentas || 0;
  document.getElementById('rTotalHoy').textContent = '$'+Number(r.hoy.totalVendido||0).toFixed(2);
  document.getElementById('rProductos').textContent = r.productos.productos || 0;
  document.getElementById('rStockBajo').textContent = r.stockBajo.stockBajo || 0;
  document.getElementById('rValorInventario').textContent = '$'+Number(r.valorInventario.valorInventario||0).toFixed(2);

  const tipos = r.tipos || [];
  const mesa = tipos.find(t => t.tipo_venta === 'mesa') || { cantidad: 0, total: 0 };
  const particular = tipos.find(t => t.tipo_venta === 'particular') || { cantidad: 0, total: 0 };
  document.getElementById('rMesaCantidad').textContent = mesa.cantidad || 0;
  document.getElementById('rMesaTotal').textContent = '$'+Number(mesa.total||0).toFixed(2);
  document.getElementById('rParticularCantidad').textContent = particular.cantidad || 0;
  document.getElementById('rParticularTotal').textContent = '$'+Number(particular.total||0).toFixed(2);
  const res = r.resumen || {};
  const contRes = document.getElementById('repResumen');
  if(contRes){
    contRes.innerHTML = `
      <div class="stat-card"><div class="stat-icon blue"><i class="ri-shopping-bag-3-line"></i></div><div class="stat-label">Ventas del rango</div><div class="stat-value">${Number(res.cantidad||0)}</div></div>
      <div class="stat-card"><div class="stat-icon green"><i class="ri-money-dollar-circle-line"></i></div><div class="stat-label">Total vendido</div><div class="stat-value">$${Number(res.total||0).toFixed(2)}</div></div>
      <div class="stat-card"><div class="stat-icon purple"><i class="ri-line-chart-line"></i></div><div class="stat-label">Utilidad bruta</div><div class="stat-value">$${Number(res.utilidad||0).toFixed(2)}</div></div>
      <div class="stat-card"><div class="stat-icon orange"><i class="ri-wallet-3-line"></i></div><div class="stat-label">Gastos</div><div class="stat-value">$${Number(res.gastos||0).toFixed(2)}</div></div>
      <div class="stat-card"><div class="stat-icon ${Number(res.utilidadNeta||0) >= 0 ? 'green' : 'orange'}"><i class="ri-funds-line"></i></div><div class="stat-label">Utilidad neta</div><div class="stat-value">$${Number(res.utilidadNeta||0).toFixed(2)}</div></div>
      <div class="stat-card"><div class="stat-icon blue"><i class="ri-bill-line"></i></div><div class="stat-label">Ticket promedio</div><div class="stat-value">$${Number(res.ticketPromedio||0).toFixed(2)}</div></div>`;
  }
  const tabla = (id, filas, celdas, vacio) => {
    const tb = document.getElementById(id);
    if(!tb) return;
    tb.innerHTML = (filas || []).length ? filas.map(f => '<tr>' + celdas.map(c => '<td>' + c(f) + '</td>').join('') + '</tr>').join('')
      : `<tr><td colspan="${celdas.length}" style="text-align:center;color:var(--text-tertiary);padding:18px;">${vacio}</td></tr>`;
  };
  tabla('repTablaCajeros', r.porCajero, [
    f => escapeHtml(f.cajero || '-'), f => Number(f.cantidad||0), f => '$'+Number(f.total||0).toFixed(2), f => '$'+Number(f.utilidad||0).toFixed(2)
  ], 'Sin ventas en este rango');
  tabla('repTablaMetodos', r.porMetodo, [
    f => escapeHtml(f.metodo || '-'), f => Number(f.cantidad||0), f => '$'+Number(f.total||0).toFixed(2), f => '$'+Number(f.utilidad||0).toFixed(2)
  ], 'Sin ventas en este rango');
  tabla('repTablaDias', r.porDia, [
    f => escapeHtml(f.dia || '-'), f => Number(f.cantidad||0), f => '$'+Number(f.total||0).toFixed(2), f => '$'+Number(f.utilidad||0).toFixed(2)
  ], 'Sin ventas en este rango');
  tabla('repTablaTop', r.productosTop, [
    f => escapeHtml(f.nombre || '-'), f => Number(f.cantidad||0), f => '$'+Number(f.total||0).toFixed(2), f => '$'+Number(f.utilidad||0).toFixed(2)
  ], 'Sin productos vendidos en este rango');
  tabla('repTablaGastos', r.gastosPorCategoria, [
    f => escapeHtml(f.categoria || 'General'), f => Number(f.cantidad||0), f => '$'+Number(f.total||0).toFixed(2)
  ], 'Sin gastos en este rango');
  const comp = r.comparativo || {};
  const tbComp = document.getElementById('repTablaComparativo');
  if(tbComp){
    const filaComp = (etiqueta, actual, anterior, variacion, conVariacion) => {
      const v = Number(variacion || 0);
      const color = v >= 0 ? 'var(--success)' : 'var(--danger)';
      const textoVar = conVariacion === false ? '—' : (v >= 0 ? '+' : '') + v.toFixed(1) + '%';
      return `<tr><td>${etiqueta}</td><td>$${Number(actual||0).toFixed(2)}</td><td>$${Number(anterior||0).toFixed(2)}</td><td style="color:${color};font-weight:600;">${textoVar}</td></tr>`;
    };
    tbComp.innerHTML = [
      filaComp('Total vendido', res.total, comp.total, comp.variacionTotal),
      filaComp('Utilidad bruta', res.utilidad, comp.utilidad, comp.variacionUtilidad),
      filaComp('Gastos', res.gastos, comp.gastos, comp.variacionGastos),
      filaComp('Utilidad neta', res.utilidadNeta, comp.utilidadNeta, 0, false)
    ].join('');
  }
  dibujarGraficasReportes(r.porDia || []);
}

function seleccionarPeriodoReporte(periodo){
  const ahora = new Date();
  const hoy = fechaHoyLocal();
  const desde = new Date(ahora.getFullYear(), ahora.getMonth(), ahora.getDate());
  if(periodo === '7dias') desde.setDate(desde.getDate() - 6);
  else if(periodo === 'mes') desde.setDate(1);
  else if(periodo === 'ano') { desde.setMonth(0, 1); }
  else if(periodo === 'personalizado') return;
  const p = n => String(n).padStart(2, '0');
  document.getElementById('repDesde').value = desde.getFullYear() + '-' + p(desde.getMonth()+1) + '-' + p(desde.getDate());
  document.getElementById('repHasta').value = hoy;
  cargarReportes();
}

function dibujarGraficasReportes(filas){
  const estilos = getComputedStyle(document.documentElement);
  const colorTexto = estilos.getPropertyValue('--text-secondary').trim() || '#8b8ba7';
  const colorGrid = estilos.getPropertyValue('--border').trim() || '#343653';
  const colorVentas = estilos.getPropertyValue('--accent').trim() || '#7c5cf7';
  const colorUtilidad = estilos.getPropertyValue('--success').trim() || '#10b981';
  const colorCantidad = estilos.getPropertyValue('--info').trim() || '#3b82f6';
  const dibujar = (id, series, formatter) => {
    const canvas = document.getElementById(id);
    if(!canvas) return;
    const rect = canvas.getBoundingClientRect();
    if(!rect.width) return;
    const ratio = window.devicePixelRatio || 1;
    canvas.width = Math.floor(rect.width * ratio);
    canvas.height = Math.floor((canvas.clientHeight || 220) * ratio);
    const ctx = canvas.getContext('2d');
    ctx.scale(ratio, ratio);
    const w = rect.width, h = canvas.clientHeight || 220;
    const pad = { l:64, r:18, t:20, b:42 }, iw=w-pad.l-pad.r, ih=h-pad.t-pad.b;
    ctx.clearRect(0,0,w,h);
    const max = Math.max(1, ...series.flatMap(s => s.values.map(v => Number(v)||0)));
    ctx.font = '11px Inter, sans-serif'; ctx.fillStyle = colorTexto; ctx.strokeStyle = colorGrid; ctx.lineWidth = 1;
    for(let i=0;i<=4;i++){
      const y = pad.t + ih*i/4;
      ctx.beginPath(); ctx.moveTo(pad.l,y); ctx.lineTo(w-pad.r,y); ctx.stroke();
      ctx.fillText(formatter(max*(4-i)/4), 2, y+4);
    }
    if(!filas.length){ ctx.fillText('Sin datos para el periodo seleccionado', pad.l+10, pad.t+ih/2); return; }
    filas.forEach((f,i)=>{
      if(i%Math.max(1,Math.ceil(filas.length/7))===0 || i===filas.length-1){
        const x=pad.l+(filas.length===1?iw/2:iw*i/(filas.length-1));
        ctx.fillText(String(f.dia||'').slice(5), Math.max(0,x-18), h-12);
      }
    });
    series.forEach(s=>{
      ctx.strokeStyle=s.color; ctx.fillStyle=s.color; ctx.lineWidth=2.5; ctx.beginPath();
      s.values.forEach((v,i)=>{
        const x=pad.l+(filas.length===1?iw/2:iw*i/(filas.length-1));
        const y=pad.t+ih-(Number(v)||0)/max*ih;
        if(i===0)ctx.moveTo(x,y);else ctx.lineTo(x,y);
      });
      ctx.stroke();
      s.values.forEach((v,i)=>{ const x=pad.l+(filas.length===1?iw/2:iw*i/(filas.length-1)); const y=pad.t+ih-(Number(v)||0)/max*ih; ctx.beginPath();ctx.arc(x,y,3,0,Math.PI*2);ctx.fill(); });
    });
  };
  dibujar('repGraficaVentas', [
    { values: filas.map(f=>f.total), color: colorVentas },
    { values: filas.map(f=>f.utilidad), color: colorUtilidad }
  ], v => '$'+Math.round(v));
  dibujar('repGraficaCantidad', [{ values: filas.map(f=>f.cantidad), color: colorCantidad }], v => String(Math.round(v)));
}

window.addEventListener('resize', () => { if(reporteActual) dibujarGraficasReportes(reporteActual.porDia || []); });

async function exportarReporte(formato){
  if(!reporteActual) await cargarReportes();
  if(!reporteActual) return;
  const res = await window.api.exportarReporte(negocioId, {
    formato,
    tipo: (document.getElementById('repTipo') || {}).value || 'ventas',
    rango: reporteActual.rango || {},
    datos: reporteActual
  });
  if(res.canceled) return;
  if(!res.success){ alert(res.error || 'No se pudo exportar el reporte'); return; }
  alert('Reporte guardado en:\n' + res.path);
}

// ==================== INICIO / DASHBOARD ====================
async function cargarInicio(){
  if(!puedeVerVista('inicio')) return;
  const d = await window.api.getDashboardNegocio(negocioId).catch(() => null);
  const cont = document.getElementById('inicioResumen');
  if(!cont) return;
  if(!d || d.success === false){
    cont.innerHTML = '<div class="stat-card"><div class="stat-icon orange"><i class="ri-error-warning-line"></i></div><div class="stat-label">Panel no disponible</div><div class="stat-value">—</div></div>';
    return;
  }
  const hoy = d.hoy || {};
  const ayer = d.ayer || {};
  const caja = d.caja;
  const variacion = Number(ayer.total) > 0
    ? ((Number(hoy.total) - Number(ayer.total)) / Number(ayer.total)) * 100
    : (Number(hoy.total) > 0 ? 100 : 0);
  const tonoVar = variacion >= 0 ? 'var(--success)' : 'var(--danger)';
  cont.innerHTML = `
    <div class="stat-card"><div class="stat-icon blue"><i class="ri-shopping-cart-line"></i></div><div class="stat-label">Ventas de hoy</div><div class="stat-value">${Number(hoy.ventas||0)}</div><div style="font-size:12px;color:var(--text-tertiary);margin-top:4px;">${variacion >= 0 ? '+' : ''}${variacion.toFixed(1)}% vs ayer</div></div>
    <div class="stat-card"><div class="stat-icon green"><i class="ri-money-dollar-circle-line"></i></div><div class="stat-label">Total vendido hoy</div><div class="stat-value">$${Number(hoy.total||0).toFixed(2)}</div><div style="font-size:12px;color:var(--text-tertiary);margin-top:4px;">Ayer: $${Number(ayer.total||0).toFixed(2)}</div></div>
    <div class="stat-card"><div class="stat-icon purple"><i class="ri-line-chart-line"></i></div><div class="stat-label">Utilidad bruta hoy</div><div class="stat-value">$${Number(hoy.utilidad||0).toFixed(2)}</div></div>
    <div class="stat-card"><div class="stat-icon orange"><i class="ri-wallet-3-line"></i></div><div class="stat-label">Gastos hoy</div><div class="stat-value">$${Number(hoy.gastos||0).toFixed(2)}</div><div style="font-size:12px;color:var(--text-tertiary);margin-top:4px;">Mes: $${Number(d.gastosMes||0).toFixed(2)}</div></div>
    <div class="stat-card"><div class="stat-icon ${caja ? 'green' : 'orange'}"><i class="ri-safe-2-line"></i></div><div class="stat-label">Caja</div><div class="stat-value">${caja ? 'Abierta' : 'Cerrada'}</div><div style="font-size:12px;color:var(--text-tertiary);margin-top:4px;">${caja ? 'Esperado: $' + Number(caja.totales && caja.totales.esperado || 0).toFixed(2) : 'Sin turno activo'}</div></div>
    <div class="stat-card"><div class="stat-icon blue"><i class="ri-hand-coin-line"></i></div><div class="stat-label">Fiados pendientes</div><div class="stat-value">$${Number(d.fiados && d.fiados.saldo || 0).toFixed(2)}</div><div style="font-size:12px;color:var(--text-tertiary);margin-top:4px;">${Number(d.fiados && d.fiados.clientes || 0)} cliente(s)</div></div>`;
  const tabla = (id, filas, celdas, vacio, colspan) => {
    const tb = document.getElementById(id);
    if(!tb) return;
    tb.innerHTML = (filas || []).length
      ? filas.map(f => '<tr>' + celdas.map(c => '<td>' + c(f) + '</td>').join('') + '</tr>').join('')
      : `<tr><td colspan="${colspan || celdas.length}" style="text-align:center;color:var(--text-tertiary);padding:18px;">${vacio}</td></tr>`;
  };
  tabla('inicioTablaDias', d.porDia, [
    f => escapeHtml(f.dia || '-'), f => Number(f.cantidad||0), f => '$' + Number(f.total||0).toFixed(2), f => '$' + Number(f.utilidad||0).toFixed(2)
  ], 'Aún no hay ventas esta semana');
  tabla('inicioTablaTop', d.topProductos, [
    f => escapeHtml(f.nombre || '-'), f => Number(f.cantidad||0), f => '$' + Number(f.total||0).toFixed(2)
  ], 'Sin productos vendidos esta semana');
  tabla('inicioTablaStock', d.stockBajo, [
    f => escapeHtml(f.nombre || '-'), f => `<span style="color:var(--danger);font-weight:600;">${Number(f.stock||0)}</span>`, f => Number(f.stock_minimo||0)
  ], 'Sin alertas de stock');
  const accesos = document.getElementById('inicioAccesos');
  if(accesos){
    const botones = [
      ['venta', 'Nueva venta', 'ri-shopping-cart-2-line'],
      ['caja', 'Caja y turnos', 'ri-wallet-3-line'],
      ['gastos', 'Registrar gasto', 'ri-wallet-3-line'],
      ['clientes', 'Fiados', 'ri-hand-coin-line'],
      ['compras', 'Compras', 'ri-truck-line'],
      ['reportes', 'Reportes', 'ri-bar-chart-box-line']
    ].filter(([v]) => puedeVerVista(v));
    accesos.innerHTML = botones.map(([v, t, ic]) => `<button class="btn btn-ghost" style="justify-content:flex-start;" onclick="activarVista('${v}')"><i class="${ic}"></i> ${t}</button>`).join('')
      + (Number(d.lotesPorVencer||0) > 0 ? `<div style="margin-top:6px;font-size:12.5px;color:var(--warning);display:flex;gap:6px;align-items:center;"><i class="ri-calendar-warning-line"></i> ${Number(d.lotesPorVencer)} lote(s) por vencer en 30 días</div>` : '');
  }
}

// ==================== GASTOS OPERATIVOS ====================
const CATEGORIAS_GASTO = ['Servicios', 'Arriendo', 'Nómina', 'Transporte', 'Mantenimiento', 'Insumos', 'Impuestos', 'Otros'];

async function cargarGastos(){
  if(!puedeVerVista('gastos')) return;
  const desdeEl = document.getElementById('gastosDesde');
  const hastaEl = document.getElementById('gastosHasta');
  const catEl = document.getElementById('gastosCategoriaFiltro');
  const hoy = fechaHoyLocal();
  if(desdeEl && !desdeEl.value) desdeEl.value = hoy.slice(0, 8) + '01';
  if(hastaEl && !hastaEl.value) hastaEl.value = hoy;
  const filtro = {
    desde: desdeEl ? desdeEl.value : undefined,
    hasta: hastaEl ? hastaEl.value : undefined,
    categoria: catEl ? catEl.value : ''
  };
  const filas = await window.api.getGastos(negocioId, filtro).catch(() => []);
  gastosCache = filas || [];
  const total = gastosCache.reduce((s, f) => s + Number(f.monto || 0), 0);
  const porCategoria = new Map();
  gastosCache.forEach(f => {
    const c = f.categoria || 'General';
    porCategoria.set(c, (porCategoria.get(c) || 0) + Number(f.monto || 0));
  });
  const resumen = document.getElementById('gastosResumen');
  if(resumen){
    const top = [...porCategoria.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3);
    resumen.innerHTML = `
      <div class="stat-card"><div class="stat-icon orange"><i class="ri-wallet-3-line"></i></div><div class="stat-label">Total del periodo</div><div class="stat-value">$${total.toFixed(2)}</div></div>
      <div class="stat-card"><div class="stat-icon blue"><i class="ri-file-list-3-line"></i></div><div class="stat-label">Gastos registrados</div><div class="stat-value">${gastosCache.length}</div></div>
      <div class="stat-card"><div class="stat-icon purple"><i class="ri-price-tag-3-line"></i></div><div class="stat-label">Categoría principal</div><div class="stat-value" style="font-size:18px;">${top.length ? escapeHtml(top[0][0]) : '—'}</div><div style="font-size:12px;color:var(--text-tertiary);margin-top:4px;">${top.length ? '$' + top[0][1].toFixed(2) : 'Sin gastos'}</div></div>`;
  }
  if(catEl){
    const actual = catEl.value;
    const categorias = [...new Set([...CATEGORIAS_GASTO, ...gastosCache.map(f => f.categoria).filter(Boolean)])].sort();
    catEl.innerHTML = '<option value="">Todas las categorías</option>' + categorias.map(c => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join('');
    catEl.value = categorias.includes(actual) ? actual : '';
  }
  const datalist = document.getElementById('gastosCategoriasLista');
  if(datalist){
    const categorias = [...new Set([...CATEGORIAS_GASTO, ...gastosCache.map(f => f.categoria).filter(Boolean)])].sort();
    datalist.innerHTML = categorias.map(c => `<option value="${escapeHtml(c)}"></option>`).join('');
  }
  const tb = document.getElementById('tablaGastos');
  if(tb){
    tb.innerHTML = gastosCache.length ? gastosCache.map(f => `<tr>
      <td style="color:var(--text-secondary);font-size:12px;">${escapeHtml(f.fecha_local || f.fecha || '-')}</td>
      <td><span class="badge badge-info">${escapeHtml(f.categoria || 'General')}</span></td>
      <td>${escapeHtml(f.descripcion || '-')}</td>
      <td>${escapeHtml(capitalizar(f.metodo || 'efectivo'))}</td>
      <td style="font-weight:600;color:var(--danger);">$${Number(f.monto||0).toFixed(2)}</td>
      <td style="color:var(--text-secondary);font-size:12px;">${escapeHtml(f.usuario_nombre || '-')}</td>
      <td style="text-align:right;white-space:nowrap;">
        <button class="btn btn-ghost" style="padding:6px 10px;" title="Editar" onclick="abrirModalGasto(${f.id})"><i class="ri-edit-line"></i></button>
        <button class="btn btn-ghost" style="padding:6px 10px;color:var(--danger);" title="Eliminar" onclick="eliminarGasto(${f.id})"><i class="ri-delete-bin-line"></i></button>
      </td>
    </tr>`).join('') : '<tr><td colspan="7"><div style="padding:22px;text-align:center;color:var(--text-tertiary);">Sin gastos en este periodo</div></td></tr>';
  }
}

function abrirModalGasto(id){
  const g = id ? gastosCache.find(f => Number(f.id) === Number(id)) : null;
  document.getElementById('gastoTitle').textContent = g ? 'Editar gasto' : 'Nuevo gasto';
  document.getElementById('gastoId').value = g ? g.id : '';
  document.getElementById('gastoFecha').value = g ? String(g.fecha || '').slice(0, 10) : fechaHoyLocal();
  document.getElementById('gastoCategoria').value = g ? (g.categoria || '') : '';
  document.getElementById('gastoDescripcion').value = g ? (g.descripcion || '') : '';
  document.getElementById('gastoMonto').value = g ? Number(g.monto || 0) : '';
  document.getElementById('gastoMetodo').value = g ? (g.metodo || 'efectivo') : 'efectivo';
  document.getElementById('modalGasto').classList.add('active');
  setTimeout(() => document.getElementById('gastoDescripcion').focus(), 60);
}

async function guardarGasto(){
  const data = {
    id: document.getElementById('gastoId').value || undefined,
    fecha: document.getElementById('gastoFecha').value || undefined,
    categoria: document.getElementById('gastoCategoria').value.trim() || 'General',
    descripcion: document.getElementById('gastoDescripcion').value.trim(),
    monto: Number(document.getElementById('gastoMonto').value),
    metodo: document.getElementById('gastoMetodo').value
  };
  if(data.descripcion.length < 2){ alert('Escribe una descripción del gasto'); return; }
  if(!Number.isFinite(data.monto) || data.monto <= 0){ alert('Escribe un monto válido'); return; }
  const res = data.id
    ? await window.api.updateGasto(negocioId, data)
    : await window.api.addGasto(negocioId, data);
  if(!res.success){ alert(res.error || 'No se pudo guardar el gasto'); return; }
  cerrarModal('modalGasto');
  cargarGastos();
  cargarInicio();
}

async function eliminarGasto(id){
  if(!confirm('¿Eliminar este gasto? Esta acción no se puede deshacer.')) return;
  const res = await window.api.deleteGasto(negocioId, id);
  if(!res.success){ alert(res.error || 'No se pudo eliminar el gasto'); return; }
  cargarGastos();
  cargarInicio();
}

// ==================== CUENTAS POR PAGAR ====================
async function cargarCuentasPorPagar(){
  if(!puedeVerVista('compras')) return;
  const filas = await window.api.getCuentasPorPagar(negocioId).catch(() => []);
  cuentasPorPagarCache = filas || [];
  const tb = document.getElementById('tablaCuentasPorPagar');
  if(!tb) return;
  tb.innerHTML = cuentasPorPagarCache.length ? cuentasPorPagarCache.map(f => {
    const saldo = Number(f.saldo || 0);
    return `<tr>
      <td style="font-weight:500;">${escapeHtml(f.nombre || '-')}</td>
      <td>$${Number(f.total_credito||0).toFixed(2)}</td>
      <td style="color:var(--success);">$${Number(f.total_pagado||0).toFixed(2)}</td>
      <td style="font-weight:600;color:${saldo > 0.009 ? 'var(--danger)' : 'var(--success)'};">$${saldo.toFixed(2)}</td>
      <td style="text-align:right;"><button class="btn btn-ghost" style="padding:6px 10px;" ${saldo <= 0.009 ? 'disabled' : ''} onclick="abrirModalPagoProveedor(${f.id})"><i class="ri-hand-coin-line"></i> Abonar</button></td>
    </tr>`;
  }).join('') : '<tr><td colspan="5"><div style="padding:22px;text-align:center;color:var(--text-tertiary);">Sin cuentas por pagar. Registra compras a crédito para verlas aquí.</div></td></tr>';
}

function abrirModalPagoProveedor(id){
  const f = cuentasPorPagarCache.find(c => Number(c.id) === Number(id));
  if(!f) return;
  document.getElementById('pagoProvId').value = f.id;
  document.getElementById('pagoProvNombre').textContent = f.nombre || '—';
  document.getElementById('pagoProvSaldo').textContent = '$' + Number(f.saldo || 0).toFixed(2);
  document.getElementById('pagoProvMonto').value = Number(f.saldo || 0) > 0 ? Number(f.saldo).toFixed(2) : '';
  document.getElementById('pagoProvMetodo').value = 'efectivo';
  document.getElementById('pagoProvNota').value = '';
  document.getElementById('modalPagoProveedor').classList.add('active');
  setTimeout(() => document.getElementById('pagoProvMonto').focus(), 60);
}

async function guardarPagoProveedor(){
  const id = Number(document.getElementById('pagoProvId').value);
  const cuenta = cuentasPorPagarCache.find(c => Number(c.id) === id);
  const monto = Number(document.getElementById('pagoProvMonto').value);
  if(!cuenta){ alert('Proveedor no válido'); return; }
  if(!Number.isFinite(monto) || monto <= 0){ alert('Escribe un monto válido'); return; }
  if(monto > Number(cuenta.saldo || 0) + 0.01){
    alert('El abono no puede superar el saldo pendiente ($' + Number(cuenta.saldo || 0).toFixed(2) + ')');
    return;
  }
  const res = await window.api.addPagoProveedor(negocioId, {
    proveedor_id: id,
    monto,
    metodo: document.getElementById('pagoProvMetodo').value,
    nota: document.getElementById('pagoProvNota').value.trim()
  });
  if(!res.success){ alert(res.error || 'No se pudo registrar el abono'); return; }
  cerrarModal('modalPagoProveedor');
  cargarCuentasPorPagar();
}

// ==================== DEVOLUCIONES ====================
async function cargarSucursales(){
  if(!puedeVerVista('sucursales')) return;
  permisosSucursales = await window.api.sucursalesPermisos(negocioId) || permisosSucursales;
  aplicarPermisosSucursales();
  await cargarVistaSucursalBanner();
  await Promise.all([cargarSucursalesTabla(), cargarBodegasTabla(), cargarTransferenciasTabla()]);
  await prepararDestinoVenta();
  await cargarUsuarios();
}

function aplicarPermisosSucursales(){
  const puedeEditar = !!permisosSucursales.puedeEditar;
  ['sucursalFormGrid', 'transferenciaCard'].forEach(id => {
    const el = document.getElementById(id);
    if(el) el.style.display = puedeEditar ? '' : 'none';
  });
  const max = Math.max(0, Number(permisosSucursales.maxAdicionales) || 0);
  const registradas = Math.max(0, Number(permisosSucursales.registradas) || 0);
  const lleno = registradas >= max;
  const badge = document.getElementById('sucursalLimiteBadge');
  if(badge) badge.textContent = registradas + '/' + max + ' adicionales';
  const btnRegistrar = document.getElementById('btnRegistrarSucursal');
  if(btnRegistrar){
    btnRegistrar.style.display = puedeEditar ? '' : 'none';
    btnRegistrar.disabled = lleno;
    btnRegistrar.title = lleno ? 'La membresía no permite registrar más sucursales' : '';
  }
  const aviso = document.getElementById('sucursalAviso');
  if(aviso){
    aviso.innerHTML = puedeEditar
      ? '<i class="ri-information-line"></i><span>Este módulo está disponible solo en el plan Premium. Define sucursales, bodegas y transferencias; el stock se controla por bodega y el inventario general se mantiene sincronizado. La membresía permite ' + max + ' sucursal(es) adicional(es) a la principal.</span>'
      : '<i class="ri-lock-line"></i><span>Vista de sucursal asignada. Puedes consultar sucursales, bodegas, stock y transferencias; los cambios los realiza el administrador de la sucursal principal.</span>';
  }
}

async function cargarSucursalesTabla(){
  sucursalesCache = await window.api.getSucursales(negocioId);
  const tbody = document.getElementById('tablaSucursales');
  if(!tbody) return;
  const ordenadas = sucursalesCache.slice().sort((a, b) => {
    const pa = Number(a.es_principal) === 1 ? -1 : Number(a.sucursal_padre_id) || 0;
    const pb = Number(b.es_principal) === 1 ? -1 : Number(b.sucursal_padre_id) || 0;
    return pa - pb || String(a.nombre || '').localeCompare(String(b.nombre || ''));
  });
  tbody.innerHTML = ordenadas.length ? ordenadas.map(s => {
    const esPrincipal = Number(s.es_principal) === 1;
    const hijas = sucursalesCache.filter(x => Number(x.sucursal_padre_id) === Number(s.id)).length;
    const contacto = [s.telefono, s.correo].filter(Boolean).join(' · ') || '-';
    return `<tr>
    <td style="font-weight:600;">${esPrincipal ? '' : '<span style="color:var(--text-tertiary);">↳ </span>'}${escapeHtml(s.nombre)}${esPrincipal ? ' <span class="badge badge-warning">Principal</span>' : ''}${esPrincipal && hijas ? ` <span class="muted" style="font-size:12px;">(${hijas} asociada${hijas === 1 ? '' : 's'})</span>` : ''}${sucursalVistaActiva === Number(s.id) ? ' <span class="badge badge-info">Viendo</span>' : ''}${s.clave_maestra_configurada ? '' : ' <span class="badge badge-warning">Sin clave</span>'}${s.razon_social ? `<div class="muted" style="font-size:12px;">${escapeHtml(s.razon_social)}</div>` : ''}</td>
    <td>${esPrincipal ? '-' : escapeHtml(s.sucursal_padre_nombre || 'Sucursal Principal')}</td>
    <td>${escapeHtml(s.ciudad || '-')}</td>
    <td class="muted">${escapeHtml(contacto)}</td>
    <td>${Number(s.bodegas) || 0}</td>
    <td><span class="badge ${Number(s.activa) === 0 ? 'badge-danger' : 'badge-success'}">${Number(s.activa) === 0 ? 'Inactiva' : 'Activa'}</span></td>
    ${permisosSucursales.puedeEditar ? `<td style="text-align:right;white-space:nowrap;">
      <button class="btn btn-ghost" style="padding:6px 9px;" title="Clave maestra" onclick="abrirClaveSucursal(${s.id})"><i class="ri-key-2-line"></i></button>
      ${esPrincipal ? '<span class="muted" style="font-size:12px;">Base del negocio</span>' : `<button class="btn btn-ghost" style="padding:6px 9px;" title="Editar" onclick="editarSucursalDesdeUI(${s.id})"><i class="ri-edit-line"></i></button>
      <button class="btn btn-ghost" style="padding:6px 9px;color:var(--danger);" title="Eliminar" onclick="eliminarSucursalDesdeUI(${s.id})"><i class="ri-delete-bin-line"></i></button>`}
    </td>` : '<td class="muted" style="text-align:right;">Solo lectura</td>'}
  </tr>`;
  }).join('') : '<tr><td colspan="7"><div style="padding:18px;text-align:center;color:var(--text-tertiary);">No hay sucursales registradas</div></td></tr>';
}

async function cargarBodegasTabla(){
  bodegasCache = await window.api.getBodegas(negocioId);
  const tbody = document.getElementById('tablaBodegas');
  if(tbody){
    tbody.innerHTML = bodegasCache.length ? bodegasCache.map(b => `<tr>
      <td>${escapeHtml(b.sucursal_nombre || '-')}</td>
      <td style="font-weight:600;">${escapeHtml(b.nombre)}</td>
      <td>${escapeHtml(b.tipo || 'general')}</td>
      <td>${Number(b.unidades) || 0}</td>
      <td><span class="badge ${Number(b.activa) === 0 ? 'badge-danger' : 'badge-success'}">${Number(b.activa) === 0 ? 'Inactiva' : 'Activa'}</span></td>
      ${permisosSucursales.puedeEditar ? `<td style="text-align:right;white-space:nowrap;">
        <button class="btn btn-ghost" style="padding:6px 9px;" title="Editar" onclick="editarBodegaDesdeUI(${b.id})"><i class="ri-edit-line"></i></button>
        <button class="btn btn-ghost" style="padding:6px 9px;color:var(--danger);" title="Eliminar" onclick="eliminarBodegaDesdeUI(${b.id})"><i class="ri-delete-bin-line"></i></button>
      </td>` : '<td class="muted" style="text-align:right;">Solo lectura</td>'}
    </tr>`).join('') : '<tr><td colspan="6"><div style="padding:18px;text-align:center;color:var(--text-tertiary);">No hay bodegas registradas</div></td></tr>';
  }
  const selSucursal = document.getElementById('bodegaSucursal');
  if(selSucursal) selSucursal.innerHTML = sucursalesCache.filter(s => Number(s.activa) !== 0).map(s => `<option value="${s.id}">${escapeHtml(s.nombre)}</option>`).join('');
  await llenarSelectoresBodegas();
}

async function llenarSelectoresBodegas(){
  const selects = ['transferenciaOrigen', 'transferenciaDestino'];
  for(const id of selects){
    const sel = document.getElementById(id);
    if(sel) sel.innerHTML = bodegasCache.filter(b => Number(b.activa) !== 0).map(b => `<option value="${b.id}">${escapeHtml(b.sucursal_nombre || '')} · ${escapeHtml(b.nombre)}</option>`).join('');
  }
  await actualizarProductosTransferencia();
  renderItemsTransferencia();
}

async function actualizarProductosTransferencia(){
  const origen = document.getElementById('transferenciaOrigen');
  const sel = document.getElementById('transferenciaProducto');
  if(!origen || !sel) return;
  let stock = [];
  try { stock = await window.api.getStockBodegas(negocioId) || []; } catch(e) { stock = []; }
  const bodegaId = Number(origen.value);
  const items = stock.filter(r => Number(r.bodega_id) === bodegaId && Number(r.cantidad) > 0);
  sel.innerHTML = items.length
    ? items.map(r => `<option value="${r.producto_id}">${escapeHtml(r.producto_nombre)} · disp. ${Number(r.cantidad)}</option>`).join('')
    : '<option value="">Sin productos con stock en esta bodega</option>';
}

async function cargarTransferenciasTabla(){
  transferenciasCache = await window.api.getTransferencias(negocioId);
  const tbody = document.getElementById('tablaTransferencias');
  if(!tbody) return;
  tbody.innerHTML = transferenciasCache.length ? transferenciasCache.map(t => `<tr>
    <td>#${t.id}</td>
    <td>${escapeHtml(t.fecha_local || t.creado_en || '-')}</td>
    <td>${escapeHtml(t.sucursal_origen || '-')} · ${escapeHtml(t.bodega_origen || '-')}</td>
    <td>${escapeHtml(t.sucursal_destino || '-')} · ${escapeHtml(t.bodega_destino || '-')}</td>
    <td>${(t.items || []).length}</td>
    <td>${escapeHtml(t.usuario_nombre || '-')}</td>
  </tr>`).join('') : '<tr><td colspan="6"><div style="padding:18px;text-align:center;color:var(--text-tertiary);">No hay transferencias registradas</div></td></tr>';
}

function renderItemsTransferencia(){
  const tbody = document.getElementById('tablaItemsTransferencia');
  if(!tbody) return;
  tbody.innerHTML = transferenciaItems.length ? transferenciaItems.map((i, idx) => `<tr>
    <td>${escapeHtml(i.nombre)}</td>
    <td>${Number(i.cantidad).toFixed(2)}</td>
    <td style="text-align:right;"><button class="btn btn-ghost" style="padding:5px 8px;color:var(--danger);" onclick="quitarItemTransferenciaDesdeUI(${idx})"><i class="ri-close-line"></i></button></td>
  </tr>`).join('') : '<tr><td colspan="3"><div style="padding:14px;text-align:center;color:var(--text-tertiary);">Agrega productos a la transferencia</div></td></tr>';
}

function agregarItemTransferenciaDesdeUI(){
  const sel = document.getElementById('transferenciaProducto');
  const cantidad = Number(document.getElementById('transferenciaCantidad').value);
  if(!sel || !sel.value) return alert('Selecciona un producto');
  if(!Number.isFinite(cantidad) || cantidad <= 0) return alert('Indica una cantidad válida');
  const textoOpcion = sel.options[sel.selectedIndex] ? sel.options[sel.selectedIndex].text : '';
  const nombre = textoOpcion.split(' · disp.')[0] || textoOpcion;
  transferenciaItems.push({ producto_id: Number(sel.value), nombre, cantidad });
  document.getElementById('transferenciaCantidad').value = '';
  renderItemsTransferencia();
}

function quitarItemTransferenciaDesdeUI(indice){
  transferenciaItems.splice(Number(indice), 1);
  renderItemsTransferencia();
}

async function registrarTransferenciaDesdeUI(){
  const origen = document.getElementById('transferenciaOrigen').value;
  const destino = document.getElementById('transferenciaDestino').value;
  if(!origen || !destino || Number(origen) === Number(destino)) return alert('Selecciona bodegas de origen y destino diferentes');
  if(!transferenciaItems.length) return alert('Agrega al menos un producto');
  const res = await window.api.registrarTransferencia(negocioId, {
    bodega_origen_id: Number(origen),
    bodega_destino_id: Number(destino),
    motivo: document.getElementById('transferenciaMotivo').value.trim(),
    items: transferenciaItems
  });
  if(!res.success) return alert(res.error || 'No se pudo registrar la transferencia');
  transferenciaItems = [];
  document.getElementById('transferenciaMotivo').value = '';
  alert('Transferencia registrada correctamente');
  await cargarSucursales();
  await cargarProductos();
}

const camposSucursalModalUI = ['msNombre','msCodigo','msRazonSocial','msPropietario','msDireccion','msCiudad','msTelefono','msWhatsapp','msCorreo','msRfc'];

function abrirSucursalModal(){
  document.getElementById('msId').value = '';
  camposSucursalModalUI.forEach(id => document.getElementById(id).value = '');
  document.getElementById('sucModalTitulo').textContent = 'Registrar Sucursal';
  const btn = document.getElementById('sucModalGuardar');
  if(btn) btn.innerHTML = '<i class="ri-add-line"></i> Registrar';
  document.getElementById('modalSucursal').classList.add('active');
}

function editarSucursalDesdeUI(id){
  const s = sucursalesCache.find(x => Number(x.id) === Number(id));
  if(!s) return;
  document.getElementById('msId').value = s.id;
  document.getElementById('msNombre').value = s.nombre || '';
  document.getElementById('msCodigo').value = s.codigo || '';
  document.getElementById('msRazonSocial').value = s.razon_social || '';
  document.getElementById('msPropietario').value = s.propietario || '';
  document.getElementById('msDireccion').value = s.direccion || '';
  document.getElementById('msCiudad').value = s.ciudad || '';
  document.getElementById('msTelefono').value = s.telefono || '';
  document.getElementById('msWhatsapp').value = s.whatsapp || '';
  document.getElementById('msCorreo').value = s.correo || '';
  document.getElementById('msRfc').value = s.rfc || '';
  document.getElementById('sucModalTitulo').textContent = 'Editar Sucursal';
  const btn = document.getElementById('sucModalGuardar');
  if(btn) btn.innerHTML = '<i class="ri-save-line"></i> Guardar cambios';
  document.getElementById('modalSucursal').classList.add('active');
}

async function guardarSucursalModalUI(){
  const id = Number(document.getElementById('msId').value);
  const data = {
    nombre: document.getElementById('msNombre').value.trim(),
    codigo: document.getElementById('msCodigo').value.trim(),
    razon_social: document.getElementById('msRazonSocial').value.trim(),
    propietario: document.getElementById('msPropietario').value.trim(),
    direccion: document.getElementById('msDireccion').value.trim(),
    ciudad: document.getElementById('msCiudad').value.trim(),
    telefono: document.getElementById('msTelefono').value.trim(),
    whatsapp: document.getElementById('msWhatsapp').value.trim(),
    correo: document.getElementById('msCorreo').value.trim(),
    rfc: document.getElementById('msRfc').value.trim()
  };
  if(!data.nombre) return alert('Escribe el nombre de la sucursal');
  let res;
  if(id){
    const actual = sucursalesCache.find(x => Number(x.id) === id);
    res = await window.api.updateSucursal(negocioId, Object.assign({ id, activa: actual && Number(actual.activa) === 0 ? '0' : 1 }, data));
  } else {
    res = await window.api.addSucursal(negocioId, data);
  }
  if(!res || !res.success) return alert((res && res.error) || 'No se pudo guardar la sucursal');
  cerrarModal('modalSucursal');
  await cargarSucursales();
}

async function eliminarSucursalDesdeUI(id){
  const s = sucursalesCache.find(x => Number(x.id) === Number(id));
  if(!confirm('¿Eliminar la sucursal "' + (s ? s.nombre : id) + '"?')) return;
  const res = await window.api.deleteSucursal(negocioId, Number(id));
  if(!res.success) return alert(res.error || 'No se pudo eliminar la sucursal');
  await cargarSucursales();
}

var sucursalVistaActiva = null;

function aplicarBannerSucursalVista(estado){
  sucursalVistaActiva = estado && estado.sucursalId ? Number(estado.sucursalId) : null;
  const banner = document.getElementById('sucursalVistaBanner');
  const texto = document.getElementById('sucursalVistaTexto');
  const inicioAccion = document.getElementById('inicioSucursalVista');
  if(inicioAccion) inicioAccion.style.display = sucursalVistaActiva ? '' : 'none';
  if(!banner || !texto) return;
  if(sucursalVistaActiva){
    texto.innerHTML = '<i class="ri-store-3-line"></i> Viendo la sucursal <strong>' + escapeHtml(estado.nombre || '') + '</strong>';
    banner.style.display = 'flex';
  } else {
    texto.innerHTML = '';
    banner.style.display = 'none';
  }
}

async function cargarVistaSucursalBanner(){
  try {
    const estado = await window.api.getSucursalVistaEstado();
    if(estado && estado.success) aplicarBannerSucursalVista(estado.sucursalId ? estado : null);
  } catch(e) {}
}

async function entrarVistaSucursal(id){
  const res = await window.api.entrarSucursalVista(negocioId, Number(id));
  if(!res || !res.success) return alert((res && res.error) || 'No se pudo entrar a la sucursal');
  aplicarBannerSucursalVista(res);
  activarVista('inicio');
}

function volverDashboardSucursal(){
  activarVista('inicio');
}

async function salirVistaSucursal(){
  const res = await window.api.salirSucursalVista();
  if(!res || !res.success) return alert((res && res.error) || 'No se pudo salir de la sucursal');
  aplicarBannerSucursalVista(null);
  activarVista('inicio');
}

async function abrirClaveSucursal(id){
  const estado = await window.api.getSucursalClaveEstado(negocioId, Number(id));
  if(!estado || !estado.success) return alert((estado && estado.error) || 'No se pudo consultar la clave de la sucursal');
  document.getElementById('csSucursalId').value = estado.sucursalId;
  document.getElementById('csNombre').textContent = estado.nombre || 'sucursal';
  document.getElementById('csActual').value = estado.configurada ? (estado.password || 'Configurada (no visible)') : 'Sin configurar';
  document.getElementById('csNueva').value = '';
  document.getElementById('csConfirmar').value = '';
  document.getElementById('modalClaveSucursal').classList.add('active');
}

async function guardarClaveSucursal(){
  const sucursalId = Number(document.getElementById('csSucursalId').value);
  const password = document.getElementById('csNueva').value;
  const confirmar = document.getElementById('csConfirmar').value;
  if(!sucursalId) return alert('Selecciona una sucursal');
  if(password.length < 8) return alert('La clave maestra debe tener al menos 8 caracteres');
  if(password !== confirmar) return alert('Las claves no coinciden');
  const res = await window.api.cambiarSucursalClave({ negocioId, sucursalId, password });
  if(!res || !res.success) return alert((res && res.error) || 'No se pudo guardar la clave maestra');
  cerrarModal('modalClaveSucursal');
  await cargarSucursalesTabla();
  alert('Clave maestra de la sucursal actualizada');
}

async function quitarClaveSucursal(){
  const sucursalId = Number(document.getElementById('csSucursalId').value);
  if(!sucursalId) return;
  if(!confirm('¿Quitar la clave maestra de esta sucursal?')) return;
  const res = await window.api.cambiarSucursalClave({ negocioId, sucursalId, quitar: true });
  if(!res || !res.success) return alert((res && res.error) || 'No se pudo quitar la clave maestra');
  cerrarModal('modalClaveSucursal');
  await cargarSucursalesTabla();
}

let bodegaEditandoId = null;

async function guardarBodegaDesdeUI(){
  if(bodegaEditandoId) return actualizarBodegaDesdeUI(bodegaEditandoId);
  const nombre = document.getElementById('bodegaNombre').value.trim();
  const sucursalId = document.getElementById('bodegaSucursal').value;
  if(!nombre) return alert('Escribe el nombre de la bodega');
  if(!sucursalId) return alert('Selecciona la sucursal');
  const res = await window.api.addBodega(negocioId, {
    sucursal_id: Number(sucursalId),
    nombre,
    codigo: document.getElementById('bodegaCodigo').value.trim(),
    tipo: document.getElementById('bodegaTipo').value.trim() || 'general'
  });
  if(!res.success) return alert(res.error || 'No se pudo guardar la bodega');
  ['bodegaNombre','bodegaCodigo','bodegaTipo'].forEach(id => document.getElementById(id).value = '');
  await cargarSucursales();
}

function editarBodegaDesdeUI(id){
  const b = bodegasCache.find(x => Number(x.id) === Number(id));
  if(!b) return;
  bodegaEditandoId = Number(b.id);
  document.getElementById('bodegaSucursal').value = b.sucursal_id;
  document.getElementById('bodegaNombre').value = b.nombre || '';
  document.getElementById('bodegaCodigo').value = b.codigo || '';
  document.getElementById('bodegaTipo').value = b.tipo || '';
}

async function actualizarBodegaDesdeUI(id){
  const b = bodegasCache.find(x => Number(x.id) === Number(id));
  const nombre = document.getElementById('bodegaNombre').value.trim();
  if(!nombre) return alert('Escribe el nombre de la bodega');
  const res = await window.api.updateBodega(negocioId, {
    id: Number(id),
    nombre,
    codigo: document.getElementById('bodegaCodigo').value.trim(),
    tipo: document.getElementById('bodegaTipo').value.trim() || 'general',
    activa: b && Number(b.activa) === 0 ? 0 : 1
  });
  if(!res.success) return alert(res.error || 'No se pudo actualizar la bodega');
  bodegaEditandoId = null;
  ['bodegaNombre','bodegaCodigo','bodegaTipo'].forEach(id => document.getElementById(id).value = '');
  await cargarSucursales();
}

async function eliminarBodegaDesdeUI(id){
  const b = bodegasCache.find(x => Number(x.id) === Number(id));
  if(!confirm('¿Eliminar la bodega "' + (b ? b.nombre : id) + '"?')) return;
  const res = await window.api.deleteBodega(negocioId, Number(id));
  if(!res.success) return alert(res.error || 'No se pudo eliminar la bodega');
  await cargarSucursales();
}

async function prepararDestinoVenta(){
  const wrap = document.getElementById('destinoVentaWrap');
  if(!wrap) return;
  if(!puedeVerVista('sucursales')){ wrap.style.display = 'none'; return; }
  const selSucursal = document.getElementById('ventaSucursal');
  const anterior = selSucursal ? selSucursal.value : '';
  const sucursales = Array.isArray(sucursalesCache) && sucursalesCache.length ? sucursalesCache : await window.api.getSucursales(negocioId);
  if(!sucursalesCache.length) sucursalesCache = sucursales;
  if(!sucursales.length){ wrap.style.display = 'none'; return; }
  const activas = sucursales.filter(s => Number(s.activa) !== 0);
  selSucursal.innerHTML = activas.map(s => `<option value="${s.id}">${escapeHtml(s.nombre)}</option>`).join('');
  if(anterior && activas.some(s => Number(s.id) === Number(anterior))) selSucursal.value = anterior;
  else {
    const principal = activas.find(s => Number(s.es_principal) === 1) || activas[0];
    if(principal) selSucursal.value = principal.id;
  }
  wrap.style.display = 'flex';
  await cargarBodegasVenta();
}

async function cargarBodegasVenta(){
  const selSucursal = document.getElementById('ventaSucursal');
  const selBodega = document.getElementById('ventaBodega');
  if(!selSucursal || !selBodega || !selSucursal.value) return;
  const anterior = selBodega.value;
  const bodegas = await window.api.getBodegas(negocioId, { sucursal_id: Number(selSucursal.value) });
  selBodega.innerHTML = bodegas.filter(b => Number(b.activa) !== 0).map(b => `<option value="${b.id}">${escapeHtml(b.nombre)}</option>`).join('');
  if(anterior && bodegas.some(b => Number(b.id) === Number(anterior))) selBodega.value = anterior;
}

async function prepararDestinoCompra(){
  const wrap = document.getElementById('destinoCompraWrap');
  if(!wrap) return;
  if(!puedeVerVista('sucursales')){ wrap.style.display = 'none'; return; }
  const selSucursal = document.getElementById('compraSucursal');
  const sucursales = Array.isArray(sucursalesCache) && sucursalesCache.length ? sucursalesCache : await window.api.getSucursales(negocioId);
  if(!sucursalesCache.length) sucursalesCache = sucursales;
  const activas = sucursales.filter(s => Number(s.activa) !== 0);
  selSucursal.innerHTML = activas.map(s => `<option value="${s.id}">${escapeHtml(s.nombre)}</option>`).join('');
  const principal = activas.find(s => Number(s.es_principal) === 1) || activas[0];
  if(principal) selSucursal.value = principal.id;
  wrap.style.display = 'flex';
  await cargarBodegasCompra();
}

async function cargarBodegasCompra(){
  const selSucursal = document.getElementById('compraSucursal');
  const selBodega = document.getElementById('compraBodega');
  if(!selSucursal || !selBodega || !selSucursal.value) return;
  const bodegas = await window.api.getBodegas(negocioId, { sucursal_id: Number(selSucursal.value) });
  selBodega.innerHTML = bodegas.filter(b => Number(b.activa) !== 0).map(b => `<option value="${b.id}">${escapeHtml(b.nombre)}</option>`).join('');
}

function obtenerDestinoVenta(){
  if(!puedeVerVista('sucursales')) return {};
  const sucursal = document.getElementById('ventaSucursal');
  const bodega = document.getElementById('ventaBodega');
  return {
    sucursal_id: sucursal && sucursal.value ? Number(sucursal.value) : null,
    bodega_id: bodega && bodega.value ? Number(bodega.value) : null
  };
}

function obtenerDestinoCompra(){
  if(!puedeVerVista('sucursales')) return {};
  const sucursal = document.getElementById('compraSucursal');
  const bodega = document.getElementById('compraBodega');
  return {
    sucursal_id: sucursal && sucursal.value ? Number(sucursal.value) : null,
    bodega_id: bodega && bodega.value ? Number(bodega.value) : null
  };
}

async function cargarDevoluciones(){
  if(!puedeVerVista('historial')) return;
  const filas = await window.api.getDevoluciones(negocioId, {}).catch(() => []);
  devolucionesCache = filas || [];
  const tb = document.getElementById('tablaDevoluciones');
  if(!tb) return;
  tb.innerHTML = devolucionesCache.length ? devolucionesCache.map(d => {
    const metodo = d.metodo === 'nota_credito' ? 'Nota de crédito' : 'Efectivo';
    return `<tr>
      <td style="color:var(--text-secondary);font-size:12px;">${escapeHtml(d.fecha_local || '-')}</td>
      <td style="font-weight:600;color:var(--accent);">#${d.venta_id}</td>
      <td>${escapeHtml(d.motivo || '-')}</td>
      <td><span class="badge ${d.metodo === 'nota_credito' ? 'badge-warning' : 'badge-success'}">${escapeHtml(metodo)}</span></td>
      <td style="font-weight:600;color:var(--danger);">$${Number(d.total||0).toFixed(2)}</td>
      <td style="color:var(--text-secondary);font-size:12px;">${escapeHtml(d.usuario_nombre || '-')}</td>
    </tr>`;
  }).join('') : '<tr><td colspan="6"><div style="padding:22px;text-align:center;color:var(--text-tertiary);">Sin devoluciones registradas</div></td></tr>';
}

async function abrirModalDevolucion(ventaId){
  if(!ventaId) return;
  let data = (facturaActual && facturaActual.venta && Number(facturaActual.venta.id) === Number(ventaId)) ? facturaActual : null;
  if(!data){
    const res = await window.api.facturaObtener(negocioId, ventaId);
    if(!res || !res.success){ alert((res && res.error) || 'No se pudo cargar el comprobante'); return; }
    data = res;
  }
  const devueltos = await window.api.getDevoluciones(negocioId, { venta_id: ventaId }).catch(() => []);
  const previos = new Map();
  (devueltos || []).forEach(dv => (dv.items || []).forEach(it => {
    const k = String(it.producto_id);
    previos.set(k, (previos.get(k) || 0) + Number(it.cantidad || 0));
  }));
  devolucionActual = { data, previos };
  const items = data.items || [];
  const agrupado = new Map();
  items.forEach(it => {
    const k = String(it.producto_id);
    const fila = agrupado.get(k) || { producto_id: it.producto_id, nombre: it.nombre, vendido: 0, valor: 0 };
    fila.vendido += Number(it.cantidad || 0);
    fila.valor += Number(it.precio_unitario || 0) * Number(it.cantidad || 0);
    agrupado.set(k, fila);
  });
  document.getElementById('devolucionVentaId').value = ventaId;
  document.getElementById('devolucionFolio').textContent = '#' + ventaId + ' · ' + (data.venta && data.venta.fecha ? data.venta.fecha : '');
  document.getElementById('devolucionMotivo').value = '';
  document.getElementById('devolucionMetodo').value = 'efectivo';
  const tbody = document.getElementById('devolucionItems');
  tbody.innerHTML = [...agrupado.values()].map(it => {
    const ya = previos.get(String(it.producto_id)) || 0;
    const disponible = Math.max(0, it.vendido - ya);
    const precio = it.vendido ? it.valor / it.vendido : 0;
    return `<tr data-producto="${it.producto_id}" data-precio="${precio}" data-disponible="${disponible}">
      <td>${escapeHtml(it.nombre)}</td>
      <td>${it.vendido}</td>
      <td>${ya}</td>
      <td><input type="number" class="form-input devolucion-cantidad" min="0" max="${disponible}" step="0.01" value="0" ${disponible <= 0 ? 'disabled' : ''} oninput="calcularTotalDevolucion()"></td>
      <td>$${precio.toFixed(2)}</td>
      <td class="dev-subtotal">$0.00</td>
    </tr>`;
  }).join('') || '<tr><td colspan="6"><div style="padding:18px;text-align:center;color:var(--text-tertiary);">Este comprobante no tiene productos para devolver</div></td></tr>';
  calcularTotalDevolucion();
  document.getElementById('modalDevolucion').classList.add('active');
}

function calcularTotalDevolucion(){
  let total = 0;
  document.querySelectorAll('#devolucionItems tr[data-producto]').forEach(tr => {
    const precio = Number(tr.dataset.precio) || 0;
    const disponible = Number(tr.dataset.disponible) || 0;
    const input = tr.querySelector('.devolucion-cantidad');
    if(!input) return;
    let cantidad = Number(input.value) || 0;
    if(cantidad < 0) cantidad = 0;
    if(cantidad > disponible){ cantidad = disponible; input.value = disponible; }
    const subtotal = cantidad * precio;
    total += subtotal;
    const celda = tr.querySelector('.dev-subtotal');
    if(celda) celda.textContent = '$' + subtotal.toFixed(2);
  });
  const el = document.getElementById('devolucionTotal');
  if(el) el.textContent = '$' + total.toFixed(2);
  return total;
}

async function guardarDevolucion(){
  if(devolucionEnProceso) return;
  devolucionEnProceso = true;
  const guardarBtn = document.getElementById('guardarDevolucionBtn');
  if(guardarBtn) guardarBtn.disabled = true;
  try {
  const ventaId = Number(document.getElementById('devolucionVentaId').value);
  const items = [];
  document.querySelectorAll('#devolucionItems tr[data-producto]').forEach(tr => {
    const input = tr.querySelector('.devolucion-cantidad');
    const cantidad = input ? Number(input.value) || 0 : 0;
    if(cantidad > 0) items.push({ producto_id: Number(tr.dataset.producto), cantidad });
  });
  if(!items.length){ alert('Indica al menos una cantidad a devolver'); return; }
  const total = calcularTotalDevolucion();
  if(!confirm('¿Registrar devolución por $' + total.toFixed(2) + '? Se devolverá el stock al inventario.')) return;
  const res = await window.api.registrarDevolucion(negocioId, {
    venta_id: ventaId,
    motivo: document.getElementById('devolucionMotivo').value.trim(),
    metodo: document.getElementById('devolucionMetodo').value,
    items
  });
  if(!res.success){ alert(res.error || 'No se pudo registrar la devolución'); return; }
  cerrarModal('modalDevolucion');
  alert('Devolución registrada por $' + Number(res.total || total).toFixed(2));
  cargarVentas();
  cargarDevoluciones();
  cargarCaja();
  cargarInicio();
  cargarProductos();
  } finally {
    devolucionEnProceso = false;
    if(guardarBtn) guardarBtn.disabled = false;
  }
}

// ==================== LECTOR DE CÓDIGO DE BARRAS ====================
let barcodeBuffer = '';
let barcodeTimer = null;
let barcodeUltimaTecla = 0;

function limpiarBuscadorProductos(){
  const buscador = document.getElementById('buscarProducto');
  if(buscador && buscador.value){
    buscador.value = '';
    buscador.dispatchEvent(new Event('input', { bubbles: true }));
  }
}

function procesarCodigoBarras(codigo){
  const producto = productos.find(p => String(p.codigo || '').trim() === codigo || String(p.id) === codigo);
  if(!producto){
    if(/^\d{6,}$/.test(codigo)) alert('Código no encontrado: ' + codigo);
    return;
  }
  const disponible = Number(producto.stock || 0) - cantidadEnCarrito(producto.id);
  if(disponible <= 0){ alert('Producto sin stock disponible'); return; }
  const respuesta = prompt(`Producto: ${producto.nombre}\nDisponible: ${disponible}\n¿Cuántas unidades desea agregar?`, '1');
  if(respuesta === null) return;
  const unidades = Number(String(respuesta).trim());
  if(agregarProductoAlCarrito(producto, unidades)) limpiarBuscadorProductos();
}

function zonaValidaParaLector(){
  if(!puedeVerVista('venta')) return false;
  const activo = document.activeElement;
  if(!activo) return true;
  if(activo.isContentEditable) return false;
  const tag = activo.tagName;
  if(tag === 'INPUT') return activo.id === 'buscarProducto';
  return tag !== 'TEXTAREA' && tag !== 'SELECT';
}

document.addEventListener('keydown', (e) => {
  if(!zonaValidaParaLector()) return;
  if(e.key === 'Enter'){
    const codigo = barcodeBuffer.trim();
    const coincideProducto = productos.some(p => String(p.codigo || '').trim() === codigo);
    const esLectura = Boolean(codigo) && (coincideProducto || /^\d{6,}$/.test(codigo)) && Date.now() - barcodeUltimaTecla <= 300;
    barcodeBuffer = '';
    barcodeUltimaTecla = 0;
    clearTimeout(barcodeTimer);
    if(!esLectura) return;
    procesarCodigoBarras(codigo);
    e.preventDefault();
    return;
  }
  if(e.key.length === 1 && !/\s/.test(e.key)){
    const ahora = Date.now();
    const intervalo = barcodeUltimaTecla ? ahora - barcodeUltimaTecla : 0;
    barcodeBuffer += e.key;
    barcodeUltimaTecla = ahora;
    clearTimeout(barcodeTimer);
    barcodeTimer = setTimeout(() => {
      barcodeBuffer = '';
      barcodeUltimaTecla = 0;
    }, 900);
    // Solo se bloquea el tecleo normal si la ráfaga parece de un lector
    // (teclas muy seguidas). Antes se bloqueaba siempre el buscador de productos.
    const enBuscador = document.activeElement && document.activeElement.id === 'buscarProducto';
    if(enBuscador && intervalo > 0 && intervalo < 50) e.preventDefault();
  }
});

let updReqInfo = null;
let updReqBusy = false;

function abrirAvisoActualizacion(info){
  if(!info) return;
  updReqInfo = info;
  const modal = document.getElementById('modalUpdateRequired');
  if(!modal) return;
  const puedeInstalar = Boolean(esAdmin);
  const mensaje = modal.querySelector('.modal-body > p');
  if(mensaje) mensaje.textContent = puedeInstalar
    ? 'El administrador publicó una versión nueva. Debes instalarla para continuar usando el sistema.'
    : 'Hay una actualización obligatoria pendiente. Solicita al administrador que la instale para continuar.';
  const detalle = document.getElementById('updReqDetalle');
  if(detalle) detalle.innerHTML = '<i class="ri-error-warning-line"></i> Versión ' + escapeHtml(info.version || '') +
    (info.current ? ' · instalada ' + escapeHtml(info.current) : '');
  const notas = document.getElementById('updReqNotas');
  if(notas) notas.textContent = info.notes || 'Actualización necesaria para continuar.';
  const error = document.getElementById('updReqError');
  if(error){ error.style.display = 'none'; error.textContent = ''; }
  const btn = document.getElementById('updReqBtn');
  if(btn){
    btn.disabled = false;
    btn.style.display = puedeInstalar ? '' : 'none';
  }
  const wrap = document.getElementById('updReqProgressWrap');
  if(wrap) wrap.style.display = 'none';
  const barra = document.getElementById('updReqProgressBar');
  if(barra) barra.style.width = '0%';
  modal.classList.add('active');
}

function actualizarProgresoAviso(p){
  const modal = document.getElementById('modalUpdateRequired');
  if(!modal || !modal.classList.contains('active') || !p) return;
  const wrap = document.getElementById('updReqProgressWrap');
  const texto = document.getElementById('updReqProgressText');
  const barra = document.getElementById('updReqProgressBar');
  if(wrap) wrap.style.display = 'block';
  if(barra && typeof p.percent === 'number') barra.style.width = Math.max(0, Math.min(100, p.percent)) + '%';
  if(texto){
    if(p.phase === 'check') texto.textContent = 'Revisando actualizaciones...';
    else if(p.phase === 'download') texto.textContent = 'Descargando... ' + Math.round(p.percent || 0) + '%';
    else if(p.phase === 'download-ok') texto.textContent = 'Descarga verificada. Preparando instalación...';
  }
}

async function actualizarAhoraDesdeAviso(){
  if(updReqBusy) return;
  updReqBusy = true;
  const btn = document.getElementById('updReqBtn');
  if(btn) btn.disabled = true;
  const error = document.getElementById('updReqError');
  if(error){ error.style.display = 'none'; error.textContent = ''; }
  const wrap = document.getElementById('updReqProgressWrap');
  if(wrap) wrap.style.display = 'block';
  const texto = document.getElementById('updReqProgressText');
  if(texto) texto.textContent = 'Descargando instalador...';
  try {
    const descarga = await window.api.updateDownload();
    if(!descarga || !descarga.success) throw new Error((descarga && descarga.error) || 'No se pudo descargar la actualización.');
    if(texto) texto.textContent = 'Descarga verificada. Creando respaldo e instalando...';
    const instalacion = await window.api.updateInstall();
    if(!instalacion || !instalacion.success) throw new Error((instalacion && instalacion.error) || 'No se pudo instalar la actualización.');
    if(texto) texto.textContent = 'Instalando... la aplicación se reiniciará sola.';
  } catch(e) {
    if(error){ error.style.display = 'block'; error.textContent = e.message || String(e); }
    if(btn) btn.disabled = false;
    if(texto) texto.textContent = '';
  } finally {
    updReqBusy = false;
  }
}

async function revisarActualizacionObligatoria(){
  try {
    const revision = await window.api.updateCheck();
    if(revision && revision.ok && revision.available && revision.required) abrirAvisoActualizacion(revision);
  } catch(e){}
}

if(window.api && window.api.onUpdateRequired){
  window.api.onUpdateRequired(function(info){ abrirAvisoActualizacion(info); });
}
if(window.api && window.api.onUpdateProgress){
  window.api.onUpdateProgress(function(p){ actualizarProgresoAviso(p); });
}
revisarActualizacionObligatoria();

cargarIvaConfigs();
cargarProductos();
prepararDestinoVenta();
cargarCategorias();
cargarCaja();
cargarClientesCobro();
if(puedeVerVista('clientes')) cargarClientes();
if(puedeVerVista('reportes')) cargarReportes();
if(puedeVerVista('inicio')) cargarInicio();
if(puedeVerVista('gastos')) cargarGastos();
cargarMesasVenta();
cargarMeseros();
cargarMetodosPago().then(cargarNotificaciones);
document.getElementById('filtroFecha').value = fechaHoyLocal();
if(puedeVerVista('historial')) cargarHistorial();
renderCarrito();
setInterval(cargarNotificaciones, 60000);
setInterval(() => {
  const vistaCaja = document.getElementById('view-caja');
  if(vistaCaja && vistaCaja.classList.contains('active')) cargarCaja();
}, 15000);
window.addEventListener('focus', () => {
  cargarNotificaciones();
  cargarCaja();
  const vistaInicio = document.getElementById('view-inicio');
  if(vistaInicio && vistaInicio.classList.contains('active')) cargarInicio();
});

// --- Protección contra doble envío ---------------------------------------
// Envuelve acciones que escriben en la base: mientras una ejecución está en
// curso (esperando al proceso principal), un segundo clic se ignora en lugar
// de duplicar la compra, el abono o el producto.
(function bloquearReentrada(nombres){
  nombres.forEach((nombre) => {
    const original = window[nombre];
    if (typeof original !== 'function' || original.__reentrada) return;
    let enCurso = false;
    const envuelta = async function (...args) {
      if (enCurso) return;
      enCurso = true;
      try { return await original.apply(this, args); }
      finally { enCurso = false; }
    };
    envuelta.__reentrada = true;
    window[nombre] = envuelta;
  });
})([
  'guardarCompra', 'guardarAbono', 'guardarProducto', 'guardarClienteApp', 'guardarGasto',
  'guardarMetodoPago', 'guardarUsuario', 'guardarMesero', 'guardarMesa', 'guardarCategoria',
  'guardarProveedor', 'guardarPagoProveedor', 'guardarMovimientoCaja', 'registrarTransferenciaDesdeUI',
  'guardarSucursalModalUI', 'guardarBodegaDesdeUI', 'guardarClaveSucursal', 'guardarFacturaEditada',
  'confirmarEliminarFactura', 'guardarClaveMaestra'
]);
