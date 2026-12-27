const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const RUTA_PRIVADA = path.join(__dirname, 'build', 'update-private-key.pem');
const RUTA_PUBLICA = path.join(__dirname, 'update-public-key.pem');

if (fs.existsSync(RUTA_PRIVADA)) {
  console.error('Ya existe una clave privada en', RUTA_PRIVADA);
  console.error('Bórrala solo si estás seguro de que quieres invalidar las firmas anteriores.');
  process.exit(1);
}

const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');

fs.mkdirSync(path.dirname(RUTA_PRIVADA), { recursive: true });
fs.writeFileSync(RUTA_PRIVADA, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
fs.writeFileSync(RUTA_PUBLICA, publicKey.export({ type: 'spki', format: 'pem' }), 'utf8');

console.log('Claves generadas:');
console.log('  Privada (NO compartir, respáldala):', RUTA_PRIVADA);
console.log('  Pública (se empaqueta con la app):', RUTA_PUBLICA);
console.log('\nFirma cada latest.json antes de publicarlo:');
console.log('  npm run firmar:manifiesto -- ruta\\a\\latest.json');
