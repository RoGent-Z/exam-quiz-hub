import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const corePath = path.resolve(__dirname, '..', 'public', 'shared', 'quiz-core.js');
const ctx = { globalThis: {} };
ctx.window = ctx.globalThis;
vm.runInNewContext(fs.readFileSync(corePath, 'utf8'), ctx, { filename: 'quiz-core.js' });
const Core = ctx.globalThis.QuizCore;

function makeMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}

test('single, judge, and multi-choice (including ABCDE) grading rules', () => {
  const single = { id: '1', type: 'single', answer: 'B' };
  assert.equal(Core.gradeQuestion(single, 'b').isCorrect, true);
  assert.equal(Core.gradeQuestion(single, 'A').isCorrect, false);

  const judge = { id: '2', type: 'judge', answer: 'A' };
  assert.equal(Core.gradeQuestion(judge, 'A').isCorrect, true);
  assert.equal(Core.gradeQuestion(judge, 'B').isCorrect, false);

  const multi = { id: '3', type: 'multi', answer: 'BCDE' };
  assert.equal(Core.gradeQuestion(multi, 'EDBC').isCorrect, true);
  assert.equal(Core.gradeQuestion(multi, ['e', 'b', 'd', 'c']).isCorrect, true);
  assert.equal(Core.gradeQuestion(multi, 'BCD').isCorrect, false);
  assert.equal(Core.gradeQuestion(multi, 'ABCDE').isCorrect, false);
  assert.equal(Core.gradeQuestion(multi, '').isCorrect, false);
});

test('exact probability rule: unpracticed=1p, first wrong=6p (once, highest priority), right*0.9, wrong*1.1 capped at 6p', () => {
  const storage = makeMemoryStorage();
  const s = Core.loadStore('maogai', storage);

  // Unpracticed -> 1p
  assert.equal(Core.computeQuestionWeight(null), 1);

  // Correct first: 1 -> 0.9 -> 0.81 (boost still NOT used!)
  Core.recordAnswer(s, 'q1', true, 100);
  assert.equal(s.stats.q1.weight, 0.9);
  assert.equal(s.stats.q1.wrongBoostUsed, false);

  Core.recordAnswer(s, 'q1', true, 200);
  assert.equal(s.stats.q1.weight, 0.81);
  assert.equal(s.stats.q1.wrongBoostUsed, false);

  // First-ever wrong overrides current weight and jumps to 6p (once per question, highest priority!)
  Core.recordAnswer(s, 'q1', false, 300);
  assert.equal(s.stats.q1.weight, 6);
  assert.equal(s.stats.q1.wrongBoostUsed, true);
  assert.deepEqual(Array.from(s.wrongIds), ['q1']);

  // Correct once after 6p: 6 * 0.9 = 5.4
  Core.recordAnswer(s, 'q1', true, 400);
  assert.equal(s.stats.q1.weight, 5.4);

  // Second wrong (boost already used!): 5.4 * 1.1 = 5.94 (NOT jumped back to 6 directly unless cap reached)
  Core.recordAnswer(s, 'q1', false, 500);
  assert.equal(s.stats.q1.weight, 5.94);

  // Third wrong: min(6, 5.94 * 1.1 = 6.534) = 6 (capped at 6p!)
  Core.recordAnswer(s, 'q1', false, 600);
  assert.equal(s.stats.q1.weight, 6);

  // Further correct lowers cleanly: 6 * 0.9 = 5.4 -> 4.86
  Core.recordAnswer(s, 'q1', true, 700);
  assert.equal(s.stats.q1.weight, 5.4);
  Core.recordAnswer(s, 'q1', true, 800);
  assert.equal(s.stats.q1.weight, 4.86);

  // Question wrong on very first attempt also jumps to 6p immediately
  Core.recordAnswer(s, 'q2', false, 900);
  assert.equal(s.stats.q2.weight, 6);
  assert.equal(s.stats.q2.wrongBoostUsed, true);
});

test('proportional 50-question allocation for Maogai splits single/multi/judge accurately', () => {
  const alloc = Core.allocateByTypeProportion({ single: 586, multi: 399, judge: 293 }, 50);
  assert.equal(alloc.single, 23);
  assert.equal(alloc.multi, 16);
  assert.equal(alloc.judge, 11);
  assert.equal(alloc.single + alloc.multi + alloc.judge, 50);

  // Build actual pool and verify exact returned counts and uniqueness
  const pool = [];
  for (let i = 0; i < 586; i++) pool.push({ id: `s-${i}`, type: 'single' });
  for (let i = 0; i < 399; i++) pool.push({ id: `m-${i}`, type: 'multi' });
  for (let i = 0; i < 293; i++) pool.push({ id: `j-${i}`, type: 'judge' });

  const built = Core.buildProportionalQuiz(pool, {}, ['single', 'multi', 'judge'], 50);
  assert.equal(built.items.length, 50);
  assert.equal(new Set(built.items.map((x) => x.id)).size, 50);
  assert.equal(built.items.filter((x) => x.type === 'single').length, 23);
  assert.equal(built.items.filter((x) => x.type === 'multi').length, 16);
  assert.equal(built.items.filter((x) => x.type === 'judge').length, 11);
});

test('single-type bank (English 475) draws exactly 50 unique weighted questions', () => {
  const pool = Array.from({ length: 475 }, (_, i) => ({ id: `en-${i}`, type: 'single' }));
  const stats = { 'en-0': { practiceCount: 1, wrongCount: 1, correctCount: 0, weight: 6, wrongBoostUsed: true } };
  const built = Core.buildProportionalQuiz(pool, stats, ['single'], 50);
  assert.equal(built.items.length, 50);
  assert.equal(new Set(built.items.map((x) => x.id)).size, 50);
});

test('storage namespaces stay strictly isolated and wrong questions persist until manually removed', () => {
  const storage = makeMemoryStorage();
  const mg = Core.loadStore('maogai', storage);
  const en = Core.loadStore('english', storage);

  Core.recordAnswer(mg, 'mg-0000', false, 1000);
  Core.recordAnswer(mg, 'mg-0000', true, 2000);
  Core.recordAnswer(mg, 'mg-0000', true, 3000);
  Core.saveStore('maogai', mg, storage);

  Core.recordAnswer(en, 'en-0000', true, 4000);
  Core.saveStore('english', en, storage);

  const mgReload = Core.loadStore('maogai', storage);
  const enReload = Core.loadStore('english', storage);
  assert.deepEqual(Array.from(mgReload.wrongIds), ['mg-0000']);
  assert.deepEqual(Array.from(enReload.wrongIds), []);
  assert.equal(mgReload.stats['mg-0000'].weight, 4.86);
  assert.equal(enReload.stats['en-0000'].weight, 0.9);

  Core.removeWrong(mgReload, 'mg-0000');
  assert.deepEqual(Array.from(mgReload.wrongIds), []);
});

test('splitEssayPoints formats numbered points cleanly', () => {
  const out = Core.splitEssayPoints('核心观点：中国共产党要始终①代表先进生产力；②代表先进文化；③代表最广大人民的根本利益。');
  assert.equal(out.intro, '核心观点：中国共产党要始终');
  assert.equal(out.points.length, 3);
  assert.ok(out.points[0].startsWith('①'));
  assert.ok(out.points[2].startsWith('③'));
});

test('computeTypeBreakdown reports coverage, accuracy, and Bayesian-weighted projected score out of 100', () => {
  const pool = [
    { id: 's1', type: 'single' },
    { id: 's2', type: 'single' },
    { id: 'm1', type: 'multi' },
    { id: 'j1', type: 'judge' },
  ];
  const specs = [
    { type: 'single', label: '单选题', maxScore: 46, prior: 0.25 },
    { type: 'multi', label: '多选题', maxScore: 32, prior: 0.1 },
    { type: 'judge', label: '判断题', maxScore: 22, prior: 0.5 },
  ];

  const empty = Core.computeTypeBreakdown(pool, specs, { stats: {} });
  assert.equal(empty.total.practiced, 0);
  assert.equal(empty.total.coverage, 0);
  assert.equal(empty.total.accuracy, null);
  assert.equal(empty.total.estimatedScore, null);
  assert.equal(empty.rows[0].estimatedScore, null);

  // s1 answered right once (mastery 1.0), m1 answered wrong once (mastery 0.0)
  const store = {
    stats: {
      s1: { practiceCount: 1, correctCount: 1, wrongCount: 0 },
      m1: { practiceCount: 1, correctCount: 0, wrongCount: 1 },
    },
  };
  const bd = Core.computeTypeBreakdown(pool, specs, store);
  assert.equal(bd.rows[0].practiced, 1);
  assert.equal(bd.rows[0].coverage, 50);
  assert.equal(bd.rows[0].accuracy, 100);
  // (1 + 5*0.25) / (1 + 5) * 46 = 17.25 -> 17.3
  assert.equal(bd.rows[0].estimatedScore, 17.3);

  assert.equal(bd.rows[1].practiced, 1);
  assert.equal(bd.rows[1].coverage, 100);
  assert.equal(bd.rows[1].accuracy, 0);
  // (0 + 5*0.1) / (1 + 5) * 32 = 2.666... -> 2.7
  assert.equal(bd.rows[1].estimatedScore, 2.7);

  // Untested type stays null individually, total uses prior baseline (0.5 * 22 = 11)
  assert.equal(bd.rows[2].estimatedScore, null);
  assert.equal(bd.total.practiced, 2);
  assert.equal(bd.total.coverage, 50);
  assert.equal(bd.total.accuracy, 50);
  assert.equal(bd.total.maxScore, 100);
  assert.equal(bd.total.estimatedScore, 30.9);
});
