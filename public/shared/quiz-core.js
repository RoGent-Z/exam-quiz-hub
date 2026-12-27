/* Shared core engine for Exam Quiz Hub (works in browsers via classic <script> and Node.js via CommonJS) */
(function (root) {
  'use strict';

  var STORAGE_PREFIX = 'exam-quiz:';
  var THEME_KEY = 'exam-quiz:theme:v1';
  var DEFAULT_PREFS = {
    autoRemoveWrongAfter: 2,
    autoNextOnCorrect: false,
    showShortcuts: true,
    speakOnAnswer: false,
    shuffleOptions: false,
  };

  function getStorageKey(bankKey) {
    return STORAGE_PREFIX + String(bankKey) + ':v1';
  }

  function createEmptyStore(bankKey) {
    return {
      version: 1,
      bankKey: bankKey,
      stats: {},
      wrongIds: [],
      starredIds: [],
      history: [],
      prefs: Object.assign({}, DEFAULT_PREFS),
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
        version: 1,
        bankKey: bankKey,
        stats: parsed.stats && typeof parsed.stats === 'object' ? parsed.stats : {},
        wrongIds: Array.isArray(parsed.wrongIds) ? uniqueStrings(parsed.wrongIds) : [],
        starredIds: Array.isArray(parsed.starredIds) ? uniqueStrings(parsed.starredIds) : [],
        history: Array.isArray(parsed.history) ? parsed.history.slice(0, 100) : [],
        prefs: Object.assign({}, DEFAULT_PREFS, parsed.prefs && typeof parsed.prefs === 'object' ? parsed.prefs : {}),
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

  function normalizeFillText(value) {
    return String(value == null ? '' : value)
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[\s\u3000]+/g, '')
      .replace(/[《》「」『』“”"'‘’（）()、，。,.；;：:·\-—_!?！？]/g, '');
  }

  function normalizeEnglishSpelling(value) {
    return String(value == null ? '' : value)
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[’‘`]/g, "'")
      .replace(/[–—]/g, '-')
      .replace(/^\s+|\s+$/g, '')
      .replace(/\s+/g, ' ');
  }

  function gradeQuestion(question, userAnswer) {
    if (!question) return { isCorrect: false, normalizedUser: '', expected: '' };
    var type = question.type;

    if (type === 'single' || type === 'judge' || type === 'multi') {
      var expected = normalizeAnswerLetters(question.answer);
      var actual = normalizeAnswerLetters(userAnswer);
      return {
        isCorrect: Boolean(actual) && actual === expected,
        normalizedUser: actual,
        expected: expected,
      };
    }

    if (type === 'fill') {
      var variants = Array.isArray(question.acceptedAnswers) && question.acceptedAnswers.length
        ? question.acceptedAnswers
        : String(question.answer || '').split(/[;；]/).map(function (s) { return s.trim(); }).filter(Boolean);
      var normActual = normalizeFillText(userAnswer);
      var matched = Boolean(normActual) && variants.some(function (v) {
        return normalizeFillText(v) === normActual;
      });
      return {
        isCorrect: matched,
        normalizedUser: String(userAnswer == null ? '' : userAnswer).trim(),
        expected: variants.join(' / '),
        variants: variants,
      };
    }

    if (type === 'essay') {
      return {
        isCorrect: Boolean(userAnswer),
        normalizedUser: userAnswer ? '已掌握' : '待加强',
        expected: String(question.answer || ''),
      };
    }

    return { isCorrect: false, normalizedUser: String(userAnswer || ''), expected: String(question.answer || '') };
  }

  function gradeSpelling(question, input) {
    var expected = String(question && (question.term || question.answerText) || '').trim();
    var alt = String(question && question.answerText || '').trim();
    var normUser = normalizeEnglishSpelling(input);
    var ok = Boolean(normUser) && (
      normUser === normalizeEnglishSpelling(expected) ||
      (alt && normUser === normalizeEnglishSpelling(alt))
    );
    return {
      isCorrect: ok,
      normalizedUser: String(input == null ? '' : input).trim(),
      expected: expected || alt,
    };
  }

  function computeQuestionWeight(stat) {
    if (!stat || !stat.practiceCount) return 10;
    if ((stat.wrongCount || 0) > (stat.correctCount || 0)) return 8;
    if ((stat.correctCount || 0) <= 2) return 5;
    var streak = stat.consecutiveCorrect || 0;
    if (streak < 3) return 2;
    if (streak === 3) return 0.5;
    return 0.1;
  }

  function getMasteryStatus(stat) {
    if (!stat || !stat.practiceCount) return 'unpracticed';
    if ((stat.wrongCount || 0) > (stat.correctCount || 0) || stat.lastResult === 'wrong') return 'wrong';
    if ((stat.consecutiveCorrect || 0) >= 2 || (stat.correctCount || 0) >= 3) return 'mastered';
    return 'learning';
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

  function buildExamPaper(questions, blueprint, stats, rng, preferWeak) {
    var selected = [];
    for (var i = 0; i < blueprint.length; i++) {
      var rule = blueprint[i];
      var matching = questions.filter(function (q) { return q.type === rule.type; });
      var chosen = preferWeak
        ? pickWeightedQuestions(matching, stats, rule.count, rng)
        : shuffleArray(matching, rng).slice(0, Math.min(rule.count, matching.length));
      for (var j = 0; j < chosen.length; j++) {
        selected.push(chosen[j]);
      }
    }
    return selected;
  }

  function scoreSession(items, resultsMap, scoreRules, passThreshold) {
    var totalQuestions = items.length;
    var answeredCount = 0;
    var correctCount = 0;
    var wrongIds = [];
    var examScore = 0;
    var examMaxScore = 0;
    var byType = {};

    for (var i = 0; i < items.length; i++) {
      var q = items[i];
      var pts = scoreRules && typeof scoreRules[q.type] === 'number' ? scoreRules[q.type] : 0;
      examMaxScore += pts;
      if (!byType[q.type]) {
        byType[q.type] = { total: 0, correct: 0, score: 0, maxScore: 0 };
      }
      byType[q.type].total += 1;
      byType[q.type].maxScore += pts;

      var res = resultsMap ? resultsMap[q.id] : null;
      if (res && res.answered) {
        answeredCount += 1;
        if (res.isCorrect) {
          correctCount += 1;
          examScore += pts;
          byType[q.type].correct += 1;
          byType[q.type].score += pts;
        } else {
          wrongIds.push(q.id);
        }
      } else {
        wrongIds.push(q.id);
      }
    }

    var accuracy = totalQuestions > 0 ? Math.round((correctCount / totalQuestions) * 100) : 0;
    var answeredAccuracy = answeredCount > 0 ? Math.round((correctCount / answeredCount) * 100) : 0;
    var passed;
    if (examMaxScore > 0 && typeof passThreshold === 'number') {
      passed = examScore >= passThreshold;
    } else if (typeof passThreshold === 'number') {
      passed = accuracy >= passThreshold;
    } else {
      passed = accuracy >= 60;
    }

    return {
      totalQuestions: totalQuestions,
      answeredCount: answeredCount,
      correctCount: correctCount,
      wrongCount: totalQuestions - correctCount,
      wrongIds: wrongIds,
      accuracy: accuracy,
      answeredAccuracy: answeredAccuracy,
      examScore: examScore,
      examMaxScore: examMaxScore,
      passed: passed,
      byType: byType,
    };
  }

  function recordAnswer(store, questionId, isCorrect, now) {
    var ts = typeof now === 'number' ? now : Date.now();
    var prev = store.stats[questionId] || {
      practiceCount: 0,
      correctCount: 0,
      wrongCount: 0,
      consecutiveCorrect: 0,
      lastAnsweredAt: 0,
      lastResult: null,
    };

    var nextStat = {
      practiceCount: (prev.practiceCount || 0) + 1,
      correctCount: (prev.correctCount || 0) + (isCorrect ? 1 : 0),
      wrongCount: (prev.wrongCount || 0) + (isCorrect ? 0 : 1),
      consecutiveCorrect: isCorrect ? (prev.consecutiveCorrect || 0) + 1 : 0,
      lastAnsweredAt: ts,
      lastResult: isCorrect ? 'correct' : 'wrong',
    };
    store.stats[questionId] = nextStat;

    var autoRemove = Number(store.prefs && store.prefs.autoRemoveWrongAfter);
    var inWrong = store.wrongIds.indexOf(questionId) !== -1;
    if (!isCorrect) {
      if (!inWrong) store.wrongIds.unshift(questionId);
    } else if (inWrong && autoRemove > 0 && nextStat.consecutiveCorrect >= autoRemove) {
      store.wrongIds = store.wrongIds.filter(function (id) { return id !== questionId; });
    }
    return nextStat;
  }

  function revertPreviousAdjustment(store, questionId, prevStat, wasInWrong) {
    if (prevStat) {
      store.stats[questionId] = Object.assign({}, prevStat);
    } else {
      delete store.stats[questionId];
    }
    var idx = store.wrongIds.indexOf(questionId);
    if (wasInWrong && idx === -1) store.wrongIds.unshift(questionId);
    if (!wasInWrong && idx !== -1) store.wrongIds.splice(idx, 1);
  }

  function toggleStar(store, questionId) {
    var idx = store.starredIds.indexOf(questionId);
    if (idx === -1) {
      store.starredIds.unshift(questionId);
      return true;
    }
    store.starredIds.splice(idx, 1);
    return false;
  }

  function removeWrong(store, questionId) {
    store.wrongIds = store.wrongIds.filter(function (id) { return id !== questionId; });
  }

  function addHistory(store, entry) {
    store.history.unshift(entry);
    if (store.history.length > 100) {
      store.history = store.history.slice(0, 100);
    }
  }

  function computeOverview(questions, store) {
    var total = questions.length;
    var practiced = 0;
    var mastered = 0;
    var weak = 0;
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
        var status = getMasteryStatus(s);
        if (status === 'mastered') mastered += 1;
        else if (status === 'wrong') weak += 1;
      }
    }

    var wrongCount = (store && Array.isArray(store.wrongIds) ? store.wrongIds : [])
      .filter(function (id) { return validSet[id]; }).length;
    var starredCount = (store && Array.isArray(store.starredIds) ? store.starredIds : [])
      .filter(function (id) { return validSet[id]; }).length;

    return {
      total: total,
      practiced: practiced,
      unpracticed: total - practiced,
      mastered: mastered,
      weak: weak,
      wrongCount: wrongCount,
      starredCount: starredCount,
      totalAttempts: totalAttempts,
      totalCorrect: totalCorrect,
      accuracy: totalAttempts > 0 ? Math.round((totalCorrect / totalAttempts) * 100) : 0,
    };
  }

  function splitEssayPoints(text) {
    var raw = String(text || '').trim();
    if (!raw) return { intro: '', points: [] };
    var markers = /[①②③④⑤⑥⑦⑧⑨⑩]/;
    if (!markers.test(raw)) {
      return { intro: '', points: [raw] };
    }
    var parts = raw.split(/(?=[①②③④⑤⑥⑦⑧⑨⑩])/);
    var intro = '';
    var points = [];
    for (var i = 0; i < parts.length; i++) {
      var p = parts[i].trim();
      if (!p) continue;
      if (markers.test(p.charAt(0))) {
        points.push(p);
      } else {
        intro = intro ? intro + ' ' + p : p;
      }
    }
    return { intro: intro, points: points };
  }

  function exportBackup(store) {
    return JSON.stringify({
      format: 'exam-quiz-hub-backup',
      version: 1,
      bankKey: store.bankKey,
      exportedAt: new Date().toISOString(),
      data: {
        stats: store.stats,
        wrongIds: store.wrongIds,
        starredIds: store.starredIds,
        history: store.history,
        prefs: store.prefs,
      },
    }, null, 2);
  }

  function validateBackup(rawText, expectedBankKey, validIdList) {
    var parsed;
    try {
      parsed = JSON.parse(rawText);
    } catch (_) {
      return { ok: false, error: '备份文件不是有效的 JSON。' };
    }
    if (!parsed || typeof parsed !== 'object') {
      return { ok: false, error: '备份格式不正确。' };
    }
    if (parsed.bankKey && parsed.bankKey !== expectedBankKey) {
      return { ok: false, error: '题库不匹配：该备份属于另一个刷题站。' };
    }
    var src = parsed.data && typeof parsed.data === 'object' ? parsed.data : parsed;
    if (!src.stats || typeof src.stats !== 'object') {
      return { ok: false, error: '备份中缺少答题统计字段。' };
    }
    var validSet = Object.create(null);
    for (var i = 0; i < validIdList.length; i++) validSet[validIdList[i]] = true;

    var cleanStats = {};
    var keys = Object.keys(src.stats);
    for (var j = 0; j < keys.length; j++) {
      var k = keys[j];
      if (!validSet[k]) continue;
      var s = src.stats[k];
      if (!s || typeof s !== 'object') continue;
      cleanStats[k] = {
        practiceCount: Math.max(0, Math.floor(Number(s.practiceCount) || 0)),
        correctCount: Math.max(0, Math.floor(Number(s.correctCount) || 0)),
        wrongCount: Math.max(0, Math.floor(Number(s.wrongCount) || 0)),
        consecutiveCorrect: Math.max(0, Math.floor(Number(s.consecutiveCorrect) || 0)),
        lastAnsweredAt: Math.max(0, Math.floor(Number(s.lastAnsweredAt) || 0)),
        lastResult: s.lastResult === 'correct' || s.lastResult === 'wrong' ? s.lastResult : null,
      };
    }

    var cleanWrong = Array.isArray(src.wrongIds)
      ? uniqueStrings(src.wrongIds).filter(function (id) { return validSet[id]; })
      : [];
    var cleanStarred = Array.isArray(src.starredIds)
      ? uniqueStrings(src.starredIds).filter(function (id) { return validSet[id]; })
      : [];
    var cleanHistory = Array.isArray(src.history) ? src.history.slice(0, 100) : [];
    var cleanPrefs = Object.assign({}, DEFAULT_PREFS, src.prefs && typeof src.prefs === 'object' ? src.prefs : {});

    return {
      ok: true,
      store: {
        version: 1,
        bankKey: expectedBankKey,
        stats: cleanStats,
        wrongIds: cleanWrong,
        starredIds: cleanStarred,
        history: cleanHistory,
        prefs: cleanPrefs,
        activeSession: null,
      },
      summary: {
        statCount: Object.keys(cleanStats).length,
        wrongCount: cleanWrong.length,
        starredCount: cleanStarred.length,
        historyCount: cleanHistory.length,
      },
    };
  }

  function escapeHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatDuration(sec) {
    var total = Math.max(0, Math.floor(Number(sec) || 0));
    var m = Math.floor(total / 60);
    var s = total % 60;
    return m > 0 ? m + ' 分 ' + String(s).padStart(2, '0') + ' 秒' : s + ' 秒';
  }

  function formatDateTime(ts) {
    var d = new Date(Number(ts) || 0);
    if (isNaN(d.getTime())) return '—';
    var pad2 = function (n) { return String(n).padStart(2, '0'); };
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) +
      ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }

  var api = {
    STORAGE_PREFIX: STORAGE_PREFIX,
    THEME_KEY: THEME_KEY,
    DEFAULT_PREFS: DEFAULT_PREFS,
    getStorageKey: getStorageKey,
    createEmptyStore: createEmptyStore,
    loadStore: loadStore,
    saveStore: saveStore,
    loadTheme: loadTheme,
    saveTheme: saveTheme,
    normalizeAnswerLetters: normalizeAnswerLetters,
    normalizeFillText: normalizeFillText,
    normalizeEnglishSpelling: normalizeEnglishSpelling,
    gradeQuestion: gradeQuestion,
    gradeSpelling: gradeSpelling,
    computeQuestionWeight: computeQuestionWeight,
    getMasteryStatus: getMasteryStatus,
    shuffleArray: shuffleArray,
    pickWeightedQuestions: pickWeightedQuestions,
    buildExamPaper: buildExamPaper,
    scoreSession: scoreSession,
    recordAnswer: recordAnswer,
    revertPreviousAdjustment: revertPreviousAdjustment,
    toggleStar: toggleStar,
    removeWrong: removeWrong,
    addHistory: addHistory,
    computeOverview: computeOverview,
    splitEssayPoints: splitEssayPoints,
    exportBackup: exportBackup,
    validateBackup: validateBackup,
    escapeHtml: escapeHtml,
    formatDuration: formatDuration,
    formatDateTime: formatDateTime,
  };

  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  root.QuizCore = api;
})(typeof globalThis !== 'undefined' ? globalThis : window);
