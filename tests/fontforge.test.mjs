// FontForge unit tests by A.R.J. Pure core logic plus hostile inputs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const core = createRequire(import.meta.url)('../core.js');

const SAMPLE = [
  '/home/u/.local/share/fonts/Alpha-Bold.ttf\tAlpha\tBold\tTrueType\tAlpha Bold',
  '/home/u/.fonts/Alpha-Regular.ttf\tAlpha\tRegular\tTrueType\tAlpha',
  '/usr/share/fonts/Beta.otf\tBeta, Beta Alt\tRegular,Book\tCFF\tBeta',
  '/usr/share/fonts/BetaCopy.otf\tBeta\tRegular\tCFF\tBeta',
  '/opt/fonts/Gamma.woff2\tGamma\tItalic\tWOFF2\tGamma Italic',
  'relative/path.ttf\tNope\tRegular\tTrueType\tNope',
  'garbage line without tabs',
  '/usr/share/fonts/<script>alert(1)</script>.ttf\t<script>alert(1)</script>\tRegular\tTrueType\tX',
  '',
].join('\n');

test('parseFcList parses, scopes, dedupes, and sanitizes', () => {
  const fonts = core.parseFcList(SAMPLE + SAMPLE.split('\n')[0] + '\n', '/home/u');
  assert.equal(fonts.length, 6);
  const alphaBold = fonts.find(f => f.style === 'Bold');
  assert.equal(alphaBold.scope, 'user');
  assert.equal(fonts.find(f => f.file.includes('.fonts')).scope, 'user');
  assert.equal(fonts.find(f => f.family === 'Beta').scope, 'system');
  assert.equal(fonts.find(f => f.family === 'Gamma').scope, 'other');
  assert.ok(!fonts.some(f => f.family.includes('<') || f.family.includes('>')));
  assert.deepEqual(core.parseFcList(null, '/home/u'), []);
  assert.deepEqual(core.parseFcList(42, '/home/u'), []);
});

test('summarize and duplicate detection', () => {
  const fonts = core.parseFcList(SAMPLE, '/home/u');
  const s = core.summarize(fonts, ['Alpha']);
  assert.equal(s.total, 6);
  assert.equal(s.user, 2);
  assert.equal(s.system, 3);
  assert.equal(s.other, 1);
  assert.equal(s.favorites, 1);
  const dups = core.duplicateGroups(fonts);
  assert.equal(dups.length, 1);
  assert.equal(dups[0].family, 'Beta');
  assert.equal(dups[0].count, 2);
  // Different styles of one family are not duplicates.
  assert.ok(!dups.some(d => d.family === 'Alpha'));
});

test('filterFonts search, scope, format, favorites, sort', () => {
  const fonts = core.parseFcList(SAMPLE, '/home/u');
  fonts.forEach((f, i) => { f.sizeBytes = (i + 1) * 1000; });
  assert.equal(core.filterFonts(fonts, { query: 'alpha bold' }).length, 1);
  assert.equal(core.filterFonts(fonts, { query: 'ALPHA' }).length, 2);
  assert.equal(core.filterFonts(fonts, { scope: 'user' }).length, 2);
  assert.equal(core.filterFonts(fonts, { scope: 'bogus' }).length, 6);
  assert.equal(core.filterFonts(fonts, { format: 'CFF' }).length, 2);
  assert.equal(core.filterFonts(fonts, { favoritesOnly: true, favorites: ['beta'] }).length, 2);
  assert.equal(core.filterFonts(fonts, { query: '"; rm -rf' }).length, 0);
  const desc = core.filterFonts(fonts, { sort: 'size-desc' });
  assert.ok(desc[0].sizeBytes >= desc[desc.length - 1].sizeBytes);
});

test('validateFontMagic accepts real magics and rejects fakes', () => {
  const ttf = Buffer.from([0x00, 0x01, 0x00, 0x00, 0, 0]);
  const otto = Buffer.from('OTTOxxxx');
  const woff2 = Buffer.concat([Buffer.from('wOF2'), Buffer.alloc(44)]);
  const elf = Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0, 0]);
  assert.equal(core.validateFontMagic(ttf, 'ttf').ok, true);
  assert.equal(core.validateFontMagic(otto, 'otf').ok, true);
  assert.equal(core.validateFontMagic(otto, 'ttf').ok, true);
  assert.equal(core.validateFontMagic(woff2, 'woff2').ok, true);
  assert.equal(core.validateFontMagic(elf, 'ttf').ok, false);
  assert.equal(core.validateFontMagic(ttf, 'woff2').ok, false);
  assert.equal(core.validateFontMagic(woff2, 'ttf').ok, false);
  assert.equal(core.validateFontMagic(Buffer.from('ttcfxxxx'), 'ttf').ok, false);
  assert.equal(core.validateFontMagic(ttf, 'exe').ok, false);
  assert.equal(core.validateFontMagic(Buffer.alloc(2), 'ttf').ok, false);
  assert.equal(core.validateFontMagic(null, 'ttf').ok, false);
});

test('validateFontSize caps', () => {
  assert.equal(core.validateFontSize(127).ok, false);
  assert.equal(core.validateFontSize(128).ok, true);
  assert.equal(core.validateFontSize(core.MAX_FONT_BYTES).ok, true);
  assert.equal(core.validateFontSize(core.MAX_FONT_BYTES + 1).ok, false);
  assert.equal(core.validateFontSize(NaN).ok, false);
});

test('sanitizeFontFilename neutralizes hostile names', () => {
  assert.equal(core.sanitizeFontFilename('My Font (1).TTF'), 'My-Font-1.ttf');
  assert.equal(core.sanitizeFontFilename('../../etc/passwd.ttf'), 'passwd.ttf');
  assert.equal(core.sanitizeFontFilename('..\\..\\evil.otf'), 'evil.otf');
  assert.equal(core.sanitizeFontFilename('.hidden.ttf'), 'hidden.ttf');
  assert.equal(core.sanitizeFontFilename('-rf.ttf'), 'rf.ttf');
  assert.equal(core.sanitizeFontFilename('font.ttf;rm'), null);
  assert.equal(core.sanitizeFontFilename('font.exe'), null);
  assert.equal(core.sanitizeFontFilename('.ttf'), null);
  assert.equal(core.sanitizeFontFilename(''), null);
  assert.equal(core.sanitizeFontFilename(null), null);
  assert.equal(core.sanitizeFontFilename('a'.repeat(200) + '.woff2').length <= 102, true);
  assert.ok(!core.sanitizeFontFilename('a/b/c.ttf').includes('/'));
});

test('scope and path containment', () => {
  assert.equal(core.classifyScope('/home/u/.local/share/fonts/x.ttf', '/home/u'), 'user');
  assert.equal(core.classifyScope('/home/u/.local/share/fonts2/x.ttf', '/home/u'), 'other');
  assert.equal(core.classifyScope('/usr/share/fonts/x.ttf', '/home/u'), 'system');
  assert.equal(core.classifyScope('/etc/passwd', '/home/u'), 'other');
  assert.equal(core.isPathInside('/a/b/c', '/a/b'), true);
  assert.equal(core.isPathInside('/a/b', '/a/b'), false);
  assert.equal(core.isPathInside('/a/bc', '/a/b'), false);
  assert.equal(core.isPathInside('/a/../etc/passwd', '/a'), false);
});

test('validateSettings clamps and cleans', () => {
  const s = core.validateSettings({ reducedMotion: true, previewText: '  Hi <b>there</b>  ',
    previewSize: 9999, previewWeight: 450, favorites: ['Alpha', 'alpha', '', 42, 'Beta'] });
  assert.equal(s.reducedMotion, true);
  assert.ok(!s.previewText.includes('<'));
  assert.equal(s.previewSize, 120);
  assert.equal(s.previewWeight, 400);
  assert.deepEqual(s.favorites, ['Alpha', 'Beta']);
  const d = core.validateSettings(null);
  assert.equal(d.previewSize, 40);
  assert.equal(d.previewWeight, 400);
  assert.ok(d.previewText.length > 0);
  assert.equal(core.validateSettings({ previewSize: 1 }).previewSize, 12);
  assert.equal(core.validateSettings({ previewWeight: 700 }).previewWeight, 700);
});

test('export builders contain real data and counts', () => {
  const fonts = core.parseFcList(SAMPLE, '/home/u');
  fonts.forEach(f => { f.sizeBytes = 2048; });
  const text = core.buildExportText(fonts, { exportedAt: '2026-12-16T00:00:00.000Z' });
  assert.ok(text.includes('FontForge font list'));
  assert.ok(text.includes('Alpha — Bold'));
  assert.ok(text.includes('2 KiB'));
  const json = core.buildExportJson(fonts, { exportedAt: 'x', favorites: ['Alpha'] });
  assert.equal(json.count, 6);
  assert.equal(json.duplicates.length, 1);
  assert.equal(json.fonts[0].scope !== undefined, true);
});

test('formatBytes and job ids', () => {
  assert.equal(core.formatBytes(512), '512 B');
  assert.equal(core.formatBytes(2048), '2 KiB');
  assert.equal(core.formatBytes(null), 'Unknown');
  assert.equal(core.validateJobId({ jobId: 'list-abc123' }), 'list-abc123');
  assert.equal(core.validateJobId({ jobId: '../etc' }), null);
  assert.equal(core.validateJobId(null), null);
});
