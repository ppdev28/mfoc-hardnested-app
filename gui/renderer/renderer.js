'use strict';

const $ = (id) => document.getElementById(id);

const el = {
  statusDot: $('statusDot'), statusText: $('statusText'),
  btnRun: $('btnRun'), btnStop: $('btnStop'), btnKeys: $('btnKeys'),
  extraKey: $('extraKey'), probes: $('probes'), tolerance: $('tolerance'), device: $('device'),
  keysFile: $('keysFile'), btnClearKeys: $('btnClearKeys'),
  outputFile: $('outputFile'), btnPickOutput: $('btnPickOutput'),
  skipDefault: $('skipDefault'), force: $('force'), lowMemory: $('lowMemory'),
  dictText: $('dictText'), dictBadge: $('dictBadge'), dictSource: $('dictSource'),
  btnKeyCheck: $('btnKeyCheck'), btnDictImport: $('btnDictImport'),
  btnDictSave: $('btnDictSave'), btnDictReset: $('btnDictReset'),
  phaseText: $('phaseText'), progressMeta: $('progressMeta'), progressFill: $('progressFill'),
  keysPanel: $('keysPanel'), keysGrid: $('keysGrid'), keysBadge: $('keysBadge'),
  terminal: $('terminal'),
  btnCopy: $('btnCopy'), btnSaveLog: $('btnSaveLog'), btnClear: $('btnClear'),
  elapsed: $('elapsed'), hint: $('hint'),
};

let running = false;
let defaultOutput = '';
let chosenOutput = '';
let keysFilePath = '';
let timer = null;
let startTs = 0;
let lineBuf = { stdout: '', stderr: '' };

// attack state
let totalSectors = 16;
let currentSector = null;
const crackedSlots = new Set(); // "sec:A" / "sec:B"
const keyMap = {};              // sec -> { A, B }

// ---------------------------------------------------------------------------
// Terminal
// ---------------------------------------------------------------------------
function classify(text) {
  const t = text.toLowerCase();
  if (/error|cannot|unable|no nfc device|failure|fail\b/.test(t)) return 'err';
  if (/found key|succeeded|has been added|dumping keys|completad/.test(t)) return 'ok';
  if (/try again|warning|unknown key|still some encrypted/.test(t)) return 'warn';
  if (/found mifare|using sector|using \d+ threads|start using|checking|try to authenticate/.test(t)) return 'info';
  return '';
}

function term(text, cls) {
  const atBottom = el.terminal.scrollHeight - el.terminal.scrollTop - el.terminal.clientHeight < 40;
  const span = document.createElement('span');
  span.className = 'line' + (cls ? ' ' + cls : '');
  span.textContent = text;
  el.terminal.appendChild(span);
  if (atBottom) el.terminal.scrollTop = el.terminal.scrollHeight;
}

function termLine(line, forcedCls) {
  term(line + '\n', forcedCls || classify(line));
}

// ---------------------------------------------------------------------------
// Progress / parsing
// ---------------------------------------------------------------------------
function setProgress(pct, indeterminate) {
  if (indeterminate) {
    el.progressFill.classList.add('indeterminate');
  } else {
    el.progressFill.classList.remove('indeterminate');
    el.progressFill.style.width = Math.max(0, Math.min(100, pct)) + '%';
  }
}

function updateDeterminate() {
  const pct = Math.min(99, Math.round((crackedSlots.size / (totalSectors * 2)) * 100));
  setProgress(pct, false);
  el.progressMeta.textContent = `${crackedSlots.size}/${totalSectors * 2} claves`;
}

function parseLine(line) {
  // Tag type -> sectors
  let m;
  if (/Mifare Classic Mini/i.test(line)) totalSectors = 5;
  else if (/Mifare (Classic|Plus) 4k/i.test(line)) totalSectors = 40;
  else if (/Mifare (Classic|Plus) 2k/i.test(line)) totalSectors = 32;
  else if (/Mifare Classic 1k/i.test(line)) totalSectors = 16;

  if (/Try to authenticate to all sectors with default keys/i.test(line)) {
    el.phaseText.textContent = 'Autenticando con claves por defecto';
    updateDeterminate();
  }

  if ((m = line.match(/Using sector\s+(\d+)\s+as an exploit sector/i))) {
    el.phaseText.textContent = `Ataque hardnested (sector ${parseInt(m[1], 10)})`;
    setProgress(0, true);
  }

  // hardnested working table lines keep the pulse alive
  if (/threads and .*SIMD|Start using|Apply Sum property|bitflip state tables|brute force/i.test(line)) {
    if (!el.progressFill.classList.contains('indeterminate')) {
      // leave determinate if we already have many keys
    }
  }

  // current sector context (for live "Found Key: A/B" lines)
  if ((m = line.match(/Sector:\s*(\d+),\s*type\s*([AB])/i))) {
    currentSector = parseInt(m[1], 10);
  }

  // live crack
  if ((m = line.match(/Found Key:\s*([AB])\s*\[([0-9a-fA-F]{12})\]/i))) {
    if (currentSector != null) {
      const slot = `${currentSector}:${m[1].toUpperCase()}`;
      crackedSlots.add(slot);
      (keyMap[currentSector] = keyMap[currentSector] || {})[m[1].toUpperCase()] = m[2].toLowerCase();
      renderKeys();
      updateDeterminate();
    }
  }

  // final summary block: "Sector 00 - Found   Key A: xxxx  Found   Key B: yyyy"
  if ((m = line.match(/Sector\s+(\d+)\s+-\s+Found\s+Key A:\s+([0-9a-fA-F]{12})/i))) {
    const sec = parseInt(m[1], 10);
    (keyMap[sec] = keyMap[sec] || {}).A = m[2].toLowerCase();
    crackedSlots.add(`${sec}:A`);
    const b = line.match(/Found\s+Key B:\s+([0-9a-fA-F]{12})/i);
    if (b) { keyMap[sec].B = b[1].toLowerCase(); crackedSlots.add(`${sec}:B`); }
    renderKeys();
    updateDeterminate();
  }

  if (/Auth with all sectors succeeded/i.test(line)) {
    el.phaseText.textContent = 'Volcando tarjeta a archivo';
    setProgress(100, false);
  }
  if (/still some encrypted blocks/i.test(line)) {
    el.phaseText.textContent = 'Quedan bloques cifrados — reintenta';
  }
}

function renderKeys() {
  const secs = Object.keys(keyMap).map(Number).sort((a, b) => a - b);
  if (!secs.length) { el.keysPanel.hidden = true; return; }
  el.keysPanel.hidden = false;
  el.keysBadge.textContent = crackedSlots.size;
  el.keysGrid.innerHTML = '';
  for (const s of secs) {
    const k = keyMap[s];
    const card = document.createElement('div');
    card.className = 'keycard';
    const a = k.A ? `<span class="val">${k.A}</span>` : `<span class="val missing">??????????</span>`;
    const b = k.B ? `<span class="val">${k.B}</span>` : `<span class="val missing">??????????</span>`;
    card.innerHTML = `<div class="sec">Sector ${String(s).padStart(2, '0')}</div>` +
      `<div class="kv"><span class="label">A</span>${a}</div>` +
      `<div class="kv"><span class="label">B</span>${b}</div>`;
    el.keysGrid.appendChild(card);
  }
}

// ---------------------------------------------------------------------------
// Output stream handling (line-buffered)
// ---------------------------------------------------------------------------
function handleChunk(stream, data) {
  lineBuf[stream] += data;
  let idx;
  while ((idx = lineBuf[stream].indexOf('\n')) >= 0) {
    const line = lineBuf[stream].slice(0, idx).replace(/\r$/, '');
    lineBuf[stream] = lineBuf[stream].slice(idx + 1);
    termLine(line, stream === 'stderr' ? 'err' : undefined);
    parseLine(line);
  }
}

function flushBuffers() {
  for (const s of ['stdout', 'stderr']) {
    if (lineBuf[s]) { termLine(lineBuf[s]); parseLine(lineBuf[s]); lineBuf[s] = ''; }
  }
}

// ---------------------------------------------------------------------------
// Timer
// ---------------------------------------------------------------------------
function startTimer() {
  startTs = Date.now();
  timer = setInterval(() => {
    const s = Math.floor((Date.now() - startTs) / 1000);
    const mm = String(Math.floor(s / 60)).padStart(2, '0');
    const ss = String(s % 60).padStart(2, '0');
    el.elapsed.textContent = `${mm}:${ss}`;
  }, 1000);
}
function stopTimer() { if (timer) { clearInterval(timer); timer = null; } }

// ---------------------------------------------------------------------------
// Run / stop
// ---------------------------------------------------------------------------
function setRunning(on) {
  running = on;
  el.btnRun.disabled = on;
  el.btnStop.disabled = !on;
  el.btnKeys.disabled = on;
  el.btnKeyCheck.disabled = on;
  [el.extraKey, el.probes, el.tolerance, el.device, el.skipDefault, el.force, el.lowMemory,
    el.btnPickOutput, el.btnClearKeys, el.dictText, el.btnDictImport,
    el.btnDictSave, el.btnDictReset].forEach((n) => { n.disabled = on; });
}

// ---------------------------------------------------------------------------
// Known-keys dictionary (MCT style)
// ---------------------------------------------------------------------------
function parseDictKeys(text) {
  const out = [];
  const seen = new Set();
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const m = line.match(/\b[0-9a-fA-F]{12}\b/);
    if (m) { const k = m[0].toUpperCase(); if (!seen.has(k)) { seen.add(k); out.push(k); } }
  }
  return out;
}

function updateDictBadge() {
  el.dictBadge.textContent = parseDictKeys(el.dictText.value).length;
}

async function loadKnownKeys() {
  const res = await window.mfoc.getKnownKeys();
  el.dictText.value = res.text || '';
  updateDictBadge();
  el.dictSource.textContent = res.source === 'user' ? 'lista guardada' : 'diccionario incluido';
}

async function runKeyCheck() {
  const keys = parseDictKeys(el.dictText.value);
  if (!keys.length) { termLine('[error] El diccionario está vacío.', 'err'); return; }

  resetState();
  const opts = {
    skipDefault: false,
    force: false,
    lowMemory: el.lowMemory.checked,
    probes: null,
    tolerance: null,
    extraKey: '',
    keysFile: null,
    knownKeys: keys,
    device: el.device.value,
    output: chosenOutput || defaultOutput || null,
  };
  const res = await window.mfoc.runAttack(opts);
  if (res.error) { termLine('[error] ' + res.error, 'err'); return; }

  term('$ ' + res.command + '\n', 'cmd');
  termLine(`→ Chequeo de ${keys.length} claves conocidas (estilo Mifare Classic Tool)`, 'info');
  termLine('→ Volcado: ' + res.output, 'sys');
  el.phaseText.textContent = 'Chequeo de claves conocidas';
  setProgress(0, true);
  setRunning(true);
  startTimer();
}

async function importDict() {
  const res = await window.mfoc.importKeysFile();
  if (!res) return;
  if (res.error) { termLine('[error] ' + res.error, 'err'); return; }
  // Merge imported keys with current ones (dedup).
  const current = parseDictKeys(el.dictText.value);
  const incoming = parseDictKeys(res.text);
  const merged = Array.from(new Set([...current, ...incoming]));
  el.dictText.value = merged.join('\n') + '\n';
  updateDictBadge();
  termLine(`[sistema] Importadas ${incoming.length} claves desde ${res.file} (total ${merged.length}).`, 'info');
}

async function saveDict() {
  const res = await window.mfoc.saveKnownKeys(el.dictText.value);
  if (res && res.error) { termLine('[error] ' + res.error, 'err'); return; }
  el.dictSource.textContent = 'lista guardada';
  termLine(`[sistema] Diccionario guardado (${res.count} claves).`, 'info');
}

async function resetDict() {
  const res = await window.mfoc.resetKnownKeys();
  el.dictText.value = res.text || '';
  updateDictBadge();
  el.dictSource.textContent = 'diccionario incluido';
  termLine('[sistema] Diccionario restablecido al incluido en la app.', 'info');
}

function resetState() {
  crackedSlots.clear();
  for (const k in keyMap) delete keyMap[k];
  currentSector = null;
  totalSectors = 16;
  el.keysPanel.hidden = true;
  el.keysGrid.innerHTML = '';
  lineBuf = { stdout: '', stderr: '' };
}

async function runAttack() {
  resetState();
  const opts = {
    skipDefault: el.skipDefault.checked,
    force: el.force.checked,
    lowMemory: el.lowMemory.checked,
    probes: el.probes.value ? parseInt(el.probes.value, 10) : null,
    tolerance: el.tolerance.value !== '' ? parseInt(el.tolerance.value, 10) : null,
    extraKey: el.extraKey.value,
    keysFile: keysFilePath || null,
    device: el.device.value,
    output: chosenOutput || defaultOutput || null,
  };

  const res = await window.mfoc.runAttack(opts);
  if (res.error) { termLine('[error] ' + res.error, 'err'); return; }

  term('$ ' + res.command + '\n', 'cmd');
  termLine('→ Volcado: ' + res.output, 'sys');
  el.phaseText.textContent = 'Iniciando…';
  setProgress(0, true);
  setRunning(true);
  startTimer();
}

async function stopAttack() {
  await window.mfoc.stopAttack();
  termLine('[sistema] Deteniendo el ataque…', 'warn');
}

// ---------------------------------------------------------------------------
// Keys file / output
// ---------------------------------------------------------------------------
async function pickKeys() {
  const res = await window.mfoc.pickKeysFile();
  if (!res) return;
  keysFilePath = res.file;
  el.keysFile.value = res.file;
  termLine(`[sistema] Cargado archivo de claves: ${res.file} (${res.keyCount} claves detectadas)`, 'info');
}

function clearKeys() {
  keysFilePath = '';
  el.keysFile.value = '';
}

async function pickOutput() {
  const res = await window.mfoc.pickOutputFile(chosenOutput || defaultOutput);
  if (!res) return;
  chosenOutput = res;
  el.outputFile.value = res;
}

// ---------------------------------------------------------------------------
// Panels collapse
// ---------------------------------------------------------------------------
document.querySelectorAll('.panel-head').forEach((h) => {
  h.addEventListener('click', () => h.parentElement.classList.toggle('collapsed'));
});

// ---------------------------------------------------------------------------
// Wire up
// ---------------------------------------------------------------------------
el.btnRun.addEventListener('click', runAttack);
el.btnStop.addEventListener('click', stopAttack);
el.btnKeys.addEventListener('click', pickKeys);
el.btnClearKeys.addEventListener('click', clearKeys);
el.btnPickOutput.addEventListener('click', pickOutput);
el.btnClear.addEventListener('click', () => { el.terminal.innerHTML = ''; });
el.btnCopy.addEventListener('click', () => navigator.clipboard.writeText(el.terminal.innerText));
el.btnSaveLog.addEventListener('click', async () => {
  const p = await window.mfoc.saveLog(el.terminal.innerText);
  if (p) termLine('[sistema] Registro guardado en ' + p, 'info');
});

el.btnKeyCheck.addEventListener('click', runKeyCheck);
el.btnDictImport.addEventListener('click', importDict);
el.btnDictSave.addEventListener('click', saveDict);
el.btnDictReset.addEventListener('click', resetDict);
el.dictText.addEventListener('input', updateDictBadge);

el.extraKey.addEventListener('input', () => {
  el.extraKey.value = el.extraKey.value.replace(/[^0-9a-fA-F]/g, '').toLowerCase();
});

window.mfoc.onOutput(({ stream, data }) => handleChunk(stream, data));
window.mfoc.onExit(({ code, signal, output }) => {
  flushBuffers();
  stopTimer();
  setRunning(false);
  el.progressFill.classList.remove('indeterminate');
  if (code === 0) {
    setProgress(100, false);
    el.phaseText.textContent = 'Completado ✓';
    termLine(`[sistema] Finalizado correctamente. Volcado: ${output}`, 'ok');
    if (output) {
      el.hint.innerHTML = '';
      const a = document.createElement('a');
      a.textContent = 'Abrir carpeta del volcado';
      a.href = '#'; a.style.color = 'var(--blue)'; a.style.cursor = 'pointer';
      a.onclick = (e) => { e.preventDefault(); window.mfoc.openPath(output); };
      el.hint.appendChild(a);
    }
  } else if (signal) {
    el.phaseText.textContent = 'Detenido';
    termLine(`[sistema] Proceso detenido (${signal}).`, 'warn');
  } else {
    el.phaseText.textContent = 'Terminó con errores';
    termLine(`[sistema] El proceso terminó con código ${code}.`, 'err');
  }
});

// ---------------------------------------------------------------------------
// Init
// ---------------------------------------------------------------------------
(async function init() {
  termLine('[sistema] MFOC Hardnested GUI iniciada.', 'sys');
  await loadKnownKeys();
  const st = await window.mfoc.getStatus();
  defaultOutput = st.defaultOutput || '';
  el.outputFile.placeholder = defaultOutput ? '(automático) ' + defaultOutput : '(automático)';
  if (st.binaryFound) {
    el.statusDot.className = 'dot ok';
    el.statusText.textContent = `mfoc-hardnested ${st.version || ''} listo · ${st.platform}/${st.arch}`;
    termLine(`[sistema] Binario encontrado: ${st.binary}`, 'info');
  } else {
    el.statusDot.className = 'dot bad';
    el.statusText.textContent = 'No se encontró el binario';
    el.btnRun.disabled = true;
    termLine('[error] No se encontró mfoc-hardnested. Compílalo o instálalo.', 'err');
  }
})();
