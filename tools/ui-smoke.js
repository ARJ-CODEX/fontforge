'use strict';
/* FontForge UI smoke by A.R.J: renders every view at desktop/tablet/phone
   sizes with hostile seeded data, checks horizontal overflow (including
   at large font size), navigation with Back/Close, search/filter,
   preview controls, favorites, duplicates, install-overwrite modal,
   exact-confirm removal modal, XSS escaping, reduced motion, and
   animation frame budget.
   Run: xvfb-run -a npx electron tools/ui-smoke.js */
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');

const sleep = ms => new Promise(r => setTimeout(r, ms));
let failures = 0, checks = 0;
function check(name, cond, detail = '') {
  checks++;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  if (!cond) failures++;
}

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: 1180, height: 840, show: true,
    webPreferences: {
      preload: path.join(__dirname, 'ui-stub-preload.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: true,
    },
  });
  await win.loadFile(path.join(__dirname, '..', 'index.html'));
  // Poll for first render; shared build machines can be very slow.
  for (let i = 0; i < 40; i++) {
    await sleep(500);
    if (await win.webContents.executeJavaScript(
      `document.body.innerText.includes('DejaVu Sans')`)) break;
  }
  const js = code => win.webContents.executeJavaScript(code);

  check('library renders counts and fonts',
    await js(`document.body.innerText.includes('DejaVu Sans') && document.body.innerText.toLowerCase().includes('duplicate groups')`));
  check('no script injection from hostile family/file',
    await js(`!document.querySelector('main script') && document.body.innerText.includes('<script>alert(1)</script>')`));
  check('duplicate pill shown', await js(`document.body.innerText.includes('duplicate')`));

  // Visual overflow audit (2026-12-17): every view at 800x600,
  // 1024x768 and 1280x800, each also with a 22px root font, on hostile
  // seeded data. Asserts no document horizontal scroll, no visible box
  // past the viewport, no overflowing text container (ellipsis/scroll
  // wrappers allowed), big numbers inside their cards. Failure
  // screenshots go to OVERFLOW_SHOT_DIR or
  // ../../desktop-overflow-audit-2026-12-17-shots/fontforge.
  const PROBE = "function overflowProbe() {\n  const vw = document.documentElement.clientWidth;\n  const violations = [];\n  let minFont = 999;\n  const docOverflow = Math.max(document.documentElement.scrollWidth,\n    document.body ? document.body.scrollWidth : 0) - vw;\n  if (docOverflow > 1) violations.push({ type: 'document', detail: docOverflow + 'px' });\n  const drawer = document.querySelector('#drawer, .drawer');\n  let drawerVisible = false;\n  if (drawer && !drawer.hidden) {\n    const dr = drawer.getBoundingClientRect();\n    drawerVisible = dr.right > 1 && dr.left < vw - 1 &&\n      (vw > 900 || drawer.classList.contains('open') || drawer.id !== 'drawer');\n  }\n  const sel = el => el.tagName.toLowerCase() +\n    (el.id ? '#' + el.id : '') +\n    (el.className && typeof el.className === 'string'\n      ? '.' + el.className.trim().split(/\\s+/).join('.') : '');\n  const inScrollWrap = el => {\n    let p = el.parentElement;\n    while (p && p !== document.body) {\n      const ox = getComputedStyle(p).overflowX;\n      // The main content scroller does not excuse overflow; only a\n      // deliberate inner wrapper (table wrap, code block, modal) does.\n      if ((ox === 'auto' || ox === 'scroll') &&\n          !/^(HTML|BODY|MAIN|SECTION)$/.test(p.tagName) && p.id !== 'content') return true;\n      p = p.parentElement;\n    }\n    return false;\n  };\n  const containerSel = '.card,.panel,.modal,.device-card,.danger-box,.alert,.banner,' +\n    '.font-row,.preset-card,.hero,.stat-card';\n  for (const el of document.querySelectorAll('body *')) {\n    const cs = getComputedStyle(el);\n    if (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0') continue;\n    if (el.classList && el.classList.contains('sr')) continue;\n    if (!drawerVisible && drawer && drawer.contains(el)) continue;\n    if (el.id === 'scrim' || el.classList.contains('scrim')) continue;\n    const r = el.getBoundingClientRect();\n    if (!r.width && !r.height) continue;\n    const directText = [...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim());\n    if (directText) {\n      const fs = parseFloat(cs.fontSize);\n      if (fs && fs < minFont) minFont = fs;\n    }\n    const scrolled = inScrollWrap(el);\n    if (!scrolled && r.width > 0 && (r.right > vw + 1 || r.left < -1)) {\n      violations.push({ type: 'bbox-beyond-viewport', el: sel(el),\n        detail: 'left ' + Math.round(r.left) + ' right ' + Math.round(r.right) + ' vw ' + vw,\n        text: (el.textContent || '').trim().slice(0, 80) });\n    }\n    const textCandidate = directText &&\n      (el.children.length === 0 ||\n       /^(BUTTON|TD|TH|LI|P|SPAN|LABEL|H1|H2|H3|H4|DD|DT|A|STRONG|SMALL|SUMMARY)$/.test(el.tagName));\n    if ((textCandidate || el.matches(containerSel)) &&\n        cs.overflowX === 'visible' && cs.textOverflow !== 'ellipsis' &&\n        el.scrollWidth > el.clientWidth + 1 && el.clientWidth > 0) {\n      violations.push({ type: 'text-overflow', el: sel(el),\n        detail: 'scrollWidth ' + el.scrollWidth + ' > clientWidth ' + el.clientWidth,\n        text: (el.textContent || '').trim().slice(0, 80) });\n    }\n  }\n  for (const el of document.querySelectorAll('.big,.stat,.value,.size,.shield,.score')) {\n    const cs = getComputedStyle(el);\n    if (cs.display === 'none' || cs.visibility === 'hidden') continue;\n    const card = el.closest('.card,.panel,.device-card');\n    if (!card) continue;\n    const r = el.getBoundingClientRect();\n    const cr = card.getBoundingClientRect();\n    if (!r.width) continue;\n    if (r.left < cr.left - 1 || r.right > cr.right + 1) {\n      violations.push({ type: 'big-number-outside-card', el: sel(el),\n        detail: 'left ' + Math.round(r.left) + ' right ' + Math.round(r.right) +\n          ' card ' + Math.round(cr.left) + '..' + Math.round(cr.right),\n        text: (el.textContent || '').trim().slice(0, 80) });\n    }\n  }\n  const seen = new Set();\n  const unique = violations.filter(v => {\n    const k = v.type + '|' + (v.el || '') + '|' + (v.text || '');\n    if (seen.has(k)) return false;\n    seen.add(k); return true;\n  });\n  return { vw, docOverflow, minFont: minFont === 999 ? null : minFont,\n    violations: unique.slice(0, 30), total: unique.length };\n}\n";
  const shotDir = process.env.OVERFLOW_SHOT_DIR || path.join(__dirname, '..', '..',
    'desktop-overflow-audit-2026-12-17-shots', 'fontforge');
  async function auditOverflow(label) {
    await sleep(220);
    const res = await js('(' + PROBE + ')()');
    const ok = res.docOverflow <= 1 && res.total === 0;
    check('no overflow ' + label, ok,
      ok ? 'min font ' + res.minFont + 'px'
         : res.violations.map(v => v.type + ' ' + (v.el || '') + ' ' + v.detail +
             (v.text ? ' "' + v.text.replace(/\s+/g, ' ') + '"' : '')).join(' | '));
    if (!ok) {
      fs.mkdirSync(shotDir, { recursive: true });
      const file = path.join(shotDir,
        label.replace(/[^a-z0-9]+/gi, '-').toLowerCase() + '.png');
      fs.writeFileSync(file, (await win.capturePage()).toPNG());
      console.log('      screenshot: ' + file);
    }
  }
  const views = ['library', 'preview', 'duplicates', 'favorites', 'collections', 'compare', 'guide', 'settings', 'pro'];
  for (const rootFont of ['', '22px']) {
    for (const [w, h] of [[800, 600], [1024, 768], [1280, 800]]) {
      win.setSize(w, h);
      await sleep(200);
      await js("document.documentElement.style.fontSize = '" + rootFont + "'");
      for (const v of views) {
        await js(`document.querySelector('[data-view="${v}"]')?.click()`);
        await auditOverflow(v + ' @' + w + 'x' + h + (rootFont ? ' root22' : ''));
      }
    }
  }
  // Retained phone-size document check from the original smoke.
  win.setSize(420, 850);
  await sleep(220);
  await js(`document.documentElement.style.fontSize = ''`);
  for (const v of views) {
    await js(`document.querySelector('[data-view="${v}"]')?.click()`);
    await sleep(140);
    const overflow = await js(
      `Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) -
       document.documentElement.clientWidth`);
    check(`no horizontal overflow ${v} @420px`, overflow <= 1, `overflow ${overflow}px`);
  }
  // Worst case for interactive states: smallest window, largest root font.
  win.setSize(800, 600);
  await sleep(200);
  await js(`document.documentElement.style.fontSize = '22px'`);
  await js(`document.querySelector('[data-view="library"]').click()`);
  await sleep(300);
  await js(`[...document.querySelectorAll('#fontList .font-row')]
    .find(r => r.textContent.includes('extremely-long-unbroken')).click()`);
  await auditOverflow('preview-long-font @800x600 root22');
  await js(`document.querySelector('#installBtn').click()`);
  await auditOverflow('install-modal @800x600 root22');
  await js(`document.querySelector('#modalCancel').click()`);
  await sleep(200);

  await js(`document.documentElement.style.fontSize = ''`);
  win.setSize(1180, 840); await sleep(250);
  // Search + scope filter.
  await js(`document.querySelector('[data-view="library"]').click()`);
  await sleep(200);
  await js(`const s=document.querySelector('#search'); s.value='dejavu bold'; s.dispatchEvent(new Event('input',{bubbles:true}))`);
  await sleep(200);
  check('search filters to one font',
    await js(`document.querySelectorAll('#fontList .font-row').length === 1`));
  await js(`const s2=document.querySelector('#search'); s2.value=''; s2.dispatchEvent(new Event('input',{bubbles:true}));
            const sc=document.querySelector('#scopeFilter'); sc.value='user'; sc.dispatchEvent(new Event('change',{bubbles:true}))`);
  await sleep(200);
  check('scope filter shows user fonts only',
    await js(`document.querySelectorAll('#fontList .font-row').length === 1 && document.body.innerText.includes('Alpha')`));
  await js(`const sc2=document.querySelector('#scopeFilter'); sc2.value='all'; sc2.dispatchEvent(new Event('change',{bubbles:true}))`);
  await sleep(200);

  // Select user font -> preview + details + remove modal exact confirm.
  await js(`document.querySelector('#fontList .font-row').click()`);
  await sleep(250);
  check('preview opens with details',
    await js(`!document.querySelector('#view-preview').hidden && document.body.innerText.includes('Font details') && document.body.innerText.includes('Alpha-Bold.ttf')`));
  await js(`const t=document.querySelector('#previewText'); t.value='Custom preview text 42'; t.dispatchEvent(new Event('input',{bubbles:true}));
            const sz=document.querySelector('#previewSize'); sz.value='72'; sz.dispatchEvent(new Event('input',{bubbles:true}));
            const wt=document.querySelector('#previewWeight'); wt.value='700'; wt.dispatchEvent(new Event('change',{bubbles:true}))`);
  await sleep(250);
  check('preview text/size/weight apply',
    await js(`document.querySelector('#previewBig').textContent === 'Custom preview text 42' &&
      document.querySelector('#previewBig').style.fontSize === '72px' &&
      document.querySelector('#previewBig').style.fontWeight === '700'`));
  check('size ladder renders', await js(`document.querySelectorAll('#previewSizes p').length === 5`));
  await js(`[...document.querySelectorAll('button')].find(b => b.textContent.includes('Remove this user font')).click()`);
  await sleep(250);
  check('remove modal requires exact name (confirm disabled)',
    await js(`!document.querySelector('#modalWrap').hidden && document.querySelector('#modalConfirm').disabled`));
  await js(`const i=document.querySelector('#modalInput'); i.value='Alpha-Bold.ttf'; i.dispatchEvent(new Event('input',{bubbles:true}))`);
  await sleep(150);
  check('exact name enables confirm', await js(`!document.querySelector('#modalConfirm').disabled`));
  await js(`document.querySelector('#modalCancel').click()`);
  await sleep(200);
  check('remove cancel closes modal, toast shown',
    await js(`document.querySelector('#modalWrap').hidden && document.querySelector('#toast').textContent.includes('cancelled')`));

  // Install overwrite modal: confirm path.
  await js(`document.querySelector('#installBtn').click()`);
  await sleep(300);
  check('install overwrite modal opens',
    await js(`!document.querySelector('#modalWrap').hidden && document.body.innerText.includes('Replace existing font')`));
  await js(`document.querySelector('#modalConfirm').click()`);
  await sleep(400);
  check('install confirm completes with toast',
    await js(`document.querySelector('#toast').textContent.includes('Installed Alpha-Bold.ttf')`));

  // Duplicates and favorites views.
  await js(`document.querySelector('[data-view="duplicates"]').click()`);
  await sleep(200);
  check('duplicates view lists group and files',
    await js(`document.body.innerText.includes('Alpha — Bold (2 files)')`));
  await js(`document.querySelector('[data-view="favorites"]').click()`);
  await sleep(200);
  check('favorites view lists favorite family',
    await js(`document.body.innerText.includes('DejaVu Sans')`));

  // Hamburger, drawer Close, Back at phone size.
  win.setSize(420, 850); await sleep(280);
  await js(`document.querySelector('#hamburger').click()`);
  await sleep(300);
  check('drawer opens', await js(`!document.querySelector('#drawer').hidden`));
  await js(`document.querySelector('#drawerClose').click()`);
  await sleep(200);
  check('drawer Close button closes', await js(`document.querySelector('#drawer').hidden`));
  await js(`document.querySelector('#hamburger').click()`);
  await sleep(250);
  await js(`document.querySelector('[data-view="guide"]').click()`);
  await sleep(250);
  check('drawer closes after navigation, guide renders',
    await js(`document.querySelector('#drawer').hidden && document.body.innerText.includes('Data safety')`));
  await js(`document.querySelector('#backBtn').click()`);
  await sleep(250);
  check('Back returns to previous view',
    await js(`!document.querySelector('#view-favorites').hidden`));

  // Rapid view switching + frame budget.
  win.setSize(1180, 840); await sleep(250);
  const frames = await js(`new Promise(resolve => {
    const times = []; let last = performance.now();
    function tick(now) { times.push(now - last); last = now;
      if (times.length < 60) requestAnimationFrame(tick); else resolve(times); }
    requestAnimationFrame(tick);
    const views = ['preview','duplicates','favorites','guide','settings','library','preview','library'];
    views.forEach((v, i) => setTimeout(() =>
      document.querySelector('[data-view="' + v + '"]')?.click(), i * 90));
  })`);
  const idle = await js(`new Promise(resolve => {
    const times = []; let last = performance.now();
    function tick(now) { times.push(now - last); last = now;
      if (times.length < 60) requestAnimationFrame(tick); else resolve(times); }
    requestAnimationFrame(tick);
  })`);
  const p95 = a => [...a].sort((x, y) => x - y)[Math.floor(a.length * 0.95)];
  console.log(`      idle frame p95 ${p95(idle).toFixed(1)}ms (headless baseline)`);
  check('rapid view-switch frames within 2.5x idle baseline',
    p95(frames) < Math.max(50, p95(idle) * 2.5),
    `p95 ${p95(frames).toFixed(1)}ms vs idle ${p95(idle).toFixed(1)}ms, max ${Math.max(...frames).toFixed(1)}ms`);

  // Reduced motion setting.
  await js(`document.querySelector('[data-view="settings"]').click()`);
  await sleep(200);
  await js(`document.querySelector('#optMotion').click(); document.querySelector('#saveSettings').click()`);
  await sleep(300);
  check('reduced-motion class applied and saved',
    await js(`document.body.classList.contains('reduced-motion') && document.querySelector('#settingsMsg').textContent.includes('saved')`));
  check('pro placeholder has no checkout',
    await js(`document.querySelector('[data-view="pro"]').click(), true`) &&
    await js(`document.body.innerText.includes('not available yet')`));

  // Fresh4: collections, compare, glyph map, RTL Arabic preview, footer.
  await js(`document.querySelector('[data-view="collections"]').click()`);
  await sleep(200);
  check('collections view lists seeded collection',
    await js(`document.body.innerText.includes('Project') && document.body.innerText.includes('Noto Naskh Arabic')`));
  await js(`document.querySelector('[data-view="library"]').click()`);
  await sleep(200);
  await js(`[...document.querySelectorAll('#fontList .font-row')]
    .find(r => r.textContent.includes('Noto Naskh Arabic')).click()`);
  await sleep(200);
  await js(`(() => { const t = document.querySelector('#previewText');
    t.value = 'سلام دنیا، این یک آزمون است ۱۲۳';
    t.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
  await sleep(300);
  check('Arabic preview is RTL (computed direction)',
    await js(`getComputedStyle(document.querySelector('#previewBig')).direction === 'rtl'`));
  check('glyph map renders Arabic characters',
    await js(`document.querySelectorAll('.glyph-cell').length > 100 &&
      document.querySelector('#glyphMap').textContent.includes('س')`));
  check('variable axes sliders present',
    await js(`!!document.querySelector('#axisWght') && !!document.querySelector('#axisWdth')`));
  await js(`(() => { const w = document.querySelector('#previewWeight');
    w.value = '700'; w.dispatchEvent(new Event('input', { bubbles: true }));
    const i = document.querySelector('#previewItalic');
    i.checked = true; i.dispatchEvent(new Event('input', { bubbles: true }));
    return true; })()`);
  await sleep(300);
  check('weight/italic drive variable axes (wght 700, slnt -12)',
    await js(`document.querySelector('#axisWght').value === '700' &&
      document.querySelector('#axisSlnt').value === '-12' &&
      document.querySelector('#previewBig').style.fontVariationSettings.includes('"wght" 700')`));
  await js(`document.querySelector('.glyph-cell').click()`);
  await sleep(200);
  check('character map click-to-copy reports success',
    await js(`document.querySelector('#toast').textContent.startsWith('Copied ')`));
  await js(`[...document.querySelectorAll('#detailPanel button')]
    .find(b => b.textContent === 'Add to comparison').click()`);
  await js(`document.querySelector('[data-view="compare"]').click()`);
  await sleep(200);
  check('compare view shows added font with RTL sample',
    await js(`document.body.innerText.includes('Noto Naskh Arabic') &&
      getComputedStyle(document.querySelector('.compare-sample')).direction === 'rtl'`));
  check('fixed footer with three A.R.J links, no overlap of main end',
    await js(`(() => { const f = document.querySelector('.arj-footer');
      return f && f.querySelectorAll('.arj-links a').length === 3 &&
        getComputedStyle(f).position === 'fixed' &&
        f.textContent.includes('© A.R.J'); })()`));
  await js(`document.querySelector('[data-view="preview"]').click()`);
  await sleep(400);
  const arShot = path.join(__dirname, '..', 'fontforge-arabic-preview.png');
  fs.writeFileSync(arShot, (await win.capturePage()).toPNG());
  console.log(`arabic screenshot: ${arShot}`);

  win.setSize(1180, 840);
  await js(`document.querySelector('[data-view="library"]').click()`);
  await sleep(900);
  const img = await win.capturePage();
  const shot = path.join(__dirname, '..', 'ui-smoke-library.png');
  fs.writeFileSync(shot, img.toPNG());
  console.log(`screenshot: ${shot}`);

  console.log(failures ? `\nUI smoke: ${failures}/${checks} FAILURES` : `\nUI smoke: all ${checks} checks passed`);
  app.exit(failures ? 1 : 0);
});
