// Permanent-test audit regression tests by A.R.J (2026-12-17, group D).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const core = require('../core.js');
const engine = require('../engine.js');

test('fc-list cap is flagged truncated with total count', () => {
  const lines = [];
  for (let i = 0; i < core.MAX_FONTS + 3; i++) {
    lines.push(`/usr/share/fonts/f${i}.ttf\tFamily${i}\tRegular\tTrueType\tFamily${i}`);
  }
  const meta = core.parseFcListMeta(lines.join('\n'), '/home/tester');
  assert.equal(meta.fonts.length, core.MAX_FONTS);
  assert.equal(meta.truncated, true);
  assert.equal(meta.total, core.MAX_FONTS + 3);
  assert.equal(core.parseFcList(lines.slice(0, 2).join('\n'), '/home/tester').length, 2);
});

test('listFonts surfaces truncated/totalFonts from a fake fc-list', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ff-audit-'));
  const bin = path.join(dir, 'fc-list');
  fs.writeFileSync(bin, '#!/bin/sh\nprintf "%s\\n" ' +
    '"/usr/share/fonts/a.ttf\tAlpha\tRegular\tTrueType\tAlpha" ' +
    '"/usr/share/fonts/b.ttf\tBeta\tRegular\tTrueType\tBeta"\n', { mode: 0o755 });
  const r = await engine.listFonts({ home: dir, fcListBin: bin });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.truncated, false);
  assert.equal(r.totalFonts, 2);
  assert.equal(r.fonts.length, 2);
});
