'use strict';
/* FontForge UI-smoke stub preload by A.R.J. Seeded data, including
   hostile strings that must render escaped, never as markup. Long
   unbroken family/style/format names, paths, preview text and huge
   summary counts double as the visual-overflow audit seed (2026-12-17). */
const { contextBridge } = require('electron');
const hostile = '<script>alert(1)</script>';
const LONG = 'extremely-long-unbroken-hostile-label-that-must-never-overflow-its-frame-0123456789';
function font(file, family, style, format, scope, sizeBytes) {
  return { id: file + '|' + family + '|' + style, file, family, families: [family],
    style, styles: [style], format, fullName: family + ' ' + style,
    extension: file.split('.').pop(), scope, sizeBytes, symlink: false };
}
const fonts = [
  font('/home/test/.local/share/fonts/Alpha-Bold.ttf', 'Alpha', 'Bold', 'TrueType', 'user', 120000),
  font('/usr/share/fonts/alpha/Alpha-Bold.ttf', 'Alpha', 'Bold', 'TrueType', 'system', 121000),
  font('/usr/share/fonts/dejavu/DejaVuSans.ttf', 'DejaVu Sans', 'Book', 'TrueType', 'system', 720000),
  font('/usr/share/fonts/dejavu/DejaVuSans-Bold.ttf', 'DejaVu Sans', 'Bold', 'TrueType', 'system', 705000),
  font('/usr/share/fonts/hostile/' + hostile + '.ttf', hostile, 'Regular', 'TrueType', 'system', 50000),
  font('/opt/fonts/Gamma.woff2', 'Gamma', 'Italic', 'WOFF2', 'other', 30000),
  font('/usr/share/fonts/truetype/noto/NotoNaskhArabic-Regular.ttf', 'Noto Naskh Arabic', 'Regular', 'TrueType', 'system', 200000),
  font('/usr/share/fonts/' + LONG + '/' + LONG + '.ttf', LONG, 'Bold-' + LONG,
    'TrueType-' + LONG, 'other', 9876543210987),
];
let settings = { reducedMotion: false, previewText: LONG + ' 0123456789',
  previewSize: 40, previewWeight: 400, favorites: ['DejaVu Sans', LONG],
  collections: [{ name: 'Project', families: ['DejaVu Sans', 'Noto Naskh Arabic'] }] };
contextBridge.exposeInMainWorld('fontForge', {
  list: async () => ({ ok: true, fonts,
    summary: { total: 123456789, families: 98765432, user: 1234567,
      system: 87654321, other: 7654321, favorites: 2, duplicateGroups: 1234567 },
    duplicates: [
      { family: 'Alpha', style: 'Bold', count: 2,
        files: ['/home/test/.local/share/fonts/Alpha-Bold.ttf', '/usr/share/fonts/alpha/Alpha-Bold.ttf'],
        scopes: ['system', 'user'] },
      { family: LONG, style: 'Bold-' + LONG, count: 1234567,
        files: ['/usr/share/fonts/' + LONG + '/' + LONG + '.ttf',
          '/opt/fonts/' + LONG + '/' + LONG + '.ttf'],
        scopes: ['other', 'system'] },
    ],
    userFontDir: '/home/test/.local/share/fonts/' + LONG }),
  install: async () => ({ ok: false, needsConfirm: true, confirmId: 'install-test',
    fileName: 'Alpha-Bold.ttf',
    error: 'Alpha-Bold.ttf already exists in your fonts directory. ' + LONG }),
  installConfirm: async () => ({ ok: true, fileName: 'Alpha-Bold.ttf', sizeBytes: 120000, cacheWarning: null }),
  installCancel: async () => ({ ok: true }),
  remove: async () => ({ ok: true, cacheWarning: null }),
  exportList: async () => ({ ok: true, filePath: '/tmp/' + LONG + '/fontforge-fonts.txt', count: 123456789 }),
  settingsGet: async () => settings,
  settingsSet: async s => { settings = { ...settings, ...s }; return settings; },
  cancel: async () => ({ ok: true }),
  openGithub: async () => {},
  installBatch: async () => ({ ok: true, installed: ['A.ttf'], skipped: [], failed: [], total: 1 }),
  fontInfo: async () => ({ ok: true, faces: [{ family: 'DejaVu Sans', style: 'Book',
    fullName: 'DejaVu Sans', format: 'TrueType', version: '2.37', copyright: 'Test copyright',
    license: 'Test license', foundry: 'Test', variable: false, charsetRanges: '' }] }),
  backupExport: async () => ({ ok: true, filePath: '/tmp/backup.json' }),
  backupImport: async () => ({ ok: true, settings }),
  copyText: async () => ({ ok: true }),
  onBatchProgress: () => {},
});
