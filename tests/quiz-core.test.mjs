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

test('computeTypeBreakdown uses hierarchical Empirical-Bayes, EWMA recency, Ebbinghaus decay, and shrinking margin', () => {
  const specs = [
    { type: 'single', label: '单选题', maxScore: 46, prior: 0.25 },
    { type: 'multi', label: '多选题', maxScore: 32, prior: 0.1 },
    { type: 'judge', label: '判断题', maxScore: 22, prior: 0.5 },
  ];
  const emptyPool = [
    { id: 's1', type: 'single', chapterId: 'ch1' },
    { id: 's2', type: 'single', chapterId: 'ch1' },
    { id: 'm1', type: 'multi', chapterId: 'ch1' },
    { id: 'j1', type: 'judge', chapterId: 'ch1' },
  ];

  const empty = Core.computeTypeBreakdown(emptyPool, specs, { stats: {} }, 1_000_000);
  assert.equal(empty.total.practiced, 0);
  assert.equal(empty.total.coverage, 0);
  assert.equal(empty.total.accuracy, null);
  assert.equal(empty.total.estimatedScore, null);
  assert.equal(empty.rows[0].estimatedScore, null);

  // Cross-chapter transfer: unpracticed items in a strong chapter (ch1) must predict higher than weak chapter (ch2)
  const twoChPool = [];
  for (let i = 0; i < 10; i++) twoChPool.push({ id: `c1-${i}`, type: 'single', chapterId: 'ch1' });
  for (let i = 0; i < 10; i++) twoChPool.push({ id: `c2-${i}`, type: 'single', chapterId: 'ch2' });
  const now = 1_700_000_000_000;
  const strongOnlyStore = { stats: {} };
  for (let i = 0; i < 5; i++) {
    strongOnlyStore.stats[`c1-${i}`] = {
      practiceCount: 2, correctCount: 2, wrongCount: 0, consecutiveCorrect: 2,
      ewmaAcc: 1, lastAnsweredAt: now, lastResult: 'correct', weight: 0.81, wrongBoostUsed: false,
    };
  }
  const weakOnlyStore = { stats: {} };
  for (let i = 0; i < 5; i++) {
    weakOnlyStore.stats[`c2-${i}`] = {
      practiceCount: 2, correctCount: 0, wrongCount: 2, consecutiveCorrect: 0,
      ewmaAcc: 0, lastAnsweredAt: now, lastResult: 'wrong', weight: 6, wrongBoostUsed: true,
    };
  }
  // Test unpracticed ch1 vs unpracticed ch2 inside same user's bank:
  const mixedStore = { stats: Object.assign({}, strongOnlyStore.stats, weakOnlyStore.stats), wrongIds: [] };
  const unpracticedCh1 = twoChPool.slice(5, 10);
  const unpracticedCh2 = twoChPool.slice(15, 20);
  const bdCh1Mixed = Core.computeTypeBreakdown(twoChPool.slice(0, 10), [specs[0]], mixedStore, now);
  const bdCh2Mixed = Core.computeTypeBreakdown(twoChPool.slice(10), [specs[0]], mixedStore, now);
  assert.ok(bdCh1Mixed.rows[0].estimatedScore > bdCh2Mixed.rows[0].estimatedScore);
  // Check actual unpracticed slice gets higher prior when paired with strong observed siblings
  const ch1OnlyPred = Core.computeTypeBreakdown(unpracticedCh1.concat(twoChPool.slice(0, 5)), [specs[0]], mixedStore, now);
  const ch2OnlyPred = Core.computeTypeBreakdown(unpracticedCh2.concat(twoChPool.slice(10, 15)), [specs[0]], mixedStore, now);
  assert.ok(ch1OnlyPred.rows[0].estimatedScore > ch2OnlyPred.rows[0].estimatedScore);

  // Recency: wrong then 3 consecutive right predicts higher than 3 right then wrong
  const improvingStore = { stats: {}, wrongIds: [] };
  Core.recordAnswer(improvingStore, 's1', false, now);
  Core.recordAnswer(improvingStore, 's1', true, now + 100);
  Core.recordAnswer(improvingStore, 's1', true, now + 200);
  Core.recordAnswer(improvingStore, 's1', true, now + 300);

  const slippingStore = { stats: {}, wrongIds: [] };
  Core.recordAnswer(slippingStore, 's1', true, now);
  Core.recordAnswer(slippingStore, 's1', true, now + 100);
  Core.recordAnswer(slippingStore, 's1', true, now + 200);
  Core.recordAnswer(slippingStore, 's1', false, now + 300);

  const bdImp = Core.computeTypeBreakdown([{ id: 's1', type: 'single', chapterId: 'ch1' }], [specs[0]], improvingStore, now + 400);
  const bdSlip = Core.computeTypeBreakdown([{ id: 's1', type: 'single', chapterId: 'ch1' }], [specs[0]], slippingStore, now + 400);
  assert.ok(bdImp.rows[0].estimatedScore > bdSlip.rows[0].estimatedScore);

  // Ebbinghaus forgetting: 30 days later a streak=1 mastered item decays downward toward prior (never below)
  const freshDecay = Core.computeTypeBreakdown([{ id: 'c1-0', type: 'single', chapterId: 'ch1' }], [specs[0]], strongOnlyStore, now);
  const oldDecay = Core.computeTypeBreakdown([{ id: 'c1-0', type: 'single', chapterId: 'ch1' }], [specs[0]], strongOnlyStore, now + 30 * 86400000);
  assert.ok(oldDecay.rows[0].estimatedScore < freshDecay.rows[0].estimatedScore);

  // Item below random-guess prior must NOT be artificially lifted by forgetting
  const badFresh = Core.computeTypeBreakdown([{ id: 'c2-0', type: 'single', chapterId: 'ch2' }], [specs[0]], weakOnlyStore, now);
  const badOld = Core.computeTypeBreakdown([{ id: 'c2-0', type: 'single', chapterId: 'ch2' }], [specs[0]], weakOnlyStore, now + 30 * 86400000);
  assert.equal(badOld.rows[0].estimatedScore, badFresh.rows[0].estimatedScore);

  // Uncertainty margin narrows as coverage increases (5/20 vs 20/20)
  const fullStore = { stats: {} };
  for (let i = 0; i < 20; i++) {
    fullStore.stats[twoChPool[i].id] = {
      practiceCount: 2, correctCount: i % 5 === 0 ? 0 : 2, wrongCount: i % 5 === 0 ? 2 : 0,
      consecutiveCorrect: i % 5 === 0 ? 0 : 2, ewmaAcc: i % 5 === 0 ? 0 : 1, lastAnsweredAt: now,
    };
  }
  const sparseBd = Core.computeTypeBreakdown(twoChPool, [specs[0]], mixedStore, now);
  const fullBd = Core.computeTypeBreakdown(twoChPool, [specs[0]], fullStore, now);
  assert.ok(fullBd.total.scoreMargin < sparseBd.total.scoreMargin);
});

test('smart scheduler applies spacing decay and round cooldown while preserving exact stored base weight', () => {
  const now = 1_700_000_000_000;
  const recentCorrect = { practiceCount: 1, correctCount: 1, wrongCount: 0, consecutiveCorrect: 1, weight: 0.9, lastAnsweredAt: now, lastRoundId: 4 };
  const oldCorrect = { practiceCount: 1, correctCount: 1, wrongCount: 0, consecutiveCorrect: 1, weight: 0.9, lastAnsweredAt: now - 14 * 86400000, lastRoundId: 1 };

  // Stored base weight stays exact 0.9p for both
  assert.equal(Core.computeQuestionWeight(recentCorrect), 0.9);
  assert.equal(Core.computeQuestionWeight(oldCorrect), 0.9);

  // Draw weight boosts older forgotten item and cools down just-seen item
  const recentDraw = Core.computeDrawWeight(recentCorrect, { now, currentRound: 5 });
  const oldDraw = Core.computeDrawWeight(oldCorrect, { now, currentRound: 5 });
  assert.ok(oldDraw > 0.9);
  assert.ok(recentDraw < 0.9);
  assert.ok(oldDraw > recentDraw);

  // Draw weight never exceeds 6p cap
  const maxed = { practiceCount: 2, correctCount: 0, wrongCount: 2, consecutiveCorrect: 0, weight: 6, lastAnsweredAt: now - 30 * 86400000, lastRoundId: 0 };
  assert.equal(Core.computeDrawWeight(maxed, { now, currentRound: 5 }), 6);

  // Soft diversity spreads a draw across chapters instead of clustering into one
  const pool = [];
  for (let i = 0; i < 10; i++) pool.push({ id: `a-${i}`, type: 'single', chapterId: 'chA' });
  for (let i = 0; i < 10; i++) pool.push({ id: `b-${i}`, type: 'single', chapterId: 'chB' });
  let seed = 42;
  const rng = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  const picked = Core.pickWeightedQuestions(pool, {}, 10, rng, { now, currentRound: 1, groupField: 'chapterId' });
  const chACount = picked.filter((q) => q.chapterId === 'chA').length;
  assert.ok(chACount >= 3 && chACount <= 7, `Expected balanced draw, got chA=${chACount}`);
});

test('FSRS power-law retention satisfies R(dt = S) === 0.90 and difficulty rises on lapses', () => {
  const now = 1_700_000_000_000;
  const st = {
    practiceCount: 2, correctCount: 2, wrongCount: 0, consecutiveCorrect: 2,
    stabilityDays: 10, difficulty: 0.4, lastAnsweredAt: now - 10 * 86400000, lastResult: 'correct',
  };
  const rAtS = Core.estimateRetention(st, now);
  assert.ok(Math.abs(rAtS - 0.9) < 1e-6, `Expected R(S)=0.90, got ${rAtS}`);

  const s = Core.createEmptyStore('maogai');
  Core.recordAnswer(s, 'd1', false, now);
  const diffAfterWrong = s.stats.d1.difficulty;
  const stabAfterWrong = s.stats.d1.stabilityDays;
  assert.ok(diffAfterWrong > 0.5);
  assert.ok(stabAfterWrong < 1);

  Core.recordAnswer(s, 'd1', true, now + 86400000);
  assert.ok(s.stats.d1.difficulty < diffAfterWrong);
  assert.ok(s.stats.d1.stabilityDays > stabAfterWrong);

  // Easy question (no lapses) has higher stability than lapsed question at same streak=1
  Core.recordAnswer(s, 'd2', true, now);
  assert.ok(s.stats.d2.stabilityDays > s.stats.d1.stabilityDays);
  assert.ok(s.stats.d2.difficulty < s.stats.d1.difficulty);
});

test('dailyLog tracks 7-day activity and getWeakestGroups ranks lowest chapters first', () => {
  const now = Date.UTC(2026, 11, 27, 8, 0, 0);
  const s = Core.createEmptyStore('maogai');
  Core.recordAnswer(s, 'c1-0', true, now);
  Core.recordAnswer(s, 'c1-1', true, now);
  Core.recordAnswer(s, 'c2-0', false, now - 86400000);
  Core.recordAnswer(s, 'c2-1', false, now - 86400000);

  const days = Core.getRecentDailyActivity(s, 7, now);
  assert.equal(days.length, 7);
  assert.equal(days[6].label, '今日');
  assert.equal(days[6].count, 2);
  assert.equal(days[5].count, 2);

  const pool = [
    { id: 'c1-0', type: 'single', chapterId: 'ch1', chapter: '第一章 毛泽东思想' },
    { id: 'c1-1', type: 'single', chapterId: 'ch1', chapter: '第一章 毛泽东思想' },
    { id: 'c2-0', type: 'single', chapterId: 'ch2', chapter: '第二章 新民主主义' },
    { id: 'c2-1', type: 'single', chapterId: 'ch2', chapter: '第二章 新民主主义' },
  ];
  const weak = Core.getWeakestGroups(pool, s, 'chapterId', 'chapter', 2);
  assert.equal(weak.length, 2);
  assert.equal(weak[0].id, 'ch2');
  assert.equal(weak[0].accuracy, 0);
  assert.equal(weak[1].id, 'ch1');
  assert.equal(weak[1].accuracy, 100);

  // Weak boost prioritizes ch2 over ch1
  const boosts = Core.computeGroupWeakBoosts(pool, s.stats, 'chapterId');
  assert.ok(boosts.ch2 > boosts.ch1);
});

test('wider chapter coverage narrows 3PL-Rasch uncertainty margin faster than single-chapter grinding', () => {
  const specs = [{ type: 'single', label: '单选题', maxScore: 46, prior: 0.25 }];
  const pool = [];
  for (let c = 1; c <= 4; c++) {
    for (let i = 0; i < 10; i++) {
      pool.push({ id: `c${c}-${i}`, type: 'single', chapterId: `ch${c}` });
    }
  }
  const now = 1_700_000_000_000;
  const oneCh = { stats: {} };
  const fourCh = { stats: {} };
  for (let i = 0; i < 8; i++) {
    oneCh.stats[`c1-${i}`] = { practiceCount: 1, correctCount: i < 6 ? 1 : 0, wrongCount: i < 6 ? 0 : 1, ewmaAcc: i < 6 ? 1 : 0, lastAnsweredAt: now };
    const ch = (i % 4) + 1;
    fourCh.stats[`c${ch}-${Math.floor(i / 4)}`] = { practiceCount: 1, correctCount: i < 6 ? 1 : 0, wrongCount: i < 6 ? 0 : 1, ewmaAcc: i < 6 ? 1 : 0, lastAnsweredAt: now };
  }
  const b1 = Core.computeTypeBreakdown(pool, specs, oneCh, now);
  const b4 = Core.computeTypeBreakdown(pool, specs, fourCh, now);
  assert.ok(b4.total.scoreMargin < b1.total.scoreMargin, `Expected spread margin (${b4.total.scoreMargin}) < single-ch (${b1.total.scoreMargin})`);
});
