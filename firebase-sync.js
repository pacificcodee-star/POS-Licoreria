const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const REQUEST_TIMEOUT = 120000;
const SYNC_DEBOUNCE = 5000;
const SYNC_DEBOUNCE_URGENT = 5000;
const RETRY_INTERVAL = 5000;
const ESQUEMA_NUBE_VERSION = 2;
const COLECCIONES_NEGOCIO = [
  'categorias', 'productos', 'sucursales', 'bodegas', 'stock_bodega', 'meseros', 'mesas',
  'metodos_pago', 'usuarios', 'ventas', 'proveedores', 'compras', 'compra_detalle', 'lotes',
  'clientes', 'cajas', 'caja_movimientos', 'venta_pagos', 'devoluciones', 'devolucion_detalle',
  'transferencias', 'transferencia_detalle', 'proveedor_pagos', 'gastos', 'auditoria', 'ingresos'
];

function toValue(v) {
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(toValue) } };
  if (typeof v === 'object') return { mapValue: { fields: toFields(v) } };
  return { stringValue: String(v) };
}

function toFields(obj) {
  const fields = {};
  for (const [k, v] of Object.entries(obj || {})) {
    if (v !== undefined) fields[k] = toValue(v);
  }
  return fields;
}

function fromValue(v) {
  if (!v || typeof v !== 'object') return null;
  if ('nullValue' in v) return null;
  if ('booleanValue' in v) return v.booleanValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('stringValue' in v) return v.stringValue;
  if ('timestampValue' in v) return v.timestampValue;
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(fromValue);
  if ('mapValue' in v) return fromFields(v.mapValue.fields || {});
  return null;
}

function fromFields(fields) {
  const obj = {};
  for (const [k, v] of Object.entries(fields || {})) obj[k] = fromValue(v);
  return obj;
}

function cleanId(value) {
  const id = String(value === undefined || value === null ? '' : value).replace(/[\/~]/g, '-').trim();
  return id || 'sin-id';
}

function hashLicenciaRemota(valor) {
  return crypto.createHash('sha256').update('licorpos:' + String(valor === undefined || valor === null ? '' : valor)).digest('hex');
}

function createFirebaseSync({ appDir, userDataDir, get, all, run, getCredentials }) {
  const configPath = path.join(appDir, 'firebase-config.json');
  const userConfigPath = userDataDir ? path.join(userDataDir, 'firebase-config.json') : null;
  let cfg = null;
  let token = null;
  let refreshToken = null;
  let authFingerprint = null;
  let identity = null;
  let legacyBootstrapAllowed = false;
  let authGeneration = 0;
  let debounceTimer = null;
  let retryTimer = null;
  let initialTimer = null;
  let stopped = false;
  let dirty = false;
  let changeVersion = 0;
  let fullSyncVersion = 0;
  let syncedFullSyncVersion = 0;
  let fallosSeguidos = 0;
  let proximoReintento = 0;

  const state = {
    configured: false,
    syncing: false,
    online: false,
    lastSync: null,
    lastError: null,
    lastCount: 0
  };

  function leerConfigJson(ruta) {
    if (!ruta) return null;
    try {
      const valor = JSON.parse(fs.readFileSync(ruta, 'utf8').replace(/^\uFEFF/, ''));
      return valor && typeof valor === 'object' ? valor : null;
    } catch (_) {
      return null;
    }
  }

  function loadConfig() {
    const base = leerConfigJson(configPath) || {};
    const override = leerConfigJson(userConfigPath) || {};
    const env = {};
    const variables = {
      apiKey: 'LICORPOS_FIREBASE_API_KEY',
      projectId: 'LICORPOS_FIREBASE_PROJECT_ID',
      authDomain: 'LICORPOS_FIREBASE_AUTH_DOMAIN',
      databaseId: 'LICORPOS_FIREBASE_DATABASE_ID',
      syncEmail: 'LICORPOS_FIREBASE_SYNC_EMAIL',
      syncPassword: 'LICORPOS_FIREBASE_SYNC_PASSWORD'
    };
    for (const [campo, nombre] of Object.entries(variables)) {
      if (process.env[nombre]) env[campo] = process.env[nombre];
    }
    cfg = { ...base, ...override, ...env };
    const ok = !!(cfg && cfg.apiKey && cfg.projectId);
    state.configured = ok;
    if (!ok) cfg = null;
    return ok;
  }

  function firestoreBase() {
    const databaseId = cfg.databaseId || '(default)';
    return `https://firestore.googleapis.com/v1/projects/${cfg.projectId}/databases/${databaseId}/documents`;
  }

  function docName(docPath) {
    const databaseId = cfg.databaseId || '(default)';
    return `projects/${cfg.projectId}/databases/${databaseId}/documents/${docPath}`;
  }

  async function request(url, { method = 'GET', headers = {}, body } = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT);
    try {
      const res = await fetch(url, {
        method,
        headers: Object.assign({ 'Content-Type': 'application/json' }, headers),
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller.signal
      });
      const text = await res.text();
      let data = {};
      if (text) {
        try { data = JSON.parse(text); } catch (_) { data = { raw: text }; }
      }
      if (!res.ok) {
        const err = new Error((data.error && data.error.message) || `HTTP ${res.status}`);
        err.status = res.status;
        err.code = data.error && (data.error.status || data.error.code) || null;
        throw err;
      }
      return data;
    } finally {
      clearTimeout(timer);
    }
  }

  async function ensureToken(force) {
    const now = Date.now();
    if (!cfg) throw new Error('Firebase no está configurado');

    if (identity) {
      if (!force && token && token.expiresAt > now + 5 * 60000) return token.id;
      if (!refreshToken) {
        identity = null;
        token = null;
        throw new Error('La sesión segura de Firebase expiró. Inicia sesión nuevamente.');
      }
      try {
        const refreshed = await request(
          `https://securetoken.googleapis.com/v1/token?key=${encodeURIComponent(cfg.apiKey)}`,
          { method: 'POST', body: { grant_type: 'refresh_token', refresh_token: refreshToken } }
        );
        token = { id: refreshed.id_token, expiresAt: now + (Number(refreshed.expires_in) || 3600) * 1000 };
        refreshToken = refreshed.refresh_token || refreshToken;
        return token.id;
      } catch (e) {
        identity = null;
        token = null;
        refreshToken = null;
        throw new Error('La sesión segura de Firebase fue revocada. Inicia sesión nuevamente.');
      }
    }

    if (!legacyBootstrapAllowed) throw new Error('Inicia sesión para sincronizar con Firebase.');

    const secretos = getCredentials ? (await getCredentials()) || {} : {};
    const email = secretos.syncEmail || cfg.syncEmail;
    const password = secretos.syncPassword || cfg.syncPassword;
    if (!email || !password) throw new Error('Credenciales de sincronización Firebase no configuradas');

    // Un token/refresh token pertenece a las credenciales con las que se obtuvo.
    // Si ROOT cambia el correo, la contraseña o el proyecto/API key, nunca
    // debemos seguir reutilizando la sesión anterior.
    const fingerprint = crypto.createHash('sha256')
      .update(JSON.stringify([cfg.apiKey, cfg.projectId, email, password]))
      .digest('hex');
    if (authFingerprint !== fingerprint) {
      token = null;
      refreshToken = null;
      authFingerprint = fingerprint;
    }

    if (!force && token && token.expiresAt > now + 5 * 60000) return token.id;

    if (!refreshToken) {
      const r = await request(
        `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${encodeURIComponent(cfg.apiKey)}`,
        { method: 'POST', body: { email, password, returnSecureToken: true } }
      );
      refreshToken = r.refreshToken;
      token = { id: r.idToken, expiresAt: now + (Number(r.expiresIn) || 3600) * 1000 };
    } else {
      let r;
      try {
        r = await request(
          `https://securetoken.googleapis.com/v1/token?key=${encodeURIComponent(cfg.apiKey)}`,
          { method: 'POST', body: { grant_type: 'refresh_token', refresh_token: refreshToken } }
        );
      } catch (e) {
        // El refresh token venció o fue revocado: se descarta y se hace login completo.
        if (e.status === 400) {
          refreshToken = null;
          token = null;
          return await ensureToken(true);
        }
        throw e;
      }
      token = { id: r.id_token, expiresAt: now + (Number(r.expires_in) || 3600) * 1000 };
    }
    return token.id;
  }

  async function authenticateUser(username, password) {
    const attempt = ++authGeneration;
    if (!state.configured) loadConfig();
    if (!state.configured) throw new Error('Firebase no está configurado');
    const endpoint = `https://us-central1-${cfg.projectId}.cloudfunctions.net/authenticateUser`;
    let callable;
    try {
      callable = await request(endpoint, { method: 'POST', body: { data: { username, password } } });
    } catch (e) {
      const error = new Error(e.message || 'No se pudo autenticar con Firebase.');
      error.code = e.code || (e.status === 401 ? 'UNAUTHENTICATED' : null);
      error.status = e.status;
      throw error;
    }
    const result = callable.result || callable.data || {};
    if (!result.customToken || !['root', 'business'].includes(result.role)) {
      throw new Error('La función de autenticación devolvió una respuesta inválida.');
    }
    const session = await request(
      `https://identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=${encodeURIComponent(cfg.apiKey)}`,
      { method: 'POST', body: { token: result.customToken, returnSecureToken: true } }
    );
    if (attempt !== authGeneration) throw new Error('El inicio de sesión fue cancelado.');
    identity = {
      role: result.role,
      businessKey: result.businessKey || null,
      userId: result.userId || null,
      userRole: result.user && result.user.rol || null
    };
    token = { id: session.idToken, expiresAt: Date.now() + (Number(session.expiresIn) || 3600) * 1000 };
    refreshToken = session.refreshToken;
    authFingerprint = 'custom:' + identity.role + ':' + (identity.businessKey || 'root');
    state.identity = { ...identity };
    dirty = true;
    if (retryTimer) clearInterval(retryTimer);
    retryTimer = setInterval(() => {
      if (stopped || !identity || state.syncing || Date.now() < proximoReintento) return;
      if (!dirty && state.online) return;
      syncNow('auto').catch(() => {});
    }, RETRY_INTERVAL);
    return result;
  }

  function clearIdentity() {
    authGeneration++;
    identity = null;
    state.identity = null;
    token = null;
    refreshToken = null;
    authFingerprint = null;
    state.online = false;
    if (debounceTimer) { clearTimeout(debounceTimer); debounceTimer = null; }
  }

  async function bootstrapRootCredentials(username) {
    if (!state.configured) loadConfig();
    if (!state.configured) throw new Error('Firebase no está configurado');
    if (identity && identity.role !== 'root') throw new Error('Solo ROOT puede preparar sus credenciales.');
    const nombre = String(username || '').trim();
    if (!nombre) throw new Error('Usuario ROOT inválido.');
    const local = await get(
      'SELECT id, username, password_hash, nombre, activo, created_at FROM usuarios_root WHERE lower(username) = lower(?) LIMIT 1',
      [nombre]
    );
    if (!local || !local.password_hash) throw new Error('No se encontró el usuario ROOT local para la migración.');

    legacyBootstrapAllowed = true;
    try {
      const clave = cleanId(String(local.username).trim().toLowerCase());
      let remoto = null;
      try {
        remoto = await withAuth((id) => request(`${firestoreBase()}/sistema/principal/usuarios_root/${encodeURIComponent(clave)}`, {
          headers: { Authorization: `Bearer ${id}` }
        }));
      } catch (e) {
        if (e.status !== 404) throw e;
      }

      if (remoto && remoto.fields && fromFields(remoto.fields).password_hash) {
        return { success: true, alreadyConfigured: true };
      }

      await commit([docWrite(`sistema/principal/usuarios_root/${clave}`, mapUsuarioRoot(local))]);
      return { success: true, created: true };
    } finally {
      legacyBootstrapAllowed = false;
      token = null;
      refreshToken = null;
      authFingerprint = null;
    }
  }

  async function withAuth(fn) {
    const id = await ensureToken(false);
    try {
      return await fn(id);
    } catch (e) {
      if (e.status === 401 || e.status === 403) {
        token = null;
        refreshToken = null;
        const fresh = await ensureToken(true);
        return await fn(fresh);
      }
      throw e;
    }
  }

  async function commit(writes) {
    if (!writes.length) return;
    let chunk = [];
    let bytes = 0;
    const maxBytes = 7 * 1024 * 1024;
    const enviar = async () => {
      if (!chunk.length) return;
      await withAuth((id) => request(`${firestoreBase()}:commit`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${id}` },
        body: { writes: chunk }
      }));
      chunk = [];
      bytes = 0;
    };
    for (const write of writes) {
      const size = Buffer.byteLength(JSON.stringify(write), 'utf8');
      if (size > maxBytes) throw new Error('Un documento supera el tamaño permitido para sincronizar con Firebase.');
      if (chunk.length >= 200 || (chunk.length && bytes + size > maxBytes)) await enviar();
      chunk.push(write);
      bytes += size;
    }
    await enviar();
  }

  async function listDocIds(docPath) {
    const ids = [];
    let pageToken = null;
    do {
      const params = new URLSearchParams({ pageSize: '300', 'mask.fieldPaths': '__name__' });
      if (pageToken) params.set('pageToken', pageToken);
      let data;
      try {
        data = await withAuth((id) => request(`${firestoreBase()}/${docPath}?${params.toString()}`, {
          headers: { Authorization: `Bearer ${id}` }
        }));
      } catch (e) {
        if (e.status === 404) return ids;
        throw e;
      }
      (data.documents || []).forEach((d) => ids.push(String(d.name).split('/').pop()));
      pageToken = data.nextPageToken || null;
    } while (pageToken);
    return ids;
  }

  async function listCollectionIds(docPath) {
    const ids = [];
    let pageToken = null;
    do {
      const body = { pageSize: 100 };
      if (pageToken) body.pageToken = pageToken;
      let data;
      try {
        data = await withAuth((id) => request(`${firestoreBase()}/${docPath}:listCollectionIds`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${id}` },
          body
        }));
      } catch (e) {
        if (e.status === 404) return ids;
        throw e;
      }
      (data.collectionIds || []).forEach((c) => ids.push(String(c)));
      pageToken = data.nextPageToken || null;
    } while (pageToken);
    return ids;
  }

  async function listBusinesses() {
    if (!state.configured) loadConfig();
    if (!identity || identity.role !== 'root') throw new Error('Solo ROOT puede consultar todos los negocios.');
    if (!state.configured) throw new Error('Firebase no está configurado');
    const negocios = [];
    let pageToken = null;
    do {
      const params = new URLSearchParams({ pageSize: '100' });
      if (pageToken) params.set('pageToken', pageToken);
      const data = await withAuth((id) => request(`${firestoreBase()}/negocios?${params.toString()}`, {
        headers: { Authorization: `Bearer ${id}` }
      }));
      (data.documents || []).forEach((doc) => {
        negocios.push(Object.assign({ key: String(doc.name).split('/').pop() }, fromFields(doc.fields)));
      });
      pageToken = data.nextPageToken || null;
    } while (pageToken);
    return negocios;
  }

  async function readCollection(docPath) {
    const filas = [];
    let pageToken = null;
    do {
      const params = new URLSearchParams({ pageSize: '300' });
      if (pageToken) params.set('pageToken', pageToken);
      let data;
      try {
        data = await withAuth((id) => request(`${firestoreBase()}/${docPath}?${params.toString()}`, {
          headers: { Authorization: `Bearer ${id}` }
        }));
      } catch (e) {
        if (e.status === 404) break;
        throw e;
      }
      (data.documents || []).forEach((d) => {
        const row = fromFields(d.fields);
        row.id = String(d.name).split('/').pop();
        filas.push(row);
      });
      pageToken = data.nextPageToken || null;
    } while (pageToken);
    return filas;
  }

  async function verificarLicencia(codigo, negocioId, codigoNegocio) {
    if (!cfg && !loadConfig()) return { ok: false, motivo: 'no-configurado' };
    if (!codigo) return { ok: false, motivo: 'sin-codigo' };
    const hash = hashLicenciaRemota(codigo);
    let doc;
    try {
      doc = await withAuth((id) => request(`${firestoreBase()}/licencias/${hash}`, {
        headers: { Authorization: `Bearer ${id}` }
      }));
    } catch (e) {
      return { ok: false, motivo: e.status === 404 ? 'no-encontrada' : (e.message || 'error-remoto') };
    }
    const campos = fromFields(doc.fields || {});
    const coincideId = Number(campos.negocio_id) === Number(negocioId);
    const coincideCodigo = !!codigoNegocio && String(campos.codigo_negocio || '') === String(codigoNegocio);
    if (!coincideId && !coincideCodigo) return { ok: false, motivo: 'negocio-no-coincide' };
    return { ok: true, motivo: 'valida' };
  }

  async function fetchBusinessData(businessKey) {
    if (!state.configured) loadConfig();
    if (!identity || (identity.role !== 'root' && identity.businessKey !== cleanId(businessKey))) throw new Error('No tienes permiso para consultar este negocio.');
    if (!state.configured) throw new Error('Firebase no está configurado');
    const base = `negocios/${cleanId(businessKey)}`;
    const doc = await withAuth((id) => request(`${firestoreBase()}/${base}`, {
      headers: { Authorization: `Bearer ${id}` }
    }));
    const business = fromFields(doc.fields);
    const colecciones = {};

    for (const col of COLECCIONES_NEGOCIO) {
      colecciones[col] = await readCollection(`${base}/${col}`);
    }
    colecciones.membresias = await readCollection('sistema/principal/membresias');
    colecciones.notificaciones = identity && identity.role === 'root' ? await readCollection('sistema/principal/notificaciones') : [];

    return { key: cleanId(businessKey), business, colecciones };
  }

  async function fetchSystemData() {
    if (!state.configured) loadConfig();
    if (!identity || identity.role !== 'root') throw new Error('Solo ROOT puede restaurar el sistema global.');
    if (!state.configured) throw new Error('Firebase no está configurado');
    const roots = await readCollection('sistema/principal/usuarios_root');
    const config = await readCollection('sistema/principal/config');
    const membresias = await readCollection('sistema/principal/membresias');
    const notificaciones = await readCollection('sistema/principal/notificaciones');
    return { usuarios_root: roots, config, membresias, notificaciones };
  }

  // busca un usuario (ROOT o de negocio) en la nube por nombre, para validar su contraseña
  async function buscarCandidatos(username) {
    if (!state.configured) loadConfig();
    if (!state.configured) throw new Error('Firebase no está configurado');
    const uname = String(username || '').trim().toLowerCase();
    if (!uname) return [];
    const candidatos = [];
    const roots = await readCollection('sistema/principal/usuarios_root');
    for (const r of roots) {
      if (String(r.username || '').toLowerCase() === uname) candidatos.push({ tipo: 'root', usuario: r });
    }
    const negocios = await listBusinesses();
    for (const neg of negocios) {
      const usuarios = await readCollection(`negocios/${cleanId(neg.key)}/usuarios`);
      for (const u of usuarios) {
        if (String(u.username || '').toLowerCase() === uname) candidatos.push({ tipo: 'negocio', negocio: neg, usuario: u });
      }
    }
    return candidatos;
  }

  async function syncSystem() {
    // PC recién instalado: no subir su ROOT/config por defecto antes de restaurar la nube
    const pendiente = await get("SELECT valor FROM config_sistema WHERE clave = 'cloud_sistema_pendiente'");
    if (pendiente && String(pendiente.valor) === '1') return 0;

    const writes = [];
    const roots = await all('SELECT id, username, password_hash, nombre, activo, created_at FROM usuarios_root ORDER BY id');
    const clavesRoot = new Set();
    for (const row of roots) {
      const clave = cleanId(String(row.username).trim().toLowerCase());
      clavesRoot.add(clave);
      writes.push(docWrite(`sistema/principal/usuarios_root/${clave}`, mapUsuarioRoot(row)));
    }
    const remotos = await listDocIds('sistema/principal/usuarios_root');
    for (const remoto of remotos) {
      if (!clavesRoot.has(remoto)) writes.push(docDelete(`sistema/principal/usuarios_root/${remoto}`));
    }
    const cfg = await all('SELECT clave, valor FROM config_sistema ORDER BY id');
    for (const row of cfg) {
      if (!esConfigSincronizable(row.clave)) continue;
      writes.push(docWrite(`sistema/principal/config/${cleanId(row.clave)}`, { clave: row.clave, valor: row.valor }));
    }

    const sincronizarColeccionGlobal = async (ruta, sql, mapper) => {
      const filas = await all(sql);
      const claves = new Set();
      for (const row of filas) {
        const clave = cleanId(row.id);
        claves.add(clave);
        writes.push(docWrite(`${ruta}/${clave}`, mapper(row)));
      }
      const remotos = await listDocIds(ruta);
      for (const remoto of remotos) {
        if (!claves.has(remoto)) writes.push(docDelete(`${ruta}/${remoto}`));
      }
    };
    await sincronizarColeccionGlobal('sistema/principal/membresias', 'SELECT * FROM membresias ORDER BY id', mapMembresia);
    await sincronizarColeccionGlobal('sistema/principal/notificaciones', 'SELECT * FROM notificaciones ORDER BY id', mapNotificacion);

    await commit(writes);
    return writes.length;
  }

  function docWrite(docPath, data) {
    return { update: { name: docName(docPath), fields: toFields(data) } };
  }

  function docWriteMasked(docPath, data, fieldsToDelete = []) {
    return {
      update: { name: docName(docPath), fields: toFields(data) },
      updateMask: { fieldPaths: [...Object.keys(data || {}), ...fieldsToDelete] }
    };
  }

  async function migrateLegacyTenantAuthData() {
    if (!identity || identity.role !== 'root') throw new Error('Solo ROOT puede migrar las credenciales antiguas.');
    const endpoint = `https://us-central1-${cfg.projectId}.cloudfunctions.net/migrateLegacyTenantAuthData`;
    return await withAuth((id) => request(endpoint, {
      method: 'POST',
      headers: { Authorization: `Bearer ${id}` },
      body: { data: {} }
    }));
  }

  async function syncAuthUsers(businessKey, users, replaceAll = true) {
    const endpoint = `https://us-central1-${cfg.projectId}.cloudfunctions.net/syncTenantAuthUsers`;
    return await withAuth((id) => request(endpoint, {
      method: 'POST',
      headers: { Authorization: `Bearer ${id}` },
      body: {
        data: {
          businessKey,
          replaceAll,
          users: users.map((u) => ({
            id: String(u.id),
            username: u.username,
            password_hash: u.password_hash,
            nombre: u.nombre,
            rol: u.rol,
            activo: u.activo,
            sucursal_id: u.sucursal_id,
            modulos: modulosUsuario(u.modulos, u.rol)
          }))
        }
      }
    }));
  }

  function docDelete(docPath) {
    return { delete: docName(docPath) };
  }

  async function asegurarEsquemaNube() {
    await commit([docWrite('sistema/principal/esquema', {
      version: ESQUEMA_NUBE_VERSION,
      actualizado_en: new Date().toISOString(),
      coleccionesNegocio: COLECCIONES_NEGOCIO,
      coleccionesSistema: ['usuarios_root', 'config', 'membresias', 'notificaciones', 'estado']
    })]);
  }

  function mapCategoria(row) {
    return {
      nombre: row.nombre,
      descripcion: row.descripcion,
      iva_config_id: row.iva_config_id,
      iva_nombre: row.iva_nombre,
      iva_porcentaje: row.iva_porcentaje
    };
  }

  function mapProducto(row) {
    return {
      codigo: row.codigo,
      nombre: row.nombre,
      categoria_id: row.categoria_id,
      precio_compra: row.precio_compra,
      precio_venta: row.precio_venta,
      stock: row.stock,
      stock_minimo: row.stock_minimo,
      imagen: row.imagen,
      activo: row.activo,
      created_at: row.created_at
    };
  }

  function mapSucursal(row) {
    return {
      codigo: row.codigo,
      nombre: row.nombre,
      razon_social: row.razon_social || null,
      propietario: row.propietario || null,
      direccion: row.direccion,
      ciudad: row.ciudad || null,
      telefono: row.telefono,
      correo: row.correo || null,
      rfc: row.rfc || null,
      whatsapp: row.whatsapp || null,
      activa: row.activa,
      es_principal: row.es_principal,
      sucursal_padre_id: row.sucursal_padre_id || null,
      password_maestra_hash: row.password_maestra_hash || null,
      creado_en: row.creado_en
    };
  }

  function mapBodega(row) {
    return {
      sucursal_id: row.sucursal_id,
      codigo: row.codigo,
      nombre: row.nombre,
      tipo: row.tipo,
      activa: row.activa,
      creado_en: row.creado_en
    };
  }

  function mapStockBodega(row) {
    return {
      bodega_id: row.bodega_id,
      producto_id: row.producto_id,
      cantidad: row.cantidad
    };
  }

  function mapTransferencia(row) {
    return {
      sucursal_origen_id: row.sucursal_origen_id,
      sucursal_destino_id: row.sucursal_destino_id,
      bodega_origen_id: row.bodega_origen_id,
      bodega_destino_id: row.bodega_destino_id,
      fecha: row.fecha,
      estado: row.estado,
      motivo: row.motivo,
      usuario_id: row.usuario_id,
      usuario_nombre: row.usuario_nombre,
      creado_en: row.creado_en
    };
  }

  function mapTransferenciaDetalle(row) {
    return {
      transferencia_id: row.transferencia_id,
      producto_id: row.producto_id,
      nombre: row.nombre,
      cantidad: row.cantidad
    };
  }

  function mapMesero(row) {
    return {
      sucursal_id: row.sucursal_id,
      nombre: row.nombre,
      cedula: row.cedula,
      celular: row.celular,
      comision_porcentaje: row.comision_porcentaje,
      activo: row.activo,
      created_at: row.created_at
    };
  }

  function mapMesa(row) {
    return {
      sucursal_id: row.sucursal_id,
      nombre: row.nombre,
      zona: row.zona,
      capacidad: row.capacidad,
      mesero: row.mesero,
      mesero_id: row.mesero_id,
      estado: row.estado,
      activo: row.activo,
      created_at: row.created_at
    };
  }

  function mapMetodo(row) {
    return { nombre: row.nombre, icono: row.icono, activo: row.activo, created_at: row.created_at };
  }

  function modulosUsuario(valor, rol) {
    const permitidos = ['venta', 'caja', 'mesas', 'meseros', 'productos', 'categorias', 'compras', 'gastos', 'clientes', 'historial', 'reportes', 'comisiones', 'sucursales'];
    let lista = valor;
    if (typeof lista === 'string') {
      try { lista = JSON.parse(lista); } catch (_) { lista = null; }
    }
    if (!Array.isArray(lista)) lista = rol === 'admin' ? permitidos.slice() : ['venta', 'caja', 'historial'];
    const limpios = [...new Set(lista.map((m) => String(m)).filter((m) => permitidos.includes(m)))];
    if (limpios.includes('venta') && !limpios.includes('caja')) limpios.push('caja');
    return limpios;
  }

  function mapUsuario(row) {
    // El hash de login vive en auth_users. Se conserva el hash maestro legado
    // porque los flujos locales de autorización y recuperación todavía lo usan.
    return {
      sucursal_id: row.sucursal_id,
      username: row.username,
      password_maestra_hash: row.password_maestra_hash,
      password_maestra_visible: row.password_maestra_visible,
      nombre: row.nombre,
      rol: row.rol,
      activo: row.activo,
      created_at: row.created_at,
      modulos: modulosUsuario(row.modulos, row.rol)
    };
  }

  function mapUsuarioRoot(row) {
    return {
      username: row.username,
      password_hash: row.password_hash,
      nombre: row.nombre,
      activo: row.activo,
      created_at: row.created_at
    };
  }

  function mapProveedor(row) {
    return {
      nombre: row.nombre, telefono: row.telefono, correo: row.correo,
      direccion: row.direccion, notas: row.notas, permite_fiado: row.permite_fiado === undefined ? 1 : row.permite_fiado, activo: row.activo, created_at: row.created_at
    };
  }

  function mapCliente(row) {
    return {
      nombre: row.nombre, tipo_documento: row.tipo_documento, documento: row.documento, telefono: row.telefono, correo: row.correo,
      direccion: row.direccion, notas: row.notas, activo: row.activo, created_at: row.created_at
    };
  }

  function mapCaja(row) {
    return {
      sucursal_id: row.sucursal_id,
      usuario_id: row.usuario_id, usuario_nombre: row.usuario_nombre, base_inicial: row.base_inicial,
      apertura_en: row.apertura_en, cierre_en: row.cierre_en, total_ventas: row.total_ventas,
      cantidad_ventas: row.cantidad_ventas, efectivo_esperado: row.efectivo_esperado,
      efectivo_contado: row.efectivo_contado, diferencia: row.diferencia, notas: row.notas, estado: row.estado
    };
  }

  function mapCajaMovimiento(row) {
    return {
      caja_id: row.caja_id, tipo: row.tipo, monto: row.monto, motivo: row.motivo,
      usuario_id: row.usuario_id, usuario_nombre: row.usuario_nombre, creado_en: row.creado_en
    };
  }

  function mapCompra(row) {
    return {
      sucursal_id: row.sucursal_id,
      bodega_id: row.bodega_id,
      proveedor_id: row.proveedor_id, proveedor_nombre: row.proveedor_nombre, numero_factura: row.numero_factura,
      fecha: row.fecha, subtotal: row.subtotal, total: row.total, forma_pago: row.forma_pago,
      observaciones: row.observaciones, usuario_id: row.usuario_id, usuario_nombre: row.usuario_nombre, created_at: row.created_at
    };
  }

  function mapCompraDetalle(row) {
    return {
      compra_id: row.compra_id, producto_id: row.producto_id, nombre: row.nombre, cantidad: row.cantidad,
      costo_unitario: row.costo_unitario, subtotal: row.subtotal, lote: row.lote, fecha_vencimiento: row.fecha_vencimiento
    };
  }

  function mapLote(row) {
    return {
      producto_id: row.producto_id, producto_nombre: row.producto_nombre, compra_id: row.compra_id,
      lote: row.lote, cantidad: row.cantidad, cantidad_inicial: row.cantidad_inicial,
      fecha_vencimiento: row.fecha_vencimiento, created_at: row.created_at
    };
  }

  function mapVentaPago(row) {
    return {
      venta_id: row.venta_id, cliente_id: row.cliente_id, monto: row.monto, metodo: row.metodo,
      nota: row.nota, usuario_id: row.usuario_id, usuario_nombre: row.usuario_nombre, creado_en: row.creado_en
    };
  }

  function mapDevolucion(row) {
    return {
      venta_id: row.venta_id, caja_id: row.caja_id, sucursal_id: row.sucursal_id, bodega_id: row.bodega_id, motivo: row.motivo, metodo: row.metodo,
      total: row.total, usuario_id: row.usuario_id, usuario_nombre: row.usuario_nombre, creado_en: row.creado_en
    };
  }

  function mapDevolucionDetalle(row) {
    return {
      devolucion_id: row.devolucion_id, producto_id: row.producto_id, nombre: row.nombre,
      cantidad: row.cantidad, precio_unitario: row.precio_unitario, subtotal: row.subtotal
    };
  }

  function mapProveedorPago(row) {
    return {
      proveedor_id: row.proveedor_id, compra_id: row.compra_id, monto: row.monto, metodo: row.metodo,
      nota: row.nota, usuario_id: row.usuario_id, usuario_nombre: row.usuario_nombre, creado_en: row.creado_en
    };
  }

  function mapGasto(row) {
    return {
      sucursal_id: row.sucursal_id,
      fecha: row.fecha, categoria: row.categoria, descripcion: row.descripcion, monto: row.monto,
      metodo: row.metodo, usuario_id: row.usuario_id, usuario_nombre: row.usuario_nombre, creado_en: row.creado_en
    };
  }

  function mapAuditoria(row) {
    return {
      sucursal_id: row.sucursal_id,
      usuario_tipo: row.usuario_tipo, usuario_id: row.usuario_id, usuario_nombre: row.usuario_nombre,
      accion: row.accion, entidad: row.entidad, entidad_id: row.entidad_id, detalle: row.detalle, creado_en: row.creado_en
    };
  }

  function mapIngreso(row) {
    return {
      negocio_codigo: row.negocio_codigo, negocio_nombre: row.negocio_nombre,
      membresia_id: row.membresia_id, membresia_nombre: row.membresia_nombre,
      concepto: row.concepto, monto: row.monto, metodo: row.metodo, referencia: row.referencia,
      fecha: row.fecha, created_at: row.created_at
    };
  }

  function mapMembresia(row) {
    return {
      id: row.id, nombre: row.nombre, descripcion: row.descripcion, dias: row.dias,
      precio: row.precio, modulos: typeof row.modulos === 'string' ? row.modulos : JSON.stringify(row.modulos || []),
      activa: row.activa, max_sucursales: row.max_sucursales || 0, created_at: row.created_at
    };
  }

  function mapNotificacion(row) {
    return {
      id: row.id, tipo: row.tipo, titulo: row.titulo, mensaje: row.mensaje,
      leida: row.leida, creado_en: row.creado_en
    };
  }

  // claves internas de sincronización y rutas propias de cada PC: no se restauran en otro equipo
  function esConfigSincronizable(clave) {
    const k = String(clave || '');
    if (!k) return false;
    if (/^(fb_|seed_demo_|cloud_)/i.test(k)) return false;
    // backup_* incluye la contraseña cifrada de respaldos y rutas propias de cada PC
    if (/^backup_/i.test(k)) return false;
    if (/^update_/i.test(k)) return false;
    return true;
  }

  async function eliminarNegocio(codigo, licenciaHash) {
    if (!state.configured) loadConfig();
    if (!state.configured) throw new Error('Firebase no está configurado');
    const base = `negocios/${cleanId(codigo || '')}`;
    const writes = [];
    let subcolecciones = [];
    try {
      subcolecciones = await listCollectionIds(base);
    } catch (e) {
      if (e.status !== 404) throw e;
    }
    for (const sub of subcolecciones) {
      const ruta = `${base}/${cleanId(sub)}`;
      const documentos = await listDocIds(ruta);
      for (const documento of documentos) writes.push(docDelete(`${ruta}/${cleanId(documento)}`));
    }
    writes.push(docDelete(base));
    if (licenciaHash) writes.push(docDelete(`licencias/${hashLicenciaRemota(licenciaHash)}`));
    await commit(writes);
    return writes.length;
  }

  async function syncBusiness(negocio, sincronizacionCompleta = false) {
    // negocio todavía no restaurado en este equipo: no subir sus datos locales
    const pendiente = await get('SELECT valor FROM config_sistema WHERE clave = ?', ['cloud_negocio_pendiente_' + negocio.id]);
    if (pendiente && String(pendiente.valor) === '1') return 0;

    const businessKey = cleanId(negocio.codigo || ('NEG-' + negocio.id));
    const base = `negocios/${businessKey}`;
    const writes = [];

    if (!identity || identity.role === 'root' || legacyBootstrapAllowed) writes.push(docWrite(base, {
      codigo: negocio.codigo,
      razon_social: negocio.razon_social,
      nombre_comercial: negocio.nombre_comercial,
      propietario: negocio.propietario,
      telefono: negocio.telefono,
      direccion: negocio.direccion,
      ciudad: negocio.ciudad,
      correo: negocio.correo,
      rfc: negocio.rfc,
      whatsapp_contacto: negocio.whatsapp_contacto,
      dias_activacion: negocio.dias_activacion,
      dias_mora: negocio.dias_mora,
      fecha_registro: negocio.fecha_registro,
      fecha_activacion: negocio.fecha_activacion,
      fecha_vencimiento: negocio.fecha_vencimiento,
      fecha_corte: negocio.fecha_corte,
      estado: negocio.estado,
      observaciones: negocio.observaciones,
      membresia_id: negocio.membresia_id || null,
      licencia_codigo_confirmado: negocio.licencia_codigo_confirmado,
      licencia_codigo_generado_en: negocio.licencia_codigo_generado_en,
      actualizado_en: new Date().toISOString()
    }));

    if ((!identity || identity.role === 'root' || legacyBootstrapAllowed) && negocio.licencia_codigo_hash) {
      writes.push(docWrite(`licencias/${hashLicenciaRemota(negocio.licencia_codigo_hash)}`, {
        negocio_id: negocio.id,
        codigo_negocio: negocio.codigo,
        confirmado: negocio.licencia_codigo_confirmado ? 1 : 0,
        actualizado_en: new Date().toISOString()
      }));
    }

    const simple = [
      ['categorias', 'SELECT * FROM categorias WHERE negocio_id = ? ORDER BY id', mapCategoria, true],
      ['productos', 'SELECT * FROM productos WHERE negocio_id = ? ORDER BY id', mapProducto, true],
      ['sucursales', 'SELECT * FROM sucursales WHERE negocio_id = ? ORDER BY id', mapSucursal, true],
      ['bodegas', 'SELECT * FROM bodegas WHERE negocio_id = ? ORDER BY id', mapBodega, true],
      ['stock_bodega', 'SELECT * FROM stock_bodega WHERE negocio_id = ? ORDER BY id', mapStockBodega, true],
      ['meseros', 'SELECT * FROM meseros WHERE negocio_id = ? ORDER BY id', mapMesero, true],
      ['mesas', 'SELECT * FROM mesas WHERE negocio_id = ? ORDER BY id', mapMesa, true],
      ['metodos_pago', 'SELECT * FROM metodos_pago WHERE negocio_id = ? ORDER BY id', mapMetodo, true],
      ['usuarios', 'SELECT id, sucursal_id, username, password_hash, password_maestra_hash, nombre, rol, activo, created_at, modulos FROM usuarios_negocio WHERE negocio_id = ? ORDER BY id', mapUsuario, true],
      ['proveedores', 'SELECT * FROM proveedores WHERE negocio_id = ? ORDER BY id', mapProveedor],
      ['clientes', 'SELECT * FROM clientes WHERE negocio_id = ? ORDER BY id', mapCliente],
      ['cajas', 'SELECT * FROM cajas WHERE negocio_id = ? ORDER BY id', mapCaja],
      ['caja_movimientos', 'SELECT * FROM caja_movimientos WHERE negocio_id = ? ORDER BY id', mapCajaMovimiento],
      ['compras', 'SELECT * FROM compras WHERE negocio_id = ? ORDER BY id', mapCompra],
      ['compra_detalle', 'SELECT d.* FROM compra_detalle d JOIN compras c ON c.id = d.compra_id WHERE c.negocio_id = ? ORDER BY d.id', mapCompraDetalle],
      ['lotes', 'SELECT * FROM lotes WHERE negocio_id = ? ORDER BY id', mapLote],
      ['venta_pagos', 'SELECT * FROM venta_pagos WHERE negocio_id = ? ORDER BY id', mapVentaPago, true],
      ['devoluciones', 'SELECT * FROM devoluciones WHERE negocio_id = ? ORDER BY id', mapDevolucion, true],
      ['devolucion_detalle', 'SELECT dd.* FROM devolucion_detalle dd JOIN devoluciones d ON d.id = dd.devolucion_id WHERE d.negocio_id = ? ORDER BY dd.id', mapDevolucionDetalle, true],
      ['transferencias', 'SELECT * FROM transferencias WHERE negocio_id = ? ORDER BY id', mapTransferencia, true],
      ['transferencia_detalle', 'SELECT td.* FROM transferencia_detalle td JOIN transferencias t ON t.id = td.transferencia_id WHERE t.negocio_id = ? ORDER BY td.id', mapTransferenciaDetalle, true],
      ['proveedor_pagos', 'SELECT * FROM proveedor_pagos WHERE negocio_id = ? ORDER BY id', mapProveedorPago, true],
      ['gastos', 'SELECT * FROM gastos WHERE negocio_id = ? ORDER BY id', mapGasto, true],
      ['ingresos', 'SELECT * FROM ingresos WHERE negocio_id = ? ORDER BY id', mapIngreso, true]
    ];

    const localIds = {};
    for (const [coleccion, sql, mapper] of simple) {
      const rows = await all(sql, [negocio.id]);
      localIds[coleccion] = new Set(rows.map((r) => String(r.id)));
      for (const row of rows) {
        const ruta = `${base}/${coleccion}/${cleanId(row.id)}`;
        if (coleccion === 'usuarios') {
          writes.push(docWriteMasked(ruta, mapper(row), ['password_hash']));
        } else {
          writes.push(docWrite(ruta, mapper(row)));
        }
      }
    }

    // borrar en la nube los documentos que ya no existen localmente (evita duplicados tras una restauración)
    for (const [coleccion, , , reconciliar] of simple) {
      if (!reconciliar) continue;
      // Nunca reconciliar una colección vacía en local: una base restaurada a
      // medias borraría en la nube datos que solo existen allí.
      if (!localIds[coleccion].size) continue;
      const remotos = await listDocIds(`${base}/${coleccion}`);
      for (const remoto of remotos) {
        if (!localIds[coleccion].has(remoto)) writes.push(docDelete(`${base}/${coleccion}/${remoto}`));
      }
    }

    // ventas: solo las nuevas, para no consumir escrituras de más
    const lastKey = `fb_last_venta_${negocio.id}`;
    const lastRow = await get('SELECT valor FROM config_sistema WHERE clave = ?', [lastKey]);
    const lastId = sincronizacionCompleta ? 0 : (lastRow ? Number(lastRow.valor) || 0 : 0);
    const ventas = await all('SELECT * FROM ventas WHERE negocio_id = ? AND id > ? ORDER BY id', [negocio.id, lastId]);
    let maxVentaId = lastId;

    const itemsDeVentas = async (ids) => {
      const itemsPorVenta = new Map();
      for (let i = 0; i < ids.length; i += 200) {
        const chunk = ids.slice(i, i + 200);
        const marcas = chunk.map(() => '?').join(',');
        const detalles = await all(`SELECT * FROM venta_detalle WHERE venta_id IN (${marcas})`, chunk);
        for (const d of detalles) {
          if (!itemsPorVenta.has(d.venta_id)) itemsPorVenta.set(d.venta_id, []);
          itemsPorVenta.get(d.venta_id).push({
            producto_id: d.producto_id,
            nombre: d.nombre,
            cantidad: d.cantidad,
            precio_unitario: d.precio_unitario,
            costo_unitario: d.costo_unitario,
            subtotal: d.subtotal,
            codigo_producto: d.codigo_producto,
            categoria_nombre: d.categoria_nombre,
            iva_nombre: d.iva_nombre,
            iva_porcentaje: d.iva_porcentaje
          });
        }
      }
      return itemsPorVenta;
    };

    const documentoVenta = (venta, items) => ({
      cliente: venta.cliente,
      cliente_id: venta.cliente_id,
      comprador_tipo_documento: venta.comprador_tipo_documento || null,
      comprador_documento: venta.comprador_documento || null,
      caja_id: venta.caja_id,
      sucursal_id: venta.sucursal_id,
      bodega_id: venta.bodega_id,
      subtotal: venta.subtotal,
      descuento: venta.descuento,
      total: venta.total,
      pago_con: venta.pago_con,
      cambio: venta.cambio,
      tipo_pago: venta.tipo_pago,
      tipo_venta: venta.tipo_venta,
      usuario_id: venta.usuario_id,
      mesa_id: venta.mesa_id,
      mesa_nombre: venta.mesa_nombre,
      mesero_id: venta.mesero_id,
      mesero_nombre: venta.mesero_nombre,
      propina: venta.propina,
      comision_porcentaje: venta.comision_porcentaje,
      comision_monto: venta.comision_monto,
      fecha: venta.fecha,
      actualizada_en: venta.actualizada_en || null,
      items
    });

    // un documento no puede repetirse en el mismo commit: se agrupa por ruta
    const escriturasVentas = new Map();

    if (ventas.length) {
      const itemsPorVenta = await itemsDeVentas(ventas.map((v) => v.id));
      for (const venta of ventas) {
        const ruta = `${base}/ventas/${cleanId(venta.id)}`;
        escriturasVentas.set(ruta, docWrite(ruta, documentoVenta(venta, itemsPorVenta.get(venta.id) || [])));
        if (venta.id > maxVentaId) maxVentaId = venta.id;
      }
    }

    // facturas editadas o eliminadas desde el módulo de facturas
    const pendientes = await all(
      'SELECT * FROM sync_ventas_pendientes WHERE negocio_id = ? ORDER BY venta_id',
      [negocio.id]
    );
    if (pendientes.length) {
      const idsVigentes = pendientes.filter((p) => p.accion === 'actualizar').map((p) => Number(p.venta_id));
      const itemsPendientes = await itemsDeVentas(idsVigentes);
      const ventasVigentes = idsVigentes.length
        ? await all(
            `SELECT * FROM ventas WHERE negocio_id = ? AND id IN (${idsVigentes.map(() => '?').join(',')})`,
            [negocio.id, ...idsVigentes]
          )
        : [];
      const porId = new Map(ventasVigentes.map((v) => [Number(v.id), v]));
      for (const pendiente of pendientes) {
        const ruta = `${base}/ventas/${cleanId(pendiente.venta_id)}`;
        const venta = porId.get(Number(pendiente.venta_id));
        if (pendiente.accion === 'eliminar' || !venta) {
          escriturasVentas.set(ruta, docDelete(ruta));
        } else {
          escriturasVentas.set(ruta, docWrite(ruta, documentoVenta(venta, itemsPendientes.get(venta.id) || [])));
        }
      }
    }

    for (const escritura of escriturasVentas.values()) writes.push(escritura);

    // auditoría: se sube solo lo nuevo (crece con cada venta)
    const lastAuditKey = `fb_last_auditoria_${negocio.id}`;
    const lastAuditRow = await get('SELECT valor FROM config_sistema WHERE clave = ?', [lastAuditKey]);
    const lastAuditId = sincronizacionCompleta ? 0 : (lastAuditRow ? Number(lastAuditRow.valor) || 0 : 0);
    const auditorias = await all('SELECT * FROM auditoria WHERE negocio_id = ? AND id > ? ORDER BY id', [negocio.id, lastAuditId]);
    let maxAuditId = lastAuditId;
    for (const fila of auditorias) {
      writes.push(docWrite(`${base}/auditoria/${cleanId(fila.id)}`, mapAuditoria(fila)));
      if (fila.id > maxAuditId) maxAuditId = fila.id;
    }

    await commit(writes);

    const usuariosParaAuth = await all(
      'SELECT id, sucursal_id, username, password_hash, nombre, rol, activo, modulos FROM usuarios_negocio WHERE negocio_id = ? ORDER BY id',
      [negocio.id]
    );
    if (!identity || identity.role === 'root' || identity.userRole === 'admin') {
      await syncAuthUsers(businessKey, usuariosParaAuth, true);
    } else if (identity.role === 'business') {
      const usuarioPropio = usuariosParaAuth.filter((u) => String(u.id) === String(identity.userId));
      if (usuarioPropio.length === 1) await syncAuthUsers(businessKey, usuarioPropio, false);
    }

    if (maxVentaId > lastId) {
      await run('INSERT OR REPLACE INTO config_sistema (clave, valor) VALUES (?, ?)', [lastKey, String(maxVentaId)]);
    }
    if (maxAuditId > lastAuditId) {
      await run('INSERT OR REPLACE INTO config_sistema (clave, valor) VALUES (?, ?)', [lastAuditKey, String(maxAuditId)]);
    }

    // solo se descartan las colas que se subieron tal cual (si hubo otra edición, el token cambia)
    for (const pendiente of pendientes) {
      await run(
        'DELETE FROM sync_ventas_pendientes WHERE venta_id = ? AND negocio_id = ? AND accion = ? AND actualizado_en IS ?',
        [pendiente.venta_id, negocio.id, pendiente.accion, pendiente.actualizado_en]
      );
    }
    return writes.length;
  }

  async function syncNow(motivo = 'auto', opciones = {}) {
    if (!state.configured) loadConfig();
    if (!state.configured) {
      return Object.assign({ success: false, error: 'Firebase no está configurado' }, status());
    }
    if (state.syncing) return Object.assign({ success: false, busy: true }, status());

    state.syncing = true;
    const version = changeVersion;
    const versionCompleta = fullSyncVersion;
    const sincronizacionCompleta = !!opciones.full || versionCompleta > syncedFullSyncVersion;
    try {
      if (stopped) return Object.assign({ success: false, detenido: true }, status());
      const esRoot = (identity && identity.role === 'root') || legacyBootstrapAllowed;
      if (!identity && !legacyBootstrapAllowed) {
        return Object.assign({ success: false, authRequired: true, error: 'Inicia sesión para sincronizar.' }, status());
      }
      if (esRoot) await asegurarEsquemaNube();
      const negocios = esRoot
        ? await all('SELECT * FROM negocios ORDER BY id')
        : await all('SELECT * FROM negocios WHERE codigo = ? ORDER BY id', [identity.businessKey]);
      if (!esRoot && negocios.length !== 1) throw new Error('El negocio de la sesión no está disponible en este equipo.');
      let total = 0;
      for (const negocio of negocios) {
        // Se detiene entre negocios para no subir un estado a medias cuando
        // hay una restauración o un borrado en curso.
        if (stopped) return Object.assign({ success: false, detenido: true }, status());
        total += await syncBusiness(negocio, sincronizacionCompleta);
      }
      if (esRoot) {
        total += await syncSystem();
        total += 1;
        await commit([docWrite('sistema/estado', {
          actualizado_en: new Date().toISOString(),
          negocios: negocios.length,
          ultima_sync: new Date().toISOString(),
          motivo
        })]);
      }

      state.lastSync = new Date().toISOString();
      state.lastError = null;
      state.lastCount = total;
      state.online = true;
      fallosSeguidos = 0;
      proximoReintento = 0;
      if (sincronizacionCompleta) syncedFullSyncVersion = versionCompleta;
      dirty = changeVersion !== version;
      if (dirty && !debounceTimer) {
        debounceTimer = setTimeout(() => {
          debounceTimer = null;
          syncNow('auto').catch(() => {});
        }, SYNC_DEBOUNCE_URGENT);
      }
      await run("INSERT OR REPLACE INTO config_sistema (clave, valor) VALUES ('fb_last_sync', ?)", [state.lastSync]);
      await run("INSERT OR REPLACE INTO config_sistema (clave, valor) VALUES ('fb_last_error', '')");
      return Object.assign({ success: true, documentos: total }, status());
    } catch (e) {
      state.lastError = e.message;
      state.online = false;
      dirty = true;
      fallosSeguidos++;
      proximoReintento = Date.now() + Math.min(5 * 60000, RETRY_INTERVAL * Math.pow(2, Math.min(fallosSeguidos, 6)));
      try {
        await run("INSERT OR REPLACE INTO config_sistema (clave, valor) VALUES ('fb_last_error', ?)", [e.message]);
      } catch (_) {}
      return Object.assign({ success: false, error: e.message }, status());
    } finally {
      state.syncing = false;
    }
  }

  function status() {
    return {
      configured: state.configured,
      projectId: cfg ? cfg.projectId : null,
      syncing: state.syncing,
      online: state.online,
      identity: state.identity ? { ...state.identity } : null,
      lastSync: state.lastSync,
      lastError: state.lastError,
      lastCount: state.lastCount,
      pending: dirty
    };
  }

  function notifyChange(options) {
    if (stopped || !state.configured) return;
    if (initialTimer) { clearTimeout(initialTimer); initialTimer = null; }
    const urgente = options === true || (options && options.urgent);
    if (options && options.full) fullSyncVersion++;
    dirty = true;
    if (!identity) return;
    changeVersion++;
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      syncNow('auto').catch(() => {});
    }, urgente ? SYNC_DEBOUNCE_URGENT : SYNC_DEBOUNCE);
  }

  async function initState() {
    try {
      const last = await get("SELECT valor FROM config_sistema WHERE clave = 'fb_last_sync'");
      if (last && last.valor) state.lastSync = last.valor;
      const err = await get("SELECT valor FROM config_sistema WHERE clave = 'fb_last_error'");
      if (err && err.valor) state.lastError = err.valor;
    } catch (_) {}
  }

  function start() {
    stopped = false;
    loadConfig();
    initState().catch(() => {});
    if (!state.configured) return;

    retryTimer = setInterval(() => {
      if (stopped || !identity) return;
      if (state.syncing) return;
      if (Date.now() < proximoReintento) return;
      if (!dirty && state.online) return;
      syncNow('auto').catch(() => {});
    }, RETRY_INTERVAL);
  }

  function stop() {
    stopped = true;
    if (debounceTimer) { clearTimeout(debounceTimer); debounceTimer = null; }
    if (retryTimer) { clearInterval(retryTimer); retryTimer = null; }
    if (initialTimer) { clearTimeout(initialTimer); initialTimer = null; }
  }

  return { loadConfig, start, stop, status, syncNow, notifyChange, listBusinesses, fetchBusinessData, fetchSystemData, buscarCandidatos, authenticateUser, clearIdentity, bootstrapRootCredentials, migrateLegacyTenantAuthData, esConfigSincronizable, verificarLicencia, eliminarNegocio };
}

module.exports = { createFirebaseSync };
