'use strict';
/* FontForge core by A.R.J. Pure parsing, validation, and formatting.
   No I/O, no shell, no network. Shared by main process and tests. */
const path = require('path');

const MAX_FONTS = 20000;
const MAX_FONT_BYTES = 64 * 1024 * 1024;
const MIN_FONT_BYTES = 128;
const FONT_EXTENSIONS = ['ttf', 'otf', 'woff2'];
const PREVIEW_WEIGHTS = [100, 200, 300, 400, 500, 600, 700, 800, 900];
const collator = new Intl.Collator('en-US');
const DEFAULT_PREVIEW_TEXT = 'The quick brown fox jumps over the lazy dog 0123456789';

const BAD_CHARS = /[\u0000-\u001f\u007f"'\\<>`]/;
function cleanText(value, max) {
  if (typeof value !== 'string') return '';
  // Fast path: most font names need no cleaning at all.
  if (!BAD_CHARS.test(value) && !/\s\s|^\s|\s$/.test(value))
    return value.slice(0, max);
  // Strip control characters and characters that could break CSS strings or markup.
  return value.replace(/[\u0000-\u001f\u007f"'\\<>`]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

const userDirsCache = new Map();
function userFontDirs(home) {
  if (typeof home !== 'string' || !path.isAbsolute(home)) return [];
  if (!userDirsCache.has(home))
    userDirsCache.set(home,
      [path.join(home, '.local', 'share', 'fonts'), path.join(home, '.fonts')]);
  return userDirsCache.get(home);
}
function primaryUserFontDir(home) { return userFontDirs(home)[0] || ''; }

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
function classifyScope(file, home) {
  if (typeof file !== 'string' || !file.startsWith('/')) return 'other';
  for (const dir of userFontDirs(home)) if (hasDirPrefix(file, dir)) return 'user';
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
function parseFcList(text, home) {
  return parseFcListMeta(text, home).fonts;
}
function parseFcListMeta(text, home) {
  if (typeof text !== 'string') return { fonts: [], truncated: false, total: 0 };
  const fonts = [];
  const seen = new Set();
  let total = 0;
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    const parts = line.split('\t');
    if (parts.length < 4) continue;
    const file = parts[0].trim();
    if (!path.isAbsolute(file) || /[\u0000-\u001f\u007f]/.test(file)) continue;
    const families = parts[1].split(',').map(s => cleanText(s, 120)).filter(Boolean);
    const styles = parts[2].split(',').map(s => cleanText(s, 80)).filter(Boolean);
    if (!families.length) continue;
    const family = families[0];
    const style = styles[0] || 'Regular';
    const id = file + '|' + family + '|' + style;
    if (seen.has(id)) continue;
    seen.add(id);
    total++;
    if (fonts.length >= MAX_FONTS) continue; // count all, keep capped list
    fonts.push({
      id, file, family, families, style, styles,
      format: cleanText(parts[3], 40) || 'Unknown',
      fullName: cleanText(parts[4] || '', 160) || (family + ' ' + style),
      extension: extensionOf(file),
      scope: classifyScope(file, home),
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
    const key = f.family.toLowerCase() + '|' + f.style.toLowerCase();
    if (!map.has(key)) map.set(key, { family: f.family, style: f.style, files: new Set(), scopes: new Set() });
    const g = map.get(key);
    g.files.add(f.file); g.scopes.add(f.scope);
  }
  return [...map.values()].filter(g => g.files.size > 1)
    .map(g => ({ family: g.family, style: g.style, count: g.files.size,
      files: [...g.files].sort(), scopes: [...g.scopes].sort() }))
    .sort((a, b) => collator.compare(a.family, b.family) || collator.compare(a.style, b.style));
}

function duplicateKeys(fonts) {
  return new Set(duplicateGroups(fonts).map(g => g.family.toLowerCase() + '|' + g.style.toLowerCase()));
}

function filterFonts(fonts, opts) {
  const o = opts || {};
  const query = cleanText(typeof o.query === 'string' ? o.query : '', 120).toLowerCase();
  const scope = ['all', 'user', 'system', 'other'].includes(o.scope) ? o.scope : 'all';
  const format = typeof o.format === 'string' ? o.format : 'all';
  const favorites = new Set((o.favorites || []).map(s => String(s).toLowerCase()));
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
    return { ok: false, error: 'Only .ttf, .otf, and .woff2 font files can be installed.' };
  if (!Buffer.isBuffer(buffer) || buffer.length < 4)
    return { ok: false, error: 'The file is too small to be a font.' };
  const tag = buffer.subarray(0, 4).toString('latin1');
  const sfnt = buffer[0] === 0x00 && buffer[1] === 0x01 && buffer[2] === 0x00 && buffer[3] === 0x00;
  if (ext === 'woff2') {
    return tag === 'wOF2' ? { ok: true, format: 'WOFF2' }
      : { ok: false, error: 'The file contents are not WOFF2, despite the .woff2 name.' };
  }
  if (sfnt || tag === 'true') return { ok: true, format: 'TrueType' };
  if (tag === 'OTTO') return { ok: true, format: 'CFF (OpenType)' };
  if (tag === 'ttcf') return { ok: false, error: 'Font collections (.ttc) are not installed by FontForge. Install a single .ttf or .otf face instead.' };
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
  stem = stem.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/-{2,}/g, '-')
    .replace(/^[.\-_]+/, '').replace(/[.\-_]+$/, '');
  if (!stem || !/[A-Za-z0-9]/.test(stem)) return null;
  stem = stem.slice(0, 96).replace(/[.\-_]+$/, '');
  if (!stem) return null;
  return stem + '.' + ext;
}

function validateSettings(input) {
  const o = input && typeof input === 'object' ? input : {};
  const favorites = [];
  if (Array.isArray(o.favorites)) {
    for (const item of o.favorites) {
      const name = cleanText(typeof item === 'string' ? item : '', 120);
      if (name && !favorites.some(f => f.toLowerCase() === name.toLowerCase())) favorites.push(name);
      if (favorites.length >= 500) break;
    }
  }
  const size = Number(o.previewSize);
  const weight = Number(o.previewWeight);
  return {
    reducedMotion: o.reducedMotion === true,
    previewText: cleanText(typeof o.previewText === 'string' ? o.previewText : '', 200) || DEFAULT_PREVIEW_TEXT,
    previewSize: Number.isFinite(size) ? Math.min(120, Math.max(12, Math.round(size))) : 40,
    previewWeight: PREVIEW_WEIGHTS.includes(weight) ? weight : 400,
    favorites,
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
    'FontForge font list by A.R.J',
    'Exported: ' + (m.exportedAt || ''),
    'Fonts: ' + fonts.length.toLocaleString('en-US'),
    '',
  ];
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
    app: 'FontForge', version: '1.0.1', owner: 'A.R.J',
    exportedAt: m.exportedAt || null,
    count: fonts.length,
    summary: summarize(fonts, m.favorites || []),
    duplicates: duplicateGroups(fonts),
    fonts: fonts.map(f => ({ family: f.family, style: f.style, fullName: f.fullName,
      file: f.file, format: f.format, extension: f.extension, scope: f.scope,
      sizeBytes: f.sizeBytes })),
  };
}

module.exports = {
  MAX_FONTS, MAX_FONT_BYTES, MIN_FONT_BYTES, FONT_EXTENSIONS, PREVIEW_WEIGHTS,
  DEFAULT_PREVIEW_TEXT, cleanText, userFontDirs, primaryUserFontDir, isPathInside,
  classifyScope, extensionOf, parseFcList, parseFcListMeta, summarize, duplicateGroups, duplicateKeys,
  filterFonts, validateFontMagic, validateFontSize, sanitizeFontFilename,
  validateSettings, validateJobId, formatBytes, buildExportText, buildExportJson,
};
