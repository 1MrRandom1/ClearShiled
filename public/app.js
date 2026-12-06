'use strict';

// The frontend uses same-origin API paths and never writes source code to logs or storage.
const inputEl = document.getElementById('input-code');
const outputEl = document.getElementById('output-code');
const runBtn = document.getElementById('obf-btn');
const fileInput = document.getElementById('file-input');
const inputMeta = document.getElementById('input-meta');
const statusBar = document.getElementById('status-bar');
const statusMsg = document.getElementById('status-msg');
const healthDot = document.getElementById('health-dot');
const healthTxt = document.getElementById('health-txt');
const outputMeta = document.getElementById('output-meta');
const copyBtn = document.getElementById('copy-btn');
const downloadBtn = document.getElementById('download-btn');
const compileEl = document.getElementById('compile-result');
const compileMessage = document.getElementById('compile-message');
const compileDetails = document.getElementById('compile-details');
const binaryBtn = document.getElementById('binary-btn');
const statChips = document.getElementById('stat-chips');
const techList = document.getElementById('tech-list');
const strBar = document.getElementById('str-bar');
const strPct = document.getElementById('str-pct');
const currentLevel = 3;
let lastFilename = 'protected.c';

const maximumOptions = {
  cfg: true, mba: true, mba_degree: 4, stk: true, xor: true,
  vsplit: true, rename: true, junk: true, adbg: true,
  opaque: true, bcf: true, indirect: true, constenc: true,
};

async function checkHealth() {
  try {
    const response = await fetch('/api/health');
    if (!response.ok) throw new Error('Service unavailable');
    const health = await response.json();
    healthDot.className = 'health-dot' + (health.status === 'ok' ? ' ok' : ' offline');
    healthTxt.textContent = health.status === 'ok' ? 'Service ready' : 'Service unavailable';
  } catch {
    healthDot.className = 'health-dot offline';
    healthTxt.textContent = 'Service offline';
  }
}
checkHealth();

function updateInputMeta(filename) {
  const lines = inputEl.value ? inputEl.value.split('\n').length : 0;
  inputMeta.textContent = filename || (lines ? `${lines} lines` : 'No file selected');
}

inputEl.addEventListener('input', () => updateInputMeta(''));
fileInput.addEventListener('change', async () => {
  const file = fileInput.files && fileInput.files[0];
  if (!file) return;
  if (!file.name.toLowerCase().endsWith('.c')) {
    showStatus('Please choose a C source file ending in .c.', true);
    fileInput.value = '';
    return;
  }
  try {
    inputEl.value = await file.text();
    lastFilename = file.name;
    updateInputMeta(`${file.name} · ${inputEl.value.split('\n').length} lines`);
    hideStatus();
  } catch {
    showStatus('We could not read that file. Please try again.', true);
  }
  fileInput.value = '';
});

document.getElementById('clear-btn').addEventListener('click', () => {
  inputEl.value = '';
  outputEl.value = '';
  outputMeta.textContent = '';
  inputMeta.textContent = 'No file selected';
  copyBtn.disabled = true;
  downloadBtn.disabled = true;
  compileEl.textContent = 'Waiting for code';
  compileEl.className = 'compile-badge neutral';
  strPct.textContent = '—';
  strBar.style.width = '0%';
  statChips.textContent = 'Run protection to see a summary.';
  techList.textContent = '';
  compileMessage.textContent = '';
  binaryBtn.disabled = true;
  hideStatus();
});

function getOptions() {
  const options = { ...maximumOptions };
  Object.keys(options).forEach(name => {
    const input = document.getElementById(`opt-${name}`);
    if (input) options[name] = input.checked;
  });

  // 2.1 advanced options
  const strategyEl = document.getElementById('opt-cfg-strategy');
  if (strategyEl && strategyEl.value) options.cfgStrategy = strategyEl.value;

  const strDegEl = document.getElementById('opt-str-degree');
  if (strDegEl && strDegEl.value) options.strDegree = parseInt(strDegEl.value, 10);

  const seedEl = document.getElementById('opt-seed');
  if (seedEl && seedEl.value.trim()) {
    const sv = seedEl.value.trim();
    options.seed = /^\d+$/.test(sv) ? parseInt(sv, 10) : sv;
  }

  const fnPolicyEl = document.getElementById('opt-fn-policy');
  if (fnPolicyEl && fnPolicyEl.value.trim()) {
    try { options.functionPolicies = JSON.parse(fnPolicyEl.value.trim()); } catch (_) {}
  }

  // 2.2 advanced options
  const splitEl = document.getElementById('opt-split-blocks');
  if (splitEl) options.splitBlocks = splitEl.value !== '0';

  const maxStmtsEl = document.getElementById('opt-max-stmts');
  if (maxStmtsEl && maxStmtsEl.value.trim()) {
    const v = parseInt(maxStmtsEl.value.trim(), 10);
    if (v >= 1 && v <= 10) options.maxStmtsPerBlock = v;
  }

  return options;
}

document.getElementById('reset-options').addEventListener('click', () => {
  Object.keys(maximumOptions).forEach(name => {
    const input = document.getElementById(`opt-${name}`);
    if (input) input.checked = true;
  });
});

document.getElementById('new-task-btn').addEventListener('click', () => {
  document.getElementById('clear-btn').click();
  document.getElementById('protect').scrollIntoView({ behavior: 'smooth', block: 'start' });
  inputEl.focus({ preventScroll: true });
});

document.querySelectorAll('.side-nav .nav-item').forEach(link => {
  link.addEventListener('click', () => {
    document.querySelectorAll('.side-nav .nav-item').forEach(item => item.classList.toggle('active', item === link));
  });
});

runBtn.addEventListener('click', async () => {
  const code = inputEl.value;
  if (!code.trim()) {
    showStatus('Add your C code first by choosing a .c file or pasting it above.', true);
    inputEl.focus();
    return;
  }
  setBusy(true, 'Preparing your protected code…');
  try {
    const response = await fetch('/api/obfuscate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code, level: currentLevel, options: getOptions() }),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'The service could not process your code. Please try again.');
    renderResult(data);
    hideStatus();
    document.querySelector('.results').scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch (error) {
    showStatus(error.message || 'Something went wrong. Please try again.', true);
  } finally {
    setBusy(false);
  }
});

function renderResult(data) {
  outputEl.value = typeof data.code === 'string' ? data.code : '';
  outputMeta.textContent = outputEl.value ? `${outputEl.value.split('\n').length} lines` : '';
  copyBtn.disabled = !outputEl.value;
  downloadBtn.disabled = !outputEl.value;
  binaryBtn.disabled = true; // enabled below only when compile.ok === true
  const strength = Number.isFinite(Number(data.strength)) ? Math.max(0, Math.min(95, Number(data.strength))) : 0;
  strBar.style.width = `${strength}%`;
  strPct.textContent = `${strength}%`;

  const stats = data.stats || {};
  const statNames = [['Blocks', 'blocks'], ['Arithmetic changes', 'mbaOps'], ['Encrypted strings', 'strings'], ['Opaque conditions', 'opaques'], ['Bogus branches', 'bcf'], ['Encoded constants', 'constEnc'], ['Indirect calls', 'indirect'], ['Split variables', 'vsplit'], ['Renamed symbols', 'renamed']];
  statChips.replaceChildren(...statNames.map(([label, key]) => {
    const row = document.createElement('div');
    row.className = 'stat-row';
    const name = document.createElement('span');
    name.textContent = label;
    const value = document.createElement('b');
    value.textContent = String(Number(stats[key]) || 0);
    row.append(name, value);
    return row;
  }));
  techList.textContent = Array.isArray(data.techniques) && data.techniques.length
    ? `Applied: ${data.techniques.map(item => String(item).split('—')[0].trim()).join(' · ')}` : '';

  // 2.1: build metadata
  const buildMetaEl  = document.getElementById('build-meta');
  const buildSeedRow = document.getElementById('build-seed-row');
  const cfgStratRow  = document.getElementById('cfg-strategy-row');
  const perfnDetails = document.getElementById('perfn-details');
  const perfnData    = document.getElementById('perfn-data');

  const meta = data.meta || {};
  if (meta.buildSeed !== null && meta.buildSeed !== undefined) {
    buildSeedRow.textContent = `Build seed: ${meta.buildSeed}`;
    buildMetaEl.style.display = '';
  } else {
    buildSeedRow.textContent = 'Build seed: random';
    buildMetaEl.style.display = '';
  }

  if (meta.perFunction && Object.keys(meta.perFunction).length > 0) {
    const cfgStrategies = data.stats && data.stats.cfgStrategies;
    if (cfgStrategies) {
      const used = Object.entries(cfgStrategies).filter(([,v])=>v>0).map(([k,v])=>`${k}×${v}`).join(' + ');
      cfgStratRow.textContent = `CFG strategies: ${used || 'none'}`;
    }
    perfnData.textContent = JSON.stringify(meta.perFunction, null, 2);
    perfnDetails.style.display = '';
  } else {
    perfnDetails.style.display = 'none';
  }

  // 2.2: CFG metrics summary
  const cfgMetricsRow = document.getElementById('cfg-metrics-row');
  if (cfgMetricsRow && meta.cfgMetrics && Object.keys(meta.cfgMetrics).length > 0) {
    const fns = Object.keys(meta.cfgMetrics);
    const totalEdges = fns.reduce((s,f) => s + (meta.cfgMetrics[f].edges || 0), 0);
    const avgCyclo   = fns.reduce((s,f) => s + (meta.cfgMetrics[f].cyclomaticComplexity || 0), 0) / (fns.length || 1);
    cfgMetricsRow.textContent = `CFG: ${totalEdges} edges, avg cyclomatic ${avgCyclo.toFixed(1)}`;
    cfgMetricsRow.style.display = '';
  }

  const compile = data.compile;
  compileEl.className = 'compile-badge';
  if (!compile || typeof compile.ok !== 'boolean') {
    compileEl.textContent = 'Compile status unavailable';
    compileEl.classList.add('neutral');
    compileMessage.textContent = 'The service did not return a compile result.';
  } else if (compile.ok === true) {
    compileEl.textContent = compile.warnings ? 'Compiled with warnings' : 'Compiled successfully';
    compileEl.classList.add(compile.warnings ? 'warn' : 'ok');
    compileDetails.open = false;
    binaryBtn.disabled = false; // safe to build — code compiles
    compileMessage.textContent = [compile.warnings || '', `Time: ${Number(compile.duration_ms) || 0} ms`].filter(Boolean).join('\n');
  } else {
    compileEl.textContent = 'Compilation failed';
    compileEl.classList.add('fail');
    compileMessage.textContent = [compile.errors || 'No compiler details were provided.', compile.warnings || '', `Time: ${Number(compile.duration_ms) || 0} ms`].filter(Boolean).join('\n');
    compileDetails.open = true;
  }
}

copyBtn.addEventListener('click', async () => {
  if (!outputEl.value) return;
  try {
    await navigator.clipboard.writeText(outputEl.value);
    copyBtn.textContent = 'Copied';
    setTimeout(() => { copyBtn.textContent = 'Copy'; }, 1400);
  } catch {
    outputEl.focus();
    outputEl.select();
    showStatus('Copy was blocked by your browser. Select the output and copy it manually.', true);
  }
});

downloadBtn.addEventListener('click', () => {
  if (!outputEl.value) return;
  const base = lastFilename.replace(/\.c$/i, '') || 'protected';
  const link = document.createElement('a');
  const url = URL.createObjectURL(new Blob([outputEl.value], { type: 'text/x-c;charset=utf-8' }));
  link.href = url;
  link.download = `${base}_protected.c`;
  link.click();
  URL.revokeObjectURL(url);
});

binaryBtn.addEventListener('click', async () => {
  if (!outputEl.value || binaryBtn.disabled) return;
  binaryBtn.textContent = 'Building…';
  binaryBtn.classList.add('building');
  binaryBtn.disabled = true;
  try {
    const base = lastFilename.replace(/\.c$/i, '') || 'protected';
    const response = await fetch('/api/build-binary', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: outputEl.value, filename: base }),
    });
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      throw new Error(data.error || 'Binary build failed.');
    }
    const blob = await response.blob();
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `${base}_protected.exe`;
    link.click();
    URL.revokeObjectURL(link.href);
    binaryBtn.textContent = 'Build .exe ✓';
    setTimeout(() => { binaryBtn.textContent = 'Build .exe'; binaryBtn.disabled = false; }, 2000);
  } catch (err) {
    showStatus(err.message || 'Binary build failed. Try again.', true);
    binaryBtn.textContent = 'Build .exe';
    binaryBtn.disabled = false;
  } finally {
    binaryBtn.classList.remove('building');
  }
});

// ── Benchmark ─────────────────────────────────────────────────────────────────
document.getElementById('bench-btn').addEventListener('click', async () => {
  const code = inputEl.value;
  if (!code.trim()) {
    showStatus('Add C code first before running the benchmark.', true);
    return;
  }
  const benchBtn = document.getElementById('bench-btn');
  const benchStatus = document.getElementById('bench-status');
  const benchResults = document.getElementById('bench-results');
  benchBtn.disabled = true;
  benchBtn.textContent = 'Benchmarking…';
  benchStatus.textContent = 'Running…';
  benchStatus.className = 'compile-badge neutral';
  benchResults.style.display = '';
  try {
    const response = await fetch('/api/benchmark', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code, label: lastFilename }),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Benchmark failed.');

    // Show HTML report in iframe
    const iframe = document.getElementById('bench-iframe');
    const doc = iframe.contentDocument || iframe.contentWindow.document;
    doc.open(); doc.write(data.html || '<p>No report</p>'); doc.close();
    iframe.style.height = Math.max(400, doc.documentElement.scrollHeight) + 'px';

    // Show raw JSON
    document.getElementById('bench-json').textContent = JSON.stringify(data, null, 2);
    // Remove html from JSON display (too large)
    const displayData = { ...data }; delete displayData.html;
    document.getElementById('bench-json').textContent = JSON.stringify(displayData, null, 2);

    const cmp = data.comparison;
    if (cmp && cmp.status === 'measured') {
      benchStatus.textContent = `+${cmp.instructionOverhead22}% instr`;
      benchStatus.className = 'compile-badge ok';
    } else {
      benchStatus.textContent = cmp ? cmp.reason || 'partial' : 'done';
      benchStatus.className = 'compile-badge warn';
    }
    benchResults.scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch (err) {
    benchStatus.textContent = 'Failed';
    benchStatus.className = 'compile-badge fail';
    showStatus(err.message || 'Benchmark failed.', true);
  } finally {
    benchBtn.disabled = false;
    benchBtn.innerHTML = '<span aria-hidden="true">▤</span> Run RE Benchmark <span class="button-arrow" aria-hidden="true">→</span>';
  }
});

function setBusy(busy, message) {
  runBtn.disabled = busy;
  runBtn.innerHTML = busy ? '<span class="spinner" style="display:inline-block;vertical-align:middle"></span> Working…' : '<span aria-hidden="true">✦</span> Protect my code';
  if (busy) showStatus(message, false);
}
function showStatus(message, isError) {
  statusMsg.textContent = message;
  statusBar.className = `show${isError ? ' error' : ''}`;
}
function hideStatus() { statusBar.className = ''; }
