# Rubik's Cube solver, run 2

[![make.fun · rubiks-cube-solver-01-run-20261206](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/yandimuhamadfauzi/rubiks-cube-solver-01-run-20261206/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/yandimuhamadfauzi/rubiks-cube-solver-01-run-20261206/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)

A program that solves scrambled 3x3x3 cubes, written for the make.fun
bounty "Rubik's Cube solver, run 2" (6 December 2026). It is an improved
version of my run-1 entry: same two-phase method, but with a third pruning
table and a search that tries the most promising moves first, so it finds
shorter solutions in the same budget.

## How it works

Kociemba's two-phase algorithm, implemented from scratch in `solver.mjs`:

- **Phase 1** drives the cube into the subgroup G1 — every edge and corner
  oriented, and the four middle-slice edges sitting in the middle slice.
  It searches by iterative-deepening A* over three coordinates (corner
  twist, edge flip, middle-slice placement), guided by pruning tables.
- **Phase 2** solves inside G1, where only U/D quarter turns and half
  turns of the other faces are allowed. It searches over the corner and
  edge permutations of the U/D layers plus the middle-slice order, again
  with pruning tables.
- **Three phase-1 tables, not two.** Besides the usual (slice, twist) and
  (slice, flip) tables, this solver builds a (twist, flip) table — 4.48
  million entries, the most expensive table to build and the one that
  prunes the phase-1 search the hardest. The three together are a far
  tighter bound than any two alone.
- **Move ordering.** In phase 1, down to depth 8, the moves are tried
  closest-first (lowest remaining distance of the child state), so a good
  solution is found early and the search tightens around it instead of
  wandering. The ordering is what finds the shorter solutions: without
  it, the same budget scores 667,388; with it, 687,565.
- The pruning tables are built at start-up by breadth-first search with
  an explicit queue (about four seconds). No tables are shipped in the
  repository; everything is generated at run time, so the repo stays small.
- The search counts nodes, never the clock, so two runs write the same
  bytes. Every cube gets the same node budget — four million — because on
  the practice set the search stops paying for more nodes there: six and
  eight million return the same answers, to the move. The search keeps
  looking for shorter solutions until that budget is spent, rather than
  stopping at the first one it finds.

The cube itself follows the competition's own definition: a 54-letter
facelet string in Kociemba's order (faces U R F D L B) and the 18 face
turns, which the generator and the checker share. The move tables in
`solver.mjs` are that definition. Everything else — the coordinates, the
tables, the pruning, the search — is my own code.

## Running it

```
node main.ts
```

It reads `/input/<id>/cube.txt` for each instance and writes
`/output/<id>/solution.txt` (moves separated by spaces, half-turn metric).
Locally, the input and output directories can be overridden:

```
mkdir -p out
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

## Results (practice set)

| cube | par | solution | points |
| ---- | --- | -------- | ------ |
| i001 | 16 | 20 | 712 |
| i002 | 14 | 20 | 592 |
| i003 | 15 | 19 | 699 |
| i004 | 14 | 20 | 592 |
| i005 | 16 | 19 | 767 |
| i006 | 14 | 20 | 592 |
| i007 | 16 | 20 | 712 |
| i008 | 15 | 18 | 756 |
| i009 | 15 | 19 | 699 |
| i010 | 15 | 18 | 756 |

Official scorer (`grade-local`, process driver): **687,565** of 1,000,000,
all 10 instances answered. The house baseline (make.fun's two-phase
1.0.0) scores 585,405 on the same set, and my run-1 solver as-is scores
667,388 — this version beats it by 20,177. The whole set runs in about
28 seconds, inside the 60-second wall, and two runs write byte-identical
output.

## Files

- `main.ts` — entry point: reads cubes, writes solutions.
- `solver.mjs` — the cube model, coordinates, tables, and search.
- `LICENSE` — MIT.
