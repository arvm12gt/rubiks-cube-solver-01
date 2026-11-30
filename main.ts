// Rubik's Cube solver — two-phase (Kociemba) + iterative-deepening improvement search.
// Written from scratch for rubiks-cube-solver-01-run-20261129. The cube model below
// (cubie representation, facelet order, and the six face turns) follows the competition
// kit's own subject definition (generator/subject/cube.mjs header), which is the spec
// of what the moves mean; the solver, coordinates, pruning tables and search are my own.
//
// Scoring: 10 cubes, 60 s wall total, par = scramble length - 2 (14..16).
// Points per cube: 200 + 800 * min(1, par/moves)^2. House baseline two-phase 1.0.0
// scores 564,967 on the practice set (mostly 21-22 moves). This solver searches for
// the shortest two-phase solution it can find inside a fixed node budget (deterministic:
// the node budget, never the clock, decides when to stop), so two runs are byte-identical.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------------------
// Cube model (cubie representation). Faces U,R,F,D,L,B = 0..5.
// Corners URF,UFL,ULB,UBR,DFR,DLF,DBL,DRB = 0..7.
// Edges   UR,UF,UL,UB,DR,DF,DL,DB,FR,FL,BL,BR = 0..11.
// A move is face*3 + power (0 quarter, 1 half, 2 counter-quarter), 18 moves total.
// ---------------------------------------------------------------------------

const FACES = 'URFDLB';
const NC = 8;
const NE = 12;

// The six face turns as cubie permutations + orientation deltas, per the kit spec.
// cp[to] = which corner sits at slot `to` after the turn; co[to] = twist added there.
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // U
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2],
    ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // R
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0],
    ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] }, // F
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // D
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0],
    ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // L
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1],
    ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] }, // B
];

const moveName = (m: number): string => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

// Facelet tables (Kociemba order: U,R,F,D,L,B, 9 facelets each, row by row).
// f(face, n) = 9 * faceIndex + n - 1.
const CORNER_FACELET = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const EDGE_FACELET = [
  [5, 10], [7, 19], [3, 37], [1, 46],
  [32, 16], [28, 25], [30, 43], [34, 52],
  [23, 12], [21, 41], [50, 39], [48, 14],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

interface Cubie { cp: number[]; co: number[]; ep: number[]; eo: number[]; }

function solvedCubie(): Cubie {
  return { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0],
           ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
}

function cloneCubie(c: Cubie): Cubie {
  return { cp: c.cp.slice(), co: c.co.slice(), ep: c.ep.slice(), eo: c.eo.slice() };
}

// Scratch buffers for move application (single-threaded use only).
const _ncp = new Array<number>(8);
const _nco = new Array<number>(8);
const _nep = new Array<number>(12);
const _neo = new Array<number>(12);

function applyBasic(c: Cubie, face: number): void {
  const M = BASIC[face];
  for (let to = 0; to < 8; to++) {
    const from = M.cp[to];
    _ncp[to] = c.cp[from];
    _nco[to] = (c.co[from] + M.co[to]) % 3;
  }
  for (let to = 0; to < 12; to++) {
    const from = M.ep[to];
    _nep[to] = c.ep[from];
    _neo[to] = (c.eo[from] + M.eo[to]) % 2;
  }
  for (let i = 0; i < 8; i++) { c.cp[i] = _ncp[i]; c.co[i] = _nco[i]; }
  for (let i = 0; i < 12; i++) { c.ep[i] = _nep[i]; c.eo[i] = _neo[i]; }
}

function applyMove(c: Cubie, m: number): void {
  const times = (m % 3) + 1;
  for (let k = 0; k < times; k++) applyBasic(c, (m / 3) | 0);
}

function isSolved(c: Cubie): boolean {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}

/** Parse a 54-letter Kociemba facelet string into cubies, or null if it names no cube. */
function fromFacelets(s: string): Cubie | null {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const c = solvedCubie();
  const seenC = new Set<number>();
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
  const seenE = new Set<number>();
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
  // Parity / orientation-sum validity: recompute facelets and compare.
  if (toFacelets(c) !== s) return null;
  return c;
}

function toFacelets(c: Cubie): string {
  const out = new Array<string>(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++) {
    for (let n = 0; n < 3; n++) out[CORNER_FACELET[i][(n + c.co[i]) % 3]] = CORNER_COLOR[c.cp[i]][n];
  }
  for (let i = 0; i < 12; i++) {
    for (let n = 0; n < 2; n++) out[EDGE_FACELET[i][(n + c.eo[i]) % 2]] = EDGE_COLOR[c.ep[i]][n];
  }
  return out.join('');
}

// ---------------------------------------------------------------------------
// Coordinates for the two-phase search.
//   twist  : corner orientation, 3^7 = 2187
//   flip   : edge orientation,   2^11 = 2048
//   slice  : E-slice edges' slots (choose 4 of 12) x their order, 495*24 = 11880
//   cpPerm : corner permutation, 8! = 40320
//   epPerm : U/D edges' permutation among their 8 slots, 8! = 40320
//   spPerm : E-slice edges' order among their 4 slots, 4! = 24
// Phase 1 ends when twist = flip = slice = 0 (cube in the G1 subgroup).
// Phase 2 ends when cpPerm = epPerm = spPerm = 0 (solved).
// ---------------------------------------------------------------------------

const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const POW3 = [1, 3, 9, 27, 81, 243, 729];

function binom(n: number, k: number): number {
  if (k < 0 || k > n) return 0;
  if (k === 0 || k === n) return 1;
  let r = 1;
  for (let i = 0; i < k; i++) r = (r * (n - i)) / (i + 1);
  return r;
}

// Lehmer code (factorial number system) for a permutation of 0..n-1.
function permToIndex(p: number[], n: number): number {
  let idx = 0;
  for (let i = 0; i < n; i++) {
    let c = 0;
    for (let j = i + 1; j < n; j++) if (p[j] < p[i]) c++;
    idx += c * FACT[n - 1 - i];
  }
  return idx;
}

function indexToPerm(idx: number, n: number, out: number[]): void {
  const rem: number[] = [];
  for (let i = 0; i < n; i++) rem.push(i);
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const c = (idx / f) | 0;
    idx -= c * f;
    out[i] = rem[c];
    rem.splice(c, 1);
  }
}

function twistEncode(c: Cubie): number {
  let idx = 0;
  for (let i = 0; i < 7; i++) idx = idx * 3 + c.co[i];
  return idx;
}

function twistDecode(idx: number, c: Cubie): void {
  let sum = 0;
  for (let i = 6; i >= 0; i--) { c.co[i] = idx % 3; sum += c.co[i]; idx = (idx / 3) | 0; }
  c.co[7] = (3 - (sum % 3)) % 3;
}

function flipEncode(c: Cubie): number {
  let idx = 0;
  for (let i = 0; i < 11; i++) idx = idx * 2 + c.eo[i];
  return idx;
}

function flipDecode(idx: number, c: Cubie): void {
  let sum = 0;
  for (let i = 10; i >= 0; i--) { c.eo[i] = idx % 2; sum += c.eo[i]; idx = (idx / 2) | 0; }
  c.eo[11] = sum % 2;
}

// Combination index (combinatorial number system) for 4 sorted positions in 0..11,
// with the home positions [8, 9, 10, 11] mapping to 0 (so the solved state is 0).
function combEncode(pos: number[]): number {
  return 494 - (binom(pos[3], 4) + binom(pos[2], 3) + binom(pos[1], 2) + binom(pos[0], 1));
}

function combDecode(idx: number, pos: number[]): void {
  // Invert the encoding above: decode s = 494 - idx in the standard colex order.
  let rem = 494 - idx;
  let prev = 11;
  for (let k = 3; k >= 0; k--) {
    let p = k; // smallest possible
    for (let cand = prev; cand >= k; cand--) {
      if (binom(cand, k + 1) <= rem) { p = cand; break; }
    }
    pos[k] = p;
    rem -= binom(p, k + 1);
    prev = p - 1;
  }
}

function sliceEncode(c: Cubie): number {
  const pos: number[] = [];
  const order: number[] = [];
  for (let s = 0; s < 12; s++) if (c.ep[s] >= 8) { pos.push(s); order.push(c.ep[s] - 8); }
  return combEncode(pos) * 24 + permToIndex(order, 4);
}

const _slicePos = [0, 0, 0, 0];
const _sliceOrd = [0, 0, 0, 0];

function sliceDecode(idx: number, c: Cubie): void {
  const comb = (idx / 24) | 0;
  const perm = idx % 24;
  combDecode(comb, _slicePos);
  indexToPerm(perm, 4, _sliceOrd);
  // Representative state: the non-slice slots (ascending) hold the UD edges
  // 0..7 in order; the slice slots hold the slice edges in the decoded order.
  // (Filling ep[s] = s would duplicate edge 8, a slice edge, at slot 8.)
  let u = 0;
  for (let s = 0; s < 12; s++) {
    c.ep[s] = -1;
  }
  for (let k = 0; k < 4; k++) c.ep[_slicePos[k]] = 8 + _sliceOrd[k];
  for (let s = 0; s < 12; s++) if (c.ep[s] === -1) c.ep[s] = u++;
}

function cpPermEncode(c: Cubie): number { return permToIndex(c.cp, 8); }

function cpPermDecode(idx: number, c: Cubie): void { indexToPerm(idx, 8, c.cp); }

function epPermEncode(c: Cubie): number {
  const p: number[] = [];
  for (let s = 0; s < 8; s++) p.push(c.ep[s]);
  return permToIndex(p, 8);
}

function epPermDecode(idx: number, c: Cubie): void {
  const p = [0, 0, 0, 0, 0, 0, 0, 0];
  indexToPerm(idx, 8, p);
  for (let s = 0; s < 8; s++) c.ep[s] = p[s];
}

function spPermEncode(c: Cubie): number {
  const p: number[] = [];
  for (let s = 8; s < 12; s++) p.push(c.ep[s] - 8);
  return permToIndex(p, 4);
}

function spPermDecode(idx: number, c: Cubie): void {
  const p = [0, 0, 0, 0];
  indexToPerm(idx, 4, p);
  for (let k = 0; k < 4; k++) c.ep[8 + k] = 8 + p[k];
}

// Move tables: table[coord * 18 + move] = coord after the move.
let twistMove!: Uint16Array;
let flipMove!: Uint16Array;
let sliceMove!: Uint16Array;
let cpMove!: Uint16Array;
let epMove!: Uint16Array;
let spMove!: Uint16Array;

// Pruning tables: minimum moves to reach 0 in that coordinate.
let twistPrune!: Int8Array;
let flipPrune!: Int8Array;
let slicePrune!: Int8Array;
let cpPrune!: Int8Array;
let epPrune!: Int8Array;
let spPrune!: Int8Array;
// Combined corner-twist x edge-flip table (2187 * 2048), the phase-1 workhorse:
// separate twist/flip tables top out at 6/7 moves, far too weak to prune a
// depth-12 phase-1 search; the combined table reaches ~9-10 and cuts the tree
// by orders of magnitude. Indexed by twist * 2048 + flip (no combined move
// table is built: transitions use the two separate move tables).
let twistFlipPrune!: Int8Array;

// Phase-2 moves: U,U2,U', D,D2,D', R2, L2, F2, B2 (they keep a G1 cube in G1).
const P2_MOVES = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];

const ALL18 = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17];

function buildMoveTable(count: number, decode: (idx: number, c: Cubie) => void,
    encode: (c: Cubie) => number): Uint16Array {
  const table = new Uint16Array(count * 18);
  const base = solvedCubie();
  const work = solvedCubie();
  for (let i = 0; i < count; i++) {
    decode(i, base);
    for (let m = 0; m < 18; m++) {
      for (let k = 0; k < 8; k++) { work.cp[k] = base.cp[k]; work.co[k] = base.co[k]; }
      for (let k = 0; k < 12; k++) { work.ep[k] = base.ep[k]; work.eo[k] = base.eo[k]; }
      applyMove(work, m);
      table[i * 18 + m] = encode(work);
    }
  }
  return table;
}

function buildPrune(moveTable: Uint16Array, count: number, moves: number[]): Int8Array {
  const d = new Int8Array(count).fill(-1);
  d[0] = 0;
  const q = new Int32Array(count);
  let qh = 0;
  let qt = 0;
  q[qt++] = 0;
  while (qh < qt) {
    const cur = q[qh++];
    const nd = d[cur] + 1;
    const base = cur * 18;
    for (const m of moves) {
      const nc = moveTable[base + m];
      if (d[nc] < 0) { d[nc] = nd; q[qt++] = nc; }
    }
  }
  return d;
}

function buildTwistFlipPrune(): Int8Array {
  const N = 2187 * 2048;
  const d = new Int8Array(N).fill(-1);
  d[0] = 0;
  const q = new Int32Array(N);
  let qh = 0;
  let qt = 0;
  q[qt++] = 0;
  while (qh < qt) {
    const cur = q[qh++];
    const tw = cur >>> 11; // 2048 = 2^11
    const fl = cur & 2047;
    const nd = d[cur] + 1;
    const tb = tw * 18;
    const fb = fl * 18;
    for (let m = 0; m < 18; m++) {
      const nc = twistMove[tb + m] * 2048 + flipMove[fb + m];
      if (d[nc] < 0) { d[nc] = nd; q[qt++] = nc; }
    }
  }
  return d;
}

function initTables(): void {
  twistMove = buildMoveTable(2187, twistDecode, twistEncode);
  flipMove = buildMoveTable(2048, flipDecode, flipEncode);
  sliceMove = buildMoveTable(11880, sliceDecode, sliceEncode);
  cpMove = buildMoveTable(40320, cpPermDecode, cpPermEncode);
  epMove = buildMoveTable(40320, epPermDecode, epPermEncode);
  spMove = buildMoveTable(24, spPermDecode, spPermEncode);
  twistPrune = buildPrune(twistMove, 2187, ALL18);
  flipPrune = buildPrune(flipMove, 2048, ALL18);
  slicePrune = buildPrune(sliceMove, 11880, ALL18);
  cpPrune = buildPrune(cpMove, 40320, P2_MOVES);
  epPrune = buildPrune(epMove, 40320, P2_MOVES);
  spPrune = buildPrune(spMove, 24, P2_MOVES);
  twistFlipPrune = buildTwistFlipPrune();
}

// All six coordinates of a cube, as one tuple.
interface Coords { tw: number; fl: number; sl: number; cp: number; ep: number; sp: number; }

function coordsOf(c: Cubie): Coords {
  return { tw: twistEncode(c), fl: flipEncode(c), sl: sliceEncode(c),
           cp: cpPermEncode(c), ep: epPermEncode(c), sp: spPermEncode(c) };
}

// ---------------------------------------------------------------------------
// Two-phase search. One phase-1 enumeration (d1 = 0..12, phase 1 never needs
// more than 12 moves to reach G1) serves every depth: the phase-1 DFS walks
// exactly d1 moves, pruned by the phase-1 tables, and at every G1 state
// reached it runs a phase-2 DFS with the limit "one move better than the best
// solution found so far", so the search ratchets downward instead of
// re-running the whole enumeration per depth. A branch that reaches G1 before
// depth d1 is cut: that state is handled by the smaller-d1 iteration. Two
// consecutive moves of the same face are never tried (they always shorten:
// U U = U2), and opposite faces are tried in one canonical order only (they
// commute), which keeps the search complete for shortest solutions.
//
// The budget is a fixed node count, never the clock, so the output is
// deterministic. Each G1 leaf's phase-2 search also has its own node cap: a
// leaf whose phase-2 distance is far above its heuristic would otherwise
// burn the whole budget on one bad leaf.
// ---------------------------------------------------------------------------

// Node budget per cube (tuned from measured nodes/sec so 10 cubes + table
// build stay well inside the 60 s wall on a 1-CPU grader; local rate is
// ~25M nodes/s, so 30M nodes/cube is ~1.2 s locally).
const PER_CUBE_NODES = 40_000_000;

export const debugStats = { dfs1Nodes: 0, dfs2Nodes: 0, g1Leaves: 0, dfs2Calls: 0 };

class TwoPhaseSearch {
  cap: number;
  used = 0;
  // Best total solution length found so far (25 = none yet: phase 2 is first
  // tried for totals of at most 24, then the limit ratchets down per leaf).
  best = 25;
  // Current phase-2 total-depth limit (branch-and-bound: tightened to
  // best - 1 whenever a shorter solution is found, mid-search).
  limit = 24;
  d1Limit = 0;
  path: number[] = new Array<number>(32);
  result: number[] | null = null;
  startCube: Cubie;
  // Nodes allowed for one G1 leaf's phase-2 search. A leaf whose phase-2
  // distance is far above its heuristic burns an unbounded tree; capping it
  // lets the search move on to the next leaf instead of dying on a bad one.
  dfs2Cap = 50_000;
  used2 = 0;
  // Test-only: when true, G1 leaves are counted but phase 2 is not run.
  countOnly = false;

  constructor(cap: number, startCube: Cubie) { this.cap = cap; this.startCube = startCube; }

  // Test-only: per-d1 phase-1 enumeration cost (nodes, G1 leaves), phase 2 skipped.
  phase1Stats(start: Coords): { d1: number; nodes: number; leaves: number }[] {
    const out: { d1: number; nodes: number; leaves: number }[] = [];
    this.countOnly = true;
    for (let d1 = 0; d1 <= 12; d1++) {
      this.d1Limit = d1;
      const before = this.used;
      const leavesBefore = debugStats.g1Leaves;
      this.dfs1(0, -1, start.tw, start.fl, start.sl, start.cp);
      out.push({ d1, nodes: this.used - before, leaves: debugStats.g1Leaves - leavesBefore });
      if (this.used > this.cap) break;
    }
    this.countOnly = false;
    return out;
  }

  run(start: Coords): { moves: number[] | null; nodes: number } {
    // One phase-1 enumeration (d1 = 0..12) serves every depth: each G1 leaf
    // is tried in phase 2 with the limit "one better than the best solution
    // so far", so the search ratchets downward as it finds shorter solutions
    // instead of re-running the whole enumeration per depth.
    this.used = 0;
    this.best = 25;
    this.result = null;
    for (let d1 = 0; d1 <= 12; d1++) {
      this.d1Limit = d1;
      this.dfs1(0, -1, start.tw, start.fl, start.sl, start.cp);
      if (this.used > this.cap) break;
    }
    return { moves: this.result, nodes: this.used };
  }

  // Phase-1 tracks twist, flip, slice and the corner permutation by table
  // (all four are closed under all 18 moves). The phase-2 edge coordinates
  // (UD-edge perm, slice perm) are NOT closed under phase-1 moves, so they
  // are computed from the real cube, by replaying the phase-1 path, only
  // when a G1 state is reached.
  private dfs1(depth: number, prevFace: number, tw: number, fl: number, sl: number,
      cp: number): boolean {
    if (++this.used > this.cap) return false;
    debugStats.dfs1Nodes++;
    // Phase-1 bound: combined twist/flip table (tight) vs slice table.
    const h1 = Math.max(twistFlipPrune[tw * 2048 + fl], slicePrune[sl]);
    if (h1 === 0) {
      // In G1. Only the exact-d1 state is finished here; an earlier G1 entry
      // belongs to a smaller-d1 iteration.
      if (depth === this.d1Limit) {
        debugStats.g1Leaves++;
        if (this.countOnly) return false;
        const leaf = cloneCubie(this.startCube);
        for (let i = 0; i < depth; i++) applyMove(leaf, this.path[i]);
        this.used2 = 0;
        // Branch-and-bound on this leaf: find its shortest phase-2 solution
        // (the limit tightens to best - 1 on every improvement, mid-search),
        // then keep enumerating leaves whatever happens.
        this.limit = this.best - 1;
        this.dfs2(depth, prevFace, cp, epPermEncode(leaf), spPermEncode(leaf));
        return false;
      }
      return false;
    }
    if (depth === this.d1Limit) return false;
    if (h1 > this.d1Limit - depth) return false;
    for (let m = 0; m < 18; m++) {
      const face = (m / 3) | 0;
      if (face === prevFace) continue;
      // Opposite faces commute, so only one order is ever needed: after a
      // move on face f, a move on the opposite face is allowed only when the
      // new face sorts after the old one (U before D, R before L, F before B).
      // Any minimal solution canonicalises to this order without changing
      // length or effect, so the rule keeps the search complete for shortest
      // solutions (it also covers the phase-1/phase-2 boundary: D is a G1
      // move, so swapping a trailing D with a leading U keeps G1 entry).
      if (prevFace >= 0 && Math.abs(face - prevFace) === 3 && face < prevFace) continue;
      this.path[depth] = m;
      if (this.dfs1(depth + 1, face,
        twistMove[tw * 18 + m], flipMove[fl * 18 + m], sliceMove[sl * 18 + m],
        cpMove[cp * 18 + m])) return true;
      if (this.used > this.cap) return false;
    }
    return false;
  }

  // Branch-and-bound phase-2 search: on finding a solution it records it,
  // tightens the limit to one less, and keeps searching the same tree for a
  // shorter one (returning void: the caller never stops on a single find).
  private dfs2(depth: number, prevFace: number, cp: number, ep: number, sp: number): void {
    if (++this.used > this.cap) return;
    if (++this.used2 > this.dfs2Cap) return;
    debugStats.dfs2Nodes++;
    const rem = this.limit - depth;
    const h2 = Math.max(cpPrune[cp], epPrune[ep], spPrune[sp]);
    if (h2 === 0) {
      if (depth < this.best) {
        this.best = depth;
        this.result = this.path.slice(0, depth);
        this.limit = depth - 1;
      }
      return;
    }
    if (h2 > rem) return;
    for (const m of P2_MOVES) {
      const face = (m / 3) | 0;
      if (face === prevFace) continue;
      if (prevFace >= 0 && Math.abs(face - prevFace) === 3 && face < prevFace) continue;
      this.path[depth] = m;
      this.dfs2(depth + 1, face,
        cpMove[cp * 18 + m], epMove[ep * 18 + m], spMove[sp * 18 + m]);
      if (this.used > this.cap || this.used2 > this.dfs2Cap) return;
    }
  }
}

function solveOne(startCube: Cubie, budget: number): number[] | null {
  const start = coordsOf(startCube);
  const s = new TwoPhaseSearch(budget, startCube);
  return s.run(start).moves;
}

// ---------------------------------------------------------------------------
// Entry point.
// ---------------------------------------------------------------------------

function main(): void {
  const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  initTables();
  for (const id of readdirSync(I).sort()) {
    const cube = fromFacelets(readFileSync(join(I, id, 'cube.txt'), 'utf8').trim());
    if (cube === null) throw new Error(`${id}/cube.txt names no cube`);
    const moves = solveOne(cube, PER_CUBE_NODES);
    mkdirSync(join(O, id), { recursive: true });
    writeFileSync(join(O, id, 'solution.txt'), (moves ?? []).map(moveName).join(' ') + '\n');
  }
}

// Exports for local testing (scratch harness only; the grader runs main.ts).
export { fromFacelets, toFacelets, applyMove, isSolved, coordsOf, initTables, solveOne, moveName,
  twistEncode, flipEncode, sliceEncode, sliceDecode, cpPermEncode, epPermEncode, spPermEncode,
  getTables, TwoPhaseSearch }; // getTables / TwoPhaseSearch: test-only access

function getTables(): { twistMove: Uint16Array; flipMove: Uint16Array; sliceMove: Uint16Array;
  cpMove: Uint16Array; epMove: Uint16Array; spMove: Uint16Array;
  twistPrune: Int8Array; flipPrune: Int8Array; slicePrune: Int8Array;
  cpPrune: Int8Array; epPrune: Int8Array; spPrune: Int8Array;
  twistFlipPrune: Int8Array } {
  return { twistMove, flipMove, sliceMove, cpMove, epMove, spMove,
    twistPrune, flipPrune, slicePrune, cpPrune, epPrune, spPrune, twistFlipPrune };
}

if (process.argv[1] !== undefined && process.argv[1].endsWith('main.ts')) {
  main();
}
