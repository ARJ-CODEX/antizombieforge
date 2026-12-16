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

  check('no renderer console errors', errors.length === 0, errors.join('; '));
  console.log(failures === 0 ? 'UI SMOKE OK' : 'UI SMOKE FAILED (' + failures + ')');
  app.exit(failures === 0 ? 0 : 1);
});
