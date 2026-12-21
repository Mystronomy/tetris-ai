// Recognize the visible Jstris board and side canvases. No game objects are used.
(() => {
  'use strict';

  const pieces = 'IJLOSTZ';
  // Center colors of the published solid skin, expressed as hue and brightness.
  const palette = {
    I: [198, 215], J: [228, 198], L: [24, 227], O: [42, 227],
    S: [90, 177], T: [308, 175], Z: [348, 215]
  };
  const readers = new WeakMap();

  function visible(element) {
    return Boolean(element && element.getClientRects().length &&
      element.ownerDocument.defaultView.getComputedStyle(element).visibility !== 'hidden');
  }

  function locate(doc) {
    const board = doc.querySelector('canvas#myCanvas');
    return visible(board) && board.width >= 40 && board.height >= 80 &&
      Math.abs(board.width / board.height - 0.5) < 0.13 ? board : null;
  }

  function mode(doc) {
    const url = new URL(doc.URL);
    if (/^\/replays?(?:\/|$)/i.test(url.pathname)) return 'unknown';
    if (!doc.querySelector('canvas#myCanvas')) return 'unknown';
    // A room can run solo warm-up or Sprint while an opponent is still listed.
    // Use the current round's scoreboard before checking the room or its URL.
    const labels = doc.getElementById('statLabels');
    const stats = visible(labels) ? labels.innerText : '';
    if (/\breceived\b/i.test(stats) || atScreen(doc, '#teamInfo')) return 'multi';
    if (atScreen(doc, '#sprintInfo')) return 'solo';
    if (/\bfinesse\b/i.test(stats) && /\bkpp\b/i.test(stats) &&
        !atScreen(doc, '#practiceMenu, #botMenu')) return 'solo';
    // The site changes rooms without changing the address. A named opponent
    // distinguishes the live room from the six empty preview slots in Practice.
    for (const name of doc.querySelectorAll('#gameSlots .slot > span')) {
      if (name.textContent.trim() && visible(name)) return 'multi';
    }
    const play = url.searchParams.get('play');
    if (play === '10' || /^\/(?:play\/bot|join\/[^/]+)\/?$/i.test(url.pathname)) return 'multi';
    if (play === '1' || play === '2' ||
        /^\/play\/(practice|sprint|cheeserace|survival|ultra|20tsd|pcmode)(\/|$)/i.test(url.pathname)) return 'solo';
    if (url.pathname === '/' && (!play || play === '0')) return 'multi';
    return 'unknown';
  }

  // Read all visible cells in one transfer, using the same path for 2D and WebGL.
  function capture(canvas, width, height, source, meterLayer = null) {
    let ctx = readers.get(canvas);
    if (!ctx || ctx.canvas.width !== width || ctx.canvas.height !== height) {
      const scratch = canvas.ownerDocument.createElement('canvas');
      scratch.width = width;
      scratch.height = height;
      ctx = scratch.getContext('2d', {willReadFrequently: true});
      ctx.imageSmoothingEnabled = false;
      readers.set(canvas, ctx);
    }
    ctx.clearRect(0, 0, width, height);
    if (meterLayer) {
      // Composite just the visible gutter. The background grid never becomes
      // part of the occupancy samples and both layers use the same GPU readback.
      const matrixWidth = source.height / 2;
      const gutter = source.width - matrixWidth;
      ctx.drawImage(meterLayer, matrixWidth, source.y, gutter, source.height, 80, 0, width - 80, height);
    }
    if (source) ctx.drawImage(canvas, source.x, source.y, source.width, source.height, 0, 0, width, height);
    else ctx.drawImage(canvas, 0, 0, width, height);
    return ctx.getImageData(0, 0, width, height);
  }

  function hue(r, g, b, high, delta) {
    const angle = high === r ? (g - b) / delta : high === g ? 2 + (b - r) / delta : 4 + (r - g) / delta;
    return (angle * 60 + 360) % 360;
  }

  function nearestType(angle) {
    let best = null;
    let distance = Infinity;
    for (const t of pieces) {
      const difference = Math.abs(angle - palette[t][0]);
      const d = Math.min(difference, 360 - difference);
      if (d < distance) { distance = d; best = t; }
    }
    return best;
  }

  function boardColor(data, k) {
    const r = data[k], g = data[k + 1], b = data[k + 2], alpha = data[k + 3];
    const high = Math.max(r, g, b), delta = high - Math.min(r, g, b);
    // Translucent ghosts are present in the visible framebuffer on both renderers.
    if (alpha < 185 || high * alpha / 255 < 50) return null;
    if (delta < 22) return high <= 195 ? 'gray' : null;
    const t = nearestType(hue(r, g, b, high, delta));
    return high * alpha / 255 >= palette[t][1] * 0.66 ? t : null;
  }

  function brightness(data, offset) {
    return Math.max(data[offset], data[offset + 1], data[offset + 2]) * data[offset + 3] / 255;
  }

  function readGrid(canvas) {
    // The standard 248 x 480 canvas puts the meter right of the 240px grid.
    // Interior probes tolerate a small skin/layout inset without sampling the meter.
    const tile = Math.min(canvas.width / 10, canvas.height / 20);
    const gutter = canvas.width - tile * 10;
    const width = Math.round(8 * canvas.width / tile);
    const background = canvas.ownerDocument.getElementById('bgLayer');
    const hasMeterLayer = gutter > 0 && width >= 82 && background?.tagName === 'CANVAS' &&
      background.width === canvas.width && background.height === canvas.height && visible(background);
    const image = capture(canvas, width, 160, {
      x: 0, y: canvas.height - 20 * tile, width: canvas.width, height: 20 * tile
    }, hasMeterLayer ? background : null);
    const grid = new Array(200).fill(null);
    const rows = new Array(20).fill(0);
    const garbage = new Array(20).fill(0);
    const levels = new Uint8Array(200);
    const brightest = Object.create(null);
    for (let y = 0; y < 20; y++) {
      for (let x = 0; x < 10; x++) {
        const k = 4 * (8 * x + 3 + Math.floor((width - 80) / 2) + (8 * y + 4) * width);
        const a = boardColor(image.data, k);
        const b = boardColor(image.data, k + 4);
        const c = boardColor(image.data, k - image.width * 4);
        const color = a === b || a === c ? a : b === c ? b : null;
        if (!color) continue;
        if (color === 'gray') {
          garbage[y] |= 1 << x;
          rows[y] |= 1 << x;
          continue;
        }
        const cell = 10 * y + x;
        grid[cell] = color;
        // Use the median of the interior samples so a bevel or highlight
        // cannot set the brightness reference for the whole piece.
        const u = brightness(image.data, k), v = brightness(image.data, k + 4);
        const w = brightness(image.data, k - image.width * 4);
        levels[cell] = Math.round(u + v + w - Math.min(u,v,w) - Math.max(u,v,w));
        brightest[color] = Math.max(brightest[color] || 0, levels[cell]);
      }
    }
    // The beveled skin renders ghosts as fully opaque half-bright tiles.
    // Its green and purple ghosts pass the default skin's fixed thresholds.
    // Compare against the same color in this frame, including clipped spawns.
    for (let i = 0; i < grid.length; i++) {
      const color = grid[i];
      if (!color) continue;
      if (levels[i] <= brightest[color] * 0.58) grid[i] = null;
      else rows[Math.floor(i / 10)] |= 1 << (i % 10);
    }
    const incoming = width >= 82 && gutter > 0 ? meterHeight(image) : null;
    return {grid, rows, garbage, incoming};
  }

  function meterHeight(image) {
    let lines = 0;
    // Count contiguous red segments from the floor. The red Z is drawn in the
    // matrix, and the dark border on the separate background canvas is neutral.
    for (let row = 19; row >= 0; row--) {
      const y = Math.floor((row + 0.5) * image.height / 20);
      let red = false;
      for (let x = 81; x < image.width; x++) {
        const k = 4 * (y * image.width + x);
        const d = image.data;
        if (d[k + 3] >= 100 && d[k] >= 70 && d[k + 1] < 0.55 * d[k] && d[k + 2] < 0.24 * d[k]) red = true;
      }
      if (!red) break;
      lines++;
    }
    return lines;
  }

  function previewPixel(image, x, y) {
    const k = 4 * (x + y * image.width);
    const d = image.data;
    return Math.max(d[k], d[k + 1], d[k + 2]) * d[k + 3] / 255 > 68;
  }

  // A panel piece is always in its spawn orientation. Its silhouette also works
  // when the hold slot uses a muted or gray version of the active skin.
  const previewForms = {
    I: ['1111'], J: ['100','111'], L: ['001','111'], O: ['11','11'],
    S: ['011','110'], T: ['010','111'], Z: ['110','011']
  };

  function identifyPreview(image, left, top, right, bottom) {
    const w = right - left + 1, h = bottom - top + 1;
    for (const type of pieces) {
      const form = previewForms[type];
      const dx = w / form[0].length, dy = h / form.length;
      if (dx < 2 || dy < 2 || Math.abs(dx - dy) > Math.max(dx, dy) * 0.28) continue;
      let match = true;
      for (let y = 0; y < form.length; y++) {
        for (let x = 0; x < form[0].length; x++) {
          const on = previewPixel(image, left + Math.floor((x + 0.5) * dx), top + Math.floor((y + 0.5) * dy));
          if (on !== (form[y][x] === '1')) match = false;
        }
      }
      if (match) return type;
    }
    return null;
  }

  function readPanel(canvas) {
    if (!visible(canvas) || !canvas.width || !canvas.height) return {known: false, pieces: []};
    const w = 32, h = Math.max(1, Math.round(w * canvas.height / canvas.width));
    if (h > 512) return {known: false, pieces: []};
    const image = capture(canvas, w, h);
    let left = w, right = -1, top = -1, bottom = -1;
    const found = [];
    for (let y = 0; y <= h + 1; y++) {
      let rowLeft = w, rowRight = -1;
      if (y < h) {
        for (let x = 0; x < w; x++) if (previewPixel(image, x, y)) {
          rowLeft = Math.min(x, rowLeft);
          rowRight = x;
        }
      }
      if (rowRight > rowLeft) {
        if (top < 0) top = y;
        bottom = y;
        left = Math.min(left, rowLeft);
        right = Math.max(right, rowRight);
      } else if (top >= 0 && y - bottom >= 2) {
        const type = identifyPreview(image, left, top, right, bottom);
        if (!type) return {known: false, pieces: found};
        found.push(type);
        left = w; right = -1; top = bottom = -1;
      }
    }
    return {known: true, pieces: found};
  }

  function clippedPose(grid, rows, hints) {
    // Verify a clipped spawn or an anticipated move against every visible new
    // cell. Multiple physically possible interpretations still require a new frame.
    const seen = [];
    for (let y = 0; y < 20; y++) {
      const known = hints.expectedBoard?.[y] || 0;
      if ((known & rows[y]) !== known) return null;
      const extra = rows[y] ^ known;
      for (let x = 0; x < 10; x++) if (extra & (1 << x)) {
        if (!hints.expectedBoard && y >= 2) continue;
        seen.push([x, y]);
      }
    }
    if (!seen.length || seen.length > 3 || seen.some(cell => cell[1] !== 0)) return null;
    const type = grid[seen[0][0]];
    if (!type || seen.some(([x]) => grid[x] !== type)) return null;
    if (!hints.expectedBoard && rows[1]) return null;
    const predicted = hints.predicted;
    const options = [];
    if (predicted?.type === type && predicted.pose) options.push(predicted.pose);
    else if (!hints.previousActive) options.push({x: 3, y: -1, r: 0});
    for (const p of options) {
      const full = TetrisPlanner.shape(type, p.r).map(([x, y]) => [p.x + x, p.y + y]);
      const shown = full.filter(([, y]) => y >= 0);
      if (shown.length === seen.length && shown.every(([x, y]) => seen.some(([vx, vy]) => x === vx && y === vy))) {
        return {type, cells: full};
      }
    }
    return null;
  }

  function atScreen(doc, selector) {
    return Array.from(doc.querySelectorAll(selector)).some(visible);
  }

  function screenState(doc, canvas) {
    if (/^\/replays?(?:\/|$)/i.test(doc.location.pathname)) {
      return {screen: 'spectator', reason: 'Viewing a replay.'};
    }
    if (atScreen(doc, '#lobbyBox, #createRoom, #team-options')) {
      return {screen: 'lobby', reason: 'Close the lobby or room settings to play.'};
    }
    if (atScreen(doc, '.pausedSign, #settingsBox, #practice-menu-big, .modal.in, .modal.show')) {
      return {screen: 'paused', reason: 'Close the Jstris menu or resume the game.'};
    }
    const captions = [];
    for (const element of doc.querySelectorAll('#stage .gCapt')) {
      if (visible(element) && element.innerText.trim()) captions.push({element, text: element.innerText});
    }
    if (captions.some(c => /spectat|\/play to join/i.test(c.text))) {
      return {screen: 'spectator', reason: 'Spectating. Waiting for your own playable board.'};
    }
    if (captions.some(c => /knocked out|game over|you (?:win|won|lose|lost)|\b\d+(?:st|nd|rd|th)\b/i.test(c.text))) {
      return {screen: 'ko', reason: 'Round finished. Waiting for the next round.'};
    }
    if (atScreen(doc, '#resultsBox, #moreResults')) {
      return {screen: 'gameover', reason: 'The Jstris results are visible.'};
    }
    if (captions.some(c => /wait|connect|switching|players? (?:needed|required)/i.test(c.text))) {
      return {screen: 'waiting', reason: 'Waiting for the room to start a round.'};
    }
    const focus = captions.find(c => /out of focus|click here to focus/i.test(c.text));
    if (focus) return {screen: 'unfocused', prompt: focus.element, reason: 'Click the board to return focus to Jstris.'};
    if (captions.some(c => /^\s*(?:go!?|ready!?|[123])\s*$/i.test(c.text))) {
      return {screen: 'countdown', reason: 'Waiting for the countdown to finish.'};
    }
    if (captions.length) {
      if (doc.activeElement !== canvas) return {screen: 'unfocused', reason: 'Click the board to return focus to Jstris.'};
      return {screen: 'waiting', reason: 'Waiting for the game prompt to close.'};
    }
    // While a guest waits to enter the room's next round, Jstris can display a
    // complete frozen piece and ghost with no caption. The quick-practice panel
    // is visible beside this inactive board and disappears when the player joins.
    if (atScreen(doc, '#botMenu')) {
      return {screen: 'waiting', reason: 'Click New game to begin the Jstris bot match.'};
    }
    if (atScreen(doc, '#practiceMenu') && mode(doc) === 'multi') {
      return {screen: 'waiting', reason: 'Waiting to enter the next multiplayer round.'};
    }
    return null;
  }

  function findActive(grid, rows, hints) {
    return TetrisVision.identify(grid, rows, hints) || clippedPose(grid, rows, hints);
  }

  // A garbage insertion shifts every surviving row by the same amount. Reuse
  // the previous (or predicted post-lock) stack only when new gray rows explain
  // the complete difference and exactly one current tetromino remains.
  function shiftedStack(grid, rows, garbage, hints) {
    if (hints.expectedBoard?.length !== 20) return null;
    for (let rise = 1; rise <= 20; rise++) {
      const bottom = garbage[20 - rise];
      if (!bottom || (bottom & (bottom - 1)) === 0) break;
      const expectedBoard = Array.from(hints.expectedBoard).slice(rise).concat(garbage.slice(20 - rise));
      const active = findActive(grid, rows, {...hints, expectedBoard});
      if (active) return {active, rise};
    }
    return null;
  }

  function read(canvas, hints = {}) {
    if (!canvas || !visible(canvas)) return {ok: false, reason: 'Waiting for the Jstris board.'};
    const doc = canvas.ownerDocument;
    const stopped = screenState(doc, canvas);
    if (stopped) return {ok: false, ...stopped};
    try {
      const {grid, rows, garbage, incoming} = readGrid(canvas);
      // Free Play shows a gray stack and the quick restart panel on top-out.
      // The same panel also appears before a match, when the matrix is blank.
      if (rows[0] && !grid.some(Boolean) && atScreen(doc, '#practiceMenu')) {
        return {ok: false, screen: 'gameover', reason: 'Practice round finished.'};
      }
      let active = findActive(grid, rows, hints);
      let risen = 0;
      if (!active) {
        const recovery = shiftedStack(grid, rows, garbage, hints);
        if (recovery) { active = recovery.active; risen = recovery.rise; }
      }
      if (!active) {
        return {ok: false, reason: 'Waiting for a distinct Jstris piece. Use the default colored skin.'};
      }
      for (const [x, y] of active.cells) if (y >= 0) rows[y] &= ~(1 << x);
      const next = readPanel(doc.querySelector('canvas#queueCanvas'));
      const hold = readPanel(doc.querySelector('canvas#holdCanvas'));
      return {ok: true, board: rows, garbage, incoming, risen, active, next: next.pieces, held: hold.pieces[0] || null,
        holdKnown: hold.known && hold.pieces.length <= 1};
    } catch (e) {
      if (e.name !== 'SecurityError' && e.name !== 'InvalidStateError') throw e;
      return {ok: false, reason: 'The game canvas cannot be sampled. Try the default skin and 2D rendering.'};
    }
  }

  globalThis.JstrisVision = Object.freeze({locate, mode, read});
})();
