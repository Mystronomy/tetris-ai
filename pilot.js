/* Shared, frame-confirmed control loop for the two desktop games. */
(() => {
  'use strict';
  const jstris = location.hostname === 'jstris.jezevec10.com';
  if (!jstris && location.hostname !== 'play.tetris.com') return;
  const site = jstris ? 'Jstris' : 'Tetris';
  const startHint = jstris ? 'Start a round and click your Jstris board.' : 'Click Play in the game.';
  const editing = node => node?.isContentEditable || node?.closest?.('input, textarea, select, [role="textbox"]');
  const keys = {
    left: ['ArrowLeft', 'ArrowLeft', 37], right: ['ArrowRight', 'ArrowRight', 39],
    cw: ['ArrowUp', 'ArrowUp', 38], ccw: ['z', 'KeyZ', 90], down: ['ArrowDown', 'ArrowDown', 40],
    hold: ['c', 'KeyC', 67], drop: [' ', 'Space', 32], restart: ['F4', 'F4', 115]
  };
  const surface = document.createElement('canvas');
  const context = surface.getContext('2d', {willReadFrequently: true, alpha: false});
  const watched = new WeakSet();
  let canvas, gameFrame, frameWindow, geometry, pressed, releaseTimer, toastTimer;
  let running = false, generation = 0, queued = false, frameTicket = 0;
  let search = null, route = null, pending = null, knownBoard = null;
  let previousActive = null, previousNext = [], rotation = 0, holdUsed = false, retries = 0;
  let lastProbe = -Infinity, lastVisible = -Infinity;
  let pieces = 0, lines = 0, tetrises = 0, searchMs = null, attention = false;
  let depth = 0, evaluated = 0, started = null, ended = null, lastDrop = -Infinity;
  let settings = PilotSettings.defaults;
  let mode = jstris ? 'unknown' : 'solo', modeChecked = -Infinity;
  let incoming = null, combo = 0, b2b = false, bestCombo = 0;
  let spins = 0, attack = 0, garbageCleared = 0, tactic = '';
  let missed = 0, consecutiveMisses = 0, lastAdapt = -Infinity;
  let cleanInputs = 0, inputDelay = 0, routeAttempts = 0;
  const reversalLimit = 3;
  let lastSide = null, reversals = 0, shortTaps = false;
  let revision = 0;
  let nextAttempt = 0;
  let gravityRows = 0, lastPose = null, newPiece = true, candidate = null;
  let round = 0, roundActive = false, roundEndedAt = null, reloading = false, lastPlay = -Infinity;
  let roundStart, multiplayerRound = false;
  let hudTimer, restoreBoardFocus = false;
  let title = 'Ready', detail = startHint + ' Press F8 to start Tetris AI.';

  function gameMode(now = performance.now()) {
    if (jstris && now - modeChecked >= 250) {
      mode = JstrisVision.mode(document);
      modeChecked = now;
    }
    return mode;
  }
  function strategy() {
    return PilotSettings.strategyFor(settings, site, gameMode());
  }
  function snapshot() {
    const seconds = started === null ? 0 : ((ended ?? performance.now()) - started) / 1000;
    const pps = seconds > 0 ? pieces / seconds : 0;
    return {site, running, title, detail, pieces, lines, tetrises, pps, searchMs, depth, evaluated, attention, settings, round,
      mode: gameMode(), strategy: strategy(), incoming, combo: Math.max(0, combo - 1), bestCombo,
      b2b, spins, attack, garbageCleared, tactic, missed};
  }
  function updateHud() {
    clearInterval(hudTimer);
    if (!running || !settings.hud) {
      PilotHud.hide();
      return;
    }
    const show = () => PilotHud.render(snapshot(), gameFrame);
    show();
    hudTimer = setInterval(show, 250);
  }
  async function loadSettings() {
    const id = ++revision;
    const saved = await PilotSettings.read();
    if (revision !== id) return;
    settings = saved;
    updateHud();
  }
  function say(heading, message) {
    title = heading;
    detail = message;
  }
  function toast(message) {
    const id = 'stack-pilot-feedback';
    let node = document.getElementById(id);
    if (!node) {
      node = document.createElement('div');
      node.id = id;
      node.setAttribute('role', 'status');
      node.style.cssText = 'position:fixed;bottom:16px;right:16px;z-index:2147483647;pointer-events:none;padding:10px 15px;border-radius:8px;border-left:3px solid #ff713e;background:#151619;color:#faf8f6;font:600 13px/1.5 system-ui,sans-serif;box-shadow:0 4px 20px #0004';
      document.documentElement.append(node);
    }
    node.textContent = message;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => node.remove(), 2600);
  }
  function sameRows(a, b) {
    return a && b && a.length === b.length && a.every((row, y) => row === b[y]);
  }
  function sameLanding(p, piece, cells) {
    return p && TetrisPlanner.shape(piece, p.r).every(([dx, dy]) =>
      cells.some(([x, y]) => x === p.x + dx && y === p.y + dy));
  }
  function onKey(event) {
    if (event.code !== 'F8' || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (editing(event.target) && !running) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.type === 'keydown' && !event.repeat) toggle();
  }
  function watch(win) {
    if (win && !watched.has(win.document)) {
      watched.add(win.document);
      win.addEventListener('keydown', onKey, true);
      win.addEventListener('keyup', onKey, true);
    }
  }
  function locate() {
    if (canvas?.isConnected && gameFrame?.isConnected &&
        (jstris ? canvas === document.getElementById('myCanvas') : gameFrame.contentDocument === canvas.ownerDocument)) return canvas;
    if (canvas) {
      frameTicket++;
      queued = false;
      release();
      discardRoute();
      geometry = knownBoard = previousActive = null;
      previousNext = [];
      rotation = retries = 0;
      gravityRows = 0;
      newPiece = true;
      candidate = lastPose = null;
      holdUsed = false;
    }
    canvas = null;
    gameFrame = null;
    frameWindow = null;
    if (jstris) {
      canvas = JstrisVision.locate(document);
      if (canvas) {
        gameFrame = canvas.closest('#main') || canvas;
        frameWindow = window;
      }
      return canvas;
    }
    for (const iframe of document.querySelectorAll('iframe[src*="/tetris-game-package/"]')) {
      const doc = iframe.contentDocument;
      const game = doc?.getElementById('GameCanvas');
      if (game?.tagName !== 'CANVAS') continue;
      canvas = game;
      gameFrame = iframe;
      frameWindow = doc.defaultView;
      watch(frameWindow);
      geometry = null;
      return canvas;
    }
    return null;
  }
  function keyEvent(target, type, action) {
    const [key, code, keyCode] = keys[action];
    const win = target.ownerDocument.defaultView;
    if (win) target.dispatchEvent(new win.KeyboardEvent(type, {
      key, code, keyCode, which: keyCode, bubbles: true, cancelable: true, composed: true
    }));
  }
  function release() {
    clearTimeout(releaseTimer);
    if (pressed) keyEvent(pressed.target, 'keyup', pressed.action);
    pressed = null;
  }
  function resetSteering() {
    lastSide = null;
    reversals = 0;
  }
  function tap(action) {
    release();
    const sustained = action === 'sonic';
    if (sustained) action = 'down';
    pressed = {target: canvas, action};
    keyEvent(canvas, 'keydown', action);
    // Jstris moves once on keydown. Avoid auto-repeat on low-DAS setups.
    if (shortTaps && (action === 'left' || action === 'right')) {
      release();
      return;
    }
    // A soft drop must remain held until the observed piece comes to rest.
    // The timer also releases it if the page stops rendering unexpectedly.
    releaseTimer = setTimeout(release, sustained ? 1800 : jstris ? 12 + inputDelay : 22);
  }
  function stop(message, problem = false) {
    running = false;
    ended = performance.now();
    updateHud();
    attention = problem;
    generation++;
    frameTicket++;
    queued = false;
    search = route = pending = null;
    release();
    say(problem ? 'Tetris AI paused' : 'Tetris AI stopped', message);
    toast(problem ? 'Tetris AI · ' + message : 'Tetris AI stopped');
  }
  function toggle() {
    if (running) {
      stop('Press F8 to start a new session.');
      return;
    }
    generation++;
    running = true;
    attention = false;
    pieces = lines = tetrises = depth = evaluated = retries = rotation = nextAttempt = 0;
    incoming = null;
    combo = bestCombo = spins = attack = garbageCleared = missed = consecutiveMisses = inputDelay = cleanInputs = routeAttempts = 0;
    resetSteering();
    shortTaps = false;
    b2b = false;
    tactic = '';
    lastAdapt = modeChecked = -Infinity;
    started = ended = searchMs = geometry = knownBoard = previousActive = pending = route = search = null;
    previousNext = [];
    lastProbe = lastVisible = lastDrop = -Infinity;
    newPiece = true;
    gravityRows = 0;
    candidate = lastPose = null;
    round = 0;
    roundActive = reloading = multiplayerRound = false;
    restoreBoardFocus = jstris && !editing(document.activeElement);
    roundEndedAt = null;
    lastPlay = -Infinity;
    holdUsed = false;
    if (!jstris || !editing(document.activeElement)) locate()?.focus({preventScroll: true});
    say('Waiting for game', startHint + ' F8 stops Tetris AI.');
    updateHud();
    toast('Tetris AI on · F8 to stop');
    queueFrame();
  }
  function queueFrame() {
    if (!running || queued || document.hidden) return;
    const win = locate() ? frameWindow : window;
    queued = true;
    const ticket = ++frameTicket;
    win.requestAnimationFrame(() => {
      if (ticket !== frameTicket) return;
      queued = false;
      if (!running) return;
      try {
        tick(performance.now());
      } catch (error) {
        stop('Could not read the game. Reload the tab and restart. ' + error.message, true);
      }
      // On a newly loaded frame the renderer may register its animation callback
      // after ours. Requeue between frames so the next read follows the draw.
      if (running && (!canvas || (!jstris && !geometry))) setTimeout(queueFrame, 45);
      else queueFrame();
    });
  }
  function pixels() {
    const w = Math.min(canvas.width, 400);
    const h = Math.round(canvas.height * w / canvas.width);
    if (!w || !h) return null;
    if (surface.width !== w || surface.height !== h) {
      surface.width = w;
      surface.height = h;
      geometry = null;
    }
    context.drawImage(canvas, 0, 0, w, h);
    return context.getImageData(0, 0, w, h);
  }
  function newSearch(view, pose) {
    const request = {generation, board: view.board, piece: view.active.type, pose, incoming, strategy: strategy()};
    const noShift = jstris && reversals >= reversalLimit;
    const recovering = jstris && (++routeAttempts > 3 || noShift);
    search = request;
    say('Searching', 'Evaluating placements against the visible pieces.');
    const state = {board: view.board, piece: request.piece, pose, next: view.next,
      hold: settings.hold ? view.held : null, canHold: settings.hold && !holdUsed && view.holdKnown};
    if (request.strategy === 'versus') Object.assign(state, {
      incoming: incoming ?? 0, combo, b2b, garbage: view.garbage
    });
    const options = {...PilotSettings.profile(settings.intelligence, site), strategy: request.strategy, gravityRows};
    if (jstris) {
      // A single natural gravity tick is not a forecast of a row on every key.
      // In particular, that assumption can repeatedly plan an impossible tuck.
      if (gravityRows < 8) options.gravityRows = 0;
      if (recovering) {
        // After several invalidated plans on one piece, use an above-stack
        // path from its observed pose. Restore the selected policy at the lock.
        state.canHold = false;
        state.hold = null;
        Object.assign(options, {strategy:'survival', gravityRows:0, depth:2, beamWidth:8, noShift});
      }
    }
    function accept(plan) {
      if (search !== request || !running || generation !== request.generation) return;
      search = null;
      if (!plan) {
        nextAttempt = performance.now() + 65;
        say('Reading board', 'Looking for a reachable placement.');
        return;
      }
      searchMs = plan.elapsedMs;
      depth = plan.depth;
      evaluated = plan.evaluated;
      route = {plan, source: request.piece, board: request.board, index: 0,
        incoming: request.incoming, strategy: request.strategy};
      tactic = recovering ? 'Recover position' : plan.tactic || '';
    }
    // Keep playing during a worker restart. Late results are discarded by request identity.
    function localSearch() {
      if (search !== request) return;
      accept(TetrisPlanner.plan(state, {...options, budgetMs: 6, beamWidth: Math.min(12, options.beamWidth)}));
    }
    const fallback = setTimeout(localSearch, 90);
    chrome.runtime.sendMessage({type: 'stack-pilot:plan', state, options}).then(result => {
      clearTimeout(fallback);
      if (result?.error) localSearch();
      else accept(result?.plan);
    }, () => {
      clearTimeout(fallback);
      localSearch();
    });
  }
  function discardRoute() {
    if (pending?.action === 'sonic') release();
    route = search = null;
    pending = null;
  }
  function confirmedInput() {
    retries = consecutiveMisses = 0;
    if (inputDelay && ++cleanInputs >= 24) {
      inputDelay = Math.max(0, inputDelay - 4);
      cleanInputs = 0;
    }
  }
  function missedInput(now) {
    if (!jstris) return;
    missed++;
    cleanInputs = 0;
    inputDelay = Math.min(16, inputDelay + 4);
    if (++consecutiveMisses < 3) return;
    nextAttempt = now + Math.min(750, consecutiveMisses * 55);
    say('Resyncing', 'Click your board and check the default game keys.');
  }
  function creditClear(cleared, spin, perfect, dug) {
    if (!jstris) return;
    if (spin && cleared) spins++;
    attack += TetrisPlanner.attack(cleared, spin, combo, b2b, perfect);
    garbageCleared += dug;
    combo = cleared ? combo + 1 : 0;
    bestCombo = Math.max(bestCombo, combo - 1);
    if (cleared) b2b = cleared === 4 || !!spin;
  }
  function confirmDrop(observed = pending.after) {
    pieces++;
    lines += pending.lines;
    if (pending.lines === 4) tetrises++;
    creditClear(pending.lines, pending.spin, !pending.after.some(Boolean), pending.dug);
    holdUsed = false;
    rotation = 0;
    confirmedInput();
    knownBoard = observed;
    routeAttempts = 0;
    resetSteering();
    // Only infer missed gravity locks on boards that cannot receive garbage.
    if (!jstris) {
      const added = filled(knownBoard) - roundStart.cells + 10 * (lines - roundStart.lines);
      if (added % 4 === 0) pieces = Math.max(pieces, roundStart.pieces + added / 4);
    }
    newPiece = true;
    discardRoute();
  }
  function filled(board) {
    let count = 0;
    for (let bits of board) {
      while (bits) {
        bits &= bits - 1;
        count++;
      }
    }
    return count;
  }
  function countNaturalLock(view) {
    // A natural lock advances the preview once. Ignore transient board changes
    // unless both the queue and the occupied cell count confirm that transition.
    if (previousNext.length < 3 || view.next.length < 2 ||
        view.active.type !== previousNext[0] || view.next[0] !== previousNext[1] ||
        view.next[1] !== previousNext[2]) return false;
    const cleared = (filled(knownBoard) + 4 - filled(view.board)) / 10;
    if (!Number.isInteger(cleared) || cleared < 0 || cleared > 4) return false;
    pieces++;
    lines += cleared;
    if (cleared === 4) tetrises++;
    creditClear(cleared, null, !view.board.some(Boolean), 0);
    return true;
  }
  function acknowledge(view, now) {
    if (!pending) return true;
    if (pending.action === 'drop') {
      // Jstris can apply an attack on the lock frame. Count the lock exactly
      // once if the previous stack is intact above the new gray rows.
      const rise = jstris && view.risen;
      const translated = rise > 0 && rise < view.board.length &&
        pending.after.slice(rise).every((row, y) => row === view.board[y]) &&
        view.board.slice(-rise).every((row, i) => row && row === view.garbage?.[view.board.length - rise + i]);
      if (sameRows(pending.after, view.board) || translated) {
        if (pending.next && pending.next !== view.active.type && now - pending.time < (jstris ? 85 : 450)) return false;
        confirmDrop(view.board);
        return true;
      }
      if (now - pending.time < (jstris ? 95 : 180)) return false;
      // A dropped input leaves the original board visible. A lock during a
      // delayed frame may leave a different stable board. Replan either case.
      if (!sameRows(knownBoard, view.board)) {
        if (!sameRows(pending.observed, view.board)) {
          pending.observed = view.board;
          return false;
        }
        holdUsed = false;
        rotation = 0;
      } else missedInput(now);
      lastDrop = -Infinity;
      discardRoute();
      return true;
    }
    if (pending.action === 'sonic') {
      const pose = TetrisPlanner.inferPose(view.active.type, view.active.cells, pending.pose.r);
      if (view.active.type === route.source && sameRows(view.board, route.board) &&
          pose && pose.x === pending.pose.x && pose.r === pending.pose.r) {
        if (pose.y === pending.pose.y) {
          release();
          pending = null;
          route.index++;
          confirmedInput();
          lastPose = {...pose, type:view.active.type};
          return true;
        }
        if (pose.y > pending.seenY) {
          pending.seenY = pose.y;
          pending.progress = now;
        }
        if (pressed && now - pending.progress < 300 && now - pending.time < 1750) return false;
      }
      // A lost keyup, garbage or a late lock invalidates the planned rotation.
      discardRoute();
      missedInput(now);
      return true;
    }
    if (pending.action === 'hold') {
      if (view.active.type === pending.replacement && (view.held === pending.original ||
          (jstris && pending.original !== pending.replacement && !view.holdKnown && sameRows(route.board, view.board)))) {
        holdUsed = true;
        newPiece = true;
        resetSteering();
        rotation = 0;
        pending = null;
        route.index++;
        route.source = view.active.type;
        confirmedInput();
        return true;
      }
    } else if (view.active.type === route.source && sameRows(view.board, route.board)) {
      const predicted = pending.pose;
      const seen = TetrisPlanner.inferPose(view.active.type, view.active.cells, predicted.r);
      const direction = pending.action === 'left' ? -1 : pending.action === 'right' ? 1 : 0;
      if (jstris && seen && seen.r === predicted.r && seen.y >= predicted.y &&
          direction * (seen.x - predicted.x) > 0) {
        // An overshoot means a key repeated. Lengthening the pulse makes it worse.
        release();
        shortTaps = true;
        discardRoute();
        return true;
      }
      if (seen && seen.r === predicted.r && seen.x === predicted.x && seen.y >= predicted.y) {
        rotation = seen.r;
        pending = null;
        route.index++;
        confirmedInput();
        return true;
      }
    }
    if (now - pending.time < (gravityRows >= 8 ? 38 : jstris ? 70 : 95)) return false;
    if (jstris && !sameRows(view.board, route.board)) {
      // A gravity lock or fresh stack is not evidence that the key was lost.
      discardRoute();
      return true;
    }
    // A missed tap or a gravity tick can invalidate the old path. Search the observed pose.
    if (pending.action === 'hold') holdUsed = true;
    missedInput(now);
    discardRoute();
    if (++retries >= 3) {
      say('Resyncing', 'Click your board and check the default game keys.');
      nextAttempt = Math.max(nextAttempt, now + (gravityRows >= 8 ? 0 : 125));
      retries = 0;
      return false;
    }
    return true;
  }
  function runRoute(view, pose, now) {
    if (!sameRows(route.board, view.board) || route.source !== view.active.type) {
      discardRoute();
      return;
    }
    const plan = route.plan;
    const action = plan.actions[route.index];
    if (action === 'hold') {
      if (!settings.hold || holdUsed || !view.holdKnown || (view.held || view.next[0]) !== plan.piece) {
        discardRoute();
        return;
      }
      pending = {action, time: now, replacement: plan.piece, original: view.active.type};
    } else {
      const predicted = TetrisPlanner.step(view.board, view.active.type, pose, action);
      if (!predicted || (action === 'drop' && !sameLanding(predicted, view.active.type, plan.cells))) {
        discardRoute();
        return;
      }
      if (action === 'drop' || action === 'sonic') {
        // Pace verified placements. Let a grounded piece lock promptly at high gravity.
        if (settings.speed && now - lastDrop < 1000 / settings.speed && predicted.y > pose.y) {
          say('Playing', 'Pacing drops at ' + settings.speed + ' pieces per second.');
          return;
        }
        if (action === 'drop') lastDrop = now;
      }
      if (action === 'sonic' && predicted.y === pose.y) {
        route.index++;
        return;
      }
      if (jstris && (action === 'left' || action === 'right')) {
        // Keep this count through invalidated routes and unconfirmed stack changes.
        // On a third reversal, search for a verified landing without more arrows.
        if (lastSide && lastSide !== action) reversals++;
        if (reversals >= reversalLimit) {
          release();
          discardRoute();
          return;
        }
        lastSide = action;
      }
      pending = {action, time: now, pose: predicted, after: plan.after, lines: plan.lines, next: view.next[0],
        seenY: pose.y, progress: now, dug: plan.garbageCleared || 0,
        spin: predicted.y === pose.y && ['cw','ccw'].includes(plan.actions[route.index - 1]) ? plan.spin : null};
    }
    say('Playing', (plan.tactic || 'Tracking the ' + view.active.type + ' piece') + '. Press F8 to stop.');
    tap(action);
  }

  function trackGravity(view, pose) {
    const type = view.active.type;
    if (newPiece) {
      // A fresh piece that appears on the stack has already fallen the full distance.
      if (pose.y >= 3 && !TetrisPlanner.step(view.board, type, pose, 'down')) {
        gravityRows = 20;
      } else if (pose.y <= 1 && gravityRows >= 8) {
        gravityRows = 0;
      }
      newPiece = false;
    } else if (lastPose?.type === type && lastPose.r === pose.r) {
      const delta = pose.y - lastPose.y;
      if (delta > 0) gravityRows = Math.max(gravityRows, Math.min(20, delta));
    }
    lastPose = {...pose, type};
  }

  function readBoard(image, hints) {
    return jstris ? JstrisVision.read(image, hints) : TetrisVision.read(image, geometry, hints);
  }

  function recoverBoard(image) {
    const view = readBoard(image, {allowGrounded: true});
    if (!view.ok || !view.next.length) {
      candidate = null;
      return null;
    }
    const key = view.board.join(',') + '/' + view.active.type + '/' + view.next.join('');
    if (candidate !== key) {
      candidate = key;
      return null;
    }
    candidate = null;
    newPiece = true;
    return view;
  }

  function endRound(now, finalClear) {
    if (!roundActive) return;
    if (finalClear && pending?.action === 'drop' && pending.lines > 0) confirmDrop();
    release();
    discardRoute();
    roundActive = false;
    roundEndedAt = ended = now;
    knownBoard = previousActive = lastPose = candidate = incoming = null;
    previousNext = [];
    holdUsed = b2b = false;
    gravityRows = rotation = retries = combo = consecutiveMisses = nextAttempt = routeAttempts = 0;
    resetSteering();
    tactic = '';
    newPiece = true;
    lastDrop = -Infinity;
  }
  function handleMenu(screen, now, prompt, reason) {
    if (screen === 'paused') {
      release();
      restoreBoardFocus = jstris && roundActive;
      say('Game paused', jstris ? 'Close the menu or resume Jstris to continue.' : 'Click Resume in the game to continue.');
      return;
    }
    if (screen === 'unfocused') {
      release();
      if (restoreBoardFocus && prompt && document.hasFocus() &&
          (document.activeElement === document.body || document.activeElement === canvas)) {
        restoreBoardFocus = false;
        // Jstris has its own focus prompt after closing Settings. Focusing the
        // canvas alone can leave the game ignoring otherwise valid keys.
        prompt.click();
      }
      say('Waiting for game', 'Click the board to return focus to Jstris.');
      return;
    }
    if (jstris && screen !== 'gameover') {
      release();
      if (['spectator', 'waiting', 'countdown', 'ko'].includes(screen)) endRound(now, false);
      say('Waiting for game', reason || startHint);
      return;
    }
    if (screen === 'title') {
      if (settings.replay && roundEndedAt !== null) {
        if (now - lastPlay > 1800) {
          canvas.focus({preventScroll: true});
          tap('drop'); // Space activates Play on the title screen.
          lastPlay = now;
        }
        say('Starting round', 'Waiting for the next round.');
      } else {
        say('Waiting for game', 'Click Play in the game to begin.');
      }
      return;
    }
    endRound(now, !jstris || (!multiplayerRound && gameMode(now) === 'solo'));
    const solo = jstris && !multiplayerRound && gameMode(now) === 'solo' && (/^\/play\/(practice|sprint)(\/|$)/.test(location.pathname) ||
      ['1', '2'].includes(new URLSearchParams(location.search).get('play')));
    if (roundEndedAt === null || !settings.replay || (jstris && !solo)) {
      say('Round complete', multiplayerRound ? 'Waiting for the next match. F8 stops Tetris AI.' : 'Start another game or press F8 to stop.');
      return;
    }
    say('Between rounds', 'Replay is starting another game.');
    if (!reloading && now - roundEndedAt >= 1800) {
      reloading = true;
      if (jstris) tap('restart');
      else frameWindow.location.reload();
    } else if (jstris && reloading && now - roundEndedAt > 4500) {
      say('Round complete', 'Press F4 in Jstris to restart this round.');
    }
  }
  function tick(now) {
    if (!locate()) {
      say('Waiting for game', startHint);
      return;
    }
    let image = canvas;
    if (jstris) {
      if (editing(document.activeElement)) {
        release();
        say('Tetris AI paused', 'Click the board to resume after typing.');
        return;
      }
    } else {
      // At 20G a spawn may only be clearly visible for a handful of frames.
      if (!geometry && now - lastProbe < 60) return;
      lastProbe = now;
      image = pixels();
      if (!image) return;
      const screen = TetrisVision.screen(image);
      if (screen) {
        handleMenu(screen, now);
        return;
      }
      if (!geometry) geometry = TetrisVision.detect(image);
      if (!geometry) return;
    }
    const awaitingLock = pending?.action === 'drop';
    const expectedBoard = awaitingLock ? pending.after : knownBoard;
    const predicted = !awaitingLock && pending?.pose ? {type: route.source, pose: pending.pose} : null;
    let view = readBoard(image, {expectedBoard, predicted, previousActive: awaitingLock ? null : previousActive});
    if (view.screen) {
      handleMenu(view.screen, now, view.prompt, view.reason);
      return;
    }
    if (view.ok) restoreBoardFocus = false;
    // A line-clear animation can briefly show a floating group of four old cells.
    // Keep the predicted board authoritative until the wipe has fully finished.
    let resyncDelay = 260;
    if (gravityRows >= 8) resyncDelay = awaitingLock ? 140 : 55;
    if (awaitingLock && pending.lines > 0) resyncDelay = 850;
    if (jstris) resyncDelay = 55;
    if (!view.ok && (!pending || now - pending.time > resyncDelay)) {
      const recovered = recoverBoard(image);
      if (recovered) view = recovered;
    }
    if (!view.ok) {
      if (now - lastVisible > (jstris ? 450 : 1400) && (pending || search || route)) {
        if (pending) missedInput(now);
        discardRoute();
        release();
        rotation = retries = 0;
        previousActive = null;
      }
      if (awaitingLock && pending && now - pending.time < 1100) {
        say('Playing', 'Waiting for the next piece to appear.');
      } else if (now - lastVisible > 500) {
        say('Waiting for board', jstris ? view.reason : view.reason + ' Click Play or resume if needed.');
      }
      return;
    }
    candidate = null;
    lastVisible = now;
    incoming = view.incoming ?? null;
    if (!roundActive) {
      round++;
      roundActive = true;
      modeChecked = -Infinity;
      multiplayerRound = false;
      roundStart = {pieces, lines, cells: filled(view.board)};
      if (roundEndedAt !== null) started += now - roundEndedAt;
      roundEndedAt = ended = null;
      reloading = false;
    }
    if (jstris && gameMode(now) === 'multi') multiplayerRound = true;
    if (started === null) started = now;
    if (view.risen && !awaitingLock) discardRoute();
    if (!acknowledge(view, now) || !running) return;
    if (knownBoard && !sameRows(knownBoard, view.board)) {
      const changedPiece = countNaturalLock(view);
      discardRoute();
      if (changedPiece) resetSteering();
      if (!view.risen || changedPiece) {
        routeAttempts = 0;
        rotation = 0;
        holdUsed = false;
        newPiece = true;
      }
    }
    knownBoard = view.board;
    previousActive = view.active;
    previousNext = view.next;
    const pose = TetrisPlanner.inferPose(view.active.type, view.active.cells, rotation);
    if (!pose) return;
    rotation = pose.r;
    trackGravity(view, pose);
    if (jstris) {
      const work = route || search;
      // React once to a new attack while pacing a piece. Finish a grounded
      // tuck instead of losing a lock to repeated changes in the meter.
      if (work && !pending && TetrisPlanner.step(view.board, view.active.type, pose, 'down') &&
          (work.strategy !== strategy() || (work.strategy === 'versus' && now - lastAdapt > 110 &&
           incoming > (work.incoming ?? 0) && (incoming >= 3 || !work.incoming)))) {
        discardRoute();
        lastAdapt = now;
      }
    }
    if (route) runRoute(view, pose, now);
    else if (!search && now >= nextAttempt) newSearch(view, pose);
  }

  watch(window);
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local') loadSettings();
  });
  loadSettings();
  locate();
  // Frames can be created or replaced after the game page finishes loading.
  setInterval(() => {
    locate();
    if (running && !queued) queueFrame();
  }, 700);
  document.addEventListener('visibilitychange', () => {
    if (!running) return;
    if (document.hidden) {
      release();
      frameTicket++;
      queued = false;
      say('Waiting for game', 'Return to the tab and resume the game.');
    } else {
      queueFrame();
    }
  });
  window.addEventListener('pagehide', () => {
    if (running) stop('Page closed.');
  });
  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (message?.type === 'stack-pilot:toggle') toggle();
    else if (message?.type !== 'stack-pilot:status') return;
    reply(snapshot());
  });
})();
