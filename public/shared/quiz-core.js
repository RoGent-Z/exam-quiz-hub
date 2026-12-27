/* Shared core engine for Exam Quiz Hub (works in browsers via classic <script> and Node.js via vm) */
(function (root) {
  'use strict';

  var STORAGE_PREFIX = 'exam-quiz:';
  var THEME_KEY = 'exam-quiz:theme:v1';
  var BASE_WEIGHT = 1; // p
  var MAX_WEIGHT = 6;  // 6p
  var CORRECT_FACTOR = 0.9;
  var WRONG_FACTOR = 1.1;

  function roundWeight(val) {
    return Math.round(val * 1e6) / 1e6;
  }

  function getStorageKey(bankKey) {
    return STORAGE_PREFIX + String(bankKey) + ':v1';
  }

  function createEmptyStore(bankKey) {
    return {
      version: 2,
      bankKey: bankKey,
      stats: {},
      wrongIds: [],
      activeSession: null,
    };
  }

  function safeStorage(storage) {
    if (storage) return storage;
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        return window.localStorage;
      }
    } catch (_) {
      return null;
    }
    return null;
  }

  function uniqueStrings(arr) {
    var seen = Object.create(null);
    var out = [];
    for (var i = 0; i < arr.length; i++) {
      var val = String(arr[i] == null ? '' : arr[i]);
      if (val && !seen[val]) {
        seen[val] = true;
        out.push(val);
      }
    }
    return out;
  }

  function loadStore(bankKey, storage) {
    var st = safeStorage(storage);
    var empty = createEmptyStore(bankKey);
    if (!st) return empty;
    try {
      var raw = st.getItem(getStorageKey(bankKey));
      if (!raw) return empty;
      var parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return empty;
      return {
        version: 2,
        bankKey: bankKey,
        stats: parsed.stats && typeof parsed.stats === 'object' ? parsed.stats : {},
        wrongIds: Array.isArray(parsed.wrongIds) ? uniqueStrings(parsed.wrongIds) : [],
        activeSession: parsed.activeSession && typeof parsed.activeSession === 'object' ? parsed.activeSession : null,
      };
    } catch (_) {
      return empty;
    }
  }

  function saveStore(bankKey, store, storage) {
    var st = safeStorage(storage);
    if (!st) return false;
    try {
      st.setItem(getStorageKey(bankKey), JSON.stringify(store));
      return true;
    } catch (_) {
      return false;
    }
  }

  function loadTheme(storage) {
    var st = safeStorage(storage);
    if (st) {
      try {
        var saved = st.getItem(THEME_KEY);
        if (saved === 'dark' || saved === 'light') return saved;
      } catch (_) {}
    }
    if (typeof window !== 'undefined' && window.matchMedia) {
      return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    }
    return 'light';
  }

  function saveTheme(theme, storage) {
    var st = safeStorage(storage);
    var next = theme === 'dark' ? 'dark' : 'light';
    if (st) {
      try {
        st.setItem(THEME_KEY, next);
      } catch (_) {}
    }
    if (typeof document !== 'undefined' && document.documentElement) {
      document.documentElement.setAttribute('data-theme', next);
    }
    return next;
  }

  function normalizeAnswerLetters(value) {
    var str = Array.isArray(value) ? value.join('') : String(value == null ? '' : value);
    var letters = str.toUpperCase().replace(/[^A-Z]/g, '').split('');
    var seen = Object.create(null);
    var out = [];
    for (var i = 0; i < letters.length; i++) {
      if (!seen[letters[i]]) {
        seen[letters[i]] = true;
        out.push(letters[i]);
      }
    }
    return out.sort().join('');
  }

  function gradeQuestion(question, userAnswer) {
    if (!question) return { isCorrect: false, normalizedUser: '', expected: '' };
    var expected = normalizeAnswerLetters(question.answer);
    var actual = normalizeAnswerLetters(userAnswer);
    return {
      isCorrect: Boolean(actual) && actual === expected,
      normalizedUser: actual,
      expected: expected,
    };
  }

  /**
   * Exact probability weight (in units of p):
   * - Unpracticed: 1p
   * - First-ever wrong answer (highest priority, once per question): jump to 6p
   * - Every correct answer: current * 0.9
   * - Every subsequent wrong answer: min(6p, current * 1.1)
   */
  function computeQuestionWeight(stat) {
    if (!stat || !stat.practiceCount) return BASE_WEIGHT;
    if (typeof stat.weight === 'number' && isFinite(stat.weight) && stat.weight > 0) {
      return roundWeight(Math.min(MAX_WEIGHT, stat.weight));
    }
    // Migrate legacy stats saved without explicit weight field
    var wrongCount = stat.wrongCount || 0;
    var correctCount = stat.correctCount || 0;
    if (wrongCount > 0) {
      var migrated = MAX_WEIGHT * Math.pow(WRONG_FACTOR, Math.max(0, wrongCount - 1)) * Math.pow(CORRECT_FACTOR, correctCount);
      return roundWeight(Math.min(MAX_WEIGHT, migrated));
    }
    return roundWeight(Math.max(1e-6, BASE_WEIGHT * Math.pow(CORRECT_FACTOR, correctCount)));
  }

  function recordAnswer(store, questionId, isCorrect, now) {
    var ts = typeof now === 'number' ? now : Date.now();
    var prev = store.stats[questionId];
    var currentWeight = computeQuestionWeight(prev);
    var boostUsed = Boolean(prev && (prev.wrongBoostUsed || (typeof prev.weight !== 'number' && (prev.wrongCount || 0) > 0)));
    var nextWeight;

    if (!isCorrect) {
      if (!boostUsed) {
        // First wrong answer: highest-priority one-time boost to 6p
        nextWeight = MAX_WEIGHT;
        boostUsed = true;
      } else {
        nextWeight = Math.min(MAX_WEIGHT, currentWeight * WRONG_FACTOR);
      }
    } else {
      nextWeight = currentWeight * CORRECT_FACTOR;
    }

    var nextStat = {
      practiceCount: (prev && prev.practiceCount ? prev.practiceCount : 0) + 1,
      correctCount: (prev && prev.correctCount ? prev.correctCount : 0) + (isCorrect ? 1 : 0),
      wrongCount: (prev && prev.wrongCount ? prev.wrongCount : 0) + (isCorrect ? 0 : 1),
      weight: roundWeight(nextWeight),
      wrongBoostUsed: boostUsed,
      lastAnsweredAt: ts,
      lastResult: isCorrect ? 'correct' : 'wrong',
    };
    store.stats[questionId] = nextStat;

    if (!isCorrect && store.wrongIds.indexOf(questionId) === -1) {
      store.wrongIds.unshift(questionId);
    }
    return nextStat;
  }

  function removeWrong(store, questionId) {
    store.wrongIds = store.wrongIds.filter(function (id) { return id !== questionId; });
  }

  function pickWeightedQuestions(pool, stats, count, rng) {
    var rand = typeof rng === 'function' ? rng : Math.random;
    var limit = Math.max(0, Math.min(count == null ? pool.length : count, pool.length));
    var candidates = pool.slice();
    var picked = [];
    var statMap = stats || {};

    while (picked.length < limit && candidates.length > 0) {
      var totalWeight = 0;
      var weights = new Array(candidates.length);
      for (var i = 0; i < candidates.length; i++) {
        var w = computeQuestionWeight(statMap[candidates[i].id]);
        weights[i] = w;
        totalWeight += w;
      }
      var r = rand() * totalWeight;
      var chosenIdx = candidates.length - 1;
      for (var j = 0; j < candidates.length; j++) {
        r -= weights[j];
        if (r <= 0) {
          chosenIdx = j;
          break;
        }
      }
      picked.push(candidates[chosenIdx]);
      candidates.splice(chosenIdx, 1);
    }
    return picked;
  }

  /**
   * Allocate targetCount across question types proportionally (largest-remainder method).
   * Example: { single: 586, multi: 399, judge: 293 }, 50 -> { single: 23, multi: 16, judge: 11 }.
   */
  function allocateByTypeProportion(typeCounts, targetCount) {
    var keys = Object.keys(typeCounts).filter(function (k) { return typeCounts[k] > 0; });
    var totalPool = keys.reduce(function (sum, k) { return sum + typeCounts[k]; }, 0);
    var allocation = {};
    if (!totalPool || targetCount <= 0) return allocation;

    var actualTarget = Math.min(targetCount, totalPool);
    var rows = keys.map(function (k) {
      var exact = (typeCounts[k] / totalPool) * actualTarget;
      var base = Math.min(typeCounts[k], Math.floor(exact));
      return { key: k, cap: typeCounts[k], base: base, rem: exact - Math.floor(exact) };
    });

    var used = rows.reduce(function (sum, r) { return sum + r.base; }, 0);
    var remaining = actualTarget - used;
    rows.sort(function (a, b) {
      if (b.rem !== a.rem) return b.rem - a.rem;
      return b.cap - a.cap;
    });
    for (var i = 0; i < rows.length && remaining > 0; i++) {
      if (rows[i].base < rows[i].cap) {
        rows[i].base += 1;
        remaining -= 1;
      }
    }
    keys.forEach(function (k) {
      var found = rows.find(function (r) { return r.key === k; });
      allocation[k] = found ? found.base : 0;
    });
    return allocation;
  }

  function buildProportionalQuiz(pool, stats, typeOrder, targetCount, rng) {
    var presentTypes = [];
    var typeCounts = {};
    for (var i = 0; i < typeOrder.length; i++) {
      var t = typeOrder[i];
      var items = pool.filter(function (q) { return q.type === t; });
      if (items.length > 0) {
        presentTypes.push(t);
        typeCounts[t] = items.length;
      }
    }
    if (presentTypes.length <= 1) {
      return {
        allocation: presentTypes.length === 1 ? (function () { var o = {}; o[presentTypes[0]] = Math.min(targetCount, pool.length); return o; })() : {},
        items: pickWeightedQuestions(pool, stats, targetCount, rng),
      };
    }

    var allocation = allocateByTypeProportion(typeCounts, targetCount);
    var selected = [];
    presentTypes.forEach(function (t) {
      var group = pool.filter(function (q) { return q.type === t; });
      var chosen = pickWeightedQuestions(group, stats, allocation[t], rng);
      for (var j = 0; j < chosen.length; j++) {
        selected.push(chosen[j]);
      }
    });
    return { allocation: allocation, items: selected };
  }

  function computeOverview(questions, store) {
    var total = questions.length;
    var practiced = 0;
    var totalAttempts = 0;
    var totalCorrect = 0;
    var stats = (store && store.stats) || {};
    var validSet = Object.create(null);

    for (var i = 0; i < total; i++) {
      var id = questions[i].id;
      validSet[id] = true;
      var s = stats[id];
      if (s && s.practiceCount > 0) {
        practiced += 1;
        totalAttempts += s.practiceCount || 0;
        totalCorrect += s.correctCount || 0;
      }
    }

    var wrongCount = (store && Array.isArray(store.wrongIds) ? store.wrongIds : [])
      .filter(function (id) { return validSet[id]; }).length;

    return {
      total: total,
      practiced: practiced,
      unpracticed: total - practiced,
      wrongCount: wrongCount,
      totalAttempts: totalAttempts,
      totalCorrect: totalCorrect,
      accuracy: totalAttempts > 0 ? Math.round((totalCorrect / totalAttempts) * 100) : 0,
    };
  }

  function shuffleArray(items, rng) {
    var rand = typeof rng === 'function' ? rng : Math.random;
    var arr = items.slice();
    for (var i = arr.length - 1; i > 0; i--) {
      var j = Math.floor(rand() * (i + 1));
      var tmp = arr[i];
      arr[i] = arr[j];
      arr[j] = tmp;
    }
    return arr;
  }

  function splitEssayPoints(text) {
    var raw = String(text || '').trim();
    if (!raw) return { intro: '', points: [] };
    var markers = /[①②③④⑤⑥⑦⑧⑨⑩]/;
    if (!markers.test(raw)) return { intro: '', points: [raw] };
    var parts = raw.split(/(?=[①②③④⑤⑥⑦⑧⑨⑩])/);
    var intro = '';
    var points = [];
    for (var i = 0; i < parts.length; i++) {
      var p = parts[i].trim();
      if (!p) continue;
      if (markers.test(p.charAt(0))) points.push(p);
      else intro = intro ? intro + ' ' + p : p;
    }
    return { intro: intro, points: points };
  }

  /**
   * Compute per-type coverage, attempt accuracy, and weighted projected score (out of 100 total).
   * typeSpecs: [{ type, label, maxScore, prior }] e.g. Maogai: single(46, 0.25), multi(32, 0.10), judge(22, 0.50).
   * Bayesian smoothing (k=5) keeps tiny samples honest while converging smoothly as coverage rises.
   */
  function computeTypeBreakdown(pool, typeSpecs, store) {
    var stats = (store && store.stats) || {};
    var K = 5;
    var rows = [];
    var totalQuestions = 0;
    var totalPracticed = 0;
    var totalAttempts = 0;
    var totalCorrect = 0;
    var totalMaxScore = 0;
    var totalEstScore = 0;

    for (var i = 0; i < typeSpecs.length; i++) {
      var spec = typeSpecs[i];
      var items = pool.filter(function (q) { return q.type === spec.type; });
      var practiced = 0;
      var attempts = 0;
      var correct = 0;
      var masterySum = 0;

      for (var j = 0; j < items.length; j++) {
        var s = stats[items[j].id];
        if (s && s.practiceCount > 0) {
          practiced += 1;
          var pc = s.practiceCount || 0;
          var cc = s.correctCount || 0;
          attempts += pc;
          correct += cc;
          masterySum += cc / pc;
        }
      }

      var coverage = items.length > 0 ? Math.round((practiced / items.length) * 1000) / 10 : 0;
      var accuracy = attempts > 0 ? Math.round((correct / attempts) * 1000) / 10 : null;
      var estRate = (masterySum + K * spec.prior) / (practiced + K);
      var estScore = Math.round(estRate * spec.maxScore * 10) / 10;

      rows.push({
        type: spec.type,
        label: spec.label,
        total: items.length,
        practiced: practiced,
        coverage: coverage,
        attempts: attempts,
        correct: correct,
        accuracy: accuracy,
        maxScore: spec.maxScore,
        estimatedScore: practiced > 0 ? estScore : null,
        _rawEstScore: estRate * spec.maxScore,
      });

      totalQuestions += items.length;
      totalPracticed += practiced;
      totalAttempts += attempts;
      totalCorrect += correct;
      totalMaxScore += spec.maxScore;
      totalEstScore += estRate * spec.maxScore;
    }

    return {
      rows: rows,
      total: {
        total: totalQuestions,
        practiced: totalPracticed,
        coverage: totalQuestions > 0 ? Math.round((totalPracticed / totalQuestions) * 1000) / 10 : 0,
        attempts: totalAttempts,
        correct: totalCorrect,
        accuracy: totalAttempts > 0 ? Math.round((totalCorrect / totalAttempts) * 1000) / 10 : null,
        maxScore: totalMaxScore,
        estimatedScore: totalPracticed > 0 ? Math.round(totalEstScore * 10) / 10 : null,
      },
    };
  }

  function formatWeight(w) {
    var val = Number(w);
    if (!isFinite(val) || val <= 0) return '1p';
    var rounded = Math.round(val * 100) / 100;
    return rounded + 'p';
  }

  function escapeHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  var api = {
    STORAGE_PREFIX: STORAGE_PREFIX,
    THEME_KEY: THEME_KEY,
    BASE_WEIGHT: BASE_WEIGHT,
    MAX_WEIGHT: MAX_WEIGHT,
    CORRECT_FACTOR: CORRECT_FACTOR,
    WRONG_FACTOR: WRONG_FACTOR,
    getStorageKey: getStorageKey,
    createEmptyStore: createEmptyStore,
    loadStore: loadStore,
    saveStore: saveStore,
    loadTheme: loadTheme,
    saveTheme: saveTheme,
    normalizeAnswerLetters: normalizeAnswerLetters,
    gradeQuestion: gradeQuestion,
    computeQuestionWeight: computeQuestionWeight,
    recordAnswer: recordAnswer,
    removeWrong: removeWrong,
    pickWeightedQuestions: pickWeightedQuestions,
    allocateByTypeProportion: allocateByTypeProportion,
    buildProportionalQuiz: buildProportionalQuiz,
    computeOverview: computeOverview,
    computeTypeBreakdown: computeTypeBreakdown,
    shuffleArray: shuffleArray,
    splitEssayPoints: splitEssayPoints,
    formatWeight: formatWeight,
    escapeHtml: escapeHtml,
  };

  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  root.QuizCore = api;
})(typeof globalThis !== 'undefined' ? globalThis : window);
