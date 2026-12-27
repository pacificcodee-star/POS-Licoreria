var user = {};
try { user = JSON.parse(sessionStorage.getItem('user') || '{}'); } catch (e) { user = {}; }
if (!user || user.tipo !== 'root') {
  try { window.location.replace('login.html'); } catch (e) {}
}

if (window.api && window.api.onSesionCerrada) {
  window.api.onSesionCerrada(function () {
    try { sessionStorage.clear(); } catch (e) {}
    try { window.location.replace('login.html?salir=' + Date.now()); } catch (e) { window.location.href = 'login.html'; }
  });
}
if (window.api && window.api.onLicenciaBloqueada) {
  window.api.onLicenciaBloqueada(function (info) {
    try { sessionStorage.clear(); } catch (e) {}
    try { sessionStorage.setItem('licenciaBloqueo', JSON.stringify(info || {})); } catch (e) {}
    try { window.location.replace('login.html?bloqueo=' + Date.now()); } catch (e) { window.location.href = 'login.html'; }
  });
}
if (window.api && typeof window.api.rendererError === 'function') {
  window.addEventListener('error', function (event) {
    window.api.rendererError({ origen: 'root', mensaje: event.message || 'error', archivo: event.filename || '', linea: event.lineno || 0 });
  });
  window.addEventListener('unhandledrejection', function (event) {
    var motivo = event.reason && event.reason.message ? event.reason.message : String(event.reason || 'promesa rechazada');
    window.api.rendererError({ origen: 'root', mensaje: motivo });
  });
}

var updReqInfoRoot = null;
var updReqBusyRoot = false;
function abrirAvisoActualizacionRoot(info){
  if(!info) return;
  updReqInfoRoot = info;
  var modal = document.getElementById('modalUpdateRequiredRoot');
  if(!modal) return;
  var detalle = document.getElementById('updReqDetalleRoot');
  if(detalle) detalle.textContent = 'Versión ' + (info.version || '') + (info.current ? ' · instalada ' + info.current : '');
  var notas = document.getElementById('updReqNotasRoot');
  if(notas) notas.textContent = info.notes || 'Actualización necesaria para continuar.';
  var error = document.getElementById('updReqErrorRoot');
  if(error){ error.style.display='none'; error.textContent=''; }
  var btn = document.getElementById('updReqBtnRoot');
  if(btn) btn.disabled = false;
  var wrap = document.getElementById('updReqProgressWrapRoot');
  if(wrap) wrap.style.display='none';
  var barra = document.getElementById('updReqProgressBarRoot');
  if(barra) barra.style.width='0%';
  modal.classList.add('active');
}
function actualizarProgresoAvisoRoot(p){
  var modal = document.getElementById('modalUpdateRequiredRoot');
  if(!modal || !modal.classList.contains('active') || !p) return;
  var wrap = document.getElementById('updReqProgressWrapRoot');
  var texto = document.getElementById('updReqProgressTextRoot');
  var barra = document.getElementById('updReqProgressBarRoot');
  if(wrap) wrap.style.display='block';
  if(barra && typeof p.percent === 'number') barra.style.width = Math.max(0, Math.min(100, p.percent)) + '%';
  if(texto) texto.textContent = p.phase === 'check' ? 'Revisando actualizaciones...' : (p.phase === 'download' ? 'Descargando... ' + Math.round(p.percent || 0) + '%' : (p.phase === 'download-ok' ? 'Descarga verificada. Preparando instalación...' : ''));
}
async function actualizarAhoraDesdeAvisoRoot(){
  if(updReqBusyRoot) return;
  updReqBusyRoot = true;
  var btn = document.getElementById('updReqBtnRoot');
  if(btn) btn.disabled = true;
  var error = document.getElementById('updReqErrorRoot');
  if(error){ error.style.display='none'; error.textContent=''; }
  var texto = document.getElementById('updReqProgressTextRoot');
  try {
    var descarga = await window.api.updateDownload();
    if(!descarga || !descarga.success) throw new Error((descarga && descarga.error) || 'No se pudo descargar la actualización.');
    if(texto) texto.textContent='Descarga verificada. Creando respaldo e instalando...';
    var instalacion = await window.api.updateInstall();
    if(!instalacion || !instalacion.success) throw new Error((instalacion && instalacion.error) || 'No se pudo instalar la actualización.');
    if(texto) texto.textContent='Instalando... la aplicación se reiniciará sola.';
  } catch(e) {
    if(error){ error.style.display='block'; error.textContent=e.message || String(e); }
    if(btn) btn.disabled=false;
  } finally { updReqBusyRoot=false; }
}
if (window.api && window.api.onUpdateRequired) window.api.onUpdateRequired(abrirAvisoActualizacionRoot);
if (window.api && window.api.onUpdateProgress) window.api.onUpdateProgress(actualizarProgresoAvisoRoot);
if (window.api && window.api.updateCheck) {
  window.api.updateCheck().then(function(revision){
    if(revision && revision.ok && revision.available && revision.required) abrirAvisoActualizacionRoot(revision);
  }).catch(function(){});
}

var cerrandoSesion = false;
async function logout() {
  if (cerrandoSesion) return;
  cerrandoSesion = true;
  var sesionCerrada = false;
  try { var res = await window.api.logout(); sesionCerrada = !!(res && res.success); } catch (e) {}
  try { sessionStorage.clear(); } catch (e) {}
  if (!sesionCerrada) {
    try { window.location.replace('login.html?salir=' + Date.now()); } catch (e) { window.location.href = 'login.html'; }
  }
}

if (typeof setInterval === 'function') {
  setInterval(function () {
    var r = document.getElementById('reloj');
    if (r) r.textContent = new Date().toLocaleString('es-ES', {
      weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit'
    });
  }, 1000);
}

var syncStatus = {
  set: function (estado, texto) {
    var btn = document.getElementById('btnSyncStatus');
    var txt = document.getElementById('syncStatusText');
    var pill = document.getElementById('sysStatusPill');
    if (txt) txt.textContent = texto;
    if (!btn) return;
    btn.classList.remove('btn-success', 'btn-ghost');
    if (estado === 'ok') {
      btn.classList.add('btn-success');
      btn.style.background = 'linear-gradient(135deg, rgba(16,185,129,0.92), rgba(5,150,105,0.92))';
      btn.style.boxShadow = '0 0 0 1px rgba(16,185,129,0.28), 0 12px 30px rgba(16,185,129,0.18)';
      if (pill) { pill.textContent = 'Datos sincronizados'; pill.style.background = 'rgba(16,185,129,0.18)'; pill.style.color = '#22c55e'; pill.style.borderColor = 'rgba(16,185,129,0.45)'; }
    } else if (estado === 'loading') {
      btn.classList.add('btn-success');
      btn.style.background = 'linear-gradient(135deg, rgba(99,102,241,0.92), rgba(79,70,229,0.92))';
      btn.style.boxShadow = '0 0 0 1px rgba(99,102,241,0.28), 0 14px 34px rgba(99,102,241,0.2)';
      if (pill) { pill.textContent = 'Sincronizando datos'; pill.style.background = 'rgba(99,102,241,0.18)'; pill.style.color = '#a5b4fc'; pill.style.borderColor = 'rgba(129,140,248,0.45)'; }
    } else {
      btn.classList.add('btn-ghost');
      btn.style.background = 'rgba(255,255,255,0.05)';
      btn.style.boxShadow = 'none';
      if (pill) { pill.textContent = 'Sistema en línea'; pill.style.background = 'rgba(255,255,255,0.08)'; pill.style.color = 'var(--text-secondary)'; pill.style.borderColor = 'var(--border)'; }
    }
  }
};

function marcarSincronizado() { syncStatus.set('ok', 'Sincronizado'); }

function setTexto(id, valor) {
  var el = document.getElementById(id);
  if (el) el.textContent = valor;
}

function dineroEnteroRoot(valor) {
  return '$' + Math.round(Number(valor) || 0);
}

function esc(valor) {
  return String(valor === undefined || valor === null ? '' : valor).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}

function fechaCorta(fecha) {
  if (!fecha) return '-';
  var partes = String(fecha).split(' ')[0].split('-');
  if (partes.length === 3) return partes[2] + '/' + partes[1] + '/' + partes[0];
  return fecha;
}

function hoyISO() {
  var hoy = new Date();
  return hoy.getFullYear() + '-' + String(hoy.getMonth() + 1).padStart(2, '0') + '-' + String(hoy.getDate()).padStart(2, '0');
}

function fechaEsPasada(valor) {
  if (!valor) return false;
  return String(valor).slice(0, 10) < hoyISO();
}

function limiteFechaHoy(id) {
  var el = document.getElementById(id);
  if (el) {
    el.min = hoyISO();
    if (!el.value || fechaEsPasada(el.value)) el.value = hoyISO();
  }
}

function fechaHora(iso) {
  if (!iso) return '-';
  try { return new Date(iso).toLocaleString('es-ES', { dateStyle: 'short', timeStyle: 'short' }); }
  catch (e) { return iso; }
}

function estadoBadge(n) {
  if (n.estado === 'SUSPENDIDO') return '<span class="badge badge-danger"><i class="ri-forbid-line"></i> SUSPENDIDO</span>';
  if (n.estatus === 'VENCIDO') return '<span class="badge badge-danger"><i class="ri-close-circle-line"></i> VENCIDO</span>';
  if (n.estatus === 'EN_MORA') return '<span class="badge badge-warn"><i class="ri-time-line"></i> EN MORA</span>';
  return '<span class="badge badge-success"><i class="ri-checkbox-circle-line"></i> ACTIVO</span>';
}

var navItems = document.querySelectorAll('.nav-item');
var views = document.querySelectorAll('.view');
var pageTitle = document.getElementById('pageTitle');
var titulos = { dashboard: 'Dashboard', negocios: 'Gestión de Negocios', usuarios: 'Usuarios por Negocio', sucursales: 'Sucursales por Negocio', membresias: 'Membresías', ingresos: 'Comprobantes ROOT', iva: 'IVA', nube: 'Copias en la Nube', actualizaciones: 'Actualizaciones', config: 'Configuración' };

var rootCargasVista = new Map();
var rootBarraCarga = null;
var rootTimerCarga = null;
function mostrarCargaRoot(activa) {
  if (!rootBarraCarga) {
    rootBarraCarga = document.createElement('div');
    rootBarraCarga.className = 'system-loading-bar';
    rootBarraCarga.setAttribute('aria-hidden', 'true');
    document.body.appendChild(rootBarraCarga);
  }
  clearTimeout(rootTimerCarga);
  if (activa) rootTimerCarga = setTimeout(function () { rootBarraCarga.classList.add('active'); }, 140);
  else rootBarraCarga.classList.remove('active');
}
if (window.api && typeof window.api.onBusyChange === 'function') window.api.onBusyChange(mostrarCargaRoot);

async function cargarRootConIndicador(vista, cargar) {
  var contenedor = document.getElementById('view-' + vista);
  if (!contenedor) return;
  var version = (rootCargasVista.get(vista) || 0) + 1;
  rootCargasVista.set(vista, version);
  var timer = setTimeout(function () {
    if (rootCargasVista.get(vista) !== version) return;
    contenedor.setAttribute('aria-busy', 'true');
    var indicador = contenedor.querySelector(':scope > .view-loading');
    if (!indicador) {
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
  catch (error) { console.error('No se pudo cargar el módulo ROOT ' + vista + ':', error); }
  finally {
    clearTimeout(timer);
    if (rootCargasVista.get(vista) === version) {
      contenedor.removeAttribute('aria-busy');
      var indicador = contenedor.querySelector(':scope > .view-loading');
      if (indicador) indicador.hidden = true;
    }
  }
}

function cargarModuloRoot(vista) {
  var cargas = {
    dashboard: async function () {
      await Promise.all([cargarStats(), cargarNegociosDash(), cargarNotificaciones(), cargarIngresosGraficaRoot(), cargarHealthcheckRoot()]);
      dibujarGraficasRoot();
    },
    negocios: function () {
      limiteFechaHoy('nFechaAct');
      return Promise.all([cargarNegocios(), cargarMembresiasCache()]);
    },
    usuarios: function () { return Promise.all([cargarSelNegocios(), cargarMembresiasCache()]); },
    sucursales: function () { return cargarPanelSucursalesRoot(); },
    membresias: function () { return Promise.all([cargarMembresiasRoot(), cargarMembresiasCache()]); },
    ingresos: function () { return Promise.all([cargarIngresos(), cargarMembresiasCache()]); },
    iva: cargarIvaRoot, nube: cargarNube,
    actualizaciones: cargarActualizaciones, config: cargarConfig
  };
  if (cargas[vista]) cargarRootConIndicador(vista, cargas[vista]);
}

navItems.forEach(function (item) {
  item.addEventListener('click', function () {
    navItems.forEach(function (i) { i.classList.remove('active'); });
    item.classList.add('active');
    views.forEach(function (v) { v.classList.remove('active'); });
    var vista = document.getElementById('view-' + item.dataset.view);
    if (vista) vista.classList.add('active');
    if (pageTitle) pageTitle.textContent = titulos[item.dataset.view] || item.dataset.view;
    cargarModuloRoot(item.dataset.view);
  });
});

function irA(v) {
  var item = document.querySelector('.nav-item[data-view="' + v + '"]');
  if (item) item.click();
}

var ivaRoot = [];

async function cargarIvaRoot() {
  try {
    ivaRoot = (await window.api.getIvaConfig()) || [];
  } catch (e) {
    ivaRoot = [];
  }
  var tb = document.getElementById('tablaIva');
  if (!tb) return;
  if (!ivaRoot.length) {
    tb.innerHTML = '<tr><td colspan="4"><div class="empty"><i class="ri-percent-line"></i>No hay tasas de IVA registradas</div></td></tr>';
    return;
  }
  tb.innerHTML = ivaRoot.map(function (r, idx) {
    var estado = Number(r.activo) !== 0
      ? '<span class="badge badge-success">Activa</span>'
      : '<span class="badge badge-warning">Inactiva</span>';
    return '<tr>' +
      '<td style="font-weight:500">' + esc(r.nombre) + '</td>' +
      '<td>' + (Number(r.porcentaje) || 0) + '%</td>' +
      '<td>' + estado + '</td>' +
      '<td style="text-align:right;white-space:nowrap">' +
      '<button class="btn btn-ghost" style="padding:6px 10px" title="Editar" onclick="editarIvaRoot(' + idx + ')"><i class="ri-edit-line"></i></button>' +
      '<button class="btn btn-ghost" style="padding:6px 10px;color:var(--danger)" title="Eliminar" onclick="eliminarIvaRoot(' + idx + ')"><i class="ri-delete-bin-line"></i></button>' +
      '</td></tr>';
  }).join('');
}

function nuevaIvaRoot() {
  document.getElementById('ivaId').value = '';
  document.getElementById('ivaNombre').value = '';
  document.getElementById('ivaPorcentaje').value = '';
  document.getElementById('ivaActivo').checked = true;
  document.getElementById('ivaNombre').focus();
}

function editarIvaRoot(idx) {
  var r = ivaRoot[idx];
  if (!r) return;
  document.getElementById('ivaId').value = r.id;
  document.getElementById('ivaNombre').value = r.nombre || '';
  document.getElementById('ivaPorcentaje').value = Number(r.porcentaje) || 0;
  document.getElementById('ivaActivo').checked = Number(r.activo) !== 0;
  document.getElementById('ivaNombre').focus();
}

async function guardarIvaRoot() {
  var id = document.getElementById('ivaId').value;
  var nombre = document.getElementById('ivaNombre').value.trim();
  var porcentaje = Number(document.getElementById('ivaPorcentaje').value);
  var activo = document.getElementById('ivaActivo').checked ? 1 : 0;
  if (!nombre) return alert('Escribe el nombre de la tasa de IVA.');
  if (!Number.isFinite(porcentaje) || porcentaje < 0 || porcentaje > 100) {
    return alert('El porcentaje debe estar entre 0 y 100.');
  }
  var res = id
    ? await window.api.updateIva({ id: id, nombre: nombre, porcentaje: porcentaje, activo: activo })
    : await window.api.addIva({ nombre: nombre, porcentaje: porcentaje, activo: activo });
  if (!res || !res.success) return alert(res && res.error ? res.error : 'No se pudo guardar la tasa de IVA.');
  nuevaIvaRoot();
  await cargarIvaRoot();
}

async function eliminarIvaRoot(idx) {
  var r = ivaRoot[idx];
  if (!r) return;
  if (!confirm('¿Eliminar la tasa "' + r.nombre + '"? Solo se puede si no está asignada a ninguna categoría.')) return;
  var res = await window.api.deleteIva(r.id);
  if (!res || !res.success) return alert(res && res.error ? res.error : 'No se pudo eliminar la tasa de IVA.');
  await cargarIvaRoot();
}

var dashNegocios = [];
var dashFiltro = '';
var negociosCache = [];
var usuariosCache = [];
var membresiasCache = [];
var membresiasRoot = [];
var ingresosRoot = [];
var ingresosGraficaRoot = [];
var totalesIngresosRoot = { total: 0, mes: 0, cantidad: 0 };
var notificacionesCache = [];
var usuarioEditandoNegocioId = null;
var actMembresiaId = null;
var comprobantesRoot = [];
var comprobanteActualRoot = null;
var MODULOS_ROOT = [
  { id: 'venta', nombre: 'Punto de Venta', icono: 'ri-shopping-cart-2-line', detalle: 'Ventas y facturación' },
  { id: 'caja', nombre: 'Caja y turnos', icono: 'ri-wallet-3-line', detalle: 'Apertura, cierre y movimientos' },
  { id: 'mesas', nombre: 'Mesas', icono: 'ri-table-line', detalle: 'Control de mesas y áreas' },
  { id: 'meseros', nombre: 'Meseros', icono: 'ri-user-star-line', detalle: 'Asignación de meseros' },
  { id: 'productos', nombre: 'Productos', icono: 'ri-box-3-line', detalle: 'Catálogo e inventario' },
  { id: 'categorias', nombre: 'Categorías', icono: 'ri-price-tag-3-line', detalle: 'Clasificación de productos' },
  { id: 'compras', nombre: 'Compras', icono: 'ri-truck-line', detalle: 'Proveedores y compras' },
  { id: 'gastos', nombre: 'Gastos operativos', icono: 'ri-wallet-3-line', detalle: 'Gastos y egresos' },
  { id: 'clientes', nombre: 'Clientes y fiados', icono: 'ri-user-3-line', detalle: 'Clientes, créditos y abonos' },
  { id: 'historial', nombre: 'Comprobantes y Ventas', icono: 'ri-file-list-3-line', detalle: 'Consulta de operaciones' },
  { id: 'reportes', nombre: 'Reportes', icono: 'ri-bar-chart-box-line', detalle: 'Estadísticas y reportes' },
  { id: 'comisiones', nombre: 'Comisiones y servicio', icono: 'ri-hand-coin-line', detalle: 'Comisiones y propinas' },
  { id: 'sucursales', nombre: 'Sucursales', icono: 'ri-store-3-line', detalle: 'Solo Premium: sucursales, bodegas y transferencias' }
];

function htmlModuloRoot(modulo, marcado) {
  return '<input type="checkbox" value="' + modulo.id + '"' + (marcado ? ' checked' : '') + '>' +
    '<span class="module-check"><i class="ri-check-line"></i></span>' +
    '<span class="module-ico"><i class="' + modulo.icono + '"></i></span>' +
    '<span class="module-copy"><span class="module-name">' + esc(modulo.nombre) + '</span>' +
    '<span class="module-desc">' + esc(modulo.detalle || '') + '</span></span>';
}

var nubeCache = [];
var negocioEnVista = null;
var origenDashboardNegocio = 'negocios';
var backupInfo = null;
var productosNegocioVista = [];
var facturasRoot = [];
var facturaRootActual = null;
var facturaRootBorrador = null;
var buscadorFacturasRootTimer = null;

async function cargarStats() {
  try {
    var stats = await window.api.getStatsRoot();
    var total = Number(stats.total || 0);
    var activos = Number(stats.activos || 0);
    var mora = Number(stats.enmora || 0);
    var vencidos = Number(stats.vencidos || 0);
    var suspendidos = Number(stats.suspendidos || 0);
    var ingresos = Number(stats.ingresos || 0);
    var ingresosMes = Number(stats.ingresosMes || 0);
    setTexto('sTotal', total);
    setTexto('sActivos', activos);
    setTexto('sMora', mora);
    setTexto('sVencidos', vencidos);
    setTexto('sSuspendidos', suspendidos);
    setTexto('sIngresos', dineroEnteroRoot(ingresos));
    setTexto('sIngresosMes', 'Este mes: ' + dineroEnteroRoot(ingresosMes));
    setTexto('heroActivos', activos);
    setTexto('heroTotal', total);
    var pct = total ? Math.round((activos / total) * 100) : 0;
    setTexto('heroPct', pct + '%');
    var ring = document.getElementById('heroRing');
    if (ring) ring.style.background = 'conic-gradient(var(--success) ' + pct + '%, rgba(255,255,255,.08) ' + pct + '%)';
  } catch (e) {
    console.error('stats', e);
  }
}

async function cargarNegociosDash() {
  try {
    var neg = await window.api.getNegocios();
    dashNegocios = neg || [];
    negociosCache = dashNegocios;
    renderDashTable();
    renderDashCharts(dashNegocios);
    renderProximos(dashNegocios);
    marcarSincronizado();
  } catch (e) {
    console.error('dash', e);
  }
}

function renderDashTable() {
  var tb = document.getElementById('tablaDash');
  if (!tb) return;
  var q = dashFiltro;
  var lista = dashNegocios.filter(function (n) {
    if (!q) return true;
    return [n.codigo, n.nombre_comercial, n.razon_social, n.propietario].some(function (v) {
      return String(v || '').toLowerCase().includes(q);
    });
  });

  if (!lista.length) {
    tb.innerHTML = '<tr><td colspan="9"><div class="empty"><i class="ri-inbox-line"></i>' + (q ? 'No se encontraron negocios con ese criterio' : 'Aún no hay negocios registrados') + '</div></td></tr>';
    return;
  }

  tb.innerHTML = lista.slice(0, 8).map(function (n) {
    return '<tr>' +
      '<td><span class="code-tag">' + esc(n.codigo || '-') + '</span></td>' +
      '<td><span class="biz-name">' + esc(n.nombre_comercial || '-') + '</span></td>' +
      '<td class="muted">' + esc(n.propietario || '-') + '</td>' +
      '<td class="muted">' + esc(n.telefono || '-') + '</td>' +
      '<td class="muted">' + fechaCorta(n.fecha_activacion) + '</td>' +
      '<td class="muted">' + fechaCorta(n.fecha_vencimiento) + '</td>' +
      '<td class="muted">' + (n.dias_mora || 0) + '</td>' +
      '<td>' + estadoBadge(n) + '</td>' +
      '<td><div class="actions">' +
        '<button class="icon-btn" title="Ver dashboard" onclick="verNegocioPorId(' + n.id + ',\'dashboard\')"><i class="ri-eye-line"></i></button>' +
        '<button class="icon-btn" title="Modificar" onclick="abrirEditarPorId(' + n.id + ')"><i class="ri-edit-line"></i></button>' +
        '<button class="icon-btn" title="Renovar" onclick="abrirActivarPorId(' + n.id + ')"><i class="ri-refresh-line"></i></button>' +
        '<button class="icon-btn" title="Eliminar" style="color:var(--danger)" onclick="eliminarNegocioRoot(' + n.id + ')"><i class="ri-delete-bin-line"></i></button>' +
      '</div></td>' +
    '</tr>';
  }).join('');
}

function renderDashCharts(neg) {
  var counts = { activos: 0, mora: 0, vencidos: 0, suspendidos: 0 };
  (neg || []).forEach(function (n) {
    if (n.estado === 'SUSPENDIDO') counts.suspendidos++;
    else if (n.estatus === 'VENCIDO') counts.vencidos++;
    else if (n.estatus === 'EN_MORA') counts.mora++;
    else counts.activos++;
  });

  var total = (neg || []).length;
  var denom = total || 1;
  var segments = [
    { value: counts.activos, color: '#10b981' },
    { value: counts.mora, color: '#3b82f6' },
    { value: counts.vencidos, color: '#f87171' },
    { value: counts.suspendidos, color: '#a78bfa' }
  ];

  var acc = 0;
  var stops = segments.map(function (s) {
    var start = acc;
    acc += (s.value / denom) * 100;
    return s.color + ' ' + start + '% ' + acc + '%';
  });
  var donut = document.getElementById('donutChart');
  if (donut) donut.style.background = total
    ? 'conic-gradient(' + stops.join(',') + ')'
    : 'conic-gradient(rgba(255,255,255,.06) 0% 100%)';

  var pct = function (v) { return total ? Math.round((v / total) * 100) : 0; };
  setTexto('donutTotal', total);
  setTexto('legendActivos', counts.activos);
  setTexto('legendMora', counts.mora);
  setTexto('legendVencidos', counts.vencidos);
  setTexto('legendSuspendidos', counts.suspendidos);
  setTexto('legendActivosPct', pct(counts.activos) + '%');
  setTexto('legendMoraPct', pct(counts.mora) + '%');
  setTexto('legendVencidosPct', pct(counts.vencidos) + '%');
  setTexto('legendSuspendidosPct', pct(counts.suspendidos) + '%');
}

function fechaISORoot(fecha) {
  return fecha.getFullYear() + '-' + String(fecha.getMonth() + 1).padStart(2, '0') + '-' + String(fecha.getDate()).padStart(2, '0');
}

async function cargarIngresosGraficaRoot() {
  try {
    var desde = new Date();
    desde.setHours(0, 0, 0, 0);
    desde.setDate(desde.getDate() - 6);
    ingresosGraficaRoot = (await window.api.getIngresos({ desde: fechaISORoot(desde) })) || [];
  } catch (e) {
    ingresosGraficaRoot = [];
  }
}

function dibujarLineaRoot(id, etiquetas, valores, color, formato) {
  var canvas = document.getElementById(id);
  if (!canvas) return;
  var rect = canvas.getBoundingClientRect();
  if (!rect.width) return;
  var estilos = getComputedStyle(document.documentElement);
  var colorTexto = estilos.getPropertyValue('--text3').trim() || '#647089';
  var colorGrid = estilos.getPropertyValue('--border').trim() || 'rgba(255,255,255,.07)';
  var ratio = window.devicePixelRatio || 1;
  canvas.width = Math.floor(rect.width * ratio);
  canvas.height = Math.floor((canvas.clientHeight || 150) * ratio);
  var ctx = canvas.getContext('2d');
  ctx.scale(ratio, ratio);
  var w = rect.width, h = canvas.clientHeight || 150;
  var pad = { l: 52, r: 12, t: 10, b: 24 };
  var iw = w - pad.l - pad.r, ih = h - pad.t - pad.b;
  ctx.clearRect(0, 0, w, h);
  var max = 1;
  valores.forEach(function (v) { max = Math.max(max, Number(v) || 0); });
  ctx.font = '10.5px Inter, sans-serif';
  ctx.fillStyle = colorTexto;
  ctx.strokeStyle = colorGrid;
  ctx.lineWidth = 1;
  for (var i = 0; i <= 4; i++) {
    var y = pad.t + ih * i / 4;
    ctx.beginPath(); ctx.moveTo(pad.l, y); ctx.lineTo(w - pad.r, y); ctx.stroke();
    ctx.fillText(formato(max * (4 - i) / 4), 2, y + 4);
  }
  if (!etiquetas.length || !valores.length) { ctx.fillText('Sin datos', pad.l + 10, pad.t + ih / 2); return; }
  etiquetas.forEach(function (etiqueta, i) {
    var x = pad.l + (etiquetas.length === 1 ? iw / 2 : iw * i / (etiquetas.length - 1));
    ctx.fillText(etiqueta, Math.max(0, x - 14), h - 8);
  });
  var puntos = valores.map(function (v, i) {
    return {
      x: pad.l + (valores.length === 1 ? iw / 2 : iw * i / (valores.length - 1)),
      y: pad.t + ih - (Number(v) || 0) / max * ih
    };
  });
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.moveTo(puntos[0].x, puntos[0].y);
  for (var p = 1; p < puntos.length; p++) {
    var anterior = puntos[p - 1];
    var actual = puntos[p];
    ctx.quadraticCurveTo(anterior.x, anterior.y, (anterior.x + actual.x) / 2, (anterior.y + actual.y) / 2);
  }
  ctx.lineTo(puntos[puntos.length - 1].x, puntos[puntos.length - 1].y);
  ctx.stroke();
  puntos.forEach(function (punto) {
    ctx.beginPath(); ctx.arc(punto.x, punto.y, 2.5, 0, Math.PI * 2); ctx.fill();
  });
}

function dibujarBarrasRoot(id, etiquetas, valores, color, formato) {
  var canvas = document.getElementById(id);
  if (!canvas) return;
  var rect = canvas.getBoundingClientRect();
  if (!rect.width) return;
  var estilos = getComputedStyle(document.documentElement);
  var colorTexto = estilos.getPropertyValue('--text3').trim() || '#647089';
  var colorGrid = estilos.getPropertyValue('--border').trim() || 'rgba(255,255,255,.07)';
  var ratio = window.devicePixelRatio || 1;
  canvas.width = Math.floor(rect.width * ratio);
  canvas.height = Math.floor((canvas.clientHeight || 150) * ratio);
  var ctx = canvas.getContext('2d');
  ctx.scale(ratio, ratio);
  var w = rect.width, h = canvas.clientHeight || 150;
  var pad = { l: 38, r: 12, t: 10, b: 24 };
  var iw = w - pad.l - pad.r, ih = h - pad.t - pad.b;
  ctx.clearRect(0, 0, w, h);
  var max = 1;
  valores.forEach(function (v) { max = Math.max(max, Number(v) || 0); });
  max = Math.max(1, Math.ceil(max / 5) * 5);
  ctx.font = '10.5px Inter, sans-serif';
  ctx.fillStyle = colorTexto;
  ctx.strokeStyle = colorGrid;
  ctx.lineWidth = 1;
  for (var i = 0; i <= 4; i++) {
    var y = pad.t + ih * i / 4;
    ctx.beginPath(); ctx.moveTo(pad.l, y); ctx.lineTo(w - pad.r, y); ctx.stroke();
    ctx.fillText(formato(max * (4 - i) / 4), 2, y + 4);
  }
  if (!etiquetas.length || !valores.length) { ctx.fillText('Sin datos', pad.l + 10, pad.t + ih / 2); return; }
  var paso = iw / etiquetas.length;
  var ancho = Math.min(36, paso * 0.55);
  etiquetas.forEach(function (etiqueta, i) {
    var valor = Number(valores[i]) || 0;
    var x = pad.l + paso * i + (paso - ancho) / 2;
    var alto = valor / max * ih;
    var y = pad.t + ih - alto;
    ctx.fillStyle = color;
    ctx.globalAlpha = 0.85;
    ctx.fillRect(x, y, ancho, alto);
    ctx.globalAlpha = 1;
    ctx.fillStyle = colorTexto;
    if (valor > 0) ctx.fillText(String(Math.round(valor)), x + ancho / 2 - 6, Math.max(pad.t + 9, y - 4));
    ctx.fillText(etiqueta, Math.max(0, x + ancho / 2 - 12), h - 7);
  });
}

async function cargarHealthcheckRoot() {
  var estado = document.getElementById('rootHealthEstado');
  var detalle = document.getElementById('rootHealthDetalle');
  if (!estado || !detalle) return;
  try {
    var info = await window.api.healthcheck();
    estado.innerHTML = info && info.ok
      ? '<span class="badge badge-success">Operativo</span>'
      : '<span class="badge badge-danger">Revisar</span>';
    var problemas = info && info.problemas && info.problemas.length
      ? '<div style="color:var(--danger);font-size:12px;">' + esc(info.problemas.join(' · ')) + '</div>'
      : '<div style="color:var(--text-secondary);font-size:12px;">Sin incidencias detectadas</div>';
    var tablas = info && info.baseDatos && info.baseDatos.tablas ? info.baseDatos.tablas : {};
    detalle.innerHTML =
      '<div style="display:flex;justify-content:space-between;gap:12px;"><span>Base de datos</span><strong>' + (info && info.baseDatos && info.baseDatos.ok ? 'Disponible' : 'No disponible') + '</strong></div>' +
      '<div style="display:flex;justify-content:space-between;gap:12px;"><span>Versión</span><strong>' + esc((info && info.version) || '-') + '</strong></div>' +
      '<div style="display:flex;justify-content:space-between;gap:12px;"><span>Respaldos</span><strong>' + esc(info && info.respaldo && info.respaldo.lastError ? 'Con errores' : 'Correctos') + '</strong></div>' +
      '<div style="display:flex;justify-content:space-between;gap:12px;"><span>Nube</span><strong>' + esc(info && info.nube && info.nube.configured ? (info.nube.lastError ? 'Con errores' : 'Configurada') : 'Sin configurar') + '</strong></div>' +
      '<div style="display:flex;justify-content:space-between;gap:12px;"><span>Ventas registradas</span><strong>' + Number(tablas.ventas || 0) + '</strong></div>' +
      problemas;
  } catch (e) {
    estado.innerHTML = '<span class="badge badge-danger">Sin datos</span>';
    detalle.innerHTML = '<div style="color:var(--danger);font-size:12px;">' + esc(e.message || String(e)) + '</div>';
  }
}

function dibujarGraficasRoot() {
  var estilos = getComputedStyle(document.documentElement);
  var colorSuccess = estilos.getPropertyValue('--success').trim() || '#10b981';
  var colorInfo = estilos.getPropertyValue('--info').trim() || '#3b82f6';
  var hoy = new Date();
  hoy.setHours(0, 0, 0, 0);
  var dias = [];
  for (var i = 6; i >= 0; i--) {
    var d = new Date(hoy);
    d.setDate(d.getDate() - i);
    dias.push(fechaISORoot(d));
  }
  var ingresosPorDia = {};
  dias.forEach(function (dia) { ingresosPorDia[dia] = 0; });
  (ingresosGraficaRoot || []).forEach(function (ingreso) {
    var fecha = String(ingreso.fecha || '').slice(0, 10);
    if (Object.prototype.hasOwnProperty.call(ingresosPorDia, fecha)) {
      ingresosPorDia[fecha] += Number(ingreso.monto) || 0;
    }
  });
  dibujarLineaRoot('rootChartIngresos',
    dias.map(function (dia) { return dia.slice(5); }),
    dias.map(function (dia) { return ingresosPorDia[dia]; }),
    colorSuccess,
    function (v) { return dineroEnteroRoot(v); });

  var mesesNombre = ['ENE', 'FEB', 'MAR', 'ABR', 'MAY', 'JUN', 'JUL', 'AGO', 'SEP', 'OCT', 'NOV', 'DIC'];
  var meses = [];
  for (var m = 5; m >= 0; m--) {
    var fechaMes = new Date(hoy.getFullYear(), hoy.getMonth() - m, 1);
    var clave = fechaMes.getFullYear() + '-' + String(fechaMes.getMonth() + 1).padStart(2, '0');
    meses.push({ clave: clave, etiqueta: mesesNombre[fechaMes.getMonth()] });
  }
  var negociosPorMes = {};
  meses.forEach(function (mes) { negociosPorMes[mes.clave] = 0; });
  (dashNegocios || []).forEach(function (n) {
    var clave = String(n.fecha_registro || n.fecha_activacion || '').slice(0, 7);
    if (Object.prototype.hasOwnProperty.call(negociosPorMes, clave)) negociosPorMes[clave]++;
  });
  dibujarBarrasRoot('rootChartNegocios',
    meses.map(function (mes) { return mes.etiqueta; }),
    meses.map(function (mes) { return negociosPorMes[mes.clave]; }),
    colorInfo,
    function (v) { return String(Math.round(v)); });
}

function renderProximos(neg) {
  var cont = document.getElementById('listaProximos');
  if (!cont) return;

  var hoy = new Date();
  hoy.setHours(0, 0, 0, 0);

  var lista = (neg || [])
    .filter(function (n) { return n.estado !== 'SUSPENDIDO' && n.fecha_vencimiento; })
    .map(function (n) {
      var venc = new Date(n.fecha_vencimiento + 'T00:00:00');
      var dias = Math.round((venc - hoy) / 86400000);
      return Object.assign({}, n, { _dias: dias });
    })
    .sort(function (a, b) { return a._dias - b._dias; })
    .slice(0, 5);

  if (!lista.length) {
    cont.innerHTML = '<div class="empty"><i class="ri-calendar-check-line"></i>No hay vencimientos próximos</div>';
    return;
  }

  cont.innerHTML = lista.map(function (n) {
    var d = n._dias;
    var chipClass = 'ok';
    var chipLabel = d + ' días';
    var icon = 'ri-calendar-event-line';
    if (d < 0) { chipClass = 'bad'; chipLabel = 'Vencido'; icon = 'ri-error-warning-line'; }
    else if (d === 0) { chipClass = 'bad'; chipLabel = 'Vence hoy'; icon = 'ri-alarm-warning-line'; }
    else if (d <= 7) { chipClass = 'bad'; chipLabel = d + ' días'; icon = 'ri-alarm-warning-line'; }
    else if (d <= 30) { chipClass = 'warn'; chipLabel = d + ' días'; }

    return '<div class="upcoming-item">' +
      '<div class="upcoming-ico"><i class="' + icon + '"></i></div>' +
      '<div class="upcoming-info"><strong>' + esc(n.nombre_comercial || '-') + '</strong>' +
      '<span>' + esc(n.codigo || '') + ' · Vence ' + fechaCorta(n.fecha_vencimiento) + '</span></div>' +
      '<span class="days-chip ' + chipClass + '">' + chipLabel + '</span>' +
    '</div>';
  }).join('');
}

async function cargarNegocios() {
  try {
    var neg = await window.api.getNegocios();
    negociosCache = neg || [];
    var reciente = negociosCache.slice().sort(function (a, b) {
      return String(b.licencia_codigo_generado_en || '').localeCompare(String(a.licencia_codigo_generado_en || ''));
    })[0];
    if (reciente && reciente.licencia_codigo) mostrarClaveActivacion(reciente.licencia_codigo);
    var tb = document.getElementById('tablaNegocios');
    if (!tb) return;
    if (!negociosCache.length) {
      tb.innerHTML = '<tr><td colspan="11"><div class="empty"><i class="ri-store-line"></i>Aún no hay negocios registrados</div></td></tr>';
      return;
    }
    tb.innerHTML = negociosCache.map(function (n) {
      var accionSuspender = n.estado === 'SUSPENDIDO'
        ? '<button class="icon-btn" title="Reactivar licencia" onclick="confirmarActivarRapido(' + n.id + ')"><i class="ri-play-circle-line"></i></button>'
        : '<button class="icon-btn" title="Suspender" onclick="suspender(' + n.id + ')"><i class="ri-forbid-line"></i></button>';
      return '<tr>' +
        '<td><span class="code-tag">' + esc(n.codigo || '-') + '</span></td>' +
        '<td class="muted">' + esc(n.razon_social || '-') + '</td>' +
        '<td><span class="biz-name">' + esc(n.nombre_comercial || '-') + '</span></td>' +
        '<td class="muted">' + esc(n.propietario || '-') + '</td>' +
        '<td class="muted">' + esc(n.membresia_nombre || nombreMembresia(n.membresia_id) || '-') + '</td>' +
        '<td class="muted">' + esc(n.telefono || '-') + '</td>' +
        '<td class="muted">' + fechaCorta(n.fecha_activacion) + '</td>' +
        '<td class="muted">' + fechaCorta(n.fecha_vencimiento) + '</td>' +
        '<td class="muted">' + (n.dias_mora || 0) + '</td>' +
        '<td>' + estadoBadge(n) + '</td>' +
        '<td><div class="actions">' +
          '<button class="icon-btn" title="Ver" onclick="verNegocioPorId(' + n.id + ',\'negocios\')"><i class="ri-eye-line"></i></button>' +
          '<button class="icon-btn" title="Editar" onclick="abrirEditarPorId(' + n.id + ')"><i class="ri-edit-line"></i></button>' +
          '<button class="icon-btn" title="Renovar" onclick="abrirActivarPorId(' + n.id + ')"><i class="ri-refresh-line"></i></button>' +
          accionSuspender +
          '<button class="icon-btn" title="Eliminar" style="color:var(--danger)" onclick="eliminarNegocioRoot(' + n.id + ')"><i class="ri-delete-bin-line"></i></button>' +
        '</div></td>' +
      '</tr>';
    }).join('');
    marcarSincronizado();
  } catch (e) {
    console.error('negocios', e);
  }
}

function mostrarClaveActivacion(codigo) {
  var el = document.getElementById('nClaveActivacion');
  if (el) el.value = codigo || '';
}

async function cargarMembresiasCache() {
  try { membresiasCache = (await window.api.getMembresias()) || []; }
  catch (e) { membresiasCache = []; }
  llenarSelectMembresias('nMembresia', true);
  llenarSelectMembresias('eMembresia', true);
  actualizarTotalMembresia('n');
  if (actMembresiaId) actualizarTotalMembresia('act');
}

function llenarSelectMembresias(id, incluirVacio) {
  var sel = document.getElementById(id);
  if (!sel) return;
  var actual = sel.value;
  var opciones = incluirVacio ? '<option value="">Seleccione una membresía...</option>' : '';
  opciones += membresiasCache.map(function (m) {
    return '<option value="' + Number(m.id) + '">' + esc(m.nombre) + (Number(m.activa) === 0 ? ' (inactiva)' : '') + '</option>';
  }).join('');
  sel.innerHTML = opciones;
  if (actual && membresiasCache.some(function (m) { return String(m.id) === String(actual); })) sel.value = actual;
}

function nombreMembresia(id) {
  var m = membresiasCache.find(function (x) { return Number(x.id) === Number(id); });
  return m ? m.nombre : '';
}

function modulosPermitidosSegunNegocio(negocioId) {
  var n = (negociosCache || []).find(function (x) { return Number(x.id) === Number(negocioId); });
  if (!n || !n.membresia_id) return MODULOS_ROOT.map(function (m) { return m.id; });
  return Array.isArray(n.membresia_modulos) ? n.membresia_modulos : MODULOS_ROOT.map(function (m) { return m.id; });
}

function mesesValidos(valor) {
  return Math.max(1, parseInt(valor, 10) || 1);
}

function sincronizarMesesADias(prefijo) {
  var meses = document.getElementById(prefijo + 'Meses');
  var dias = document.getElementById(prefijo + 'Dias');
  if (meses && dias) dias.value = mesesValidos(meses.value) * 30;
  actualizarTotalMembresia(prefijo);
}

function actualizarTotalMembresia(prefijo) {
  var destino = document.getElementById(prefijo + 'PrecioEstimado');
  if (!destino) return;
  var idMembresia = prefijo === 'act' ? actMembresiaId : (document.getElementById('nMembresia') || {}).value;
  var m = membresiasCache.find(function (x) { return Number(x.id) === Number(idMembresia); });
  var meses = mesesValidos((document.getElementById(prefijo + 'Meses') || {}).value);
  var total = (Number(m && m.precio) || 0) * meses;
  destino.value = dineroEnteroRoot(total);
}

async function crearNegocio() {
  sincronizarMesesADias('n');
  var data = {
    razon_social: document.getElementById('nRazon').value.trim(),
    nombre_comercial: document.getElementById('nComercial').value.trim(),
    propietario: document.getElementById('nPropietario').value.trim(),
    telefono: document.getElementById('nTelefono').value.trim(),
    direccion: document.getElementById('nDireccion').value.trim(),
    ciudad: document.getElementById('nCiudad').value.trim(),
    correo: document.getElementById('nCorreo').value.trim(),
    rfc: document.getElementById('nRfc').value.trim(),
    whatsapp_contacto: document.getElementById('nWhatsapp').value.trim(),
    membresia_id: document.getElementById('nMembresia').value,
    meses: document.getElementById('nMeses').value,
    dias_activacion: document.getElementById('nDias').value,
    dias_mora: document.getElementById('nMora').value,
    fecha_activacion: document.getElementById('nFechaAct').value
  };
  if (!data.razon_social || !data.nombre_comercial) return alert('Razón social y nombre comercial son obligatorios');
  if (!data.membresia_id) return alert('Seleccione una membresía');
  if (fechaEsPasada(data.fecha_activacion)) return alert('La fecha de activación no puede ser anterior a hoy. La licencia siempre se cuenta desde la fecha actual hacia adelante.');

  syncStatus.set('loading', 'Guardando...');
  try {
    var res = await window.api.crearNegocio(data);
    if (res.success) {
      mostrarClaveActivacion(res.codigo_licencia);
      alert('Negocio registrado correctamente\nCódigo: ' + res.codigo + '\nVencimiento: ' + res.fecha_vencimiento + '\n\nEntrega este código de licencia al administrador:\n' + (res.codigo_licencia || '-') + '\n\nLa activación se guarda en el equipo y se sincroniza con la nube cuando haya conexión.');
      document.querySelectorAll('#view-negocios input, #view-negocios textarea').forEach(function (i) {
        if (i.type !== 'date' && i.id !== 'nClaveActivacion') i.value = '';
      });
      document.getElementById('nMeses').value = 1;
      document.getElementById('nDias').value = 30;
      document.getElementById('nMora').value = 5;
      actualizarTotalMembresia('n');
      document.getElementById('nFechaAct').value = hoyISO();
      await recargarTodoSistema();
    } else {
      alert('Error: ' + (res.error || 'no se pudo registrar el negocio'));
      syncStatus.set('idle', 'Sistema en línea');
    }
  } catch (e) {
    alert('Error: ' + e.message);
    syncStatus.set('idle', 'Sistema en línea');
  }
}

async function abrirActivarPorId(id) {
  var n = (negociosCache || []).find(function (x) { return x.id === Number(id); });
  if (!n) {
    try {
      var neg = await window.api.getNegocios();
      negociosCache = neg || [];
      n = negociosCache.find(function (x) { return x.id === Number(id); });
    } catch (e) {}
  }
  if (n) abrirActivar(n);
}

function abrirActivar(n) {
  if (typeof n === 'string') {
    try { n = JSON.parse(n); } catch (e) { return; }
  }
  if (!n) return;
  document.getElementById('modalActivar').classList.add('active');
  document.getElementById('actId').value = n.id;
  document.getElementById('actNegocio').value = n.nombre_comercial;
  document.getElementById('actMembresia').value = n.membresia_nombre || nombreMembresia(n.membresia_id) || 'Sin membresía';
  actMembresiaId = n.membresia_id || null;
  document.getElementById('actMeses').value = 1;
  sincronizarMesesADias('act');
  document.getElementById('actClave').value = '';
  const btnActivar = document.getElementById('btnConfirmarActivar');
  if (btnActivar) btnActivar.disabled = false;
}

async function confirmarActivar() {
  sincronizarMesesADias('act');
  syncStatus.set('loading', 'Guardando...');
  try {
    var res = await window.api.activarNegocio({
      id: document.getElementById('actId').value,
      meses: document.getElementById('actMeses').value,
      dias: document.getElementById('actDias').value
    });
    if (res.success) {
      mostrarClaveActivacion(res.codigo_licencia);
      var clave = document.getElementById('actClave');
      if (clave) clave.value = res.codigo_licencia || '';
      // Se anula el id y se bloquea el botón: un segundo clic renovaría (y cobraría) otra vez.
      var idModal = document.getElementById('actId');
      if (idModal) idModal.value = '';
      var btnActivar = document.getElementById('btnConfirmarActivar');
      if (btnActivar) btnActivar.disabled = true;
      alert('Licencia renovada\nNuevo vencimiento: ' + res.fecha_vencimiento + '\nTotal registrado: ' + dineroEnteroRoot(res.monto) + '\nSe reactivaron todos los usuarios del negocio.\n\nLa nueva clave quedó en el formulario. Cópiala y entrégala al administrador:\n' + (res.codigo_licencia || '-') + '\n\nEl código anterior ya no sirve.');
      await recargarTodoSistema();
    } else {
      alert('No se pudo renovar la licencia');
      syncStatus.set('idle', 'Sistema en línea');
    }
  } catch (e) {
    alert('Error: ' + e.message);
    syncStatus.set('idle', 'Sistema en línea');
  }
}

async function confirmarActivarRapido(id) {
  var negocio = (negociosCache || []).find(function (x) { return Number(x.id) === Number(id); });
  var diasActuales = Number(negocio && negocio.dias_activacion) || 30;
  var meses = Math.max(1, Math.floor(diasActuales / 30));
  var dias = meses * 30;
  if (!confirm('¿Reactivar la licencia de este negocio por ' + meses + ' mes(es) (' + dias + ' días)?')) return;
  syncStatus.set('loading', 'Guardando...');
  try {
    var res = await window.api.activarNegocio({ id: id, meses: meses, dias: dias });
    if (res.success) {
      mostrarClaveActivacion(res.codigo_licencia);
      alert('Licencia renovada\nNuevo vencimiento: ' + res.fecha_vencimiento + '\nTotal registrado: ' + dineroEnteroRoot(res.monto) + '\nSe reactivaron todos los usuarios del negocio.\n\nNuevo código de licencia para el administrador:\n' + (res.codigo_licencia || '-') + '\n\nEl código anterior ya no sirve.');
      await recargarTodoSistema();
    } else syncStatus.set('idle', 'Sistema en línea');
  } catch (e) {
    alert('Error: ' + e.message);
    syncStatus.set('idle', 'Sistema en línea');
  }
}

async function suspender(id) {
  var negocio = (negociosCache || []).find(function (x) { return x.id === Number(id); });
  var nombre = negocio ? negocio.nombre_comercial : '';
  if (!confirm('¿Suspender el negocio "' + (nombre || '') + '"?\n\nTambién se bloquearán todos sus usuarios y no podrán iniciar sesión.')) return;
  syncStatus.set('loading', 'Guardando...');
  try {
    var res = await window.api.suspenderNegocio(id);
    if (res.success) {
      alert('Negocio suspendido y todos sus usuarios fueron bloqueados.');
      await recargarTodoSistema();
    } else {
      alert('No se pudo suspender el negocio');
      syncStatus.set('idle', 'Sistema en línea');
    }
  } catch (e) {
    alert('Error: ' + e.message);
    syncStatus.set('idle', 'Sistema en línea');
  }
}

async function eliminarNegocioRoot(id) {
  var negocio = (negociosCache || []).find(function (x) { return x.id === Number(id); });
  var nombre = negocio ? (negocio.nombre_comercial || negocio.razon_social) : '';
  var codigo = negocio ? (negocio.codigo || '') : '';
  if (codigo) {
    if (!(await pedirCodigoEliminacion(codigo))) return;
  } else if (!confirm('ELIMINAR NEGOCIO\n\nSe borrarán permanentemente sus usuarios, productos, ventas, cajas y copias en la nube.\n\n¿Continuar?')) return;
  if (!confirm('¿ELIMINAR definitivamente "' + (nombre || codigo) + '"?\n\nESTA ACCIÓN NO SE PUEDE DESHACER.')) return;

  syncStatus.set('loading', 'Eliminando...');
  try {
    var res = await window.api.eliminarNegocio(id);
    if (!res.success) throw new Error(res.error || 'No se pudo eliminar el negocio');
    if (negocioEnVista && Number(negocioEnVista.id) === Number(id)) negocioEnVista = null;
    alert('Negocio eliminado correctamente.' + (res.aviso ? '\n\n' + res.aviso : ''));
    await recargarTodoSistema();
  } catch (e) {
    alert('Error: ' + e.message);
    syncStatus.set('idle', 'Sistema en línea');
  }
}

function detalleItem(label, value, full) {
  return '<div class="detail-item' + (full ? ' full' : '') + '"><span>' + esc(label) + '</span><strong>' + esc(value === undefined || value === null || value === '' ? '-' : value) + '</strong></div>';
}

async function verNegocioPorId(id, origen) {
  origenDashboardNegocio = origen || 'negocios';
  var n = (negociosCache || []).find(function (x) { return x.id === Number(id); });
  if (!n) {
    try {
      var neg = await window.api.getNegocios();
      negociosCache = neg || [];
      n = negociosCache.find(function (x) { return x.id === Number(id); });
    } catch (e) {}
  }
  if (!n) return;
  abrirDashboardNegocio(n);
  await cargarDashboardNegocio(n.id);
}

async function abrirEditarPorId(id) {
  var n = (negociosCache || []).find(function (x) { return x.id === Number(id); });
  if (!n) {
    try {
      var neg = await window.api.getNegocios();
      negociosCache = neg || [];
      n = negociosCache.find(function (x) { return x.id === Number(id); });
    } catch (e) {}
  }
  if (n) abrirEditarNegocio(n);
}

function abrirDashboardNegocio(n) {
  negocioEnVista = n;
  navItems.forEach(function (i) { i.classList.remove('active'); });
  views.forEach(function (v) { v.classList.remove('active'); });
  document.getElementById('view-negocio-dashboard').classList.add('active');
  if (pageTitle) pageTitle.textContent = 'Dashboard del Negocio';
  var fq = document.getElementById('bdFiltroFactura');
  if (fq) fq.value = '';
  var ff = document.getElementById('bdFiltroFacturaFecha');
  if (ff) ff.value = '';

  document.getElementById('bdgCodigo').innerHTML = '<i class="ri-store-3-line"></i> ' + esc(n.codigo || '-');
  document.getElementById('bdgNombre').textContent = n.nombre_comercial || 'Negocio';
  document.getElementById('bdgInfo').textContent = [n.razon_social, n.propietario, n.ciudad].filter(Boolean).join(' · ');
  document.getElementById('bdgEstado').innerHTML = estadoBadge(n);
  document.getElementById('bdgVence').textContent = fechaCorta(n.fecha_vencimiento);
  document.getElementById('bdgMora').textContent = (n.dias_mora || 0) + ' días';
  setTexto('bdUsuarios', '0');
}

async function cargarDashboardNegocio(id) {
  try {
    var resultados = await Promise.all([
      window.api.getReporte(id),
      window.api.getVentas(id, {}),
      window.api.getProductos(id),
      window.api.getUsuariosNegocio(id)
    ]);
    var reporte = resultados[0] || {};
    var ventas = resultados[1] || [];
    var productos = resultados[2] || [];
    var usuarios = resultados[3] || [];
    var selectorVista = document.getElementById('rootUsuarioVista');
    if (selectorVista) {
      selectorVista.innerHTML = '<option value="">Elegir usuario activo</option>' + usuarios.filter(function (u) { return Number(u.activo) === 1; }).map(function (u) {
        return '<option value="' + Number(u.id) + '">' + esc((u.nombre || u.username) + ' · ' + u.rol) + '</option>';
      }).join('');
    }
    productosNegocioVista = productos;

    setTexto('bdVentasHoy', (reporte.hoy && reporte.hoy.totalVentas) || 0);
    setTexto('bdTotalHoy', '$' + Number((reporte.hoy && reporte.hoy.totalVendido) || 0).toFixed(2));
    setTexto('bdProductos', (reporte.productos && reporte.productos.productos) || 0);
    setTexto('bdStockBajo', (reporte.stockBajo && reporte.stockBajo.stockBajo) || 0);
    setTexto('bdInventario', '$' + Number((reporte.valorInventario && reporte.valorInventario.valorInventario) || 0).toFixed(2));
    setTexto('bdUsuarios', usuarios.length);

    var tbVentas = document.getElementById('bdTablaVentas');
    if (tbVentas) {
      if (!ventas.length) {
        tbVentas.innerHTML = '<tr><td colspan="6"><div class="empty"><i class="ri-bill-line"></i>Sin ventas registradas</div></td></tr>';
      } else {
        tbVentas.innerHTML = ventas.slice(0, 8).map(function (v) {
          return '<tr><td style="color:var(--accent);font-weight:600;">#' + v.id + '</td>' +
            '<td class="muted">' + esc(v.fecha) + '</td>' +
            '<td class="muted">' + esc(v.cajero || '-') + '</td>' +
            '<td class="muted">' + esc(v.mesa_nombre || v.cliente || '-') + '</td>' +
            '<td class="muted">' + esc(v.tipo_pago || '-') + '</td>' +
            '<td style="text-align:right;font-weight:600;color:var(--success);">$' + Number(v.total || 0).toFixed(2) + '</td></tr>';
        }).join('');
      }
    }

    var tbStock = document.getElementById('bdTablaStock');
    if (tbStock) {
      var bajos = productos.filter(function (p) { return Number(p.stock) < Number(p.stock_minimo); });
      if (!bajos.length) {
        tbStock.innerHTML = '<tr><td colspan="5"><div class="empty"><i class="ri-checkbox-circle-line"></i>Sin productos en stock bajo</div></td></tr>';
      } else {
        tbStock.innerHTML = bajos.slice(0, 10).map(function (p) {
          return '<tr><td class="muted">' + esc(p.codigo || '-') + '</td>' +
            '<td>' + esc(p.nombre) + '</td>' +
            '<td class="muted">' + esc(p.categoria_nombre || '-') + '</td>' +
            '<td><span class="badge badge-danger">' + p.stock + '</span></td>' +
            '<td class="muted">' + p.stock_minimo + '</td></tr>';
        }).join('');
      }
    }
    renderFacturasRoot(ventas);
    marcarSincronizado();
  } catch (e) {
    console.error('dashboard negocio', e);
  }
}

async function entrarVistaUsuarioNegocio() {
  if (!negocioEnVista) return;
  var selector = document.getElementById('rootUsuarioVista');
  var usuarioId = selector ? Number(selector.value) : 0;
  if (!usuarioId) return alert('Selecciona un usuario activo del negocio.');
  if (!confirm('Se abrirá el sistema con los permisos de ese usuario. La auditoría registrará que ROOT inició la vista y marcará sus acciones. ¿Continuar?')) return;
  var res = await window.api.rootIniciarVistaUsuario(negocioEnVista.id, usuarioId);
  if (!res || !res.success) return alert(res && res.error ? res.error : 'No se pudo abrir la vista del usuario.');
  sessionStorage.setItem('user', JSON.stringify(res.user));
  window.location.replace('app.html');
}

function programarBusquedaFacturasRoot() {
  clearTimeout(buscadorFacturasRootTimer);
  buscadorFacturasRootTimer = setTimeout(cargarFacturasRoot, 300);
}

function limpiarFiltrosFacturasRoot() {
  var q = document.getElementById('bdFiltroFactura');
  var f = document.getElementById('bdFiltroFacturaFecha');
  if (q) q.value = '';
  if (f) f.value = '';
  cargarFacturasRoot();
}

async function cargarFacturasRoot() {
  if (!negocioEnVista) return;
  var qEl = document.getElementById('bdFiltroFactura');
  var fEl = document.getElementById('bdFiltroFacturaFecha');
  var filtro = { q: qEl ? qEl.value.trim() : '', fecha: fEl ? fEl.value : '' };
  try {
    var ventas = await window.api.getVentas(negocioEnVista.id, filtro);
    renderFacturasRoot(ventas || []);
  } catch (e) {
    console.error('comprobantes root', e);
  }
}

function renderFacturasRoot(ventas) {
  facturasRoot = ventas || [];
  var tb = document.getElementById('bdTablaFacturas');
  if (!tb) return;
  if (!facturasRoot.length) {
    tb.innerHTML = '<tr><td colspan="7"><div class="empty"><i class="ri-file-list-3-line"></i>Sin comprobantes para este filtro</div></td></tr>';
    return;
  }
  tb.innerHTML = facturasRoot.map(function (v) {
    var marca = v.actualizada_en ? ' <span class="badge badge-warning" title="Comprobante corregido"><i class="ri-edit-line"></i></span>' : '';
    return '<tr>' +
      '<td style="font-weight:600;color:var(--accent)">#' + v.id + marca + '</td>' +
      '<td class="muted">' + esc(v.fecha) + '</td>' +
      '<td class="muted">' + esc(v.cajero || '-') + '</td>' +
      '<td class="muted">' + esc(v.mesa_nombre || v.cliente || '-') + '</td>' +
      '<td class="muted">' + esc(v.tipo_pago || '-') + '</td>' +
      '<td style="text-align:right;font-weight:600;color:var(--success)">$' + Number(v.total || 0).toFixed(2) + '</td>' +
      '<td style="text-align:right;white-space:nowrap">' +
        '<button class="btn btn-ghost" style="padding:6px 10px" title="Ver comprobante" onclick="verFacturaRoot(' + v.id + ')"><i class="ri-eye-line"></i></button>' +
        '<button class="btn btn-ghost" style="padding:6px 10px" title="Editar comprobante" onclick="editarFacturaRootDesde(' + v.id + ')"><i class="ri-edit-line"></i></button>' +
        '<button class="btn btn-ghost" style="padding:6px 10px;color:var(--danger)" title="Eliminar comprobante" onclick="eliminarFacturaRootDesde(' + v.id + ')"><i class="ri-delete-bin-line"></i></button>' +
      '</td></tr>';
  }).join('');
}

function dineroFacturaRoot(n) { return '$' + Number(n || 0).toFixed(2); }

function precioVentaFinalRoot(p) {
  return Number(p && (p.precio_final ?? p.precio_venta)) || 0;
}

function servicioRecalculadoFacturaRoot(subtotal, descuento, pagoCon, tipoPago) {
  if (/fiado/i.test(String(tipoPago || ''))) return 0;
  var base = Math.max(0, subtotal - descuento);
  return Math.min(
    Math.round(base * 0.10 * 100) / 100,
    Math.max(0, Math.round(((Number(pagoCon) || 0) - base) * 100) / 100)
  );
}

async function abrirFacturaRoot(id) {
  if (!negocioEnVista) return false;
  var data = await window.api.facturaObtener(negocioEnVista.id, id);
  if (!data.success) { alert(data.error || 'No se pudo abrir el comprobante'); return false; }
  facturaRootActual = data;
  facturaRootBorrador = null;
  document.getElementById('rfTitulo').textContent = 'Comprobante #' + data.venta.id;
  document.getElementById('rfVista').style.display = 'block';
  document.getElementById('rfEdicion').style.display = 'none';
  document.getElementById('rfFooterVista').style.display = 'flex';
  document.getElementById('rfFooterEdicion').style.display = 'none';
  renderFacturaRootVista();
  document.getElementById('modalFacturaRoot').classList.add('active');
  return true;
}

function verFacturaRoot(id) { abrirFacturaRoot(id); }

function renderFacturaRootVista() {
  var d = facturaRootActual;
  if (!d) return;
  var v = d.venta || {};
  var esFiado = /fiado/i.test(String(v.tipo_pago || ''));
  var neg = d.negocio || {};
  var items = d.items || [];
  var contacto = [neg.razon_social, neg.rfc ? 'NIT/RFC ' + neg.rfc : '', neg.direccion, neg.ciudad, neg.telefono].filter(Boolean).join(' · ');
  var tipo = v.tipo_venta === 'mesa' ? 'Mesa ' + (v.mesa_nombre || '') : 'Particular';
  var filas = items.map(function (item) {
    return '<tr><td style="font-weight:500">' + esc(item.nombre) + '</td>' +
      '<td style="text-align:center">' + item.cantidad + '</td>' +
      '<td style="text-align:right">' + dineroFacturaRoot(item.precio_unitario) + '</td>' +
      '<td style="text-align:right;font-weight:600">' + dineroFacturaRoot(item.subtotal) + '</td></tr>';
  }).join('');
  document.getElementById('rfVista').innerHTML =
    '<div style="display:flex;justify-content:space-between;gap:18px;flex-wrap:wrap;border-bottom:1px dashed var(--border);padding-bottom:14px;margin-bottom:14px">' +
      '<div style="font-size:12px;color:var(--text-tertiary);margin-top:3px">' + esc(contacto) + '</div></div>' +
      '<div style="text-align:right;font-size:12px;color:var(--text-secondary);line-height:1.7">' +
        '<div><b style="color:var(--text-primary)">Folio #' + v.id + '</b></div>' +
        '<div>' + esc(v.fecha_local || v.fecha || '') + '</div>' +
        '<div>Atendió: ' + esc(v.cajero || '-') + '</div></div>' +
    '</div>' +
    (v.actualizada_en ? '<div style="display:flex;gap:8px;align-items:center;background:rgba(245,158,11,0.1);border:1px solid rgba(245,158,11,0.3);border-radius:10px;padding:10px 13px;color:#fbbf24;font-size:12px;margin-bottom:14px"><i class="ri-edit-line"></i><span>Comprobante modificado el ' + esc(v.actualizada_en) + '</span></div>' : '') +
    '<div style="display:flex;gap:18px;flex-wrap:wrap;font-size:12px;color:var(--text-secondary);margin-bottom:14px">' +
      '<span>Cliente: <b style="color:var(--text-primary)">' + esc(v.cliente || 'Público General') + '</b></span>' +
      '<span>Tipo: <b style="color:var(--text-primary)">' + esc(tipo) + '</b></span>' +
      '<span>Pago: <b style="color:var(--text-primary)">' + esc(v.tipo_pago || 'efectivo') + '</b></span>' +
    '</div>' +
    '<div class="table-container" style="border:1px solid var(--border);border-radius:12px;overflow:hidden">' +
      '<table class="table" style="font-size:13px"><thead><tr><th>Producto</th><th style="text-align:center">Cant.</th><th style="text-align:right">Precio</th><th style="text-align:right">Importe</th></tr></thead>' +
      '<tbody>' + filas + '</tbody></table></div>' +
    '<div style="margin-top:14px;background:rgba(0,0,0,0.22);border:1px solid var(--border);border-radius:12px;padding:16px 18px;font-size:13px">' +
      '<div style="display:flex;justify-content:space-between;color:var(--text-secondary);margin-bottom:8px"><span>Subtotal</span><span>' + dineroFacturaRoot(v.subtotal) + '</span></div>' +
      '<div style="display:flex;justify-content:space-between;color:var(--text-secondary);margin-bottom:8px"><span>Descuento</span><span>' + dineroFacturaRoot(v.descuento) + '</span></div>' +
      (Number(v.propina) > 0.009 ? '<div style="display:flex;justify-content:space-between;color:var(--text-secondary);margin-bottom:8px"><span>Servicio</span><span>' + dineroFacturaRoot(v.propina) + '</span></div>' : '') +
      '<div style="display:flex;justify-content:space-between;font-size:17px;font-weight:700;border-top:1px solid var(--border);padding-top:10px"><span>TOTAL PAGADO</span><span style="color:var(--success)">' + dineroFacturaRoot(v.total) + '</span></div>' +
      (esFiado
        ? '<div style="display:flex;justify-content:space-between;color:var(--text-secondary);margin-top:8px"><span>Abonado</span><span>' + dineroFacturaRoot(v.monto_abonado) + '</span></div>' +
          '<div style="display:flex;justify-content:space-between;color:var(--text-secondary);margin-top:6px"><span>Saldo pendiente</span><span>' + dineroFacturaRoot(Math.max(0, (Number(v.total) || 0) - (Number(v.monto_abonado) || 0))) + '</span></div>'
        : '<div style="display:flex;justify-content:space-between;color:var(--text-secondary);margin-top:8px"><span>Paga con</span><span>' + dineroFacturaRoot(v.pago_con) + '</span></div>' +
          '<div style="display:flex;justify-content:space-between;color:var(--text-secondary);margin-top:6px"><span>Cambio</span><span>' + dineroFacturaRoot(v.cambio) + '</span></div>') +
    '</div>';
}

function stockDisponibleFacturaRoot(productoId, cantidadOriginal) {
  var producto = (productosNegocioVista || []).find(function (p) { return Number(p.id) === Number(productoId); });
  return (producto ? Number(producto.stock) || 0 : 0) + (Number(cantidadOriginal) || 0);
}

function iniciarEdicionFacturaRoot() {
  var d = facturaRootActual;
  if (!d) return;
  facturaRootBorrador = {
    cliente: d.venta.cliente || 'Público General',
    descuento: Number(d.venta.descuento) || 0,
    items: (d.items || []).map(function (item) {
      return {
        producto_id: item.producto_id,
        nombre: item.nombre,
        cantidad: Number(item.cantidad) || 0,
        precio: Number(item.precio_unitario) || 0,
        disponible: stockDisponibleFacturaRoot(item.producto_id, item.cantidad)
      };
    })
  };
  document.getElementById('rfCliente').value = facturaRootBorrador.cliente;
  document.getElementById('rfTipo').value = d.venta.tipo_venta === 'mesa' ? 'Mesa ' + (d.venta.mesa_nombre || '') : 'Particular';
  var sel = document.getElementById('rfAddProducto');
  var activos = (productosNegocioVista || []).filter(function (p) { return Number(p.activo) !== 0; });
  sel.innerHTML = activos.length
    ? activos.map(function (p) { return '<option value="' + p.id + '">' + esc(p.nombre) + ' · $' + precioVentaFinalRoot(p).toFixed(2) + ' (stock ' + p.stock + ')</option>'; }).join('')
    : '<option value="">No hay productos disponibles</option>';
  renderFacturaRootEdicion();
  document.getElementById('rfVista').style.display = 'none';
  document.getElementById('rfEdicion').style.display = 'block';
  document.getElementById('rfFooterVista').style.display = 'none';
  document.getElementById('rfFooterEdicion').style.display = 'flex';
}

function cancelarEdicionFacturaRoot() {
  facturaRootBorrador = null;
  document.getElementById('rfVista').style.display = 'block';
  document.getElementById('rfEdicion').style.display = 'none';
  document.getElementById('rfFooterVista').style.display = 'flex';
  document.getElementById('rfFooterEdicion').style.display = 'none';
}

function renderFacturaRootEdicion() {
  if (!facturaRootBorrador) return;
  document.getElementById('rfItems').innerHTML = facturaRootBorrador.items.map(function (item, idx) {
    return '<tr><td style="font-weight:500">' + esc(item.nombre) +
      '<div style="font-size:11px;color:var(--text-tertiary);margin-top:2px">' + (item.producto_id ? 'Disponible: ' + item.disponible : 'Producto ya no existe') + '</div></td>' +
      '<td style="text-align:center"><div class="qty-control" style="display:inline-flex">' +
        '<button class="qty-btn" onclick="cambiarCantidadFacturaRoot(' + idx + ',-1)"><i class="ri-subtract-line"></i></button>' +
        '<span class="qty-value">' + item.cantidad + '</span>' +
        '<button class="qty-btn" onclick="cambiarCantidadFacturaRoot(' + idx + ',1)"><i class="ri-add-line"></i></button></div></td>' +
      '<td style="text-align:right">' + dineroFacturaRoot(item.precio) + '</td>' +
      '<td style="text-align:right;font-weight:600">' + dineroFacturaRoot(item.precio * item.cantidad) + '</td>' +
      '<td style="text-align:right"><button class="btn btn-ghost" style="padding:6px 10px;color:var(--danger)" onclick="quitarItemFacturaRoot(' + idx + ')"><i class="ri-delete-bin-line"></i></button></td></tr>';
  }).join('');
  var subtotal = facturaRootBorrador.items.reduce(function (acc, item) { return acc + item.precio * item.cantidad; }, 0);
  var descuento = Math.min(facturaRootBorrador.descuento || 0, subtotal);
  var venta = (facturaRootActual && facturaRootActual.venta) || {};
  var esFiado = /fiado/i.test(String(venta.tipo_pago || ''));
  var servicio = servicioRecalculadoFacturaRoot(subtotal, descuento, venta.pago_con, venta.tipo_pago);
  var total = Math.round((Math.max(0, subtotal - descuento) + servicio) * 100) / 100;
  var excedePago = !esFiado && (Number(venta.pago_con) || 0) < total;
  document.getElementById('rfTotales').innerHTML =
    '<div style="display:flex;justify-content:space-between;color:var(--text-secondary);margin-bottom:8px"><span>Subtotal</span><span>' + dineroFacturaRoot(subtotal) + '</span></div>' +
    '<div style="display:flex;justify-content:space-between;color:var(--text-secondary);margin-bottom:8px"><span>Descuento</span><span>' + dineroFacturaRoot(descuento) + '</span></div>' +
    (servicio > 0 ? '<div style="display:flex;justify-content:space-between;color:var(--text-secondary);margin-bottom:8px"><span>Servicio</span><span>' + dineroFacturaRoot(servicio) + '</span></div>' : '') +
    '<div style="display:flex;justify-content:space-between;font-size:17px;font-weight:700"><span>Nuevo total</span><span style="color:var(--success)">' + dineroFacturaRoot(total) + '</span></div>' +
    (excedePago ? '<div style="color:var(--danger);font-size:12px;margin-top:8px">El nuevo total supera el pago registrado. Anula la venta y vuelve a cobrarla.</div>' : '');
}

function cambiarCantidadFacturaRoot(idx, delta) {
  if (!facturaRootBorrador) return;
  var item = facturaRootBorrador.items[idx];
  if (!item) return;
  var nueva = item.cantidad + delta;
  if (nueva < 1) return;
  if (delta > 0 && item.producto_id && nueva > item.disponible) {
    return alert('Stock insuficiente para ' + item.nombre + '. Disponible: ' + item.disponible + '.');
  }
  item.cantidad = nueva;
  renderFacturaRootEdicion();
}

function quitarItemFacturaRoot(idx) {
  if (!facturaRootBorrador) return;
  if (facturaRootBorrador.items.length <= 1) {
    return alert('El comprobante debe conservar al menos un producto. Si deseas anularla, usa Eliminar comprobante.');
  }
  facturaRootBorrador.items.splice(idx, 1);
  renderFacturaRootEdicion();
}

function agregarProductoFacturaRoot() {
  if (!facturaRootBorrador) return;
  var productoId = Number(document.getElementById('rfAddProducto').value);
  var cantidad = Math.floor(Number(document.getElementById('rfAddCantidad').value));
  if (!productoId) return alert('Selecciona un producto');
  if (!Number.isFinite(cantidad) || cantidad < 1) return alert('La cantidad debe ser mayor a cero');
  var producto = (productosNegocioVista || []).find(function (p) { return Number(p.id) === productoId; });
  if (!producto) return alert('El producto ya no está disponible');
  var existente = facturaRootBorrador.items.find(function (item) { return Number(item.producto_id) === productoId; });
  if (existente) {
    var nueva = existente.cantidad + cantidad;
    if (nueva > existente.disponible) return alert('Stock insuficiente para ' + existente.nombre + '. Disponible: ' + existente.disponible + '.');
    existente.cantidad = nueva;
  } else {
    if (cantidad > Number(producto.stock)) return alert('Stock insuficiente para ' + producto.nombre + '. Disponible: ' + producto.stock + '.');
    facturaRootBorrador.items.push({
      producto_id: producto.id,
      nombre: producto.nombre,
      cantidad: cantidad,
      precio: precioVentaFinalRoot(producto),
      disponible: Number(producto.stock) || 0
    });
  }
  document.getElementById('rfAddCantidad').value = '1';
  renderFacturaRootEdicion();
}

async function editarFacturaRootDesde(id) {
  var abierta = await abrirFacturaRoot(id);
  if (abierta) iniciarEdicionFacturaRoot();
}

function editarFacturaRoot() {
  if (!facturaRootActual) return;
  iniciarEdicionFacturaRoot();
}

async function guardarFacturaRoot() {
  if (!facturaRootActual || !facturaRootBorrador || !negocioEnVista) return;
  var payload = {
    cliente: document.getElementById('rfCliente').value.trim(),
    items: facturaRootBorrador.items.map(function (item) { return { producto_id: item.producto_id, cantidad: item.cantidad }; })
  };
  var res = await window.api.facturaActualizar(negocioEnVista.id, facturaRootActual.venta.id, payload);
  if (!res.success) return alert(res.error || 'No se pudo guardar el comprobante');
  alert('Comprobante #' + facturaRootActual.venta.id + ' actualizado.\n\nNuevo total: ' + dineroFacturaRoot(res.total));
  cerrarModal('modalFacturaRoot');
  await cargarDashboardNegocio(negocioEnVista.id);
}

function eliminarFacturaRootDesde(id) {
  if (!negocioEnVista) return;
  ejecutarEliminarFacturaRoot(id);
}

function eliminarFacturaRoot() {
  if (!facturaRootActual) return;
  ejecutarEliminarFacturaRoot(facturaRootActual.venta.id);
}

async function ejecutarEliminarFacturaRoot(id) {
  if (!negocioEnVista) return;
  if (!confirm('¿Eliminar el comprobante #' + id + '?\n\nTodos los productos volverán al inventario y el comprobante desaparecerá del sistema.')) return;
  var res = await window.api.facturaEliminar(negocioEnVista.id, id, {});
  if (!res.success) return alert(res.error || 'No se pudo eliminar el comprobante');
  alert('Comprobante #' + id + ' eliminado. Los productos volvieron al inventario.');
  cerrarModal('modalFacturaRoot');
  await cargarDashboardNegocio(negocioEnVista.id);
}

async function imprimirFacturaRoot() {
  if (!facturaRootActual || !negocioEnVista) return;
  var res = await window.api.facturaImprimir(negocioEnVista.id, facturaRootActual.venta.id);
  if (!res.success) alert(res.error || 'No se pudo abrir la impresión');
}

async function pdfFacturaRoot() {
  if (!facturaRootActual || !negocioEnVista) return;
  var res = await window.api.facturaPdf(negocioEnVista.id, facturaRootActual.venta.id);
  if (res.success) alert('Copia guardada en PDF:\n' + res.path);
  else if (!res.canceled) alert(res.error || 'No se pudo generar el PDF');
}

function verFichaNegocio() {
  if (negocioEnVista) verNegocio(negocioEnVista);
}

function editarNegocioVisto() {
  if (negocioEnVista) abrirEditarNegocio(negocioEnVista);
}

function volverDeDashboardNegocio() {
  irA(origenDashboardNegocio || 'negocios');
}

async function recargarTodoSistema() {
  syncStatus.set('loading', 'Sincronizando...');
  try {
    await Promise.all([
      cargarStats(),
      cargarNegociosDash(),
      cargarNegocios(),
      cargarSelNegocios(),
      cargarMembresiasCache(),
      listarUsuarios(),
      cargarNotificaciones(),
      cargarConfig()
    ]);
    if (document.getElementById('view-membresias') && document.getElementById('view-membresias').classList.contains('active')) await cargarMembresiasRoot();
    if (document.getElementById('view-ingresos') && document.getElementById('view-ingresos').classList.contains('active')) await cargarIngresos();
    marcarSincronizado();
    if (negocioEnVista && document.getElementById('view-negocio-dashboard').classList.contains('active')) {
      await cargarDashboardNegocio(negocioEnVista.id);
    }
  } catch (e) {
    syncStatus.set('idle', 'Sistema en línea');
  }
}

function verNegocio(n) {
  negocioEnVista = n;
  var registro = n.fecha_registro ? String(n.fecha_registro).slice(0, 16) : '-';
  document.getElementById('detalleNegocio').innerHTML = [
    detalleItem('Código', n.codigo),
    '<div class="detail-item"><span>Estado</span>' + estadoBadge(n) + '</div>',
    detalleItem('Razón Social', n.razon_social),
    detalleItem('Nombre Comercial', n.nombre_comercial),
    detalleItem('Propietario', n.propietario),
    detalleItem('Teléfono', n.telefono),
    detalleItem('Correo Electrónico', n.correo),
    detalleItem('NIT', n.rfc),
    detalleItem('Ciudad', n.ciudad),
    detalleItem('WhatsApp', n.whatsapp_contacto),
    detalleItem('Dirección', n.direccion, true),
    detalleItem('Días de Activación', n.dias_activacion),
    detalleItem('Días de Mora', n.dias_mora),
    detalleItem('Fecha de Registro', registro),
    detalleItem('Fecha de Activación', fechaCorta(n.fecha_activacion)),
    detalleItem('Fecha de Vencimiento', fechaCorta(n.fecha_vencimiento)),
    detalleItem('Fecha de Corte', fechaCorta(n.fecha_corte)),
    detalleItem('Membresía', n.membresia_nombre || nombreMembresia(n.membresia_id) || 'Sin asignar'),
    detalleItem('Código de licencia', n.licencia_codigo || 'Sin asignar'),
    detalleItem('Código activado', n.licencia_codigo_confirmado ? 'SÍ' : 'PENDIENTE'),
    detalleItem('Contraseña maestra', n.password_maestra || 'Sin configurar'),
    detalleItem('Observaciones', n.observaciones, true)
  ].join('');
  document.getElementById('modalVerNegocio').classList.add('active');
}

async function generarCodigoLicenciaVisto() {
  if (!negocioEnVista) return;
  if (!confirm('¿Generar un nuevo código de licencia?\n\nEl código anterior dejará de servir y el administrador deberá ingresar el nuevo con internet.')) return;
  syncStatus.set('loading', 'Generando código...');
  try {
    var res = await window.api.generarCodigoLicencia(negocioEnVista.id);
    if (!res.success) throw new Error(res.error || 'No se pudo generar el código');
    negocioEnVista.licencia_codigo = res.codigo_licencia;
    negocioEnVista.licencia_codigo_confirmado = 0;
    mostrarClaveActivacion(res.codigo_licencia);
    verNegocio(negocioEnVista);
    alert('Nuevo código de licencia para el administrador:\n\n' + res.codigo_licencia + '\n\nEntrégalo a Pacific Code/admin. La activación se guarda en el equipo y se sincroniza con la nube cuando haya conexión.');
    await recargarTodoSistema();
  } catch (e) {
    alert('Error: ' + e.message);
    syncStatus.set('idle', 'Sistema en línea');
  }
}

var onboardingPaso = 1;
var onboardingNegocio = null;

async function verificarOnboarding() {
  try {
    var res = await window.api.onboardingEstado();
    if (res && res.success && !res.done) {
      onboardingPaso = 1;
      irPasoOnboarding(1);
      limiteFechaHoy('obFechaAct');
      document.getElementById('modalOnboarding').classList.add('active');
    }
  } catch (e) {
    console.error('onboarding', e);
  }
}

function obError(texto, ok) {
  var el = document.getElementById('obError');
  if (!el) return;
  el.textContent = texto || '';
  el.style.color = ok ? '#22c55e' : '#f87171';
}

function irPasoOnboarding(paso) {
  onboardingPaso = paso;
  for (var i = 1; i <= 4; i++) {
    var seccion = document.getElementById('obPaso' + i);
    if (seccion) seccion.style.display = i === paso ? 'block' : 'none';
  }
  var titulos = ['Seguridad ROOT', 'Datos del negocio', 'Administrador y clave maestra', 'Respaldos y actualizaciones'];
  var texto = document.getElementById('obPasoTexto');
  if (texto) texto.textContent = 'Paso ' + paso + ' de 4 · ' + titulos[paso - 1];
  var atras = document.getElementById('obBtnAtras');
  if (atras) atras.style.display = paso > 1 ? '' : 'none';
  var siguiente = document.getElementById('obBtnSiguiente');
  if (siguiente) {
    siguiente.innerHTML = paso === 4
      ? '<i class="ri-check-line"></i> Finalizar configuración'
      : '<i class="ri-save-line"></i> Guardar y continuar';
  }
  obError('');
}

function onboardingAtras() {
  if (onboardingPaso > 1) irPasoOnboarding(onboardingPaso - 1);
}

async function onboardingSiguiente() {
  var boton = document.getElementById('obBtnSiguiente');
  boton.disabled = true;
  var textoOriginal = boton.textContent;
  var huboError = false;
  boton.textContent = 'GUARDANDO...';
  obError('');
  try {
    if (onboardingPaso === 1) {
      var actual = document.getElementById('obRootActual').value;
      var nueva = document.getElementById('obRootNueva').value;
      var nueva2 = document.getElementById('obRootNueva2').value;
      if (nueva.length < 8) throw new Error('La nueva contraseña ROOT debe tener al menos 8 caracteres');
      if (nueva !== nueva2) throw new Error('Las contraseñas ROOT no coinciden');
      var resRoot = await window.api.cambiarPasswordRoot({ actual: actual, nueva: nueva });
      if (!resRoot.success) throw new Error(resRoot.error || 'No se pudo cambiar la contraseña ROOT');
    } else if (onboardingPaso === 2) {
      var data = {
        razon_social: document.getElementById('obRazon').value.trim(),
        nombre_comercial: document.getElementById('obComercial').value.trim(),
        rfc: document.getElementById('obRfc').value.trim(),
        propietario: document.getElementById('obPropietario').value.trim(),
        telefono: document.getElementById('obTelefono').value.trim(),
        whatsapp_contacto: document.getElementById('obWhatsapp').value.trim(),
        direccion: document.getElementById('obDireccion').value.trim(),
        ciudad: document.getElementById('obCiudad').value.trim(),
        correo: document.getElementById('obCorreo').value.trim(),
        dias_activacion: document.getElementById('obDias').value,
        dias_mora: document.getElementById('obMora').value,
        fecha_activacion: document.getElementById('obFechaAct').value
      };
      if (!data.razon_social || !data.nombre_comercial) throw new Error('Razón social y nombre comercial son obligatorios');
      if (fechaEsPasada(data.fecha_activacion)) throw new Error('La fecha de activación no puede ser anterior a hoy. La licencia se cuenta desde la fecha actual hacia adelante.');
      var resNegocio = await window.api.crearNegocio(data);
      if (!resNegocio.success) throw new Error(resNegocio.error || 'No se pudo crear el negocio');
      onboardingNegocio = resNegocio;
      document.getElementById('obCodigoGenerado').textContent = resNegocio.codigo_licencia || '-';
    } else if (onboardingPaso === 3) {
      if (!onboardingNegocio || !onboardingNegocio.id) throw new Error('No hay un negocio configurado');
      var username = document.getElementById('obAdminUser').value.trim();
      var password = document.getElementById('obAdminPass').value;
      var nombre = document.getElementById('obAdminNombre').value.trim();
      var maestra = document.getElementById('obMaestra').value;
      if (username.length < 3) throw new Error('El usuario administrador debe tener al menos 3 caracteres');
      if (password.length < 4) throw new Error('La contraseña del administrador debe tener al menos 4 caracteres');
      if (!maestra) throw new Error('La clave maestra del administrador es obligatoria');
      if (maestra.length < 8) throw new Error('La clave maestra debe tener al menos 8 caracteres');
      var resAdmin = await window.api.crearUsuarioNegocio({
        negocio_id: onboardingNegocio.id,
        username: username,
        password: password,
        nombre: nombre || username,
        rol: 'admin',
        password_maestra: maestra
      });
      if (!resAdmin.success) throw new Error(resAdmin.error || 'No se pudo crear el administrador');
    } else {
      var carpeta = document.getElementById('obBackupFolder').value.trim();
      var passBackup = document.getElementById('obBackupPass').value;
      var feed = document.getElementById('obUpdateFeed').value.trim();
      if (carpeta) {
        var resBackup = await window.api.backupSetConfig({ folder: carpeta, enabled: true });
        if (!resBackup.success) throw new Error(resBackup.error || 'No se pudo configurar la carpeta de respaldos');
      }
      if (passBackup) {
        var resPass = await window.api.backupSetPassword({ password: passBackup });
        if (!resPass.success) throw new Error(resPass.error || 'No se pudo configurar el cifrado de respaldos');
      }
      if (feed) {
        var resFeed = await window.api.updateSetConfig({ feed: feed });
        if (!resFeed.success) throw new Error(resFeed.error || 'No se pudo configurar el origen de actualizaciones');
      }
      var fbEmail = document.getElementById('obFbSyncEmail').value.trim();
      var fbPassword = document.getElementById('obFbSyncPassword').value;
      if (fbEmail || fbPassword) {
        var resFb = await window.api.firebaseSetCredentials({ email: fbEmail, password: fbPassword });
        if (!resFb.success) throw new Error(resFb.error || 'No se pudieron guardar las credenciales de sincronización');
      }
      var resFin = await window.api.onboardingFinalizar();
      if (!resFin.success) throw new Error(resFin.error || 'No se pudo finalizar la configuración');
      cerrarModal('modalOnboarding');
      alert('Configuración inicial completada.\n\nCódigo de licencia para el administrador:\n' + (onboardingNegocio ? onboardingNegocio.codigo_licencia : '-') + '\n\nEntrégalo al administrador. La activación se guarda en el equipo y se sincroniza con la nube cuando haya conexión.');
      await recargarTodoSistema();
      return;
    }
    irPasoOnboarding(onboardingPaso + 1);
  } catch (e) {
    huboError = true;
    obError(e.message || 'Error inesperado');
  } finally {
    boton.disabled = false;
    if (huboError) boton.textContent = textoOriginal;
  }
}

function toggleClaveMaestraVisibilidad(inputId, btn) {
  var input = document.getElementById(inputId);
  if (!input || !btn) return;
  var visible = input.type === 'password';
  input.type = visible ? 'text' : 'password';
  btn.innerHTML = visible ? '<i class="ri-eye-line"></i>' : '<i class="ri-eye-off-line"></i>';
  btn.title = visible ? 'Ocultar contraseña maestra' : 'Ver contraseña maestra';
  btn.setAttribute('aria-label', btn.title);
}

function abrirEditarNegocio(n) {
  negocioEnVista = n;
  var set = function (id, value) {
    var el = document.getElementById(id);
    if (el) el.value = value === undefined || value === null ? '' : value;
  };
  set('eId', n.id);
  set('eCodigo', n.codigo);
  set('eMembresia', n.membresia_id || '');
  set('eClaveActivacion', n.licencia_codigo || '');
  set('eRazon', n.razon_social);
  set('eComercial', n.nombre_comercial);
  set('ePropietario', n.propietario);
  set('eTelefono', n.telefono);
  set('eCorreo', n.correo);
  set('eRfc', n.rfc);
  set('eCiudad', n.ciudad);
  set('eWhatsapp', n.whatsapp_contacto);
  set('eDireccion', n.direccion);
  set('eDias', n.dias_activacion);
  set('eMora', n.dias_mora);
  set('eFechaAct', n.fecha_activacion);
  set('eFechaVenc', n.fecha_vencimiento);
  set('eObservaciones', n.observaciones);
  set('eClaveMaestra', n.password_maestra || '');
  var claveMaestraInput = document.getElementById('eClaveMaestra');
  if (claveMaestraInput && claveMaestraInput.type !== 'password') toggleClaveMaestraVisibilidad('eClaveMaestra', document.getElementById('btnVerClaveMaestra'));
  document.getElementById('eEstado').value = n.estado === 'SUSPENDIDO' ? 'SUSPENDIDO' : 'ACTIVO';
  var selMembresia = document.getElementById('eMembresia');
  if (selMembresia && !selMembresia.options.length) {
    cargarMembresiasCache().then(function () { selMembresia.value = n.membresia_id || ''; });
  }
  document.getElementById('modalEditarNegocio').classList.add('active');
}

async function guardarClaveMaestraNegocio() {
  var id = document.getElementById('eId').value;
  var clave = document.getElementById('eClaveMaestra').value.trim();
  if (!id) return alert('Selecciona un negocio válido');
  if (clave.length < 8) return alert('La contraseña maestra debe tener al menos 8 caracteres');
  syncStatus.set('loading', 'Guardando clave...');
  try {
    var res = await window.api.passwordMaestraCambiar({ negocioId: Number(id), password: clave });
    if (!res.success) {
      alert('Error: ' + (res.error || 'no se pudo guardar la contraseña maestra'));
      syncStatus.set('idle', 'Sistema en línea');
      return;
    }
    alert('Contraseña maestra guardada y sincronizada con la nube.');
    await recargarTodoSistema();
    var actual = (negociosCache || []).find(function (x) { return x.id === Number(id); });
    if (actual && document.getElementById('modalEditarNegocio').classList.contains('active')) {
      document.getElementById('eClaveMaestra').value = actual.password_maestra || clave;
    }
    marcarSincronizado();
  } catch (e) {
    alert('Error: ' + e.message);
    syncStatus.set('idle', 'Sistema en línea');
  }
}

async function quitarClaveMaestraNegocio() {
  var id = document.getElementById('eId').value;
  if (!id) return;
  if (!confirm('¿Quitar la contraseña maestra de este negocio?\n\nLos cajeros ya no podrán modificar ni eliminar comprobantes hasta que se configure otra.')) return;
  syncStatus.set('loading', 'Guardando clave...');
  try {
    var res = await window.api.passwordMaestraCambiar({ negocioId: Number(id), quitar: true });
    if (!res.success) {
      alert('Error: ' + (res.error || 'no se pudo quitar la contraseña maestra'));
      syncStatus.set('idle', 'Sistema en línea');
      return;
    }
    document.getElementById('eClaveMaestra').value = '';
    alert('Contraseña maestra eliminada.');
    await recargarTodoSistema();
    marcarSincronizado();
  } catch (e) {
    alert('Error: ' + e.message);
    syncStatus.set('idle', 'Sistema en línea');
  }
}

function editarDesdeVer() {
  var negocio = negocioEnVista;
  cerrarModal('modalVerNegocio');
  if (negocio) abrirEditarNegocio(negocio);
}

async function guardarEdicionNegocio() {
  var data = {
    id: document.getElementById('eId').value,
    codigo: document.getElementById('eCodigo').value,
    membresia_id: document.getElementById('eMembresia').value,
    razon_social: document.getElementById('eRazon').value.trim(),
    nombre_comercial: document.getElementById('eComercial').value.trim(),
    propietario: document.getElementById('ePropietario').value.trim(),
    telefono: document.getElementById('eTelefono').value.trim(),
    direccion: document.getElementById('eDireccion').value.trim(),
    ciudad: document.getElementById('eCiudad').value.trim(),
    correo: document.getElementById('eCorreo').value.trim(),
    rfc: document.getElementById('eRfc').value.trim(),
    whatsapp_contacto: document.getElementById('eWhatsapp').value.trim(),
    dias_activacion: document.getElementById('eDias').value,
    dias_mora: document.getElementById('eMora').value,
    fecha_activacion: document.getElementById('eFechaAct').value,
    fecha_vencimiento: document.getElementById('eFechaVenc').value,
    estado: document.getElementById('eEstado').value,
    observaciones: document.getElementById('eObservaciones').value
  };
  if (!data.razon_social || !data.nombre_comercial) return alert('Razón social y nombre comercial son obligatorios');
  if (!data.membresia_id) return alert('Seleccione una membresía');
  var fechaActAnterior = String((negocioEnVista && negocioEnVista.fecha_activacion) || '').slice(0, 10);
  var fechaVencAnterior = String((negocioEnVista && negocioEnVista.fecha_vencimiento) || '').slice(0, 10);
  if (String(data.fecha_activacion).slice(0, 10) !== fechaActAnterior && fechaEsPasada(data.fecha_activacion)) {
    return alert('La fecha de activación no puede ser anterior a hoy. La licencia se cuenta desde la fecha actual hacia adelante.');
  }
  if (String(data.fecha_vencimiento).slice(0, 10) !== fechaVencAnterior && fechaEsPasada(data.fecha_vencimiento)) {
    return alert('La fecha de vencimiento no puede ser anterior a hoy. Para reactivar usa “Renovar licencia”.');
  }

  syncStatus.set('loading', 'Guardando...');
  try {
    var res = await window.api.actualizarNegocio(data);
    if (res.success) {
      if (res.codigo_licencia) {
        mostrarClaveActivacion(res.codigo_licencia);
        var claveEdit = document.getElementById('eClaveActivacion');
        if (claveEdit) claveEdit.value = res.codigo_licencia;
      }
      var ingresoEdit = Number(res.monto || 0) > 0
        ? '\n\nIngreso registrado: ' + dineroEnteroRoot(res.monto) + ' (' + Number(res.meses || 0) + ' mes(es) de la membresía).'
        : '';
      alert(res.codigo_licencia
        ? 'Negocio actualizado. Como cambiaron las fechas, se generó un nuevo código de licencia:\n\n' + res.codigo_licencia + '\n\nEntrégalo al administrador.' + ingresoEdit
        : 'Negocio actualizado' + ingresoEdit);
      cerrarModal('modalEditarNegocio');
      await recargarTodoSistema();
      var actual = (negociosCache || []).find(function (x) { return x.id === Number(data.id); });
      if (actual && document.getElementById('view-negocio-dashboard').classList.contains('active')) {
        abrirDashboardNegocio(actual);
        await cargarDashboardNegocio(actual.id);
      }
    } else {
      alert('Error: ' + (res.error || 'intente de nuevo'));
      syncStatus.set('idle', 'Sistema en línea');
    }
  } catch (e) {
    alert('Error: ' + e.message);
    syncStatus.set('idle', 'Sistema en línea');
  }
}

async function cargarMembresiasRoot() {
  try { membresiasRoot = (await window.api.getMembresias()) || []; }
  catch (e) { membresiasRoot = []; }
  await cargarMembresiasCache();
  var tb = document.getElementById('tablaMembresias');
  if (!tb) return;
  if (!membresiasRoot.length) {
    tb.innerHTML = '<tr><td colspan="7"><div class="empty"><i class="ri-vip-crown-line"></i>No hay membresías registradas</div></td></tr>';
    return;
  }
  tb.innerHTML = membresiasRoot.map(function (m, idx) {
    var activa = Number(m.activa) !== 0;
    return '<tr>' +
      '<td><strong>' + esc(m.nombre) + '</strong></td>' +
      '<td class="muted">' + esc(m.descripcion || '-') + '</td>' +
      '<td style="font-weight:600;color:var(--success)">' + dineroEnteroRoot(m.precio) + '</td>' +
      '<td class="muted">' + (m.modulos || []).length + ' módulos' + (Number(m.max_sucursales) ? ' · ' + Number(m.max_sucursales) + ' sucursales' : '') + '</td>' +
      '<td><span class="badge ' + (activa ? 'badge-success' : 'badge-danger') + '">' + (activa ? 'Activa' : 'Inactiva') + '</span></td>' +
      '<td class="muted">' + esc(fechaCorta(m.created_at)) + '</td>' +
      '<td><div class="actions">' +
        '<button class="icon-btn" title="Editar" onclick="editarMembresiaRoot(' + idx + ')"><i class="ri-edit-line"></i></button>' +
        '<button class="icon-btn danger" title="Eliminar" onclick="eliminarMembresiaRoot(' + idx + ')"><i class="ri-delete-bin-line"></i></button>' +
      '</div></td></tr>';
  }).join('');
}

function renderModulosMembresia(seleccionados) {
  var cont = document.getElementById('mModulos');
  if (!cont) return;
  var elegidos = Array.isArray(seleccionados) ? seleccionados : [];
  cont.innerHTML = MODULOS_ROOT.map(function (m) {
    return '<label class="module-option">' + htmlModuloRoot(m, elegidos.indexOf(m.id) >= 0) + '</label>';
  }).join('');
  cont.querySelectorAll('input').forEach(function (input) { input.addEventListener('change', function () { aplicarDependenciaVentaCaja('#mModulos'); }); });
  aplicarDependenciaVentaCaja('#mModulos');
}

function modulosSeleccionadosMembresia() {
  return Array.prototype.slice.call(document.querySelectorAll('#mModulos input:checked')).map(function (i) { return i.value; });
}

function nuevaMembresiaRoot() {
  document.getElementById('mId').value = '';
  document.getElementById('mTitulo').textContent = 'Nueva membresía';
  document.getElementById('mNombre').value = '';
  document.getElementById('mDescripcion').value = '';
  document.getElementById('mPrecio').value = 0;
  document.getElementById('mMaxSucursales').value = 0;
  document.getElementById('mActiva').checked = true;
  renderModulosMembresia(['venta', 'caja', 'productos', 'categorias', 'clientes', 'historial']);
  document.getElementById('modalMembresia').classList.add('active');
}

function editarMembresiaRoot(idx) {
  var m = membresiasRoot[idx];
  if (!m) return;
  document.getElementById('mId').value = m.id;
  document.getElementById('mTitulo').textContent = 'Editar membresía';
  document.getElementById('mNombre').value = m.nombre || '';
  document.getElementById('mDescripcion').value = m.descripcion || '';
  document.getElementById('mPrecio').value = Math.round(Number(m.precio) || 0);
  document.getElementById('mMaxSucursales').value = Math.max(0, Number(m.max_sucursales) || 0);
  document.getElementById('mActiva').checked = Number(m.activa) !== 0;
  renderModulosMembresia(m.modulos || []);
  document.getElementById('modalMembresia').classList.add('active');
}

async function guardarMembresiaRoot() {
  var precioMembresia = Number(document.getElementById('mPrecio').value);
  var data = {
    id: document.getElementById('mId').value,
    nombre: document.getElementById('mNombre').value.trim(),
    descripcion: document.getElementById('mDescripcion').value.trim(),
    precio: Math.round(precioMembresia),
    max_sucursales: Math.max(0, parseInt(document.getElementById('mMaxSucursales').value, 10) || 0),
    modulos: modulosSeleccionadosMembresia(),
    activa: document.getElementById('mActiva').checked
  };
  if (!data.nombre) return alert('El nombre de la membresía es obligatorio');
  if (!Number.isInteger(precioMembresia) || precioMembresia < 0) return alert('El precio debe ser un número entero mayor o igual a cero');
  if (!data.modulos.length) return alert('Seleccione al menos un módulo');
  syncStatus.set('loading', 'Guardando...');
  try {
    var res = data.id
      ? await window.api.actualizarMembresia(data)
      : await window.api.crearMembresia(data);
    if (!res || !res.success) throw new Error((res && res.error) || 'No se pudo guardar la membresía');
    cerrarModal('modalMembresia');
    await cargarMembresiasRoot();
    marcarSincronizado();
  } catch (e) {
    alert('Error: ' + e.message);
    syncStatus.set('idle', 'Sistema en línea');
  }
}

async function eliminarMembresiaRoot(idx) {
  var m = membresiasRoot[idx];
  if (!m) return;
  if (!confirm('¿Eliminar la membresía "' + m.nombre + '"?')) return;
  syncStatus.set('loading', 'Eliminando...');
  try {
    var res = await window.api.eliminarMembresia(m.id);
    if (!res || !res.success) throw new Error((res && res.error) || 'No se pudo eliminar la membresía');
    await cargarMembresiasRoot();
    marcarSincronizado();
  } catch (e) {
    alert('Error: ' + e.message);
    syncStatus.set('idle', 'Sistema en línea');
  }
}

function llenarSelectNegociosIngresos() {
  var sel = document.getElementById('ingFiltroNegocio');
  if (!sel) return;
  var actual = sel.value;
  sel.innerHTML = '<option value="">Todos los negocios</option>' + (negociosCache || []).map(function (n) {
    return '<option value="' + Number(n.id) + '">' + esc(n.nombre_comercial) + ' (' + esc(n.codigo) + ')</option>';
  }).join('');
  if (actual && negociosCache.some(function (n) { return String(n.id) === String(actual); })) sel.value = actual;
}

function limpiarFiltrosIngresos() {
  ['ingFiltroNegocio', 'ingFiltroDesde', 'ingFiltroHasta'].forEach(function (id) {
    var el = document.getElementById(id);
    if (el) el.value = '';
  });
  cargarIngresos();
}

function calcularTotalesIngresos(lista) {
  var prefijoMes = hoyISO().slice(0, 7);
  return {
    total: lista.reduce(function (suma, i) { return suma + (Number(i.monto) || 0); }, 0),
    mes: lista.filter(function (i) { return String(i.fecha || '').slice(0, 7) === prefijoMes; })
      .reduce(function (suma, i) { return suma + (Number(i.monto) || 0); }, 0),
    cantidad: lista.length
  };
}

async function cargarIngresos() {
  try {
    if (!negociosCache.length) negociosCache = (await window.api.getNegocios()) || [];
    llenarSelectNegociosIngresos();
    var negocioId = (document.getElementById('ingFiltroNegocio') || {}).value || '';
    var desde = (document.getElementById('ingFiltroDesde') || {}).value || '';
    var hasta = (document.getElementById('ingFiltroHasta') || {}).value || '';
    var filtro = { negocio_id: negocioId, desde: desde, hasta: hasta };
    var promesas = [window.api.getIngresos(filtro)];
    if (window.api.getTotalesIngresos) promesas.push(window.api.getTotalesIngresos(filtro));
    var resultados = await Promise.all(promesas);
    ingresosRoot = resultados[0] || [];
    totalesIngresosRoot = resultados[1] || calcularTotalesIngresos(ingresosRoot);
    comprobantesRoot = ingresosRoot;
    renderIngresosRoot();
  } catch (e) {
    console.error('ingresos', e);
  }
}

function renderIngresosRoot() {
  var tb = document.getElementById('tablaIngresos');
  if (!tb) return;
  setTexto('ingTotal', dineroEnteroRoot(totalesIngresosRoot.total));
  setTexto('ingMes', dineroEnteroRoot(totalesIngresosRoot.mes));
  setTexto('ingCantidad', Number(totalesIngresosRoot.cantidad || 0));

  if (!ingresosRoot.length) {
    tb.innerHTML = '<tr><td colspan="8"><div class="empty"><i class="ri-money-dollar-circle-line"></i>No hay ingresos para este filtro</div></td></tr>';
    return;
  }
  tb.innerHTML = ingresosRoot.map(function (i) {
    return '<tr>' +
      '<td class="muted">' + esc(fechaCorta(i.fecha)) + '</td>' +
      '<td>' + esc(i.negocio_nombre || 'General') + '</td>' +
      '<td class="muted">' + esc(i.membresia_nombre || '-') + '</td>' +
      '<td>' + esc(i.concepto || '-') + '</td>' +
      '<td class="muted">' + esc(i.metodo || '-') + '</td>' +
      '<td class="muted">' + esc(i.referencia || '-') + '</td>' +
      '<td style="text-align:right;font-weight:600;color:var(--success)">' + dineroEnteroRoot(i.monto) + '</td>' +
      '<td style="text-align:right;white-space:nowrap">' +
        '<button class="icon-btn" title="Ver comprobante" onclick="verComprobanteRoot(' + Number(i.id) + ')"><i class="ri-eye-line"></i></button>' +
        '<button class="icon-btn" title="Imprimir" onclick="imprimirComprobanteRoot(' + Number(i.id) + ')"><i class="ri-printer-line"></i></button>' +
        '<button class="icon-btn" title="Guardar PDF" onclick="pdfComprobanteRoot(' + Number(i.id) + ')"><i class="ri-file-pdf-line"></i></button>' +
        '<button class="icon-btn" title="Enviar por correo" onclick="enviarComprobanteRoot(' + Number(i.id) + ',\'correo\')"><i class="ri-mail-line"></i></button>' +
        '<button class="icon-btn" title="Enviar por WhatsApp" onclick="enviarComprobanteRoot(' + Number(i.id) + ',\'whatsapp\')"><i class="ri-whatsapp-line"></i></button>' +
        '<button class="icon-btn danger" title="Eliminar" onclick="eliminarIngresoRoot(' + Number(i.id) + ')"><i class="ri-delete-bin-line"></i></button>' +
      '</td></tr>';
  }).join('');
}

function nuevoIngresoRoot() {
  if (!negociosCache.length) cargarSelNegocios();
  var sel = document.getElementById('iNegocio');
  if (sel) {
    sel.innerHTML = '<option value="">Ingreso general</option>' + (negociosCache || []).map(function (n) {
      return '<option value="' + Number(n.id) + '">' + esc(n.nombre_comercial) + ' (' + esc(n.codigo) + ')</option>';
    }).join('');
  }
  document.getElementById('iConcepto').value = '';
  document.getElementById('iMonto').value = '';
  document.getElementById('iMetodo').value = 'efectivo';
  document.getElementById('iReferencia').value = '';
  var fecha = document.getElementById('iFecha');
  if (fecha) fecha.value = hoyISO();
  document.getElementById('modalIngreso').classList.add('active');
}

async function guardarIngresoRoot() {
  var montoIngreso = Number(document.getElementById('iMonto').value);
  var data = {
    negocio_id: document.getElementById('iNegocio').value,
    concepto: document.getElementById('iConcepto').value.trim(),
    monto: Math.round(montoIngreso),
    fecha: document.getElementById('iFecha').value,
    metodo: document.getElementById('iMetodo').value,
    referencia: document.getElementById('iReferencia').value.trim()
  };
  if (!data.concepto || !Number.isInteger(montoIngreso) || montoIngreso <= 0) return alert('Concepto y monto entero mayor a cero son obligatorios');
  syncStatus.set('loading', 'Guardando...');
  try {
    var res = await window.api.crearIngreso(data);
    if (!res || !res.success) throw new Error((res && res.error) || 'No se pudo registrar el ingreso');
    cerrarModal('modalIngreso');
    await Promise.all([cargarIngresos(), cargarNotificaciones(), cargarStats()]);
    marcarSincronizado();
  } catch (e) {
    alert('Error: ' + e.message);
    syncStatus.set('idle', 'Sistema en línea');
  }
}

async function eliminarIngresoRoot(id) {
  if (!confirm('¿Eliminar este ingreso?')) return;
  syncStatus.set('loading', 'Eliminando...');
  try {
    var res = await window.api.eliminarIngreso(id);
    if (!res || !res.success) throw new Error((res && res.error) || 'No se pudo eliminar el ingreso');
    await Promise.all([cargarIngresos(), cargarNotificaciones(), cargarStats()]);
    marcarSincronizado();
  } catch (e) {
    alert('Error: ' + e.message);
    syncStatus.set('idle', 'Sistema en línea');
  }
}

function datosComprobanteRoot(id) {
  var ingreso = comprobantesRoot.find(function (i) { return Number(i.id) === Number(id); });
  if (!ingreso) return null;
  var negocio = (negociosCache || []).find(function (n) { return Number(n.id) === Number(ingreso.negocio_id); });
  return {
    id: ingreso.id,
    fecha: ingreso.fecha,
    concepto: ingreso.concepto,
    monto: Number(ingreso.monto) || 0,
    metodo: ingreso.metodo,
    referencia: ingreso.referencia,
    membresia: ingreso.membresia_nombre || '',
    cliente: ingreso.negocio_nombre || (negocio && negocio.nombre_comercial) || 'Cliente general',
    documento: (negocio && negocio.rfc) || '',
    direccion: (negocio && negocio.direccion) || '',
    ciudad: (negocio && negocio.ciudad) || '',
    correo: (negocio && negocio.correo) || '',
    whatsapp: (negocio && negocio.whatsapp_contacto) || ''
  };
}

function verComprobanteRoot(id) {
  var comprobante = datosComprobanteRoot(id);
  if (!comprobante) return alert('No se encontró el comprobante');
  comprobanteActualRoot = comprobante;
  var numero = document.getElementById('crNumero');
  if (numero) numero.textContent = '#' + String(comprobante.id).padStart(6, '0');
  var detalle = document.getElementById('crDetalle');
  if (detalle) {
    detalle.innerHTML = [
      detalleItem('Fecha', fechaCorta(comprobante.fecha)),
      detalleItem('Cliente', comprobante.cliente),
      detalleItem('Documento', comprobante.documento),
      detalleItem('Membresía', comprobante.membresia),
      detalleItem('Concepto', comprobante.concepto, true),
      detalleItem('Método de pago', comprobante.metodo),
      detalleItem('Referencia', comprobante.referencia),
      detalleItem('Total', dineroEnteroRoot(comprobante.monto))
    ].join('');
  }
  document.getElementById('modalComprobanteRoot').classList.add('active');
}

async function imprimirComprobanteRoot(id) {
  var comprobante = datosComprobanteRoot(id);
  if (!comprobante) return;
  var res = await window.api.comprobanteImprimir(comprobante);
  if (!res || !res.success) {
    if (!res || !res.canceled) alert((res && res.error) || 'No se pudo imprimir el comprobante');
  }
}

async function pdfComprobanteRoot(id) {
  var comprobante = datosComprobanteRoot(id);
  if (!comprobante) return;
  var res = await window.api.comprobantePdf(comprobante);
  if (res && res.success) alert('Comprobante guardado en PDF:\n' + res.path);
  else if (!res || !res.canceled) alert((res && res.error) || 'No se pudo generar el PDF');
}

async function enviarComprobanteRoot(id, canal) {
  var comprobante = datosComprobanteRoot(id);
  if (!comprobante) return;
  syncStatus.set('loading', 'Preparando envío...');
  try {
    var res = await window.api.comprobanteEnviar(comprobante, canal);
    if (!res || !res.success) throw new Error((res && res.error) || 'No se pudo preparar el envío');
    alert(canal === 'correo'
      ? 'Se abrió tu correo con el detalle del comprobante y la ruta del PDF. Adjunta el PDF antes de enviar.'
      : 'Se abrió WhatsApp con el detalle del comprobante y la ruta del PDF. Adjunta el PDF antes de enviar.');
    marcarSincronizado();
  } catch (e) {
    alert('Error: ' + e.message);
    syncStatus.set('idle', 'Sistema en línea');
  }
}

async function comprobanteAccionRoot(accion) {
  if (!comprobanteActualRoot) return;
  if (accion === 'imprimir') return imprimirComprobanteRoot(comprobanteActualRoot.id);
  if (accion === 'pdf') return pdfComprobanteRoot(comprobanteActualRoot.id);
  return enviarComprobanteRoot(comprobanteActualRoot.id, accion);
}

function actualizarBadgeNotificaciones() {
  var badge = document.getElementById('notifBadge');
  if (!badge) return;
  var pendientes = notificacionesCache.filter(function (n) { return Number(n.leida) === 0; }).length;
  badge.textContent = pendientes > 99 ? '99+' : pendientes;
  badge.hidden = pendientes === 0;
}

function renderNotificaciones() {
  var cont = document.getElementById('listaNotificaciones');
  if (!cont) return;
  if (!notificacionesCache.length) {
    cont.innerHTML = '<div class="notif-empty"><i class="ri-notification-off-line"></i><br>Sin notificaciones</div>';
    return;
  }
  cont.innerHTML = notificacionesCache.map(function (n) {
    var sinLeer = Number(n.leida) === 0;
    return '<div class="notif-item' + (sinLeer ? ' unread' : '') + '">' +
      '<i class="' + (n.tipo === 'renovacion' ? 'ri-refresh-line' : n.tipo === 'licencia' ? 'ri-key-2-line' : n.tipo === 'ingreso' ? 'ri-money-dollar-circle-line' : 'ri-information-line') + '"></i>' +
      '<div style="flex:1;min-width:0"><strong>' + esc(n.titulo || 'Aviso') + '</strong><p>' + esc(n.mensaje || '') + '</p><small>' + esc(fechaHora(n.creado_en)) + '</small></div>' +
      (sinLeer ? '<button class="icon-btn" title="Marcar como leída" onclick="marcarNotificacionLeidaRoot(' + Number(n.id) + ')"><i class="ri-check-line"></i></button>' : '') +
      '</div>';
  }).join('');
}

async function cargarNotificaciones() {
  try { notificacionesCache = (await window.api.getNotificaciones()) || []; }
  catch (e) { notificacionesCache = []; }
  actualizarBadgeNotificaciones();
  renderNotificaciones();
}

function posicionarPanelNotificaciones() {
  var panel = document.getElementById('panelNotificaciones');
  var boton = document.getElementById('btnNotificaciones');
  if (!panel || !boton) return;
  var rect = boton.getBoundingClientRect();
  panel.style.top = Math.round(rect.bottom + 12) + 'px';
  panel.style.right = Math.round(Math.max(12, window.innerWidth - rect.right)) + 'px';
}

function abrirNotificaciones(event) {
  if (event) event.stopPropagation();
  var panel = document.getElementById('panelNotificaciones');
  var boton = document.getElementById('btnNotificaciones');
  if (!panel || !boton) return;
  if (panel.classList.contains('active')) { cerrarNotificaciones(); return; }
  posicionarPanelNotificaciones();
  panel.classList.add('active');
  if (boton.setAttribute) boton.setAttribute('aria-expanded', 'true');
  cargarNotificaciones();
}

function cerrarNotificaciones() {
  var panel = document.getElementById('panelNotificaciones');
  var boton = document.getElementById('btnNotificaciones');
  if (panel) panel.classList.remove('active');
  if (boton && boton.setAttribute) boton.setAttribute('aria-expanded', 'false');
}

document.addEventListener('click', function (event) {
  var panel = document.getElementById('panelNotificaciones');
  var boton = document.getElementById('btnNotificaciones');
  if (!panel || !panel.classList.contains('active')) return;
  if ((boton && boton.contains(event.target)) || panel.contains(event.target)) return;
  cerrarNotificaciones();
});

document.addEventListener('keydown', function (event) {
  if (event.key === 'Escape') cerrarNotificaciones();
});

async function marcarNotificacionLeidaRoot(id) {
  try {
    await window.api.marcarNotificacionLeida(id);
    await cargarNotificaciones();
  } catch (e) {}
}

async function leerTodasNotificacionesRoot() {
  try {
    await window.api.leerTodasNotificaciones();
    await cargarNotificaciones();
  } catch (e) {}
}

async function limpiarNotificacionesRoot() {
  try {
    await window.api.limpiarNotificaciones();
    await cargarNotificaciones();
  } catch (e) {}
}

async function cargarSelNegocios() {
  try {
    var neg = await window.api.getNegocios();
    negociosCache = neg || [];
    var sel = document.getElementById('selNegocio');
    if (!sel) return;
    var actual = sel.value;
    sel.innerHTML = '<option value="">Seleccione un negocio...</option>' + negociosCache.map(function (n) {
      return '<option value="' + n.id + '">' + esc(n.nombre_comercial) + ' (' + esc(n.codigo) + ')</option>';
    }).join('');
    if (actual && negociosCache.some(function (n) { return String(n.id) === String(actual); })) sel.value = actual;
    marcarSincronizado();
  } catch (e) {
    console.error('sel negocios', e);
  }
}

var sucursalesRootCache = [];
var sucursalEditandoRoot = null;

function negociosConSucursalesRoot() {
  return (negociosCache || []).filter(function (n) {
    return Array.isArray(n.membresia_modulos) && n.membresia_modulos.indexOf('sucursales') >= 0;
  });
}

async function cargarPanelSucursalesRoot() {
  var sel = document.getElementById('sucNegocio');
  if (!sel) return;
  try { negociosCache = (await window.api.getNegocios()) || negociosCache; } catch (e) {}
  var elegibles = negociosConSucursalesRoot();
  var actual = sel.value;
  sel.innerHTML = '<option value="">Seleccione un negocio...</option>' + elegibles.map(function (n) {
    return '<option value="' + n.id + '">' + esc(n.nombre_comercial) + ' (' + esc(n.codigo) + ') · ' + esc(n.membresia_nombre || '') + '</option>';
  }).join('');
  if (!elegibles.length) {
    sel.innerHTML = '<option value="">No hay negocios con una membresía que incluya sucursales</option>';
  }
  if (actual && elegibles.some(function (n) { return String(n.id) === String(actual); })) sel.value = actual;
  await cargarTablaSucursalesRoot();
}

async function cargarTablaSucursalesRoot() {
  var tbody = document.getElementById('tablaSucursalesRoot');
  var sel = document.getElementById('sucNegocio');
  var negocioId = sel ? Number(sel.value) : 0;
  if (!tbody) return;
  if (!negocioId) {
    sucursalesRootCache = [];
    tbody.innerHTML = '<tr><td colspan="7"><div class="empty"><i class="ri-store-3-line"></i>Seleccione un negocio con plan que incluya sucursales</div></td></tr>';
    return;
  }
  if (!negociosConSucursalesRoot().some(function (n) { return Number(n.id) === negocioId; })) {
    sucursalesRootCache = [];
    tbody.innerHTML = '<tr><td colspan="7"><div class="empty"><i class="ri-store-3-line"></i>Ese negocio no tiene una membresía que incluya sucursales</div></td></tr>';
    return;
  }
  try { sucursalesRootCache = (await window.api.getSucursales(negocioId)) || []; }
  catch (e) { sucursalesRootCache = []; }
  var principal = sucursalesRootCache.find(function (s) { return Number(s.es_principal) === 1; });
  if (!sucursalesRootCache.length) {
    tbody.innerHTML = '<tr><td colspan="7"><div class="empty"><i class="ri-store-3-line"></i>El negocio no tiene sucursales registradas</div></td></tr>';
    return;
  }
  var ordenadas = sucursalesRootCache.slice().sort(function (a, b) {
    var pa = Number(a.es_principal) === 1 ? -1 : Number(a.sucursal_padre_id) || 0;
    var pb = Number(b.es_principal) === 1 ? -1 : Number(b.sucursal_padre_id) || 0;
    return pa - pb || String(a.nombre || '').localeCompare(String(b.nombre || ''));
  });
  tbody.innerHTML = ordenadas.map(function (s) {
    var esPrincipal = Number(s.es_principal) === 1;
    var padre = esPrincipal ? '—' : (s.sucursal_padre_nombre || (principal ? principal.nombre : 'Sucursal Principal'));
    var hijas = sucursalesRootCache.filter(function (x) { return Number(x.sucursal_padre_id) === Number(s.id); }).length;
    var contacto = [s.telefono, s.correo].filter(Boolean).join(' · ') || '-';
    return '<tr>' +
      '<td><strong>' + (esPrincipal ? '' : '<span style="color:var(--text-tertiary)">↳ </span>') + esc(s.nombre) + '</strong>' + (esPrincipal ? ' <span class="badge badge-warn">Principal</span>' : '') + (esPrincipal && hijas ? ' <span class="muted" style="font-size:12px">(' + hijas + ' asociada' + (hijas === 1 ? '' : 's') + ')</span>' : '') + (s.clave_maestra_configurada ? '' : ' <span class="badge badge-warn">Sin clave</span>') +
        (s.razon_social ? '<div class="muted" style="font-size:12px">' + esc(s.razon_social) + '</div>' : '') + '</td>' +
      '<td class="muted">' + esc(padre) + '</td>' +
      '<td>' + esc(s.ciudad || '-') + '</td>' +
      '<td class="muted">' + esc(contacto) + '</td>' +
      '<td>' + Number(s.bodegas || 0) + '</td>' +
      '<td><span class="badge ' + (Number(s.activa) === 0 ? 'badge-danger' : 'badge-success') + '">' + (Number(s.activa) === 0 ? 'Inactiva' : 'Activa') + '</span></td>' +
      '<td style="text-align:right;white-space:nowrap">' +
        '<button class="icon-btn" title="Ver datos" onclick="verSucursalRoot(' + s.id + ')"><i class="ri-eye-line"></i></button>' +
        (esPrincipal
          ? '<span class="muted" style="font-size:12px">Base del negocio</span>'
          : '<button class="icon-btn" title="Editar" onclick="editarSucursalRoot(' + s.id + ')"><i class="ri-edit-line"></i></button>' +
            '<button class="icon-btn danger" title="Eliminar" onclick="eliminarSucursalRoot(' + s.id + ')"><i class="ri-delete-bin-line"></i></button>') +
      '</td></tr>';
  }).join('');
}

function camposSucursalRoot() {
  return ['sucNombre', 'sucCodigo', 'sucRazonSocial', 'sucPropietario', 'sucDireccion', 'sucCiudad', 'sucTelefono', 'sucWhatsapp', 'sucCorreo', 'sucRfc'];
}

function editarSucursalRoot(id) {
  var s = sucursalesRootCache.find(function (x) { return Number(x.id) === Number(id); });
  if (!s) return;
  sucursalEditandoRoot = Number(id);
  document.getElementById('sucNombre').value = s.nombre || '';
  document.getElementById('sucCodigo').value = s.codigo || '';
  document.getElementById('sucRazonSocial').value = s.razon_social || '';
  document.getElementById('sucPropietario').value = s.propietario || '';
  document.getElementById('sucDireccion').value = s.direccion || '';
  document.getElementById('sucCiudad').value = s.ciudad || '';
  document.getElementById('sucTelefono').value = s.telefono || '';
  document.getElementById('sucWhatsapp').value = s.whatsapp || '';
  document.getElementById('sucCorreo').value = s.correo || '';
  document.getElementById('sucRfc').value = s.rfc || '';
  var btn = document.getElementById('sucBtnGuardar');
  if (btn) btn.innerHTML = '<i class="ri-save-2-line"></i> Actualizar sucursal';
  var cancelar = document.getElementById('sucBtnCancelar');
  if (cancelar) cancelar.style.display = '';
}

function cancelarEdicionSucursalRoot() {
  sucursalEditandoRoot = null;
  camposSucursalRoot().forEach(function (id) {
    var el = document.getElementById(id);
    if (el) el.value = '';
  });
  var btn = document.getElementById('sucBtnGuardar');
  if (btn) btn.innerHTML = '<i class="ri-add-line"></i> Registrar sucursal';
  var cancelar = document.getElementById('sucBtnCancelar');
  if (cancelar) cancelar.style.display = 'none';
}

async function guardarSucursalRoot() {
  var sel = document.getElementById('sucNegocio');
  var negocioId = sel ? Number(sel.value) : 0;
  if (!negocioId) return alert('Seleccione un negocio');
  var data = {
    nombre: document.getElementById('sucNombre').value.trim(),
    codigo: document.getElementById('sucCodigo').value.trim(),
    razon_social: document.getElementById('sucRazonSocial').value.trim(),
    propietario: document.getElementById('sucPropietario').value.trim(),
    direccion: document.getElementById('sucDireccion').value.trim(),
    ciudad: document.getElementById('sucCiudad').value.trim(),
    telefono: document.getElementById('sucTelefono').value.trim(),
    whatsapp: document.getElementById('sucWhatsapp').value.trim(),
    correo: document.getElementById('sucCorreo').value.trim(),
    rfc: document.getElementById('sucRfc').value.trim()
  };
  if (!data.nombre) return alert('Escribe el nombre de la sucursal');
  syncStatus.set('loading', 'Guardando...');
  try {
    var res = sucursalEditandoRoot
      ? await window.api.updateSucursal(negocioId, Object.assign({ id: sucursalEditandoRoot }, data))
      : await window.api.addSucursal(negocioId, data);
    if (!res || !res.success) throw new Error((res && res.error) || 'No se pudo guardar la sucursal');
    cancelarEdicionSucursalRoot();
    await cargarTablaSucursalesRoot();
    marcarSincronizado();
  } catch (e) {
    alert('Error: ' + e.message);
    syncStatus.set('idle', 'Sistema en línea');
  }
}

function verSucursalRoot(id) {
  var s = sucursalesRootCache.find(function (x) { return Number(x.id) === Number(id); });
  if (!s) return;
  var principal = sucursalesRootCache.find(function (x) { return Number(x.es_principal) === 1; });
  var padre = Number(s.es_principal) === 1 ? '-' : (s.sucursal_padre_nombre || (principal ? principal.nombre : 'Sucursal Principal'));
  document.getElementById('dsNombre').textContent = s.nombre || '';
  var filas = [
    ['Sucursal', s.nombre],
    ['Asociada a', padre],
    ['Código', s.codigo],
    ['Razón social', s.razon_social],
    ['Propietario', s.propietario],
    ['Dirección', s.direccion],
    ['Ciudad', s.ciudad],
    ['Teléfono', s.telefono],
    ['WhatsApp', s.whatsapp],
    ['Correo', s.correo],
    ['RFC', s.rfc],
    ['Bodegas', String(Number(s.bodegas) || 0)],
    ['Estado', Number(s.activa) === 0 ? 'Inactiva' : 'Activa'],
    ['Clave maestra', s.clave_maestra_configurada ? 'Configurada' : 'Sin configurar'],
    ['Registrada', fechaCorta(s.creado_en)]
  ];
  document.getElementById('dsContenido').innerHTML = filas.map(function (f) {
    return '<div style="display:flex;justify-content:space-between;gap:14px;padding:8px 0;border-bottom:1px solid var(--border);font-size:13px">' +
      '<span style="color:var(--text-secondary)">' + esc(f[0]) + '</span>' +
      '<strong style="text-align:right">' + esc(f[1] || '-') + '</strong></div>';
  }).join('');
  document.getElementById('modalSucursalRoot').classList.add('active');
}

async function eliminarSucursalRoot(id) {
  var sel = document.getElementById('sucNegocio');
  var negocioId = sel ? Number(sel.value) : 0;
  var s = sucursalesRootCache.find(function (x) { return Number(x.id) === Number(id); });
  if (!negocioId || !s) return;
  if (!confirm('¿Eliminar la sucursal "' + s.nombre + '"?')) return;
  syncStatus.set('loading', 'Eliminando...');
  try {
    var res = await window.api.deleteSucursal(negocioId, id);
    if (!res || !res.success) throw new Error((res && res.error) || 'No se pudo eliminar la sucursal');
    await cargarTablaSucursalesRoot();
    marcarSincronizado();
  } catch (e) {
    alert('Error: ' + e.message);
    syncStatus.set('idle', 'Sistema en línea');
  }
}

async function crearUsuarioNegocio() {
  var rol = document.getElementById('urol').value === 'admin' ? 'admin' : 'cajero';
  var maestra = document.getElementById('umaestra').value;
  var data = {
    negocio_id: document.getElementById('selNegocio').value,
    username: document.getElementById('uuser').value.trim(),
    password: document.getElementById('upass').value,
    nombre: document.getElementById('unombre').value.trim(),
    rol: rol,
    password_maestra: rol === 'admin' ? maestra : '',
    sucursal_id: document.getElementById('uSucursal') ? document.getElementById('uSucursal').value : '',
    modulos: modulosSeleccionadosCrearRoot()
  };
  if (!data.negocio_id || !data.username || !data.password) return alert('Complete los campos obligatorios');
  if (data.username.length < 3) return alert('El usuario debe tener al menos 3 caracteres');
  if (/\s/.test(data.username)) return alert('El usuario no puede tener espacios');
  if (data.password.length < 4) return alert('La contraseña debe tener al menos 4 caracteres');
  if (rol === 'admin' && !maestra) return alert('La clave maestra del administrador es obligatoria');
  if (maestra && rol !== 'admin') return alert('La clave maestra solo se registra para administradores');
  if (maestra && maestra.length < 8) return alert('La clave maestra debe tener al menos 8 caracteres');
  if (!data.modulos.length) return alert('Seleccione al menos un módulo');
  syncStatus.set('loading', 'Guardando...');
  try {
    var res = await window.api.crearUsuarioNegocio(data);
    if (res.success) {
      alert('Usuario creado');
      document.getElementById('uuser').value = '';
      document.getElementById('upass').value = '';
      document.getElementById('umaestra').value = '';
      document.getElementById('unombre').value = '';
      document.getElementById('urol').value = 'cajero';
      renderModulosCrearRoot();
      await listarUsuarios();
      marcarSincronizado();
    } else {
      alert('Error: ' + (res.error || 'no se pudo crear el usuario'));
      syncStatus.set('idle', 'Sistema en línea');
    }
  } catch (e) {
    alert('Error: ' + e.message);
    syncStatus.set('idle', 'Sistema en línea');
  }
}

async function listarUsuarios() {
  syncStatus.set('loading', 'Cargando usuarios...');
  try {
    var neg = await window.api.getNegocios();
    negociosCache = neg || [];
    var tb = document.getElementById('tablaUsuariosNeg');
    if (!tb) return;
    tb.innerHTML = '<tr><td colspan="11"><div class="empty"><i class="ri-loader-4-line"></i>Cargando usuarios...</div></td></tr>';
    var filas = [];
    usuariosCache = [];
    for (var i = 0; i < negociosCache.length; i++) {
      var n = negociosCache[i];
      var usuarios = await window.api.getUsuariosNegocio(n.id);
      (usuarios || []).forEach(function (u) {
        filas.push({ negocio: n.nombre_comercial, usuario: u });
        usuariosCache.push(Object.assign({}, u, { negocio_id: n.id, negocio_nombre: n.nombre_comercial }));
      });
    }
    if (!filas.length) {
      tb.innerHTML = '<tr><td colspan="11"><div class="empty"><i class="ri-user-settings-line"></i>Sin usuarios registrados</div></td></tr>';
      marcarSincronizado();
      return;
    }
    tb.innerHTML = filas.map(function (fila) {
      var u = fila.usuario;
      var activo = Number(u.activo) !== 0;
      var clave = u.password_disponible
        ? '<span class="code-tag">' + esc(u.password) + '</span>'
        : '<span class="muted" title="Contraseña creada antes de esta versión; no es recuperable">No recuperable</span>';
      var maestra = u.password_maestra_disponible
        ? '<span class="code-tag">' + esc(u.password_maestra) + '</span>'
        : (u.rol === 'admin' ? '<span class="muted">Sin configurar</span>' : '<span class="muted">No aplica</span>');
      var mods = u.modulos || [];
      var nombresModulos = mods.length === MODULOS_ROOT.length
        ? 'Todos'
        : mods.map(function (id) {
            var m = MODULOS_ROOT.find(function (x) { return x.id === id; });
            return m ? m.nombre : id;
          }).join(', ') || 'Sin módulos';
      return '<tr>' +
        '<td class="muted">' + esc(fila.negocio) + '</td>' +
        '<td><div class="biz-name">' + esc(u.nombre || '-') + '</div><div class="muted">' + esc(u.username) + '</div></td>' +
        '<td class="muted">' + esc(u.sucursal_nombre || 'Sucursal Principal') + '</td>' +
        '<td>' + clave + '</td>' +
        '<td>' + maestra + '</td>' +
        '<td class="muted">' + esc(u.nombre || '-') + '</td>' +
        '<td><span class="badge ' + (u.rol === 'admin' ? 'badge-warn' : 'badge-info') + '">' + esc(u.rol) + '</span></td>' +
        '<td class="muted">' + esc(nombresModulos) + '</td>' +
        '<td><span class="badge ' + (activo ? 'badge-success' : 'badge-danger') + '"><i class="' + (activo ? 'ri-checkbox-circle-line' : 'ri-forbid-line') + '"></i> ' + (activo ? 'Activo' : 'Inactivo') + '</span></td>' +
        '<td class="muted">' + esc(u.created_at || '-') + '</td>' +
        '<td style="text-align:right;white-space:nowrap">' +
          '<button class="btn btn-ghost" style="padding:6px 10px;font-size:11px" onclick="abrirEditarUsuario(' + u.id + ')"><i class="ri-edit-line"></i> Editar</button> ' +
          '<button class="btn btn-ghost" style="padding:6px 10px;font-size:11px" onclick="cambiarEstadoUsuarioRoot(' + u.id + ')"><i class="' + (activo ? 'ri-toggle-fill' : 'ri-toggle-line') + '"></i> ' + (activo ? 'Desactivar' : 'Activar') + '</button> ' +
          '<button class="btn btn-ghost" style="padding:6px 10px;font-size:11px;color:var(--danger)" onclick="eliminarUsuarioRoot(' + u.id + ')"><i class="ri-delete-bin-line"></i> Eliminar</button>' +
        '</td>' +
      '</tr>';
    }).join('');
    marcarSincronizado();
  } catch (e) {
    console.error('usuarios', e);
    syncStatus.set('idle', 'Sistema en línea');
  }
}

function aplicarRestriccionModulosMembresia(selector, permitidos) {
  var cont = document.querySelector(selector);
  if (!cont) return;
  var permitidosSet = Array.isArray(permitidos) ? new Set(permitidos) : null;
  cont.querySelectorAll('input[type="checkbox"]').forEach(function (input) {
    var bloqueado = !!permitidosSet && !permitidosSet.has(input.value);
    input.disabled = bloqueado;
    var label = input.closest('.module-option');
    if (label) label.classList.toggle('disabled', bloqueado);
    if (bloqueado) input.checked = false;
  });
  if (!cont.querySelector('input:checked:not(:disabled)')) {
    var preferidos = ['venta', 'historial', 'caja', 'productos'];
    for (var i = 0; i < preferidos.length; i++) {
      var preferido = cont.querySelector('input[value="' + preferidos[i] + '"]:not(:disabled)');
      if (preferido) { preferido.checked = true; break; }
    }
  }
  aplicarDependenciaVentaCaja(selector);
}

function renderModulosRoot(seleccionados) {
  var cont = document.getElementById('euModulos');
  cont.innerHTML = '';
  var elegidos = Array.isArray(seleccionados) ? seleccionados : [];
  MODULOS_ROOT.forEach(function (m) {
    var label = document.createElement('label');
    label.className = 'module-option';
    label.innerHTML = htmlModuloRoot(m, elegidos.indexOf(m.id) >= 0);
    cont.appendChild(label);
  });
  cont.querySelectorAll('input').forEach(function (input) { input.addEventListener('change', actualizarModulosRolRoot); });
  actualizarModulosRolRoot();
  aplicarRestriccionModulosMembresia('#euModulos', modulosPermitidosSegunNegocio(usuarioEditandoNegocioId));
}

function modulosSeleccionadosRoot() {
  return Array.prototype.slice.call(document.querySelectorAll('#euModulos input:checked:not(:disabled)')).map(function (i) { return i.value; });
}

function renderModulosCrearRoot() {
  var cont = document.getElementById('nuModulos');
  if (!cont) return;
  cont.innerHTML = MODULOS_ROOT.map(function (m) {
    return '<label class="module-option">' + htmlModuloRoot(m, ['venta', 'caja', 'historial'].indexOf(m.id) >= 0) + '</label>';
  }).join('');
  cont.querySelectorAll('input').forEach(function (input) { input.addEventListener('change', actualizarModulosCrearRoot); });
  actualizarModulosCrearRoot();
}

async function cargarSucursalesRoot(negocioId, selector, seleccionada) {
  var sel = document.getElementById(selector);
  if (!sel) return;
  if (!negocioId) {
    sel.innerHTML = '<option value="">Seleccione un negocio</option>';
    return;
  }
  sel.innerHTML = '<option value="">Cargando sucursales...</option>';
  try {
    var filas = await window.api.getSucursales(Number(negocioId));
    sel.innerHTML = (filas || []).map(function (s) {
      return '<option value="' + s.id + '">' + esc(s.nombre) + (Number(s.es_principal) === 1 ? ' (Principal)' : '') + '</option>';
    }).join('') || '<option value="">Sin sucursales</option>';
    if (seleccionada) sel.value = String(seleccionada);
  } catch (e) {
    sel.innerHTML = '<option value="">No se pudieron cargar</option>';
  }
}

function actualizarModulosCrearRoot() {
  var rolEl = document.getElementById('urol');
  var esAdmin = rolEl && rolEl.value === 'admin';
  var cont = document.getElementById('nuModulos');
  var selNegocio = document.getElementById('selNegocio');
  aplicarRestriccionModulosMembresia('#nuModulos', modulosPermitidosSegunNegocio(selNegocio ? selNegocio.value : null));
  if (cont && esAdmin) {
    cont.querySelectorAll('input:not(:disabled)').forEach(function (input) { input.checked = true; });
    cont.dataset.adminIniciado = '1';
  } else if (cont && cont.dataset.adminIniciado === '1') {
    cont.querySelectorAll('input:not(:disabled)').forEach(function (input) {
      input.checked = ['venta', 'caja', 'historial'].indexOf(input.value) >= 0;
    });
    cont.dataset.adminIniciado = '';
  }
  aplicarDependenciaVentaCaja('#nuModulos');
  var aviso = document.getElementById('nuAdminNotice');
  if (aviso) aviso.style.display = esAdmin ? 'flex' : 'none';
  var grupoMaestra = document.getElementById('uMaestraGroup');
  if (grupoMaestra) grupoMaestra.style.display = esAdmin ? '' : 'none';
  cargarSucursalesRoot(selNegocio ? selNegocio.value : null, 'uSucursal').catch(function () {});
}

function aplicarDependenciaVentaCaja(selector) {
  var cont = document.querySelector(selector);
  if (!cont) return;
  var venta = cont.querySelector('input[value="venta"]');
  var caja = cont.querySelector('input[value="caja"]');
  if (!venta || !caja) return;
  if (venta.checked) caja.checked = true;
  caja.disabled = venta.checked;
  var label = caja.closest('.module-option');
  if (label) label.classList.toggle('disabled', caja.disabled);
}

function modulosSeleccionadosCrearRoot() {
  return Array.prototype.slice.call(document.querySelectorAll('#nuModulos input:checked:not(:disabled)')).map(function (i) { return i.value; });
}

function actualizarModulosRolRoot() {
  var rolEl = document.getElementById('euRol');
  var esAdmin = rolEl && rolEl.value === 'admin';
  aplicarRestriccionModulosMembresia('#euModulos', modulosPermitidosSegunNegocio(usuarioEditandoNegocioId));
  aplicarDependenciaVentaCaja('#euModulos');
  var aviso = document.getElementById('euAdminNotice');
  if (aviso) aviso.style.display = esAdmin ? 'flex' : 'none';
  var grupoMaestra = document.getElementById('euMaestraGroup');
  if (grupoMaestra) grupoMaestra.style.display = esAdmin ? '' : 'none';
}

async function abrirEditarUsuario(id) {
  var u = usuariosCache.find(function (x) { return Number(x.id) === Number(id); });
  if (!u) {
    await listarUsuarios();
    u = usuariosCache.find(function (x) { return Number(x.id) === Number(id); });
  }
  if (!u) return alert('No se encontró el usuario. Actualiza la lista e intente de nuevo.');
  var esAdmin = u.rol === 'admin';
  usuarioEditandoNegocioId = u.negocio_id;
  document.getElementById('euId').value = u.id;
  document.getElementById('euNegocio').value = u.negocio_nombre || '';
  document.getElementById('euNombre').value = u.nombre || '';
  document.getElementById('euUsername').value = u.username || '';
  document.getElementById('euPassword').value = '';
  document.getElementById('euPassword2').value = '';
  document.getElementById('euClaveMaestra').value = '';
  document.getElementById('euRol').value = esAdmin ? 'admin' : 'cajero';
  document.getElementById('euEstado').value = Number(u.activo) === 0 ? '0' : '1';
  await cargarSucursalesRoot(u.negocio_id, 'euSucursal', u.sucursal_id || '');
  renderModulosRoot(u.modulos || []);
  actualizarModulosRolRoot();
  document.getElementById('modalEditarUsuario').classList.add('active');
}

async function guardarCredencialesUsuario() {
  var id = document.getElementById('euId').value;
  var nombre = document.getElementById('euNombre').value.trim();
  var username = document.getElementById('euUsername').value.trim();
  var pass = document.getElementById('euPassword').value;
  var pass2 = document.getElementById('euPassword2').value;
  var maestra = document.getElementById('euClaveMaestra').value;
  var rol = document.getElementById('euRol').value === 'admin' ? 'admin' : 'cajero';
  var activo = Number(document.getElementById('euEstado').value) === 0 ? 0 : 1;
  var admins = rol === 'admin';
  var modulos = modulosSeleccionadosRoot();

  if (username.length < 3) return alert('El usuario debe tener al menos 3 caracteres');
  if (/\s/.test(username)) return alert('El usuario no puede tener espacios');
  if (!modulos.length) return alert('Seleccione al menos un módulo para este usuario');
  if (pass || pass2) {
    if (pass.length < 4) return alert('La contraseña debe tener al menos 4 caracteres');
    if (pass !== pass2) return alert('Las contraseñas no coinciden');
  }
  if (maestra && rol !== 'admin') return alert('La clave maestra solo se registra para administradores');
  if (maestra && maestra.length < 8) return alert('La clave maestra debe tener al menos 8 caracteres');

  syncStatus.set('loading', 'Guardando acceso...');
  try {
    var res = await window.api.actualizarUsuarioNegocio({
      id: id,
      nombre: nombre,
      username: username,
      password: pass,
      rol: rol,
      password_maestra: rol === 'admin' ? maestra : '',
      sucursal_id: document.getElementById('euSucursal') ? document.getElementById('euSucursal').value : '',
      activo: activo,
      modulos: modulos
    });
    if (res.success) {
      alert('Acceso actualizado\n\nUsuario: ' + res.username + '\nEstado: ' + (res.activo ? 'Activo' : 'Inactivo') + '\nContraseña: ' + (pass ? 'nueva' : 'sin cambios') + '\nClave maestra: ' + (maestra ? 'nueva' : 'sin cambios'));
      cerrarModal('modalEditarUsuario');
      await listarUsuarios();
      marcarSincronizado();
    } else {
      alert('Error: ' + (res.error || 'no se pudo actualizar el acceso'));
      syncStatus.set('idle', 'Sistema en línea');
    }
  } catch (e) {
    alert('Error: ' + e.message);
    syncStatus.set('idle', 'Sistema en línea');
  }
}

async function cambiarEstadoUsuarioRoot(id) {
  var u = usuariosCache.find(function (x) { return Number(x.id) === Number(id); });
  if (!u) {
    await listarUsuarios();
    u = usuariosCache.find(function (x) { return Number(x.id) === Number(id); });
  }
  if (!u) return alert('No se encontró el usuario. Actualiza la lista e intente de nuevo.');
  var activar = Number(u.activo) === 0;
  var pregunta = activar
    ? '¿Activar el acceso de ' + (u.nombre || u.username) + ' (' + u.negocio_nombre + ')?'
    : '¿Desactivar el acceso de ' + (u.nombre || u.username) + ' (' + u.negocio_nombre + ')?\n\nNo podrá iniciar sesión hasta que lo actives de nuevo.';
  if (!confirm(pregunta)) return;
  syncStatus.set('loading', 'Guardando...');
  try {
    var res = await window.api.actualizarUsuarioNegocio({
      id: u.id,
      nombre: u.nombre || '',
      username: u.username,
      password: '',
      rol: u.rol,
      activo: activar ? 1 : 0,
      modulos: u.modulos || []
    });
    if (!res.success) {
      alert('Error: ' + (res.error || 'no se pudo cambiar el estado'));
      syncStatus.set('idle', 'Sistema en línea');
      return;
    }
    await listarUsuarios();
    marcarSincronizado();
  } catch (e) {
    alert('Error: ' + e.message);
    syncStatus.set('idle', 'Sistema en línea');
  }
}

async function eliminarUsuarioRoot(id) {
  var u = usuariosCache.find(function (x) { return Number(x.id) === Number(id); });
  if (!u) {
    await listarUsuarios();
    u = usuariosCache.find(function (x) { return Number(x.id) === Number(id); });
  }
  if (!u) return alert('No se encontró el usuario. Actualiza la lista e intente de nuevo.');
  if (!confirm('¿Eliminar definitivamente al usuario "' + (u.nombre || u.username) + '" de ' + u.negocio_nombre + '?\n\nNo podrá iniciar sesión y desaparecerá de la lista. Las ventas históricas se conservan.')) return;
  syncStatus.set('loading', 'Eliminando...');
  try {
    var res = await window.api.eliminarUsuarioNegocio(u.id);
    if (!res.success) {
      alert('Error: ' + (res.error || 'no se pudo eliminar el usuario'));
      syncStatus.set('idle', 'Sistema en línea');
      return;
    }
    alert('Usuario eliminado.');
    await listarUsuarios();
    marcarSincronizado();
  } catch (e) {
    alert('Error: ' + e.message);
    syncStatus.set('idle', 'Sistema en línea');
  }
}

async function cargarNube() {
  syncStatus.set('loading', 'Consultando la nube...');
  var tb = document.getElementById('tablaNube');
  if (!tb) return;
  tb.innerHTML = '<tr><td colspan="5"><div class="empty"><i class="ri-loader-4-line"></i>Consultando respaldos en la nube...</div></td></tr>';
  try {
    var res = await window.api.firebaseListBusinesses();
    if (!res.success) {
      tb.innerHTML = '<tr><td colspan="5"><div class="empty"><i class="ri-cloud-off-line"></i>No se pudo consultar la nube: ' + esc(res.error || '') + '</div></td></tr>';
      syncStatus.set('idle', 'Sistema en línea');
      return;
    }
    nubeCache = res.negocios || [];
    if (!nubeCache.length) {
      tb.innerHTML = '<tr><td colspan="5"><div class="empty"><i class="ri-cloud-line"></i>Todavía no hay negocios respaldados en la nube</div></td></tr>';
      marcarSincronizado();
      return;
    }
    tb.innerHTML = nubeCache.map(function (n, indice) {
      return '<tr>' +
        '<td><div class="biz-name">' + esc(n.nombre_comercial || n.key) + '</div><div class="muted">' + esc(n.razon_social || '') + '</div></td>' +
        '<td><span class="code-tag">' + esc(n.codigo || n.key) + '</span></td>' +
        '<td>' + estadoBadge({ estado: n.estado || 'ACTIVO' }) + '</td>' +
        '<td class="muted">' + esc(n.actualizado_en ? fechaHora(n.actualizado_en) : '-') + '</td>' +
        '<td style="text-align:right"><div class="actions" style="display:flex;gap:6px;justify-content:flex-end">' +
          '<button class="btn btn-ghost" style="padding:6px 12px;font-size:11px" onclick="descargarRespaldoNube(' + indice + ')"><i class="ri-download-cloud-line"></i> Descargar</button>' +
          '<button class="btn btn-success" style="padding:6px 12px;font-size:11px" onclick="restaurarRespaldoNube(' + indice + ')"><i class="ri-history-line"></i> Restaurar</button>' +
        '</div></td>' +
      '</tr>';
    }).join('');
    marcarSincronizado();
  } catch (e) {
    tb.innerHTML = '<tr><td colspan="5"><div class="empty"><i class="ri-error-warning-line"></i>Error: ' + esc(e.message) + '</div></td></tr>';
    syncStatus.set('idle', 'Sistema en línea');
  }
}

function detalleConteos(counts) {
  if (!counts) return '';
  return 'Productos: ' + (counts.productos || 0) + '\nVentas: ' + (counts.ventas || 0) +
    '\nUsuarios: ' + (counts.usuarios || 0) + '\nMesas: ' + (counts.mesas || 0) + '\nMeseros: ' + (counts.meseros || 0) +
    '\nCategorías: ' + (counts.categorias || 0) + '\nMétodos de pago: ' + (counts.metodos_pago || 0);
}

async function descargarRespaldoNube(indice) {
  var n = nubeCache[indice];
  if (!n) return;
  syncStatus.set('loading', 'Descargando copia...');
  try {
    var res = await window.api.firebaseDownloadBusiness(n.key);
    if (res.canceled) {
      syncStatus.set('idle', 'Sistema en línea');
      return;
    }
    if (res.success) {
      alert('Copia descargada correctamente\n\nNegocio: ' + (n.nombre_comercial || n.key) + '\n\n' + detalleConteos(res.counts) + '\n\nGuardada en:\n' + res.path + (res.encrypted ? '\n\n(Protegida con la contraseña de respaldos)' : ''));
      marcarSincronizado();
    } else {
      alert('No se pudo descargar la copia: ' + (res.error || 'intente de nuevo'));
      syncStatus.set('idle', 'Sistema en línea');
    }
  } catch (e) {
    alert('Error: ' + e.message);
    syncStatus.set('idle', 'Sistema en línea');
  }
}

async function restaurarRespaldoNube(indice) {
  var n = nubeCache[indice];
  if (!n) return;
  if (!confirm('RESTAURAR DESDE LA NUBE\n\nNegocio: ' + (n.nombre_comercial || n.key) + '\n\nSe reemplazarán los datos locales de ese negocio (productos, ventas, mesas, usuarios y configuración) con la copia de la nube.\n\nSe guardará una copia de seguridad previa.\n\n¿Deseas continuar?')) return;

  syncStatus.set('loading', 'Restaurando desde la nube...');
  try {
    var res = await window.api.firebaseRestoreBusiness(n.key);
    if (res.success) {
      alert('Datos restaurados desde la nube\n\nNegocio: ' + (res.negocio && res.negocio.nombre_comercial ? res.negocio.nombre_comercial : (n.nombre_comercial || n.key)) + '\n\n' + detalleConteos(res.counts) + '\n\nCopia previa guardada en:\n' + res.safety);
      await recargarTodoSistema();
      await cargarNube();
    } else if (res.busy) {
      alert(res.error || 'Hay un proceso en curso. Intente de nuevo en unos segundos.');
      syncStatus.set('idle', 'Sistema en línea');
    } else {
      alert('No se pudo restaurar: ' + (res.error || 'intente de nuevo'));
      syncStatus.set('idle', 'Sistema en línea');
    }
  } catch (e) {
    alert('Error: ' + e.message);
    syncStatus.set('idle', 'Sistema en línea');
  }
}

async function restaurarSistemaNube() {
  if (!confirm('RESTAURAR SISTEMA COMPLETO\n\nSe reemplazarán en este equipo:\n- Todos los negocios con sus ventas y productos\n- Usuarios y contraseñas de cada negocio\n- Usuarios ROOT y sus contraseñas\n- Configuración general\n\nLos datos locales que no se hayan subido se reemplazarán. Se guarda una copia de seguridad antes.\n\n¿Deseas continuar?')) return;
  syncStatus.set('loading', 'Restaurando sistema desde la nube...');
  try {
    var res = await window.api.firebaseRestoreSystem();
    if (res.success) {
      var lineas = ['Restauración completa'];
      lineas.push('Negocios restaurados: ' + res.negocios.length);
      res.negocios.forEach(function (n) {
        lineas.push('- ' + n.nombre + ': ' + n.counts.productos + ' productos, ' + n.counts.ventas + ' ventas, ' + n.counts.usuarios + ' usuarios');
      });
      if (res.config) lineas.push('Configuración aplicada: ' + res.config + ' valores');
      if (res.roots) lineas.push('Usuarios ROOT restaurados: ' + res.roots);
      if (res.aviso) lineas.push('Aviso: ' + res.aviso);
      if (res.errores && res.errores.length) lineas.push('No se pudieron restaurar:\n' + res.errores.join('\n'));
      lineas.push('\nCopia previa guardada en:\n' + res.safety);
      lineas.push('\nSi cambió el usuario ROOT, úsalo en el próximo inicio de sesión.');
      alert(lineas.join('\n'));
      await cargarNube();
      syncStatus.set('ok', 'Sincronizado');
    } else if (res.busy) {
      alert(res.error || 'Hay un proceso en curso. Intente de nuevo en unos segundos.');
      syncStatus.set('idle', 'Sistema en línea');
    } else {
      alert('No se pudo restaurar: ' + (res.error || 'intente de nuevo'));
      syncStatus.set('idle', 'Sistema en línea');
    }
  } catch (e) {
    alert('Error: ' + e.message);
    syncStatus.set('idle', 'Sistema en línea');
  }
}

async function cargarConfig() {
  syncStatus.set('loading', 'Cargando configuración...');
  try {
    var cfg = await window.api.getConfig();
    var wapp = document.getElementById('cfgWhatsapp');
    if (wapp) wapp.value = cfg.whatsapp_global || '';
    await cargarRespaldo();
    await cargarFirebase();
    marcarSincronizado();
  } catch (e) {
    console.error('config', e);
    syncStatus.set('idle', 'Sistema en línea');
  }
}

async function cargarRespaldo() {
  try {
    var st = await window.api.backupStatus();
    backupInfo = st;

    var enabled = document.getElementById('cfgBackupEnabled');
    if (enabled) enabled.checked = !!st.enabled;
    var folder = document.getElementById('cfgBackupFolder');
    if (folder) folder.value = st.folder || '';
    var interval = document.getElementById('cfgBackupInterval');
    if (interval && document.activeElement !== interval) interval.value = st.interval || 60;
    var keep = document.getElementById('cfgBackupKeep');
    if (keep && document.activeElement !== keep) keep.value = st.keep || 30;

    var pwdHint = document.getElementById('backupPasswordHint');
    if (pwdHint) {
      pwdHint.textContent = st.encrypted
        ? 'Cifrado activo: los nuevos respaldos se guardan con contraseña (AES-256-GCM).'
        : 'Sin cifrado: los respaldos son archivos SQLite legibles. Aplica una contraseña para protegerlos.';
    }

    var partes = [];
    partes.push(st.isDrive ? 'Destino: Google Drive' : 'Destino: carpeta local');
    partes.push('1 carpeta por negocio + sistema');
    partes.push(st.online ? 'Con internet' : 'Sin internet (se guardará al reconectar)');
    partes.push(st.pending > 0 ? (st.pending + ' respaldo(s) pendiente(s) de subir') : 'Sin pendientes');
    if (st.last) partes.push('Último respaldo: ' + fechaHora(st.last));
    if (st.lastError) partes.push('Último error: ' + st.lastError);
    setTexto('backupStatusText', partes.join(' · '));
    setTexto('backupCountText', (st.total || 0) + ' respaldo(s) guardados');

    var hint = document.getElementById('backupFolderHint');
    if (hint) {
      hint.textContent = st.driveDetected
        ? 'Google Drive detectado en: ' + st.driveRoot
        : 'No se detectó Google Drive. Los respaldos se guardan localmente y se subirán automáticamente cuando Google Drive esté disponible.';
    }
    return st;
  } catch (e) {
    setTexto('backupStatusText', 'No se pudo leer el estado de los respaldos: ' + e.message);
    return null;
  }
}

async function guardarConfig() {
  syncStatus.set('loading', 'Guardando configuración...');
  try {
    var wapp = document.getElementById('cfgWhatsapp');
    if (wapp) {
      await window.api.setConfig({ clave: 'whatsapp_global', valor: wapp.value.trim() });
    }
    var enabled = document.getElementById('cfgBackupEnabled');
    var interval = document.getElementById('cfgBackupInterval');
    var keep = document.getElementById('cfgBackupKeep');
    var res = await window.api.backupSetConfig({
      enabled: enabled ? enabled.checked : true,
      interval: interval ? interval.value : 60,
      keep: keep ? keep.value : 30
    });
    if (!res.success) throw new Error(res.error || 'no se pudo guardar la configuración de respaldos');
    alert('Configuración guardada');
    await cargarRespaldo();
    marcarSincronizado();
  } catch (e) {
    alert('Error: ' + e.message);
    syncStatus.set('idle', 'Sistema en línea');
  }
}

async function aplicarPasswordBackup() {
  var input = document.getElementById('cfgBackupPassword');
  var valor = input ? input.value : '';
  if (!valor || valor.length < 6) return alert('La contraseña debe tener al menos 6 caracteres.');
  if (!confirm('Los respaldos nuevos se guardarán cifrados con esta contraseña.\n\nGuárdala en un lugar seguro: sin ella no se podrán restaurar los respaldos cifrados.\n\n¿Aplicar cifrado?')) return;
  syncStatus.set('loading', 'Configurando cifrado...');
  try {
    var res = await window.api.backupSetPassword({ password: valor });
    if (!res.success) throw new Error(res.error || 'no se pudo configurar el cifrado');
    if (input) input.value = '';
    alert('Cifrado de respaldos activado.');
    await cargarRespaldo();
    marcarSincronizado();
  } catch (e) {
    alert('Error: ' + e.message);
    syncStatus.set('idle', 'Sistema en línea');
  }
}

async function quitarPasswordBackup() {
  if (!confirm('Se dejarán de cifrar los respaldos nuevos. Los respaldos cifrados existentes seguirán requiriendo su contraseña.\n\n¿Quitar el cifrado?')) return;
  syncStatus.set('loading', 'Quitando cifrado...');
  try {
    var res = await window.api.backupSetPassword({ password: '' });
    if (!res.success) throw new Error(res.error || 'no se pudo quitar el cifrado');
    alert('Cifrado de respaldos desactivado.');
    await cargarRespaldo();
    marcarSincronizado();
  } catch (e) {
    alert('Error: ' + e.message);
    syncStatus.set('idle', 'Sistema en línea');
  }
}

async function elegirCarpetaBackup() {
  try {
    var res = await window.api.backupChooseFolder();
    if (res.canceled) return;
    if (res.success) {
      await cargarRespaldo();
      alert('Carpeta de respaldos actualizada:\n' + res.folder);
    } else {
      alert('Error: ' + (res.error || 'no se pudo seleccionar la carpeta'));
    }
  } catch (e) {
    alert('Error: ' + e.message);
  }
}

async function usarDeteccionAutomaticaBackup() {
  try {
    var res = await window.api.backupSetConfig({ folder: '' });
    if (res.success) {
      await cargarRespaldo();
      alert('Se usará la detección automática de Google Drive');
    } else {
      alert('Error: ' + (res.error || 'no se pudo restablecer la carpeta'));
    }
  } catch (e) {
    alert('Error: ' + e.message);
  }
}

async function respaldarAhora() {
  syncStatus.set('loading', 'Creando respaldo...');
  try {
    var res = await window.api.backupNow();
    if (res.success) {
      var cantidad = (res.files || []).length;
      alert('Respaldo creado correctamente\n\n' + cantidad + ' archivo(s): una carpeta por cada negocio y una para el sistema.\n\n' + (res.folder || ''));
      await cargarRespaldo();
      marcarSincronizado();
    } else if (res.busy) {
      alert('Ya hay un respaldo en proceso. Intente de nuevo en unos segundos.');
      syncStatus.set('idle', 'Sistema en línea');
    } else {
      alert('Error al respaldar: ' + (res.error || 'intente de nuevo'));
      syncStatus.set('idle', 'Sistema en línea');
    }
  } catch (e) {
    alert('Error: ' + e.message);
    syncStatus.set('idle', 'Sistema en línea');
  }
}

async function abrirCarpetaBackup() {
  try {
    var res = await window.api.backupOpenFolder();
    if (!res.success) alert('No se pudo abrir la carpeta: ' + (res.error || ''));
  } catch (e) {
    alert('Error: ' + e.message);
  }
}

var updEstado = null;
var updBusy = false;

function updBytes(n) {
  if (!n) return '0 MB';
  return (n / (1024 * 1024)).toFixed(1) + ' MB';
}

function mostrarProgresoActualizacion(pct, texto) {
  var wrap = document.getElementById('updProgressWrap');
  var bar = document.getElementById('updProgressBar');
  if (wrap) wrap.style.display = 'block';
  if (bar) bar.style.width = Math.max(0, Math.min(100, pct || 0)) + '%';
  setTexto('updProgressText', texto || '');
}

function ocultarProgresoActualizacion() {
  var wrap = document.getElementById('updProgressWrap');
  if (wrap) wrap.style.display = 'none';
  var bar = document.getElementById('updProgressBar');
  if (bar) bar.style.width = '0%';
  setTexto('updProgressText', '');
}

function renderActualizaciones(st) {
  updEstado = st || {};
  var version = (st && st.version) || '—';
  setTexto('updVersionBadge', 'Versión ' + version);
  var feed = document.getElementById('updFeed');
  if (feed && document.activeElement !== feed) feed.value = (st && st.feed) || '';

  var texto = document.getElementById('updStatusText');
  var btn = document.getElementById('updBtnInstalar');
  if (btn) btn.disabled = !(st && st.ultima && st.ultima.available);
  if (!texto) return;

  if (st && st.installing) {
    texto.textContent = 'Instalando la actualización. La aplicación se reiniciará sola al terminar...';
    return;
  }
  if (st && st.ultima && st.ultima.ok && st.ultima.available) {
    texto.innerHTML = 'Hay una nueva versión <b>' + esc(st.ultima.version) + '</b> disponible. Tienes la ' +
      esc(st.ultima.current) + '.' + (st.ultima.notes ? ' ' + esc(st.ultima.notes) : '') +
      (st.ultima.size ? ' (' + updBytes(st.ultima.size) + ')' : '') +
      (st.ultima.required
        ? ' Es obligatoria: los administradores deberán instalarla para continuar.'
        : ' Se descargará e instalará automáticamente.');
    return;
  }
  if (st && st.ultima && st.ultima.ok === false) {
    ocultarProgresoActualizacion();
    texto.textContent = 'No se pudo revisar: ' + st.ultima.error;
    return;
  }
  if (st && st.ultima && st.ultima.available === false) {
    texto.textContent = 'Ya tienes la última versión (' + st.version + ').';
    return;
  }
  if (st && st.lastResult) {
    texto.textContent = st.lastResult;
    return;
  }
  if (!st || !st.feed) {
    texto.textContent = 'Configura el origen de las actualizaciones para poder revisar si hay versiones nuevas.';
    return;
  }
  texto.textContent = st.lastCheck
    ? 'Última revisión: ' + fechaHora(st.lastCheck) + '. El sistema volverá a revisar automáticamente.'
    : 'El sistema revisará automáticamente las actualizaciones disponibles.';
}

async function cargarActualizaciones() {
  var item = document.querySelector('.nav-item[data-view="actualizaciones"]');
  var dot = item ? item.querySelector('.upd-dot') : null;
  if (dot) dot.remove();
  try {
    var st = await window.api.updateStatus();
    renderActualizaciones(st);
  } catch (e) {
    setTexto('updStatusText', 'No se pudo leer el estado: ' + e.message);
  }
}

async function buscarActualizaciones() {
  if (updBusy) return;
  updBusy = true;
  ocultarProgresoActualizacion();
  setTexto('updStatusText', 'Buscando actualizaciones...');
  try {
    var r = await window.api.updateCheck();
    await cargarActualizaciones();
    if (r && r.ok && r.available) {
      alert('Nueva versión disponible: ' + r.version + '\n\n' + (r.notes || 'La instalación se realizará automáticamente.'));
    } else if (r && r.ok && !r.available) {
      alert('Ya tienes la última versión instalada (' + r.current + ').');
    } else if (r && r.error) {
      alert('No se pudo revisar: ' + r.error);
    }
  } catch (e) {
    alert('Error: ' + e.message);
  } finally {
    updBusy = false;
  }
}

async function guardarOrigenActualizaciones() {
  var feed = document.getElementById('updFeed');
  try {
    var res = await window.api.updateSetConfig({
      feed: feed ? feed.value.trim() : ''
    });
    if (res.success) {
      alert('Origen de actualizaciones guardado.');
      if (res.status) renderActualizaciones(res.status);
    } else {
      alert('Error: ' + (res.error || 'no se pudo guardar'));
    }
  } catch (e) {
    alert('Error: ' + e.message);
  }
}

async function elegirCarpetaActualizaciones() {
  try {
    var res = await window.api.updateChooseFolder();
    if (res.canceled) return;
    if (!res.success) {
      alert('Error: ' + (res.error || 'no se pudo seleccionar la carpeta'));
      return;
    }
    var feed = document.getElementById('updFeed');
    if (feed) feed.value = res.manifest || '';
    if (res.status) renderActualizaciones(res.status);
    alert(res.hasManifest
      ? 'Carpeta configurada correctamente:\n' + res.folder
      : 'Carpeta guardada:\n' + res.folder + '\n\nTodavía falta el archivo latest.json con los datos de la nueva versión.');
  } catch (e) {
    alert('Error: ' + e.message);
  }
}

async function abrirCarpetaActualizaciones() {
  try {
    var res = await window.api.updateOpenFolder();
    if (!res.success) alert('No se pudo abrir la carpeta: ' + (res.error || ''));
  } catch (e) {
    alert('Error: ' + e.message);
  }
}

async function publicarExeActualizacion() {
  var notas = document.getElementById('updPublishNotes');
  try {
    var res = await window.api.updatePublishExe({ notes: notas ? notas.value.trim() : '' });
    if (res.canceled) return;
    if (!res.success) return alert('Error: ' + (res.error || 'no se pudo publicar el instalador'));
    if (res.status) renderActualizaciones(res.status);
    alert('Versión ' + res.version + ' publicada en:\n' + res.folder +
      '\n\nLos administradores recibirán el aviso obligatorio al revisar actualizaciones.');
    await cargarActualizaciones();
  } catch (e) {
    alert('Error: ' + e.message);
  }
}

async function descargarEInstalarActualizacion() {
  if (updBusy) return;
  var st = updEstado || {};
  var u = st.ultima;
  if (!u || !u.available) {
    await buscarActualizaciones();
    st = updEstado || {};
    u = st.ultima;
    if (!u || !u.available) return;
  }
  var ok = confirm('Se descargará la versión ' + u.version + '.\n\n' +
    'Antes de instalar se hará un respaldo automático de tus datos y luego la aplicación se reiniciará.\n\n' +
    '¿Continuar?');
  if (!ok) return;

  updBusy = true;
  mostrarProgresoActualizacion(0, 'Descargando...');
  try {
    var desc = await window.api.updateDownload();
    if (!desc.success) {
      ocultarProgresoActualizacion();
      alert('No se pudo descargar: ' + (desc.error || 'intente de nuevo'));
      return;
    }
    mostrarProgresoActualizacion(100, 'Descarga verificada. Creando respaldo antes de instalar...');
    var inst = await window.api.updateInstall();
    if (!inst.success) {
      ocultarProgresoActualizacion();
      alert('No se pudo instalar: ' + (inst.error || 'intente de nuevo'));
      return;
    }
    if (inst.dryRun) {
      mostrarProgresoActualizacion(100, 'Prueba completada (modo seguro, no se instaló).');
      alert('Prueba de actualización completada.\n\nRespaldo: ' + (inst.backup || '-') +
        '\nCopia de la base: ' + (inst.safety || '') + '\nScript: ' + inst.script);
      return;
    }
    setTexto('updStatusText', 'Instalando la versión ' + inst.version + '... La aplicación se reiniciará sola.');
  } catch (e) {
    ocultarProgresoActualizacion();
    alert('Error: ' + e.message);
  } finally {
    updBusy = false;
  }
}

async function guardarCredencialesFirebase() {
  var email = document.getElementById('cfgFbSyncEmail').value.trim();
  var password = document.getElementById('cfgFbSyncPassword').value;
  if (!email || !password) {
    alert('Ingrese el correo y la contraseña de sincronización.');
    return;
  }
  try {
    var res = await window.api.firebaseSetCredentials({ email: email, password: password });
    if (!res.success) throw new Error(res.error || 'No se pudieron guardar las credenciales');
    document.getElementById('cfgFbSyncPassword').value = '';
    alert('Credenciales guardadas cifradas en este equipo.');
    await cargarFirebase();
  } catch (e) {
    alert(e.message || 'Error inesperado');
  }
}

async function cargarFirebase() {
  try {
    var st = await window.api.firebaseStatus();
    var texto = document.getElementById('fbStatusText');
    var contador = document.getElementById('fbCountText');
    if (contador) {
      contador.textContent = st.configured
        ? (st.syncing ? 'Sincronizando...' : 'Conectado')
        : 'Sin configurar';
    }
    if (!texto) return st;
    var partes = [];
    if (!st.configured) {
      texto.textContent = 'La base de datos en la nube todavía no está configurada.';
      return st;
    }
    partes.push('Proyecto: ' + (st.projectId || '-'));
    partes.push(st.syncing ? 'Sincronizando ahora...' : (st.online ? 'Conectado' : 'Sin conexión'));
    partes.push('Última sincronización: ' + (st.lastSync ? fechaHora(st.lastSync) : 'pendiente'));
    if (st.pending) partes.push('Hay cambios esperando subir');
    if (st.lastError) partes.push('Último error: ' + st.lastError);
    texto.textContent = partes.join(' · ');
    return st;
  } catch (e) {
    setTexto('fbStatusText', 'No se pudo leer el estado de la nube: ' + e.message);
    return null;
  }
}

async function sincronizarFirebase() {
  syncStatus.set('loading', 'Sincronizando con Firebase...');
  try {
    var res = await window.api.firebaseSyncNow();
    if (res.success) {
      alert('Datos sincronizados con Firebase correctamente');
      await cargarFirebase();
      marcarSincronizado();
    } else if (res.busy) {
      alert('Ya hay una sincronización en proceso. Intente de nuevo en unos segundos.');
      syncStatus.set('idle', 'Sistema en línea');
    } else {
      alert('No se pudo sincronizar: ' + (res.error || 'intente de nuevo'));
      syncStatus.set('idle', 'Sistema en línea');
    }
  } catch (e) {
    alert('Error: ' + e.message);
    syncStatus.set('idle', 'Sistema en línea');
  }
}

async function restaurarRespaldo() {
  try {
    var password;
    var info;
    var ruta = null;
    while (true) {
      info = await window.api.backupInspect(ruta ? { path: ruta, password: password } : undefined);
      if (!info || info.canceled) return;
      if (info.requierePassword) {
        ruta = info.path || ruta;
        password = await pedirPasswordRespaldo(info.error);
        if (password === null) return;
        continue;
      }
      break;
    }
    if (!info.success) return alert('Error: ' + (info.error || 'no se pudo leer el archivo'));
    if (!info.type) return alert('El archivo seleccionado no es un respaldo válido de LicorPOS.');

    var mensaje;
    if (info.type === 'sistema') {
      mensaje = 'RESTAURACIÓN COMPLETA\n\nArchivo: ' + info.name + '\n' +
        'Esto reemplazará TODA la base de datos (negocios, usuarios y movimientos) y reiniciará la aplicación.\n\n' +
        '¿Deseas continuar?';
    } else {
      var neg = info.business || {};
      mensaje = 'RESTAURAR NEGOCIO\n\nArchivo: ' + info.name + '\n' +
        'Negocio: ' + (neg.nombre_comercial || '-') + ' (' + (neg.codigo || '-') + ')\n\n' +
        'Si ya existe un negocio con el mismo código, sus datos serán reemplazados por los del respaldo.\n\n' +
        '¿Deseas continuar?';
    }
    if (!confirm(mensaje)) return;

    syncStatus.set('loading', 'Restaurando respaldo...');
    var res = await window.api.backupRestore({ path: info.path, password: password });
    if (res.success) {
      if (res.relaunch) {
        alert('Restauración completa. La aplicación se reiniciará automáticamente.');
        return;
      }
      var detalle = 'Respaldo restaurado correctamente.\n\nNegocio: ' + (res.negocio || '-') + '\n' +
        (res.reemplazado ? 'Datos del negocio reemplazados.' : 'Negocio importado como nuevo.') + '\n\n' +
        'Copia de seguridad previa guardada en:\n' + (res.safety || '');
      alert(detalle);
      await recargarTodoSistema();
      marcarSincronizado();
    } else {
      alert('Error al restaurar: ' + (res.error || 'intente de nuevo'));
      syncStatus.set('idle', 'Sistema en línea');
    }
  } catch (e) {
    alert('Error: ' + e.message);
    syncStatus.set('idle', 'Sistema en línea');
  }
}

var _resolverPasswordRespaldo = null;

function pedirPasswordRespaldo(mensaje) {
  return new Promise(function (resolve) {
    _resolverPasswordRespaldo = resolve;
    setTexto('modalRespaldoPasswordMsg', mensaje || 'Este respaldo está cifrado. Ingresa la contraseña para continuar.');
    var input = document.getElementById('inputPasswordRespaldo');
    if (input) input.value = '';
    var modal = document.getElementById('modalRespaldoPassword');
    if (modal) modal.classList.add('active');
    setTimeout(function () { if (input) input.focus(); }, 60);
  });
}

function confirmarPasswordRespaldo() {
  var input = document.getElementById('inputPasswordRespaldo');
  var valor = input ? input.value : '';
  if (!valor) { alert('Ingresa la contraseña del respaldo.'); return; }
  cerrarModal('modalRespaldoPassword');
  var resolver = _resolverPasswordRespaldo;
  _resolverPasswordRespaldo = null;
  if (resolver) resolver(valor);
}

function cancelarPasswordRespaldo() {
  cerrarModal('modalRespaldoPassword');
  var resolver = _resolverPasswordRespaldo;
  _resolverPasswordRespaldo = null;
  if (resolver) resolver(null);
}

var _resolverCodigoEliminacion = null;

function pedirCodigoEliminacion(codigo) {
  return new Promise(function (resolve) {
    _resolverCodigoEliminacion = resolve;
    setTexto('elCodigoEsperado', codigo || '');
    var input = document.getElementById('elCodigoInput');
    if (input) input.value = '';
    var modal = document.getElementById('modalEliminarNegocio');
    if (modal) modal.classList.add('active');
    setTimeout(function () { if (input) input.focus(); }, 60);
  });
}

function confirmarCodigoEliminacion() {
  var input = document.getElementById('elCodigoInput');
  var esperado = document.getElementById('elCodigoEsperado');
  var valor = input ? String(input.value).trim() : '';
  if (!valor) { alert('Escribe el código del negocio para confirmar.'); return; }
  if (valor !== String(esperado ? esperado.textContent : '').trim()) {
    alert('El código no coincide. No se eliminó nada.');
    return;
  }
  cerrarModal('modalEliminarNegocio');
  var resolver = _resolverCodigoEliminacion;
  _resolverCodigoEliminacion = null;
  if (resolver) resolver(true);
}

function cancelarEliminacionNegocio() {
  cerrarModal('modalEliminarNegocio');
  var resolver = _resolverCodigoEliminacion;
  _resolverCodigoEliminacion = null;
  if (resolver) resolver(false);
}

function cerrarModal(id) {
  var el = document.getElementById(id);
  if (el) el.classList.remove('active');
}

if (window.api && window.api.onUpdateProgress) {
  window.api.onUpdateProgress(function (p) {
    if (!p) return;
    if (p.phase === 'download') {
      mostrarProgresoActualizacion(p.percent || 0, updBytes(p.received) + ' de ' + updBytes(p.total));
    } else if (p.phase === 'check') {
      setTexto('updStatusText', 'Buscando actualizaciones...');
    }
  });
}

if (window.api && window.api.onUpdateAvailable) {
  window.api.onUpdateAvailable(function (info) {
    var item = document.querySelector('.nav-item[data-view="actualizaciones"]');
    if (item && !item.querySelector('.upd-dot')) {
      var dot = document.createElement('span');
      dot.className = 'upd-dot';
      dot.style.cssText = 'margin-left:auto;width:8px;height:8px;border-radius:50%;background:#22c55e;box-shadow:0 0 8px #22c55e';
      item.appendChild(dot);
    }
    var vista = document.getElementById('view-actualizaciones');
    if (vista && vista.classList.contains('active')) {
      cargarActualizaciones();
    } else if (info && info.version) {
      setTexto('updStatusText', 'Nueva versión ' + info.version + ' encontrada. Se descargará e instalará automáticamente.');
    }
  });
}

var dashSearch = document.getElementById('dashSearch');
if (dashSearch) {
  dashSearch.addEventListener('input', function (e) {
    dashFiltro = e.target.value.trim().toLowerCase();
    renderDashTable();
  });
}

limiteFechaHoy('nFechaAct');
renderModulosCrearRoot();

window.addEventListener('resize', function () { dibujarGraficasRoot(); posicionarPanelNotificaciones(); });
var themeToggleRoot = document.getElementById('themeToggle');
if (themeToggleRoot) themeToggleRoot.addEventListener('click', function () { setTimeout(dibujarGraficasRoot, 0); });

syncStatus.set('loading', 'Cargando sistema...');
Promise.all([
  cargarStats(),
  cargarNegociosDash(),
  cargarIngresosGraficaRoot(),
  cargarNegocios(),
  cargarSelNegocios(),
  cargarMembresiasCache(),
  listarUsuarios(),
  cargarNotificaciones(),
  cargarConfig()
]).then(function () {
  actualizarModulosCrearRoot();
  dibujarGraficasRoot();
  marcarSincronizado();
}).catch(function () {
  syncStatus.set('idle', 'Sistema en línea');
});

// --- Protección contra doble envío ---------------------------------------
// Evita que un doble clic cree dos negocios, cobre dos renovaciones o
// registre dos ingresos mientras la primera llamada está en curso.
(function bloquearReentrada(nombres){
  nombres.forEach(function (nombre) {
    var original = window[nombre];
    if (typeof original !== 'function' || original.__reentrada) return;
    var enCurso = false;
    var envuelta = async function () {
      if (enCurso) return;
      enCurso = true;
      try { return await original.apply(this, arguments); }
      finally { enCurso = false; }
    };
    envuelta.__reentrada = true;
    window[nombre] = envuelta;
  });
})([
  'crearNegocio', 'confirmarActivar', 'confirmarActivarRapido', 'guardarIngresoRoot',
  'guardarMembresiaRoot', 'guardarSucursalRoot', 'crearUsuarioNegocio',
  'guardarCredencialesUsuario', 'guardarIvaRoot'
]);
