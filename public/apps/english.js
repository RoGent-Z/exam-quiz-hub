/* 英语课文词汇填空独立刷题站 — English Cloze Standalone Quiz Application */
(function () {
  'use strict';

  var BANK_KEY = 'english';
  var Core = window.QuizCore;
  var Icons = window.QuizIcons;
  var BANK = window.EXAM_QUIZ_BANKS[BANK_KEY];
  var QUESTIONS = BANK.questions;
  var BY_ID = Object.create(null);
  QUESTIONS.forEach(function (q) { BY_ID[q.id] = q; });

  var STATUS_LABEL = {
    unpracticed: '未练',
    learning: '学习中',
    wrong: '薄弱',
    mastered: '已掌握',
  };

  var store = Core.loadStore(BANK_KEY);

  var ui = {
    view: 'home', // home | quiz | result | wrong | starred | cards | browse | history
    config: {
      groupId: 'all',
      practiceType: 'choice', // choice | spelling
      order: 'smart', // smart | sequential | random
      count: '20',
      preferWeakExam: true,
    },
    session: null,
    lastResult: null,
    wrongFilter: '',
    starredFilter: '',
    showListAnswers: false,
    cards: {
      groupId: 'all',
      status: 'all',
      index: 0,
      revealed: false,
      fillSentence: false,
    },
    browse: {
      search: '',
      groupId: 'all',
      status: 'all',
      showAnswers: true,
      page: 1,
      pageSize: 25,
    },
    timerHandle: null,
    toastHandle: null,
    autoNextHandle: null,
  };

  var appEl = null;
  var hostCtx = null;
  var mounted = false;
  var lastNotifiedView = null;
  var canSpeak = typeof window !== 'undefined' && 'speechSynthesis' in window && typeof window.SpeechSynthesisUtterance === 'function';

  function speakText(text) {
    if (!canSpeak) {
      showToast('当前浏览器不支持语音朗读');
      return;
    }
    try {
      window.speechSynthesis.cancel();
      var utter = new window.SpeechSynthesisUtterance(String(text || ''));
      utter.lang = 'en-US';
      utter.rate = 0.94;
      var voices = window.speechSynthesis.getVoices ? window.speechSynthesis.getVoices() : [];
      var enVoice = voices.find(function (v) { return /^en(-|_)/i.test(v.lang); });
      if (enVoice) utter.voice = enVoice;
      window.speechSynthesis.speak(utter);
    } catch (_) {
      showToast('朗读启动失败');
    }
  }

  function showToast(msg) {
    if (hostCtx && hostCtx.showToast) hostCtx.showToast(msg);
  }

  function persist() {
    Core.saveStore(BANK_KEY, store);
  }

  function clearAutoNext() {
    if (ui.autoNextHandle) {
      clearTimeout(ui.autoNextHandle);
      ui.autoNextHandle = null;
    }
  }

  function stopTimer() {
    if (ui.timerHandle) {
      clearInterval(ui.timerHandle);
      ui.timerHandle = null;
    }
  }

  function startTimer() {
    stopTimer();
    ui.timerHandle = setInterval(function () {
      if (ui.view !== 'quiz' || !ui.session) {
        stopTimer();
        return;
      }
      var el = document.getElementById('quizTimerText');
      if (el) el.textContent = Core.formatDuration(getSessionElapsedSec(ui.session));
    }, 1000);
  }

  function getSessionElapsedSec(sess) {
    if (!sess) return 0;
    return Math.max(0, Math.floor((Date.now() - sess.startedAt) / 1000) + (sess.elapsedOffset || 0));
  }

  function saveActiveSession() {
    if (!ui.session) {
      store.activeSession = null;
    } else {
      store.activeSession = {
        mode: ui.session.mode,
        practiceType: ui.session.practiceType,
        title: ui.session.title,
        isExam: ui.session.isExam,
        scoreRules: ui.session.scoreRules || null,
        passScore: ui.session.passScore,
        itemIds: ui.session.itemIds.slice(),
        index: ui.session.index,
        drafts: ui.session.drafts,
        results: ui.session.results,
        hints: ui.session.hints || {},
        optionOrders: ui.session.optionOrders,
        elapsedOffset: getSessionElapsedSec(ui.session),
        savedAt: Date.now(),
      };
    }
    persist();
  }

  function resumeActiveSession() {
    var saved = store.activeSession;
    if (!saved || !Array.isArray(saved.itemIds) || !saved.itemIds.length) return;
    var validIds = saved.itemIds.filter(function (id) { return Boolean(BY_ID[id]); });
    if (!validIds.length) {
      store.activeSession = null;
      persist();
      return;
    }
    ui.session = {
      mode: saved.mode || 'smart',
      practiceType: saved.practiceType || 'choice',
      title: saved.title || '继续练习',
      isExam: Boolean(saved.isExam),
      scoreRules: saved.scoreRules || null,
      passScore: typeof saved.passScore === 'number' ? saved.passScore : 60,
      itemIds: validIds,
      index: Math.min(Math.max(0, saved.index || 0), validIds.length - 1),
      drafts: saved.drafts || {},
      results: saved.results || {},
      hints: saved.hints || {},
      optionOrders: saved.optionOrders || {},
      startedAt: Date.now(),
      elapsedOffset: saved.elapsedOffset || 0,
    };
    ui.view = 'quiz';
    startTimer();
    render();
  }

  function buildOptionOrders(items, shouldShuffle) {
    var orders = {};
    items.forEach(function (q) {
      var keys = Object.keys(q.options || {});
      orders[q.id] = shouldShuffle ? Core.shuffleArray(keys) : keys;
    });
    return orders;
  }

  function getOptionOrder(q, sess) {
    if (sess && sess.optionOrders && sess.optionOrders[q.id]) return sess.optionOrders[q.id];
    return Object.keys(q.options || {});
  }

  function mapOrigToDisplay(orderKeys, origLetter) {
    var idx = orderKeys.indexOf(origLetter);
    return idx >= 0 ? String.fromCharCode(65 + idx) : origLetter;
  }

  function fillSentenceText(title, word) {
    return String(title || '').replace(/_{2,}/, word);
  }

  function renderBlankSentence(title, slotText, slotClass) {
    var esc = Core.escapeHtml(title);
    var slot = slotText
      ? '<span class="blank-slot ' + (slotClass || '') + '">' + Core.escapeHtml(slotText) + '</span>'
      : '<span class="blank-slot">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</span>';
    return esc.replace(/_{2,}/, slot);
  }

  function makeLengthHint(term) {
    return String(term || '')
      .split(/\s+/)
      .map(function (w) { return w.length + ' 字母'; })
      .join(' + ');
  }

  function makeFirstLetterHint(term) {
    return String(term || '')
      .split(/\s+/)
      .map(function (w) { return w.length <= 1 ? w : w.charAt(0) + ' ' + '_ '.repeat(w.length - 1).trim(); })
      .join('   ');
  }

  function startSession(opts) {
    var items = opts.items || [];
    if (!items.length) {
      showToast('当前筛选条件下没有题目');
      return;
    }
    clearAutoNext();
    ui.session = {
      mode: opts.mode || 'smart',
      practiceType: opts.practiceType || 'choice',
      title: opts.title || '词汇填空练习',
      isExam: Boolean(opts.isExam),
      scoreRules: opts.scoreRules || null,
      passScore: typeof opts.passScore === 'number' ? opts.passScore : 60,
      itemIds: items.map(function (q) { return q.id; }),
      index: 0,
      drafts: {},
      results: {},
      hints: {},
      optionOrders: buildOptionOrders(items, Boolean(store.prefs.shuffleOptions)),
      startedAt: Date.now(),
      elapsedOffset: 0,
    };
    saveActiveSession();
    ui.view = 'quiz';
    startTimer();
    render();
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  function startCustomPractice() {
    var pool = QUESTIONS.filter(function (q) {
      return ui.config.groupId === 'all' || q.groupId === ui.config.groupId;
    });
    var count = ui.config.count === 'all' ? pool.length : Math.min(Number(ui.config.count), pool.length);
    var picked;
    if (ui.config.order === 'sequential') picked = pool.slice(0, count);
    else if (ui.config.order === 'random') picked = Core.shuffleArray(pool).slice(0, count);
    else picked = Core.pickWeightedQuestions(pool, store.stats, count);

    var g = BANK.groups.find(function (x) { return x.id === ui.config.groupId; });
    var gLabel = g ? g.label : '全部词库';
    var typeLabel = ui.config.practiceType === 'spelling' ? '拼写默写' : '选择填空';
    startSession({
      mode: ui.config.practiceType === 'spelling' ? 'spelling' : ui.config.order,
      practiceType: ui.config.practiceType,
      title: gLabel + ' · ' + typeLabel,
      items: picked,
      isExam: false,
    });
  }

  function startGroup(groupId) {
    var g = BANK.groups.find(function (x) { return x.id === groupId; });
    var pool = QUESTIONS.filter(function (q) { return q.groupId === groupId; });
    startSession({
      mode: 'smart',
      practiceType: ui.config.practiceType,
      title: (g ? g.label + '（' + g.rangeLabel + '）' : '分组练习'),
      items: Core.pickWeightedQuestions(pool, store.stats, pool.length),
      isExam: false,
    });
  }

  function startMockExam(preset) {
    var count = preset === 'quick' ? 20 : 50;
    var title = preset === 'quick' ? '快速测验（40 分卷）' : '标准模拟卷（100 分卷）';
    var passScore = preset === 'quick' ? 24 : 60;
    var picked = Core.buildExamPaper(QUESTIONS, [{ type: 'single', count: count }], store.stats, Math.random, ui.config.preferWeakExam);
    startSession({
      mode: 'exam',
      practiceType: 'choice',
      title: title,
      items: picked,
      isExam: true,
      scoreRules: { single: 2 },
      passScore: passScore,
    });
  }

  function submitPracticeItem(q, userAnswer) {
    var sess = ui.session;
    if (!sess || sess.results[q.id]) return;
    var graded = sess.practiceType === 'spelling'
      ? Core.gradeSpelling(q, userAnswer)
      : Core.gradeQuestion(q, userAnswer);
    Core.recordAnswer(store, q.id, graded.isCorrect);
    sess.drafts[q.id] = userAnswer;
    sess.results[q.id] = {
      answered: true,
      isCorrect: graded.isCorrect,
      userAnswer: graded.normalizedUser,
      expected: graded.expected,
      recorded: true,
    };
    saveActiveSession();
    render();

    if (store.prefs.speakOnAnswer && canSpeak) {
      speakText(q.term || q.answerText);
    }

    if (graded.isCorrect && store.prefs.autoNextOnCorrect && !sess.isExam && sess.index < sess.itemIds.length - 1) {
      clearAutoNext();
      ui.autoNextHandle = setTimeout(function () {
        if (ui.view === 'quiz' && ui.session === sess && sess.index < sess.itemIds.length - 1) {
          sess.index += 1;
          saveActiveSession();
          render();
        }
      }, 700);
    }
  }

  function finishSession() {
    var sess = ui.session;
    if (!sess) return;
    clearAutoNext();
    stopTimer();
    var items = sess.itemIds.map(function (id) { return BY_ID[id]; }).filter(Boolean);
    var elapsed = getSessionElapsedSec(sess);

    if (sess.isExam) {
      items.forEach(function (q) {
        if (sess.results[q.id] && sess.results[q.id].recorded) return;
        var draft = sess.drafts[q.id];
        if (draft) {
          var g = Core.gradeQuestion(q, draft);
          Core.recordAnswer(store, q.id, g.isCorrect);
          sess.results[q.id] = { answered: true, isCorrect: g.isCorrect, userAnswer: g.normalizedUser, expected: g.expected, recorded: true };
        } else {
          sess.results[q.id] = { answered: false, isCorrect: false, userAnswer: '', expected: q.answer, recorded: false };
        }
      });
    }

    var summary = Core.scoreSession(items, sess.results, sess.scoreRules, sess.isExam ? sess.passScore : 60);
    Core.addHistory(store, {
      id: 'h-' + Date.now(),
      timestamp: Date.now(),
      mode: sess.mode,
      title: sess.title,
      isExam: sess.isExam,
      totalQuestions: summary.totalQuestions,
      answeredCount: summary.answeredCount,
      correctCount: summary.correctCount,
      accuracy: summary.accuracy,
      examScore: sess.isExam ? summary.examScore : null,
      examMaxScore: sess.isExam ? summary.examMaxScore : null,
      passed: summary.passed,
      durationSec: elapsed,
      wrongIds: summary.wrongIds.slice(),
    });

    ui.lastResult = {
      title: sess.title,
      isExam: sess.isExam,
      practiceType: sess.practiceType,
      passScore: sess.passScore,
      durationSec: elapsed,
      summary: summary,
      items: items,
      results: sess.results,
      optionOrders: sess.optionOrders,
    };

    ui.session = null;
    store.activeSession = null;
    persist();
    ui.view = 'result';
    render();
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  function getCardPool() {
    return QUESTIONS.filter(function (q) {
      if (ui.cards.groupId !== 'all' && q.groupId !== ui.cards.groupId) return false;
      if (ui.cards.status !== 'all') {
        if (ui.cards.status === 'starred') {
          if (store.starredIds.indexOf(q.id) === -1) return false;
        } else if (Core.getMasteryStatus(store.stats[q.id]) !== ui.cards.status) {
          return false;
        }
      }
      return true;
    });
  }

  function getFilteredBrowse() {
    var kw = ui.browse.search.trim().toLowerCase();
    return QUESTIONS.filter(function (q) {
      if (ui.browse.groupId !== 'all' && q.groupId !== ui.browse.groupId) return false;
      if (ui.browse.status !== 'all') {
        if (ui.browse.status === 'starred') {
          if (store.starredIds.indexOf(q.id) === -1) return false;
        } else if (Core.getMasteryStatus(store.stats[q.id]) !== ui.browse.status) {
          return false;
        }
      }
      if (kw) {
        var hay = [q.term, q.meaning, q.title, q.answerText].concat(Object.values(q.options || {})).join(' ').toLowerCase();
        if (hay.indexOf(kw) === -1) return false;
      }
      return true;
    });
  }

  function renderHeader() {
    var wrongCount = store.wrongIds.filter(function (id) { return Boolean(BY_ID[id]); }).length;
    var starCount = store.starredIds.filter(function (id) { return Boolean(BY_ID[id]); }).length;
    var tabs = [
      { id: 'home', label: '概览' },
      { id: 'wrong', label: '错题本', badge: wrongCount },
      { id: 'starred', label: '收藏', badge: starCount },
      { id: 'cards', label: '词汇卡' },
      { id: 'browse', label: '词库' },
      { id: 'history', label: '历史' },
    ];
    return (
      '<nav class="subnav-bar" aria-label="英语词汇功能分页">' +
        '<div class="subnav-inner">' +
          tabs.map(function (t) {
            var active = ui.view === t.id || (ui.view === 'quiz' && t.id === 'home') || (ui.view === 'result' && t.id === 'home');
            return '<button type="button" class="subnav-tab ' + (active ? 'is-active' : '') + '" data-nav="' + t.id + '">' +
              Core.escapeHtml(t.label) +
              (typeof t.badge === 'number' && t.badge > 0 ? '<span class="tab-badge">' + t.badge + '</span>' : '') +
            '</button>';
          }).join('') +
        '</div>' +
      '</nav>'
    );
  }

  function renderHome() {
    var ov = Core.computeOverview(QUESTIONS, store);
    var pct = ov.total > 0 ? Math.round((ov.practiced / ov.total) * 100) : 0;
    var resumeHtml = '';
    if (store.activeSession && Array.isArray(store.activeSession.itemIds) && store.activeSession.itemIds.length) {
      var s = store.activeSession;
      var done = s.isExam
        ? Object.keys(s.drafts || {}).filter(function (k) { return Boolean(s.drafts[k]); }).length
        : Object.keys(s.results || {}).length;
      resumeHtml =
        '<div class="resume-banner">' +
          '<div class="resume-text">' +
            '<span class="resume-title">上次未完成：' + Core.escapeHtml(s.title || '词汇练习') + '</span>' +
            '<span class="resume-sub">当前第 ' + ((s.index || 0) + 1) + ' / ' + s.itemIds.length + ' 题 · 已作答 ' + done + ' 题</span>' +
          '</div>' +
          '<div class="hero-actions">' +
            '<button type="button" class="btn btn-primary btn-sm" data-action="resumeSession">继续练习</button>' +
            '<button type="button" class="btn btn-secondary btn-sm" data-action="discardSession">放弃</button>' +
          '</div>' +
        '</div>';
    }

    var groupOptions = '<option value="all">全部词库（475 题）</option>' +
      BANK.groups.map(function (g) {
        return '<option value="' + g.id + '" ' + (ui.config.groupId === g.id ? 'selected' : '') + '>' +
          g.label + '（' + g.rangeLabel + ' · ' + g.total + ' 题）</option>';
      }).join('');

    var groupCards = BANK.groups.map(function (g) {
      var items = QUESTIONS.filter(function (q) { return q.groupId === g.id; });
      var practiced = 0;
      var mastered = 0;
      items.forEach(function (q) {
        var s = store.stats[q.id];
        if (s && s.practiceCount > 0) practiced += 1;
        if (Core.getMasteryStatus(s) === 'mastered') mastered += 1;
      });
      var gp = g.total > 0 ? Math.round((practiced / g.total) * 100) : 0;
      return (
        '<button type="button" class="chapter-card" data-start-group="' + g.id + '">' +
          '<div class="chapter-card-top">' +
            '<span class="chapter-name">' + g.label + '（' + g.rangeLabel + '）</span>' +
            '<span class="chapter-count">' + g.total + ' 题</span>' +
          '</div>' +
          '<div class="progress-track"><div class="progress-fill" style="width:' + gp + '%"></div></div>' +
          '<div class="chapter-meta">' +
            '<span>已练 ' + practiced + ' / ' + g.total + '</span>' +
            '<span>已掌握 ' + mastered + '</span>' +
          '</div>' +
        '</button>'
      );
    }).join('');

    return (
      '<main class="app-main">' +
        resumeHtml +
        '<section class="hero-band">' +
          '<div class="panel hero-intro en-hero-card">' +
            '<div>' +
              '<div class="hero-eyebrow">ENGLISH VOCABULARY · 475 ITEMS</div>' +
              '<h1 class="hero-heading">英语课文词汇填空</h1>' +
            '</div>' +
            '<div class="hero-actions">' +
              '<button type="button" class="btn btn-primary btn-lg" data-action="quickChoice">' +
                Icons.icon('spark', { size: 17 }) + '智能填空 20 题</button>' +
              '<button type="button" class="btn btn-secondary btn-lg" data-action="quickSpelling">' +
                Icons.icon('edit', { size: 17 }) + '拼写默写 20 题</button>' +
              '<button type="button" class="btn btn-secondary btn-lg" data-start-exam="standard">' +
                Icons.icon('award', { size: 17 }) + '模拟测验 100 分</button>' +
            '</div>' +
          '</div>' +
          '<div class="stats-grid">' +
            '<div class="panel stat-card">' +
              '<span class="stat-label">已练词汇</span>' +
              '<span class="stat-value">' + ov.practiced + '</span>' +
              '<span class="stat-meta">共 ' + ov.total + ' 题（' + pct + '%）</span>' +
            '</div>' +
            '<div class="panel stat-card">' +
              '<span class="stat-label">已掌握</span>' +
              '<span class="stat-value">' + ov.mastered + '</span>' +
              '<span class="stat-meta">连对 2 次或对 3 次以上</span>' +
            '</div>' +
            '<div class="panel stat-card">' +
              '<span class="stat-label">累计正确率</span>' +
              '<span class="stat-value">' + ov.accuracy + '%</span>' +
              '<span class="stat-meta">作答 ' + ov.totalAttempts + ' 次</span>' +
            '</div>' +
            '<div class="panel stat-card">' +
              '<span class="stat-label">待巩固错题</span>' +
              '<span class="stat-value">' + ov.wrongCount + '</span>' +
              '<span class="stat-meta">收藏 ' + ov.starredCount + ' 词</span>' +
            '</div>' +
          '</div>' +
        '</section>' +

        '<section class="panel panel-pad" style="margin-bottom:22px">' +
          '<div class="section-row">' +
            '<h2 class="section-title">专项练习配置</h2>' +
            '<button type="button" class="btn btn-primary" data-action="startCustom">' +
              Icons.icon('arrowRight', { size: 16 }) + '开始练习</button>' +
          '</div>' +
          '<div class="config-grid">' +
            '<label class="field"><span class="field-label">词汇分组</span>' +
              '<select class="select-input" id="cfgGroup">' + groupOptions + '</select>' +
            '</label>' +
            '<label class="field"><span class="field-label">作答模式</span>' +
              '<select class="select-input" id="cfgType">' +
                '<option value="choice" ' + (ui.config.practiceType === 'choice' ? 'selected' : '') + '>选择题填空（四选一）</option>' +
                '<option value="spelling" ' + (ui.config.practiceType === 'spelling' ? 'selected' : '') + '>拼写默写（看释义填词）</option>' +
              '</select>' +
            '</label>' +
            '<label class="field"><span class="field-label">抽题方式</span>' +
              '<select class="select-input" id="cfgOrder">' +
                '<option value="smart" ' + (ui.config.order === 'smart' ? 'selected' : '') + '>智能加权（优先未练与错题）</option>' +
                '<option value="sequential" ' + (ui.config.order === 'sequential' ? 'selected' : '') + '>按顺序练习</option>' +
                '<option value="random" ' + (ui.config.order === 'random' ? 'selected' : '') + '>随机抽取</option>' +
              '</select>' +
            '</label>' +
            '<label class="field"><span class="field-label">本次题数</span>' +
              '<select class="select-input" id="cfgCount">' +
                ['10', '20', '30', '50', 'all'].map(function (n) {
                  return '<option value="' + n + '" ' + (ui.config.count === n ? 'selected' : '') + '>' + (n === 'all' ? '全部题目' : n + ' 题') + '</option>';
                }).join('') +
              '</select>' +
            '</label>' +
          '</div>' +
          '<div class="en-exam-grid">' +
            '<div class="en-exam-box">' +
              '<div>' +
                '<div class="en-exam-title">标准模拟卷 · 满分 100 分</div>' +
                '<div class="en-exam-desc">50 道词汇填空 × 2 分，60 分及格，交卷统一评分</div>' +
              '</div>' +
              '<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">' +
                '<label class="toggle-line"><input type="checkbox" id="cfgPreferWeak" ' + (ui.config.preferWeakExam ? 'checked' : '') + ' />优先薄弱词</label>' +
                '<button type="button" class="btn btn-secondary btn-sm" data-start-exam="standard">进入模考</button>' +
              '</div>' +
            '</div>' +
            '<div class="en-exam-box">' +
              '<div>' +
                '<div class="en-exam-title">快速测验 · 满分 40 分</div>' +
                '<div class="en-exam-desc">20 道词汇填空 × 2 分，24 分及格</div>' +
              '</div>' +
              '<div style="display:flex;justify-content:flex-end">' +
                '<button type="button" class="btn btn-secondary btn-sm" data-start-exam="quick">开始测验</button>' +
              '</div>' +
            '</div>' +
          '</div>' +
        '</section>' +

        '<section>' +
          '<div class="section-row">' +
            '<h2 class="section-title">按组直达（每 50 词一组）</h2>' +
            '<span class="stat-meta">遵循上方“作答模式”设置</span>' +
          '</div>' +
          '<div class="chapter-grid">' + groupCards + '</div>' +
        '</section>' +
      '</main>'
    );
  }

  function renderQuiz() {
    var sess = ui.session;
    if (!sess) return renderHome();
    var q = BY_ID[sess.itemIds[sess.index]];
    if (!q) return renderHome();

    var isStarred = store.starredIds.indexOf(q.id) !== -1;
    var orderKeys = getOptionOrder(q, sess);
    var res = sess.results[q.id] || null;
    var draft = sess.drafts[q.id];
    var isSpelling = sess.practiceType === 'spelling';
    var hintState = (sess.hints && sess.hints[q.id]) || {};

    var slotWord = '';
    var slotCls = '';
    if (res && !sess.isExam) {
      slotWord = q.answerText;
      slotCls = res.isCorrect ? 'is-ok' : 'is-bad';
    } else if (sess.isExam && draft && q.options[draft]) {
      slotWord = q.options[draft];
    }

    var bodyHtml = '';
    if (isSpelling) {
      bodyHtml =
        '<div class="en-meaning-box">' +
          '<span class="en-meaning-text">释义：' + Core.escapeHtml(q.meaning) + '</span>' +
          '<div class="hero-actions">' +
            '<button type="button" class="speak-btn" data-speak="' + Core.escapeHtml(q.term) + '">' + Icons.icon('volume', { size: 14 }) + '听发音</button>' +
          '</div>' +
        '</div>' +
        '<div class="fill-row">' +
          '<input type="text" class="fill-input" id="spellInput" placeholder="输入英文单词或短语…" value="' + Core.escapeHtml(typeof draft === 'string' ? draft : '') + '" ' + (res ? 'disabled' : '') + ' autocomplete="off" spellcheck="false" />' +
          (res ? '' : '<button type="button" class="btn btn-primary" data-action="submitSpell">提交核对</button>') +
        '</div>' +
        (!res
          ? '<div class="en-hint-row">' +
              '<button type="button" class="btn btn-ghost btn-sm" data-hint="len">词长提示</button>' +
              '<button type="button" class="btn btn-ghost btn-sm" data-hint="first">首字母提示</button>' +
              (hintState.len ? '<span class="en-hint-pill">' + makeLengthHint(q.term) + '</span>' : '') +
              (hintState.first ? '<span class="en-hint-pill">' + Core.escapeHtml(makeFirstLetterHint(q.term)) + '</span>' : '') +
            '</div>'
          : '');
    } else {
      bodyHtml = '<div class="options-list">' +
        orderKeys.map(function (origKey, dispIdx) {
          var dispLetter = String.fromCharCode(65 + dispIdx);
          var isSelected = draft === origKey;
          var cls = 'option-btn';
          var disabled = '';
          if (res && !sess.isExam) {
            disabled = ' disabled';
            var isCorrectOpt = origKey === q.answer;
            if (isSelected && isCorrectOpt) cls += ' is-correct';
            else if (isSelected && !isCorrectOpt) cls += ' is-wrong';
            else if (!isSelected && isCorrectOpt) cls += ' is-missed';
          } else if (isSelected) {
            cls += ' is-selected';
          }
          return (
            '<button type="button" class="' + cls + '" data-option="' + origKey + '"' + disabled + '>' +
              '<span class="option-key">' + dispLetter + '</span>' +
              '<span class="option-text en-option-word">' + Core.escapeHtml(q.options[origKey]) + '</span>' +
            '</button>'
          );
        }).join('') +
      '</div>';
    }

    var feedbackHtml = '';
    if (res && !sess.isExam) {
      var fullSentence = fillSentenceText(q.title, q.answerText);
      feedbackHtml =
        '<div class="feedback-box ' + (res.isCorrect ? 'is-ok' : 'is-bad') + '">' +
          '<div class="feedback-head">' +
            '<span>' + (res.isCorrect ? '回答正确' : '回答有误') + '</span>' +
            '<div class="hero-actions">' +
              '<button type="button" class="speak-btn" data-speak="' + Core.escapeHtml(q.term) + '">' + Icons.icon('volume', { size: 14 }) + '朗读词汇</button>' +
              '<button type="button" class="speak-btn" data-speak="' + Core.escapeHtml(fullSentence) + '">' + Icons.icon('volume', { size: 14 }) + '朗读整句</button>' +
            '</div>' +
          '</div>' +
          '<div class="feedback-body">' +
            '<div>' +
              (isSpelling ? '你的拼写：<strong>' + Core.escapeHtml(res.userAnswer || '（未填）') + '</strong> · ' : '') +
              '<strong>' + Core.escapeHtml(q.term) + '</strong> — ' + Core.escapeHtml(q.meaning) +
            '</div>' +
          '</div>' +
        '</div>';
    }

    var answeredCount = sess.itemIds.filter(function (id) {
      return sess.isExam ? Boolean(sess.drafts[id]) : Boolean(sess.results[id]);
    }).length;

    var navDots = sess.itemIds.map(function (id, idx) {
      var cls = 'nav-dot';
      if (idx === sess.index) cls += ' is-current';
      if (sess.isExam) {
        if (sess.drafts[id]) cls += ' is-pending';
      } else if (sess.results[id]) {
        cls += sess.results[id].isCorrect ? ' is-ok' : ' is-bad';
      }
      return '<button type="button" class="' + cls + '" data-jump="' + idx + '">' + (idx + 1) + '</button>';
    }).join('');

    var isLast = sess.index === sess.itemIds.length - 1;
    var shortcutHint = store.prefs.showShortcuts
      ? '<div class="shortcut-hint">' +
          (isSpelling ? '<span><kbd>Enter</kbd> 提交/下一题</span>' : '<span><kbd>A–D</kbd> / <kbd>1–4</kbd> 选答案</span><span><kbd>Enter</kbd> 下一题</span>') +
          '<span><kbd>←</kbd> <kbd>→</kbd> 切题</span>' +
          '<span><kbd>R</kbd> 朗读</span>' +
          '<span><kbd>S</kbd> 收藏</span>' +
        '</div>'
      : '';

    return (
      '<main class="app-main">' +
        '<div class="quiz-topbar">' +
          '<div class="quiz-meta-left">' +
            '<button type="button" class="btn btn-secondary btn-sm" data-action="pauseAndHome">' + Icons.icon('arrowLeft', { size: 15 }) + '暂存返回</button>' +
            '<span class="quiz-tag">' + Core.escapeHtml(sess.title) + '</span>' +
            '<span class="quiz-tag quiz-tag-muted tabular">第 ' + (sess.index + 1) + ' / ' + sess.itemIds.length + ' 题</span>' +
          '</div>' +
          '<div class="quiz-meta-left">' +
            '<span class="quiz-timer">' + Icons.icon('clock', { size: 15 }) + '<span id="quizTimerText">' + Core.formatDuration(getSessionElapsedSec(sess)) + '</span></span>' +
            '<button type="button" class="btn btn-primary btn-sm" data-action="finishQuiz">' + (sess.isExam ? '交卷评分' : '结束本轮') + '</button>' +
          '</div>' +
        '</div>' +

        '<div class="progress-track" style="margin-bottom:18px"><div class="progress-fill" style="width:' + Math.round((answeredCount / sess.itemIds.length) * 100) + '%"></div></div>' +

        '<div class="quiz-layout">' +
          '<section class="panel question-card">' +
            '<div class="browse-item-head">' +
              '<div class="browse-tags">' +
                '<span class="quiz-tag">' + (isSpelling ? '拼写默写' : '选择填空') + (sess.isExam && sess.scoreRules ? ' · ' + sess.scoreRules.single + '分' : '') + '</span>' +
                '<span class="quiz-tag quiz-tag-muted">' + Core.escapeHtml(q.group) + '</span>' +
                '<span class="stat-meta tabular">#' + q.order + '</span>' +
              '</div>' +
              '<button type="button" class="star-btn ' + (isStarred ? 'is-starred' : '') + '" data-star="' + q.id + '">' +
                Icons.icon('star', { size: 14, filled: isStarred }) + (isStarred ? '已收藏' : '收藏') +
              '</button>' +
            '</div>' +
            '<div class="question-stem en-sentence">' + renderBlankSentence(q.title, slotWord, slotCls) + '</div>' +
            bodyHtml +
            feedbackHtml +
            '<div class="quiz-footer">' +
              '<div class="quiz-footer-left">' +
                '<button type="button" class="btn btn-secondary" data-action="prevQ" ' + (sess.index === 0 ? 'disabled' : '') + '>' + Icons.icon('chevronLeft', { size: 16 }) + '上一题</button>' +
              '</div>' +
              '<div class="quiz-footer-right">' +
                (isLast
                  ? '<button type="button" class="btn btn-primary" data-action="finishQuiz">' + (sess.isExam ? '交卷查看成绩' : '查看本轮结算') + '</button>'
                  : '<button type="button" class="btn btn-primary" data-action="nextQ">下一题' + Icons.icon('chevronRight', { size: 16 }) + '</button>') +
              '</div>' +
            '</div>' +
            shortcutHint +
          '</section>' +

          '<aside class="panel quiz-sidebar">' +
            '<div class="sidebar-head">' +
              '<span>题号导航</span>' +
              '<span>' + answeredCount + ' / ' + sess.itemIds.length + '</span>' +
            '</div>' +
            '<div class="nav-grid">' + navDots + '</div>' +
            '<div class="sidebar-legend">' +
              (sess.isExam
                ? '<span><i class="legend-dot" style="background:var(--accent)"></i>已作答</span><span><i class="legend-dot" style="background:var(--border)"></i>未作答</span>'
                : '<span><i class="legend-dot" style="background:var(--ok)"></i>正确</span><span><i class="legend-dot" style="background:var(--bad)"></i>错误</span>') +
            '</div>' +
          '</aside>' +
        '</div>' +
      '</main>'
    );
  }

  function renderResult() {
    var r = ui.lastResult;
    if (!r) return renderHome();
    var s = r.summary;
    var ringNum = r.isExam ? s.examScore : s.accuracy + '%';
    var ringDen = r.isExam ? '满分 ' + s.examMaxScore + ' 分' : '正确率';
    var verdict = r.isExam
      ? (s.passed ? '已通过及格线（' + r.passScore + ' 分）' : '未达及格线（' + r.passScore + ' 分）')
      : (s.accuracy >= 80 ? '词汇掌握良好' : s.accuracy >= 60 ? '继续巩固错词' : '建议重练本轮错词');

    var wrongItems = r.items.filter(function (q) { return s.wrongIds.indexOf(q.id) !== -1; });
    var reviewHtml = wrongItems.length
      ? wrongItems.map(function (q) {
          var res = r.results[q.id] || {};
          var ord = r.optionOrders[q.id] || Object.keys(q.options || {});
          var userStr = res.answered
            ? (r.practiceType === 'spelling' ? res.userAnswer : mapOrigToDisplay(ord, res.userAnswer) + ' (' + (q.options[res.userAnswer] || '') + ')')
            : '未作答';
          return (
            '<div class="browse-item">' +
              '<div class="browse-item-head">' +
                '<div class="browse-tags">' +
                  '<span class="en-word-tag">' + Core.escapeHtml(q.term) + '</span>' +
                  '<span class="stat-meta">' + Core.escapeHtml(q.meaning) + '</span>' +
                '</div>' +
                '<button type="button" class="speak-btn" data-speak="' + Core.escapeHtml(q.term) + '">' + Icons.icon('volume', { size: 14 }) + '朗读</button>' +
              '</div>' +
              '<div class="browse-stem" style="font-family:Georgia,serif">' + renderBlankSentence(q.title, q.answerText, 'is-ok') + '</div>' +
              '<div class="browse-answer-bar">' +
                '你的作答：<strong style="color:var(--bad)">' + Core.escapeHtml(userStr) + '</strong> &nbsp;·&nbsp; ' +
                '正确词汇：<strong style="color:var(--ok)">' + Core.escapeHtml(q.answerText) + '</strong>' +
              '</div>' +
            '</div>'
          );
        }).join('')
      : '<div class="panel empty-state"><div class="empty-state-title">全部答对</div><div>本轮没有错词需要复盘。</div></div>';

    return (
      '<main class="app-main is-narrow">' +
        '<section class="panel result-hero">' +
          '<div class="score-ring ' + (s.passed ? 'is-pass' : 'is-fail') + '">' +
            '<span class="score-ring-num">' + ringNum + '</span>' +
            '<span class="score-ring-den">' + ringDen + '</span>' +
          '</div>' +
          '<div>' +
            '<div class="hero-eyebrow">' + Core.escapeHtml(r.title) + '</div>' +
            '<h1 class="hero-heading" style="font-size:26px">' + verdict + '</h1>' +
            '<div class="result-metrics">' +
              (r.isExam ? '<div class="mini-metric"><div class="mini-metric-label">卷面得分</div><div class="mini-metric-val">' + s.examScore + ' / ' + s.examMaxScore + '</div></div>' : '') +
              '<div class="mini-metric"><div class="mini-metric-label">答对题数</div><div class="mini-metric-val">' + s.correctCount + ' / ' + s.totalQuestions + '</div></div>' +
              '<div class="mini-metric"><div class="mini-metric-label">正确率</div><div class="mini-metric-val">' + s.accuracy + '%</div></div>' +
              '<div class="mini-metric"><div class="mini-metric-label">用时</div><div class="mini-metric-val">' + Core.formatDuration(r.durationSec) + '</div></div>' +
            '</div>' +
            '<div class="hero-actions">' +
              (wrongItems.length ? '<button type="button" class="btn btn-primary" data-action="retryResultWrongs">重练本轮错词（' + wrongItems.length + '）</button>' : '') +
              '<button type="button" class="btn btn-secondary" data-nav="home">返回概览</button>' +
              '<button type="button" class="btn btn-secondary" data-nav="history">查看历史</button>' +
            '</div>' +
          '</div>' +
        '</section>' +
        '<section>' +
          '<h2 class="section-title">错词复盘（' + wrongItems.length + '）</h2>' +
          '<div class="list-stack">' + reviewHtml + '</div>' +
        '</section>' +
      '</main>'
    );
  }

  function renderCollection(kind) {
    var ids = kind === 'wrong' ? store.wrongIds : store.starredIds;
    var keyword = (kind === 'wrong' ? ui.wrongFilter : ui.starredFilter).trim().toLowerCase();
    var allItems = ids.map(function (id) { return BY_ID[id]; }).filter(Boolean);
    var list = keyword
      ? allItems.filter(function (q) {
          return (q.term + ' ' + q.meaning + ' ' + q.title).toLowerCase().indexOf(keyword) !== -1;
        })
      : allItems;
    var title = kind === 'wrong' ? '错题本' : '收藏夹';

    var body = list.length
      ? '<div class="list-stack">' + list.map(function (q) {
          var st = Core.getMasteryStatus(store.stats[q.id]);
          var s = store.stats[q.id] || {};
          return (
            '<div class="browse-item">' +
              '<div class="browse-item-head">' +
                '<div class="browse-tags">' +
                  '<span class="quiz-tag quiz-tag-muted">' + Core.escapeHtml(q.group) + '</span>' +
                  '<span class="status-chip status-' + st + '">' + STATUS_LABEL[st] + '</span>' +
                  '<span class="stat-meta tabular">练 ' + (s.practiceCount || 0) + ' · 错 ' + (s.wrongCount || 0) + '</span>' +
                '</div>' +
                '<div class="hero-actions">' +
                  '<button type="button" class="speak-btn" data-speak="' + Core.escapeHtml(q.term) + '">' + Icons.icon('volume', { size: 13 }) + '</button>' +
                  '<button type="button" class="btn btn-secondary btn-sm" data-practice-one="' + q.id + '">练习</button>' +
                  (kind === 'wrong'
                    ? '<button type="button" class="btn btn-ghost btn-sm" data-remove-wrong="' + q.id + '">移出</button>'
                    : '<button type="button" class="btn btn-ghost btn-sm" data-star="' + q.id + '">取消收藏</button>') +
                '</div>' +
              '</div>' +
              '<div class="browse-stem" style="font-family:Georgia,serif">' +
                (ui.showListAnswers ? renderBlankSentence(q.title, q.answerText, 'is-ok') : Core.escapeHtml(q.title)) +
              '</div>' +
              (ui.showListAnswers ? '<div class="browse-answer-bar"><strong class="en-word-tag">' + Core.escapeHtml(q.term) + '</strong> — ' + Core.escapeHtml(q.meaning) + '</div>' : '') +
            '</div>'
          );
        }).join('') + '</div>'
      : '<div class="panel empty-state"><div class="empty-state-title">' + (allItems.length ? '无匹配词汇' : title + '为空') + '</div><div>' +
          (allItems.length ? '换个中英文关键词试试。' : (kind === 'wrong' ? '答错的词汇会自动收录到这里。' : '练习时点击收藏或按 S 键加入重点词汇。')) +
        '</div></div>';

    return (
      '<main class="app-main is-narrow">' +
        '<div class="section-row">' +
          '<h1 class="section-title" style="font-size:24px">' + title + '（' + allItems.length + '）</h1>' +
          '<div class="hero-actions">' +
            (list.length ? '<button type="button" class="btn btn-primary btn-sm" data-start-list="' + kind + '" data-mode="choice">选择重练</button>' : '') +
            (list.length ? '<button type="button" class="btn btn-secondary btn-sm" data-start-list="' + kind + '" data-mode="spelling">拼写重练</button>' : '') +
            (kind === 'wrong' && allItems.length ? '<button type="button" class="btn btn-danger btn-sm" data-action="clearWrong">清空错题</button>' : '') +
          '</div>' +
        '</div>' +
        '<div class="toolbar">' +
          '<div class="search-wrap">' + Icons.icon('search', { size: 16 }) +
            '<input type="search" class="text-input" id="collectionSearch" data-kind="' + kind + '" placeholder="搜索英文词汇、例句或中文释义…" value="' + Core.escapeHtml(kind === 'wrong' ? ui.wrongFilter : ui.starredFilter) + '" />' +
          '</div>' +
          '<label class="toggle-line"><input type="checkbox" id="toggleListAns" ' + (ui.showListAnswers ? 'checked' : '') + ' />显示答案与释义</label>' +
        '</div>' +
        body +
      '</main>'
    );
  }

  function renderCards() {
    var pool = getCardPool();
    var gOpts = '<option value="all">全部词库（475）</option>' + BANK.groups.map(function (g) {
      return '<option value="' + g.id + '" ' + (ui.cards.groupId === g.id ? 'selected' : '') + '>' + g.label + '（' + g.rangeLabel + '）</option>';
    }).join('');
    var sOpts = [['all', '全部状态'], ['unpracticed', '未练'], ['wrong', '薄弱'], ['learning', '学习中'], ['mastered', '已掌握'], ['starred', '收藏']].map(function (p) {
      return '<option value="' + p[0] + '" ' + (ui.cards.status === p[0] ? 'selected' : '') + '>' + p[1] + '</option>';
    }).join('');

    var body;
    if (!pool.length) {
      body = '<div class="panel empty-state"><div class="empty-state-title">没有符合条件的词汇卡</div><div>请切换分组或掌握状态。</div></div>';
    } else {
      ui.cards.index = Math.min(Math.max(0, ui.cards.index), pool.length - 1);
      var q = pool[ui.cards.index];
      var st = Core.getMasteryStatus(store.stats[q.id]);
      var isStarred = store.starredIds.indexOf(q.id) !== -1;
      var fullSentence = fillSentenceText(q.title, q.answerText);
      body =
        '<div class="panel vocab-card">' +
          '<div class="browse-item-head">' +
            '<div class="browse-tags">' +
              '<span class="quiz-tag tabular">' + (ui.cards.index + 1) + ' / ' + pool.length + '</span>' +
              '<span class="quiz-tag quiz-tag-muted">' + Core.escapeHtml(q.group) + '</span>' +
              '<span class="status-chip status-' + st + '">' + STATUS_LABEL[st] + '</span>' +
            '</div>' +
            '<button type="button" class="star-btn ' + (isStarred ? 'is-starred' : '') + '" data-star="' + q.id + '">' +
              Icons.icon('star', { size: 14, filled: isStarred }) + (isStarred ? '已收藏' : '收藏') +
            '</button>' +
          '</div>' +
          '<div class="vocab-word">' + Core.escapeHtml(q.term) + '</div>' +
          '<div class="vocab-controls" style="margin-bottom:18px">' +
            '<button type="button" class="speak-btn" data-speak="' + Core.escapeHtml(q.term) + '">' + Icons.icon('volume', { size: 15 }) + '朗读单词（R）</button>' +
            '<button type="button" class="speak-btn" data-speak="' + Core.escapeHtml(fullSentence) + '">' + Icons.icon('volume', { size: 15 }) + '朗读例句</button>' +
          '</div>' +
          '<div class="vocab-sentence">' +
            (ui.cards.revealed || ui.cards.fillSentence ? renderBlankSentence(q.title, q.answerText, 'is-ok') : Core.escapeHtml(q.title)) +
          '</div>' +
          (ui.cards.revealed
            ? '<div class="vocab-meaning">' + Core.escapeHtml(q.meaning) + '</div>'
            : '<div style="margin:18px 0"><button type="button" class="btn btn-primary" data-action="revealCard">' + Icons.icon('eye', { size: 16 }) + '显示中文释义（Space）</button></div>') +
          '<div class="quiz-footer">' +
            '<div class="quiz-footer-left">' +
              '<button type="button" class="btn btn-secondary" data-card-nav="-1" ' + (ui.cards.index === 0 ? 'disabled' : '') + '>上一个</button>' +
              '<button type="button" class="btn btn-secondary" data-card-nav="1" ' + (ui.cards.index >= pool.length - 1 ? 'disabled' : '') + '>下一个</button>' +
            '</div>' +
            '<div class="quiz-footer-right">' +
              '<button type="button" class="btn btn-danger btn-sm" data-card-grade="wrong">待巩固</button>' +
              '<button type="button" class="btn btn-ok btn-sm" data-card-grade="mastered">已掌握</button>' +
            '</div>' +
          '</div>' +
        '</div>';
    }

    return (
      '<main class="app-main is-narrow">' +
        '<div class="section-row">' +
          '<h1 class="section-title" style="font-size:24px">词汇卡翻背</h1>' +
          '<div class="hero-actions">' +
            '<select class="select-input" style="width:auto" id="cardGroup">' + gOpts + '</select>' +
            '<select class="select-input" style="width:auto" id="cardStatus">' + sOpts + '</select>' +
          '</div>' +
        '</div>' +
        body +
      '</main>'
    );
  }

  function renderBrowse() {
    var filtered = getFilteredBrowse();
    var totalPages = Math.max(1, Math.ceil(filtered.length / ui.browse.pageSize));
    ui.browse.page = Math.min(Math.max(1, ui.browse.page), totalPages);
    var start = (ui.browse.page - 1) * ui.browse.pageSize;
    var slice = filtered.slice(start, start + ui.browse.pageSize);

    var gOpts = '<option value="all">全部分组</option>' + BANK.groups.map(function (g) {
      return '<option value="' + g.id + '" ' + (ui.browse.groupId === g.id ? 'selected' : '') + '>' + g.label + '（' + g.rangeLabel + '）</option>';
    }).join('');

    var rows = slice.length
      ? slice.map(function (q) {
          var st = Core.getMasteryStatus(store.stats[q.id]);
          var isStarred = store.starredIds.indexOf(q.id) !== -1;
          var optsHtml = '<div class="browse-options">' + Object.keys(q.options).map(function (k) {
            var isAns = ui.browse.showAnswers && k === q.answer;
            return '<div class="browse-opt ' + (isAns ? 'is-answer' : '') + '">' + k + '. ' + Core.escapeHtml(q.options[k]) + '</div>';
          }).join('') + '</div>';
          return (
            '<div class="browse-item">' +
              '<div class="browse-item-head">' +
                '<div class="browse-tags">' +
                  '<span class="stat-meta tabular">#' + q.order + '</span>' +
                  '<span class="en-word-tag">' + (ui.browse.showAnswers ? Core.escapeHtml(q.term) : '••••') + '</span>' +
                  '<span class="quiz-tag quiz-tag-muted">' + Core.escapeHtml(q.group) + '</span>' +
                  '<span class="status-chip status-' + st + '">' + STATUS_LABEL[st] + '</span>' +
                '</div>' +
                '<div class="hero-actions">' +
                  '<button type="button" class="speak-btn" data-speak="' + Core.escapeHtml(q.term) + '">' + Icons.icon('volume', { size: 13 }) + '</button>' +
                  '<button type="button" class="star-btn ' + (isStarred ? 'is-starred' : '') + '" data-star="' + q.id + '">' + Icons.icon('star', { size: 13, filled: isStarred }) + '</button>' +
                  '<button type="button" class="btn btn-secondary btn-sm" data-practice-one="' + q.id + '">练习</button>' +
                '</div>' +
              '</div>' +
              '<div class="browse-stem" style="font-family:Georgia,serif">' + (ui.browse.showAnswers ? renderBlankSentence(q.title, q.answerText, 'is-ok') : Core.escapeHtml(q.title)) + '</div>' +
              optsHtml +
              (ui.browse.showAnswers ? '<div class="browse-answer-bar">释义：<strong>' + Core.escapeHtml(q.meaning) + '</strong></div>' : '') +
            '</div>'
          );
        }).join('')
      : '<div class="panel empty-state"><div class="empty-state-title">没有匹配词汇</div><div>换个中英文关键词试试。</div></div>';

    return (
      '<main class="app-main">' +
        '<div class="section-row">' +
          '<h1 class="section-title" style="font-size:24px">词库检索（' + filtered.length + ' / ' + QUESTIONS.length + '）</h1>' +
          '<label class="toggle-line"><input type="checkbox" id="browseShowAns" ' + (ui.browse.showAnswers ? 'checked' : '') + ' />显示答案与释义</label>' +
        '</div>' +
        '<div class="toolbar">' +
          '<div class="search-wrap">' + Icons.icon('search', { size: 16 }) +
            '<input type="search" class="text-input" id="browseSearch" placeholder="搜索英文词汇、例句或中文释义…" value="' + Core.escapeHtml(ui.browse.search) + '" />' +
          '</div>' +
          '<select class="select-input" style="width:auto" id="browseGroup">' + gOpts + '</select>' +
          '<select class="select-input" style="width:auto" id="browseStatus">' +
            [['all', '全部状态'], ['unpracticed', '未练'], ['wrong', '薄弱'], ['learning', '学习中'], ['mastered', '已掌握'], ['starred', '已收藏']].map(function (pair) {
              return '<option value="' + pair[0] + '" ' + (ui.browse.status === pair[0] ? 'selected' : '') + '>' + pair[1] + '</option>';
            }).join('') +
          '</select>' +
        '</div>' +
        '<div class="list-stack">' + rows + '</div>' +
        (totalPages > 1
          ? '<div class="pager">' +
              '<button type="button" class="btn btn-secondary btn-sm" data-page="-1" ' + (ui.browse.page <= 1 ? 'disabled' : '') + '>上一页</button>' +
              '<span>第 ' + ui.browse.page + ' / ' + totalPages + ' 页</span>' +
              '<button type="button" class="btn btn-secondary btn-sm" data-page="1" ' + (ui.browse.page >= totalPages ? 'disabled' : '') + '>下一页</button>' +
            '</div>'
          : '') +
      '</main>'
    );
  }

  function renderHistory() {
    var rows = store.history.length
      ? store.history.map(function (h) {
          var scoreCell = h.isExam && h.examMaxScore ? '<strong>' + h.examScore + ' / ' + h.examMaxScore + ' 分</strong>' : '—';
          return (
            '<tr>' +
              '<td class="tabular">' + Core.formatDateTime(h.timestamp) + '</td>' +
              '<td>' + Core.escapeHtml(h.title) + '</td>' +
              '<td class="tabular">' + scoreCell + '</td>' +
              '<td class="tabular">' + h.correctCount + ' / ' + h.totalQuestions + '（' + h.accuracy + '%）</td>' +
              '<td class="tabular">' + Core.formatDuration(h.durationSec) + '</td>' +
            '</tr>'
          );
        }).join('')
      : '<tr><td colspan="5" style="text-align:center;color:var(--text-muted);padding:28px">暂无练习或测验记录</td></tr>';

    return (
      '<main class="app-main is-narrow">' +
        '<section class="panel panel-pad" style="margin-bottom:20px">' +
          '<div class="section-row">' +
            '<h1 class="section-title" style="font-size:22px">答题历史</h1>' +
            (store.history.length ? '<button type="button" class="btn btn-ghost btn-sm" data-action="clearHistory">清空历史</button>' : '') +
          '</div>' +
          '<div class="table-wrap"><table class="data-table">' +
            '<thead><tr><th>时间</th><th>内容</th><th>卷面分</th><th>答对 / 正确率</th><th>用时</th></tr></thead>' +
            '<tbody>' + rows + '</tbody>' +
          '</table></div>' +
        '</section>' +

        '<section class="panel panel-pad">' +
          '<h2 class="section-title">练习设置与进度备份</h2>' +
          '<div class="settings-grid">' +
            '<label class="field"><span class="field-label">错词自动移出规则</span>' +
              '<select class="select-input" id="prefAutoRemove">' +
                [[1, '连续答对 1 次移出'], [2, '连续答对 2 次移出'], [3, '连续答对 3 次移出'], [0, '仅手动移出']].map(function (p) {
                  return '<option value="' + p[0] + '" ' + (Number(store.prefs.autoRemoveWrongAfter) === p[0] ? 'selected' : '') + '>' + p[1] + '</option>';
                }).join('') +
              '</select>' +
            '</label>' +
            '<div class="field"><span class="field-label">答题与朗读偏好</span>' +
              '<label class="toggle-line"><input type="checkbox" id="prefSpeak" ' + (store.prefs.speakOnAnswer ? 'checked' : '') + ' />判题后自动朗读目标词</label>' +
              '<label class="toggle-line"><input type="checkbox" id="prefAutoNext" ' + (store.prefs.autoNextOnCorrect ? 'checked' : '') + ' />练习答对后自动跳下一题</label>' +
              '<label class="toggle-line"><input type="checkbox" id="prefShuffleOpts" ' + (store.prefs.shuffleOptions ? 'checked' : '') + ' />打乱选项顺序</label>' +
              '<label class="toggle-line"><input type="checkbox" id="prefShortcuts" ' + (store.prefs.showShortcuts ? 'checked' : '') + ' />显示键盘快捷键提示</label>' +
            '</div>' +
          '</div>' +
          '<div class="danger-zone">' +
            '<div class="hero-actions">' +
              '<button type="button" class="btn btn-secondary btn-sm" data-action="exportBackup">' + Icons.icon('download', { size: 15 }) + '导出英语进度 JSON</button>' +
              '<label class="btn btn-secondary btn-sm" style="cursor:pointer">' + Icons.icon('upload', { size: 15 }) + '导入英语进度 JSON' +
                '<input type="file" id="importBackupInput" accept="application/json,.json" hidden />' +
              '</label>' +
            '</div>' +
            '<button type="button" class="btn btn-danger btn-sm" data-action="resetAll">' + Icons.icon('trash', { size: 15 }) + '重置英语全部进度</button>' +
          '</div>' +
        '</section>' +
      '</main>'
    );
  }

  function render() {
    if (!mounted || !appEl) return;
    if (hostCtx && hostCtx.onViewChange && ui.view !== lastNotifiedView) {
      lastNotifiedView = ui.view;
      hostCtx.onViewChange(ui.view);
    }
    var body;
    if (ui.view === 'quiz') body = renderQuiz();
    else if (ui.view === 'result') body = renderResult();
    else if (ui.view === 'wrong') body = renderCollection('wrong');
    else if (ui.view === 'starred') body = renderCollection('starred');
    else if (ui.view === 'cards') body = renderCards();
    else if (ui.view === 'browse') body = renderBrowse();
    else if (ui.view === 'history') body = renderHistory();
    else body = renderHome();

    appEl.innerHTML = renderHeader() + body;
    bindDynamicInputs();
  }

  function bindDynamicInputs() {
    var cfgGroup = document.getElementById('cfgGroup');
    if (cfgGroup) cfgGroup.addEventListener('change', function (e) { ui.config.groupId = e.target.value; });
    var cfgType = document.getElementById('cfgType');
    if (cfgType) cfgType.addEventListener('change', function (e) { ui.config.practiceType = e.target.value; });
    var cfgOrder = document.getElementById('cfgOrder');
    if (cfgOrder) cfgOrder.addEventListener('change', function (e) { ui.config.order = e.target.value; });
    var cfgCount = document.getElementById('cfgCount');
    if (cfgCount) cfgCount.addEventListener('change', function (e) { ui.config.count = e.target.value; });
    var cfgPreferWeak = document.getElementById('cfgPreferWeak');
    if (cfgPreferWeak) cfgPreferWeak.addEventListener('change', function (e) { ui.config.preferWeakExam = e.target.checked; });

    var spellInput = document.getElementById('spellInput');
    if (spellInput && ui.session) {
      spellInput.addEventListener('input', function (e) {
        var q = BY_ID[ui.session.itemIds[ui.session.index]];
        ui.session.drafts[q.id] = e.target.value;
      });
      spellInput.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') {
          e.preventDefault();
          var q = BY_ID[ui.session.itemIds[ui.session.index]];
          submitPracticeItem(q, spellInput.value);
        }
      });
      if (!ui.session.results[ui.session.itemIds[ui.session.index]]) {
        spellInput.focus();
      }
    }

    var collectionSearch = document.getElementById('collectionSearch');
    if (collectionSearch) {
      collectionSearch.addEventListener('input', function (e) {
        var pos = e.target.selectionStart;
        if (e.target.dataset.kind === 'wrong') ui.wrongFilter = e.target.value;
        else ui.starredFilter = e.target.value;
        render();
        var next = document.getElementById('collectionSearch');
        if (next) { next.focus(); next.setSelectionRange(pos, pos); }
      });
    }

    var toggleListAns = document.getElementById('toggleListAns');
    if (toggleListAns) toggleListAns.addEventListener('change', function (e) { ui.showListAnswers = e.target.checked; render(); });

    var cardGroup = document.getElementById('cardGroup');
    if (cardGroup) cardGroup.addEventListener('change', function (e) { ui.cards.groupId = e.target.value; ui.cards.index = 0; ui.cards.revealed = false; render(); });
    var cardStatus = document.getElementById('cardStatus');
    if (cardStatus) cardStatus.addEventListener('change', function (e) { ui.cards.status = e.target.value; ui.cards.index = 0; ui.cards.revealed = false; render(); });

    var browseSearch = document.getElementById('browseSearch');
    if (browseSearch) {
      browseSearch.addEventListener('input', function (e) {
        var pos = e.target.selectionStart;
        ui.browse.search = e.target.value;
        ui.browse.page = 1;
        render();
        var next = document.getElementById('browseSearch');
        if (next) { next.focus(); next.setSelectionRange(pos, pos); }
      });
    }
    var browseGroup = document.getElementById('browseGroup');
    if (browseGroup) browseGroup.addEventListener('change', function (e) { ui.browse.groupId = e.target.value; ui.browse.page = 1; render(); });
    var browseStatus = document.getElementById('browseStatus');
    if (browseStatus) browseStatus.addEventListener('change', function (e) { ui.browse.status = e.target.value; ui.browse.page = 1; render(); });
    var browseShowAns = document.getElementById('browseShowAns');
    if (browseShowAns) browseShowAns.addEventListener('change', function (e) { ui.browse.showAnswers = e.target.checked; render(); });

    var prefAutoRemove = document.getElementById('prefAutoRemove');
    if (prefAutoRemove) prefAutoRemove.addEventListener('change', function (e) { store.prefs.autoRemoveWrongAfter = Number(e.target.value); persist(); showToast('已保存设置'); });
    var prefSpeak = document.getElementById('prefSpeak');
    if (prefSpeak) prefSpeak.addEventListener('change', function (e) { store.prefs.speakOnAnswer = e.target.checked; persist(); });
    var prefAutoNext = document.getElementById('prefAutoNext');
    if (prefAutoNext) prefAutoNext.addEventListener('change', function (e) { store.prefs.autoNextOnCorrect = e.target.checked; persist(); });
    var prefShuffleOpts = document.getElementById('prefShuffleOpts');
    if (prefShuffleOpts) prefShuffleOpts.addEventListener('change', function (e) { store.prefs.shuffleOptions = e.target.checked; persist(); });
    var prefShortcuts = document.getElementById('prefShortcuts');
    if (prefShortcuts) prefShortcuts.addEventListener('change', function (e) { store.prefs.showShortcuts = e.target.checked; persist(); });

    var importInput = document.getElementById('importBackupInput');
    if (importInput) {
      importInput.addEventListener('change', function (e) {
        var file = e.target.files && e.target.files[0];
        if (!file) return;
        var reader = new FileReader();
        reader.onload = function () {
          var res = Core.validateBackup(String(reader.result || ''), BANK_KEY, QUESTIONS.map(function (q) { return q.id; }));
          if (!res.ok) {
            showToast(res.error);
            return;
          }
          store = res.store;
          persist();
          showToast('已导入 ' + res.summary.statCount + ' 条学习记录');
          render();
        };
        reader.readAsText(file);
      });
    }
  }

  function onClick(e) {
    var speakBtn = e.target.closest('[data-speak]');
    if (speakBtn) {
      speakText(speakBtn.getAttribute('data-speak'));
      return;
    }

    var navBtn = e.target.closest('[data-nav]');
    if (navBtn) {
      e.preventDefault();
      var target = navBtn.getAttribute('data-nav');
      if (ui.view === 'quiz' && ui.session) {
        saveActiveSession();
        stopTimer();
        clearAutoNext();
      }
      ui.view = target;
      render();
      window.scrollTo({ top: 0, behavior: 'instant' });
      return;
    }

    var startGrp = e.target.closest('[data-start-group]');
    if (startGrp) {
      startGroup(startGrp.getAttribute('data-start-group'));
      return;
    }

    var startEx = e.target.closest('[data-start-exam]');
    if (startEx) {
      startMockExam(startEx.getAttribute('data-start-exam'));
      return;
    }

    var optBtn = e.target.closest('[data-option]');
    if (optBtn && ui.session) {
      var origKey = optBtn.getAttribute('data-option');
      var q = BY_ID[ui.session.itemIds[ui.session.index]];
      if (ui.session.isExam) {
        ui.session.drafts[q.id] = origKey;
        saveActiveSession();
        render();
      } else {
        submitPracticeItem(q, origKey);
      }
      return;
    }

    var hintBtn = e.target.closest('[data-hint]');
    if (hintBtn && ui.session) {
      var hq = BY_ID[ui.session.itemIds[ui.session.index]];
      ui.session.hints = ui.session.hints || {};
      ui.session.hints[hq.id] = ui.session.hints[hq.id] || {};
      ui.session.hints[hq.id][hintBtn.getAttribute('data-hint')] = true;
      saveActiveSession();
      render();
      return;
    }

    var jumpBtn = e.target.closest('[data-jump]');
    if (jumpBtn && ui.session) {
      clearAutoNext();
      ui.session.index = Number(jumpBtn.getAttribute('data-jump'));
      saveActiveSession();
      render();
      return;
    }

    var starBtn = e.target.closest('[data-star]');
    if (starBtn) {
      var qid = starBtn.getAttribute('data-star');
      var st = Core.toggleStar(store, qid);
      persist();
      showToast(st ? '已加入收藏' : '已取消收藏');
      render();
      return;
    }

    var rmWrong = e.target.closest('[data-remove-wrong]');
    if (rmWrong) {
      Core.removeWrong(store, rmWrong.getAttribute('data-remove-wrong'));
      persist();
      showToast('已移出错题本');
      render();
      return;
    }

    var practiceOne = e.target.closest('[data-practice-one]');
    if (practiceOne) {
      var item = BY_ID[practiceOne.getAttribute('data-practice-one')];
      if (item) startSession({ mode: 'single', practiceType: ui.config.practiceType, title: '单题练习', items: [item], isExam: false });
      return;
    }

    var startList = e.target.closest('[data-start-list]');
    if (startList) {
      var kind = startList.getAttribute('data-start-list');
      var ptype = startList.getAttribute('data-mode') || 'choice';
      var ids = kind === 'wrong' ? store.wrongIds : store.starredIds;
      var items = ids.map(function (id) { return BY_ID[id]; }).filter(Boolean);
      startSession({
        mode: ptype === 'spelling' ? 'spelling' : kind,
        practiceType: ptype,
        title: (kind === 'wrong' ? '错题' : '收藏') + (ptype === 'spelling' ? '拼写重练' : '选择重练'),
        items: Core.shuffleArray(items),
        isExam: false,
      });
      return;
    }

    var cardNav = e.target.closest('[data-card-nav]');
    if (cardNav) {
      ui.cards.index += Number(cardNav.getAttribute('data-card-nav'));
      ui.cards.revealed = false;
      render();
      return;
    }

    var cardGrade = e.target.closest('[data-card-grade]');
    if (cardGrade) {
      var cpool = getCardPool();
      var cq = cpool[ui.cards.index];
      if (cq) {
        var ok = cardGrade.getAttribute('data-card-grade') === 'mastered';
        Core.recordAnswer(store, cq.id, ok);
        persist();
        showToast(ok ? '已标记为掌握' : '已加入待巩固');
        if (ui.cards.index < cpool.length - 1) ui.cards.index += 1;
        ui.cards.revealed = false;
        render();
      }
      return;
    }

    var pageBtn = e.target.closest('[data-page]');
    if (pageBtn) {
      ui.browse.page += Number(pageBtn.getAttribute('data-page'));
      render();
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }

    var actBtn = e.target.closest('[data-action]');
    if (!actBtn) return;
    var act = actBtn.getAttribute('data-action');
    if (act === 'quickChoice') {
      startSession({ mode: 'smart', practiceType: 'choice', title: '智能填空 20 题', items: Core.pickWeightedQuestions(QUESTIONS, store.stats, 20), isExam: false });
    } else if (act === 'quickSpelling') {
      startSession({ mode: 'spelling', practiceType: 'spelling', title: '拼写默写 20 题', items: Core.pickWeightedQuestions(QUESTIONS, store.stats, 20), isExam: false });
    } else if (act === 'startCustom') {
      startCustomPractice();
    } else if (act === 'resumeSession') {
      resumeActiveSession();
    } else if (act === 'discardSession') {
      store.activeSession = null;
      persist();
      showToast('已放弃上次未完成进度');
      render();
    } else if (act === 'pauseAndHome') {
      clearAutoNext();
      saveActiveSession();
      stopTimer();
      ui.view = 'home';
      render();
    } else if (act === 'prevQ' && ui.session && ui.session.index > 0) {
      clearAutoNext();
      ui.session.index -= 1;
      saveActiveSession();
      render();
    } else if (act === 'nextQ' && ui.session && ui.session.index < ui.session.itemIds.length - 1) {
      clearAutoNext();
      ui.session.index += 1;
      saveActiveSession();
      render();
    } else if (act === 'submitSpell' && ui.session) {
      var sq = BY_ID[ui.session.itemIds[ui.session.index]];
      var inp = document.getElementById('spellInput');
      submitPracticeItem(sq, inp ? inp.value : '');
    } else if (act === 'finishQuiz' && ui.session) {
      if (ui.session.isExam) {
        var unanswered = ui.session.itemIds.filter(function (id) { return !ui.session.drafts[id]; }).length;
        if (unanswered > 0 && !window.confirm('还有 ' + unanswered + ' 道题未作答，确定现在交卷评分吗？')) return;
      }
      finishSession();
    } else if (act === 'retryResultWrongs' && ui.lastResult) {
      var wrs = ui.lastResult.items.filter(function (q) { return ui.lastResult.summary.wrongIds.indexOf(q.id) !== -1; });
      startSession({
        mode: ui.lastResult.practiceType === 'spelling' ? 'spelling' : 'wrong',
        practiceType: ui.lastResult.practiceType || 'choice',
        title: '本轮错词重练',
        items: Core.shuffleArray(wrs),
        isExam: false,
      });
    } else if (act === 'revealCard') {
      ui.cards.revealed = true;
      render();
    } else if (act === 'clearWrong') {
      if (window.confirm('确定清空英语错题本吗？')) {
        store.wrongIds = [];
        persist();
        render();
      }
    } else if (act === 'clearHistory') {
      if (window.confirm('确定清空英语答题历史吗？')) {
        store.history = [];
        persist();
        render();
      }
    } else if (act === 'exportBackup') {
      var blob = new Blob([Core.exportBackup(store)], { type: 'application/json;charset=utf-8' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = 'vocab-progress-' + new Date().toISOString().slice(0, 10) + '.json';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      showToast('已导出进度文件');
    } else if (act === 'resetAll') {
      if (window.confirm('确定重置英语词汇填空站的全部进度、错题本、收藏与历史吗？此操作无法撤销。')) {
        store = Core.createEmptyStore(BANK_KEY);
        persist();
        showToast('已重置英语全部进度');
        render();
      }
    }
  }

  function onKeyDown(e) {
    var tag = e.target && e.target.tagName ? e.target.tagName.toLowerCase() : '';
    var inInput = tag === 'input' || tag === 'textarea' || tag === 'select';

    if (ui.view === 'cards' && !inInput) {
      var cp = getCardPool();
      var cq = cp[ui.cards.index];
      if (!cq) return;
      if (e.key === ' ') {
        e.preventDefault();
        ui.cards.revealed = !ui.cards.revealed;
        render();
      } else if (e.key.toLowerCase() === 'r') {
        e.preventDefault();
        speakText(cq.term);
      } else if (e.key === 'ArrowLeft' && ui.cards.index > 0) {
        ui.cards.index -= 1;
        ui.cards.revealed = false;
        render();
      } else if (e.key === 'ArrowRight' && ui.cards.index < cp.length - 1) {
        ui.cards.index += 1;
        ui.cards.revealed = false;
        render();
      }
      return;
    }

    if (ui.view !== 'quiz' || !ui.session || inInput) return;
    var q = BY_ID[ui.session.itemIds[ui.session.index]];
    if (!q) return;

    if (e.key === 'ArrowLeft' && ui.session.index > 0) {
      e.preventDefault();
      clearAutoNext();
      ui.session.index -= 1;
      saveActiveSession();
      render();
      return;
    }
    if (e.key === 'ArrowRight' && ui.session.index < ui.session.itemIds.length - 1) {
      e.preventDefault();
      clearAutoNext();
      ui.session.index += 1;
      saveActiveSession();
      render();
      return;
    }
    if (e.key.toLowerCase() === 'r') {
      e.preventDefault();
      speakText(ui.session.results[q.id] ? fillSentenceText(q.title, q.answerText) : q.term);
      return;
    }
    if (e.key.toLowerCase() === 's') {
      e.preventDefault();
      var st = Core.toggleStar(store, q.id);
      persist();
      showToast(st ? '已加入收藏' : '已取消收藏');
      render();
      return;
    }
    if (e.key === 'Enter' && ui.session.index < ui.session.itemIds.length - 1) {
      e.preventDefault();
      clearAutoNext();
      ui.session.index += 1;
      saveActiveSession();
      render();
      return;
    }

    if (ui.session.practiceType === 'choice' && (ui.session.isExam || !ui.session.results[q.id])) {
      var orderKeys = getOptionOrder(q, ui.session);
      var key = e.key.toUpperCase();
      var idx = -1;
      if (/^[1-4]$/.test(key)) idx = Number(key) - 1;
      else if (/^[A-D]$/.test(key)) idx = key.charCodeAt(0) - 65;
      if (idx >= 0 && idx < orderKeys.length) {
        e.preventDefault();
        var origKey = orderKeys[idx];
        if (ui.session.isExam) {
          ui.session.drafts[q.id] = origKey;
          saveActiveSession();
          render();
        } else {
          submitPracticeItem(q, origKey);
        }
      }
    }
  }

  function mount(container, ctx) {
    appEl = container;
    hostCtx = ctx || {};
    mounted = true;
    store = Core.loadStore(BANK_KEY);
    lastNotifiedView = null;
    var validViews = ['home','quiz','result','wrong','starred','cards','browse','history'];
    if (ctx && ctx.initialView && validViews.indexOf(ctx.initialView) !== -1) {
      ui.view = (ctx.initialView === 'quiz' && !ui.session) ? 'home' : (ctx.initialView === 'result' && !ui.lastResult) ? 'home' : ctx.initialView;
    } else if (ui.view === 'quiz' && !ui.session) {
      ui.view = 'home';
    }
    appEl.addEventListener('click', onClick);
    document.addEventListener('keydown', onKeyDown);
    if (ui.view === 'quiz' && ui.session) startTimer();
    render();
  }

  function unmount() {
    if (!mounted) return;
    if (ui.view === 'quiz' && ui.session) {
      saveActiveSession();
    }
    clearAutoNext();
    stopTimer();
    if (appEl) appEl.removeEventListener('click', onClick);
    document.removeEventListener('keydown', onKeyDown);
    mounted = false;
    appEl = null;
    hostCtx = null;
  }

  function setView(viewName) {
    if (!mounted) return;
    var validViews = ['home','quiz','result','wrong','starred','cards','browse','history'];
    if (validViews.indexOf(viewName) === -1) return;
    if (ui.view === 'quiz' && ui.session && viewName !== 'quiz') {
      saveActiveSession();
      stopTimer();
      clearAutoNext();
    }
    ui.view = (viewName === 'quiz' && !ui.session) ? 'home' : (viewName === 'result' && !ui.lastResult) ? 'home' : viewName;
    render();
  }

  window.ExamQuizModules = window.ExamQuizModules || {};
  window.ExamQuizModules['english'] = { mount: mount, unmount: unmount, setView: setView };
})();
