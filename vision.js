// Reads the visible 10-by-20 grid and previews. All coordinates are in ImageData pixels.
(() => {
  "use strict";

  const WIDTH = 10;
  const HEIGHT = 20;
  const TYPES = ["I", "J", "L", "O", "S", "T", "Z"];
  const SPAWN = {
    I: [[0, 0], [1, 0], [2, 0], [3, 0]],
    J: [[0, 0], [0, 1], [1, 1], [2, 1]],
    L: [[2, 0], [0, 1], [1, 1], [2, 1]],
    O: [[0, 0], [1, 0], [0, 1], [1, 1]],
    S: [[1, 0], [2, 0], [0, 1], [1, 1]],
    T: [[1, 0], [0, 1], [1, 1], [2, 1]],
    Z: [[0, 0], [1, 0], [1, 1], [2, 1]],
  };

  function normalize(cells) {
    const top = Math.min(...cells.map(cell => cell[1]));
    const left = Math.min(...cells.map(cell => cell[0]));
    return cells.map(([x, y]) => [x - left, y - top]).sort((a, b) => a[1] - b[1] || a[0] - b[0]);
  }

  const rotations = {};
  for (const type of TYPES) {
    let shape = normalize(SPAWN[type]);
    const unique = new Map();
    for (let turn = 0; turn < 4; turn++) {
      unique.set(shape.toString(), shape);
      shape = normalize(shape.map(([x, y]) => [-y, x]));
    }
    rotations[type] = Array.from(unique.values());
  }

  function scale(calibration, sx, sy = sx) {
    const result = {};
    for (const key of ["board", "next", "hold"]) {
      const r = calibration[key];
      if (r) result[key] = {x: r.x * sx, y: r.y * sy, width: r.width * sx, height: r.height * sy};
    }
    return result;
  }

  function validRect(image, r) {
    return r && Number.isFinite(r.x + r.y + r.width + r.height) && r.width > 3 && r.height > 3 &&
      r.x >= 0 && r.y >= 0 && r.x + r.width <= image.width + 0.01 && r.y + r.height <= image.height + 0.01;
  }

  const pixel = (image, x, y) => 4 * (Math.floor(x) + Math.floor(y) * image.width);

  // The desktop game's art is drawn on an 800-by-600 stage.
  const standard = {
    board: {x: 270, y: 39, width: 260, height: 520},
    next: {x: 600, y: 101, width: 115, height: 205},
    hold: {x: 85, y: 100, width: 117, height: 75},
  };

  function gridVisible(image, r) {
    const dx = r.width / WIDTH, dy = r.height / HEIGHT;
    const data = image.data;
    let aligned = 0;
    for (let y = 0; y < HEIGHT; y += 2) {
      for (let x = 1; x < WIDTH; x += 2) {
        const centerY = r.y + (y + 0.5) * dy;
        const inside = pixel(image, r.x + (x + 0.5) * dx, centerY);
        if (Math.max(data[inside], data[inside+1], data[inside+2]) > 28 || data[inside+3] < 245) continue;
        // A thin gray wall separates each pair of otherwise black cell interiors.
        const edgeX = r.x + x * dx;
        for (let d = -1; d <= 1; d++) {
          const k = pixel(image, edgeX + d, centerY);
          if (data[k] - data[inside] > 9 && Math.abs(data[k] - data[k+2]) < 8) {
            aligned++;
            break;
          }
        }
      }
    }
    return aligned >= 4;
  }

  function detect(image) {
    if (!image?.data || image.width < 130 || image.height < 120) return null;
    const calibration = scale(standard, image.width / 800, image.height / 600);
    return gridVisible(image, calibration.board) ? calibration : null;
  }

  // Recognize desktop dialogs from the surrounding frame and their controls.
  // The play and pause buttons share a color, so require the title artwork too.
  function screen(image) {
    const data = image.data;
    function at(x, y) {
      return pixel(image, x * image.width / 800, y * image.height / 600);
    }
    function green(x, y) {
      const k = at(x, y);
      return data[k+1] > 92 && data[k+1] > data[k] + 45 && data[k+1] > data[k+2] + 45;
    }
    function bright(x, y) {
      const k = at(x, y);
      return Math.min(data[k], data[k+1], data[k+2]) > 155;
    }
    const dimmed = !bright(20, 30);
    if (dimmed && bright(400, 156) && bright(244, 220) && bright(554, 365) &&
        bright(400, 442) && data[at(355, 326)] < 10 && data[at(445, 326)] < 10) {
      return 'initials';
    }
    if (dimmed && green(365, 397) && green(404, 414) && bright(224, 210) && bright(574, 265)) return 'results';
    if (green(342, 230) && green(457, 229)) {
      const mark = at(400, 170);
      if (dimmed) return 'paused';
      if (data[mark+2] > 105 && data[mark+2] > data[mark] + 60 && green(332, 222)) return 'title';
    }
    return null;
  }

  function colorType(data, k) {
    const r = data[k], g = data[k + 1], b = data[k + 2];
    const hi = Math.max(r, g, b), lo = Math.min(r, g, b), d = hi - lo;
    if (hi < 72 || d < 42 || d < hi * 0.30 || data[k+3] < 200) return null;
    let h;
    if (hi === r) h = (g - b) / d;
    else if (hi === g) h = 2 + (b - r) / d;
    else h = 4 + (r - g) / d;
    if (h < 0) h += 6;
    if (h < 0.23 || h >= 5.62) return "Z";
    if (h < 0.80) return "L";
    if (h < 1.2) return "O";
    if (h < 2.76) return "S";
    if (h < 3.25) return "I";
    if (h < 4.55) return "J";
    return "T";
  }
  // Piece interiors are solid colored. The ghost has a colored outline and black interior.
  const probes = [[0.50, 0.55], [0.32, 0.56], [0.68, 0.56]];
  function classifyGrid(image, r) {
    const dx = r.width / WIDTH, dy = r.height / HEIGHT;
    const grid = new Array(WIDTH * HEIGHT).fill(null);
    const rows = new Array(HEIGHT).fill(0);
    for (let y = 0; y < HEIGHT; y++) {
      for (let x = 0; x < WIDTH; x++) {
        const samples = probes.map(([ox, oy]) => colorType(image.data,
          pixel(image, r.x + (x + ox) * dx, r.y + (y + oy) * dy)));
        const type = samples[0] === samples[1] || samples[0] === samples[2] ? samples[0] :
          samples[1] === samples[2] ? samples[1] : null;
        if (type) {
          grid[y * WIDTH + x] = type;
          rows[y] |= 1 << x;
        }
      }
    }
    return {grid, rows};
  }

  // Scan the compact colored bands in vertical order. A preview may be just one cell tall.
  function readPanel(image, r, cellSize) {
    const pieces = [];
    if (!validRect(image, r)) return {pieces, known: false};
    const stride = Math.max(1, Math.round(cellSize / 8));
    const gap = Math.max(1, Math.round(cellSize * 0.18 / stride));
    let counts = null, empty = 0, lastY = 0, start = 0;
    let unreadable = false, neutralBright = 0, total = 0;
    function finish() {
      if (!counts) return;
      const type = TYPES.reduce((best, cand) => counts[cand] > counts[best] ? cand : best);
      const mass = Object.values(counts).reduce((sum, n) => sum + n, 0);
      if (lastY - start + stride >= cellSize * 0.30 && counts[type] >= mass * 0.62) pieces.push(type);
      else unreadable = true;
      counts = null;
    }
    for (let y = r.y + stride / 2; y < r.y + r.height; y += stride) {
      const scan = {I: 0, J: 0, L: 0, O: 0, S: 0, T: 0, Z: 0};
      let hits = 0;
      for (let x = r.x + stride / 2; x < r.x + r.width; x += stride) {
        const k = pixel(image, x, y), t = colorType(image.data, k);
        if (t) { scan[t]++; hits++; }
        else if (image.data[k] > 90 || image.data[k + 1] > 90 || image.data[k + 2] > 90) neutralBright++;
        total++;
      }
      if (hits >= Math.max(2, cellSize * 0.3 / stride)) {
        if (!counts) { counts = {I: 0, J: 0, L: 0, O: 0, S: 0, T: 0, Z: 0}; start = y; }
        for (const t of TYPES) counts[t] += scan[t];
        empty = 0;
        lastY = y;
      } else if (++empty > gap) finish();
    }
    finish();
    return {pieces, known: !unreadable && (pieces.length > 0 || neutralBright <= total * 0.03)};
  }

  function sameFootprint(group, shape) {
    return shape.every(([x, y], i) => x === group[i][0] && y === group[i][1]);
  }

  function fitCells(type, visible, previous) {
    if (!visible.length || visible.length > 4) return null;
    if (visible.length === 4) {
      const normalized = normalize(visible);
      return rotations[type].some(r => sameFootprint(normalized, r)) ? visible : null;
    }
    if (Math.min(...visible.map(c => c[1])) !== 0) return null;
    // A fresh piece can be partially above the visible grid. Only return a fully
    // specified set of four cells when the visible pixels determine it uniquely.
    const candidates = new Map();
    const [vx, vy] = visible[0];
    for (const shape of rotations[type]) {
      for (const [ax, ay] of shape) {
        const full = shape.map(([x, y]) => [vx - ax + x, vy - ay + y]);
        if (full.some(([x]) => x < 0 || x >= WIDTH)) continue;
        const shown = full.filter(([, y]) => y >= 0);
        if (shown.length !== visible.length || !shown.every(([x, y]) => visible.some(c => c[0] === x && c[1] === y))) continue;
        candidates.set(full.toString(), full);
      }
    }
    if (candidates.size === 1) return candidates.values().next().value;
    if (previous?.type === type && previous.cells?.length === 4) {
      const oldShape = normalize(previous.cells);
      const same = Array.from(candidates.values()).filter(full => sameFootprint(oldShape, normalize(full)));
      if (same.length === 1) return same[0];
    }
    return null;
  }

  function fromExpected(grid, rows, expected, previous) {
    if (!expected || expected.length !== HEIGHT) return null;
    const visible = [];
    let type = null;
    for (let y = 0; y < HEIGHT; y++) {
      if ((rows[y] & expected[y]) !== expected[y]) return null;
      const extra = rows[y] ^ expected[y];
      for (let x = 0; x < WIDTH; x++) {
        if (!(extra & (1 << x))) continue;
        const at = grid[y * WIDTH + x];
        if (!at || (type && at !== type)) return null;
        type = at;
        visible.push([x, y]);
        if (visible.length > 4) return null;
      }
    }
    if (!type) return null;
    const cells = fitCells(type, visible, previous);
    return cells && {type, cells};
  }

  // Without history, a freely suspended, single-color tetromino identifies the
  // current piece. Touched piles and ambiguous floating islands need another frame.
  function findFloating(grid, previous) {
    const visited = new Uint8Array(grid.length);
    const eligible = [];
    let firstRow = HEIGHT;
    for (let i = 0; i < grid.length; i++) {
      if (!grid[i] || visited[i]) continue;
      const type = grid[i], stack = [i], visible = [];
      visited[i] = 1;
      firstRow = Math.min(firstRow, Math.floor(i / WIDTH));
      while (stack.length) {
        const at = stack.pop(), x = at % WIDTH, y = Math.floor(at / WIDTH);
        visible.push([x, y]);
        const links = [];
        if (x > 0) links.push(at - 1);
        if (x + 1 < WIDTH) links.push(at + 1);
        if (y > 0) links.push(at - WIDTH);
        if (y + 1 < HEIGHT) links.push(at + WIDTH);
        for (const n of links) if (!visited[n] && grid[n] === type) {
          visited[n] = 1;
          stack.push(n);
        }
      }
      const cells = fitCells(type, visible, previous);
      if (!cells) continue;
      const member = new Set(visible.map(([x, y]) => WIDTH * y + x));
      const supported = visible.some(([x, y]) => y === HEIGHT - 1 ||
        (grid[(y+1)*WIDTH + x] && !member.has((y+1)*WIDTH + x)));
      if (!supported) eligible.push({type, cells});
    }
    const highest = eligible.filter(active => active.cells.some(([, y]) => y === firstRow));
    return highest.length === 1 ? highest[0] : null;
  }

  // At instant gravity a new piece can already be touching the pile. Its spawn
  // footprint must be visible, centered, and unobstructed all the way from above.
  function centeredSpawn(grid, rows) {
    const candidates = [];
    for (const type of TYPES) {
      const left = type === 'O' ? 4 : 3;
      const shape = SPAWN[type];
      const first = shape[0][0] + left;
      const top = rows.findIndex(row => row & (1 << first));
      if (top < 0 || top >= HEIGHT) continue;
      const cells = shape.map(([x, y]) => [x + left, y + top]);
      if (!cells.every(([x, y]) => grid[y * WIDTH + x] === type)) continue;
      if (cells.some(([x, y]) => {
        for (let row = 0; row < y; row++) {
          if ((rows[row] & (1 << x)) && !cells.some(([cx, cy]) => cx === x && cy === row)) return true;
        }
        return false;
      })) continue;
      candidates.push({type, cells});
    }
    return candidates.length === 1 ? candidates[0] : null;
  }

  function identify(grid, rows, hints = {}) {
    return hints.expectedBoard
      ? fromExpected(grid, rows, hints.expectedBoard, hints.previousActive)
      : findFloating(grid, hints.previousActive) || (hints.allowGrounded && centeredSpawn(grid, rows));
  }

  function read(image, calibration, hints = {}) {
    const r = calibration?.board;
    if (!image?.data || !validRect(image, r)) return {ok: false, reason: "Board is outside the captured frame."};
    if (!gridVisible(image, r)) return {ok: false, reason: "Waiting for the playing grid."};
    const {grid, rows} = classifyGrid(image, r);
    const active = identify(grid, rows, hints);
    if (!active) return {ok: false, reason: "Waiting for a distinct falling piece."};
    const board = rows.slice();
    for (const [x, y] of active.cells) if (y >= 0) board[y] &= ~(1 << x);
    const cellSize = r.height / HEIGHT;
    const next = readPanel(image, calibration.next, cellSize);
    const hold = readPanel(image, calibration.hold, cellSize);
    return {ok: true, board, active, next: next.known ? next.pieces : [], held: hold.pieces[0] || null,
      holdKnown: hold.known && hold.pieces.length <= 1};
  }

  globalThis.TetrisVision = Object.freeze({detect, scale, read, screen, identify});
})();

