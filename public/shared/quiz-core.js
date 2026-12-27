/* Shared core engine for Exam Quiz Hub (works in browsers via classic <script> and Node.js via vm) */
(function (root) {
  'use strict';

  var STORAGE_PREFIX = 'exam-quiz:';
  var THEME_KEY = 'exam-quiz:theme:v1';
  var BASE_WEIGHT = 1; // p
  var MAX_WEIGHT = 6;  // 6p
  var CORRECT_FACTOR = 0.9;
  var WRONG_FACTOR = 1.1;
  var MS_PER_DAY = 86400000;
  var EWMA_ALPHA = 0.45;
  var COOLDOWN_FACTOR = 0.65;
  var DIVERSITY_PENALTY = 0.25;

  function roundTo(val, digits) {
    var factor = Math.pow(10, digits);
    return Math.round(val * factor) / factor;
  }

  function roundWeight(val) {
    return roundTo(val, 6);
  }

  function getStorageKey(bankKey) {
    return STORAGE_PREFIX + String(bankKey) + ':v1';
  }

  function createEmptyStore(bankKey) {
    return {
      version: 3,
      bankKey: bankKey,
      roundCount: 0,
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
        version: 3,
        bankKey: bankKey,
        roundCount: Math.max(0, Math.floor(Number(parsed.roundCount) || 0)),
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

  function advanceRound(store) {
    store.roundCount = Math.max(0, Math.floor(Number(store.roundCount) || 0)) + 1;
    return store.roundCount;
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
   * Exact stored base probability weight (in units of p):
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
    var wrongCount = stat.wrongCount || 0;
    var correctCount = stat.correctCount || 0;
    if (wrongCount > 0) {
      var migrated = MAX_WEIGHT * Math.pow(WRONG_FACTOR, Math.max(0, wrongCount - 1)) * Math.pow(CORRECT_FACTOR, correctCount);
      return roundWeight(Math.min(MAX_WEIGHT, migrated));
    }
    return roundWeight(Math.max(1e-6, BASE_WEIGHT * Math.pow(CORRECT_FACTOR, correctCount)));
  }

  function getObservedMastery(stat) {
    if (!stat || !stat.practiceCount) return null;
    var pc = stat.practiceCount || 0;
    var cc = stat.correctCount || 0;
    var emp = cc / pc;
    var ewma;
    if (typeof stat.ewmaAcc === 'number' && isFinite(stat.ewmaAcc)) {
      ewma = Math.max(0, Math.min(1, stat.ewmaAcc));
    } else if (stat.lastResult === 'correct') {
      ewma = Math.min(1, emp * 0.7 + 0.3);
    } else if (stat.lastResult === 'wrong') {
      ewma = emp * 0.7;
    } else {
      ewma = emp;
    }
    return 0.55 * ewma + 0.45 * emp;
  }

  /**
   * Ebbinghaus memory stability (days) and retention R(dt) in (0, 1].
   */
  function estimateRetention(stat, nowMs) {
    if (!stat || !stat.practiceCount) return 0;
    var ts = Number(stat.lastAnsweredAt) || 0;
    if (!ts || !nowMs || nowMs <= ts) return 1;
    var days = (nowMs - ts) / MS_PER_DAY;
    var streak = Math.max(0, Number(stat.consecutiveCorrect) || 0);
    var stabilityDays = stat.lastResult === 'wrong'
      ? 0.5
      : 1.5 * Math.pow(1.9, Math.min(streak, 5));
    return Math.exp(-days / stabilityDays);
  }

  /**
   * Effective scheduling weight at draw time:
   * preserves exact baseWeight (1p / 6p / 0.9x / 1.1x cap 6p) while applying:
   * - gentle Ebbinghaus spacing revisit boost (1.0x..1.5x) when older items decay
   * - mild cooldown (0.65x) for items answered in the immediately preceding round
   * Always bounded to MAX_WEIGHT (6p).
   */
  function computeDrawWeight(stat, opts) {
    var base = computeQuestionWeight(stat);
    if (!stat || !stat.practiceCount || !opts) return base;
    var effective = base;

    if (typeof opts.now === 'number' && opts.now > 0) {
      var retention = estimateRetention(stat, opts.now);
      var spacingBoost = 1 + 0.5 * (1 - retention);
      effective *= spacingBoost;
    }

    if (
      typeof opts.currentRound === 'number' &&
      opts.currentRound > 0 &&
      typeof stat.lastRoundId === 'number' &&
      opts.currentRound - stat.lastRoundId <= 1
    ) {
      effective *= COOLDOWN_FACTOR;
    }

    return roundWeight(Math.min(MAX_WEIGHT, Math.max(1e-6, effective)));
  }

  function recordAnswer(store, questionId, isCorrect, now) {
    var ts = typeof now === 'number' ? now : Date.now();
    var prev = store.stats[questionId];
    var currentWeight = computeQuestionWeight(prev);
    var boostUsed = Boolean(prev && (prev.wrongBoostUsed || (typeof prev.weight !== 'number' && (prev.wrongCount || 0) > 0)));
    var nextWeight;

    if (!isCorrect) {
      if (!boostUsed) {
        nextWeight = MAX_WEIGHT;
        boostUsed = true;
      } else {
        nextWeight = Math.min(MAX_WEIGHT, currentWeight * WRONG_FACTOR);
      }
    } else {
      nextWeight = currentWeight * CORRECT_FACTOR;
    }

    var y = isCorrect ? 1 : 0;
    var prevEwma = prev && typeof prev.ewmaAcc === 'number' && isFinite(prev.ewmaAcc)
      ? prev.ewmaAcc
      : (prev && prev.practiceCount ? (prev.correctCount || 0) / prev.practiceCount : y);
    var nextEwma = prev && prev.practiceCount
      ? EWMA_ALPHA * y + (1 - EWMA_ALPHA) * prevEwma
      : y;

    var prevStreak = prev && typeof prev.consecutiveCorrect === 'number' ? prev.consecutiveCorrect : 0;
    var nextStreak = isCorrect ? prevStreak + 1 : 0;

    var nextStat = {
      practiceCount: (prev && prev.practiceCount ? prev.practiceCount : 0) + 1,
      correctCount: (prev && prev.correctCount ? prev.correctCount : 0) + (isCorrect ? 1 : 0),
      wrongCount: (prev && prev.wrongCount ? prev.wrongCount : 0) + (isCorrect ? 0 : 1),
      consecutiveCorrect: nextStreak,
      ewmaAcc: roundTo(nextEwma, 4),
      weight: roundWeight(nextWeight),
      wrongBoostUsed: boostUsed,
      lastAnsweredAt: ts,
      lastRoundId: Math.max(0, Math.floor(Number(store.roundCount) || 0)),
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

  function pickWeightedQuestions(pool, stats, count, rng, opts) {
    var rand = typeof rng === 'function' ? rng : Math.random;
    var limit = Math.max(0, Math.min(count == null ? pool.length : count, pool.length));
    var candidates = pool.slice();
    var picked = [];
    var statMap = stats || {};
    var groupField = opts && opts.groupField ? opts.groupField : null;
    var groupPicked = Object.create(null);

    while (picked.length < limit && candidates.length > 0) {
      var totalWeight = 0;
      var weights = new Array(candidates.length);
      for (var i = 0; i < candidates.length; i++) {
        var item = candidates[i];
        var w = computeDrawWeight(statMap[item.id], opts);
        if (groupField && item[groupField]) {
          var seenInRound = groupPicked[item[groupField]] || 0;
          if (seenInRound > 0) {
            w *= 1 / (1 + DIVERSITY_PENALTY * seenInRound);
          }
        }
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
      var chosen = candidates[chosenIdx];
      picked.push(chosen);
      if (groupField && chosen[groupField]) {
        groupPicked[chosen[groupField]] = (groupPicked[chosen[groupField]] || 0) + 1;
      }
      candidates.splice(chosenIdx, 1);
    }
    return picked;
  }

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

  function buildProportionalQuiz(pool, stats, typeOrder, targetCount, rng, opts) {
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
      var alloc = {};
      if (presentTypes.length === 1) alloc[presentTypes[0]] = Math.min(targetCount, pool.length);
      return {
        allocation: alloc,
        items: pickWeightedQuestions(pool, stats, targetCount, rng, opts),
      };
    }

    var allocation = allocateByTypeProportion(typeCounts, targetCount);
    var selected = [];
    presentTypes.forEach(function (t) {
      var group = pool.filter(function (q) { return q.type === t; });
      var chosen = pickWeightedQuestions(group, stats, allocation[t], rng, opts);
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

  /**
   * Hierarchical Empirical-Bayes + EWMA Recency + Ebbinghaus Forgetting score predictor:
   * - Level 1 (Type mean mu_t): shrinks observed question masteries toward guess prior g(t) (k=6)
   * - Level 2 (Chapter/Group mean mu_{t,c}): shrinks chapter mastery toward mu_t (k=4)
   * - Level 3 (Question mastery): practiced questions blend observed mastery with mu_{t,c} then decay
   *   toward guess prior g(t) via Ebbinghaus retention (never lifting items already below g(t)).
   *   Unpracticed questions inherit mu_{t,c}.
   * - Uncertainty (scoreMargin): epistemic uncertainty that narrows monotonically with coverage.
   */
  function computeTypeBreakdown(pool, typeSpecs, store, nowMs) {
    var stats = (store && store.stats) || {};
    var now = typeof nowMs === 'number' ? nowMs : Date.now();
    var K_TYPE = 6;
    var K_GROUP = 4;
    var rows = [];
    var totalQuestions = 0;
    var totalPracticed = 0;
    var totalAttempts = 0;
    var totalCorrect = 0;
    var totalMaxScore = 0;
    var totalEstScore = 0;
    var totalVariance = 0;

    for (var i = 0; i < typeSpecs.length; i++) {
      var spec = typeSpecs[i];
      var items = pool.filter(function (q) { return q.type === spec.type; });
      var practiced = 0;
      var attempts = 0;
      var correct = 0;
      var obsSum = 0;
      var groupAgg = Object.create(null);

      for (var j = 0; j < items.length; j++) {
        var q = items[j];
        var gKey = q.chapterId || q.groupId || '__all__';
        if (!groupAgg[gKey]) groupAgg[gKey] = { n: 0, obsSum: 0 };

        var s = stats[q.id];
        if (s && s.practiceCount > 0) {
          practiced += 1;
          var pc = s.practiceCount || 0;
          var cc = s.correctCount || 0;
          attempts += pc;
          correct += cc;
          var obs = getObservedMastery(s);
          obsSum += obs;
          groupAgg[gKey].n += 1;
          groupAgg[gKey].obsSum += obs;
        }
      }

      // Level 1: type mean mu_t
      var muType = (obsSum + K_TYPE * spec.prior) / (practiced + K_TYPE);

      // Level 2: group/chapter means mu_{t,c}
      var muGroup = Object.create(null);
      var gKeys = Object.keys(groupAgg);
      for (var gk = 0; gk < gKeys.length; gk++) {
        var key = gKeys[gk];
        muGroup[key] = (groupAgg[key].obsSum + K_GROUP * muType) / (groupAgg[key].n + K_GROUP);
      }

      // Level 3: expected accuracy over the full pool (practiced + unpracticed)
      var expectedSum = 0;
      for (var m = 0; m < items.length; m++) {
        var item = items[m];
        var igKey = item.chapterId || item.groupId || '__all__';
        var priorForItem = muGroup[igKey] != null ? muGroup[igKey] : muType;
        var st = stats[item.id];
        if (st && st.practiceCount > 0) {
          var obsM = getObservedMastery(st);
          var nEff = Math.min(st.practiceCount, 4);
          var post = (obsM * nEff + priorForItem * 1.0) / (nEff + 1.0);
          var retention = estimateRetention(st, now);
          var decayed = post > spec.prior
            ? spec.prior + (post - spec.prior) * retention
            : post;
          expectedSum += decayed;
        } else {
          expectedSum += priorForItem;
        }
      }

      var estRate = items.length > 0 ? expectedSum / items.length : spec.prior;
      var coverageRatio = items.length > 0 ? practiced / items.length : 0;
      var coverage = roundTo(coverageRatio * 100, 1);
      var accuracy = attempts > 0 ? roundTo((correct / attempts) * 100, 1) : null;
      var estScore = roundTo(estRate * spec.maxScore, 1);

      // Epistemic uncertainty half-width (narrows strictly as coverage & sample size grow)
      var typeSe = spec.maxScore * Math.sqrt((estRate * (1 - estRate)) / (practiced + K_TYPE)) * (0.4 + 0.6 * (1 - coverageRatio));
      var margin = roundTo(1.28 * typeSe, 1); // ~80% credible half-width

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
        estimatedRate: estRate,
        estimatedScore: practiced > 0 ? estScore : null,
        scoreMargin: practiced > 0 ? margin : null,
      });

      totalQuestions += items.length;
      totalPracticed += practiced;
      totalAttempts += attempts;
      totalCorrect += correct;
      totalMaxScore += spec.maxScore;
      totalEstScore += estRate * spec.maxScore;
      totalVariance += typeSe * typeSe;
    }

    var totalMargin = roundTo(1.28 * Math.sqrt(totalVariance), 1);

    return {
      rows: rows,
      total: {
        total: totalQuestions,
        practiced: totalPracticed,
        coverage: totalQuestions > 0 ? roundTo((totalPracticed / totalQuestions) * 100, 1) : 0,
        attempts: totalAttempts,
        correct: totalCorrect,
        accuracy: totalAttempts > 0 ? roundTo((totalCorrect / totalAttempts) * 100, 1) : null,
        maxScore: totalMaxScore,
        estimatedScore: totalPracticed > 0 ? roundTo(totalEstScore, 1) : null,
        scoreMargin: totalPracticed > 0 ? totalMargin : null,
      },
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

  function formatWeight(w) {
    var val = Number(w);
    if (!isFinite(val) || val <= 0) return '1p';
    return roundTo(val, 2) + 'p';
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
    advanceRound: advanceRound,
    loadTheme: loadTheme,
    saveTheme: saveTheme,
    normalizeAnswerLetters: normalizeAnswerLetters,
    gradeQuestion: gradeQuestion,
    computeQuestionWeight: computeQuestionWeight,
    getObservedMastery: getObservedMastery,
    estimateRetention: estimateRetention,
    computeDrawWeight: computeDrawWeight,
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
