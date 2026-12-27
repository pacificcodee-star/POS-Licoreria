const fs = require('fs');
const path = require('path');
const { firmarManifiesto } = require('./firma-actualizaciones');

const entrada = process.argv[2];
if (!entrada) {
  console.error('Uso: node firmar-manifiesto.js <ruta/latest.json> [ruta/clave-privada.pem]');
  process.exit(1);
}

const rutaPrivada = process.argv[3] || path.join(__dirname, 'build', 'update-private-key.pem');

try {
  const datos = JSON.parse(fs.readFileSync(entrada, 'utf8').replace(/^\uFEFF/, ''));
  const privada = fs.readFileSync(rutaPrivada, 'utf8');
  datos.signature = firmarManifiesto(datos, privada);
  fs.writeFileSync(entrada, JSON.stringify(datos, null, 2) + '\n', 'utf8');
  console.log('Manifiesto firmado correctamente:', entrada);
} catch (e) {
  console.error('No se pudo firmar el manifiesto:', e.message);
  process.exit(1);
}
