// Copies the freshly built mfoc-hardnested CLI binary into resources/bin
// before packaging, so electron-builder bundles the right platform binary.
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..', '..');
const isWin = process.platform === 'win32';
const binName = isWin ? 'mfoc-hardnested.exe' : 'mfoc-hardnested';

const candidates = [
  path.join(root, 'src', binName),
  path.join(root, 'gui', 'resources', 'bin', binName),
];

const destDir = path.join(__dirname, '..', 'resources', 'bin');
const dest = path.join(destDir, binName);

fs.mkdirSync(destDir, { recursive: true });

const found = candidates.find((p) => fs.existsSync(p));
if (!found) {
  console.error('\n[copy-binary] No se encontró el binario mfoc-hardnested.');
  console.error('[copy-binary] Compílalo primero:  autoreconf -vis && ./configure && make');
  console.error('[copy-binary] Buscado en:\n  - ' + candidates.join('\n  - ') + '\n');
  process.exit(1);
}

if (path.resolve(found) !== path.resolve(dest)) {
  fs.copyFileSync(found, dest);
}
fs.chmodSync(dest, 0o755);
console.log('[copy-binary] Binario listo en', dest);
