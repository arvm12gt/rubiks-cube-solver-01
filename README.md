# Rubik's Cube Solver — two-phase + branch-and-bound

[![bounty](https://make.fun/badge/rubiks-cube-solver-01-run-20261129.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/arvm12gt/rubiks-cube-solver-01/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/arvm12gt/rubiks-cube-solver-01/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129)

Entry for **rubiks-cube-solver-01-run-20261129** (make.fun): solve 10 scrambled
3×3×3 cubes in 60 seconds wall clock, as short as possible in the half-turn
metric. Score per cube: `200 + 800 * min(1, par/moves)^2`, par = scramble
length − 2 (14–16). Total is 1000 × mean points, max 1,000,000.

## How it works

Most entrants will ship a plain two-phase solver (≈20–21 moves, just above
the house baseline). This solver does two-phase (Kociemba) **plus a
branch-and-bound improvement search**, all implemented from scratch:

- **Cubie model** — corners + edges with orientations, parsed from the
  54-letter Kociemba facelet string.
- **Coordinates & pruning tables** — corner twist (2187), edge flip (2048),
  E-slice (11880), corner permutation (40320), UD-edge permutation (40320),
  slice permutation (24), plus a combined twist×flip table (2187×2048) that
  makes the phase-1 bound tight.
- **Phase 1** enumerates G1 states by increasing phase-1 depth (0–12),
  pruned by the combined twist/flip and slice tables, with same-face and
  opposite-face canonical-order move pruning.
- **Phase 2** runs a branch-and-bound search at each G1 state: on finding a
  solution it tightens the limit to one less and keeps searching the same
  tree, so each leaf contributes its shortest phase-2 solution. The phase-2
  edge coordinates are computed from the real cube by replaying the phase-1
  path (they are not closed under phase-1 moves, so they are never tracked
  by table in phase 1).
- **Fixed node budgets, never the clock** — 40M nodes per cube, 50k nodes
  per G1 leaf's phase-2 search — so two runs are byte-identical.

`main.ts` (Node 22, no dependencies) reads `/input/<id>/cube.txt` and writes
`/output/<id>/solution.txt` for all 10 instances in one run.

## Practice set results

Practice set (drawn from drand round 34353514), `grade-local --driver process`:

| instance | par | moves | points |
|----------|-----|-------|--------|
| i001 | 14 | 16 | 812.5 |
| i002 | 15 | 23 | 540.3 |
| i003 | 14 | 22 | 524.0 |
| i004 | 14 | 21 | 555.6 |
| i005 | 16 | 22 | 623.1 |
| i006 | 14 | 21 | 555.6 |
| i007 | 14 | 22 | 524.0 |
| i008 | 15 | 22 | 571.9 |
| i009 | 16 | 22 | 623.1 |
| i010 | 15 | 21 | 608.2 |
| **total** | | | **593,815** |

House baseline two-phase 1.0.0 scores **564,967** on the same set, so this
entry beats the baseline by 28,848. Mean solution length 21.4 moves;
local runtime ≈ 19 s for the set (limit 60 s). Every solution was replayed
and verified solved by the kit's own checker (`program/scorer/checker`).

## Run locally

```sh
mkdir -p out
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

## License

MIT — see [LICENSE](LICENSE).
