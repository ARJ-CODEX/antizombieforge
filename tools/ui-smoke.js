'use strict';
/* AntiZombieForge GUI smoke test by A.R.J. Run under Xvfb:
   xvfb-run -a node_modules/.bin/electron tools/ui-smoke.js --no-sandbox
   Checks overflow at 420/760/1180 px, navigation, guide, reduced motion,
   and the confirm modal. Saves screenshots next to the project root. */
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');

const root = path.join(__dirname, '..');
const sleep = ms => new Promise(r => setTimeout(r, ms));
let failures = 0;
function check(name, cond, extra = '') {
  console.log((cond ? 'PASS' : 'FAIL') + ' ' + name + (extra ? ' — ' + extra : ''));
  if (!cond) failures++;
}

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: 1180, height: 860, show: true, backgroundColor: '#0a0a0c',
    webPreferences: {
      preload: path.join(__dirname, 'ui-stub-preload.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: true,
    },
  });
  const errors = [];
  win.webContents.on('console-message', (_e, level, message) => { if (level >= 3) errors.push(message); });
  await win.loadFile(path.join(root, 'index.html'));
  // Wait until the window is actually mapped/sized under Xvfb.
  for (let i = 0; i < 40; i++) {
    const w = await win.webContents.executeJavaScript('window.innerWidth').catch(() => 0);
    if (w > 0) break;
    await sleep(250);
  }
  await sleep(700);
  const js = code => win.webContents.executeJavaScript(code);

  check('overview renders counts', await js(`document.getElementById('stat-zombies').textContent === '1'`));
  check('drawer and modal truly hidden (computed style)', await js(`getComputedStyle(document.getElementById('drawer')).display === 'none' && getComputedStyle(document.getElementById('modal-backdrop')).display === 'none'`));
  check('honesty banner present', await js(`document.body.textContent.includes('already exited')`));

  for (const width of [1180, 760, 420]) {
    win.setSize(width, 860);
    await sleep(350);
    for (const view of ['overview', 'zombies', 'orphans', 'ports', 'guide', 'settings']) {
      await js(`document.querySelector('[data-view="${view}"]').click()`);
      await sleep(200);
      const overflow = await js(`({ sw: document.documentElement.scrollWidth, iw: window.innerWidth })`);
      check(`no horizontal overflow ${view} @${width}px`, overflow.sw <= overflow.iw + 1,
        `scrollWidth=${overflow.sw} innerWidth=${overflow.iw}`);
    }
  }

  win.setSize(1180, 860);
  await sleep(300);
  await js(`document.querySelector('[data-view="guide"]').click()`);
  await sleep(250);
  check('guide has all sections', await js(`document.querySelectorAll('.guide-card').length >= 8`));
  check('guide explains reaping', await js(`document.getElementById('view-guide').textContent.includes('reaping')`));

  await js(`document.querySelector('[data-view="zombies"]').click()`);
  await sleep(250);
  check('zombie card with parent', await js(`document.getElementById('zombie-list').textContent.includes('supervisor')`));
  await sleep(700);
  await sleep(700);
  let img = await win.webContents.capturePage();
  fs.writeFileSync(path.join(root, 'ui-smoke-zombies.png'), img.toPNG());

  // Modal two-stage flow
  await js(`[...document.querySelectorAll('#zombie-list button')].find(b => b.textContent.includes('SIGCHLD')).click()`);
  await sleep(250);
  check('modal stage 1 opens', await js(`!document.getElementById('modal-backdrop').hidden`));
  await js(`document.getElementById('modal-confirm').click()`);
  await sleep(350);
  check('modal stage 2 shows exact plan', await js(`document.getElementById('modal-body').textContent.includes('SIGCHLD')`));
  check('confirm disabled until understood', await js(`document.getElementById('modal-confirm').disabled === true`));
  await js(`document.getElementById('modal-understand').click()`);
  await sleep(150);
  check('confirm enabled after understand', await js(`document.getElementById('modal-confirm').disabled === false`));
  await sleep(700);
  img = await win.webContents.capturePage();
  fs.writeFileSync(path.join(root, 'ui-smoke-modal.png'), img.toPNG());
  await js(`document.getElementById('modal-cancel').click()`);
  await sleep(200);
  check('modal cancels cleanly', await js(`document.getElementById('modal-backdrop').hidden === true`));

  // Reduced motion toggle
  await js(`document.querySelector('[data-view="settings"]').click()`);
  await sleep(200);
  await js(`document.getElementById('set-motion').click()`);
  await sleep(250);
  check('reduced motion class applied', await js(`document.body.classList.contains('reduced-motion')`));

  // Hamburger drawer
  await js(`document.getElementById('hamburger').click()`);
  await sleep(200);
  check('hamburger opens drawer', await js(`!document.getElementById('drawer').hidden`));
  await js(`document.getElementById('scrim').click()`);
  await sleep(200);
  check('scrim closes drawer', await js(`document.getElementById('drawer').hidden === true`));

  await js(`document.querySelector('[data-view="overview"]').click()`);
  await sleep(250);
  await sleep(700);
  img = await win.webContents.capturePage();
  fs.writeFileSync(path.join(root, 'ui-smoke-overview.png'), img.toPNG());

  // Overflow audit (2026-12-17): hostile long labels/numbers/paths/env
  // values in every view at 800x600/1024x768/1280x800, default + 22px
  // root font. Asserts document overflow <=1px, no element bbox beyond
  // the viewport, leaf text fits its container (ellipsis/scroll
  // wrappers allowed), and big numbers/timers stay inside their card.
  {
    const views = await js(`[...new Set([...document.querySelectorAll('[data-view]')].map(e => e.dataset.view))]`);
    const inject = `(() => { const LONG = 'UNBREAKABLE_' + 'X'.repeat(90);
      const PATH = '/home/user/' + 'verylongdirectoryname/'.repeat(6) + 'file-with-an-extremely-long-name.conf';
      document.querySelectorAll('body *').forEach(el => {
        if (el.children.length || ['SCRIPT','STYLE','OPTION','INPUT','TEXTAREA','SELECT','SVG','PATH','CANVAS','IMG','BR'].includes(el.tagName)) return;
        const t = (el.textContent || '').trim(); if (!t || el.dataset.hostile) return; el.dataset.hostile = 1;
        if (/^[\\d.,:%+\\-\\s\\/]+$/.test(t) && /\\d/.test(t)) el.textContent = '123,456,789,012,345';
        else if (el.closest('code,pre') || /[\\/=]/.test(t)) el.textContent = t + ' ' + PATH + '=' + LONG;
        else el.textContent = t + ' ' + LONG; });
      document.querySelectorAll('input,textarea').forEach(i => {
        if (i.type !== 'checkbox' && i.type !== 'radio' && !i.dataset.hostile) {
          i.dataset.hostile = 1; i.value = '/home/user/' + 'verylongdirectoryname/'.repeat(5) + 'x.conf'; } });
      return true; })()`;
    const audit = `(() => { const vw = document.documentElement.clientWidth; const out = [];
      const docOv = Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - vw;
      if (docOv > 1) out.push('doc-overflow ' + docOv + 'px');
      const scrollAnc = el => { let p = el.parentElement;
        while (p && p !== document.body) { if (['auto','scroll'].includes(getComputedStyle(p).overflowX)) return true; p = p.parentElement; } return false; };
      const clipAnc = el => { let p = el.parentElement;
        while (p && p !== document.body) { if (['hidden','clip'].includes(getComputedStyle(p).overflowX)) return true; p = p.parentElement; } return false; };
      const vis = el => { const r = el.getBoundingClientRect(), s = getComputedStyle(el);
        return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && !el.closest('[hidden]'); };
      document.querySelectorAll('body *').forEach(el => {
        if (!vis(el) || el.classList.contains('sr') || el.id === 'sparkCanvas') return;
        const r = el.getBoundingClientRect(), s = getComputedStyle(el);
        const name = el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') +
          (typeof el.className === 'string' && el.className ? '.' + el.className.trim().split(/\\s+/).join('.') : '');
        if ((r.right > vw + 1 || r.left < -1) && !scrollAnc(el) && s.position !== 'fixed' &&
            ((el.textContent || '').trim() || !clipAnc(el)))
          out.push('bbox ' + name + ' ' + Math.round(r.left) + '-' + Math.round(r.right) + ' vw ' + vw);
        if (!el.children.length && (el.textContent || '').trim() && !['SCRIPT','STYLE'].includes(el.tagName)) {
          const ell = s.textOverflow === 'ellipsis' && ['hidden','clip'].includes(s.overflowX);
          if (!ell && !scrollAnc(el) && s.display !== 'inline' && el.scrollWidth > el.clientWidth + 1)
            out.push('text-fit ' + name + ' ' + el.scrollWidth + '>' + el.clientWidth);
          if (s.overflowY === 'hidden' && !ell && el.scrollHeight > el.clientHeight + 2 && el.clientHeight > 4)
            out.push('vclip ' + name + ' ' + el.scrollHeight + '>' + el.clientHeight);
          const box = el.closest('.card,.panel,.list-row,.shortcut-row,.step-row,.audit-row,.alert-row,.proc-card,.stat,.sysctl-card,.env-row,.var-row,li');
          if (box && box !== el && !scrollAnc(el)) { const c = box.getBoundingClientRect();
            if (r.right > c.right + 1 || r.left < c.left - 1) out.push('leaf-in-box ' + name); }
        } });
      document.querySelectorAll('.card .value,.stat-num,.score-num,.session-timer,#sessionTimer').forEach(el => {
        if (!vis(el)) return;
        const card = el.closest('.card,.panel,.stat,.score-ring,section,article') || el.parentElement;
        if (!card) return; const r = el.getBoundingClientRect(), c = card.getBoundingClientRect();
        if (r.left < c.left - 1 || r.right > c.right + 1) out.push('bignum-in-card ' + (el.className || el.id));
        if (el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflowX !== 'hidden')
          out.push('bignum-scroll ' + (el.className || el.id)); });
      return out; })()`;
    for (const font of [0, 22]) for (const [w, h] of [[800, 600], [1024, 768], [1280, 800]]) {
      win.setSize(w, h); await sleep(120);
      await js(font ? `document.documentElement.style.fontSize = '22px'`
                    : `document.documentElement.style.fontSize = ''`);
      const bad = [];
      for (const v of views) {
        await js(`document.querySelector('[data-view="${v}"]')?.click()`); await sleep(70);
        await js(inject); await sleep(30);
        await js(`(() => { const sp = document.querySelector('#sessionPanel');
          if (sp && '${v}' === 'boost') { sp.hidden = false;
            const t = document.querySelector('#sessionTimer'); if (t) t.textContent = '127:59:59'; } })()`);
        const fails = await js(audit);
        if (fails.length) bad.push(v + ': ' + fails.slice(0, 3).join('; '));
      }
      check(`overflow audit hostile @${w}x${h} font${font || 'def'}`, bad.length === 0, bad.join(' | '));
    }
    // Hostile modal pass at 800x600 / 22px.
    win.setSize(800, 600); await sleep(120);
    await js(`document.documentElement.style.fontSize = '22px'`);
    await js(`document.querySelectorAll('.modal-wrap,.modal,[id*="modal" i]').forEach(m => {
      let p = m; while (p && p !== document.body) { if (p.hidden) p.hidden = false; p = p.parentElement; } })`);
    await js(inject); await sleep(80);
    const modalFails = await js(audit);
    check('overflow audit hostile modal @800x600 font22', modalFails.length === 0,
      modalFails.slice(0, 4).join('; '));
    await js(`document.documentElement.style.fontSize = ''`);
  }

  check('no renderer console errors', errors.length === 0, errors.join('; '));
  console.log(failures === 0 ? 'UI SMOKE OK' : 'UI SMOKE FAILED (' + failures + ')');
  app.exit(failures === 0 ? 0 : 1);
});
