'use strict';

const byId = id => document.getElementById(id);
const controls = byId('settings');
const speed = byId('speed');
const levels = document.querySelectorAll('input[name=intelligence]');
let tabId, settings, site, mode, saveError = '', messageTimer;
let busy = false, refreshing = false;

function drawBlocks() {
  // A small isometric stack drawn at the display's backing resolution.
  const canvas = byId('blocks');
  const ctx = canvas.getContext('2d');
  ctx.scale(canvas.width / 222, canvas.height / 100);
  const grid = (x, y, z = 0) => [143 + (x - y) * 14, 46 + (x + y) * 7.5 - z * 16];
  function polygon(points, color, stroke) {
    ctx.beginPath();
    points.forEach(([x, y]) => ctx.lineTo(x, y));
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
    ctx.lineWidth = 0.55;
    ctx.strokeStyle = stroke;
    ctx.stroke();
  }
  for (let x = -9; x < 10; x++) {
    for (let y = -9; y < 10; y++) {
      const [u, v] = grid(x, y);
      ctx.fillStyle = 'rgba(255,255,255,' + (Math.min(1, u / 98) * 0.22) + ')';
      ctx.fillRect(u, v, 1.2, 1.2);
    }
  }
  function block(x, y, z, hot) {
    const [u, v] = grid(x, y, z);
    const top = [u,v-7], right = [u+13.3,v], front = [u,v+7], left = [u-13.3,v];
    const lower = ([a,b]) => [a,b+14.8];
    const trim = hot ? '#ff9c6490' : '#71757f6b';
    polygon([left, front, lower(front), lower(left)], hot ? '#ed5425' : '#36383e', trim);
    polygon([front, right, lower(right), lower(front)], hot ? '#b73316' : '#26282e', trim);
    polygon([top, right, front, left], hot ? '#ff925b' : '#4a4e57', trim);
  }
  const foundation = [[-3,1],[-2,0],[-1,-1],[0,-2],[1,-3],[-3,2],[-2,1],[-1,0],[0,-1],
    [1,-2],[2,-3],[-2,2],[-1,1],[0,0],[1,-1],[2,-2],[-1,2],[0,1],[1,0],[2,-1],[0,2],[1,1],[2,0],[2,1]];
  for (const [x, y] of foundation) block(x, y, -1, false);
  const glow = ctx.createRadialGradient(137, 37, 1, 137, 37, 59);
  glow.addColorStop(0, '#ff69224a');
  glow.addColorStop(1, '#ff692200');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, 222, 98);
  for (const [x, y] of [[-1,-1],[0,-1],[0,0],[0,1]]) block(x, y, 0.96, true);
}

function renderSettings() {
  speed.value = settings.speed === 0 ? 17 : settings.speed * 2;
  const label = settings.speed === 0 ? 'Max' : settings.speed.toFixed(1) + ' pieces/s';
  byId('rate').textContent = label;
  speed.setAttribute('aria-valuetext', settings.speed ? settings.speed + ' pieces per second' : 'Maximum speed');
  speed.style.setProperty('--progress', (Number(speed.value) - 1) * 6.25 + '%');
  for (const choice of levels) choice.checked = choice.value === settings.intelligence;
  const profile = PilotSettings.profile(settings.intelligence, site);
  byId('strength').textContent = site || settings.intelligence === 'quick'
    ? 'Up to ' + profile.depth + ' pieces · ' + profile.beamWidth + ' paths'
    : 'Adapts to the game';
  const jstris = site === 'Jstris';
  const strategy = PilotSettings.strategyFor(settings, site, mode);
  const battle = strategy === 'versus';
  const multi = jstris && mode === 'multi';
  document.body.dataset.versus = String(battle);
  byId('auto').hidden = byId('versus').hidden = !jstris;
  byId('auto').textContent = multi ? 'Auto · Versus' : 'Auto · High score';
  byId('strategy').value = jstris ? settings.jstrisStrategy : settings.strategy;
  byId('battle').hidden = !battle;
  byId('pressure').hidden = !multi;
  byId('replay-row').hidden = multi;
  byId('pace-label').textContent = multi ? 'Multiplayer' : battle ? 'Versus training' : 'Session pace';
  byId('goal').textContent = battle ? 'Build attacks, chain clears and dig through garbage.'
    : jstris && settings.jstrisStrategy === 'auto' ? 'High score in solo play. Versus in multiplayer.'
    : strategy === 'survival' ? 'Clear lines early and keep the stack low.'
    : 'Build a well for more four-line clears.';
  byId('hold').checked = settings.hold;
  byId('hud').checked = settings.hud;
  byId('replay').checked = settings.replay;
  const note = site === 'Jstris' ? 'Restart solo Practice or Sprint with F4 after a round.'
    : site === 'Tetris' ? 'Replay starts over at level 1 and skips initials.'
    : 'Restart after results. Tetris skips the initials prompt.';
  byId('replay-note').textContent = note;
  byId('replay').parentElement.title = note;
}

function notice(text, temporary = false) {
  if (messageTimer && !temporary) return;
  clearTimeout(messageTimer);
  byId('message').textContent = saveError || text;
  byId('message').hidden = !byId('message').textContent;
  if (temporary) messageTimer = setTimeout(() => {
    messageTimer = null;
    notice('');
    refresh();
  }, 1400);
}

async function save(change) {
  settings = PilotSettings.normalize({...settings, ...change});
  renderSettings();
  try {
    await chrome.storage.local.set(change);
    saveError = '';
  } catch {
    saveError = 'Could not save preferences. Reopen the panel to retry.';
    notice(saveError);
  }
}
speed.addEventListener('input', () => save({speed: speed.value === '17' ? 0 : Number(speed.value) / 2}));
for (const control of levels) {
  control.addEventListener('change', () => save({intelligence: control.value}));
}
byId('strategy').addEventListener('change', event => save({
  [site === 'Jstris' ? 'jstrisStrategy' : 'strategy']: event.target.value
}));
for (const id of ['hold', 'hud', 'replay']) {
  byId(id).addEventListener('change', event => save({[id]: event.target.checked}));
}
byId('replay').addEventListener('change', event => {
  if (event.target.checked) notice(byId('replay-note').textContent, true);
});
byId('reset').addEventListener('click', async () => {
  await save(PilotSettings.defaults);
  notice('Default controls restored.', true);
});

function paint(snapshot) {
  const current = snapshot?.site || '';
  if (site !== current || mode !== snapshot?.mode) {
    site = current;
    mode = snapshot?.mode;
    byId('site').textContent = current;
    if (settings) renderSettings();
  }
  const running = !!snapshot?.running;
  const waiting = running && /wait|resync|reading|round|paused/i.test(snapshot.title);
  document.body.dataset.running = String(running);
  document.body.dataset.mode = !snapshot ? 'offline' : waiting || snapshot.attention ? 'waiting' : running ? 'live' : 'ready';
  let state = 'Off site';
  if (snapshot) {
    state = running ? (waiting ? 'Waiting' : 'Playing') : snapshot.attention ? 'Paused' : 'Ready';
    if (snapshot.title === 'Round complete') state = 'Finished';
  }
  byId('state').textContent = state;
  byId('state').title = snapshot?.detail ?? '';
  byId('pps').textContent = (snapshot?.pps || 0).toFixed(2);
  byId('round').textContent = snapshot?.round > 1 ? ' · Round ' + snapshot.round : '';
  for (const id of ['pieces', 'lines', 'tetrises', 'attack', 'spins', 'garbageCleared', 'bestCombo']) {
    byId(id).textContent = (snapshot?.[id] || 0).toLocaleString('en-US');
  }
  byId('incoming').textContent = snapshot?.incoming ?? '—';
  byId('bestCombo').title = 'Current combo ' + (snapshot?.combo ?? 0);
  if (settings && site === 'Jstris' && PilotSettings.strategyFor(settings, site, mode) === 'versus') {
    byId('goal').textContent = running && snapshot?.tactic
      ? snapshot.tactic + ' · Combo ' + snapshot.combo + (snapshot.b2b ? ' · Back-to-back' : '')
      : 'Build attacks, chain clears and dig through garbage.';
  }
  byId('time').textContent = snapshot?.searchMs == null ? '—' : snapshot.searchMs.toFixed(1);
  if (snapshot?.evaluated) {
    byId('effort').title = snapshot.evaluated.toLocaleString('en-US') + ' placements evaluated · ' + snapshot.depth + ' pieces searched';
  }
  byId('action-text').textContent = running ? 'Stop Tetris AI' : 'Start Tetris AI';
  byId('toggle').disabled = busy || !snapshot;
  byId('toggle').hidden = !snapshot;
  byId('games').hidden = !!snapshot;
  notice(!snapshot ? 'Already on the game page? Reload it to connect.' :
    waiting || snapshot.attention ? snapshot.detail : '');
}

async function refresh() {
  if (busy || refreshing) return;
  refreshing = true;
  try {
    const [tab] = await chrome.tabs.query({active: true, currentWindow: true});
    tabId = tab.id;
    const snapshot = await chrome.tabs.sendMessage(tabId, {type: 'stack-pilot:status'}, {frameId: 0});
    if (!busy) paint(snapshot);
  } catch {
    if (!busy) paint(null);
  } finally {
    refreshing = false;
  }
}

byId('toggle').addEventListener('click', async () => {
  if (busy) return;
  busy = true;
  byId('toggle').disabled = true;
  try {
    const response = await chrome.tabs.sendMessage(tabId, {type: 'stack-pilot:toggle'}, {frameId: 0});
    busy = false;
    paint(response);
    if (response.running) window.close();
  } catch {
    busy = false;
    await refresh();
  }
});
document.addEventListener('keydown', event => {
  if (event.code === 'F8' && !event.repeat && !byId('toggle').hidden) {
    event.preventDefault();
    byId('toggle').click();
  }
});

drawBlocks();
PilotSettings.read().then(saved => {
  settings = saved;
  renderSettings();
  controls.disabled = false;
}).catch(() => notice('Could not load controls. Reopen the extension to retry.'));
refresh();
setInterval(refresh, 400);
