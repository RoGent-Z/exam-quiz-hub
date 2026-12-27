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
  assert.equal(Core.gradeQuestion(multi, 'BCD').isCorrect, false); // missing E
  assert.equal(Core.gradeQuestion(multi, 'ABCDE').isCorrect, false); // extra A
  assert.equal(Core.gradeQuestion(multi, '').isCorrect, false);
});

test('fill-in-the-blank matches alternate semicolon answers and strips punctuation', () => {
  const q1 = { id: 'f1', type: 'fill', answer: '论十大关系', acceptedAnswers: ['论十大关系'] };
  assert.equal(Core.gradeQuestion(q1, '《论十大关系》').isCorrect, true);
  assert.equal(Core.gradeQuestion(q1, '  论 十大 关系  ').isCorrect, true);
  assert.equal(Core.gradeQuestion(q1, '论人民民主专政').isCorrect, false);

  const q2 = {
    id: 'f2',
    type: 'fill',
    answer: '一国两制;一个国家，两种制度',
    acceptedAnswers: ['一国两制', '一个国家，两种制度'],
  };
  assert.equal(Core.gradeQuestion(q2, '一国两制').isCorrect, true);
  assert.equal(Core.gradeQuestion(q2, '一个国家两种制度').isCorrect, true);
  assert.equal(Core.gradeQuestion(q2, '两制一国').isCorrect, false);
});

test('English spelling grading handles case/whitespace honestly without forgiving typos', () => {
  const q = { id: 'en-1', term: 'amino acid', answerText: 'amino acid' };
  assert.equal(Core.gradeSpelling(q, 'Amino  Acid').isCorrect, true);
  assert.equal(Core.gradeSpelling(q, 'aminoacid').isCorrect, false);
  assert.equal(Core.gradeSpelling(q, 'amino acids').isCorrect, false);
  assert.equal(Core.gradeSpelling(q, '').isCorrect, false);
});

test('mock exam scoring separates paper points from accuracy percentage', () => {
  const items = [
    { id: 's1', type: 'single' },
    { id: 's2', type: 'single' },
    { id: 'm1', type: 'multi' },
    { id: 'm2', type: 'multi' },
  ];
  const rules = { single: 1, multi: 2 };

  // Both single correct (2 pts), both multi wrong (0 pts): 2/6 pts, 50% accuracy!
  const res = Core.scoreSession(
    items,
    {
      s1: { answered: true, isCorrect: true },
      s2: { answered: true, isCorrect: true },
      m1: { answered: true, isCorrect: false },
      m2: { answered: true, isCorrect: false },
    },
    rules,
    4,
  );
  assert.equal(res.examScore, 2);
  assert.equal(res.examMaxScore, 6);
  assert.equal(res.correctCount, 2);
  assert.equal(res.accuracy, 50);
  assert.equal(res.passed, false);

  const perfect = Core.scoreSession(
    items,
    {
      s1: { answered: true, isCorrect: true },
      s2: { answered: true, isCorrect: true },
      m1: { answered: true, isCorrect: true },
      m2: { answered: true, isCorrect: true },
    },
    rules,
    4,
  );
  assert.equal(perfect.examScore, 6);
  assert.equal(perfect.accuracy, 100);
  assert.equal(perfect.passed, true);
});

test('smart weighted selection prioritizes unseen and wrong questions', () => {
  assert.equal(Core.computeQuestionWeight(null), 10);
  assert.equal(Core.computeQuestionWeight({ practiceCount: 3, correctCount: 1, wrongCount: 2, consecutiveCorrect: 0 }), 8);
  assert.equal(Core.computeQuestionWeight({ practiceCount: 2, correctCount: 2, wrongCount: 0, consecutiveCorrect: 2 }), 5);
  assert.equal(Core.computeQuestionWeight({ practiceCount: 3, correctCount: 3, wrongCount: 0, consecutiveCorrect: 3 }), 0.5);
  assert.equal(Core.computeQuestionWeight({ practiceCount: 5, correctCount: 5, wrongCount: 0, consecutiveCorrect: 5 }), 0.1);

  const pool = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
  const stats = {
    a: { practiceCount: 5, correctCount: 5, wrongCount: 0, consecutiveCorrect: 5 },
    b: { practiceCount: 0 },
    c: { practiceCount: 2, correctCount: 0, wrongCount: 2, consecutiveCorrect: 0 },
  };
  let seq = 0;
  const rng = () => {
    const vals = [0.5, 0.9, 0.1];
    return vals[seq++ % vals.length];
  };
  const picked = Core.pickWeightedQuestions(pool, stats, 3, rng);
  assert.equal(picked.length, 3);
  assert.equal(new Set(picked.map((x) => x.id)).size, 3);
});

test('local storage namespaces are isolated between maogai and english and backup rejects cross-import', () => {
  const storage = makeMemoryStorage();
  const mg = Core.loadStore('maogai', storage);
  const en = Core.loadStore('english', storage);

  Core.recordAnswer(mg, 'mg-0000', false, 1000);
  Core.toggleStar(mg, 'mg-0001');
  Core.saveStore('maogai', mg, storage);

  Core.recordAnswer(en, 'en-0000', true, 2000);
  Core.saveStore('english', en, storage);

  const mgReload = Core.loadStore('maogai', storage);
  const enReload = Core.loadStore('english', storage);
  assert.deepEqual(Array.from(mgReload.wrongIds), ['mg-0000']);
  assert.deepEqual(Array.from(mgReload.starredIds), ['mg-0001']);
  assert.deepEqual(Array.from(enReload.wrongIds), []);
  assert.deepEqual(Array.from(enReload.starredIds), []);
  assert.equal(enReload.stats['en-0000'].correctCount, 1);

  // Auto-remove wrong question after 2 consecutive correct answers
  Core.recordAnswer(mgReload, 'mg-0000', true, 3000);
  assert.deepEqual(Array.from(mgReload.wrongIds), ['mg-0000']);
  Core.recordAnswer(mgReload, 'mg-0000', true, 4000);
  assert.deepEqual(Array.from(mgReload.wrongIds), []);

  // Cross-site backup rejection
  const mgBackup = Core.exportBackup(mgReload);
  const badImport = Core.validateBackup(mgBackup, 'english', ['en-0000']);
  assert.equal(badImport.ok, false);
  const goodImport = Core.validateBackup(mgBackup, 'maogai', ['mg-0000', 'mg-0001']);
  assert.equal(goodImport.ok, true);
  assert.equal(goodImport.summary.statCount, 1);
  assert.equal(goodImport.summary.starredCount, 1);
});

test('splitEssayPoints formats numbered points cleanly', () => {
  const out = Core.splitEssayPoints('核心观点：中国共产党要始终①代表先进生产力；②代表先进文化；③代表最广大人民的根本利益。');
  assert.equal(out.intro, '核心观点：中国共产党要始终');
  assert.equal(out.points.length, 3);
  assert.ok(out.points[0].startsWith('①'));
  assert.ok(out.points[2].startsWith('③'));
});
