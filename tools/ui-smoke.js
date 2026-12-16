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

  const sizes = [[1180, 840], [760, 900], [420, 850]];
  const views = ['library', 'preview', 'duplicates', 'favorites', 'guide', 'settings', 'pro'];
  for (const [w, h] of sizes) {
    win.setSize(w, h);
    await sleep(220);
    for (const v of views) {
      await js(`document.querySelector('[data-view="${v}"]')?.click()`);
      await sleep(130);
      const overflow = await js(
        `Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - document.documentElement.clientWidth`);
      check(`no horizontal overflow ${v} @${w}px`, overflow <= 1, `overflow ${overflow}px`);
    }
  }
  win.setSize(420, 850); await sleep(220);
  await js(`document.documentElement.style.fontSize = '22px'`);
  for (const v of views) {
    await js(`document.querySelector('[data-view="${v}"]')?.click()`);
    await sleep(130);
    const overflow = await js(
      `Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - document.documentElement.clientWidth`);
    check(`no horizontal overflow ${v} @420px large font`, overflow <= 1, `overflow ${overflow}px`);
  }
  await js(`document.documentElement.style.fontSize = ''`);

  // Search + scope filter.
  win.setSize(1180, 840); await sleep(250);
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
