'use strict';
/* FontForge UI-smoke stub preload by A.R.J. Seeded data, including
   hostile strings that must render escaped, never as markup. */
const { contextBridge } = require('electron');
const hostile = '<script>alert(1)</script>';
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
];
let settings = { reducedMotion: false, previewText: 'The quick brown fox 0123456789',
  previewSize: 40, previewWeight: 400, favorites: ['DejaVu Sans'] };
contextBridge.exposeInMainWorld('fontForge', {
  list: async () => ({ ok: true, fonts,
    summary: { total: 6, families: 4, user: 1, system: 4, other: 1, favorites: 1, duplicateGroups: 1 },
    duplicates: [{ family: 'Alpha', style: 'Bold', count: 2,
      files: ['/home/test/.local/share/fonts/Alpha-Bold.ttf', '/usr/share/fonts/alpha/Alpha-Bold.ttf'],
      scopes: ['system', 'user'] }],
    userFontDir: '/home/test/.local/share/fonts' }),
  install: async () => ({ ok: false, needsConfirm: true, confirmId: 'install-test',
    fileName: 'Alpha-Bold.ttf', error: 'Alpha-Bold.ttf already exists in your fonts directory.' }),
  installConfirm: async () => ({ ok: true, fileName: 'Alpha-Bold.ttf', sizeBytes: 120000, cacheWarning: null }),
  remove: async () => ({ ok: true, cacheWarning: null }),
  exportList: async () => ({ ok: true, filePath: '/tmp/fontforge-fonts.txt', count: 6 }),
  settingsGet: async () => settings,
  settingsSet: async s => { settings = { ...settings, ...s }; return settings; },
  cancel: async () => ({ ok: true }),
  openGithub: async () => {},
});
