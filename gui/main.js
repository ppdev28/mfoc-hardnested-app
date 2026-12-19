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

  const output = opts.output || defaultDumpPath();
  args.push('-O', output);

  const cmdline = [bin, ...args]
    .map((a) => (/\s/.test(a) ? `"${a}"` : a))
    .join(' ');

  try {
    child = spawn(bin, args, {
      cwd: os.homedir(),
      env: { ...process.env, LANG: 'C' },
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
