/* Tetris planner. Visible rows are top-down, bit 0 is the leftmost column.
 * All coordinates refer to the visible board, with negative y above the field.
 * Input actions move one cell or rotate one quarter turn. "drop" locks the piece.
 * options.strategy selects "score", "survival" or "versus". depth reports the deepest
 * completed search layer; evaluated counts all legal placements scored.
 * options.gravityRows is the estimated number of rows fallen between taps.
 */
(() => {
  "use strict";

  const WIDTH = 10;
  const FULL_ROW = (1 << WIDTH) - 1;
  const LETTERS = "IJLOSTZ";
  const SPAWN_SHAPES = {
    I: ["....", "XXXX", "....", "...."],
    J: ["X..", "XXX", "..."],
    L: ["..X", "XXX", "..."],
    O: [".XX.", ".XX.", "....", "...."],
    S: [".XX", "XX.", "..."],
    T: [".X.", "XXX", "..."],
    Z: ["XX.", ".XX", "..."]
  };
  // SRS offsets in screen coordinates (positive y points down).
  const JLSTZ_KICKS = {
    "01": [[0,0],[-1,0],[-1,-1],[0,2],[-1,2]],
    "10": [[0,0],[1,0],[1,1],[0,-2],[1,-2]],
    "12": [[0,0],[1,0],[1,1],[0,-2],[1,-2]],
    "21": [[0,0],[-1,0],[-1,-1],[0,2],[-1,2]],
    "23": [[0,0],[1,0],[1,-1],[0,2],[1,2]],
    "32": [[0,0],[-1,0],[-1,1],[0,-2],[-1,-2]],
    "30": [[0,0],[-1,0],[-1,1],[0,-2],[-1,-2]],
    "03": [[0,0],[1,0],[1,-1],[0,2],[1,2]]
  };
  const I_KICKS = {
    "01": [[0,0],[-2,0],[1,0],[-2,1],[1,-2]],
    "10": [[0,0],[2,0],[-1,0],[2,-1],[-1,2]],
    "12": [[0,0],[-1,0],[2,0],[-1,-2],[2,1]],
    "21": [[0,0],[1,0],[-2,0],[1,2],[-2,-1]],
    "23": [[0,0],[2,0],[-1,0],[2,-1],[-1,2]],
    "32": [[0,0],[-2,0],[1,0],[-2,1],[1,-2]],
    "30": [[0,0],[1,0],[-2,0],[1,2],[-2,-1]],
    "03": [[0,0],[-1,0],[2,0],[-1,-2],[2,1]]
  };
  const ROTATIONS = {};
  for (const piece of LETTERS) {
    const matrix = SPAWN_SHAPES[piece];
    let cells = [];
    matrix.forEach((row, y) => [...row].forEach((ch, x) => {
      if (ch === "X") cells.push([x, y]);
    }));
    const equivalents = new Map();
    ROTATIONS[piece] = [];
    for (let r = 0; r < 4; r++) {
      const minX = Math.min(...cells.map(p => p[0]));
      const minY = Math.min(...cells.map(p => p[1]));
      const maxX = Math.max(...cells.map(p => p[0]));
      const maxY = Math.max(...cells.map(p => p[1]));
      const rows = Array(maxY - minY + 1).fill(0);
      const feet = Array(maxX - minX + 1).fill(-1);
      for (const [x, y] of cells) {
        rows[y - minY] |= 1 << (x - minX);
        feet[x - minX] = Math.max(feet[x - minX], y);
      }
      const key = rows.join(",");
      if (!equivalents.has(key)) equivalents.set(key, r);
      ROTATIONS[piece].push({cells, minX, minY, maxX, maxY, rows, feet, form: equivalents.get(key)});
      if (piece !== "O") cells = cells.map(([x,y]) => [matrix.length - 1 - y, x]);
    }
  }

  const BIT_COUNT = new Uint8Array(FULL_ROW + 1);
  for (let i = 1; i <= FULL_ROW; i++) BIT_COUNT[i] = BIT_COUNT[i >> 1] + (i & 1);

  function rowsOf(board) {
    if (!board || !Number.isInteger(board.length) || board.length < 4 || board.length > 32) return null;
    const rows = new Uint16Array(board.length);
    for (let y = 0; y < board.length; y++) {
      const row = board[y];
      if (typeof row === "number") {
        if (!Number.isInteger(row) || row < 0 || row > FULL_ROW) return null;
        rows[y] = row;
      } else {
        if (!row || row.length !== WIDTH) return null;
        for (let x = 0; x < WIDTH; x++) if (row[x]) rows[y] |= 1 << x;
      }
    }
    return rows;
  }
  function isPiece(piece) {
    return typeof piece === "string" && piece.length === 1 && LETTERS.includes(piece);
  }
  function spawn() {
    return {x: 3, y: -2, r: 0};
  }
  function shape(piece, r = 0) {
    return isPiece(piece) ? ROTATIONS[piece][r & 3].cells.map(cell => [...cell]) : [];
  }
  function inferPose(piece, cells, preferredRotation = 0) {
    if (!isPiece(piece) || !cells || cells.length !== 4) return null;
    if (cells.some(cell => !Array.isArray(cell) || !Number.isInteger(cell[0]) || !Number.isInteger(cell[1]))) return null;
    const minX = Math.min(...cells.map(cell => cell[0]));
    const minY = Math.min(...cells.map(cell => cell[1]));
    for (let i = 0; i < 4; i++) {
      const r = (preferredRotation + i) & 3;
      const s = ROTATIONS[piece][r];
      const x = minX - s.minX;
      const y = minY - s.minY;
      if (s.cells.every(([dx,dy]) => cells.some(([px,py]) => x+dx === px && y+dy === py))) return {x,y,r};
    }
    return null;
  }
  function fits(board, s, x, y) {
    const left = x + s.minX;
    if (left < 0 || x + s.maxX >= WIDTH || y < -4 || y + s.maxY >= board.length) return false;
    const top = y + s.minY;
    for (let i = Math.max(0, -top); i < s.rows.length; i++) {
      if (board[top + i] & (s.rows[i] << left)) return false;
    }
    return true;
  }
  function moved(board, piece, p, action) {
    const s = ROTATIONS[piece][p.r];
    if (action === "cw" || action === "ccw") {
      if (piece === "O") return {...p};
      const r = (p.r + (action === "cw" ? 1 : 3)) & 3;
      const kicks = (piece === "I" ? I_KICKS : JLSTZ_KICKS)[String(p.r) + r];
      for (const [dx,dy] of kicks) {
        if (fits(board, ROTATIONS[piece][r], p.x + dx, p.y + dy)) return {x:p.x+dx,y:p.y+dy,r};
      }
      return null;
    }
    if (action === "drop" || action === "sonic") {
      let y = p.y;
      while (fits(board, s, p.x, y + 1)) y++;
      return {x:p.x,y,r:p.r};
    }
    const x = p.x + (action === "right" ? 1 : action === "left" ? -1 : 0);
    const y = p.y + (action === "down" ? 1 : 0);
    return fits(board, s, x, y) ? {x,y,r:p.r} : null;
  }
  function validPose(board, piece, p) {
    return p && Number.isInteger(p.x) && Number.isInteger(p.y) && Number.isInteger(p.r) && p.r >= 0 && p.r < 4 &&
      fits(board, ROTATIONS[piece][p.r], p.x, p.y);
  }
  function step(board, piece, pose, action) {
    const rows = rowsOf(board);
    if (!rows || !isPiece(piece) || !validPose(rows, piece, pose) || !["left","right","cw","ccw","down","sonic","drop"].includes(action)) return null;
    return moved(rows, piece, pose, action);
  }

  function surface(board) {
    const tops = new Int8Array(WIDTH).fill(board.length);
    let seen = 0;
    for (let y = 0; y < board.length && seen !== FULL_ROW; y++) {
      let fresh = board[y] & ~seen;
      seen |= fresh;
      while (fresh) {
        const bit = fresh & -fresh;
        tops[31 - Math.clz32(bit)] = y;
        fresh ^= bit;
      }
    }
    return tops;
  }
  function landingY(board, tops, s, x, y) {
    let stop = board.length;
    for (let i = 0; i < s.feet.length; i++) stop = Math.min(stop, tops[x+s.minX+i] - 1 - s.feet[i]);
    if (stop >= y) return stop;
    // A rotation or soft drop can put the piece below an overhang.
    while (fits(board, s, x, y + 1)) y++;
    return y;
  }

  const ACTIONS = ["left","right","cw","ccw","down"];
  function spinAt(board, before, pose) {
    const occupied = (x,y) => x < 0 || x >= WIDTH || y >= board.length || (y >= 0 && (board[y] & (1 << x)) !== 0);
    const {x,y,r} = pose;
    const corners = [occupied(x,y),occupied(x+2,y),occupied(x+2,y+2),occupied(x,y+2)];
    if (+corners[0] + corners[1] + corners[2] + corners[3] < 3) return null;
    const [kickX,kickY] = JLSTZ_KICKS[String(before.r) + r][4];
    const fin = x-before.x === kickX && y-before.y === kickY;
    return (corners[r] && corners[(r+1)&3]) || fin ? "full" : "mini";
  }
  function walk(board, piece, start, softDrop, visit, gravityRows = 0, tops = null) {
    const count = board.length + 5;
    const visited = new Uint8Array(16 * count * 4);
    const key = p => ((p.y+4)*16 + p.x+3)*4 + p.r;
    const sonic = softDrop === "sonic";
    const nodes = [{p:start,parent:-1,action:"",cost:0,spin:null}];
    visited[key(start)] = 1;
    for (let at = 0; at < nodes.length; at++) {
      const node = nodes[at];
      visit(node.p, node.cost, () => {
        const path = [];
        for (let i = at; nodes[i].parent !== -1; i = nodes[i].parent) path.push(nodes[i].action);
        return path.reverse();
      }, node.spin);
      for (let j = 0; j < (softDrop ? 5 : 4); j++) {
        if (piece === "O" && (j === 2 || j === 3)) continue;
        const action = sonic && j === 4 ? "sonic" : ACTIONS[j];
        const p = moved(board, piece, node.p, action);
        if (!p) continue;
        let spin = null;
        if (sonic && piece === "T" && (j === 2 || j === 3) && !fits(board, ROTATIONS.T[p.r], p.x, p.y + 1)) {
          spin = spinAt(board,node.p,p);
        }
        if (gravityRows) {
          const landing = landingY(board, tops, ROTATIONS[piece][p.r], p.x, p.y);
          p.y = Math.min(landing, p.y + gravityRows);
        }
        const mark = spin === "full" ? 4 : spin === "mini" ? 2 : 1;
        if (visited[key(p)] & mark) continue;
        visited[key(p)] |= mark;
        nodes.push({p,parent:at,action,cost:node.cost+1,spin});
      }
    }
  }

  // The shortest above-stack paths from spawn are the same on every empty entry field.
  const spawnPaths = {};
  const maxSpawnTaps = {};
  for (const piece of LETTERS) {
    const paths = [];
    const seen = new Set();
    walk(new Uint16Array(20), piece, spawn(), false, (p, cost, path) => {
      const s = ROTATIONS[piece][p.r];
      const key = s.form*WIDTH + p.x+s.minX;
      if (seen.has(key)) return;
      seen.add(key);
      paths.push({p,cost,actions:path()});
    });
    spawnPaths[piece] = paths;
    maxSpawnTaps[piece] = Math.max(...paths.map(path => path.cost));
  }
  function lock(board, s, x, y) {
    const rows = board.slice();
    const left = x + s.minX;
    const top = y + s.minY;
    let cleared = 0, clearedMask = 0;
    for (let i = 0; i < s.rows.length; i++) {
      rows[top+i] |= s.rows[i] << left;
      if (rows[top+i] === FULL_ROW) {
        cleared++;
        clearedMask |= 1 << (top+i);
      }
    }
    if (cleared) {
      let write = rows.length - 1;
      for (let read = write; read >= 0; read--) if (rows[read] !== FULL_ROW) rows[write--] = rows[read];
      rows.fill(0, 0, write + 1);
    }
    return {rows, cleared, clearedMask};
  }

  function placements(board, piece, start, softDrop, gravityRows, justSpawned, visit) {
    if (!validPose(board, piece, start)) return;
    const tops = surface(board);
    if (gravityRows && justSpawned) {
      const landing = landingY(board, tops, ROTATIONS[piece][start.r], start.x, start.y);
      start = {...start, y:Math.min(landing, start.y + gravityRows)};
    }
    function consider(p, cost, path) {
      const s = ROTATIONS[piece][p.r];
      const y = landingY(board, tops, s, p.x, p.y);
      if (y+s.minY < 0) return;
      const result = lock(board, s, p.x, y);
      visit(result, {x:p.x, y, r:p.r}, cost, path);
    }
    const openEntry = !gravityRows && start.x === 3 && start.y === -2 && start.r === 0 &&
      board[0] === 0 && board[1] === 0 && board[2] === 0;
    // Every cached path finishes above the tallest stack when its lowest
    // possible cell at the last tap is still in free air.
    const clearFlight = gravityRows && justSpawned && start.y + 3 + maxSpawnTaps[piece] * gravityRows < Math.min(...tops);
    if (!softDrop && (openEntry || clearFlight)) {
      for (const {p,cost,actions} of spawnPaths[piece]) consider(p,cost,() => actions);
      return;
    }
    const seen = new Set();
    walk(board, piece, start, softDrop, (p, cost, path, spin) => {
      const s = ROTATIONS[piece][p.r];
      const y = landingY(board, tops, s, p.x, p.y);
      const footprint = ((y + s.minY + 4)*WIDTH + p.x+s.minX)*4 + s.form;
      const key = footprint * 3 + (spin === "full" ? 2 : spin ? 1 : 0);
      if (seen.has(key)) return;
      seen.add(key);
      if (y+s.minY < 0) return;
      visit(lock(board,s,p.x,y), {x:p.x,y,r:p.r}, cost, path, spin);
    }, gravityRows, tops);
  }

  function evaluate(board, survival) {
    const heights = new Int8Array(WIDTH);
    let seen = 0, holes = 0, holeRows = 0, sum = 0, max = 0, cover = 0;
    for (let y = 0; y < board.length; y++) {
      const row = board[y];
      let fresh = row & ~seen;
      if (fresh) {
        const height = board.length - y;
        max = Math.max(max, height);
        sum += height * BIT_COUNT[fresh];
        while (fresh) {
          const bit = fresh & -fresh;
          heights[31 - Math.clz32(bit)] = height;
          fresh ^= bit;
        }
      }
      seen |= row;
      const buried = seen & ~row;
      if (buried) {
        holes += BIT_COUNT[buried];
        holeRows++;
      }
    }
    if (holes) {
      let openBelow = 0;
      for (let y = board.length - 1; y >= 0; y--) {
        cover += BIT_COUNT[board[y] & openBelow];
        openBelow |= FULL_ROW ^ board[y];
      }
    }
    let well = -1, wellDepth = 0;
    for (let x = 0; x < WIDTH; x++) {
      const left = x === 0 ? board.length : heights[x-1];
      const right = x === WIDTH-1 ? board.length : heights[x+1];
      const depth = Math.min(left, right) - heights[x];
      if (depth > wellDepth || (depth > 0 && depth === wellDepth && x === WIDTH-1)) {
        well = x;
        wellDepth = depth;
      }
    }
    let rough = 0, cliffs = 0;
    for (let x = 1; x < WIDTH; x++) {
      let diff = Math.abs(heights[x] - heights[x-1]);
      // A single straight well can take an I piece. Penalize the remaining cliffs.
      if (!survival && (x === well || x-1 === well)) diff -= wellDepth * 0.75;
      rough += diff;
      cliffs += Math.max(0, diff-2);
    }
    // Once the stack approaches the top, even the scoring strategy values
    // headroom more than maintaining a four-line well.
    const danger = Math.max(0, max - (board.length - 9));
    if (survival) {
      return -12*holes -2.8*holeRows -1.75*cover -0.46*sum -1.5*max -
        1.15*rough -1.5*cliffs -1.3*danger*danger;
    }
    let readyRows = 0;
    if (well >= 0) {
      const ready = FULL_ROW ^ (1 << well);
      for (let y = board.length - heights[well] - 1; y >= 0 && board[y] === ready; y--) readyRows++;
    }
    const edgeWell = well === 0 || well === WIDTH-1;
    return -10*holes -2.3*holeRows -1.5*cover -0.21*sum -0.85*max -0.91*rough -
      1.35*cliffs -1.45*danger*danger + 4.5*Math.min(readyRows, 4) +
      (edgeWell ? 0.9*Math.min(wellDepth, 4) : 0);
  }
  const SCORE_LINES = [0,-7,-7,-5,38];
  const SURVIVAL_LINES = [0,4,7.5,11,14.5];
  // Jstris standard attack and combo tables. combo is the number of consecutive
  // clearing locks preceding this one, so the first clear uses table entry 0.
  const COMBO_ATTACK = [0,0,1,1,1,2,2,3,3,4,4,4,5];
  const CLEAR_ATTACK = [0,0,1,2,4];
  function attack(lines, spin, combo = 0, b2b = false, perfectClear = false) {
    if (!Number.isInteger(lines) || lines < 1 || lines > 4) return 0;
    const comboBonus = COMBO_ATTACK[Math.min(12, Math.max(0, Math.floor(combo) || 0))];
    const fullSpin = spin === "full" || (spin === "mini" && lines >= 2);
    const base = perfectClear ? 10 : fullSpin ? 2 * lines : CLEAR_ATTACK[lines];
    return base + comboBonus + (!perfectClear && b2b && (fullSpin || lines === 4) ? 1 : 0);
  }
  function garbageField(gray) {
    if (!gray) return null;
    const top = gray.findIndex(row => row !== 0);
    return top < 0 ? null : {rows:gray, top, openings:FULL_ROW ^ gray[top]};
  }
  function clearedGarbage(field, mask) {
    if (!field || !mask) return {field, cleared:0};
    const gray = new Uint16Array(field.rows.length);
    let write = gray.length-1, cleared = 0;
    for (let y = write; y >= 0; y--) {
      if (mask & (1 << y)) cleared += Number(field.rows[y] !== 0);
      else gray[write--] = field.rows[y];
    }
    return {field:garbageField(gray), cleared};
  }
  function digCost(board, field) {
    if (!field || !field.openings) return 0;
    let least = board.length;
    for (let bits = field.openings; bits; bits &= bits-1) {
      const bit = bits & -bits;
      let cover = 0;
      for (let y = 0; y <= field.top; y++) if (board[y] & bit) cover++;
      least = Math.min(least, cover);
    }
    return 2.4 * least;
  }
  // A supported bottom notch, three-cell horizontal cavity and open rotation
  // channel can be developed into a T-spin. Actual spin credit requires a
  // replayable grounded rotation. This is only a setup potential.
  function tSlotValue(rows) {
    let best = 0;
    for (let y = rows.length-1; y >= 2; y--) {
      const base = rows[y];
      if (!base) continue;
      const middle = rows[y-1], roof = rows[y-2];
      const free = FULL_ROW ^ middle;
      const support = y+1 === rows.length ? FULL_ROW : rows[y+1];
      const centers = ~base & (base<<1) & (base>>1) & free & (free<<1) & (free>>1) & ~roof & support;
      if (!centers) continue;
      const overhang = centers & ((roof<<1) ^ (roof>>1));
      const completion = BIT_COUNT[base] + BIT_COUNT[middle];
      if (completion >= 11) best = Math.max(best, (overhang ? 15 : 2.5) + (completion - 11) * (overhang ? 1.4 : 0.35));
    }
    return best;
  }
  function tacticName(spin, lines, perfect, cancel, dug, combo) {
    if (perfect) return "Perfect clear";
    if (spin && lines) return lines === 3 ? "T-spin triple" : lines === 2 ? "T-spin double" : spin === "mini" ? "Mini T-spin single" : "T-spin single";
    if (cancel) return "Cancel incoming";
    if (dug) return "Downstack";
    if (lines === 4) return "Four-line attack";
    if (lines && combo) return "Continue combo";
    return lines ? "Clear lines" : "Build attack";
  }
  function finiteOption(value, fallback, min, max) {
    return Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : fallback;
  }
  function plan(state, options = {}) {
    const started = performance.now();
    if (!state || !isPiece(state.piece)) return null;
    const board = rowsOf(state.board);
    if (!board) return null;
    const start = state.pose || (state.activeCells ? inferPose(state.piece,state.activeCells) : spawn());
    if (!start) return null;
    const next = [];
    for (const p of state.next || []) {
      if (!isPiece(p)) break;
      next.push(p);
    }
    const hold = isPiece(state.hold) ? state.hold : null;
    const canHold = state.canHold === true;
    const futureHold = canHold || hold !== null;
    const beamWidth = Math.floor(finiteOption(options.beamWidth, 20, 1, 64));
    const depthLimit = Math.floor(finiteOption(options.depth, 5, 1, 8));
    // Compare alternatives over the same number of known locks even if holding
    // consumes a preview early. Never invent the identity of the next piece.
    const depth = Math.min(depthLimit, Math.max(1,next.length + (canHold && !hold ? 0 : 1)));
    const deadline = started + finiteOption(options.budgetMs, 14, 0, 1000);
    const gravityRows = Math.floor(finiteOption(options.gravityRows, 0, 0, 20));
    const softDrop = options.allowSoftDrop === true && !gravityRows;
    // When a filled cell reaches the top five rows, concentrate on regaining space.
    const survival = options.strategy === "survival" || board.subarray(0, 5).some(Boolean);
    const versus = options.strategy === "versus";
    let initialBattle = null;
    if (versus) {
      let gray = rowsOf(state.garbage);
      if (gray?.length !== board.length) gray = null;
      if (gray) for (let y=0; y<gray.length; y++) gray[y] &= board[y];
      initialBattle = {field:garbageField(gray), combo:Math.floor(finiteOption(state.combo,0,0,999)),
        b2b:state.b2b === true, incoming:Math.floor(finiteOption(state.incoming,0,0,20)), raised:0, discount:1};
    }
    const lineRewards = survival ? SURVIVAL_LINES : SCORE_LINES;
    const intermediateWeight = survival ? 0.28 : 0;
    let evaluated = 0, lastLayer = false, bestLeaf = null;
    let candidates = [];
    function expand(rows, piece, pose, nextIndex, stored, allowHold, parent) {
      // Include the intervening stacks in survival mode. A plan that stays
      // clear throughout is safer if the next observed piece arrives late.
      const pathReward = parent ? parent.reward + parent.boardValue * intermediateWeight : 0;
      const battle = parent ? parent.battle : initialBattle;
      const clears = battle?.field ? new Map() : null;
      const overhangs = versus && rows.some((row,y) => y > 0 && (rows[y-1] & ~row) !== 0);
      function place(letter, from, index, newHold, usedHold) {
        const descent = versus && (!parent || (letter === "T" && overhangs)) ? "sonic" : !parent && softDrop;
        placements(rows,letter,from,descent,gravityRows,!!parent || usedHold,(locked,end,cost,path,spin = null) => {
          // Constrain only the piece being recovered. Future pieces can move freely.
          if (!parent && options.noShift && path().some(a => a === 'left' || a === 'right')) return;
          evaluated++;
          const lines = locked.cleared;
          let local = lineRewards[lines], boardValue = evaluate(locked.rows,survival);
          let nextBattle, outcome;
          if (battle) {
            if (spin === "mini" && lines >= 2) spin = "full";
            const perfect = lines > 0 && !locked.rows.some(Boolean);
            const sent = attack(lines,spin,battle.combo,battle.b2b,perfect);
            const cancel = Math.min(battle.incoming,sent);
            const remaining = battle.incoming - cancel;
            const combo = lines ? battle.combo+1 : 0;
            const b2b = lines ? !!spin || lines === 4 : battle.b2b;
            let field = battle.field, dug = 0;
            if (field && lines) {
              if (!clears.has(locked.clearedMask)) clears.set(locked.clearedMask,clearedGarbage(field,locked.clearedMask));
              ({field, cleared:dug} = clears.get(locked.clearedMask));
            }
            // The meter gives a count, not the hole positions or arrival time.
            // Full blocking defers the rise on clears; unblocked lines reduce
            // estimated headroom without inventing cells for future paths.
            const rise = lines ? 0 : remaining;
            const raised = battle.raised + rise;
            const head = raised ? locked.rows.findIndex(row => row !== 0) : -1;
            const danger = raised && head >= 0 ? Math.max(0,raised + 4 - head) : 0;
            const slot = tSlotValue(locked.rows);
            boardValue += slot - digCost(locked.rows,field) - 3*danger*danger;
            const skim = !dug && !battle.incoming && lines && !spin && lines < 4;
            const skimCost = skim ? 6 - Math.min(5,battle.combo) : 0;
            const chainChange = b2b && !battle.b2b ? 2 : battle.b2b && lines && !b2b ? -4 : 0;
            local = battle.discount * (sent*8 + cancel*7 + dug*9 + (lines && battle.combo ? 1.8 : 0)
              + chainChange - skimCost - rise*4);
            if (!lastLayer) nextBattle = {field, combo, b2b, incoming:remaining-rise, raised, discount:battle.discount*0.87};
            if (!parent) outcome = {spin, attack:sent, canceled:cancel, perfectClear:perfect, garbageCleared:dug, nextB2b:b2b,
              nextCombo:combo, tactic:tacticName(spin,lines,perfect,cancel,dug,battle.combo)};
          }
          const reward = local - 0.045*(cost + (usedHold ? 1 : 0)) + pathReward;
          const score = boardValue + reward;
          if (lastLayer) {
            if (!bestLeaf || bestLeaf.score < score) bestLeaf = {score, root:parent.root};
            return;
          }
          // When evaluating the root, save the actual shortest input path for replay.
          const root = parent ? parent.root : {
            piece:letter, usedHold, actions:[...(usedHold ? ["hold"] : []), ...path(), "drop"],
            cells:ROTATIONS[letter][end.r].cells.map(([x,y]) => [x+end.x,y+end.y]),
            after:Array.from(locked.rows), lines, placement:end, ...outcome
          };
          candidates.push({rows:locked.rows, score, boardValue, reward, root, index, hold:newHold, battle:nextBattle});
        });
      }
      place(piece,pose,nextIndex,stored,false);
      if (allowHold) {
        const fresh = spawn();
        if (stored && (stored !== piece || pose.x !== fresh.x || pose.y !== fresh.y || pose.r !== fresh.r)) {
          place(stored,fresh,nextIndex,piece,true);
        }
        if (!stored && nextIndex < next.length) place(next[nextIndex],spawn(),nextIndex+1,piece,true);
      }
    }
    function shortlist() {
      candidates.sort((a,b) => b.score-a.score);
      const seen = new Set();
      const best = [];
      for (const candidate of candidates) {
        let key = String.fromCharCode(...candidate.rows) + "/" + candidate.index + candidate.hold;
        if (candidate.battle) {
          const {combo,b2b,field,incoming,raised} = candidate.battle;
          key += "/" + [combo,Number(b2b),incoming,raised].join(",") + (field ? String.fromCharCode(...field.rows) : "");
        }
        if (seen.has(key)) continue;
        seen.add(key);
        best.push(candidate);
        if (best.length === beamWidth) break;
      }
      return best;
    }
    expand(board,state.piece,start,0,hold,canHold,null);
    if (!candidates.length) return null;
    let beam = shortlist();
    let best = beam[0];
    let reached = 1;
    search: for (let ply = 2; ply <= depth && performance.now() < deadline; ply++) {
      candidates = [];
      lastLayer = ply === depth;
      for (const parent of beam) {
        // Only a complete ply compares every retained parent on equal terms.
        if (performance.now() >= deadline) break search;
        const piece = next[parent.index];
        // An occupied hold slot becomes usable again after the current lock.
        if (piece) expand(parent.rows,piece,spawn(),parent.index+1,parent.hold,futureHold,parent);
      }
      if (bestLeaf) {
        best = bestLeaf;
        reached = ply;
        break;
      }
      if (!candidates.length) break;
      beam = shortlist();
      best = beam[0];
      reached = ply;
    }
    return {...best.root, score:best.score, depth:reached, evaluated, elapsedMs:performance.now()-started};
  }
  globalThis.TetrisPlanner = Object.freeze({plan, shape, spawn, inferPose, step, attack});
})();
