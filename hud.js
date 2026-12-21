/* A local readout for the desktop game. Coordinates are CSS viewport pixels. */
(() => {
  'use strict';

  const margin = 8;
  const gap = 10;
  let host, strip, heading, values, drag;
  let manualPosition = null;

  function element(tag, text = '') {
    const node = document.createElement(tag);
    node.textContent = text;
    return node;
  }

  function mount() {
    host = element('div');
    host.style.cssText = 'all:initial;position:fixed;display:block;z-index:2147483646;left:0;top:0;width:max-content;max-width:calc(100% - 16px);margin:0;pointer-events:auto;color-scheme:dark;';
    const root = host.attachShadow({mode: 'closed'});
    const style = element('style', `
      * { box-sizing: border-box; }
      section {
        width: 238px; max-width: 100%; border: 1px solid #45464a; border-radius: 8px;
        color: #f4f3ef; background: #151619; box-shadow: 0 4px 16px #0003;
        font: 12px/1.1 "Segoe UI", system-ui, sans-serif; user-select: none;
        -webkit-font-smoothing: antialiased; letter-spacing: 0; text-align: left;
      }
      header {
        display: flex; align-items: center; gap: 7px; padding: 7px 10px;
        cursor: grab; touch-action: none; border-radius: 7px 7px 0 0;
      }
      header:active { cursor: grabbing; }
      header:focus-visible { outline: 2px solid #ff713e; outline-offset: -2px; }
      .lamp { flex: 0 0 6px; height: 6px; border-radius: 50%; background: #ff713e; }
      strong { font-weight: 650; font-size: 12px; letter-spacing: -.2px; white-space: nowrap; }
      .state { color: #bcbcc1; font-size: 10px; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
      .shortcut { display: inline-flex; align-items: center; gap: 4px; margin-left: auto; color: #bcbcc1; font-size: 10px; }
      kbd { padding: 1px 3px; border: 1px solid #4c4d52; border-radius: 3px; font: 10px/1.1 ui-monospace, Consolas, monospace; }
      dl { display: grid; grid-template-columns: 1fr .9fr 1fr 1.1fr; margin: 0; padding: 7px 0 8px; border-top: 1px solid #34353a; }
      dl div { min-width: 0; border-left: 1px solid #34353a; padding: 0 8px; }
      dl div:first-child { border: 0; padding-left: 10px; }
      dt { font-size: 10px; color: #b6b5ba; margin-bottom: 3px; }
      dd { margin: 0; font: 550 15px/1 ui-monospace, "Cascadia Mono", Consolas, monospace; letter-spacing: -.6px; font-variant-numeric: tabular-nums; }
      .battle { display:none; grid-template-columns: 1fr 1fr 1fr 1.25fr; }
      .versus:not(.compact) .battle { display:grid; }
      .battle dd { color: #ffbf9f; }
      .versus .state { color: #ffbf9f; }
      section.compact { display: flex; align-items: center; width: max-content; border-radius: 5px; }
      .compact header { padding: 4px 6px; gap: 5px; }
      .compact strong { font-size: 10px; }
      .compact .state, .compact .shortcut span, .compact dl div:last-child { display: none; }
      .compact dl { display: flex; padding: 0; border: 0; }
      .compact dl div { display: flex; align-items: baseline; flex-direction: row-reverse; gap: 3px; padding: 0 5px; border-left: 1px solid #45464a; }
      .compact dt { margin: 0; font-size: 9px; }
      .compact dd { font-size: 11px; }
      section.rail { display: block; width: var(--rail-width); }
      .rail dl { display: grid; grid-template-columns: 1fr .9fr .9fr; border-top: 1px solid #34353a; padding: 4px 0; }
      .rail dl div { display: block; padding: 0 3px; }
      .rail dl div:first-child { border: 0; padding-left: 5px; }
      .rail dt { margin-bottom: 2px; }
      .compact dl.battle { display: none; }
      @media (max-width: 275px) { .compact strong { display: none; } section { max-width: calc(100vw - 16px); } }
    `);
    strip = element('section');
    strip.setAttribute('aria-label', 'Tetris AI session');
    const handle = element('header');
    handle.title = 'Drag to move. Use the arrow keys when focused.';
    handle.tabIndex = 0;
    handle.setAttribute('aria-label', 'Move the Tetris AI display with the arrow keys');
    const lamp = element('i');
    lamp.className = 'lamp';
    heading = element('span');
    heading.className = 'state';
    const shortcut = element('span');
    shortcut.className = 'shortcut';
    shortcut.append(element('kbd', 'F8'), element('span', 'stop'));
    handle.append(lamp, element('strong', 'Tetris AI'), heading, shortcut);
    const stats = element('dl');
    const battle = element('dl');
    battle.className = 'battle';
    values = {};
    for (const [field, label, panel = stats] of [['pieces', 'Pieces'], ['lines', 'Lines'], ['pps', 'PPS'], ['searchMs', 'Plan ms'],
      ['attack', 'Atk est.', battle], ['combo', 'Combo', battle], ['spins', 'T-spins', battle], ['incoming', 'Incoming', battle]]) {
      const group = element('div');
      if (field === 'pps') group.title = 'Session average pieces per second';
      if (field === 'searchMs') group.title = 'Time spent planning the latest move';
      const dd = element('dd');
      values[field] = dd;
      group.append(element('dt', label), dd);
      panel.append(group);
    }
    strip.append(handle, stats, battle);
    root.append(style, strip);
    document.documentElement.append(host);

    handle.addEventListener('pointerdown', event => {
      if (!event.isPrimary || event.button !== 0) return;
      event.preventDefault();
      const r = host.getBoundingClientRect();
      drag = {id: event.pointerId, dx: event.clientX - r.left, dy: event.clientY - r.top};
      handle.setPointerCapture(event.pointerId);
    });
    handle.addEventListener('pointermove', event => {
      if (!drag || drag.id !== event.pointerId) return;
      manualPosition = {x: event.clientX - drag.dx, y: event.clientY - drag.dy};
      place(manualPosition);
    });
    handle.addEventListener('lostpointercapture', () => { drag = null; });
    handle.addEventListener('keydown', event => {
      const direction = {ArrowLeft: [-1,0], ArrowRight: [1,0], ArrowUp: [0,-1], ArrowDown: [0,1]}[event.key];
      if (!direction) return;
      event.preventDefault();
      event.stopPropagation();
      const r = host.getBoundingClientRect();
      manualPosition = {x: r.left + 12 * direction[0], y: r.top + 12 * direction[1]};
      place(manualPosition);
    });
  }

  function place({x, y}) {
    const {width, height} = host.getBoundingClientRect();
    const left = Math.max(0, Math.min(x, document.documentElement.clientWidth - width - margin));
    const top = Math.max(0, Math.min(y, window.innerHeight - height - margin));
    host.style.left = Math.round(left) + 'px';
    host.style.top = Math.round(top) + 'px';
  }

  function position(frame, site) {
    const viewWidth = document.documentElement.clientWidth;
    const viewHeight = window.innerHeight;
    const game = frame?.getBoundingClientRect();
    const visible = game && game.width && game.height && game.top < viewHeight && game.bottom > 0;
    const width = 238;
    const height = strip.classList.contains('versus') ? 126 : 78;
    let position = {x: viewWidth - width - margin, y: viewHeight - height - margin};
    let compact = viewWidth < 300;
    let rail = false;
    if (visible) {
      const board = site === 'Jstris' && frame.querySelector('#myCanvas')?.getBoundingClientRect();
      if (board && board.left >= 100 + gap + margin && board.top + board.height * 0.33 + height < viewHeight) {
        // Use the space under Hold to leave the previews, chat and other boards visible.
        const available = Math.floor(board.left - gap - margin);
        compact = rail = available < width;
        const panel = compact ? Math.min(available, 133) : width;
        if (compact) host.style.setProperty('--rail-width', panel + 'px');
        position = {x: board.left - panel - gap, y: Math.max(margin, board.top + board.height * 0.33)};
      }
      else if (viewWidth - game.right >= width + gap + margin) position = {x: game.right + gap, y: Math.max(margin, game.top)};
      else if (game.left >= width + gap + margin) position = {x: game.left - width - gap, y: Math.max(margin, game.top)};
      else if (viewHeight - game.bottom >= height + gap + margin) position = {x: Math.max(margin, game.left), y: game.bottom + gap};
      else if (game.top >= height + gap + margin) position = {x: Math.max(margin, game.left), y: game.top - height - gap};
      else {
        // The matrix occupies the center third of the game. Use the lower
        // left rail, or its bottom margin when the game fills a small screen.
        compact = game.width * 0.33 < width + margin;
        const railWidth = Math.floor(game.left + game.width * 0.33 - Math.max(0, game.left) - 2 * margin);
        rail = compact && railWidth >= 86;
        if (rail) host.style.setProperty('--rail-width', Math.min(133, railWidth) + 'px');
        position = {x: Math.max(margin, game.left + margin), y: rail ? Math.max(margin, game.top + game.height * 0.36) :
          Math.min(viewHeight, game.bottom) - (compact ? 25 : height) - 2};
      }
    }
    strip.classList.toggle('compact', compact);
    strip.classList.toggle('rail', rail);
    place(manualPosition || position);
  }

  function hide() {
    host?.remove();
    host = strip = heading = values = drag = null;
  }

  function render(snapshot, gameFrame) {
    if (!snapshot?.running) { hide(); return; }
    if (!host?.isConnected) mount();
    const waiting = snapshot.attention || /wait|pause|round|resync/i.test(snapshot.title || '');
    const versus = snapshot.strategy === 'versus';
    strip.classList.toggle('versus', versus);
    const state = waiting ? (snapshot.attention ? 'Paused' : 'Waiting') : versus ? snapshot.tactic || 'Versus' : 'Live';
    if (heading.textContent !== state) heading.textContent = state;
    strip.title = snapshot.detail || snapshot.title || '';
    for (const [field, node] of Object.entries(values)) {
      const value = snapshot[field];
      const formatted = Number.isFinite(value) ? (field === 'pps' || field === 'searchMs' ? value.toFixed(1) : String(value)) : '–';
      if (node.textContent !== formatted) node.textContent = formatted;
    }
    if (!drag) position(gameFrame, snapshot.site);
  }

  globalThis.PilotHud = Object.freeze({render, hide});
})();
