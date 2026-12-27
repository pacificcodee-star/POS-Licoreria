# Plan de cierre de seguridad de Firebase y multiempresa

## Estado actual: pendiente crítico antes de producción

La aplicación usa una cuenta de Firebase Authentication compartida para sincronizar. Las reglas actuales de Firestore autorizan a un único UID fijo y, por tanto, cualquier instalación que consiga esa sesión puede leer y escribir todas las empresas. Los filtros por `negocio_id` de SQLite protegen las operaciones locales, pero no constituyen una frontera de seguridad en Firestore.

**No se debe cambiar solamente `firestore.rules`**: el cliente actual sincroniza varias empresas con el mismo token y no emite claims de tenant. Una regla tenant-aware bloquearía al cliente actual y dejaría la sincronización rota. Tampoco se debe conservar el UID fijo como excepción de compatibilidad: eso mantendría abierta la exposición.

## Avance de implementación en esta rama

- Se añadió `functions/authenticateUser`, callable en `us-central1`, que valida credenciales bcrypt en el backend, aplica límite básico de intentos, verifica estado/licencia y emite Firebase custom tokens con claims ROOT o de un único negocio.
- Se añadió `functions/auth-core.js` con helpers aislados y pruebas unitarias.
- Se añadió `firestore.tenant.rules` como propuesta de reglas con denegación por defecto. **No está activada en `firebase.json` ni desplegada** porque el cliente Electron todavía debe migrarse a los custom tokens y separar las operaciones ROOT de las de negocio.
- La sincronización de ROOT ahora incluye el hash bcrypt en los documentos ROOT para que el backend pueda autenticarlo; esa colección debe quedar restringida exclusivamente a ROOT al activar las nuevas reglas.

Este avance prepara la capa backend, pero todavía no completa la migración del cliente ni demuestra aislamiento en producción.

## Arquitectura necesaria

1. Autenticar al usuario real (ROOT o usuario de negocio) en un backend confiable. El backend valida credenciales contra los hashes almacenados; nunca debe confiar en un `negocioId`, rol o claim enviado libremente por el renderer.
2. Emitir un Firebase custom token desde Admin SDK con claims mínimos:
   - ROOT: `role: "root"`.
   - Usuario de negocio: `role: "business"`, `businessKey` y, si aplica, `sucursalId`.
3. Intercambiar el custom token por un ID token de Firebase Authentication y usarlo para Firestore. El token de un negocio no debe poder consultar otras empresas.
4. Cambiar el sincronizador para que:
   - ROOT pueda sincronizar y administrar el conjunto de negocios autorizado.
   - Un usuario de negocio sincronice exclusivamente su `businessKey`.
   - Las operaciones de sistema (usuarios ROOT, membresías y configuración global) sean exclusivas de ROOT.
   - Las licencias solo puedan consultarse dentro del alcance autorizado; su escritura queda reservada a ROOT/backend.
5. Aplicar reglas Firestore con denegación por defecto y pruebas de emulador que demuestren:
   - Negocio A no puede leer ni escribir datos de B.
   - Un usuario de negocio no puede leer `sistema/principal`.
   - ROOT sí puede realizar operaciones globales.
   - Una sesión sin claims válidos no puede leer ni escribir.
6. Desplegar primero el backend y reglas en un proyecto de pruebas, migrar cuentas y validar sincronización bidireccional, restauración y modo sin conexión.
7. Solo después migrar producción, revocar la cuenta compartida, rotar sus credenciales y retirar el UID fijo.

## Requisitos externos para completar el despliegue

El repositorio ya apunta al proyecto Firebase `licorpos-261102-9187` mediante `.firebaserc`. Esto solo fija el destino de los comandos de Firebase CLI; no despliega funciones ni reglas, no configura credenciales y no modifica los datos remotos.


- Acceso de administración al proyecto para desplegar Cloud Functions y reglas.
- Habilitar Firebase Authentication y el proveedor de correo/contraseña.
- Backend con Admin SDK y credenciales administradas por Google (no subir service-account JSON al repositorio ni al instalador). La función callable está preparada en `functions/`, pero falta desplegarla y conectarla desde Electron.
- Copia verificada de Firestore y de las bases SQLite de cada instalación antes de migrar.

No se necesitan ni se deben pegar claves privadas, contraseñas de Firebase o JSON de service account en GitHub o en este chat.

## Otras comprobaciones de seguridad

- La migración de secretos locales convierte registros `enc:v1:` a `enc:v2:`, verifica lectura y descifrado posterior, y falla si deja registros antiguos sin migrar.
- No retirar todavía el descifrado legacy: puede ser necesario para instalaciones antiguas y respaldos. Primero debe completarse una migración real en copias verificadas y comprobar restauraciones.
- Mantener los respaldos cifrados, probar restauración en una base aislada y comprobar conteos antes de sustituir la base activa.
- Mantener firma Ed25519 y SHA-256 de actualizaciones; la clave privada de firma debe permanecer fuera del repositorio.
- Los instaladores Windows aún necesitan firma de código para reducir advertencias de SmartScreen.
- La validación de CI no sustituye pruebas de integración con Firebase Emulator ni pruebas de restauración con datos reales anonimizados.

## Cambios de esta rama

- Se valida autorización antes de devolver metadatos de sucursales.
- La migración de credenciales legacy ahora verifica cada escritura y exige que no queden valores `enc:v1:` en las columnas migradas.
- El sincronizador invalida ID/refresh tokens cuando cambia el API key, proyecto, correo o contraseña de sincronización.
- Se añadió una prueba automatizada para la rotación de credenciales del sincronizador.

Este documento describe un bloqueo de arquitectura, no afirma que el aislamiento multiempresa de Firestore ya esté implementado.
