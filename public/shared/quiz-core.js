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
  var FSRS_FACTOR = 19 / 81; // R(dt = S) = 0.90 exactly
  var FSRS_DECAY = -0.5;
  var COOLDOWN_ROUND_1 = 0.6;
  var COOLDOWN_ROUND_2 = 0.85;
  var DIVERSITY_PENALTY = 0.25;
  var MAX_DAILY_DAYS = 30;

  function clamp(val, min, max) {
    return val < min ? min : (val > max ? max : val);
  }

  function roundTo(val, digits) {
    var factor = Math.pow(10, digits);
    return Math.round(val * factor) / factor;
  }

  function roundWeight(val) {
    return roundTo(val, 6);
  }

  function sigmoid(z) {
    if (z >= 20) return 1;
    if (z <= -20) return 0;
    return 1 / (1 + Math.exp(-z));
  }

  function logit(p) {
    var safe = clamp(p, 0.02, 0.98);
    return Math.log(safe / (1 - safe));
  }

  function probToSkillLogit(p, guessFloor) {
    var g = clamp(guessFloor, 0, 0.8);
    var u = clamp((p - g) / (1 - g), 0.02, 0.98);
    return Math.log(u / (1 - u));
  }

  function skillLogitToProb(theta, guessFloor) {
    var g = clamp(guessFloor, 0, 0.8);
    return g + (1 - g) * sigmoid(theta);
  }

  function toDayKey(ms) {
    var d = new Date(Number(ms) || Date.now());
    var y = d.getFullYear();
    var m = String(d.getMonth() + 1).padStart(2, '0');
    var day = String(d.getDate()).padStart(2, '0');
    return y + '-' + m + '-' + day;
  }

  function getStorageKey(bankKey) {
    return STORAGE_PREFIX + String(bankKey) + ':v1';
  }

  function createEmptyStore(bankKey) {
    return {
      version: 4,
      bankKey: bankKey,
      roundCount: 0,
      stats: {},
      wrongIds: [],
      dailyLog: {},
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
        version: 4,
        bankKey: bankKey,
        roundCount: Math.max(0, Math.floor(Number(parsed.roundCount) || 0)),
        stats: parsed.stats && typeof parsed.stats === 'object' ? parsed.stats : {},
        wrongIds: Array.isArray(parsed.wrongIds) ? uniqueStrings(parsed.wrongIds) : [],
        dailyLog: parsed.dailyLog && typeof parsed.dailyLog === 'object' ? parsed.dailyLog : {},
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

  function pruneDailyLog(dailyLog, nowMs) {
    var keys = Object.keys(dailyLog || {}).sort();
    if (keys.length <= MAX_DAILY_DAYS) return dailyLog;
    var cutoffKey = toDayKey((nowMs || Date.now()) - MAX_DAILY_DAYS * MS_PER_DAY);
    var out = {};
    for (var i = 0; i < keys.length; i++) {
      if (keys[i] >= cutoffKey) out[keys[i]] = dailyLog[keys[i]];
    }
    return out;
  }

  function getRecentDailyActivity(store, days, nowMs) {
    var count = Math.max(1, Number(days) || 7);
    var base = typeof nowMs === 'number' ? nowMs : Date.now();
    var log = (store && store.dailyLog) || {};
    var out = [];
    for (var i = count - 1; i >= 0; i--) {
      var ts = base - i * MS_PER_DAY;
      var d = new Date(ts);
      var key = toDayKey(ts);
      out.push({
        date: key,
        label: i === 0 ? '今日' : (d.getMonth() + 1) + '/' + d.getDate(),
        count: Math.max(0, Math.floor(Number(log[key]) || 0)),
      });
    }
    return out;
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

  function getItemDifficulty(stat) {
    if (!stat || !stat.practiceCount) return 0.5;
    if (typeof stat.difficulty === 'number' && isFinite(stat.difficulty)) {
      return clamp(stat.difficulty, 0.25, 1.0);
    }
    var errRate = (stat.wrongCount || 0) / stat.practiceCount;
    return clamp(0.35 + 0.55 * errRate, 0.25, 1.0);
  }

  function getItemStability(stat) {
    if (!stat || !stat.practiceCount) return 0;
    if (typeof stat.stabilityDays === 'number' && isFinite(stat.stabilityDays) && stat.stabilityDays > 0) {
      return clamp(stat.stabilityDays, 0.25, 180);
    }
    if (stat.lastResult === 'wrong') return 0.5;
    var streak = Math.max(0, Number(stat.consecutiveCorrect) || 0);
    return clamp(1.5 * Math.pow(1.9, Math.min(streak, 5)), 0.5, 180);
  }

  /**
   * FSRS-style power-law forgetting curve: R(dt = S) === 0.90.
   */
  function estimateRetention(stat, nowMs) {
    if (!stat || !stat.practiceCount) return 0;
    var ts = Number(stat.lastAnsweredAt) || 0;
    if (!ts || !nowMs || nowMs <= ts) return 1;
    var days = (nowMs - ts) / MS_PER_DAY;
    var stability = getItemStability(stat);
    return Math.pow(1 + FSRS_FACTOR * (days / stability), FSRS_DECAY);
  }

  function getObservedMastery(stat) {
    if (!stat || !stat.practiceCount) return null;
    var pc = stat.practiceCount || 0;
    var cc = stat.correctCount || 0;
    var emp = cc / pc;
    var ewma;
    if (typeof stat.ewmaAcc === 'number' && isFinite(stat.ewmaAcc)) {
      ewma = clamp(stat.ewmaAcc, 0, 1);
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
   * Effective scheduling weight at draw time:
   * preserves exact baseWeight (1p / 6p / 0.9x / 1.1x cap 6p) while applying:
   * - FSRS spacing revisit boost (1.0x..1.55x) scaled by retention loss and item difficulty
   * - 2-round graduated cooldown (0.60x last round, 0.85x two rounds ago)
   * - optional chapter weakness multiplier (opts.weakBoost in [0.85, 1.30])
   * Always bounded to MAX_WEIGHT (6p).
   */
  function computeDrawWeight(stat, opts) {
    var base = computeQuestionWeight(stat);
    var effective = base;
    if (!opts) return base;

    if (stat && stat.practiceCount) {
      if (typeof opts.now === 'number' && opts.now > 0) {
        var retention = estimateRetention(stat, opts.now);
        var difficulty = getItemDifficulty(stat);
        var spacingBoost = 1 + (0.45 + 0.15 * difficulty) * (1 - retention);
        effective *= spacingBoost;
      }

      if (typeof opts.currentRound === 'number' && opts.currentRound > 0 && typeof stat.lastRoundId === 'number') {
        var gap = opts.currentRound - stat.lastRoundId;
        if (gap <= 1) effective *= COOLDOWN_ROUND_1;
        else if (gap === 2) effective *= COOLDOWN_ROUND_2;
      }
    }

    if (typeof opts.weakBoost === 'number' && isFinite(opts.weakBoost)) {
      effective *= clamp(opts.weakBoost, 0.85, 1.3);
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

    // FSRS-inspired dynamic difficulty & memory stability update
    var prevDiff = getItemDifficulty(prev);
    var nextDiff = isCorrect
      ? clamp(prevDiff - 0.08 * prevDiff, 0.25, 1.0)
      : clamp(prevDiff + 0.14 * (1 - prevDiff) + 0.04, 0.25, 1.0);

    var prevStab = getItemStability(prev);
    var priorR = prev && prev.practiceCount ? estimateRetention(prev, ts) : 1;
    var nextStab;
    if (!prev || !prev.practiceCount) {
      nextStab = isCorrect ? 1.5 : 0.45;
    } else if (isCorrect) {
      var growth = (1.6 - 0.7 * nextDiff) * (1 + 0.8 * (1 - priorR));
      nextStab = clamp(prevStab * (1 + growth), 0.5, 180);
    } else {
      nextStab = clamp(0.45 * Math.sqrt(Math.max(0.25, prevStab)) * (1.2 - 0.5 * nextDiff), 0.25, 30);
    }

    var nextStat = {
      practiceCount: (prev && prev.practiceCount ? prev.practiceCount : 0) + 1,
      correctCount: (prev && prev.correctCount ? prev.correctCount : 0) + (isCorrect ? 1 : 0),
      wrongCount: (prev && prev.wrongCount ? prev.wrongCount : 0) + (isCorrect ? 0 : 1),
      consecutiveCorrect: nextStreak,
      ewmaAcc: roundTo(nextEwma, 4),
      difficulty: roundTo(nextDiff, 4),
      stabilityDays: roundTo(nextStab, 3),
      weight: roundWeight(nextWeight),
      wrongBoostUsed: boostUsed,
      lastAnsweredAt: ts,
      lastRoundId: Math.max(0, Math.floor(Number(store.roundCount) || 0)),
      lastResult: isCorrect ? 'correct' : 'wrong',
    };
    store.stats[questionId] = nextStat;

    if (!store.dailyLog || typeof store.dailyLog !== 'object') store.dailyLog = {};
    var dayKey = toDayKey(ts);
    store.dailyLog[dayKey] = (store.dailyLog[dayKey] || 0) + 1;
    store.dailyLog = pruneDailyLog(store.dailyLog, ts);

    if (!isCorrect && Array.isArray(store.wrongIds) && store.wrongIds.indexOf(questionId) === -1) {
      store.wrongIds.unshift(questionId);
    }
    return nextStat;
  }

  function removeWrong(store, questionId) {
    store.wrongIds = store.wrongIds.filter(function (id) { return id !== questionId; });
  }

  /**
   * Compute per-group soft weakness boosts (1.0 neutral, up to 1.30x for weak chapters, down to 0.85x for mastered).
   */
  function computeGroupWeakBoosts(pool, stats, groupField) {
    var boosts = Object.create(null);
    if (!groupField) return boosts;
    var statMap = stats || {};
    var agg = Object.create(null);
    var totalObs = 0;
    var totalN = 0;

    for (var i = 0; i < pool.length; i++) {
      var q = pool[i];
      var g = q[groupField];
      if (!g) continue;
      if (!agg[g]) agg[g] = { n: 0, obs: 0 };
      var s = statMap[q.id];
      if (s && s.practiceCount > 0) {
        var o = getObservedMastery(s);
        agg[g].n += 1;
        agg[g].obs += o;
        totalN += 1;
        totalObs += o;
      }
    }
    if (totalN === 0) return boosts;
    var globalMean = totalObs / totalN;
    var keys = Object.keys(agg);
    for (var k = 0; k < keys.length; k++) {
      var key = keys[k];
      var gMean = (agg[key].obs + 4 * globalMean) / (agg[key].n + 4);
      boosts[key] = clamp(1 + 0.5 * (globalMean - gMean), 0.85, 1.3);
    }
    return boosts;
  }

  function pickWeightedQuestions(pool, stats, count, rng, opts) {
    var rand = typeof rng === 'function' ? rng : Math.random;
    var limit = Math.max(0, Math.min(count == null ? pool.length : count, pool.length));
    var candidates = pool.slice();
    var picked = [];
    var statMap = stats || {};
    var groupField = opts && opts.groupField ? opts.groupField : null;
    var groupPicked = Object.create(null);
    var weakBoosts = groupField ? computeGroupWeakBoosts(pool, statMap, groupField) : null;

    while (picked.length < limit && candidates.length > 0) {
      var totalWeight = 0;
      var weights = new Array(candidates.length);
      for (var i = 0; i < candidates.length; i++) {
        var item = candidates[i];
        var itemOpts = opts
          ? {
              now: opts.now,
              currentRound: opts.currentRound,
              weakBoost: weakBoosts && item[groupField] ? weakBoosts[item[groupField]] : 1,
            }
          : null;
        var w = computeDrawWeight(statMap[item.id], itemOpts);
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
   * Calibrated Pooled Beta-Binomial Hierarchical Empirical-Bayes + EWMA Recency + FSRS Retention:
   * - Eliminates Jensen bias (never transforms single 0/1 outcomes through clipped logit before averaging)
   * - Eliminates optional-stopping bias from 6p error resampling (pools raw correctCount/practiceCount counts
   *   at Global -> Type -> Chapter levels rather than averaging per-item c/n ratios!)
   * - Blends pooled chapter prior with item-level EWMA recency (0.35 weight) for learning responsiveness
   * - Decays above-guess mastery via FSRS power-law retention R_i(dt) (never lifting items already below g)
   * - Calibrated ~80% uncertainty half-width narrowing with both item coverage and chapter coverage.
   */
  function computeTypeBreakdown(pool, typeSpecs, store, nowMs) {
    var stats = (store && store.stats) || {};
    var now = typeof nowMs === 'number' ? nowMs : Date.now();
    var K_GLOBAL = 2;
    var K_TYPE = 3;
    var K_GROUP = 6;
    var ITEM_W = 0.35;
    var CI_MULT = 1.65;

    // Level 0: unbiased pooled cross-type skill above each type's guessing floor g(t)
    var globC = 0;
    var globA = 0;
    var globG = 0;
    for (var sIdx = 0; sIdx < typeSpecs.length; sIdx++) {
      var sp0 = typeSpecs[sIdx];
      for (var pIdx = 0; pIdx < pool.length; pIdx++) {
        var pq = pool[pIdx];
        if (pq.type !== sp0.type) continue;
        var ps = stats[pq.id];
        if (ps && ps.practiceCount > 0) {
          globC += ps.correctCount || 0;
          globA += ps.practiceCount || 0;
          globG += clamp(sp0.prior, 0, 0.8) * (ps.practiceCount || 0);
        }
      }
    }
    var meanRaw = globA > 0 ? globC / globA : 0.55;
    var meanG = globA > 0 ? globG / globA : 0.25;
    var uRawGlobal = clamp((meanRaw - meanG) / Math.max(0.2, 1 - meanG), 0, 1);
    var uGlobal = (globA * uRawGlobal + K_GLOBAL * 0.55) / (globA + K_GLOBAL);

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
      var g = clamp(spec.prior, 0, 0.8);
      var typePrior = g + (1 - g) * uGlobal;
      var items = pool.filter(function (q) { return q.type === spec.type; });
      var practiced = 0;
      var attempts = 0;
      var correct = 0;
      var groupAgg = Object.create(null);

      for (var j = 0; j < items.length; j++) {
        var q = items[j];
        var gKey = q.chapterId || q.groupId || '__all__';
        if (!groupAgg[gKey]) groupAgg[gKey] = { nU: 0, c: 0, a: 0 };

        var s = stats[q.id];
        if (s && s.practiceCount > 0) {
          practiced += 1;
          var pc = s.practiceCount || 0;
          var cc = s.correctCount || 0;
          attempts += pc;
          correct += cc;
          groupAgg[gKey].nU += 1;
          groupAgg[gKey].c += cc;
          groupAgg[gKey].a += pc;
        }
      }

      // Level 1: pooled Beta-Binomial type mean (zero optional-stopping bias)
      var muType = (correct + K_TYPE * typePrior) / (attempts + K_TYPE);

      // Level 2: pooled chapter/group mean shrunk toward muType
      var muGroup = Object.create(null);
      var gKeys = Object.keys(groupAgg);
      var seenGroups = 0;
      for (var gk = 0; gk < gKeys.length; gk++) {
        var key = gKeys[gk];
        if (groupAgg[key].nU > 0) seenGroups += 1;
        muGroup[key] = (groupAgg[key].c + K_GROUP * muType) / (groupAgg[key].a + K_GROUP);
      }

      // Level 3: full-pool expectation with light EWMA item responsiveness + FSRS power-law retention
      var expectedSum = 0;
      for (var m = 0; m < items.length; m++) {
        var item = items[m];
        var igKey = item.chapterId || item.groupId || '__all__';
        var priorForItem = muGroup[igKey] != null ? muGroup[igKey] : muType;
        var st = stats[item.id];
        if (st && st.practiceCount > 0) {
          var obsM = getObservedMastery(st);
          var pNow = ITEM_W * obsM + (1 - ITEM_W) * priorForItem;
          var retention = estimateRetention(st, now);
          var pFinal = pNow > g ? g + (pNow - g) * retention : pNow;
          expectedSum += pFinal;
        } else {
          expectedSum += priorForItem;
        }
      }

      var estRate = items.length > 0 ? expectedSum / items.length : typePrior;
      var coverageRatio = items.length > 0 ? practiced / items.length : 0;
      var groupCovRatio = gKeys.length > 0 ? seenGroups / gKeys.length : 0;
      var coverage = roundTo(coverageRatio * 100, 1);
      var accuracy = attempts > 0 ? roundTo((correct / attempts) * 100, 1) : null;
      var estScore = roundTo(estRate * spec.maxScore, 1);

      var typeSe = spec.maxScore
        * Math.sqrt((estRate * (1 - estRate)) / (attempts + K_TYPE))
        * (0.45 + 0.35 * (1 - coverageRatio) + 0.2 * (1 - groupCovRatio));
      var margin = roundTo(CI_MULT * typeSe, 1);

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

    var totalMargin = roundTo(CI_MULT * Math.sqrt(totalVariance), 1);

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

  /**
   * Returns practiced chapters/groups sorted from lowest accuracy to highest (for Home weak-spot badges).
   */
  function getWeakestGroups(pool, store, groupField, labelField, limit) {
    var stats = (store && store.stats) || {};
    var agg = Object.create(null);
    for (var i = 0; i < pool.length; i++) {
      var q = pool[i];
      var key = q[groupField];
      if (!key) continue;
      var s = statLookup(stats, q.id);
      if (!s) continue;
      if (!agg[key]) agg[key] = { id: key, label: q[labelField] || key, attempts: 0, correct: 0, practiced: 0 };
      agg[key].practiced += 1;
      agg[key].attempts += s.practiceCount || 0;
      agg[key].correct += s.correctCount || 0;
    }
    var list = Object.keys(agg).map(function (k) {
      var item = agg[k];
      var acc = item.attempts > 0 ? Math.round((item.correct / item.attempts) * 100) : 0;
      return { id: item.id, label: item.label, attempts: item.attempts, practiced: item.practiced, accuracy: acc };
    });
    list.sort(function (a, b) {
      if (a.accuracy !== b.accuracy) return a.accuracy - b.accuracy;
      return b.attempts - a.attempts;
    });
    return list.slice(0, limit || 3);
  }

  function statLookup(stats, id) {
    var s = stats[id];
    return s && s.practiceCount > 0 ? s : null;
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

  function computeGroupMastery(pool, stats, groupField, labelField, order) {
    var statMap = stats || {};
    var agg = Object.create(null);
    var out = [];
    var i;
    for (i = 0; i < order.length; i++) {
      var id = order[i];
      var entry = { id: id, label: '', total: 0, unseen: 0, wrong: 0, right: 0, practiced: 0 };
      agg[id] = entry;
      out.push(entry);
    }
    for (i = 0; i < pool.length; i++) {
      var q = pool[i];
      var key = q[groupField];
      var bucket = agg[key];
      if (!bucket) continue;
      if (!bucket.label) bucket.label = q[labelField] || key;
      bucket.total += 1;
      var s = statMap[q.id];
      if (!s || !s.practiceCount) {
        bucket.unseen += 1;
      } else {
        bucket.practiced += 1;
        var last = s.lastResult;
        if (last !== 'correct' && last !== 'wrong') {
          last = (s.correctCount || 0) >= (s.wrongCount || 0) ? 'correct' : 'wrong';
        }
        if (last === 'wrong') bucket.wrong += 1;
        else bucket.right += 1;
      }
    }
    return out;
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
    sigmoid: sigmoid,
    logit: logit,
    toDayKey: toDayKey,
    getStorageKey: getStorageKey,
    createEmptyStore: createEmptyStore,
    loadStore: loadStore,
    saveStore: saveStore,
    advanceRound: advanceRound,
    getRecentDailyActivity: getRecentDailyActivity,
    loadTheme: loadTheme,
    saveTheme: saveTheme,
    normalizeAnswerLetters: normalizeAnswerLetters,
    gradeQuestion: gradeQuestion,
    computeQuestionWeight: computeQuestionWeight,
    getItemDifficulty: getItemDifficulty,
    getItemStability: getItemStability,
    getObservedMastery: getObservedMastery,
    estimateRetention: estimateRetention,
    computeDrawWeight: computeDrawWeight,
    recordAnswer: recordAnswer,
    removeWrong: removeWrong,
    computeGroupWeakBoosts: computeGroupWeakBoosts,
    pickWeightedQuestions: pickWeightedQuestions,
    allocateByTypeProportion: allocateByTypeProportion,
    buildProportionalQuiz: buildProportionalQuiz,
    computeOverview: computeOverview,
    computeTypeBreakdown: computeTypeBreakdown,
    computeGroupMastery: computeGroupMastery,
    getWeakestGroups: getWeakestGroups,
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
