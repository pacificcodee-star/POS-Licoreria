# LicorPOS

Sistema de punto de venta y control de licencias para licorerías. Aplicación de escritorio **Electron** con base de datos local **SQLite** (funciona sin internet), sincronización opcional con **Firebase/Firestore**, respaldos locales y actualizaciones remotas verificadas con SHA-256.

## Requisitos

- Node.js 18+ (recomendado 20)
- Windows 10/11 (x64)

## Desarrollo

```bash
npm install
npm start
```

## Compilación

```bash
npm run pack     # carpeta desempaquetada (electron-builder --dir)
npm run dist     # instalador NSIS
npm run publicar # compila y publica (ver publicar.js)
```

Al generar el instalador con SQLite conviene ejecutar antes `npm rebuild sqlite3` si cambió la versión de Electron o la arquitectura.

## Validación de sintaxis y pruebas

```bash
npm run check   # valida la sintaxis de todos los JS
npm test        # ejecuta las pruebas (node:test)
```

## Firma de actualizaciones

El manifiesto `latest.json` puede firmarse con Ed25519. Si incluye `signature`, la app **rechaza** cualquier manifiesto alterado aunque el servidor esté comprometido.

1. Genera las claves una sola vez:

   ```bash
   npm run claves:actualizacion
   ```

   - `build/update-private-key.pem`: clave **privada**. Guárdala en un lugar seguro y nunca la compartas (está en `.gitignore`).
   - `update-public-key.pem`: clave pública que se empaqueta con la app.

2. Antes de publicar un `latest.json`, fírmalo:

   ```bash
   npm run firmar:manifiesto -- C:\ruta\a\latest.json
   ```

El instalador sigue verificándose además por SHA-256 antes de ejecutarse.

## Configuración de Firebase sin recompilar

La app carga `firebase-config.json` empaquetado, pero puede sobrescribirse en tiempo de ejecución (útil para rotar credenciales sin recompilar):

1. Archivo del usuario (se mergea sobre el empaquetado):

   ```text
   %APPDATA%\LicorPOS\firebase-config.json
   ```

2. Variables de entorno (máxima prioridad):

   ```text
   LICORPOS_FIREBASE_API_KEY
   LICORPOS_FIREBASE_PROJECT_ID
   LICORPOS_FIREBASE_AUTH_DOMAIN
   LICORPOS_FIREBASE_DATABASE_ID
   LICORPOS_FIREBASE_SYNC_EMAIL
   LICORPOS_FIREBASE_SYNC_PASSWORD
   ```

Orden de prioridad: empaquetado < archivo del usuario < variables de entorno.

## Integración continua

`.github/workflows/ci.yml` ejecuta `npm run check` y `npm test` en cada push/PR.

## Estructura

| Archivo | Descripción |
| --- | --- |
| `main.js` | Proceso principal: SQLite, IPC, licencias, respaldos, reportes. |
| `preload.js` | Puente seguro (`contextBridge`) expuesto a la interfaz. |
| `app.html` / `app.js` | Interfaz del negocio (POS, inventario, caja, reportes). |
| `root.html` / `root.js` | Panel ROOT (negocios, licencias, nube, actualizaciones). |
| `login.html` / `login.js` | Inicio de sesión. |
| `firebase-sync.js` | Sincronización con Firestore. |
| `actualizaciones.js` | Auto-actualización con verificación SHA-256. |
| `credenciales.js` | Cifrado AES-256-GCM de contraseñas recuperables. |
| `seguridad-respaldos.js` | Cifrado AES-256-GCM con `scrypt` para los respaldos `.db`. |
| `firebase-config.json` | Configuración de Firebase. |

## Respaldos cifrados

Desde el panel ROOT (Copias de Seguridad) se puede definir una **contraseña de respaldo**.

- Los respaldos nuevos se cifran con **AES-256-GCM** y clave derivada con **scrypt** (`N=16384, r=8, p=1`).
- El archivo conserva la extensión `.db` pero empieza con la cabecera mágica `LICORPOS-ENC-v1\0`; así el resto del flujo (subida a Drive, limpieza, listados) sigue funcionando.
- Los respaldos antiguos en texto plano siguen siendo compatibles: se detectan por ausencia de la cabecera y se restauran sin contraseña.
- Al restaurar un respaldo cifrado, la app pide la contraseña en un modal (no se usa `window.prompt`, que Electron no soporta).
- La contraseña se guarda de forma segura con **`safeStorage` (DPAPI)** en `config_sistema` (`backup_password_enc`); si no está disponible se usa el cifrado reversible de `credenciales.js`.
- Las claves `backup_password*` se **excluyen** de los respaldos de negocio y de sistema para no filtrar material atado a la máquina.
- Si el cifrado está activo pero la contraseña no puede recuperarse en el equipo, el respaldo **falla** en lugar de generarse en texto plano.

## Seguridad (importante)

- La app corre con `contextIsolation: true` y `nodeIntegration: false`.
- Las contraseñas se guardan con **bcrypt**; las versiones recuperables usan AES-256-GCM.
- El login aplica **bloqueo temporal** tras varios intentos fallidos (5 fallos -> 2 minutos).
- El manifiesto de actualizaciones admite **firma Ed25519** (ver sección anterior).
- Los respaldos pueden **cifrarse con contraseña** desde el panel ROOT (ver sección de respaldos).
- `firebase-config.json` contiene credenciales de sincronización: **no debe publicarse** en repositorios ni compartirse. Idealmente, moverlas a un backend o activar App Check.
- Los instaladores no están firmados con certificado de código; Windows SmartScreen puede mostrar advertencias.

## Pendientes conocidos (con pasos)

- **Instalador firmado (code signing):** adquirir certificado OV/EV y configurar `win.certificateFile`/`CSC_LINK` en electron-builder; luego `npm run dist`.
- **Modularización:** extraer de `main.js` los dominios (ventas, inventario, caja, respaldos) a `src/`, apoyándose en `npm test` como red de seguridad.
- **Facturación electrónica (CFDI/SAT):** requiere PAC y CSD; integrar el timbrado vía API del PAC.
- **Firebase / App Check:** mover credenciales a un backend y activar App Check en la consola de Firebase.
- **Reglas Firestore:** sustituir el UID fijo por reglas por colección/claims cuando exista backend.
## Seguridad Firebase multiempresa

Antes de habilitar Firebase en producción, revisa [`SEGURIDAD_FIREBASE.md`](./SEGURIDAD_FIREBASE.md). La sincronización actual usa una identidad compartida y las reglas vigentes no aíslan empresas; no cambies las reglas por separado porque bloquearías el sincronizador actual. El aislamiento requiere autenticación por usuario, claims emitidos por backend y sincronización limitada al tenant autorizado.
