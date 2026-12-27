const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const pkg = require('./package.json');
const { firmarManifiesto } = require('./firma-actualizaciones');

const dist = path.join(__dirname, 'dist');
const salida = path.join(dist, 'actualizaciones');
const nombre = 'LicorPOS-Setup-' + pkg.version + '.exe';
const instalador = path.join(dist, nombre);

if (!fs.existsSync(instalador)) {
  console.error('\nNo se encontró el instalador: ' + instalador);
  console.error('Ejecuta primero: npm run dist\n');
  process.exit(1);
}

const hash = crypto.createHash('sha256').update(fs.readFileSync(instalador)).digest('hex');
const size = fs.statSync(instalador).size;
const notas = process.argv.slice(2).join(' ').trim();

function compararVersiones(a, b) {
  const parse = (v) => String(v || '').trim().replace(/^v/i, '').split('-')[0].split('.').map((x) => parseInt(x, 10) || 0);
  const A = parse(a);
  const B = parse(b);
  for (let i = 0; i < Math.max(A.length, B.length); i++) {
    const x = A[i] || 0;
    const y = B[i] || 0;
    if (x !== y) return x > y ? 1 : -1;
  }
  return 0;
}

const rutaManifiesto = path.join(salida, 'latest.json');
try {
  const previo = JSON.parse(fs.readFileSync(rutaManifiesto, 'utf8'));
  if (compararVersiones(pkg.version, previo.version) <= 0) {
    console.error('\nLa versión publicada (' + previo.version + ') es igual o mayor que la actual (' + pkg.version + ').');
    console.error('Sube "version" en package.json antes de publicar una actualización.\n');
    process.exit(1);
  }
} catch (_) {}

const manifiesto = {
  version: pkg.version,
  file: nombre,
  size,
  sha256: hash,
  release: new Date().toISOString(),
  notes: notas,
  required: true
};

const rutaPrivada = process.env.LICORPOS_UPDATE_KEY || path.join(__dirname, 'build', 'update-private-key.pem');
let privada;
try {
  privada = fs.readFileSync(rutaPrivada, 'utf8');
} catch (_) {
  console.error('\nNo se encontró la clave privada para firmar: ' + rutaPrivada);
  console.error('Genera las claves con npm run claves:actualizacion o define LICORPOS_UPDATE_KEY.\n');
  process.exit(1);
}
try {
  manifiesto.signature = firmarManifiesto(manifiesto, privada);
} catch (e) {
  console.error('\nNo se pudo firmar el manifiesto: ' + e.message + '\n');
  process.exit(1);
}

fs.mkdirSync(salida, { recursive: true });

// Primero el instalador y solo al final el manifiesto: si la copia falla,
// nunca queda un latest.json publicado apuntando a un .exe inexistente.
const destinoExe = path.join(salida, nombre);
try { fs.unlinkSync(destinoExe); } catch (_) {}
try {
  fs.linkSync(instalador, destinoExe);
} catch (_) {
  fs.copyFileSync(instalador, destinoExe);
}

fs.writeFileSync(rutaManifiesto, JSON.stringify(manifiesto, null, 2) + '\n', 'utf8');

console.log('\nCarpeta lista para publicar: ' + salida);
console.log('  latest.json');
console.log('  ' + nombre + ' (' + (size / (1024 * 1024)).toFixed(1) + ' MB)');
console.log('  SHA-256: ' + hash);
console.log('\nSube esos dos archivos juntos a la misma dirección o carpeta configurada en ROOT > Actualizaciones.\n');
