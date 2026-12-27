const { contextBridge, ipcRenderer } = require('electron');

let llamadasPendientes = 0;
const suscriptoresCarga = new Set();
function emitirEstadoCarga(){
  const ocupado = llamadasPendientes > 0;
  suscriptoresCarga.forEach(callback => { try { callback(ocupado); } catch (_) {} });
}
async function invocar(canal, ...argumentos){
  llamadasPendientes++;
  emitirEstadoCarga();
  try { return await ipcRenderer.invoke(canal, ...argumentos); }
  finally { llamadasPendientes = Math.max(0, llamadasPendientes - 1); emitirEstadoCarga(); }
}

contextBridge.exposeInMainWorld('api', {
  onBusyChange: (callback) => {
    if(typeof callback !== 'function') return () => {};
    suscriptoresCarga.add(callback);
    callback(llamadasPendientes > 0);
    return () => suscriptoresCarga.delete(callback);
  },
  onSesionCerrada: (callback) => {
    if(typeof callback !== 'function') return () => {};
    const handler = () => { try { callback(); } catch (_) {} };
    ipcRenderer.on('sesion-cerrada', handler);
    return () => ipcRenderer.removeListener('sesion-cerrada', handler);
  },
  onLicenciaBloqueada: (callback) => {
    if(typeof callback !== 'function') return () => {};
    const handler = (event, info) => { try { callback(info); } catch (_) {} };
    ipcRenderer.on('licencia-bloqueada', handler);
    return () => ipcRenderer.removeListener('licencia-bloqueada', handler);
  },
  // Login unificado
  login: (creds) => invocar('login', creds),
  confirmarCodigoLicencia: (data) => invocar('confirmar-codigo-licencia', data),
  logout: () => invocar('logout'),
  getPerfilAdmin: () => invocar('get-perfil-admin'),
  actualizarPerfilNegocioAdmin: (data) => invocar('actualizar-perfil-negocio-admin', data),
  actualizarPerfilAdmin: (data) => invocar('actualizar-perfil-admin', data),
  rootIniciarVistaUsuario: (negocioId, usuarioId) => invocar('root-iniciar-vista-usuario', negocioId, usuarioId),
  rootTerminarVistaUsuario: () => invocar('root-terminar-vista-usuario'),
  // Root
  getNegocios: () => invocar('get-negocios'),
  crearNegocio: (data) => invocar('crear-negocio', data),
  actualizarNegocio: (data) => invocar('actualizar-negocio', data),
  suspenderNegocio: (id) => invocar('suspender-negocio', id),
  eliminarNegocio: (id) => invocar('eliminar-negocio', id),
  activarNegocio: (data) => invocar('activar-negocio', data),
  generarCodigoLicencia: (id) => invocar('generar-codigo-licencia', id),
  cambiarPasswordRoot: (data) => invocar('cambiar-password-root', data),
  onboardingEstado: () => invocar('onboarding-estado'),
  onboardingFinalizar: () => invocar('onboarding-finalizar'),
  crearUsuarioNegocio: (data) => invocar('crear-usuario-negocio', data),
  getUsuariosNegocio: (id) => invocar('get-usuarios-negocio', id),
  actualizarUsuarioNegocio: (data) => invocar('actualizar-usuario-negocio', data),
  eliminarUsuarioNegocio: (id) => invocar('eliminar-usuario-negocio', id),
  getStatsRoot: () => invocar('get-stats-root'),
  getMembresias: () => invocar('get-membresias'),
  crearMembresia: (data) => invocar('crear-membresia', data),
  actualizarMembresia: (data) => invocar('actualizar-membresia', data),
  eliminarMembresia: (id) => invocar('eliminar-membresia', id),
  getIngresos: (filtro) => invocar('get-ingresos', filtro),
  getTotalesIngresos: (filtro) => invocar('get-totales-ingresos', filtro),
  crearIngreso: (data) => invocar('crear-ingreso', data),
  eliminarIngreso: (id) => invocar('eliminar-ingreso', id),
  comprobanteImprimir: (data) => invocar('comprobante-root-imprimir', data),
  comprobantePdf: (data) => invocar('comprobante-root-pdf', data),
  comprobanteEnviar: (data, canal) => invocar('comprobante-root-enviar', data, canal),
  getNotificaciones: () => invocar('get-notificaciones'),
  marcarNotificacionLeida: (id) => invocar('marcar-notificacion-leida', id),
  leerTodasNotificaciones: () => invocar('leer-todas-notificaciones'),
  limpiarNotificaciones: () => invocar('limpiar-notificaciones'),
  getConfig: () => invocar('get-config'),
  setConfig: (data) => invocar('set-config', data),
  getIvaConfig: () => invocar('get-iva-config'),
  addIva: (data) => invocar('add-iva', data),
  updateIva: (data) => invocar('update-iva', data),
  deleteIva: (id) => invocar('delete-iva', id),
  // Copias de seguridad / Google Drive
  backupStatus: () => invocar('backup-status'),
  backupNow: () => invocar('backup-now'),
  backupChooseFolder: () => invocar('backup-choose-folder'),
  backupSetConfig: (data) => invocar('backup-set-config', data),
  backupSetPassword: (data) => invocar('backup-set-password', data),
  backupOpenFolder: () => invocar('backup-open-folder'),
  backupInspect: (data) => invocar('backup-inspect', data),
  backupVerify: (data) => invocar('backup-verify', data),
  backupRestore: (data) => invocar('backup-restore', data),
  // Base de datos en la nube (Firebase)
  firebaseStatus: () => invocar('firebase-status'),
  firebaseSetCredentials: (datos) => invocar('firebase-set-credentials', datos),
  firebaseSyncNow: () => invocar('firebase-sync-now'),
  firebaseListBusinesses: () => invocar('firebase-list-businesses'),
  firebaseDownloadBusiness: (key) => invocar('firebase-download-business', key),
  firebaseRestoreBusiness: (key) => invocar('firebase-restore-business', key),
  firebaseRestoreSystem: () => invocar('firebase-restore-system'),
  // Actualizaciones remotas
  updateStatus: () => invocar('update-status'),
  updateCheck: () => invocar('update-check'),
  updateDownload: () => invocar('update-download'),
  updateInstall: () => invocar('update-install'),
  updateSetConfig: (data) => invocar('update-set-config', data),
  updateChooseFolder: () => invocar('update-choose-folder'),
  updateOpenFolder: () => invocar('update-open-folder'),
  updatePublishExe: (data) => invocar('update-publish-exe', data),
  onUpdateProgress: (cb) => {
    const handler = (event, data) => cb(data);
    ipcRenderer.on('update-progress', handler);
    return () => ipcRenderer.removeListener('update-progress', handler);
  },
  onUpdateAvailable: (cb) => {
    const handler = (event, data) => cb(data);
    ipcRenderer.on('update-available', handler);
    return () => ipcRenderer.removeListener('update-available', handler);
  },
  onUpdateRequired: (cb) => {
    const handler = (event, data) => cb(data);
    ipcRenderer.on('update-required', handler);
    return () => ipcRenderer.removeListener('update-required', handler);
  },
  // Negocio - inventario y ventas
  getCategorias: (negocioId) => invocar('get-categorias', negocioId),
  addCategoria: (negocioId, data) => invocar('add-categoria', negocioId, data),
  updateCategoria: (negocioId, data) => invocar('update-categoria', negocioId, data),
  deleteCategoria: (negocioId, id) => invocar('delete-categoria', negocioId, id),
  getProductos: (negocioId) => invocar('get-productos', negocioId),
  quitarFondoImagenProducto: (negocioId, dataUrl) => invocar('quitar-fondo-imagen-producto', negocioId, dataUrl),
  addProducto: (negocioId, data) => invocar('add-producto', negocioId, data),
  updateProducto: (negocioId, data) => invocar('update-producto', negocioId, data),
  actualizarImagenProducto: (negocioId, data) => invocar('actualizar-imagen-producto', negocioId, data),
  deleteProducto: (negocioId, id) => invocar('delete-producto', negocioId, id),
  getUsuarios: (negocioId) => invocar('get-usuarios', negocioId),
  addUsuario: (negocioId, data) => invocar('add-usuario', negocioId, data),
  actualizarUsuario: (negocioId, data) => invocar('actualizar-usuario', negocioId, data),
  eliminarUsuario: (negocioId, id) => invocar('eliminar-usuario', negocioId, id),
  actualizarModulosUsuario: (negocioId, data) => invocar('actualizar-modulos-usuario', negocioId, data),
  getMesas: (negocioId) => invocar('get-mesas', negocioId),
  addMesa: (negocioId, data) => invocar('add-mesa', negocioId, data),
  updateMesa: (negocioId, data) => invocar('update-mesa', negocioId, data),
  deleteMesa: (negocioId, id) => invocar('delete-mesa', negocioId, id),
  getMeseros: (negocioId) => invocar('get-meseros', negocioId),
  addMesero: (negocioId, data) => invocar('add-mesero', negocioId, data),
  updateMesero: (negocioId, data) => invocar('update-mesero', negocioId, data),
  deleteMesero: (negocioId, id) => invocar('delete-mesero', negocioId, id),
  getComisiones: (negocioId, filtro) => invocar('get-comisiones', negocioId, filtro),
  getMetodosPago: (negocioId) => invocar('get-metodos-pago', negocioId),
  addMetodoPago: (negocioId, data) => invocar('add-metodo-pago', negocioId, data),
  updateMetodoPago: (negocioId, data) => invocar('update-metodo-pago', negocioId, data),
  deleteMetodoPago: (negocioId, id) => invocar('delete-metodo-pago', negocioId, id),
  getVentas: (negocioId, filtro) => invocar('get-ventas', negocioId, filtro),
  getVentaDetalle: (negocioId, ventaId) => invocar('get-venta-detalle', negocioId, ventaId),
  registrarVenta: (negocioId, venta) => invocar('registrar-venta', negocioId, venta),
  getReporte: (negocioId, filtro) => invocar('get-reporte', negocioId, filtro),
  exportarReporte: (negocioId, payload) => invocar('exportar-reporte', negocioId, payload),
  // Caja y turnos
  cajaEstado: (negocioId) => invocar('caja-estado', negocioId),
  abrirCaja: (negocioId, data) => invocar('abrir-caja', negocioId, data),
  cerrarCaja: (negocioId, data) => invocar('cerrar-caja', negocioId, data),
  addCajaMovimiento: (negocioId, data) => invocar('add-caja-movimiento', negocioId, data),
  getCajas: (negocioId) => invocar('get-cajas', negocioId),
  // Proveedores y compras
  getProveedores: (negocioId) => invocar('get-proveedores', negocioId),
  addProveedor: (negocioId, data) => invocar('add-proveedor', negocioId, data),
  updateProveedor: (negocioId, data) => invocar('update-proveedor', negocioId, data),
  deleteProveedor: (negocioId, id) => invocar('delete-proveedor', negocioId, id),
  registrarCompra: (negocioId, data) => invocar('registrar-compra', negocioId, data),
  getCompras: (negocioId, filtro) => invocar('get-compras', negocioId, filtro),
  getCompraDetalle: (negocioId, compraId) => invocar('get-compra-detalle', negocioId, compraId),
  getLotes: (negocioId) => invocar('get-lotes', negocioId),
  // Devoluciones y notas de crédito
  registrarDevolucion: (negocioId, data) => invocar('registrar-devolucion', negocioId, data),
  getDevoluciones: (negocioId, filtro) => invocar('get-devoluciones', negocioId, filtro),
  getSucursales: (negocioId) => invocar('get-sucursales', negocioId),
  sucursalesPermisos: (negocioId) => invocar('sucursales-permisos', negocioId),
  getSucursalClaveEstado: (negocioId, sucursalId) => invocar('sucursal-clave-estado', negocioId, sucursalId),
  cambiarSucursalClave: (data) => invocar('sucursal-clave-cambiar', data),
  getSucursalVistaEstado: () => invocar('sucursal-vista-estado'),
  entrarSucursalVista: (negocioId, sucursalId) => invocar('sucursal-vista-entrar', negocioId, sucursalId),
  salirSucursalVista: () => invocar('sucursal-vista-salir'),
  addSucursal: (negocioId, data) => invocar('add-sucursal', negocioId, data),
  updateSucursal: (negocioId, data) => invocar('update-sucursal', negocioId, data),
  deleteSucursal: (negocioId, id) => invocar('delete-sucursal', negocioId, id),
  getBodegas: (negocioId, filtro) => invocar('get-bodegas', negocioId, filtro),
  addBodega: (negocioId, data) => invocar('add-bodega', negocioId, data),
  updateBodega: (negocioId, data) => invocar('update-bodega', negocioId, data),
  deleteBodega: (negocioId, id) => invocar('delete-bodega', negocioId, id),
  getStockBodegas: (negocioId) => invocar('get-stock-bodegas', negocioId),
  registrarTransferencia: (negocioId, data) => invocar('registrar-transferencia', negocioId, data),
  getTransferencias: (negocioId) => invocar('get-transferencias', negocioId),
  // Cuentas por pagar a proveedores
  getCuentasPorPagar: (negocioId) => invocar('get-cuentas-por-pagar', negocioId),
  addPagoProveedor: (negocioId, data) => invocar('add-pago-proveedor', negocioId, data),
  getPagosProveedor: (negocioId, proveedorId) => invocar('get-pagos-proveedor', negocioId, proveedorId),
  // Gastos operativos y dashboard
  getGastos: (negocioId, filtro) => invocar('get-gastos', negocioId, filtro),
  addGasto: (negocioId, data) => invocar('add-gasto', negocioId, data),
  updateGasto: (negocioId, data) => invocar('update-gasto', negocioId, data),
  deleteGasto: (negocioId, id) => invocar('delete-gasto', negocioId, id),
  getDashboardNegocio: (negocioId) => invocar('get-dashboard-negocio', negocioId),
  // Clientes y fiados
  getClientes: (negocioId) => invocar('get-clientes', negocioId),
  addCliente: (negocioId, data) => invocar('add-cliente', negocioId, data),
  updateCliente: (negocioId, data) => invocar('update-cliente', negocioId, data),
  deleteCliente: (negocioId, id) => invocar('delete-cliente', negocioId, id),
  getCuentaCliente: (negocioId, clienteId) => invocar('get-cuenta-cliente', negocioId, clienteId),
  addPagoCliente: (negocioId, data) => invocar('add-pago-cliente', negocioId, data),
  getAuditoria: (negocioId, filtro) => invocar('get-auditoria', negocioId, filtro),
  // Facturas / contraseña maestra
  passwordMaestraEstado: (negocioId) => invocar('password-maestra-estado', negocioId),
  passwordMaestraCambiar: (data) => invocar('password-maestra-cambiar', data),
  facturaVerificarClave: (negocioId, password) => invocar('factura-verificar-clave', negocioId, password),
  facturaObtener: (negocioId, ventaId) => invocar('factura-obtener', negocioId, ventaId),
  facturaActualizar: (negocioId, ventaId, data) => invocar('factura-actualizar', negocioId, ventaId, data),
  facturaEliminar: (negocioId, ventaId, data) => invocar('factura-eliminar', negocioId, ventaId, data),
  facturaImprimir: (negocioId, ventaId) => invocar('factura-imprimir', negocioId, ventaId),
  facturaPdf: (negocioId, ventaId) => invocar('factura-pdf', negocioId, ventaId),
  healthcheck: () => invocar('healthcheck'),
  logsList: (limite) => invocar('logs-list', limite),
  rendererError: (detalles) => invocar('renderer-error', detalles)
});
