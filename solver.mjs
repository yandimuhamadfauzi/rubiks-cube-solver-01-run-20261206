// solver.mjs — a Rubik's Cube solver written from scratch for the
// make.fun bounty "Rubik's Cube solver, run 2" (rubiks-cube-solver-01-run-20261206).
//
// Method: Herbert Kociemba's two-phase algorithm. Phase 1 drives the cube
// into the subgroup G1 (corners twisted right, edges flipped right, and the
// four middle-slice edges sitting in the middle slice). Phase 2 finishes
// the cube inside G1, where only U/D quarter turns and half turns of the
// other faces are allowed. Both phases search by iterative-deepening A*
// over coordinates, with pruning tables built at start-up by breadth-first
// search. The search counts nodes, never the clock, so two runs write the
// same bytes.
//
// What this solver does differently from the usual two-phase:
//   - phase 1 is guided by THREE pruning tables at once — (slice, twist),
//     (slice, flip) and (twist, flip) — where most implementations use two.
//     The twist/flip table is the one that costs the most to build, and the
//     one that prunes the phase-1 search the hardest.
//   - in phase 1 the moves are tried in the order that looks most
//     promising (lowest remaining distance first), so a good solution is
//     found early and the search tightens around it instead of wandering.
//   - the node budget is spent in two passes: a short first pass on every
//     cube, then the rest of the budget on the cubes furthest from par.
//     A move saved is worth the same wherever it is saved, but a cube that
//     is already short is far harder to shorten further, so the second pass
//     goes where the search still has room to move.
//
// The cube itself follows the competition's own definition: the 54-letter
// facelet string in Kociemba's order (faces U R F D L B) and the 18 face
// turns, which the generator and the checker share. The quarter-turn tables
// below are that definition: how a face turn permutes the cubies.
// Everything else — the coordinates, the tables, the search — is my code.

export const FACES = 'URFDLB';

// Corners URF UFL ULB UBR DFR DLF DBL DRB (0..7); edges UR UF UL UB DR DF
// DL DB FR FL BL BR (0..11).
const [URF, UFL, ULB, UBR, DFR, DLF, DBL, DRB] = [0, 1, 2, 3, 4, 5, 6, 7];
const [UR, UF, UL, UB, DR, DF, DL, DB, FR, FL, BL, BR] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];

// One clockwise quarter turn of a face, as seen looking at that face.
// {cp, co, ep, eo}: cp[to] is the corner that ends up at corner slot `to`
// and co[to] the twist it gains there; ep/eo the same for the edges.
// This is the cube's definition, not a solver: U R F D L B, in that order.
const QUARTER_TURNS = [
  { cp: [UBR, URF, UFL, ULB, DFR, DLF, DBL, DRB], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [UB, UR, UF, UL, DR, DF, DL, DB, FR, FL, BL, BR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [DFR, UFL, ULB, URF, DRB, DLF, DBL, UBR], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [FR, UF, UL, UB, BR, DF, DL, DB, DR, FL, BL, UR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [UFL, DLF, ULB, UBR, URF, DFR, DBL, DRB], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [UR, FL, UL, UB, DR, FR, DL, DB, UF, DF, BL, BR], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [URF, UFL, ULB, UBR, DLF, DBL, DRB, DFR], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [UR, UF, UL, UB, DF, DL, DB, DR, FR, FL, BL, BR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [URF, ULB, DBL, UBR, DFR, UFL, DLF, DRB], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [UR, UF, BL, UB, DR, DF, FL, DB, FR, UL, DL, BR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [URF, UFL, UBR, DRB, DFR, DLF, ULB, DBL], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [UR, UF, UL, BR, DR, DF, DL, BL, FR, FL, UB, DB], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

// Facelet layout: facelet n (1..9) of a face sits at index 9*face + n - 1,
// faces in U R F D L B order, rows read as seen from outside the cube.
const at = (face, n) => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET = [
  [at('U', 9), at('R', 1), at('F', 3)], [at('U', 7), at('F', 1), at('L', 3)],
  [at('U', 1), at('L', 1), at('B', 3)], [at('U', 3), at('B', 1), at('R', 3)],
  [at('D', 3), at('F', 9), at('R', 7)], [at('D', 1), at('L', 9), at('F', 7)],
  [at('D', 7), at('B', 9), at('L', 7)], [at('D', 9), at('R', 9), at('B', 7)],
];
const EDGE_FACELET = [
  [at('U', 6), at('R', 2)], [at('U', 8), at('F', 2)], [at('U', 4), at('L', 2)], [at('U', 2), at('B', 2)],
  [at('D', 6), at('R', 8)], [at('D', 2), at('F', 8)], [at('D', 4), at('L', 8)], [at('D', 8), at('B', 8)],
  [at('F', 6), at('R', 4)], [at('F', 4), at('L', 6)], [at('B', 6), at('L', 4)], [at('B', 4), at('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

/** A cube in cubie form: cp/co (8 corners), ep/eo (12 edges). */
export class Cube {
  constructor(o) {
    this.cp = o ? o.cp.slice() : [0, 1, 2, 3, 4, 5, 6, 7];
    this.co = o ? o.co.slice() : [0, 0, 0, 0, 0, 0, 0, 0];
    this.ep = o ? o.ep.slice() : [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
    this.eo = o ? o.eo.slice() : [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  }
  clone() { return new Cube(this); }
  applyQuarter(face) {
    const q = QUARTER_TURNS[face];
    const cp = new Array(8);
    const co = new Array(8);
    for (let to = 0; to < 8; to++) {
      const from = q.cp[to];
      cp[to] = this.cp[from];
      co[to] = (this.co[from] + q.co[to]) % 3;
    }
    const ep = new Array(12);
    const eo = new Array(12);
    for (let to = 0; to < 12; to++) {
      const from = q.ep[to];
      ep[to] = this.ep[from];
      eo[to] = (this.eo[from] + q.eo[to]) % 2;
    }
    this.cp = cp;
    this.co = co;
    this.ep = ep;
    this.eo = eo;
    return this;
  }
  /** Applies move m: face = m / 3, power = m % 3 (0 quarter, 1 half, 2 counter-quarter). */
  turn(m) {
    const face = (m / 3) | 0;
    for (let k = 0; k <= m % 3; k++) this.applyQuarter(face);
    return this;
  }
  apply(moves) { for (const m of moves) this.turn(m); return this; }
  isSolved() {
    for (let i = 0; i < 8; i++) if (this.cp[i] !== i || this.co[i] !== 0) return false;
    for (let i = 0; i < 12; i++) if (this.ep[i] !== i || this.eo[i] !== 0) return false;
    return true;
  }
  toFacelets() {
    const out = new Array(54);
    for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
    for (let i = 0; i < 8; i++) for (let n = 0; n < 3; n++) out[CORNER_FACELET[i][(n + this.co[i]) % 3]] = CORNER_COLOR[this.cp[i]][n];
    for (let i = 0; i < 12; i++) for (let n = 0; n < 2; n++) out[EDGE_FACELET[i][(n + this.eo[i]) % 2]] = EDGE_COLOR[this.ep[i]][n];
    return out.join('');
  }
  static fromFacelets(s) {
    if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
    for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
    const c = new Cube();
    const seenC = new Set();
    for (let i = 0; i < 8; i++) {
      let ori = 0;
      while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
      if (ori === 3) return null;
      const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
      const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
      const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
      if (j < 0 || seenC.has(j)) return null;
      seenC.add(j);
      c.cp[i] = j;
      c.co[i] = ori;
    }
    const seenE = new Set();
    for (let i = 0; i < 12; i++) {
      const a = s[EDGE_FACELET[i][0]];
      const b = s[EDGE_FACELET[i][1]];
      let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
      let o = 0;
      if (j < 0) {
        j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a);
        o = 1;
      }
      if (j < 0 || seenE.has(j)) return null;
      seenE.add(j);
      c.ep[i] = j;
      c.eo[i] = o;
    }
    if (c.toFacelets() !== s) return null;
    return c;
  }
}

export const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];
export function parseMoves(text) {
  const out = [];
  for (const tok of text.split(/\s+/)) {
    if (tok === '') continue;
    const m = /^([URFDLB])([2']?)$/.exec(tok);
    if (m === null) return null;
    out.push(FACES.indexOf(m[1]) * 3 + (m[2] === '' ? 0 : m[2] === '2' ? 1 : 2));
  }
  return out;
}

// ---------------------------------------------------------------- combinatorics

function Cnk(n, k) {
  if (n < k || k < 0) return 0;
  if (k > n / 2) k = n - k;
  let s = 1;
  for (let i = n, j = 1; i !== n - k; i--, j++) { s *= i; s /= j; }
  return s;
}
function factorial(n) { let r = 1; for (let i = 2; i <= n; i++) r *= i; return r; }

// The coordinate of the cubies start..end (k of them) inside a permutation
// `perm` of n slots: a combination rank (colex) times k! plus a Lehmer
// code. `fromEnd` counts the combination from the far end of the slots, so
// the cubies sitting in the last k slots rank 0 instead of last: that is
// the encoding the middle-slice edges need, since solved they sit in slots
// 8..11 and the pruning tables take 0 for solved. permSet is its inverse;
// cubies outside start..end read as -1.
function permGet(perm, start, end, n, fromEnd = false) {
  const k = end - start + 1;
  const pos = [];
  const val = [];
  for (let p = 0; p < n; p++) {
    if (perm[p] >= start && perm[p] <= end) { pos.push(p); val.push(perm[p]); }
  }
  if (pos.length !== k) throw new Error('permGet: cubies missing');
  let comb = 0;
  for (let i = 0; i < k; i++) {
    const x = fromEnd ? n - 1 - pos[k - 1 - i] : pos[i];
    comb += Cnk(x, i + 1);
  }
  const norm = val.map((v) => v - start);
  const used = new Array(k).fill(false);
  let pr = 0;
  for (let i = 0; i < k; i++) {
    let c = 0;
    for (let v = 0; v < norm[i]; v++) if (!used[v]) c++;
    pr += c * factorial(k - 1 - i);
    used[norm[i]] = true;
  }
  return comb * factorial(k) + pr;
}
function permSet(perm, start, end, n, index, fromEnd = false) {
  const k = end - start + 1;
  const kf = factorial(k);
  const pr = index % kf;
  let comb = (index / kf) | 0;
  const avail = Array.from({ length: k }, (_, i) => i);
  const norm = new Array(k);
  let r = pr;
  for (let i = 0; i < k; i++) {
    const f = factorial(k - 1 - i);
    const d = (r / f) | 0;
    r = r % f;
    norm[i] = avail.splice(d, 1)[0];
  }
  // Unrank the combination: the largest positions first, colex order.
  const pos = new Array(k);
  let rem = comb;
  let hi = n - 1;
  for (let i = k - 1; i >= 0; i--) {
    let c = hi;
    while (c >= 0 && Cnk(c, i + 1) > rem) c--;
    if (c < 0) throw new Error('permSet: index out of range');
    pos[i] = c;
    rem -= Cnk(c, i + 1);
    hi = c - 1;
  }
  if (rem !== 0) throw new Error('permSet: index out of range');
  // From the end, the combination was counted on the mirrored slots
  // (n-1-p), so mirror the positions back into a fresh array.
  if (fromEnd) {
    const mirrored = new Array(k);
    for (let i = 0; i < k; i++) mirrored[i] = n - 1 - pos[k - 1 - i];
    for (let i = 0; i < k; i++) pos[i] = mirrored[i];
  }
  for (let p = 0; p < n; p++) perm[p] = -1;
  for (let i = 0; i < k; i++) perm[pos[i]] = start + norm[i];
  return perm;
}

const twistGet = (cube) => {
  let v = 0;
  for (let i = 0; i <= 6; i++) v = 3 * v + cube.co[i];
  return v;
};
const twistSet = (cube, twist) => {
  let parity = 0;
  for (let i = 6; i >= 0; i--) {
    const ori = twist % 3;
    twist = (twist / 3) | 0;
    cube.co[i] = ori;
    parity += ori;
  }
  cube.co[7] = (3 - (parity % 3)) % 3;
  return cube;
};
const flipGet = (cube) => {
  let v = 0;
  for (let i = 0; i <= 10; i++) v = 2 * v + cube.eo[i];
  return v;
};
const flipSet = (cube, flip) => {
  let parity = 0;
  for (let i = 10; i >= 0; i--) {
    const ori = flip % 2;
    flip = (flip / 2) | 0;
    cube.eo[i] = ori;
    parity += ori;
  }
  cube.eo[11] = (2 - (parity % 2)) % 2;
  return cube;
};
const cornerParity = (cube) => {
  let s = 0;
  for (let i = 7; i >= 1; i--) for (let j = i - 1; j >= 0; j--) if (cube.cp[j] > cube.cp[i]) s++;
  return s % 2;
};

// ---------------------------------------------------------------- sizes

const N_TWIST = 2187; // 3^7 corner orientations
const N_FLIP = 2048; // 2^11 edge orientations
const N_SLICE = 495; // C(12,4): which edge slots hold the middle-slice edges
const N_MID = 24; // 4!: the order of those edges inside the slice
const N_CORN = 20160; // C(8,6)*6!: where the 6 U/D corners sit, in which order
const N_EDGE = 20160; // C(12,6)*6!: where the 6 U/D edges sit, in which order
const N_FRTOBR = 11880; // C(12,4)*4!: the middle-slice edges, slots and order

/** Phase 2's moves: U, U2, U', R2, F2, D, D2, D', L2, B2. */
const MOVES2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
const IN_MOVES2 = new Uint8Array(18);
for (const m of MOVES2) IN_MOVES2[m] = 1;

/** Moves allowed after a move of face f: never the same face twice, and of
 * an opposite pair only the first order (U before D, R before L, F before
 * B), since the two orders reach the same cube. `last` 6 means no move yet. */
function allowedAfter(last, moves) {
  const out = [];
  for (const m of moves) {
    const face = (m / 3) | 0;
    if (last === 6 || (face !== last && face !== last - 3)) out.push(m);
  }
  return Int8Array.from(out);
}
const ALL_MOVES = Array.from({ length: 18 }, (_, m) => m);
const NEXT1 = Array.from({ length: 7 }, (_, last) => allowedAfter(last, ALL_MOVES));
const NEXT2 = Array.from({ length: 7 }, (_, last) => allowedAfter(last, MOVES2));

const T = {};

// A move table for one coordinate: for every value, the value after each of
// the 18 moves. `coord` is {size, corner, set, get}: set writes the
// coordinate into a fresh cube, get reads it back; cubies the coordinate
// does not track stay -1 and ride along. A quarter turn is applied
// repeatedly for the half and counter-quarter powers.
function buildMoveTable(coord) {
  const table = new Int32Array(coord.size * 18);
  const cube = new Cube();
  for (let i = 0; i < coord.size; i++) {
    coord.set(cube, i);
    for (let face = 0; face < 6; face++) {
      for (let power = 0; power < 3; power++) {
        cube.applyQuarter(face);
        table[i * 18 + face * 3 + power] = coord.get(cube);
      }
      // One more quarter turn brings the cube back to where the coordinate
      // was set, ready for the next face.
      cube.applyQuarter(face);
    }
  }
  return table;
}

// ---------------------------------------------------------------- pruning tables

// A pruning table: for every value of a combined coordinate, the fewest
// moves to the solved value, over `moves`. Built by breadth-first search
// from 0 with an explicit queue, so the work is one pass over the table
// instead of a scan per depth: that is what makes the big twist/flip
// table (4.48M entries) affordable. `next(i, m)` is the coordinate after
// move m. Unreachable values stay 255; every value here is reachable.
function bfsTable(size, moves, next) {
  const table = new Uint8Array(size).fill(255);
  table[0] = 0;
  const queue = new Int32Array(size);
  let head = 0;
  let tail = 0;
  queue[tail++] = 0;
  while (head < tail) {
    const i = queue[head++];
    const d = table[i] + 1;
    for (let k = 0; k < moves.length; k++) {
      const j = next(i, moves[k]);
      if (table[j] === 255) {
        table[j] = d;
        queue[tail++] = j;
      }
    }
  }
  return table;
}

/** Builds every table once. */
export function initTables() {
  if (T.ready) return;
  // Move tables: where each coordinate goes under each of the 18 moves.
  T.twist = buildMoveTable({ size: N_TWIST, set: (c, v) => twistSet(c, v), get: twistGet });
  T.flip = buildMoveTable({ size: N_FLIP, set: (c, v) => flipSet(c, v), get: flipGet });
  T.frtobr = buildMoveTable({ size: N_FRTOBR, set: (c, v) => permSet(c.ep, 8, 11, 12, v, true), get: (c) => permGet(c.ep, 8, 11, 12, true) });
  T.corn = buildMoveTable({ size: N_CORN, set: (c, v) => permSet(c.cp, 0, 5, 8, v), get: (c) => permGet(c.cp, 0, 5, 8) });
  T.edge = buildMoveTable({ size: N_EDGE, set: (c, v) => permSet(c.ep, 0, 5, 12, v), get: (c) => permGet(c.ep, 0, 5, 12) });
  // The slice after a move depends only on the slice, not on the order of
  // the middle edges, so a slice table falls out of the FRtoBR table: the
  // FRtoBR value of (slice s, mid 0) is s * 24, and its slice half is s.
  T.slice = new Int32Array(N_SLICE * 18);
  for (let s = 0; s < N_SLICE; s++) {
    for (let m = 0; m < 18; m++) T.slice[s * 18 + m] = ((T.frtobr[s * N_MID * 18 + m] / N_MID) | 0);
  }
  const all = ALL_MOVES;
  // Phase 1: how far (slice, twist), (slice, flip) and (twist, flip) each
  // are from G1. The three together are the phase-1 heuristic: the first
  // two see the slice, the third sees the two orientations against each
  // other, and the max of the three is far tighter than any two alone.
  T.sliceTwist = bfsTable(N_SLICE * N_TWIST, all, (i, m) => {
    const twist = i % N_TWIST;
    const slice = (i / N_TWIST) | 0;
    return T.slice[slice * 18 + m] * N_TWIST + T.twist[twist * 18 + m];
  });
  T.sliceFlip = bfsTable(N_SLICE * N_FLIP, all, (i, m) => {
    const flip = i % N_FLIP;
    const slice = (i / N_FLIP) | 0;
    return T.slice[slice * 18 + m] * N_FLIP + T.flip[flip * 18 + m];
  });
  T.twistFlip = bfsTable(N_TWIST * N_FLIP, all, (i, m) => {
    const flip = i % N_FLIP;
    const twist = (i / N_FLIP) | 0;
    return T.twist[twist * 18 + m] * N_FLIP + T.flip[flip * 18 + m];
  });
  // Phase 2: how far (corn, mid, parity) and (edge, mid, parity) each are
  // from solved, over the ten phase-2 moves. Inside G1 the slice is 0, so
  // a FRtoBR value is just its middle permutation, and the first 24 rows
  // of the FRtoBR move table are the mid move table. A half turn leaves
  // the corner parity alone; a quarter turn flips it.
  const parityAfter = (parity, m) => parity ^ ((m % 3 === 1) ? 0 : 1);
  T.sliceCorn = bfsTable(N_MID * N_CORN * 2, MOVES2, (i, m) => {
    const parity = i % 2;
    const mid = ((i / 2) | 0) % N_MID;
    const c = ((i / 2 / N_MID) | 0);
    return (T.corn[c * 18 + m] * N_MID + T.frtobr[mid * 18 + m]) * 2 + parityAfter(parity, m);
  });
  T.sliceEdge = bfsTable(N_MID * N_EDGE * 2, MOVES2, (i, m) => {
    const parity = i % 2;
    const mid = ((i / 2) | 0) % N_MID;
    const c = ((i / 2 / N_MID) | 0);
    return (T.edge[c * 18 + m] * N_MID + T.frtobr[mid * 18 + m]) * 2 + parityAfter(parity, m);
  });
  T.ready = true;
}

// ---------------------------------------------------------------- the search

/**
 * The shortest solution of `cube` the search finds, within `maxLength`
 * moves and `nodes` search nodes. Phase 1 by iterative deepening into G1;
 * for each phase-1 solution, phase 2 inside the moves left. It keeps
 * searching after a solution for shorter ones until the node budget is
 * spent, so the answer is the best it found, not the first. Deterministic:
 * it counts nodes, never the clock. {moves, nodes}; moves null when none
 * fits maxLength.
 *
 * `orderDepth`: in phase 1, down to this depth the moves are tried most
 * promising first (lowest phase-1 distance of the child state); deeper
 * than that they go in face order and the child works out its own
 * distance. Ordering near the top of the tree is where it pays: it is
 * what finds a good solution early, so the search tightens around it.
 */
export function solve(cube, { maxLength = 22, nodes = Infinity, orderDepth = 4 } = {}) {
  initTables();
  const flip0 = flipGet(cube);
  const twist0 = twistGet(cube);
  const frtobr0 = permGet(cube.ep, 8, 11, 12, true);
  const slice0 = (frtobr0 / N_MID) | 0;

  const path = new Int8Array(64);
  let best = null;
  let bestLen = maxLength + 1;
  let spent = 0;
  let stop = false;

  // Phase-1 distance: the max of the three tables. The slice tables see
  // the middle edges; the twist/flip table sees the two orientations
  // against each other. Phase-2 distance: the max of its two tables.
  const dist1 = (flip, twist, slice) =>
    Math.max(T.sliceFlip[slice * N_FLIP + flip], T.sliceTwist[slice * N_TWIST + twist], T.twistFlip[twist * N_FLIP + flip]);
  const dist2 = (edge, corn, mid, parity) =>
    Math.max(T.sliceEdge[(edge * N_MID + mid) * 2 + parity], T.sliceCorn[(corn * N_MID + mid) * 2 + parity]);

  // Scratch rows for the ordered phase-1 children, one row per depth, so
  // ordering allocates nothing while the search runs. The candidates live
  // in five parallel rows; ordIdx holds their order, so sorting moves one
  // byte per swap instead of five values.
  const ordM = new Int8Array(64 * 18);
  const ordF = new Int16Array(64 * 18);
  const ordT = new Int16Array(64 * 18);
  const ordS = new Int16Array(64 * 18);
  const ordH = new Int8Array(64 * 18);
  const ordIdx = new Int8Array(64 * 18);

  function phase2(depth, togo, edge, corn, mid, parity, last) {
    if (++spent > nodes) { stop = true; return false; }
    if (togo === 0) return dist2(edge, corn, mid, parity) === 0;
    if (dist2(edge, corn, mid, parity) > togo) return false;
    const next = NEXT2[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      if (phase2(depth + 1, togo - 1,
        T.edge[edge * 18 + m], T.corn[corn * 18 + m], T.frtobr[mid * 18 + m],
        parity ^ ((m % 3 === 1) ? 0 : 1), (m / 3) | 0)) return true;
      if (stop) return false;
    }
    return false;
  }

  // Replay the phase-1 path on the scrambled cube to reach the G1 state
  // it leaves, read the phase-2 coordinates off that state, and try
  // phase 2 in the moves left.
  function startPhase2(d1) {
    const c = cube.clone();
    for (let i = 0; i < d1; i++) c.turn(path[i]);
    const corn = permGet(c.cp, 0, 5, 8);
    const edge = permGet(c.ep, 0, 5, 12);
    const mid = permGet(c.ep, 8, 11, 12, true) % N_MID;
    const parity = cornerParity(c);
    const last = d1 === 0 ? 6 : (path[d1 - 1] / 3) | 0;
    const d2min = dist2(edge, corn, mid, parity);
    for (let d2 = d2min; d1 + d2 < bestLen; d2++) {
      if (phase2(d1, d2, edge, corn, mid, parity, last)) {
        best = Array.from(path.subarray(0, d1 + d2));
        bestLen = d1 + d2;
        return;
      }
      if (stop) return;
    }
  }

  function phase1(depth, togo, flip, twist, slice, h, last) {
    if (++spent > nodes) { stop = true; return; }
    if (h === null) h = dist1(flip, twist, slice);
    if (togo === 0) {
      // A phase-1 solution only counts if its last move is not itself a
      // phase-2 move: otherwise the same solution is found again with the
      // last move counted in phase 2.
      if (h === 0 && (depth === 0 || !IN_MOVES2[path[depth - 1]])) startPhase2(depth);
      return;
    }
    if (h > togo) return;
    const next = NEXT1[last];
    if (depth < orderDepth) {
      // Gather the children that can still reach G1 in the moves left,
      // with their distances, and try the closest first. The distance is
      // handed down, so the child never recomputes it.
      const base = depth * 18;
      let n = 0;
      for (let k = 0; k < next.length; k++) {
        const m = next[k];
        const f1 = T.flip[flip * 18 + m];
        const t1 = T.twist[twist * 18 + m];
        const s1 = T.slice[slice * 18 + m];
        const h1 = dist1(f1, t1, s1);
        if (h1 > togo - 1) continue;
        ordM[base + n] = m;
        ordF[base + n] = f1;
        ordT[base + n] = t1;
        ordS[base + n] = s1;
        ordH[base + n] = h1;
        n++;
      }
      // Insertion sort of the candidate indices by distance, ties by
      // move order (the row starts in move order, so the sort is stable).
      for (let i = 0; i < n; i++) ordIdx[base + i] = i;
      for (let i = 1; i < n; i++) {
        const idx = ordIdx[base + i];
        const mh = ordH[base + idx];
        let j = i - 1;
        while (j >= 0 && ordH[base + ordIdx[base + j]] > mh) {
          ordIdx[base + j + 1] = ordIdx[base + j];
          j--;
        }
        ordIdx[base + j + 1] = idx;
      }
      for (let j = 0; j < n; j++) {
        const k = ordIdx[base + j];
        const m = ordM[base + k];
        path[depth] = m;
        phase1(depth + 1, togo - 1, ordF[base + k], ordT[base + k], ordS[base + k], ordH[base + k], (m / 3) | 0);
        if (stop) return;
      }
      return;
    }
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      phase1(depth + 1, togo - 1,
        T.flip[flip * 18 + m], T.twist[twist * 18 + m], T.slice[slice * 18 + m], null, (m / 3) | 0);
      if (stop) return;
    }
  }

  const h0 = dist1(flip0, twist0, slice0);
  for (let d1 = 0; d1 < bestLen && !stop; d1++) phase1(0, d1, flip0, twist0, slice0, h0, 6);
  return { moves: best, nodes: Math.min(spent, nodes) };
}
