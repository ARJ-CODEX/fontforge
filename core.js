'use strict';
/* FontForge core by A.R.J. Pure parsing, validation, and formatting.
   No I/O, no shell, no network. Shared by main process and tests. */
const path = require('path');

const MAX_FONTS = 20000;
const MAX_FONT_BYTES = 64 * 1024 * 1024;
const MIN_FONT_BYTES = 128;
const FONT_EXTENSIONS = ['ttf', 'otf', 'woff', 'woff2', 'ttc', 'otc'];
const FONT_FORMATS_LABEL = '.ttf, .otf, .woff, .woff2, .ttc, and .otc';
const PREVIEW_WEIGHTS = [100, 200, 300, 400, 500, 600, 700, 800, 900];
const collator = new Intl.Collator('en-US');
const VERSION = '1.0.3';
const DEFAULT_PREVIEW_TEXT = 'The quick brown fox jumps over the lazy dog 0123456789';

/* Apostrophes are legitimate in family names (rendering uses textContent
   and CSSOM-escaped font-family, so they are safe); double quotes,
   backslashes, angle brackets and backticks are stripped from names. */
const BAD_CHARS = /[\u0000-\u001f\u007f"\\<>`]/;
function sliceCodePoints(value, max) {
  // Never split a surrogate pair: a lone surrogate corrupts JSON export
  // and CSS values downstream. Iterate lazily and stop at max instead
  // of spreading the whole string: a hostile multi-megabyte family
  // name must not allocate an array of millions of code points just
  // to keep the first 120.
  let out = '', count = 0;
  for (const ch of value) {
    if (count >= max) break;
    out += ch; count++;
  }
  return out;
}
/* Bound the input scanned for a short cleaned field. Legitimate names
   are far below this; without it a hostile fc-list line or settings
   payload forces regex scans over megabytes for a 120-char result. */
function boundedInput(value) {
  if (value.length <= 8192) return value;
  const cut = value.slice(0, 8192);
  const last = cut.charCodeAt(cut.length - 1);
  return last >= 0xd800 && last <= 0xdbff ? cut.slice(0, -1) : cut;
}
function cleanText(value, max) {
  if (typeof value !== 'string') return '';
  value = boundedInput(value);
  // Fast path: most font names need no cleaning at all.
  if (!BAD_CHARS.test(value) && !/\s\s|^\s|\s$/.test(value))
    return sliceCodePoints(value, max);
  // Strip control characters and characters that could break CSS strings or markup.
  return sliceCodePoints(
    value.replace(/[\u0000-\u001f\u007f"\\<>`]/g, ' ').replace(/\s+/g, ' ').trim(), max);
}
/* Preview text is the user's own text, rendered only via textContent:
   preserve apostrophes, quotes and backslashes exactly; strip only
   control characters and markup brackets. */
function cleanPreviewText(value, max) {
  if (typeof value !== 'string') return '';
  return sliceCodePoints(
    boundedInput(value).replace(/[\u0000-\u001f\u007f<>`]/g, ' ').replace(/\s+/g, ' ').trim(), max);
}

const userDirsCache = new Map();
function userFontDirs(home, xdgDataHome) {
  if (typeof home !== 'string' || !path.isAbsolute(home)) return [];
  /* fontconfig's user dir is $XDG_DATA_HOME/fonts when XDG_DATA_HOME is
     set (absolute per XDG spec), else ~/.local/share/fonts. Installing
     into the default while XDG points elsewhere was a silent no-op:
     fc-list never saw the font yet install reported success. */
  const xdg = typeof xdgDataHome === 'string' && path.isAbsolute(xdgDataHome)
    ? xdgDataHome : '';
  const key = home + '\0' + xdg;
  if (!userDirsCache.has(key)) {
    const dirs = [];
    if (xdg) dirs.push(path.join(xdg, 'fonts'));
    const fallback = path.join(home, '.local', 'share', 'fonts');
    if (!dirs.includes(fallback)) dirs.push(fallback);
    dirs.push(path.join(home, '.fonts'));
    userDirsCache.set(key, dirs);
  }
  return userDirsCache.get(key);
}
function primaryUserFontDir(home, xdgDataHome) {
  return userFontDirs(home, xdgDataHome)[0] || '';
}

function isPathInside(child, parent) {
  if (typeof child !== 'string' || typeof parent !== 'string') return false;
  const rel = path.relative(path.resolve(parent), path.resolve(child));
  return rel !== '' && !rel.startsWith('..' + path.sep) && rel !== '..' && !path.isAbsolute(rel);
}

const SYSTEM_FONT_DIRS = ['/usr/share/fonts', '/usr/local/share/fonts', '/etc/fonts'];
function hasDirPrefix(file, dir) {
  // Prefix check with a separator boundary. fc-list paths are absolute and
  // normalized; security-critical containment (install/remove) still uses
  // isPathInside with full path resolution.
  return file.length > dir.length && file.startsWith(dir) && file[dir.length] === '/';
}
function classifyScope(file, home, xdgDataHome) {
  if (typeof file !== 'string' || !file.startsWith('/')) return 'other';
  for (const dir of userFontDirs(home, xdgDataHome)) if (hasDirPrefix(file, dir)) return 'user';
  for (const dir of SYSTEM_FONT_DIRS) if (hasDirPrefix(file, dir)) return 'system';
  return 'other';
}

function extensionOf(name) {
  if (typeof name !== 'string') return '';
  const dot = name.lastIndexOf('.');
  if (dot < 0 || dot === name.length - 1) return '';
  const ext = name.slice(dot + 1);
  return /^[A-Za-z0-9]+$/.test(ext) ? ext.toLowerCase() : '';
}

/* Parse `fc-list --format=%{file}\t%{family}\t%{style}\t%{fontformat}\t%{fullname}\n`.
   Malformed lines are skipped, never guessed. Output is capped. */
function parseFcList(text, home, xdgDataHome) {
  return parseFcListMeta(text, home, xdgDataHome).fonts;
}
function parseFcListMeta(text, home, xdgDataHome) {
  if (typeof text !== 'string') return { fonts: [], truncated: false, total: 0 };
  const fonts = [];
  const seen = new Set();
  let total = 0;
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    // A legitimate line is a capped path plus short names; a hostile
    // megabyte-long line is skipped whole instead of being split and
    // scanned field by field.
    if (line.length > 65536) continue;
    const parts = line.split('\t');
    if (parts.length < 4) continue;
    const file = parts[0].trim();
    // Cap path length: a hostile fc-list line must not push a megabyte
    // string into IPC, the DOM, and exports as a "font file".
    if (!path.isAbsolute(file) || file.length > 4096 ||
        /[\u0000-\u001f\u007f]/.test(file)) continue;
    const families = parts[1].split(',').map(s => cleanText(s, 120)).filter(Boolean);
    const styles = parts[2].split(',').map(s => cleanText(s, 80)).filter(Boolean);
    if (!families.length) continue;
    const family = families[0];
    const style = styles[0] || 'Regular';
    // JSON tuple id: a '|' join merged distinct faces whose family/style
    // contained the separator (fresh3 finding C).
    const id = JSON.stringify([file, family, style]);
    if (seen.has(id)) continue;
    seen.add(id);
    total++;
    if (fonts.length >= MAX_FONTS) continue; // count all, keep capped list
    fonts.push({
      id, file, family, families, style, styles,
      format: cleanText(parts[3], 40) || 'Unknown',
      fullName: cleanText(parts[4] || '', 160) || (family + ' ' + style),
      extension: extensionOf(file),
      scope: classifyScope(file, home, xdgDataHome),
      sizeBytes: null, symlink: false,
    });
  }
  fonts.sort((a, b) => collator.compare(a.family, b.family) ||
    collator.compare(a.style, b.style) || collator.compare(a.file, b.file));
  return { fonts, truncated: total > fonts.length, total };
}

function summarize(fonts, favorites) {
  const families = new Set(fonts.map(f => f.family.toLowerCase()));
  return {
    total: fonts.length,
    families: families.size,
    user: fonts.filter(f => f.scope === 'user').length,
    system: fonts.filter(f => f.scope === 'system').length,
    other: fonts.filter(f => f.scope === 'other').length,
    favorites: (favorites || []).length,
    duplicateGroups: duplicateGroups(fonts).length,
  };
}

/* A duplicate group is the same family and style provided by more than
   one distinct file. Multiple styles of one family are not duplicates. */
function duplicateGroups(fonts) {
  const map = new Map();
  for (const f of fonts || []) {
    const key = JSON.stringify([f.family.toLowerCase(), f.style.toLowerCase()]);
    if (!map.has(key)) map.set(key, { family: f.family, style: f.style, files: new Set(), scopes: new Set() });
    const g = map.get(key);
    g.files.add(f.file); g.scopes.add(f.scope);
  }
  return [...map.values()].filter(g => g.files.size > 1)
    .map(g => {
      const files = [...g.files].sort();
      // Cap the disclosed file list per group (count stays true and the
      // omission is disclosed) so one hostile group cannot freeze IPC/DOM.
      return { family: g.family, style: g.style, count: g.files.size,
        files: files.slice(0, 100), filesOmitted: Math.max(0, files.length - 100),
        scopes: [...g.scopes].sort() };
    })
    .sort((a, b) => collator.compare(a.family, b.family) || collator.compare(a.style, b.style));
}

function duplicateKeys(fonts) {
  return new Set(duplicateGroups(fonts).map(g =>
    JSON.stringify([g.family.toLowerCase(), g.style.toLowerCase()])));
}

function filterFonts(fonts, opts) {
  const o = opts || {};
  const query = cleanText(typeof o.query === 'string' ? o.query : '', 120).toLowerCase();
  const scope = ['all', 'user', 'system', 'other'].includes(o.scope) ? o.scope : 'all';
  const format = typeof o.format === 'string' ? o.format : 'all';
  const favorites = new Set((Array.isArray(o.favorites) ? o.favorites.slice(0, 10000) : [])
    .map(s => String(s).slice(0, 512).toLowerCase()));
  let out = (fonts || []).filter(f => {
    if (scope !== 'all' && f.scope !== scope) return false;
    if (format !== 'all' && f.format !== format) return false;
    if (o.favoritesOnly && !favorites.has(f.family.toLowerCase())) return false;
    if (query) {
      const hay = (f.family + ' ' + f.style + ' ' + f.fullName + ' ' + f.file).toLowerCase();
      if (!query.split(' ').every(word => hay.includes(word))) return false;
    }
    return true;
  });
  const sort = ['family', 'size-desc', 'size-asc', 'scope'].includes(o.sort) ? o.sort : 'family';
  if (sort === 'size-desc') out.sort((a, b) => (b.sizeBytes || 0) - (a.sizeBytes || 0));
  else if (sort === 'size-asc') out.sort((a, b) => (a.sizeBytes || 0) - (b.sizeBytes || 0));
  else if (sort === 'scope') out.sort((a, b) => a.scope.localeCompare(b.scope) ||
    collator.compare(a.family, b.family));
  return out;
}

/* Magic-byte validation. Extension alone is never trusted. */
function validateFontMagic(buffer, extension) {
  const ext = String(extension || '').toLowerCase();
  if (!FONT_EXTENSIONS.includes(ext))
    return { ok: false, error: 'Only ' + FONT_FORMATS_LABEL + ' font files can be installed.' };
  if (!Buffer.isBuffer(buffer) || buffer.length < 4)
    return { ok: false, error: 'The file is too small to be a font.' };
  const tag = buffer.subarray(0, 4).toString('latin1');
  const sfnt = buffer[0] === 0x00 && buffer[1] === 0x01 && buffer[2] === 0x00 && buffer[3] === 0x00;
  if (ext === 'woff' || ext === 'woff2') {
    const want = ext === 'woff' ? 'wOFF' : 'wOF2';
    // Header is 44 (WOFF) / 48 (WOFF2) bytes; a shorter head is truncated.
    if (buffer.length < (ext === 'woff' ? 44 : 48))
      return { ok: false, error: 'The file is truncated and is not a complete ' + ext.toUpperCase() + ' font.' };
    return tag === want ? { ok: true, format: ext.toUpperCase() }
      : { ok: false, error: 'The file contents are not ' + ext.toUpperCase() + ', despite the .' + ext + ' name.' };
  }
  if (ext === 'ttc' || ext === 'otc') {
    if (tag !== 'ttcf')
      return { ok: false, error: 'The file contents are not a font collection, despite the .' + ext + ' name.' };
    // ttcf header: tag, version (4), numFonts uint32 BE at offset 8.
    if (buffer.length < 12)
      return { ok: false, error: 'The font collection file is truncated.' };
    const numFonts = buffer.readUInt32BE(8);
    if (numFonts < 1 || numFonts > 512)
      return { ok: false, error: 'The font collection declares an invalid number of faces.' };
    return { ok: true, format: ext === 'ttc' ? 'TrueType Collection' : 'OpenType Collection' };
  }
  if (tag === 'ttcf')
    return { ok: false, error: 'That file is a font collection; name it .ttc or .otc so every face is installed.' };
  if (sfnt || tag === 'true') return { ok: true, format: 'TrueType' };
  if (tag === 'OTTO') return { ok: true, format: 'CFF (OpenType)' };
  return { ok: false, error: 'The file contents do not match a TrueType or OpenType font.' };
}
function validateFontSize(sizeBytes) {
  if (!Number.isFinite(sizeBytes) || sizeBytes < MIN_FONT_BYTES)
    return { ok: false, error: 'The file is too small to be a font (minimum 128 bytes).' };
  if (sizeBytes > MAX_FONT_BYTES)
    return { ok: false, error: 'The file is larger than the 64 MiB install limit.' };
  return { ok: true };
}

/* Produce a safe destination file name, or null. Path separators, leading
   dots/dashes, and unusual characters never reach the fonts directory. */
function sanitizeFontFilename(name) {
  if (typeof name !== 'string' || !name || /[\u0000-\u001f\u007f]/.test(name)) return null;
  const base = name.split(/[\\/]/).pop();
  const ext = extensionOf(base);
  if (!FONT_EXTENSIONS.includes(ext)) return null;
  let stem = base.slice(0, base.length - ext.length - 1);
  // Unicode letters/numbers are kept (a font named in its own script
  // must still install); separators, controls, bidi overrides and
  // other punctuation become dashes, so the result is always one
  // plain file name inside the fonts directory.
  stem = stem.normalize('NFC').replace(/[^\p{L}\p{N}._-]+/gu, '-').replace(/-{2,}/g, '-')
    .replace(/^[.\-_]+/, '').replace(/[.\-_]+$/, '');
  if (!stem || !/[\p{L}\p{N}]/u.test(stem)) return null;
  stem = sliceCodePoints(stem, 96);
  // 96 code points of a 3-byte script exceed the 255-byte filename cap.
  while (stem && Buffer.byteLength(stem, 'utf8') > 200)
    stem = stem.slice(0, -1);
  stem = stem.replace(/[.\-_]+$/, '');
  if (!stem) return null;
  return stem + '.' + ext;
}

/* Removal is limited to font files. Anything else that happens to live
   in a user fonts directory (notes, caches, configs) is never deleted,
   even if a compromised renderer asks with the exact file name. */
const REMOVABLE_FONT_EXTENSIONS = ['ttf', 'otf', 'woff', 'woff2', 'ttc', 'otc',
  'pfb', 'pfa', 'bdf', 'pcf', 'dfont'];
function isRemovableFontFilename(name) {
  if (typeof name !== 'string' || !name || name.includes('/') || /[\u0000-\u001f\u007f]/.test(name))
    return false;
  if (/\.pcf\.gz$/i.test(name)) return true;
  return REMOVABLE_FONT_EXTENSIONS.includes(extensionOf(name));
}

function validateSettings(input) {
  const o = input && typeof input === 'object' ? input : {};
  const favorites = [];
  if (Array.isArray(o.favorites)) {
    // Cap the scan as well as the result, and dedupe with a Set: a
    // hostile settings payload of 200,000 duplicates must not turn
    // validation into a quadratic scan. 500 favorites are kept.
    const seenFav = new Set();
    for (const item of o.favorites.slice(0, 10000)) {
      if (favorites.length >= 500) break;
      const name = cleanText(typeof item === 'string' ? item : '', 120);
      const key = name.toLowerCase();
      if (name && !seenFav.has(key)) { seenFav.add(key); favorites.push(name); }
    }
  }
  const size = Number(o.previewSize);
  const weight = Number(o.previewWeight);
  return {
    reducedMotion: o.reducedMotion === true,
    previewText: typeof o.previewText === 'string'
      ? cleanPreviewText(o.previewText, 200) : DEFAULT_PREVIEW_TEXT,
    previewSize: Number.isFinite(size) ? Math.min(120, Math.max(12, Math.round(size))) : 40,
    previewWeight: PREVIEW_WEIGHTS.includes(weight) ? weight : 400,
    favorites,
    collections: validateCollections(o.collections),
  };
}

function validateJobId(input) {
  const id = input && typeof input === 'object' ? input.jobId : input;
  return typeof id === 'string' && /^[A-Za-z0-9-]{1,64}$/.test(id) ? id : null;
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return 'Unknown';
  if (bytes < 1024) return bytes.toLocaleString('en-US') + ' B';
  const units = ['KiB', 'MiB', 'GiB'];
  let value = bytes / 1024, i = 0;
  while (value >= 1024 && i < units.length - 1) { value /= 1024; i++; }
  return value.toLocaleString('en-US', { maximumFractionDigits: value >= 100 ? 0 : 1 }) + ' ' + units[i];
}

function buildExportText(fonts, meta) {
  const m = meta || {};
  const lines = [
    'FontForge font list',
    'Exported: ' + (m.exportedAt || ''),
    'Fonts: ' + fonts.length.toLocaleString('en-US'),
  ];
  if (m.truncated)
    lines.push('Truncated: only the first ' + fonts.length.toLocaleString('en-US') +
      ' of ' + Number(m.totalFonts || fonts.length).toLocaleString('en-US') +
      ' fonts are listed (safety cap).');
  lines.push('');
  for (const f of fonts) {
    lines.push(f.family + ' — ' + f.style);
    lines.push('  File: ' + f.file);
    lines.push('  Format: ' + f.format + ' · Scope: ' + f.scope +
      ' · Size: ' + formatBytes(f.sizeBytes));
  }
  return lines.join('\n') + '\n';
}

function buildExportJson(fonts, meta) {
  const m = meta || {};
  return {
    app: 'FontForge', version: VERSION, owner: 'A.R.J',
    exportedAt: m.exportedAt || null,
    count: fonts.length,
    truncated: m.truncated === true,
    totalFonts: Number.isFinite(m.totalFonts) ? m.totalFonts : fonts.length,
    summary: summarize(fonts, m.favorites || []),
    duplicates: duplicateGroups(fonts),
    fonts: fonts.map(f => ({ family: f.family, style: f.style, fullName: f.fullName,
      file: f.file, format: f.format, extension: f.extension, scope: f.scope,
      sizeBytes: f.sizeBytes })),
  };
}

/* Collections (competitor paid feature, free here): named family sets.
   Bounded, deduped, migration-safe: old settings without the field
   validate to an empty list and favorites are preserved untouched. */
function validateCollections(input) {
  const out = [];
  if (!Array.isArray(input)) return out;
  const seenNames = new Set();
  for (const item of input.slice(0, 100)) {
    if (!item || typeof item !== 'object') continue;
    const name = cleanText(typeof item.name === 'string' ? item.name : '', 60);
    if (!name || seenNames.has(name.toLowerCase())) continue;
    seenNames.add(name.toLowerCase());
    const families = [];
    const seen = new Set();
    if (Array.isArray(item.families)) {
      for (const f of item.families.slice(0, 2000)) {
        const fam = cleanText(typeof f === 'string' ? f : '', 120);
        if (fam && !seen.has(fam.toLowerCase())) { seen.add(fam.toLowerCase()); families.push(fam); }
        if (families.length >= 500) break;
      }
    }
    out.push({ name, families });
    if (out.length >= 50) break;
  }
  return out;
}
function escapeHtml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
/* Printable specimen (competitor paid feature, free here). Every font
   name and the preview text are HTML-escaped; direction is automatic
   per sample so Arabic/Persian specimens render right-to-left. */
function buildSpecimenHtml(fonts, meta) {
  const m = meta || {};
  const text = escapeHtml(cleanPreviewText(
    typeof m.previewText === 'string' && m.previewText ? m.previewText : DEFAULT_PREVIEW_TEXT, 200));
  const rows = (fonts || []).slice(0, 2000).map(f => {
    const fam = escapeHtml(f.family);
    return '<section><h2>' + fam + ' — ' + escapeHtml(f.style) + '</h2>' +
      '<p class="meta">' + escapeHtml(f.format) + ' · ' + escapeHtml(f.scope) + ' · ' +
      escapeHtml(f.file) + '</p>' +
      '<p class="sample" dir="auto" style="font-family:&quot;' + fam.replace(/&quot;/g, '') +
      '&quot;,sans-serif">' + text + '</p></section>';
  }).join('\n');
  return '<!DOCTYPE html>\n<html lang="en"><head><meta charset="utf-8">' +
    '<title>FontForge specimen</title><style>body{font-family:sans-serif;margin:40px;color:#111}' +
    'section{border-bottom:1px solid #ccc;padding:16px 0}h2{font-size:16px;margin:0}' +
    '.meta{color:#555;font-size:12px}.sample{font-size:36px;margin:8px 0;overflow-wrap:anywhere}' +
    '@media print{section{break-inside:avoid}}</style></head><body>' +
    '<h1>FontForge specimen</h1><p>Exported: ' + escapeHtml(m.exportedAt || '') +
    ' · Fonts: ' + (fonts || []).length.toLocaleString('en-US') +
    ((fonts || []).length > 2000
      ? ' · Showing the first 2,000 fonts (specimen limit)' : '') +
    '</p>\n' + rows +
    '\n</body></html>\n';
}
/* Library backup/restore (competitor paid feature, free here): only
   FontForge settings data, validated on the way back in. */
function buildBackup(settings, exportedAt) {
  return { app: 'FontForge', kind: 'fontforge-library-backup', version: 1,
    exportedAt: exportedAt || null, settings: validateSettings(settings) };
}
function parseBackup(input) {
  if (!input || typeof input !== 'object' || input.app !== 'FontForge' ||
      input.kind !== 'fontforge-library-backup' || !input.settings ||
      typeof input.settings !== 'object')
    return null;
  return validateSettings(input.settings);
}

module.exports = {
  VERSION, MAX_FONTS, MAX_FONT_BYTES, MIN_FONT_BYTES, FONT_EXTENSIONS, PREVIEW_WEIGHTS,
  DEFAULT_PREVIEW_TEXT, cleanText, cleanPreviewText, sliceCodePoints,
  REMOVABLE_FONT_EXTENSIONS, isRemovableFontFilename,
  userFontDirs, primaryUserFontDir, isPathInside,
  classifyScope, extensionOf, parseFcList, parseFcListMeta, summarize, duplicateGroups, duplicateKeys,
  filterFonts, validateFontMagic, validateFontSize, sanitizeFontFilename,
  validateSettings, validateCollections, validateJobId, formatBytes, buildExportText, buildExportJson,
  buildSpecimenHtml, buildBackup, parseBackup, escapeHtml, FONT_FORMATS_LABEL,
};
