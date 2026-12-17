'use strict';
/* AntiZombieForge renderer by A.R.J. All process data is rendered with
   textContent only, so hostile process names can never inject markup. */
const api = window.antiZombieForge;
const $ = id => document.getElementById(id);
let snapshot = null;
let settings = { watchSec: 10, reducedMotion: false, ownOnly: true, showAllOrphans: false };
let watchTimer = null;
let scanning = false;
let scanQueued = false;
let knownZombies = new Set();
let currentView = 'overview';
let pendingPlan = null; // {token, request}

const dateFmt = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeStyle: 'medium' });
const numFmt = new Intl.NumberFormat('en-US');

function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
}
function fmtAge(sec) {
  if (!Number.isFinite(sec) || sec === null) return 'unknown';
  sec = Math.floor(sec);
  if (sec < 60) return sec + ' sec';
  const m = Math.floor(sec / 60);
  if (m < 60) return m + ' min ' + (sec % 60) + ' sec';
  const h = Math.floor(m / 60);
  if (h < 48) return h + ' hr ' + (m % 60) + ' min';
  return Math.floor(h / 24) + ' days ' + (h % 24) + ' hr';
}
function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toast._timer);
  toast._timer = setTimeout(() => { t.hidden = true; }, 9000);
}
function showAlert(msg) {
  const a = $('alert');
  a.textContent = msg;
  a.hidden = false;
}

/* ---------- navigation ---------- */
function setDrawer(open) {
  $('drawer').hidden = !open;
  $('scrim').hidden = !open;
  $('hamburger').setAttribute('aria-expanded', String(open));
}
function showView(name) {
  currentView = name;
  document.querySelectorAll('.view').forEach(v => { v.hidden = v.id !== 'view-' + name; });
  document.querySelectorAll('.nav-item').forEach(n => n.classList.toggle('active', n.dataset.view === name));
  setDrawer(false);
  if (name === 'history') loadHistory();
  window.scrollTo(0, 0);
}
$('hamburger').addEventListener('click', () => setDrawer($('drawer').hidden));
$('scrim').addEventListener('click', () => setDrawer(false));
document.querySelectorAll('.nav-item').forEach(n => n.addEventListener('click', () => showView(n.dataset.view)));
document.querySelectorAll('[data-goto]').forEach(b => b.addEventListener('click', () => showView(b.dataset.goto)));
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') { setDrawer(false); if (!$('modal-backdrop').hidden) closeModal(true); }
});

/* ---------- rendering ---------- */
function badge(text, cls) { return el('span', 'badge' + (cls ? ' ' + cls : ''), text); }
function field(grid, label, value) {
  const d = el('div');
  d.append(el('dt', null, label), el('dd', null, value));
  grid.appendChild(d);
}
function explainBlock(lines) {
  const box = el('div', 'explain');
  box.appendChild(el('strong', null, 'What this means'));
  for (const line of lines) box.appendChild(el('p', null, line));
  return box;
}
function actionButton(label, cls, request, stageTitle, stageLines, allowEscalate) {
  const b = el('button', 'btn btn-small ' + cls, label);
  b.addEventListener('click', () => openStageOne(request, stageTitle, stageLines, allowEscalate));
  return b;
}

function zombieCard(z) {
  const card = el('article', 'card proc');
  const head = el('div', 'proc-head');
  head.append(el('span', 'proc-name', z.comm), badge('ZOMBIE', 'red'), badge('PID ' + z.pid));
  if (!z.ownUid) head.appendChild(badge('other user (UID ' + z.uid + ')', 'grey'));
  if (z.parentCritical) head.appendChild(badge('critical parent', 'grey'));
  card.appendChild(head);
  const grid = el('dl', 'proc-grid');
  field(grid, 'Parent', z.parentName + ' (PID ' + z.ppid + ')');
  field(grid, 'Parent state', z.parentState || 'not found');
  field(grid, 'Age', fmtAge(z.ageSec));
  field(grid, 'Started', z.startedAt ? dateFmt.format(new Date(z.startedAt)) : 'unknown');
  field(grid, 'Owner UID', String(z.uid));
  card.appendChild(grid);
  card.appendChild(explainBlock(z.explanation || []));
  const row = el('div', 'row');
  row.appendChild(actionButton('SIGCHLD nudge to parent', 'btn-gold',
    { action: 'nudge-parent', pid: z.pid, starttime: z.starttime },
    'Nudge the parent to reap',
    ['This sends SIGCHLD — the normal "a child exited" notification — to "' + z.parentName + '" (PID ' + z.ppid + '). Nothing is terminated. The next step shows the exact plan for your confirmation.'],
    false));
  row.appendChild(actionButton('Terminate parent (last resort)', 'btn-red',
    { action: 'terminate-parent', pid: z.pid, starttime: z.starttime },
    'Terminate the parent (last resort)',
    ['This ends "' + z.parentName + '" (PID ' + z.ppid + ') so the zombie is reparented to PID 1 and reaped. It also ends everything else that program was doing. Try the SIGCHLD nudge first. The next step shows the exact plan for your confirmation.'],
    true));
  card.appendChild(row);
  return card;
}

function orphanCard(o) {
  const card = el('article', 'card proc');
  const head = el('div', 'proc-head');
  head.append(el('span', 'proc-name', o.comm), badge('ORPHAN', ''), badge('PID ' + o.pid));
  if (o.critical) head.appendChild(badge('critical — never signaled', 'grey'));
  if (!o.ownUid) head.appendChild(badge('other user (UID ' + o.uid + ')', 'grey'));
  if (o.isSelf) head.appendChild(badge('this app', 'grey'));
  card.appendChild(head);
  const grid = el('dl', 'proc-grid');
  field(grid, 'Why listed', o.orphanReason);
  field(grid, 'State', o.state);
  field(grid, 'Age', fmtAge(o.ageSec));
  field(grid, 'Started', o.startedAt ? dateFmt.format(new Date(o.startedAt)) : 'unknown');
  field(grid, 'Owner UID', String(o.uid));
  card.appendChild(grid);
  if (o.cmdline) card.appendChild(el('p', 'cmdline', o.cmdline));
  card.appendChild(explainBlock(o.explanation || []));
  const row = el('div', 'row');
  if (!o.critical && !o.isSelf && !o.isAncestor) {
    row.appendChild(actionButton(o.ownUid ? 'Terminate this orphan…' : 'Show administrator preview…', o.ownUid ? 'btn-red' : 'btn-ghost',
      { action: 'terminate-orphan', pid: o.pid, starttime: o.starttime },
      'Terminate orphaned process',
      ['SIGTERM asks "' + o.comm + '" (PID ' + o.pid + ') to shut down cleanly. The next step shows the exact plan for your confirmation.'],
      o.ownUid));
  } else {
    row.appendChild(el('span', 'meta', 'No action available: this process is protected.'));
  }
  card.appendChild(row);
  return card;
}

/* List re-render guard (GameBoostForge lesson): watch scans rebuilt every
   card list, destroying a focused action button and scroll position.
   Skip the rebuild when the rendered signature is unchanged (age is
   signed by its displayed text, so a scan that changes nothing visible
   does not rebuild); when it does change, preserve focus, checked
   state, and scroll across the rebuild. */
const listSignatures = new WeakMap();
function renderList(container, items, cardFn, emptyTitle, emptyBody, notice) {
  const signature = JSON.stringify([items, emptyTitle, emptyBody, notice || ''],
    (k, v) => (k === 'ageSec' ? fmtAge(v) : v));
  if (listSignatures.get(container) === signature && container.childElementCount) return;
  listSignatures.set(container, signature);
  const active = document.activeElement;
  let activeKey = null;
  if (active && container.contains(active)) {
    const buttons = [...container.querySelectorAll('button, input, select, [tabindex]')];
    activeKey = { index: buttons.indexOf(active), text: active.textContent };
  }
  const checked = [...container.querySelectorAll('input[type=checkbox]')].map(cb => cb.checked);
  const scrollY = window.scrollY, containerScroll = container.scrollTop;
  container.replaceChildren();
  if (notice) container.appendChild(el('div', 'card empty', notice));
  if (!items.length) {
    const e = el('div', 'card empty');
    e.append(el('strong', null, emptyTitle), el('span', null, emptyBody));
    container.appendChild(e);
  } else {
    for (const item of items) container.appendChild(cardFn(item));
  }
  [...container.querySelectorAll('input[type=checkbox]')]
    .forEach((cb, i) => { if (i < checked.length) cb.checked = checked[i]; });
  if (activeKey && activeKey.index >= 0) {
    const buttons = [...container.querySelectorAll('button, input, select, [tabindex]')];
    const next = buttons.find(b => b.textContent === activeKey.text) || buttons[activeKey.index];
    if (next) next.focus({ preventScroll: true });
  }
  container.scrollTop = containerScroll;
  window.scrollTo(window.scrollX, scrollY);
}

function render() {
  if (!snapshot) return;
  const c = snapshot.counts;
  $('stat-total').textContent = numFmt.format(snapshot.total);
  $('stat-zombies').textContent = numFmt.format(c.zombies);
  $('stat-orphans').textContent = numFmt.format(c.orphans);
  $('stat-actionable').textContent = numFmt.format(c.orphansOwnActionable);
  $('stat-ports').textContent = numFmt.format(c.candidatePorts);
  $('stat-stale').textContent = numFmt.format(c.staleFiles);
  $('scan-meta').textContent = 'Last scan: ' + dateFmt.format(new Date(snapshot.generatedAt)) +
    ' · your UID: ' + snapshot.ownUid + (watchTimer ? ' · watch mode on (every ' + settings.watchSec + ' sec)' : '');

  let zombies = snapshot.zombies;
  let orphans = snapshot.orphans;
  if (settings.ownOnly) {
    zombies = zombies.filter(z => z.ownUid);
    orphans = orphans.filter(o => o.ownUid);
  }
  if (!settings.showAllOrphans) orphans = orphans.filter(o => !o.critical);
  renderList($('zombie-list'), zombies, zombieCard,
    'No zombies found',
    settings.ownOnly && c.zombies > 0
      ? 'There are ' + c.zombies + ' zombie(s) belonging to other users. Turn off "Show only my processes" in Settings to see them.'
      : 'Every exited process has been reaped by its parent. This is the healthy state.');
  renderList($('orphan-list'), orphans, orphanCard,
    'No orphaned processes to show',
    'Nothing is running detached from a dead parent' + (settings.showAllOrphans ? '.' : ' (critical services are hidden; enable "Show all orphans" in Settings to include them).'));

  renderList($('port-list'), snapshot.ports, p => {
    const card = el('article', 'card proc');
    const head = el('div', 'proc-head');
    head.append(el('span', 'proc-name', p.proto.toUpperCase() + ' ' + p.address + ':' + p.port),
      badge(p.kind, p.kind === 'zombie' ? 'red' : ''), badge('PID ' + p.pid + ' · ' + p.comm));
    card.appendChild(head);
    return card;
  }, 'No candidate ports', 'No listening socket is held by a zombie or orphan candidate.');

  renderList($('stale-list'), snapshot.staleFiles, f => {
    const card = el('article', 'card proc');
    const head = el('div', 'proc-head');
    head.append(el('span', 'proc-name', f.path), badge(f.stale ? 'STALE' : 'current', f.stale ? 'red' : 'grey'));
    card.appendChild(head);
    card.appendChild(el('p', null, f.reason));
    card.appendChild(el('p', 'meta', 'Last modified: ' + dateFmt.format(new Date(f.mtime))));
    if (f.stale) {
      const row = el('div', 'row');
      row.appendChild(actionButton('Remove this stale file…', 'btn-red',
        { action: 'remove-stale-file', path: f.path },
        'Remove stale PID/lock file',
        ['Only this one file is deleted, and it is re-checked immediately before removal. The next step shows the exact plan for your confirmation.'],
        false));
      card.appendChild(row);
    }
    return card;
  }, 'No PID/lock files found', 'No .pid or .lock files were found in your runtime and user cache/run directories.',
  snapshot.staleFilesTruncated
    ? 'Showing ' + snapshot.staleFiles.length + ' of ' + snapshot.staleFilesTotal +
      ' PID/lock files (scan capped at ' + snapshot.staleFilesLimit +
      ' per folder); more may exist and the stale count is a lower bound.'
    : '');
}

/* ---------- scan & watch ---------- */
async function scan(reason) {
  if (scanning) { scanQueued = true; return; } // coalesce, never silently drop
  scanning = true;
  $('rescan').disabled = true;
  try {
    const snap = await api.scan();
    const fresh = snap.zombies.filter(z => !knownZombies.has(z.pid + ':' + z.starttime));
    if (reason === 'watch' && fresh.length && knownZombies.size >= 0 && snapshot) {
      showAlert('Watch alert: ' + fresh.length + ' new zombie(s) appeared: ' +
        fresh.map(z => '"' + z.comm + '" (PID ' + z.pid + ', parent ' + z.parentName + ' PID ' + z.ppid + ')').join('; ') +
        '. Open the Zombies view to review safe actions.');
    }
    knownZombies = new Set(snap.zombies.map(z => z.pid + ':' + z.starttime));
    snapshot = snap;
    render();
  } catch (err) {
    showAlert('Scan failed: ' + (err && err.message ? err.message : 'unknown error'));
  } finally {
    scanning = false;
    $('rescan').disabled = false;
    if (scanQueued) { scanQueued = false; scan('watch'); }
  }
}
function setWatch(on) {
  if (on && !watchTimer) {
    watchTimer = setInterval(() => { if (!document.hidden) scan('watch'); }, settings.watchSec * 1000);
  } else if (!on && watchTimer) {
    clearInterval(watchTimer);
    watchTimer = null;
  }
  $('watch-toggle').textContent = 'Watch: ' + (watchTimer ? 'on' : 'off');
  $('watch-toggle').setAttribute('aria-pressed', String(!!watchTimer));
  $('watch-toggle-2').textContent = watchTimer ? 'Stop watch' : 'Start watch';
  $('watch-status').textContent = watchTimer
    ? 'Watch mode is on: rescanning every ' + settings.watchSec + ' seconds, pausing while the window is hidden. New zombies raise an alert here and at the top of the window.'
    : 'Watch mode is off. Turn it on to rescan at a bounded interval and get an alert when a new zombie appears.';
  render();
}
$('rescan').addEventListener('click', () => scan('manual'));
$('watch-toggle').addEventListener('click', () => setWatch(!watchTimer));
$('watch-toggle-2').addEventListener('click', () => setWatch(!watchTimer));

/* ---------- confirm modal (two stages) ---------- */
function openModal(title, lines) {
  $('modal-title').textContent = title;
  const body = $('modal-body');
  body.replaceChildren();
  const ul = el('ul');
  for (const line of lines) ul.appendChild(el('li', null, line));
  body.appendChild(ul);
  $('modal-backdrop').hidden = false;
}
function closeModal(cancelPlan) {
  $('modal-backdrop').hidden = true;
  if (cancelPlan && pendingPlan && pendingPlan.token) api.cancel(pendingPlan.token).catch(() => {});
  pendingPlan = null;
  $('modal-understand').checked = false;
  $('modal-escalate').checked = false;
}
function openStageOne(request, title, lines, allowEscalate) {
  pendingPlan = { request, allowEscalate };
  openModal(title, lines.concat(['Nothing has been sent yet.']));
  $('modal-escalate-wrap').hidden = !allowEscalate;
  $('modal-understand-wrap').hidden = true;
  const confirm = $('modal-confirm');
  confirm.textContent = 'Preview exact plan';
  confirm.disabled = false;
  confirm.onclick = stageTwo;
}
async function stageTwo() {
  if (!pendingPlan) return;
  const req = Object.assign({}, pendingPlan.request, { escalate: $('modal-escalate').checked });
  $('modal-confirm').disabled = true;
  let result;
  try { result = await api.plan(req); }
  catch (err) { result = { ok: false, error: String(err && err.message || err) }; }
  if (!result.ok) {
    closeModal(false);
    showAlert(result.error || 'Could not create a plan.');
    scan('manual');
    return;
  }
  if (result.previewOnly) {
    openModal(result.preview.title, result.preview.lines);
    $('modal-escalate-wrap').hidden = true;
    $('modal-understand-wrap').hidden = true;
    const confirm = $('modal-confirm');
    confirm.textContent = 'Close';
    confirm.disabled = false;
    confirm.onclick = () => closeModal(false);
    pendingPlan = null;
    return;
  }
  pendingPlan = { token: result.token };
  openModal(result.preview.title, result.preview.lines.concat([
    'This confirmation expires in ' + result.expiresInSec + ' seconds and can be used only once.',
  ]));
  $('modal-escalate-wrap').hidden = true;
  $('modal-understand-wrap').hidden = false;
  $('modal-understand').checked = false;
  const confirm = $('modal-confirm');
  confirm.textContent = 'Confirm and execute';
  confirm.disabled = true;
  confirm.onclick = executePending;
}
$('modal-understand').addEventListener('change', e => {
  if (pendingPlan && pendingPlan.token) $('modal-confirm').disabled = !e.target.checked;
});
async function executePending() {
  if (!pendingPlan || !pendingPlan.token || arjActionRunning) return;
  arjActionRunning = true;
  try { return await executePendingInner(); } finally { arjActionRunning = false; }
}
async function executePendingInner() {
  if (!pendingPlan || !pendingPlan.token) return;
  const token = pendingPlan.token;
  pendingPlan = null;
  $('modal-confirm').disabled = true;
  let result;
  try { result = await api.execute(token); }
  catch (err) { result = { ok: false, error: String(err && err.message || err) }; }
  closeModal(false);
  if (result.ok) toast(result.message);
  else showAlert(result.error || 'The action did not complete.');
  await scan('manual');
  if (currentView === 'history') loadHistory();
}
$('modal-cancel').addEventListener('click', () => closeModal(true));

/* ---------- history, export, settings, guide ---------- */
async function loadHistory() {
  const list = $('history-list');
  try {
    const data = await api.history();
    const items = Array.isArray(data) ? data : (data.items || []);
    const notice = !Array.isArray(data) && data.truncated
      ? 'Showing the most recent ' + items.length + ' of ' + data.total +
        ' retained history entries (list capped at ' + data.limit + ')' +
        (data.dropped ? '; ' + data.dropped + ' older entries were dropped by the journal cap.' : '.')
      : '';
    renderList(list, items, h => {
      const card = el('article', 'card hist-item');
      card.append(el('span', 'when', dateFmt.format(new Date(h.at)) + ' · ' + h.kind),
        el('p', null, h.detail));
      return card;
    }, 'No history yet', 'Actions, cancellations, and exports will be recorded here locally.', notice);
  } catch {
    listSignatures.delete(list);
    list.replaceChildren(el('div', 'card empty', 'History could not be loaded.'));
  }
}
async function doExport(kind) {
  try {
    const r = await api.exportReport(kind);
    if (r.ok) toast('Report exported to ' + r.filePath);
    else if (!r.canceled) showAlert(r.error || 'Export failed.');
  } catch (err) { showAlert('Export failed: ' + (err && err.message || err)); }
}
$('export-text').addEventListener('click', () => doExport('text'));
$('export-json').addEventListener('click', () => doExport('json'));
$('open-github').addEventListener('click', () => api.openGithub());

function applySettings() {
  document.body.classList.toggle('reduced-motion', settings.reducedMotion);
  $('set-watch').value = String(settings.watchSec);
  $('set-motion').checked = settings.reducedMotion;
  $('set-ownonly').checked = settings.ownOnly;
  $('set-allorphans').checked = settings.showAllOrphans;
}
async function saveSettings() {
  settings = await api.settingsSet(settings);
  applySettings();
  if (watchTimer) { setWatch(false); setWatch(true); }
  render();
}
$('set-watch').addEventListener('change', e => { settings.watchSec = Number(e.target.value); saveSettings(); });
$('set-motion').addEventListener('change', e => { settings.reducedMotion = e.target.checked; saveSettings(); });
$('set-ownonly').addEventListener('change', e => { settings.ownOnly = e.target.checked; saveSettings(); });
$('set-allorphans').addEventListener('change', e => { settings.showAllOrphans = e.target.checked; saveSettings(); });

function renderGuide() {
  const list = $('guide-list');
  list.replaceChildren();
  for (const section of window.AZF_GUIDE || []) {
    const card = el('article', 'card guide-card');
    card.appendChild(el('h3', null, section.title));
    for (const p of section.body) card.appendChild(el('p', null, p));
    list.appendChild(card);
  }
}

(async function init() {
  renderGuide();
  try { settings = await api.settingsGet(); } catch { /* defaults */ }
  if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches && !settings.reducedMotion) {
    document.body.classList.add('reduced-motion');
  }
  applySettings();
  showView('overview');
  await scan('initial');
})();

/* Back/close law (2026-12-17): report unsaved/running state to the
   main process, which asks Stay/Exit before the window closes. */
let arjActionRunning = false;
window.__arjCloseState = () => {
  const details = [];
  const running = scanning || arjActionRunning;
  if (scanning) details.push('A process scan is still running and will be stopped.');
  if (arjActionRunning) details.push('A cleanup action is still running; exiting stops waiting for it. Signals already sent cannot be undone.');
  if (pendingPlan || !$('modal-backdrop').hidden)
    details.push('A previewed cleanup action has not been confirmed; exiting cancels it and signals nothing.');
  if (watchTimer) details.push('Watch mode is on and will stop when the app exits.');
  return { dirty: details.length > 0 && !running, running, detail: details.join(' ') };
};
