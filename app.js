'use strict';
/* FontForge renderer by A.R.J. All font data is rendered with textContent;
   family names are quoted before use as CSS font-family values. */
const $ = s => document.querySelector(s);
const api = window.fontForge;
const PAGE = 120;
const collator = new Intl.Collator('en-US');

const state = {
  fonts: [], duplicates: [], summary: null, ok: false, userFontDir: '', truncated: false, totalFonts: 0,
  selectedId: null, shown: PAGE, view: 'library', history: [],
  settings: { reducedMotion: false, previewText: 'The quick brown fox jumps over the lazy dog 0123456789', previewSize: 40, previewWeight: 400, favorites: [], collections: [] },
  compare: [], axes: { wght: 400, wdth: 100, slnt: 0 },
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
function fontCss(family) {
  // Escape for a CSS string instead of mangling the family name, so a
  // family containing an apostrophe still matches the installed font.
  return '"' + String(family).replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '", sans-serif';
}
/* Cached lookup sets: isFavorite/duplicate checks run per rendered
   row, and scanning up to 500 favorites (with a toLowerCase each)
   per row made every list render quadratic-feeling on large
   collections. Caches rebuild only when their source array changes. */
let favCacheFor = null, favCache = new Set();
function isFavorite(family) {
  if (favCacheFor !== state.settings.favorites) {
    favCacheFor = state.settings.favorites;
    favCache = new Set(state.settings.favorites.map(f => f.toLowerCase()));
  }
  return favCache.has(family.toLowerCase());
}
let dupCacheFor = null, dupCache = new Set();
function duplicateKeySet() {
  if (dupCacheFor !== state.duplicates) {
    dupCacheFor = state.duplicates;
    dupCache = new Set(state.duplicates.map(
      g => JSON.stringify([g.family.toLowerCase(), g.style.toLowerCase()])));
  }
  return dupCache;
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
  if (!$('#modalWrap').hidden) return; // no navigation behind a modal
  if (push && view !== state.view) {
    state.history.push(state.view);
    if (state.history.length > 50) state.history.shift();
  }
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
  $('#drawerClose').focus();
}
function closeDrawer() {
  const hadFocus = $('#drawer').contains(document.activeElement);
  $('#drawer').hidden = true; $('#scrim').hidden = true;
  $('#hamburger').setAttribute('aria-expanded', 'false');
  if (hadFocus) $('#hamburger').focus();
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
  if (e.key === 'Escape') {
    if (!$('#modalWrap').hidden) closeModal(false);
    else closeDrawer();
  }
  if (e.key === 'Tab' && !$('#modalWrap').hidden) {
    // Focus trap: Tab cycles inside the modal only.
    const focusable = [...$('#modalWrap').querySelectorAll('button, input')]
      .filter(n => !n.disabled && n.offsetParent !== null);
    if (!focusable.length) return;
    const first = focusable[0], last = focusable[focusable.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault(); last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault(); first.focus();
    } else if (!focusable.includes(document.activeElement)) {
      e.preventDefault(); first.focus();
    }
  }
});

/* Modal with optional exact-text confirmation. Resolves true/false.
   Single-instance: a second open while one is showing resolves false
   immediately instead of overwriting the first promise (which would
   hang that flow forever). Focus returns to the invoker on close. */
let modalResolve = null;
let modalInvoker = null;
function openModal({ title, body, confirmLabel, requireText }) {
  if (modalResolve) return Promise.resolve(false);
  modalInvoker = document.activeElement;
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
  if (modalInvoker && document.contains(modalInvoker)) modalInvoker.focus();
  modalInvoker = null;
}
$('#modalCancel').addEventListener('click', () => closeModal(false));
$('#modalConfirm').addEventListener('click', () => closeModal(true));
$('#modalWrap').addEventListener('click', e => {
  if (e.target === $('#modalWrap')) closeModal(false); // backdrop cancels safely
});

function variationSettings() {
  return '"wght" ' + state.axes.wght + ', "wdth" ' + state.axes.wdth +
    ', "slnt" ' + state.axes.slnt;
}
function selectedFont() {
  return state.fonts.find(f => f.id === state.selectedId) || null;
}

function filteredFonts() {
  // Cap the query: pasting a megabyte into search must not turn
  // every keystroke into a 20,000-font multi-word scan.
  const query = $('#search').value.trim().slice(0, 120).toLowerCase();
  const words = query ? query.split(/\s+/) : null;
  const scope = $('#scopeFilter').value;
  const format = $('#formatFilter').value;
  const sort = $('#sortSelect').value;
  let out = state.fonts.filter(f => {
    if (scope !== 'all' && f.scope !== scope) return false;
    if (format !== 'all' && f.format !== format) return false;
    if (words) {
      // Haystack precomputed once per refresh, not rebuilt (with a
      // fresh lowercase allocation) for every font on every keystroke.
      const hay = f._hay || (f.family + ' ' + f.style + ' ' + f.fullName + ' ' + f.file).toLowerCase();
      if (!words.every(w => hay.includes(w))) return false;
    }
    return true;
  });
  if (sort === 'size-desc') out = [...out].sort((a, b) => (b.sizeBytes || 0) - (a.sizeBytes || 0));
  else if (sort === 'size-asc') out = [...out].sort((a, b) => (a.sizeBytes || 0) - (b.sizeBytes || 0));
  else if (sort === 'scope') out = [...out].sort((a, b) =>
    collator.compare(a.scope, b.scope) || collator.compare(a.family, b.family));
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
  if (dupKeys.has(JSON.stringify([font.family.toLowerCase(), font.style.toLowerCase()])))
    head.append(el('span', 'pill dup', 'duplicate'));
  if (font.symlink) head.append(el('span', 'pill dup', 'symbolic link'));
  grow.append(head);
  grow.append(el('div', 'font-meta',
    font.format + ' · ' + formatBytes(font.sizeBytes) + ' · ' + font.file));
  const sample = el('div', 'font-sample', state.settings.previewText);
  sample.dir = 'auto';
  sample.style.fontFamily = fontCss(font.family);
  sample.style.fontWeight = String(state.settings.previewWeight);
  grow.append(sample);
  const favorite = isFavorite(font.family);
  const fav = el('button', 'fav-btn', favorite ? '★' : '☆');
  fav.setAttribute('aria-pressed', String(favorite));
  fav.setAttribute('aria-label', (favorite ? 'Remove ' : 'Add ') +
    font.family + (favorite ? ' from favorites' : ' to favorites'));
  fav.addEventListener('click', async e => {
    e.stopPropagation();
    await toggleFavorite(font.family);
  });
  const open = () => { state.selectedId = font.id; renderList(); renderPreview(); showView('preview'); };
  row.addEventListener('click', open);
  row.addEventListener('keydown', e => {
    // Only the row itself opens preview; Enter/Space on the nested
    // favorite button must activate that button, not the row.
    if (e.target !== row) return;
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); }
  });
  row.append(grow, fav);
  return row;
}

/* appendFrom > 0 renders only the newly revealed page (Show more).
   Rebuilding every already-shown row on each click made paging
   quadratic: at 20,000 fonts the last clicks rebuilt tens of
   thousands of sample rows and froze the window. */
function renderList(appendFrom = 0) {
  const list = $('#fontList');
  if (!appendFrom) list.textContent = '';
  if (!state.ok) {
    list.textContent = '';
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
  for (const font of fonts.slice(appendFrom, state.shown)) frag.append(fontRow(font, dupKeys));
  list.append(frag);
  const remaining = fonts.length - state.shown;
  $('#moreRow').hidden = remaining <= 0;
  if (remaining > 0)
    $('#moreNote').textContent = remaining.toLocaleString('en-US') + ' more matching fonts not rendered yet.';
}

function renderPreview() {
  const font = selectedFont();
  const text = state.settings.previewText;
  // Never rewrite the textarea while the user is typing in it: clearing
  // the text must stay cleared instead of snapping back to the default.
  if (document.activeElement !== $('#previewText'))
    $('#previewText').value = text;
  $('#previewSize').value = String(state.settings.previewSize);
  $('#sizeOut').textContent = state.settings.previewSize + ' px';
  $('#previewWeight').value = String(state.settings.previewWeight);
  $('#previewItalic').checked = state.italic;
  // Weight/italic and the variable axes are one control set: keep the
  // sliders showing the same values the preview actually uses, so
  // font-variation-settings never silently overrides the weight and
  // italic controls on variable fonts (SEND-round finding 1).
  $('#axisWght').value = String(state.axes.wght);
  $('#axisWghtOut').textContent = String(state.axes.wght);
  $('#axisWdth').value = String(state.axes.wdth);
  $('#axisWdthOut').textContent = String(state.axes.wdth);
  $('#axisSlnt').value = String(state.axes.slnt);
  $('#axisSlntOut').textContent = String(state.axes.slnt);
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
    renderGlyphMap(null);
    return;
  }
  $('#previewTitle').textContent = font.family + ' — ' + font.style;
  $('#previewHint').hidden = true;
  big.textContent = text;
  big.style.fontFamily = fontCss(font.family);
  big.style.fontSize = state.settings.previewSize + 'px';
  big.style.fontWeight = String(state.settings.previewWeight);
  big.style.fontStyle = state.italic ? 'italic' : 'normal';
  big.style.fontVariationSettings = variationSettings();
  for (const px of [14, 18, 24, 36, 56]) {
    const p = el('p');
    p.append(el('span', 'sz', px + ' px  '));
    const sample = el('span', null, text); sample.dir = 'auto';
    sample.style.fontFamily = fontCss(font.family);
    sample.style.fontSize = px + 'px';
    sample.style.fontWeight = String(state.settings.previewWeight);
    sample.style.fontStyle = state.italic ? 'italic' : 'normal';
    sample.style.fontVariationSettings = variationSettings();
    p.append(sample);
    sizes.append(p);
  }
  renderDetail(font);
  renderGlyphMap(font);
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
  const isDup = dupKeys.has(JSON.stringify([font.family.toLowerCase(), font.style.toLowerCase()]));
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
  const cmpBtn = el('button', 'btn ghost', 'Add to comparison');
  cmpBtn.addEventListener('click', () => {
    if (state.compare.includes(font.id)) { toast('That font is already in the comparison.'); return; }
    if (state.compare.length >= 4) { toast('Comparison holds four fonts. Remove one first.'); return; }
    state.compare.push(font.id); renderCompare(); toast(font.family + ' added to comparison.');
  });
  actions.append(cmpBtn);
  const colSelect = el('select');
  colSelect.setAttribute('aria-label', 'Collection to add this family to');
  for (const col of state.settings.collections || []) {
    const opt = el('option', null, col.name); opt.value = col.name; colSelect.append(opt);
  }
  if ((state.settings.collections || []).length) {
    const addCol = el('button', 'btn ghost', 'Add family to collection');
    addCol.addEventListener('click', async () => {
      const col = (state.settings.collections || []).find(c => c.name === colSelect.value);
      if (!col) return;
      if (col.families.some(f => f.toLowerCase() === font.family.toLowerCase())) {
        toast(font.family + ' is already in ' + col.name + '.'); return;
      }
      if (col.families.length >= 500) {
        toast(col.name + ' is full (500 families).'); return;
      }
      await mutateCollections(
        () => col.families.push(font.family),
        font.family + ' added to ' + col.name + '.');
    });
    actions.append(colSelect, addCol);
  }
  const infoBtn = el('button', 'btn ghost', 'License and metadata');
  const infoBox = el('div', 'muted small');
  infoBtn.addEventListener('click', async () => {
    infoBox.textContent = 'Reading metadata…';
    try {
      const r = await api.fontInfo(font.file);
      if (!r.ok) { infoBox.textContent = r.error; return; }
      infoBox.textContent = '';
      for (const face of r.faces) {
        infoBox.append(el('p', null,
          [face.fullName || face.family, face.format,
            face.version ? 'version ' + face.version : '',
            face.variable ? 'variable font' : '',
            face.foundry ? 'foundry ' + face.foundry : '',
            face.copyright, face.license].filter(Boolean).join(' · ') ||
          'No license or copyright metadata in this font.'));
      }
    } catch { infoBox.textContent = 'Metadata could not be read.'; }
  });
  actions.append(infoBtn);
  panel.append(infoBox);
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
  // Bounded rendering with disclosure: thousands of duplicate groups
  // must not freeze the view.
  for (const group of state.duplicates.slice(0, 200)) {
    const item = el('div', 'guide-item');
    item.append(el('h3', null, group.family + ' — ' + group.style +
      ' (' + group.count.toLocaleString('en-US') + ' files)'));
    // Bounded per group too: 200 groups x 100 files was 20,000 DOM
    // nodes. The full count and the omission stay disclosed.
    for (const file of group.files.slice(0, 10)) {
      const row = el('div', 'row-gap wrap');
      row.append(el('span', 'addr', file));
      const face = state.fonts.find(f => f.file === file && f.scope === 'user');
      if (face) {
        const rm = el('button', 'btn danger small', 'Remove this copy…');
        rm.disabled = !state.ok;
        rm.addEventListener('click', () => removeFont(face));
        row.append(rm);
      }
      item.append(row);
    }
    const omitted = (group.filesOmitted || 0) +
      Math.max(0, group.files.length - 10);
    if (omitted)
      item.append(el('p', 'muted small', 'Plus ' +
        omitted.toLocaleString('en-US') + ' more files in this group.'));
    wrap.append(item);
  }
  if (state.duplicates.length > 200)
    wrap.append(el('p', 'muted', 'Showing the first 200 of ' +
      state.duplicates.length.toLocaleString('en-US') + ' duplicate groups.'));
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
  // One pass over the fonts, not one full scan per favorite family
  // (500 favorites x 20,000 fonts on every render).
  const facesByFamily = new Map();
  for (const f of state.fonts) {
    const key = f.family.toLowerCase();
    if (!facesByFamily.has(key)) facesByFamily.set(key, []);
    facesByFamily.get(key).push(f);
  }
  let renderedRows = 0;
  for (const family of state.settings.favorites) {
    if (renderedRows >= 200) {
      wrap.append(el('p', 'muted', 'Showing the first 200 favorite rows; ' +
        'the remaining favorite families are in the library.'));
      break;
    }
    const faces = facesByFamily.get(family.toLowerCase()) || [];
    if (!faces.length) {
      const row = el('div', 'guide-item');
      row.append(el('h3', null, family));
      row.append(el('p', 'muted', 'This family is not currently installed.'));
      const btn = el('button', 'btn ghost small', 'Remove from favorites');
      btn.addEventListener('click', () => toggleFavorite(family));
      row.append(btn);
      wrap.append(row);
      renderedRows++;
    } else {
      for (const face of faces.slice(0, 4)) { wrap.append(fontRow(face, dupKeys)); renderedRows++; }
      if (faces.length > 4)
        wrap.append(el('p', 'muted small',
          'Plus ' + (faces.length - 4).toLocaleString('en-US') + ' more faces of ' + family + ' in the library.'));
    }
  }
}

/* Collections, comparison, glyph map (free complete features). */
function renderCollections() {
  const wrap = $('#collectionList');
  if (!wrap) return;
  wrap.textContent = '';
  const collections = state.settings.collections || [];
  if (!collections.length) {
    wrap.append(el('p', 'muted', 'No collections yet. Create one, then add families from Preview & Details.'));
    return;
  }
  const dupKeys = duplicateKeySet();
  for (const col of collections) {
    const item = el('div', 'guide-item');
    item.append(el('h3', null, col.name + ' (' + col.families.length.toLocaleString('en-US') + ' families)'));
    for (const family of col.families.slice(0, 50)) {
      const row = el('div', 'row-gap wrap');
      const face = state.fonts.find(f => f.family.toLowerCase() === family.toLowerCase());
      row.append(el('span', null, family + (face ? '' : ' (not installed)')));
      if (face) {
        const sample = el('span', 'font-sample', state.settings.previewText);
        sample.dir = 'auto'; sample.style.fontFamily = fontCss(face.family);
        row.append(sample);
      }
      const rm = el('button', 'btn ghost small', 'Remove');
      rm.setAttribute('aria-label', 'Remove ' + family + ' from ' + col.name);
      rm.addEventListener('click', () => mutateCollections(
        () => { col.families = col.families.filter(
          f => f.toLowerCase() !== family.toLowerCase()); },
        family + ' removed from ' + col.name + '.'));
      row.append(rm);
      item.append(row);
    }
    if (col.families.length > 50)
      item.append(el('p', 'muted small', 'Plus ' + (col.families.length - 50) + ' more families.'));
    const del = el('button', 'btn danger small', 'Delete collection');
    del.addEventListener('click', async () => {
      const ok = await openModal({ title: 'Delete collection?',
        body: 'Delete the collection "' + col.name + '"? Fonts themselves are not deleted.',
        confirmLabel: 'Delete collection' });
      if (!ok) return;
      await mutateCollections(
        () => { state.settings.collections = collections.filter(c => c !== col); },
        'Collection deleted.');
    });
    item.append(del);
    wrap.append(item);
  }
}
function renderCompare() {
  const wrap = $('#compareList');
  if (!wrap) return;
  wrap.textContent = '';
  if (!state.compare.length) {
    wrap.append(el('p', 'muted', 'No fonts in the comparison yet. Open a font in Preview & Details and choose Add to comparison.'));
    return;
  }
  for (const id of state.compare) {
    const font = state.fonts.find(f => f.id === id);
    if (!font) continue;
    const item = el('div', 'guide-item');
    item.append(el('h3', null, font.family + ' — ' + font.style));
    const sample = el('p', 'compare-sample', state.settings.previewText);
    sample.dir = 'auto';
    sample.style.fontFamily = fontCss(font.family);
    sample.style.fontWeight = String(state.settings.previewWeight);
    sample.style.fontStyle = state.italic ? 'italic' : 'normal';
    sample.style.fontVariationSettings = variationSettings();
    item.append(sample);
    const rm = el('button', 'btn ghost small', 'Remove from comparison');
    rm.addEventListener('click', () => {
      state.compare = state.compare.filter(x => x !== id); renderCompare();
    });
    item.append(rm);
    wrap.append(item);
  }
}
const GLYPH_CHARS = ('ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789' +
  '.,;:!?@#$%&*()[]{}<>+-=/\\|~^_\'"').split('')
  .concat('ابتثجحخدذرزسشصضطظعغفقكلمنهويةؤئءآأإلاپچگژکگی۰۱۲۳۴۵۶۷۸۹'.split(''));
function renderGlyphMap(font) {
  const wrap = $('#glyphMap');
  if (!wrap) return;
  wrap.textContent = '';
  for (const ch of GLYPH_CHARS) {
    const cell = el('button', 'glyph-cell', ch);
    cell.type = 'button';
    cell.dir = 'auto';
    cell.setAttribute('aria-label', 'Copy character ' + ch);
    if (font) cell.style.fontFamily = fontCss(font.family);
    cell.addEventListener('click', async () => {
      // Main-process clipboard: navigator.clipboard is permission-
      // gated in the packaged sandboxed renderer (finding 2).
      try {
        const r = await api.copyText(ch);
        toast(r && r.ok ? 'Copied ' + ch
          : 'Character: ' + ch + ' (clipboard unavailable)');
      } catch { toast('Character: ' + ch + ' (clipboard unavailable)'); }
    });
    wrap.append(cell);
  }
}

function renderAll() {
  renderCards(); renderList(); renderPreview(); renderDuplicates(); renderFavorites();
  renderCollections(); renderCompare();
  $('#installBtn').disabled = !state.ok;
  $('#exportText').disabled = !state.ok;
  $('#exportJson').disabled = !state.ok;
  $('#exportSpecimen').disabled = !state.ok;
  $('#installBatchBtn').disabled = !state.ok;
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
/* Collections must never show a change that failed to save: snapshot
   before mutating, roll back and re-render on failure (finding 6). */
async function mutateCollections(mutate, successMessage) {
  const snapshot = JSON.parse(JSON.stringify(state.settings.collections || []));
  mutate();
  try {
    await saveSettings();
    renderAll();
    if (successMessage) toast(successMessage);
    return true;
  } catch {
    state.settings.collections = snapshot;
    renderAll();
    toast('Collection could not be saved. The change was undone.');
    return false;
  }
}
let favoriteBusy = false;
async function toggleFavorite(family) {
  if (favoriteBusy) return;
  if (!isFavorite(family) && state.settings.favorites.length >= 500) {
    toast('Favorites are full (500 families). Remove one before adding another.');
    return;
  }
  favoriteBusy = true;
  // Preserve keyboard focus across the rerender that rebuilds the row.
  const activeRow = document.activeElement && document.activeElement.closest
    ? document.activeElement.closest('.font-row') : null;
  const activeFontId = activeRow ? activeRow.dataset.fontId : null;
  const wasFavorite = isFavorite(family);
  try {
    if (wasFavorite)
      state.settings.favorites = state.settings.favorites
        .filter(f => f.toLowerCase() !== family.toLowerCase());
    else state.settings.favorites = [...state.settings.favorites, family];
    await saveSettings();
    renderAll();
    if (activeFontId) {
      const row = document.querySelector(
        '.font-row[data-font-id="' + CSS.escape(activeFontId) + '"]');
      const btn = row ? row.querySelector('.fav-btn') : null;
      if (btn) btn.focus();
    }
    toast(isFavorite(family) ? family + ' added to favorites.'
      : family + ' removed from favorites.');
  } catch {
    toast('Favorites could not be saved on this device.');
    try { state.settings = await api.settingsGet(); renderAll(); } catch {}
  } finally { favoriteBusy = false; }
}

let refreshQueued = false;
async function refresh() {
  // A refresh requested during a refresh (e.g. right after install)
  // runs once more afterwards instead of leaving a stale pre-install list.
  if (state.loading) { refreshQueued = true; return; }
  state.loading = true;
  state.jobId = 'list-' + Date.now().toString(36);
  $('#refreshBtn').disabled = true;
  $('#cancelBtn').hidden = false;
  try {
    const result = await api.list(state.jobId);
    if (!result.ok && result.code === 'CANCELLED') {
      // Cancelling a refresh keeps the previous list and state: it is
      // not a font-list failure (fresh3 finding A).
      renderAll();
      toast('Refresh cancelled. The previous font list is unchanged.');
      return;
    }
    state.ok = result.ok === true;
    state.fonts = result.fonts || [];
    for (const f of state.fonts)
      f._hay = (f.family + ' ' + f.style + ' ' + f.fullName + ' ' + f.file).toLowerCase();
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
  } catch {
    state.ok = false;
    $('#fatalText').textContent = 'The font list could not be loaded. Press Refresh to try again.';
    renderAll();
  } finally {
    state.loading = false;
    $('#refreshBtn').disabled = false;
    $('#cancelBtn').hidden = true;
    if (refreshQueued) { refreshQueued = false; void refresh(); }
  }
}

async function installFlow() {
  if (arjActionRunning) { toast('Another font operation is still running.'); return; }
  arjActionRunning = true;
  try { return await installFlowInner(); }
  catch { toast('Install failed unexpectedly. Nothing was changed.'); }
  finally { arjActionRunning = false; }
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
    if (!confirmed) {
      try { await api.installCancel(result.confirmId); } catch {}
      toast('Install cancelled. The existing font was kept.');
      return;
    }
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
  if (arjActionRunning) { toast('Another font operation is still running.'); return; }
  arjActionRunning = true;
  try { return await removeFontInner(font); }
  catch { toast('Removal failed unexpectedly. Press Refresh to check the font list.'); }
  finally { arjActionRunning = false; }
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
  if (arjActionRunning) { toast('Another font operation is still running.'); return; }
  arjActionRunning = true;
  try { return await exportFlowInner(kind); }
  catch { toast('Export failed unexpectedly.'); }
  finally { arjActionRunning = false; }
}
async function exportFlowInner(kind) {
  const result = await api.exportList(kind);
  if (result.canceled) { toast('Export cancelled.'); return; }
  if (!result.ok) { toast(result.error || 'Export failed.'); return; }
  toast('Exported ' + Number(result.count).toLocaleString('en-US') + ' fonts to ' +
    result.filePath + (result.truncated
      ? ' (truncated from ' + Number(result.totalFonts || 0).toLocaleString('en-US') + ')'
      : ''));
}

/* Wiring */
$('#refreshBtn').addEventListener('click', refresh);
$('#cancelBtn').addEventListener('click', async () => {
  if (!state.jobId) { toast('Nothing is running to cancel.'); return; }
  let result = null;
  try { result = await api.cancel(state.jobId); } catch {}
  toast(result && result.ok
    ? 'Cancelling the font list refresh…'
    : 'That refresh already finished.');
});
if (api.onBatchProgress) api.onBatchProgress(p => {
  if (p && p.total) toast('Batch install: ' + p.done + ' of ' + p.total +
    ' — ' + p.file);
});
$('#installBtn').addEventListener('click', installFlow);
$('#exportText').addEventListener('click', () => exportFlow('text'));
$('#exportJson').addEventListener('click', () => exportFlow('json'));
$('#exportSpecimen').addEventListener('click', () => exportFlow('specimen'));
$('#installBatchBtn').addEventListener('click', async () => {
  if (arjActionRunning) { toast('Another font operation is still running.'); return; }
  arjActionRunning = true;
  try {
    toast('Batch install: choose up to 200 font files…');
    const r = await api.installBatch();
    if (r.canceled) { toast('Batch install cancelled. Nothing was changed.'); return; }
    const parts = [r.installed.length + ' installed'];
    if (r.skipped.length) parts.push(r.skipped.length + ' skipped: ' + r.skipped.join('; '));
    if (r.failed.length) parts.push(r.failed.length + ' failed: ' + r.failed.join('; '));
    if (r.overCap) parts.push(r.overCap + ' not attempted (200-file batch limit)');
    if (r.cacheWarning) parts.push(r.cacheWarning);
    toast('Batch install: ' + parts.join(' · '));
    if (r.installed.length) await refresh();
  } catch { toast('Batch install failed unexpectedly. Press Refresh to check.'); }
  finally { arjActionRunning = false; }
});
$('#createCollection').addEventListener('click', async () => {
  const name = $('#collectionName').value.trim().slice(0, 60);
  if (!name) { toast('Type a collection name first.'); return; }
  state.settings.collections = state.settings.collections || [];
  if (state.settings.collections.some(c => c.name.toLowerCase() === name.toLowerCase())) {
    toast('A collection with that name already exists.'); return;
  }
  if (state.settings.collections.length >= 50) { toast('Collections are full (50).'); return; }
  const created = await mutateCollections(
    () => state.settings.collections.push({ name, families: [] }),
    'Collection "' + name + '" created. Add families from Preview & Details.');
  if (created) $('#collectionName').value = '';
});
$('#clearCompare').addEventListener('click', () => { state.compare = []; renderCompare(); });
for (const [id, key, out] of [['#axisWght', 'wght', '#axisWghtOut'],
    ['#axisWdth', 'wdth', '#axisWdthOut'], ['#axisSlnt', 'slnt', '#axisSlntOut']]) {
  $(id).addEventListener('input', () => {
    state.axes[key] = Number($(id).value);
    $(out).textContent = $(id).value;
    if (key === 'wght')
      state.settings.previewWeight =
        Math.min(900, Math.max(100, Math.round(state.axes.wght / 100) * 100));
    if (key === 'slnt') state.italic = state.axes.slnt < 0;
    renderPreview(); renderCompare();
  });
}
$('#backupExport').addEventListener('click', async () => {
  try {
    const r = await api.backupExport();
    if (r.canceled) toast('Backup cancelled.');
    else if (r.ok) toast('Library settings backed up to ' + r.filePath);
    else toast(r.error || 'Backup failed.');
  } catch { toast('Backup failed.'); }
});
$('#backupImport').addEventListener('click', async () => {
  const ok = await openModal({ title: 'Restore library settings?',
    body: 'Restoring replaces favorites, collections, and preview settings with the backup file. Fonts themselves are not changed.',
    confirmLabel: 'Choose backup and restore' });
  if (!ok) return;
  try {
    const r = await api.backupImport();
    if (r.canceled) toast('Restore cancelled. Nothing was changed.');
    else if (r.ok) {
      state.settings = r.settings;
      document.body.classList.toggle('reduced-motion', state.settings.reducedMotion);
      $('#optMotion').checked = state.settings.reducedMotion;
      renderAll(); toast('Library settings restored.');
    } else toast(r.error || 'Restore failed. Nothing was changed.');
  } catch { toast('Restore failed. Nothing was changed.'); }
});
/* Selects fire both input and change for one user action; dedupe by
   filter signature so the list is not rebuilt twice per change. */
let lastFilterSignature = null;
function filterChanged() {
  const signature = [$('#search').value, $('#scopeFilter').value,
    $('#formatFilter').value, $('#sortSelect').value].join('|');
  if (signature === lastFilterSignature) return;
  lastFilterSignature = signature;
  state.shown = PAGE;
  renderList();
}
for (const id of ['#search', '#scopeFilter', '#formatFilter', '#sortSelect']) {
  $(id).addEventListener('input', filterChanged);
  $(id).addEventListener('change', filterChanged);
}
$('#showMore').addEventListener('click', () => {
  const from = state.shown;
  state.shown += PAGE;
  renderList(from);
});

let previewSaveTimer = null;
let previewListTimer = null;
let lastPreviewSignature = null;
function previewChanged() {
  // Weight/italic controls fire input+change for one action; skip
  // the identical second pass (preview rerender + save timers).
  const signature = [$('#previewText').value, $('#previewSize').value,
    $('#previewWeight').value, $('#previewItalic').checked].join('|');
  if (signature === lastPreviewSignature) return;
  lastPreviewSignature = signature;
  state.settings.previewText = $('#previewText').value.slice(0, 200);
  state.settings.previewSize = Number($('#previewSize').value) || 40;
  const newWeight = Number($('#previewWeight').value) || 400;
  const newItalic = $('#previewItalic').checked;
  // Only a weight/italic control change drives the axes; typing
  // preview text must not reset a fine variable-weight slider value.
  if (newWeight !== state.settings.previewWeight) state.axes.wght = newWeight;
  if (newItalic !== state.italic)
    state.axes.slnt = newItalic ? Math.min(state.axes.slnt, -12) : 0;
  state.settings.previewWeight = newWeight;
  state.italic = newItalic;
  renderPreview();
  // Debounce the library rerender: rebuilding every shown row on each
  // keystroke janks typing on large collections.
  clearTimeout(previewListTimer);
  previewListTimer = setTimeout(renderList, 250);
  clearTimeout(previewSaveTimer);
  previewSaveTimer = setTimeout(() => {
    previewSaveTimer = null;
    saveSettings().catch(() => toast('Preview settings could not be saved.'));
  }, 400);
}
for (const id of ['#previewText', '#previewSize', '#previewWeight', '#previewItalic']) {
  $(id).addEventListener('input', previewChanged);
  $(id).addEventListener('change', previewChanged);
}

$('#saveSettings').addEventListener('click', async () => {
  state.settings.reducedMotion = $('#optMotion').checked;
  try {
    await saveSettings();
    $('#settingsMsg').textContent = 'Settings saved on this device.';
  } catch {
    $('#settingsMsg').textContent = 'Settings could not be saved on this device.';
  }
});
$('#githubBtn').addEventListener('click', () => {
  api.openGithub().catch(() => toast('The browser could not be opened.'));
});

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
  try {
    state.settings = await api.settingsGet();
  } catch { /* keep defaults; refresh still reports real font data */ }
  document.body.classList.toggle('reduced-motion', state.settings.reducedMotion);
  $('#optMotion').checked = state.settings.reducedMotion;
  state.axes.wght = state.settings.previewWeight;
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
  if (previewSaveTimer)
    details.push('Preview settings have not been saved yet.');
  return { dirty: details.length > 0 && !running, running, detail: details.join(' ') };
};
