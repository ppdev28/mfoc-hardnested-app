'use strict';

const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { spawn, spawnSync } = require('child_process');

let mainWindow = null;
let child = null; // running mfoc-hardnested process

// ---------------------------------------------------------------------------
// Locate the mfoc-hardnested CLI binary.
// ---------------------------------------------------------------------------
function binaryName() {
  return process.platform === 'win32' ? 'mfoc-hardnested.exe' : 'mfoc-hardnested';
}

function findBinary() {
  const name = binaryName();
  const candidates = [];

  if (app.isPackaged) {
    candidates.push(path.join(process.resourcesPath, 'bin', name));
  } else {
    candidates.push(path.join(__dirname, 'resources', 'bin', name));
    candidates.push(path.join(__dirname, '..', 'src', name));
  }
  // System install fallbacks.
  candidates.push('/usr/bin/' + name);
  candidates.push('/usr/local/bin/' + name);

  for (const c of candidates) {
    try {
      if (fs.existsSync(c)) return c;
    } catch (_) { /* ignore */ }
  }

  // Last resort: rely on PATH.
  const which = spawnSync(process.platform === 'win32' ? 'where' : 'which', [name], { encoding: 'utf8' });
  if (which.status === 0) {
    const resolved = which.stdout.split(/\r?\n/)[0].trim();
    if (resolved) return resolved;
  }
  return null;
}

function bundledKeysPath() {
  const candidates = app.isPackaged
    ? [path.join(process.resourcesPath, 'keys', 'mct-std-keys.dic')]
    : [path.join(__dirname, 'resources', 'keys', 'mct-std-keys.dic')];
  for (const c of candidates) {
    try { if (fs.existsSync(c)) return c; } catch (_) { /* ignore */ }
  }
  return null;
}

function userKeysPath() {
  return path.join(app.getPath('userData'), 'known-keys.dic');
}

function parseKeys(text) {
  const out = [];
  const seen = new Set();
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const m = line.match(/\b[0-9A-Fa-f]{12}\b/);
    if (m) {
      const k = m[0].toUpperCase();
      if (!seen.has(k)) { seen.add(k); out.push(k); }
    }
  }
  return out;
}

function readEffectiveKeys() {
  // User-edited list wins; otherwise the bundled dictionary.
  try {
    const up = userKeysPath();
    if (fs.existsSync(up)) {
      return { source: 'user', text: fs.readFileSync(up, 'utf8') };
    }
  } catch (_) { /* ignore */ }
  const bp = bundledKeysPath();
  if (bp) {
    try { return { source: 'bundled', text: fs.readFileSync(bp, 'utf8') }; } catch (_) { /* ignore */ }
  }
  return { source: 'none', text: '' };
}

function defaultDumpPath() {
  const dir = path.join(app.getPath('documents'), 'mfoc-dumps');
  try { fs.mkdirSync(dir, { recursive: true }); } catch (_) { /* ignore */ }
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  return path.join(dir, `card-${stamp}.mfd`);
}

// ---------------------------------------------------------------------------
// Window
// ---------------------------------------------------------------------------
function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1040,
    height: 760,
    minWidth: 820,
    minHeight: 600,
    backgroundColor: '#0d1117',
    title: 'MFOC Hardnested GUI',
    icon: path.join(__dirname, 'build', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  mainWindow.setMenuBarVisibility(false);
  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  mainWindow.on('closed', () => {
    mainWindow = null;
    if (child) { try { child.kill('SIGTERM'); } catch (_) {} }
  });
}

app.whenReady().then(() => {
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

// ---------------------------------------------------------------------------
// IPC
// ---------------------------------------------------------------------------
ipcMain.handle('get-status', () => {
  const bin = findBinary();
  let version = null;
  if (bin) {
    try {
      const r = spawnSync(bin, ['-h'], { encoding: 'utf8', timeout: 5000 });
      const out = (r.stdout || '') + (r.stderr || '');
      const m = out.match(/version\s+([0-9][\w.\-]*)/i);
      if (m) version = m[1];
    } catch (_) { /* ignore */ }
  }
  return {
    binary: bin,
    binaryFound: !!bin,
    version,
    platform: process.platform,
    arch: process.arch,
    defaultOutput: defaultDumpPath(),
  };
});

ipcMain.handle('get-known-keys', () => {
  const eff = readEffectiveKeys();
  const keys = parseKeys(eff.text);
  return { text: eff.text, source: eff.source, count: keys.length };
});

ipcMain.handle('save-known-keys', (_e, text) => {
  const keys = parseKeys(text);
  try {
    fs.mkdirSync(app.getPath('userData'), { recursive: true });
    fs.writeFileSync(userKeysPath(), text, 'utf8');
  } catch (err) {
    return { error: err.message };
  }
  return { ok: true, count: keys.length };
});

ipcMain.handle('reset-known-keys', () => {
  try { fs.rmSync(userKeysPath(), { force: true }); } catch (_) { /* ignore */ }
  const bp = bundledKeysPath();
  let text = '';
  if (bp) { try { text = fs.readFileSync(bp, 'utf8'); } catch (_) {} }
  return { text, source: 'bundled', count: parseKeys(text).length };
});

ipcMain.handle('import-keys-file', async () => {
  const res = await dialog.showOpenDialog(mainWindow, {
    title: 'Importar diccionario de claves',
    properties: ['openFile'],
    filters: [
      { name: 'Diccionarios de claves', extensions: ['dic', 'keys', 'txt'] },
      { name: 'Todos', extensions: ['*'] },
    ],
  });
  if (res.canceled || !res.filePaths.length) return null;
  try {
    const text = fs.readFileSync(res.filePaths[0], 'utf8');
    return { file: res.filePaths[0], text, count: parseKeys(text).length };
  } catch (err) {
    return { error: err.message };
  }
});

ipcMain.handle('pick-keys-file', async () => {
  const res = await dialog.showOpenDialog(mainWindow, {
    title: 'Selecciona un archivo de claves',
    properties: ['openFile'],
    filters: [
      { name: 'Archivos de claves', extensions: ['txt', 'dic', 'keys'] },
      { name: 'Todos', extensions: ['*'] },
    ],
  });
  if (res.canceled || !res.filePaths.length) return null;
  const file = res.filePaths[0];
  let keyCount = 0;
  try {
    const content = fs.readFileSync(file, 'utf8');
    const matches = content.match(/\b[0-9A-Fa-f]{12}\b/g);
    keyCount = matches ? matches.length : 0;
  } catch (_) { /* ignore */ }
  return { file, keyCount };
});

ipcMain.handle('pick-output-file', async (_e, suggested) => {
  const res = await dialog.showSaveDialog(mainWindow, {
    title: 'Guardar volcado de la tarjeta',
    defaultPath: suggested || defaultDumpPath(),
    filters: [{ name: 'MIFARE dump', extensions: ['mfd'] }],
  });
  if (res.canceled || !res.filePath) return null;
  return res.filePath;
});

ipcMain.handle('open-path', async (_e, target) => {
  if (!target) return;
  try {
    const stat = fs.statSync(target);
    if (stat.isDirectory()) shell.openPath(target);
    else shell.showItemInFolder(target);
  } catch (_) {
    shell.openPath(path.dirname(target));
  }
});

ipcMain.handle('save-log', async (_e, text) => {
  const res = await dialog.showSaveDialog(mainWindow, {
    title: 'Guardar registro',
    defaultPath: path.join(app.getPath('documents'), 'mfoc-log.txt'),
    filters: [{ name: 'Texto', extensions: ['txt', 'log'] }],
  });
  if (res.canceled || !res.filePath) return null;
  fs.writeFileSync(res.filePath, text, 'utf8');
  return res.filePath;
});

ipcMain.handle('run-attack', (_e, opts) => {
  if (child) return { error: 'Ya hay un ataque en curso.' };

  const bin = findBinary();
  if (!bin) return { error: 'No se encontró el binario mfoc-hardnested.' };

  const args = [];
  if (opts.skipDefault) args.push('-C');
  if (opts.force) args.push('-F');
  if (opts.lowMemory) args.push('-Z');
  if (opts.probes) args.push('-P', String(opts.probes));
  if (opts.tolerance) args.push('-T', String(opts.tolerance));
  if (opts.extraKey && /^[0-9A-Fa-f]{12}$/.test(opts.extraKey.trim())) {
    args.push('-k', opts.extraKey.trim().toLowerCase());
  }
  if (opts.keysFile) args.push('-f', opts.keysFile);

  // Inline known-keys dictionary (MCT-style check): persist to a temp file.
  if (Array.isArray(opts.knownKeys) && opts.knownKeys.length) {
    try {
      const tmp = path.join(app.getPath('userData'), 'known-keys-run.dic');
      fs.mkdirSync(app.getPath('userData'), { recursive: true });
      fs.writeFileSync(tmp, opts.knownKeys.join('\n') + '\n', 'utf8');
      args.push('-f', tmp);
    } catch (_) { /* ignore */ }
  }

  const output = opts.output || defaultDumpPath();
  args.push('-O', output);

  const quoted = [bin, ...args].map((a) => (/\s/.test(a) ? `"${a}"` : a)).join(' ');
  const cmdline = (opts.device && String(opts.device).trim())
    ? `LIBNFC_DEFAULT_DEVICE="${String(opts.device).trim()}" ${quoted}`
    : quoted;

  const childEnv = { ...process.env, LANG: 'C' };
  // Target a specific libnfc device (e.g. a remote PN532 bridged over serial).
  if (opts.device && String(opts.device).trim()) {
    childEnv.LIBNFC_DEFAULT_DEVICE = String(opts.device).trim();
  }

  try {
    child = spawn(bin, args, {
      cwd: os.homedir(),
      env: childEnv,
    });
  } catch (err) {
    child = null;
    return { error: 'No se pudo iniciar el proceso: ' + err.message };
  }

  const send = (stream, data) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('cli-output', { stream, data: data.toString() });
    }
  };

  child.stdout.on('data', (d) => send('stdout', d));
  child.stderr.on('data', (d) => send('stderr', d));

  child.on('error', (err) => {
    send('stderr', '\n[error] ' + err.message + '\n');
  });

  child.on('close', (code, signal) => {
    const finished = child;
    child = null;
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('cli-exit', { code, signal, output });
    }
    void finished;
  });

  return { ok: true, command: cmdline, output };
});

ipcMain.handle('stop-attack', () => {
  if (!child) return { ok: false };
  try {
    child.kill('SIGTERM');
    setTimeout(() => { if (child) { try { child.kill('SIGKILL'); } catch (_) {} } }, 2500);
  } catch (_) { /* ignore */ }
  return { ok: true };
});

// ---------------------------------------------------------------------------
// Card map (MCT-style "Read Tag")
// ---------------------------------------------------------------------------
function findTool(name) {
  const candidates = ['/usr/bin/' + name, '/usr/local/bin/' + name, '/bin/' + name];
  for (const c of candidates) { try { if (fs.existsSync(c)) return c; } catch (_) {} }
  const which = spawnSync(process.platform === 'win32' ? 'where' : 'which', [name], { encoding: 'utf8' });
  if (which.status === 0) { const r = which.stdout.split(/\r?\n/)[0].trim(); if (r) return r; }
  return null;
}

// Number of sectors -> trailer global block index per sector, and total bytes.
function cardLayout(sectors) {
  // 1K = 16 sectors (4 blocks each); 4K = 40 sectors (first 32 x4, last 8 x16).
  const is4k = sectors > 16;
  const totalSectors = is4k ? 40 : 16;
  const trailers = []; // { sector, trailerBlock }
  let block = 0;
  for (let s = 0; s < totalSectors; s++) {
    const n = s < 32 ? 4 : 16;
    trailers.push({ sector: s, trailerBlock: block + n - 1, blocks: n, firstBlock: block });
    block += n;
  }
  return { totalSectors, totalBytes: block * 16, trailers };
}

// Build a keys .mfd whose trailers hold the keys to try (recovered or default FF).
function buildKeyfile(sectors, recovered) {
  const { totalBytes, trailers } = cardLayout(sectors);
  const buf = Buffer.alloc(totalBytes, 0x00);
  const FF = Buffer.from('ffffffffffff', 'hex');
  const AC = Buffer.from('ff078069', 'hex'); // standard transport access bits
  for (const t of trailers) {
    const off = t.trailerBlock * 16;
    const rec = (recovered && recovered[t.sector]) || {};
    const keyA = rec.A ? Buffer.from(rec.A, 'hex') : FF;
    const keyB = rec.B ? Buffer.from(rec.B, 'hex') : FF;
    keyA.copy(buf, off, 0, 6);
    AC.copy(buf, off + 6, 0, 4);
    keyB.copy(buf, off + 10, 0, 6);
  }
  return buf;
}

function detectSectors(device) {
  // Ask nfc-list; fall back to 16 (1K).
  const tool = findTool('nfc-list');
  if (!tool) return 16;
  const env = { ...process.env, LANG: 'C' };
  if (device && String(device).trim()) env.LIBNFC_DEFAULT_DEVICE = String(device).trim();
  try {
    const r = spawnSync(tool, [], { encoding: 'utf8', timeout: 15000, env });
    const out = (r.stdout || '') + (r.stderr || '');
    if (/Mifare Classic Mini/i.test(out)) return 5;
    if (/4k/i.test(out)) return 40;
    if (/2k/i.test(out)) return 32;
    // SAK heuristic
    const m = out.match(/SAK[^:]*:\s*([0-9a-fA-F]{2})/);
    if (m) {
      const sak = parseInt(m[1], 16);
      if (sak === 0x18) return 40; // 4K
      if (sak === 0x09) return 5;  // Mini
    }
  } catch (_) { /* ignore */ }
  return 16;
}

ipcMain.handle('read-dump-file', (_e, file) => {
  try {
    const buf = fs.readFileSync(file);
    return { ok: true, dumpHex: buf.toString('hex').toUpperCase(), size: buf.length };
  } catch (err) {
    return { error: 'No se pudo leer el volcado: ' + err.message };
  }
});

ipcMain.handle('read-tag', (_e, opts) => {
  if (child) return { error: 'Hay un proceso en curso; detenlo antes de leer la tarjeta.' };
  const tool = findTool('nfc-mfclassic');
  if (!tool) return { error: 'No se encontró nfc-mfclassic (instala el paquete libnfc-bin).' };

  const device = opts && opts.device ? String(opts.device).trim() : '';
  const recovered = (opts && opts.recovered) || {};
  // Prefer the sector count already known by the UI; only probe the reader
  // (an extra open that can leave the UART "already claimed") when unknown.
  const hinted = opts && Number(opts.sectors);
  const sectors = (hinted === 5 || hinted === 16 || hinted === 32 || hinted === 40)
    ? hinted
    : detectSectors(device);
  const { totalBytes } = cardLayout(sectors);

  const tmp = app.getPath('temp');
  const dumpPath = path.join(tmp, 'mfoc-map-dump.mfd');
  const keysPath = path.join(tmp, 'mfoc-map-keys.mfd');

  try {
    fs.writeFileSync(keysPath, buildKeyfile(sectors, recovered));
    // Seed the output with a zeroed buffer of the right size.
    fs.writeFileSync(dumpPath, Buffer.alloc(totalBytes, 0x00));
  } catch (err) {
    return { error: 'No se pudo preparar la lectura: ' + err.message };
  }

  const env = { ...process.env, LANG: 'C' };
  if (device) env.LIBNFC_DEFAULT_DEVICE = device;

  const logs = [];
  // Two tolerant passes (Key A then Key B); merge non-zero blocks.
  const passes = [
    ['r', 'A', 'u', dumpPath, keysPath, 'f'],
    ['r', 'B', 'u', dumpPath, keysPath, 'f'],
  ];
  const merged = Buffer.alloc(totalBytes, 0x00);
  let anyOk = false;

  for (const args of passes) {
    const passDump = path.join(tmp, `mfoc-map-pass-${args[1]}.mfd`);
    try { fs.writeFileSync(passDump, Buffer.alloc(totalBytes, 0x00)); } catch (_) {}
    const passArgs = ['r', args[1], 'u', passDump, keysPath, 'f'];
    const r = spawnSync(tool, passArgs, { encoding: 'utf8', timeout: 60000, env });
    const out = ((r.stdout || '') + (r.stderr || '')).trim();
    if (out) logs.push(`$ nfc-mfclassic ${passArgs.join(' ')}`, out);
    try {
      const b = fs.readFileSync(passDump);
      for (let i = 0; i < Math.min(b.length, totalBytes); i += 16) {
        // copy a block if it carries data this pass and target still empty
        let nonzero = false;
        for (let j = 0; j < 16; j++) if (b[i + j] !== 0) { nonzero = true; break; }
        let emptyTarget = true;
        for (let j = 0; j < 16; j++) if (merged[i + j] !== 0) { emptyTarget = false; break; }
        if (nonzero && emptyTarget) { b.copy(merged, i, i, i + 16); anyOk = true; }
      }
      fs.rmSync(passDump, { force: true });
    } catch (_) { /* ignore */ }
  }

  try { fs.rmSync(keysPath, { force: true }); fs.rmSync(dumpPath, { force: true }); } catch (_) {}

  if (!anyOk) {
    const joined = logs.join('\n');
    const recoveredCount = Object.keys(recovered || {}).length;
    let error;
    if (/already claimed|Error opening NFC reader|Unable to open NFC device/i.test(joined)) {
      error = 'El lector está ocupado o no se pudo abrir. Cierra otros procesos que usen el PN532 (o reconéctalo) y vuelve a intentarlo.';
    } else if (/No NFC device found|Unable to connect/i.test(joined)) {
      error = 'No se detectó ningún lector NFC. Comprueba la conexión del PN532 y la configuración de libnfc.';
    } else if (recoveredCount === 0) {
      error = 'No hay claves conocidas para esta tarjeta: «Leer tarjeta» solo prueba las claves ya recuperadas y la clave por defecto (FFFFFFFFFFFF). '
        + 'Esta tarjeta usa claves no estándar en todos los sectores. Ejecuta primero «Chequear claves conocidas» para recuperarlas con el diccionario; '
        + 'si el diccionario tampoco las encuentra, añade las claves correctas en Ajustes → Claves conocidas y vuelve a leer.';
    } else {
      error = 'No se pudo autenticar ningún sector con las claves conocidas. Las claves recuperadas pueden no corresponder a esta tarjeta; '
        + 'ejecuta «Chequear claves conocidas» sobre la tarjeta actual.';
    }
    return { error, log: joined };
  }

  // keysUsed = what we offered per sector (recovered or default FF).
  const keysUsed = {};
  const { trailers } = cardLayout(sectors);
  for (const t of trailers) {
    const rec = recovered[t.sector] || {};
    keysUsed[t.sector] = { A: (rec.A || 'ffffffffffff').toUpperCase(), B: (rec.B || 'ffffffffffff').toUpperCase() };
  }

  return {
    ok: true,
    dumpHex: merged.toString('hex').toUpperCase(),
    size: totalBytes,
    sectors,
    keysUsed,
    log: logs.join('\n'),
  };
});
