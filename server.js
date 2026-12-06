'use strict';
const express = require('express');
const cors    = require('cors');
const multer  = require('multer');
const path    = require('path');
const fs      = require('fs');

const { run }                   = require('./pipeline');
const { tryCompile, buildBinary, gccAvailable } = require('./compiler');
const { runBenchmark, reportToHtml } = require('./modules/benchmark');

const app    = express();
const PORT   = process.env.PORT || 3000;
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });

const HAS_GCC = gccAvailable();

app.use(cors());
app.use(express.json({ limit: '10mb' }));
app.use(express.static(path.join(__dirname, 'public')));

// ── POST /api/obfuscate ───────────────────────────────────────────────────────
// Body: { code: string, options: object, level: 1|2|3, compile: bool }
// Returns: { code, techniques, skipped, stats, strength, meta, compile? }
app.post('/api/obfuscate', async (req, res) => {
  const { code, options = {}, level = 2, compile = true } = req.body;
  if (!code || typeof code !== 'string') {
    return res.status(400).json({ error: 'Missing or invalid "code" field' });
  }
  if (code.length > 500_000) {
    return res.status(413).json({ error: 'Code too large (max 500KB)' });
  }
  try {
    const result = run(code, options, Number(level));

    if (compile && HAS_GCC) {
      const compileResult = await tryCompile(result.code);
      result.compile = compileResult;
      // If compile fails, downgrade the strength score visibly
      if (!compileResult.ok) {
        result.strength = Math.min(result.strength, 20);
      }
    } else {
      result.compile = { ok: null, errors: '', warnings: '', duration_ms: 0 };
    }

    res.json(result);
  } catch (err) {
    console.error('Obfuscation error:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── POST /api/build-binary ────────────────────────────────────────────────────
// Body: { code: string, filename?: string }
// Returns: Windows PE binary (.exe) as application/octet-stream
app.post('/api/build-binary', async (req, res) => {
  if (!HAS_GCC) {
    return res.status(503).json({ error: 'GCC is not available on this server.' });
  }
  const { code, filename = 'protected' } = req.body;
  if (!code || typeof code !== 'string') {
    return res.status(400).json({ error: 'Missing or invalid "code" field.' });
  }
  if (code.length > 500_000) {
    return res.status(413).json({ error: 'Code too large (max 500 KB).' });
  }
  try {
    const safe    = String(filename).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64) || 'protected';
    const result  = await buildBinary(code, safe);
    if (!result.ok) {
      return res.status(422).json({ error: 'Compilation failed.', details: result.errors });
    }
    const exeName = `${safe}_protected.exe`;
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename="${exeName}"`);
    res.setHeader('X-Build-Duration-Ms', String(result.duration_ms));
    // Hardening status headers — let the client know what actually ran
    const h = result.hardening || {};
    res.setHeader('X-Hardening-Stripped',    String(!!h.stripped));
    res.setHeader('X-Hardening-UPX-Packed',  String(!!h.upxPacked));
    res.setHeader('X-Hardening-UPX-Skipped', h.upxSkipped ? 'true: UPX not installed' : 'false');
    res.setHeader('X-Hardening-Integrity',   String(!!h.integrityActive));
    res.send(result.buffer);
  } catch (err) {
    console.error('build-binary error:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── POST /api/upload ──────────────────────────────────────────────────────────
app.post('/api/upload', upload.single('file'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'No file uploaded' });
  if (!req.file.originalname.endsWith('.c')) {
    return res.status(400).json({ error: 'Only .c files are supported' });
  }
  const code = req.file.buffer.toString('utf-8');
  let options = {}, level = 2, compile = true;
  try {
    if (req.body.options) options = JSON.parse(req.body.options);
    if (req.body.level)   level   = Number(req.body.level);
    if (req.body.compile !== undefined) compile = req.body.compile !== 'false';
  } catch (_) {}

  try {
    const result = run(code, options, level);

    if (compile && HAS_GCC) {
      const compileResult = await tryCompile(result.code);
      result.compile = compileResult;
      if (!compileResult.ok) result.strength = Math.min(result.strength, 20);
    } else {
      result.compile = { ok: null, errors: '', warnings: '', duration_ms: 0 };
    }

    res.json({ filename: req.file.originalname, ...result });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── POST /api/benchmark ───────────────────────────────────────────────────────
// Body: { code: string, label?: string }
// Returns: JSON benchmark report
app.post('/api/benchmark', async (req, res) => {
  const { code, label = 'source.c' } = req.body;
  if (!code || typeof code !== 'string') {
    return res.status(400).json({ error: 'Missing or invalid "code" field' });
  }
  if (code.length > 500_000) {
    return res.status(413).json({ error: 'Code too large (max 500KB)' });
  }
  try {
    const report = await runBenchmark(code, { label });
    // Also return HTML string in report for frontend display
    report.html = reportToHtml(report);
    res.json(report);
  } catch (err) {
    console.error('Benchmark error:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── GET /api/health ───────────────────────────────────────────────────────────
app.get('/api/health', (req, res) => {
  res.json({
    status: 'ok', version: '3.0',
    gcc: HAS_GCC,
    modules: ['cfg_flatten', 'mba', 'stack_strings', 'var_split', 'rename', 'junk', 'antidebug'],
  });
});

// ── Serve frontend ────────────────────────────────────────────────────────────
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.listen(PORT, () => {
  console.log(`\n  C Obfuscator Pro  —  http://localhost:${PORT}`);
  console.log(`  GCC: ${HAS_GCC ? 'available' : 'NOT FOUND'}`);
  console.log(`  Modules: cfg_flatten | mba | stack_strings | var_split | rename | junk | antidebug\n`);
});
