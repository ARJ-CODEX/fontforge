// Similar-bug audit regression tests by A.R.J (2026-12-17).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const engine = require('../engine.js');
const sleep = ms => new Promise(r => setTimeout(r, ms));

const GRANDCHILD = "const {spawn}=require('child_process');" +
  "const g=spawn(process.execPath,['-e','setTimeout(()=>{},30000)'],{stdio:'inherit'});" +
  "g.unref(); console.log('GPID '+g.pid);";
async function assertDead(pid) {
  for (let i = 0; i < 30; i++) {
    try { process.kill(pid, 0); } catch { return; }
    await sleep(100);
  }
  assert.fail('grandchild ' + pid + ' still alive (orphaned)');
}
function gpid(out) { const m = String(out).match(/GPID (\d+)/); assert.ok(m, out); return Number(m[1]); }

function fakeFont(dir, name) {
  const buf = Buffer.alloc(512);
  buf[0] = 0x00; buf[1] = 0x01; buf[2] = 0x00; buf[3] = 0x00; // TrueType magic
  for (let i = 16; i < buf.length; i++) buf[i] = i % 251;
  return fsp.writeFile(path.join(dir, name), buf).then(() => path.join(dir, name));
}
test('runner settles on exit and group-kills pipe-holding grandchild', async () => {
  const started = Date.now();
  const r = await engine.runProcess(process.execPath, ['-e', GRANDCHILD], { timeoutMs: 10000 });
  assert.ok(Date.now() - started < 5000);
  assert.equal(r.code, 0);
  await assertDead(gpid(r.out));
});
test('reused jobId cannot overwrite a running child record', async () => {
  const long = engine.runCommand(process.execPath, ['-e', 'setTimeout(()=>{},30000)'],
    { jobId: 'dup-job', timeoutMs: 30000 });
  await sleep(300);
  const dup = await engine.runCommand(process.execPath, ['-e', ''], { jobId: 'dup-job' });
  assert.equal(dup.ok, false);
  assert.equal(dup.code, 'BUSY');
  assert.equal(engine.cancelJob('dup-job'), true);
  const done = await long;
  assert.equal(done.ok, false);
  assert.equal(engine.activeChildren(), 0);
});
test('install verifies full copy; concurrent install refused; /proc source refused', async () => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'ff-guard-'));
  const home = path.join(root, 'home'); const incoming = path.join(root, 'in');
  await fsp.mkdir(home); await fsp.mkdir(incoming);
  const src = await fakeFont(incoming, 'AuditTest.ttf');
  // Install now requires fontconfig to parse a family (fc-query); the
  // synthetic fixture is not a real font, so inject a fake fc-query
  // the same way other tests inject fc-list. Real-font validation is
  // covered in tests/self-hunt.test.mjs and the simulation.
  const fcQueryBin = path.join(root, 'fc-query');
  await fsp.writeFile(fcQueryBin, '#!/bin/sh\necho AuditTest\n', { mode: 0o755 });
  const opts = { home, skipCache: true, fcQueryBin };
  const [r1, r2] = await Promise.all([
    engine.installFont(src, opts), engine.installFont(src, opts)]);
  assert.equal([r1, r2].filter(r => r.ok).length, 1, 'exactly one concurrent install succeeds');
  const installed = await fsp.readFile(path.join(home, '.local/share/fonts/AuditTest.ttf'));
  const original = await fsp.readFile(src);
  assert.ok(installed.equals(original), 'installed bytes identical (hash read-back)');
  const proc = await engine.installFont('/proc/version', opts);
  assert.equal(proc.ok, false);
});
test('remove refuses traversal and symlinked-parent escape', async () => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'ff-remove-'));
  const home = path.join(root, 'home');
  const fontsDir = path.join(home, '.local/share/fonts');
  await fsp.mkdir(fontsDir, { recursive: true });
  const outside = await fakeFont(root, 'Outside.ttf');
  const traversal = path.join(fontsDir, '..', '..', '..', '..', 'Outside.ttf');
  const r1 = await engine.removeFont(traversal, { home, confirmName: 'Outside.ttf', skipCache: true });
  assert.equal(r1.ok, false, 'dot-dot traversal out of fonts dir refused');
  assert.ok(fs.existsSync(outside));
  await fsp.symlink(root, path.join(fontsDir, 'escape'));
  const r2 = await engine.removeFont(path.join(fontsDir, 'escape', 'Outside.ttf'),
    { home, confirmName: 'Outside.ttf', skipCache: true });
  assert.equal(r2.ok, false, 'symlinked parent escape refused by realpath check');
  assert.ok(fs.existsSync(outside));
});
test('CSP: style-src self kept, no inline style attributes, CSSOM preview', () => {
  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const app = fs.readFileSync(new URL('../app.js', import.meta.url), 'utf8');
  assert.match(html, /style-src 'self'/);
  assert.doesNotMatch(app + html, /style="/);
  assert.match(app, /style\.fontFamily/, 'preview fonts via CSSOM');
});

test('cancelled job settling cannot delete a reused jobId record', async () => {
  const first = engine.runCommand(process.execPath, ['-e', 'setTimeout(()=>{},30000)'],
    { jobId: 'reuse-job', timeoutMs: 30000 });
  await sleep(300);
  assert.equal(engine.cancelJob('reuse-job'), true);
  const second = engine.runCommand(process.execPath, ['-e', 'setTimeout(()=>{},30000)'],
    { jobId: 'reuse-job', timeoutMs: 30000 });
  await first; // old child settles after the id was reused
  await sleep(200);
  assert.equal(engine.activeChildren(), 1, 'new child record survived old settle');
  assert.equal(engine.cancelJob('reuse-job'), true, 'new child still cancellable');
  assert.equal((await second).ok, false);
  assert.equal(engine.activeChildren(), 0);
});
