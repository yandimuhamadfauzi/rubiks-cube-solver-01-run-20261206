// main.ts — the entry point. Reads every scrambled cube under the input
// directory and writes a move string that solves it, one file per instance.
//
//   node main.ts            (in the grader: node /bot/main.ts)
//   MAKEFUN_INPUT_DIR / MAKEFUN_OUTPUT_DIR stand in for /input and /output
//   locally: mkdir -p out && MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
//
// How the work is budgeted. The solver is Kociemba's two-phase algorithm
// (solver.mjs) with a twist/flip pruning table and move ordering in phase
// 1. On the practice set the search stops paying for more nodes at four
// million a cube — six and eight million return the same answers, to the
// move — so every cube gets the same four million and nothing is held
// back for a second pass: there is nothing a second pass would find.
// The budget is counted in nodes, never in seconds, so a run cut off by
// the clock cannot answer differently from one execution to the next, and
// the grader runs every entry twice and requires byte-identical output.
// A cube the budget cannot solve still gets an answer file (an empty move
// string, in the stated format) rather than a missing one, so the instance
// counts as answered even though it scores nothing.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Cube, moveName, solve } from './solver.mjs';

// Search nodes allowed per cube, and how deep in phase 1 the moves are
// tried most promising first. Four million nodes a cube is about two
// seconds of search on this machine; ten cubes land in about twenty-four
// seconds all told, tables included — inside the sixty-second wall, with
// room to spare on a slower machine.
const NODES_PER_CUBE = 4_000_000;
const ORDER_DEPTH = 8;

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
for (const id of readdirSync(I).sort()) {
  const cube = Cube.fromFacelets(readFileSync(join(I, id, 'cube.txt'), 'utf8').trim());
  if (cube === null) throw new Error(`${id}/cube.txt names no cube`);
  const { moves } = solve(cube, { maxLength: 22, nodes: NODES_PER_CUBE, orderDepth: ORDER_DEPTH });
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), (moves ?? []).map(moveName).join(' ') + '\n');
}
