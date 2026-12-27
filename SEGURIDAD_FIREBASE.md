# Plan de cierre de seguridad de Firebase y multiempresa

## Estado del código

La rama `security/fix-sucursales-permissions` ya contiene la migración principal del cliente y backend:

- `functions/authenticateUser`: valida usuario/contraseña en Cloud Functions, comprueba estado/licencia y emite custom tokens con claims ROOT o de un único negocio.
- `functions/syncTenantAuthUsers`: sincroniza hashes de login en `auth_users`; solo ROOT o el administrador del mismo negocio puede ejecutarlo.
- `functions/migrateLegacyTenantAuthData`: solo ROOT puede copiar los hashes antiguos a `auth_users` y retirar `password_hash` de los documentos antiguos.
- Electron intercambia el custom token por un ID token, mantiene el refresh token en memoria, limpia la identidad al cerrar sesión y no sincroniza antes de autenticarse.
- ROOT sincroniza el sistema y los negocios; un usuario de negocio solo sincroniza su `businessKey`.
- Los hashes de login no se publican en los documentos `usuarios`; se guardan en `auth_users`, que las reglas Firestore no permiten leer desde el cliente.
- Se conserva `firestore.legacy.rules` para documentar las reglas anteriores. El archivo que se desplegará cuando se autorice la migración es `firestore.rules`.

**El código está preparado, pero la producción todavía no está migrada ni desplegada.** Cambiar las reglas remotas antes de actualizar las instalaciones puede interrumpir la sincronización de los clientes antiguos.

## Pruebas

- CI valida sintaxis y pruebas unitarias.
- El segundo job ejecuta pruebas de aislamiento con Firestore Emulator: A no accede a B, los negocios no acceden al sistema global ni a `auth_users`, las licencias quedan limitadas al negocio y ROOT conserva el acceso global.
- La CI no sustituye una prueba piloto con datos reales anonimizados ni confirma que las funciones ya estén desplegadas en Firebase.

## Despliegue seguro en el proyecto `licorpos-261102-9187`

1. Crear una copia de seguridad de Firestore y de las bases SQLite de las instalaciones.
2. En GitHub, crear el secreto de repositorio `FIREBASE_SERVICE_ACCOUNT` con el JSON de una cuenta de servicio dedicada. No subir el JSON al repositorio ni pegarlo en el chat. La cuenta necesita permisos para desplegar Cloud Functions y administrar Firestore.
3. Ejecutar manualmente el workflow **Firebase Deploy** con `deploy_functions=true` y `deploy_rules=false`. Esto despliega las funciones manteniendo las reglas remotas anteriores durante la preparación.
4. Actualizar todas las instalaciones que deban seguir sincronizando a la nueva versión. Las versiones antiguas dependen del UID compartido y no deben permanecer en uso cuando se retiren las reglas anteriores.
5. En una ventana de migración controlada, desde la instalación ROOT existente y confiable, iniciar sesión con la versión nueva. Si falta el hash ROOT remoto, el cliente publica únicamente esa credencial mediante la sesión compartida legacy; después autentica con custom token. El inicio ROOT ejecuta la migración de hashes de todos los negocios mediante Admin SDK.
6. Confirmar en Firestore que existe `negocios/{businessKey}/auth_users` para cada negocio y que los documentos de `usuarios` ya no contienen `password_hash`. Comprobar también que ROOT puede autenticarse y que cada usuario de negocio puede iniciar sesión. Durante esta ventana, las nuevas sesiones pueden autenticarse, pero la sincronización directa seguirá bloqueada por las reglas antiguas.
7. Ejecutar pruebas piloto con ROOT y al menos dos negocios, incluida sincronización, restauración y modo sin conexión.
8. Solo después, ejecutar **Firebase Deploy** con `deploy_rules=true` y escribir exactamente `MIGRATED_ALL_CLIENTS` en la confirmación. Esto publica las reglas tenant-aware con denegación por defecto y restablece la sincronización con tokens por negocio.
9. Verificar las operaciones en producción y después deshabilitar/rotar la cuenta Firebase compartida antigua y sus credenciales.

El workflow bloquea el despliegue de reglas salvo confirmación explícita. No se debe omitir ese control.

## Limitación que se conserva por compatibilidad

Los campos `password_maestra_hash` y `password_maestra_visible` permanecen en los documentos de usuarios/sucursales del mismo negocio porque los flujos actuales de autorización de clave maestra todavía dependen de ellos. Las reglas nuevas sí impiden que otro negocio los lea, pero aún deben migrarse a verificación backend para evitar que otros usuarios del mismo negocio accedan a esos hashes. No se afirma que esa parte esté resuelta.

## Cambios de seguridad anteriores

- Validación de permisos antes de devolver metadatos de sucursales.
- Migración de secretos locales `enc:v1:` a `enc:v2:` con verificación de descifrado.
- Invalidación de tokens de sincronización cuando cambian las credenciales.
- Separación de hashes de login de los perfiles de usuarios.
