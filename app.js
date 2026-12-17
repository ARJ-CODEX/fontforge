'use strict';
/* FontForge renderer by A.R.J. All font data is rendered with textContent;
   family names are quoted before use as CSS font-family values. */
const $ = s => document.querySelector(s);
const api = window.fontForge;
const PAGE = 120;

const state = {
  fonts: [], duplicates: [], summary: null, ok: false, userFontDir: '', truncated: false, totalFonts: 0,
  selectedId: null, shown: PAGE, view: 'library', history: [],
  settings: { reducedMotion: false, previewText: '', previewSize: 40, previewWeight: 400, favorites: [] },
  italic: false, loading: false, jobId: null,
};

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}
function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return 'Unknown size';
  if (bytes < 1024) return bytes.toLocaleString('en-US') + ' B';
  const units = ['KiB', 'MiB', 'GiB'];
  let v = bytes / 1024, i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return v.toLocaleString('en-US', { maximumFractionDigits: v >= 100 ? 0 : 1 }) + ' ' + units[i];
}
function fontCss(family) { return '"' + String(family).replace(/["\\]/g, '') + '", sans-serif'; }
function isFavorite(family) {
  return state.settings.favorites.some(f => f.toLowerCase() === family.toLowerCase());
}
function duplicateKeySet() {
  return new Set(state.duplicates.map(g => g.family.toLowerCase() + '|' + g.style.toLowerCase()));
}
let toastTimer = null;
function toast(message) {
  const t = $('#toast');
  t.textContent = message; t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 4200);
}

/* Navigation with hamburger drawer, Back, and Close. */
function showView(view, push = true) {
  if (push && view !== state.view) state.history.push(state.view);
  state.view = view;
  document.querySelectorAll('.view').forEach(v => { v.hidden = v.id !== 'view-' + view; });
  document.querySelectorAll('.nav-item').forEach(n =>
    n.classList.toggle('active', n.dataset.view === view));
  $('#backBtn').disabled = state.history.length === 0;
  closeDrawer();
}
function openDrawer() {
  $('#drawer').hidden = false; $('#scrim').hidden = false;
  $('#hamburger').setAttribute('aria-expanded', 'true');
}
function closeDrawer() {
  $('#drawer').hidden = true; $('#scrim').hidden = true;
  $('#hamburger').setAttribute('aria-expanded', 'false');
}
$('#hamburger').addEventListener('click', () =>
  $('#drawer').hidden ? openDrawer() : closeDrawer());
$('#drawerClose').addEventListener('click', closeDrawer);
$('#scrim').addEventListener('click', closeDrawer);
document.querySelectorAll('.nav-item').forEach(n =>
  n.addEventListener('click', () => showView(n.dataset.view)));
document.querySelectorAll('[data-goto]').forEach(b =>
  b.addEventListener('click', () => showView(b.dataset.goto)));
$('#backBtn').addEventListener('click', () => {
  const prev = state.history.pop();
  if (prev) showView(prev, false);
  $('#backBtn').disabled = state.history.length === 0;
});
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') { closeDrawer(); closeModal(false); }
});

/* Modal with optional exact-text confirmation. Resolves true/false. */
let modalResolve = null;
function openModal({ title, body, confirmLabel, requireText }) {
  $('#modalTitle').textContent = title;
  $('#modalBody').textContent = body;
  $('#modalConfirm').textContent = confirmLabel || 'Confirm';
  const label = $('#modalInputLabel');
  if (requireText) {
    label.hidden = false;
    $('#modalInputText').textContent = 'Type the exact file name to confirm: ' + requireText;
    $('#modalInput').value = '';
    $('#modalConfirm').disabled = true;
    $('#modalInput').oninput = () => {
      $('#modalConfirm').disabled = $('#modalInput').value !== requireText;
    };
  } else {
    label.hidden = true;
    $('#modalConfirm').disabled = false;
  }
  $('#modalWrap').hidden = false;
  (requireText ? $('#modalInput') : $('#modalConfirm')).focus();
  return new Promise(resolve => { modalResolve = resolve; });
}
function closeModal(result) {
  if ($('#modalWrap').hidden) return;
  $('#modalWrap').hidden = true;
  if (modalResolve) { modalResolve(result); modalResolve = null; }
}
$('#modalCancel').addEventListener('click', () => closeModal(false));
$('#modalConfirm').addEventListener('click', () => closeModal(true));

function selectedFont() {
  return state.fonts.find(f => f.id === state.selectedId) || null;
}

function filteredFonts() {
  const query = $('#search').value.trim().toLowerCase();
  const scope = $('#scopeFilter').value;
  const format = $('#formatFilter').value;
  const sort = $('#sortSelect').value;
  let out = state.fonts.filter(f => {
    if (scope !== 'all' && f.scope !== scope) return false;
    if (format !== 'all' && f.format !== format) return false;
    if (query) {
      const hay = (f.family + ' ' + f.style + ' ' + f.fullName + ' ' + f.file).toLowerCase();
      if (!query.split(/\s+/).every(w => hay.includes(w))) return false;
    }
    return true;
  });
  if (sort === 'size-desc') out = [...out].sort((a, b) => (b.sizeBytes || 0) - (a.sizeBytes || 0));
  else if (sort === 'size-asc') out = [...out].sort((a, b) => (a.sizeBytes || 0) - (b.sizeBytes || 0));
  else if (sort === 'scope') out = [...out].sort((a, b) =>
    a.scope.localeCompare(b.scope) || a.family.localeCompare(b.family, 'en-US'));
  return out;
}

function renderCards() {
  const s = state.summary || { total: 0, families: 0, user: 0, system: 0, duplicateGroups: 0 };
  const cards = [
    ['Fonts', s.total, 'faces reported by fc-list'],
    ['Families', s.families, 'distinct family names'],
    ['User fonts', s.user, 'installed for your account'],
    ['System fonts', s.system, 'provided by the system'],
    ['Duplicate groups', s.duplicateGroups, 'same family and style, multiple files'],
    ['Favorites', state.settings.favorites.length, 'stored on this device'],
  ];
  const wrap = $('#statCards');
  wrap.textContent = '';
  for (const [label, value, sub] of cards) {
    const card = el('div', 'card');
    card.append(el('div', 'label', label),
      el('div', 'value', Number(value).toLocaleString('en-US')),
      el('div', 'sub', sub));
    wrap.append(card);
  }
}

function fontRow(font, dupKeys) {
  const row = el('div', 'font-row' + (font.id === state.selectedId ? ' selected' : ''));
  row.setAttribute('role', 'button');
  row.tabIndex = 0;
  row.dataset.fontId = font.id;
  row.setAttribute('aria-label', 'Preview ' + font.family + ' ' + font.style);
  const grow = el('div', 'grow');
  const head = el('div', 'row-gap wrap');
  head.append(el('span', 'font-name', font.family + ' — ' + font.style));
  head.append(el('span', 'pill ' + font.scope, font.scope));
  if (dupKeys.has(font.family.toLowerCase() + '|' + font.style.toLowerCase()))
    head.append(el('span', 'pill dup', 'duplicate'));
  if (font.symlink) head.append(el('span', 'pill dup', 'symbolic link'));
  grow.append(head);
  grow.append(el('div', 'font-meta',
    font.format + ' · ' + formatBytes(font.sizeBytes) + ' · ' + font.file));
  const sample = el('div', 'font-sample', state.settings.previewText);
  sample.style.fontFamily = fontCss(font.family);
  sample.style.fontWeight = String(state.settings.previewWeight);
  grow.append(sample);
  const fav = el('button', 'fav-btn', isFavorite(font.family) ? '★' : '☆');
  fav.setAttribute('aria-pressed', String(isFavorite(font.family)));
  fav.setAttribute('aria-label', (isFavorite(font.family) ? 'Remove ' : 'Add ') +
    font.family + (isFavorite(font.family) ? ' from favorites' : ' to favorites'));
  fav.addEventListener('click', async e => {
    e.stopPropagation();
    await toggleFavorite(font.family);
  });
  const open = () => { state.selectedId = font.id; renderList(); renderPreview(); showView('preview'); };
  row.addEventListener('click', open);
  row.addEventListener('keydown', e => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); }
  });
  row.append(grow, fav);
  return row;
}

function renderList() {
  const list = $('#fontList');
  list.textContent = '';
  if (!state.ok) {
    list.append(el('p', 'muted', 'No font data is shown while fc-list is unavailable.'));
    $('#listCount').textContent = '';
    $('#moreRow').hidden = true;
    return;
  }
  const fonts = filteredFonts();
  const dupKeys = duplicateKeySet();
  $('#listCount').textContent = fonts.length.toLocaleString('en-US') + ' of ' +
    state.fonts.length.toLocaleString('en-US') + ' fonts';
  if (!fonts.length) {
    list.append(el('p', 'muted',
      'No fonts match the current search and filters. Clear the search or choose All scopes.'));
  }
  const frag = document.createDocumentFragment();
  for (const font of fonts.slice(0, state.shown)) frag.append(fontRow(font, dupKeys));
  list.append(frag);
  const remaining = fonts.length - state.shown;
  $('#moreRow').hidden = remaining <= 0;
  if (remaining > 0)
    $('#moreNote').textContent = remaining.toLocaleString('en-US') + ' more matching fonts not rendered yet.';
}

function renderPreview() {
  const font = selectedFont();
  const text = state.settings.previewText;
  $('#previewText').value = text;
  $('#previewSize').value = String(state.settings.previewSize);
  $('#sizeOut').textContent = state.settings.previewSize + ' px';
  $('#previewWeight').value = String(state.settings.previewWeight);
  $('#previewItalic').checked = state.italic;
  const big = $('#previewBig');
  const sizes = $('#previewSizes');
  sizes.textContent = '';
  if (!font) {
    $('#previewTitle').textContent = 'Preview';
    $('#previewHint').hidden = false;
    big.textContent = text;
    big.style.fontFamily = 'sans-serif';
    big.style.fontSize = state.settings.previewSize + 'px';
    $('#detailPanel').hidden = true;
    return;
  }
  $('#previewTitle').textContent = font.family + ' — ' + font.style;
  $('#previewHint').hidden = true;
  big.textContent = text;
  big.style.fontFamily = fontCss(font.family);
  big.style.fontSize = state.settings.previewSize + 'px';
  big.style.fontWeight = String(state.settings.previewWeight);
  big.style.fontStyle = state.italic ? 'italic' : 'normal';
  for (const px of [14, 18, 24, 36, 56]) {
    const p = el('p');
    p.append(el('span', 'sz', px + ' px  '));
    const sample = el('span', null, text);
    sample.style.fontFamily = fontCss(font.family);
    sample.style.fontSize = px + 'px';
    sample.style.fontWeight = String(state.settings.previewWeight);
    sample.style.fontStyle = state.italic ? 'italic' : 'normal';
    p.append(sample);
    sizes.append(p);
  }
  renderDetail(font);
}

function renderDetail(font) {
  const panel = $('#detailPanel');
  panel.textContent = '';
  panel.hidden = false;
  const head = el('div', 'detail-head');
  head.append(el('h2', null, 'Font details'));
  const close = el('button', 'btn ghost small', 'Close details');
  close.addEventListener('click', () => { panel.hidden = true; });
  head.append(close);
  panel.append(head);
  const dupKeys = duplicateKeySet();
  const isDup = dupKeys.has(font.family.toLowerCase() + '|' + font.style.toLowerCase());
  const rows = [
    ['Full name', font.fullName],
    ['Family', font.family],
    ['Style', font.style],
    ['Format', font.format + (font.extension ? ' (.' + font.extension + ')' : '')],
    ['File', font.file],
    ['File size', formatBytes(font.sizeBytes)],
    ['Scope', font.scope === 'user' ? 'User (your account)'
      : font.scope === 'system' ? 'System' : 'Other location'],
    ['Duplicate', isDup ? 'Yes — see the Duplicates view' : 'No'],
    ['Symbolic link', font.symlink ? 'Yes' : 'No'],
    ['Favorite family', isFavorite(font.family) ? 'Yes' : 'No'],
  ];
  const dl = el('dl', 'kv');
  for (const [k, v] of rows) { dl.append(el('dt', null, k), el('dd', null, v)); }
  panel.append(dl);
  const actions = el('div', 'row-gap wrap');
  const favBtn = el('button', 'btn ghost',
    isFavorite(font.family) ? 'Remove family from favorites' : 'Add family to favorites');
  favBtn.addEventListener('click', () => toggleFavorite(font.family));
  actions.append(favBtn);
  if (font.scope === 'user') {
    const removeBtn = el('button', 'btn danger', 'Remove this user font…');
    removeBtn.disabled = !state.ok;
    removeBtn.addEventListener('click', () => removeFont(font));
    actions.append(removeBtn);
  } else {
    actions.append(el('span', 'muted small',
      'System and other-location fonts cannot be removed by FontForge.'));
  }
  panel.append(actions);
}

function renderDuplicates() {
  const wrap = $('#dupList');
  wrap.textContent = '';
  $('#dupCount').textContent = state.duplicates.length.toLocaleString('en-US') + ' groups';
  if (!state.duplicates.length) {
    wrap.append(el('p', 'muted', state.ok
      ? 'No duplicate family and style groups were found.'
      : 'Duplicate detection needs a working fc-list.'));
    return;
  }
  for (const group of state.duplicates) {
    const item = el('div', 'guide-item');
    item.append(el('h3', null, group.family + ' — ' + group.style +
      ' (' + group.count.toLocaleString('en-US') + ' files)'));
    for (const file of group.files) item.append(el('p', 'addr', file));
    wrap.append(item);
  }
}

function renderFavorites() {
  const wrap = $('#favList');
  wrap.textContent = '';
  $('#favCount').textContent = state.settings.favorites.length.toLocaleString('en-US') + ' families';
  if (!state.settings.favorites.length) {
    wrap.append(el('p', 'muted', 'No favorite families yet. Use the star button in the library.'));
    return;
  }
  const dupKeys = duplicateKeySet();
  for (const family of state.settings.favorites) {
    const faces = state.fonts.filter(f => f.family.toLowerCase() === family.toLowerCase());
    if (!faces.length) {
      const row = el('div', 'guide-item');
      row.append(el('h3', null, family));
      row.append(el('p', 'muted', 'This family is not currently installed.'));
      const btn = el('button', 'btn ghost small', 'Remove from favorites');
      btn.addEventListener('click', () => toggleFavorite(family));
      row.append(btn);
      wrap.append(row);
    } else {
      for (const face of faces.slice(0, 4)) wrap.append(fontRow(face, dupKeys));
      if (faces.length > 4)
        wrap.append(el('p', 'muted small',
          'Plus ' + (faces.length - 4).toLocaleString('en-US') + ' more faces of ' + family + ' in the library.'));
    }
  }
}

function renderAll() {
  renderCards(); renderList(); renderPreview(); renderDuplicates(); renderFavorites();
  $('#installBtn').disabled = !state.ok;
  $('#exportText').disabled = !state.ok;
  $('#exportJson').disabled = !state.ok;
  $('#fatalAlert').hidden = state.ok;
  $('#userDirNote').textContent = state.userFontDir
    ? 'User fonts install into ' + state.userFontDir : '';
  $('#sourceNote').textContent = state.ok
    ? state.fonts.length.toLocaleString('en-US') + ' fonts via fc-list' +
      (state.truncated ? ' (list truncated from ' + Number(state.totalFonts || 0).toLocaleString('en-US') + ')' : '')
    : 'fc-list unavailable';
}

async function saveSettings() {
  state.settings = await api.settingsSet(state.settings);
  document.body.classList.toggle('reduced-motion', state.settings.reducedMotion);
}
async function toggleFavorite(family) {
  if (isFavorite(family))
    state.settings.favorites = state.settings.favorites
      .filter(f => f.toLowerCase() !== family.toLowerCase());
  else state.settings.favorites = [...state.settings.favorites, family];
  await saveSettings();
  renderAll();
  toast(isFavorite(family) ? family + ' added to favorites.' : family + ' removed from favorites.');
}

async function refresh() {
  if (state.loading) return;
  state.loading = true;
  state.jobId = 'list-' + Date.now().toString(36);
  $('#refreshBtn').disabled = true;
  $('#cancelBtn').hidden = false;
  try {
    const result = await api.list(state.jobId);
    state.ok = result.ok === true;
    state.fonts = result.fonts || [];
    state.truncated = result.truncated === true;
    state.totalFonts = result.totalFonts || state.fonts.length;
    state.duplicates = result.duplicates || [];
    state.summary = result.summary || null;
    state.userFontDir = result.userFontDir || state.userFontDir;
    if (!state.ok) $('#fatalText').textContent = result.error || 'fc-list failed.';
    // Populate format filter from real data, preserving selection.
    const select = $('#formatFilter');
    const current = select.value;
    const formats = [...new Set(state.fonts.map(f => f.format))].sort();
    select.textContent = '';
    const all = el('option', null, 'All formats'); all.value = 'all'; select.append(all);
    for (const format of formats) {
      const opt = el('option', null, format); opt.value = format; select.append(opt);
    }
    select.value = formats.includes(current) ? current : 'all';
    if (state.selectedId && !selectedFont()) state.selectedId = null;
    if (!state.selectedId && state.fonts.length) {
      const preferred = state.fonts.find(f => f.family === 'DejaVu Sans' && f.style === 'Book') ||
        state.fonts.find(f => f.scope === 'user') || state.fonts[0];
      state.selectedId = preferred.id;
    }
    renderAll();
  } finally {
    state.loading = false;
    $('#refreshBtn').disabled = false;
    $('#cancelBtn').hidden = true;
  }
}

async function installFlow() {
  arjActionRunning = true;
  try { return await installFlowInner(); } finally { arjActionRunning = false; }
}
async function installFlowInner() {
  const result = await api.install();
  if (result.canceled) { toast('Install cancelled. Nothing was changed.'); return; }
  if (result.needsConfirm) {
    const confirmed = await openModal({
      title: 'Replace existing font?',
      body: result.error + ' Replacing it overwrites the current file in your fonts directory. ' +
        'Cancel leaves the existing font untouched.',
      confirmLabel: 'Replace font',
    });
    if (!confirmed) { toast('Install cancelled. The existing font was kept.'); return; }
    const second = await api.installConfirm(result.confirmId);
    return reportInstall(second);
  }
  return reportInstall(result);
}
async function reportInstall(result) {
  if (!result.ok) { toast(result.error || 'Install failed.'); return; }
  toast('Installed ' + result.fileName + ' (' + formatBytes(result.sizeBytes) + ').' +
    (result.cacheWarning ? ' ' + result.cacheWarning : ' Font cache refreshed.'));
  await refresh();
}

async function removeFont(font) {
  arjActionRunning = true;
  try { return await removeFontInner(font); } finally { arjActionRunning = false; }
}
async function removeFontInner(font) {
  const fileName = font.file.split('/').pop();
  const confirmed = await openModal({
    title: 'Remove user font?',
    body: 'This permanently deletes ' + font.file + '. System fonts are never removed. ' +
      'This cannot be undone.',
    confirmLabel: 'Remove font',
    requireText: fileName,
  });
  if (!confirmed) { toast('Removal cancelled. Nothing was deleted.'); return; }
  const result = await api.remove(font.file, fileName);
  if (!result.ok) { toast(result.error || 'Removal failed.'); return; }
  toast('Removed ' + fileName + '.' +
    (result.cacheWarning ? ' ' + result.cacheWarning : ' Font cache refreshed.'));
  state.selectedId = null;
  await refresh();
}

async function exportFlow(kind) {
  arjActionRunning = true;
  try { return await exportFlowInner(kind); } finally { arjActionRunning = false; }
}
async function exportFlowInner(kind) {
  const result = await api.exportList(kind);
  if (result.canceled) { toast('Export cancelled.'); return; }
  if (!result.ok) { toast(result.error || 'Export failed.'); return; }
  toast('Exported ' + Number(result.count).toLocaleString('en-US') + ' fonts to ' + result.filePath);
}

/* Wiring */
$('#refreshBtn').addEventListener('click', refresh);
$('#cancelBtn').addEventListener('click', async () => {
  if (state.jobId) await api.cancel(state.jobId);
  toast('Cancelling the font list refresh…');
});
$('#installBtn').addEventListener('click', installFlow);
$('#exportText').addEventListener('click', () => exportFlow('text'));
$('#exportJson').addEventListener('click', () => exportFlow('json'));
for (const id of ['#search', '#scopeFilter', '#formatFilter', '#sortSelect']) {
  $(id).addEventListener('input', () => { state.shown = PAGE; renderList(); });
  $(id).addEventListener('change', () => { state.shown = PAGE; renderList(); });
}
$('#showMore').addEventListener('click', () => { state.shown += PAGE; renderList(); });

let previewSaveTimer = null;
function previewChanged() {
  state.settings.previewText = $('#previewText').value.slice(0, 200) ||
    'The quick brown fox jumps over the lazy dog 0123456789';
  state.settings.previewSize = Number($('#previewSize').value) || 40;
  state.settings.previewWeight = Number($('#previewWeight').value) || 400;
  state.italic = $('#previewItalic').checked;
  renderPreview();
  renderList();
  clearTimeout(previewSaveTimer);
  previewSaveTimer = setTimeout(saveSettings, 400);
}
for (const id of ['#previewText', '#previewSize', '#previewWeight', '#previewItalic']) {
  $(id).addEventListener('input', previewChanged);
  $(id).addEventListener('change', previewChanged);
}

$('#saveSettings').addEventListener('click', async () => {
  state.settings.reducedMotion = $('#optMotion').checked;
  await saveSettings();
  $('#settingsMsg').textContent = 'Settings saved on this device.';
});
$('#githubBtn').addEventListener('click', () => api.openGithub());

function renderGuide() {
  const wrap = $('#guideBody');
  wrap.textContent = '';
  for (const [title, body] of window.FONTFORGE_GUIDE || []) {
    const item = el('div', 'guide-item');
    item.append(el('h3', null, title), el('p', null, body));
    wrap.append(item);
  }
}

(async function init() {
  state.settings = await api.settingsGet();
  document.body.classList.toggle('reduced-motion', state.settings.reducedMotion);
  $('#optMotion').checked = state.settings.reducedMotion;
  renderGuide();
  showView('library', false);
  await refresh();
})();

/* Back/close law (2026-12-17): report unsaved/running state to the
   main process, which asks Stay/Exit before the window closes. */
let arjActionRunning = false;
window.__arjCloseState = () => {
  const details = [];
  const running = arjActionRunning || state.loading;
  if (arjActionRunning) details.push('A font install, removal, or export is still running and will be stopped.');
  else if (state.loading) details.push('The font list refresh is still running and will be stopped.');
  if (!$('#modalWrap').hidden) details.push('A confirmation is open; exiting cancels it and changes nothing.');
  if ($('#optMotion').checked !== !!state.settings.reducedMotion)
    details.push('Settings changes have not been saved.');
  return { dirty: details.length > 0 && !running, running, detail: details.join(' ') };
};
