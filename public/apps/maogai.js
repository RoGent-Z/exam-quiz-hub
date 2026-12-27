/* 毛概独立刷题站 — Maogai Standalone Quiz Application */
(function () {
  'use strict';

  var BANK_KEY = 'maogai';
  var Core = window.QuizCore;
  var Icons = window.QuizIcons;
  var BANK = window.EXAM_QUIZ_BANKS[BANK_KEY];
  var QUESTIONS = BANK.questions;
  var BY_ID = Object.create(null);
  QUESTIONS.forEach(function (q) { BY_ID[q.id] = q; });

  var TYPE_LABEL = {
    single: '单选题',
    multi: '多选题',
    judge: '判断题',
    fill: '填空题',
    essay: '简答题',
  };

  var STATUS_LABEL = {
    unpracticed: '未练',
    learning: '学习中',
    wrong: '薄弱',
    mastered: '已掌握',
  };

  var store = Core.loadStore(BANK_KEY);

  var ui = {
    view: 'home', // home | quiz | result | wrong | starred | essay | browse | history
    config: {
      chapterId: 'all',
      types: { single: true, multi: true, judge: true, fill: true },
      order: 'smart', // smart | sequential | random
      count: '20',
      preferWeakExam: true,
    },
    session: null,
    lastResult: null,
    wrongFilter: '',
    starredFilter: '',
    showListAnswers: false,
    essay: {
      filter: 'all', // all | unpracticed | weak | mastered | starred
      mode: 'card', // card | list
      index: 0,
      revealed: false,
    },
    browse: {
      search: '',
      chapterId: 'all',
      type: 'all',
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
      if (el) {
        el.textContent = Core.formatDuration(getSessionElapsedSec(ui.session));
      }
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
        title: ui.session.title,
        isExam: ui.session.isExam,
        scoreRules: ui.session.scoreRules || null,
        passScore: ui.session.passScore,
        itemIds: ui.session.itemIds.slice(),
        index: ui.session.index,
        drafts: ui.session.drafts,
        results: ui.session.results,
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
      title: saved.title || '继续练习',
      isExam: Boolean(saved.isExam),
      scoreRules: saved.scoreRules || null,
      passScore: typeof saved.passScore === 'number' ? saved.passScore : 60,
      itemIds: validIds,
      index: Math.min(Math.max(0, saved.index || 0), validIds.length - 1),
      drafts: saved.drafts || {},
      results: saved.results || {},
      optionOrders: saved.optionOrders || {},
      startedAt: Date.now(),
      elapsedOffset: saved.elapsedOffset || 0,
    };
    ui.view = 'quiz';
    startTimer();
    render();
  }

  function getOptionOrder(q, session) {
    if (session && session.optionOrders && session.optionOrders[q.id]) {
      return session.optionOrders[q.id];
    }
    return Object.keys(q.options || {});
  }

  function buildOptionOrders(items, shouldShuffle) {
    var orders = {};
    items.forEach(function (q) {
      if (q.type === 'single' || q.type === 'multi') {
        var keys = Object.keys(q.options || {});
        orders[q.id] = shouldShuffle ? Core.shuffleArray(keys) : keys;
      } else if (q.type === 'judge') {
        orders[q.id] = Object.keys(q.options || {});
      }
    });
    return orders;
  }

  function mapOrigToDisplay(orderKeys, origAnswerStr) {
    if (!origAnswerStr) return '';
    return origAnswerStr
      .split('')
      .map(function (orig) {
        var idx = orderKeys.indexOf(orig);
        return idx >= 0 ? String.fromCharCode(65 + idx) : orig;
      })
      .sort()
      .join('');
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
      title: opts.title || '专项练习',
      isExam: Boolean(opts.isExam),
      scoreRules: opts.scoreRules || null,
      passScore: typeof opts.passScore === 'number' ? opts.passScore : 60,
      itemIds: items.map(function (q) { return q.id; }),
      index: 0,
      drafts: {},
      results: {},
      optionOrders: buildOptionOrders(items, !opts.noShuffle && Boolean(store.prefs.shuffleOptions)),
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
    var selectedTypes = Object.keys(ui.config.types).filter(function (t) { return ui.config.types[t]; });
    if (!selectedTypes.length) {
      showToast('请至少选择一种题型');
      return;
    }
    var pool = QUESTIONS.filter(function (q) {
      if (q.type === 'essay') return false;
      if (ui.config.chapterId !== 'all' && q.chapterId !== ui.config.chapterId) return false;
      return selectedTypes.indexOf(q.type) !== -1;
    });
    if (!pool.length) {
      showToast('该章节下没有所选题型');
      return;
    }
    var count = ui.config.count === 'all' ? pool.length : Math.min(Number(ui.config.count), pool.length);
    var picked;
    if (ui.config.order === 'sequential') {
      picked = pool.slice(0, count);
    } else if (ui.config.order === 'random') {
      picked = Core.shuffleArray(pool).slice(0, count);
    } else {
      picked = Core.pickWeightedQuestions(pool, store.stats, count);
    }
    var chName = ui.config.chapterId === 'all'
      ? '全部章节'
      : (BANK.chapters.find(function (c) { return c.id === ui.config.chapterId; }) || {}).shortLabel || '章节';
    var modeName = ui.config.order === 'smart' ? '智能练习' : ui.config.order === 'sequential' ? '顺序练习' : '随机练习';
    startSession({
      mode: ui.config.order,
      title: chName + ' · ' + modeName,
      items: picked,
      isExam: false,
    });
  }

  function startChapter(chapterId) {
    if (chapterId === 'essay') {
      ui.view = 'essay';
      ui.essay.index = 0;
      ui.essay.revealed = false;
      render();
      window.scrollTo({ top: 0, behavior: 'instant' });
      return;
    }
    var ch = BANK.chapters.find(function (c) { return c.id === chapterId; });
    var pool = QUESTIONS.filter(function (q) { return q.chapterId === chapterId && q.type !== 'essay'; });
    startSession({
      mode: 'smart',
      title: (ch ? ch.shortLabel : '章节') + ' · 智能练习',
      items: Core.pickWeightedQuestions(pool, store.stats, pool.length),
      isExam: false,
    });
  }

  function startMockExam(preset) {
    var objectivePool = QUESTIONS.filter(function (q) { return q.type !== 'essay' && q.type !== 'fill'; });
    var blueprint;
    var scoreRules = { single: 1, multi: 2, judge: 1 };
    var title;
    var passScore;
    if (preset === 'quick') {
      blueprint = [
        { type: 'single', count: 20 },
        { type: 'multi', count: 10 },
        { type: 'judge', count: 10 },
      ];
      title = '快速小测（50 分卷）';
      passScore = 30;
    } else {
      blueprint = [
        { type: 'single', count: 40 },
        { type: 'multi', count: 20 },
        { type: 'judge', count: 20 },
      ];
      title = '标准模拟卷（100 分卷）';
      passScore = 60;
    }
    var paper = Core.buildExamPaper(objectivePool, blueprint, store.stats, Math.random, ui.config.preferWeakExam);
    startSession({
      mode: 'exam',
      title: title,
      items: paper,
      isExam: true,
      scoreRules: scoreRules,
      passScore: passScore,
    });
  }

  function finishSession() {
    var sess = ui.session;
    if (!sess) return;
    clearAutoNext();
    stopTimer();
    var items = sess.itemIds.map(function (id) { return BY_ID[id]; }).filter(Boolean);
    var elapsed = getSessionElapsedSec(sess);

    // If exam mode, grade & record every answered item now
    if (sess.isExam) {
      items.forEach(function (q) {
        var existing = sess.results[q.id];
        if (existing && existing.recorded) return;
        var draft = sess.drafts[q.id];
        var hasDraft = draft !== undefined && draft !== null && (Array.isArray(draft) ? draft.length > 0 : String(draft).trim() !== '');
        if (hasDraft) {
          var g = Core.gradeQuestion(q, draft);
          Core.recordAnswer(store, q.id, g.isCorrect);
          sess.results[q.id] = {
            answered: true,
            isCorrect: g.isCorrect,
            userAnswer: g.normalizedUser,
            expected: g.expected,
            recorded: true,
          };
        } else {
          sess.results[q.id] = {
            answered: false,
            isCorrect: false,
            userAnswer: '',
            expected: Core.gradeQuestion(q, '').expected,
            recorded: false,
          };
        }
      });
    }

    var summary = Core.scoreSession(items, sess.results, sess.scoreRules, sess.isExam ? sess.passScore : 60);
    var historyEntry = {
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
    };
    Core.addHistory(store, historyEntry);

    ui.lastResult = {
      title: sess.title,
      isExam: sess.isExam,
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

  function submitPracticeItem(q, userAnswer) {
    var sess = ui.session;
    if (!sess || sess.results[q.id]) return;
    var graded = Core.gradeQuestion(q, userAnswer);
    var prevStat = store.stats[q.id] ? Object.assign({}, store.stats[q.id]) : null;
    var wasInWrong = store.wrongIds.indexOf(q.id) !== -1;

    Core.recordAnswer(store, q.id, graded.isCorrect);
    sess.drafts[q.id] = userAnswer;
    sess.results[q.id] = {
      answered: true,
      isCorrect: graded.isCorrect,
      userAnswer: graded.normalizedUser,
      expected: graded.expected,
      recorded: true,
      prevStat: prevStat,
      wasInWrong: wasInWrong,
      overridden: false,
    };
    saveActiveSession();
    render();

    if (graded.isCorrect && store.prefs.autoNextOnCorrect && !sess.isExam && sess.index < sess.itemIds.length - 1) {
      clearAutoNext();
      ui.autoNextHandle = setTimeout(function () {
        if (ui.view === 'quiz' && ui.session === sess && sess.index < sess.itemIds.length - 1) {
          sess.index += 1;
          saveActiveSession();
          render();
        }
      }, 650);
    }
  }

  function overrideFillResult(q, markCorrect) {
    var sess = ui.session;
    if (!sess) return;
    var res = sess.results[q.id];
    if (!res || res.isCorrect === markCorrect) return;
    Core.revertPreviousAdjustment(store, q.id, res.prevStat, res.wasInWrong);
    Core.recordAnswer(store, q.id, markCorrect);
    res.isCorrect = markCorrect;
    res.overridden = true;
    saveActiveSession();
    showToast(markCorrect ? '已改判为正确' : '已改判为答错');
    render();
  }

  function getEssayPool() {
    var all = QUESTIONS.filter(function (q) { return q.type === 'essay'; });
    var f = ui.essay.filter;
    if (f === 'all') return all;
    if (f === 'starred') return all.filter(function (q) { return store.starredIds.indexOf(q.id) !== -1; });
    return all.filter(function (q) {
      var st = Core.getMasteryStatus(store.stats[q.id]);
      if (f === 'unpracticed') return st === 'unpracticed';
      if (f === 'weak') return st === 'wrong' || st === 'learning';
      if (f === 'mastered') return st === 'mastered';
      return true;
    });
  }

  function getFilteredBrowse() {
    var kw = ui.browse.search.trim().toLowerCase();
    return QUESTIONS.filter(function (q) {
      if (ui.browse.chapterId !== 'all' && q.chapterId !== ui.browse.chapterId) return false;
      if (ui.browse.type !== 'all' && q.type !== ui.browse.type) return false;
      if (ui.browse.status !== 'all') {
        if (ui.browse.status === 'starred') {
          if (store.starredIds.indexOf(q.id) === -1) return false;
        } else {
          var st = Core.getMasteryStatus(store.stats[q.id]);
          if (st !== ui.browse.status) return false;
        }
      }
      if (kw) {
        var hay = [q.title, q.answer, q.chapter].concat(Object.values(q.options || {})).join(' ').toLowerCase();
        if (hay.indexOf(kw) === -1) return false;
      }
      return true;
    });
  }

  function renderBlankStem(text, filledText, stateClass) {
    var escaped = Core.escapeHtml(text);
    var slot = filledText
      ? '<span class="blank-slot ' + (stateClass || '') + '">' + Core.escapeHtml(filledText) + '</span>'
      : '<span class="blank-slot">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</span>';
    return escaped.replace(/（\s*）|\(\s*\)|_{2,}/, slot);
  }

  function renderHeader() {
    var wrongCount = store.wrongIds.filter(function (id) { return Boolean(BY_ID[id]); }).length;
    var starCount = store.starredIds.filter(function (id) { return Boolean(BY_ID[id]); }).length;
    var tabs = [
      { id: 'home', label: '概览' },
      { id: 'wrong', label: '错题本', badge: wrongCount },
      { id: 'starred', label: '收藏', badge: starCount },
      { id: 'essay', label: '简答背诵', badge: BANK.typeCounts.essay },
      { id: 'browse', label: '题库' },
      { id: 'history', label: '历史' },
    ];
    return (
      '<nav class="subnav-bar" aria-label="毛概功能分页">' +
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
        ? Object.keys(s.drafts || {}).filter(function (k) {
            var d = s.drafts[k];
            return d !== undefined && d !== null && (Array.isArray(d) ? d.length > 0 : String(d).trim() !== '');
          }).length
        : Object.keys(s.results || {}).length;
      resumeHtml =
        '<div class="resume-banner">' +
          '<div class="resume-text">' +
            '<span class="resume-title">上次未完成：' + Core.escapeHtml(s.title || '练习') + '</span>' +
            '<span class="resume-sub">当前第 ' + ((s.index || 0) + 1) + ' / ' + s.itemIds.length + ' 题 · 已作答 ' + done + ' 题</span>' +
          '</div>' +
          '<div class="hero-actions">' +
            '<button type="button" class="btn btn-primary btn-sm" data-action="resumeSession">继续刷题</button>' +
            '<button type="button" class="btn btn-secondary btn-sm" data-action="discardSession">放弃</button>' +
          '</div>' +
        '</div>';
    }

    var chapterOptions = '<option value="all">全部章节（1,318 题客观与填空）</option>' +
      BANK.chapters.filter(function (c) { return c.id !== 'essay'; }).map(function (c) {
        return '<option value="' + c.id + '" ' + (ui.config.chapterId === c.id ? 'selected' : '') + '>' +
          Core.escapeHtml(c.label) + '（' + c.total + '）</option>';
      }).join('');

    var typePills = ['single', 'multi', 'judge', 'fill'].map(function (t) {
      var active = ui.config.types[t];
      return '<button type="button" class="pill ' + (active ? 'is-active' : '') + '" data-toggle-type="' + t + '">' +
        TYPE_LABEL[t] + ' ' + BANK.typeCounts[t] + '</button>';
    }).join('');

    var chapterCards = BANK.chapters.map(function (ch) {
      var items = QUESTIONS.filter(function (q) { return q.chapterId === ch.id; });
      var practiced = 0;
      var mastered = 0;
      items.forEach(function (q) {
        var st = store.stats[q.id];
        if (st && st.practiceCount > 0) practiced += 1;
        if (Core.getMasteryStatus(st) === 'mastered') mastered += 1;
      });
      var cpct = ch.total > 0 ? Math.round((practiced / ch.total) * 100) : 0;
      var countTags = Object.keys(ch.counts).map(function (k) {
        return '<span>' + TYPE_LABEL[k].replace('题', '') + ' ' + ch.counts[k] + '</span>';
      }).join('');
      return (
        '<button type="button" class="chapter-card" data-start-chapter="' + ch.id + '">' +
          '<div class="chapter-card-top">' +
            '<span class="chapter-name">' + Core.escapeHtml(ch.label) + '</span>' +
            '<span class="chapter-count">' + ch.total + ' 题</span>' +
          '</div>' +
          '<div class="mg-chapter-counts">' + countTags + '</div>' +
          '<div class="progress-track"><div class="progress-fill" style="width:' + cpct + '%"></div></div>' +
          '<div class="chapter-meta">' +
            '<span>已练 ' + practiced + ' / ' + ch.total + '</span>' +
            '<span>已掌握 ' + mastered + '</span>' +
          '</div>' +
        '</button>'
      );
    }).join('');

    return (
      '<main class="app-main">' +
        resumeHtml +
        '<section class="hero-band">' +
          '<div class="panel hero-intro mg-hero-card">' +
            '<div>' +
              '<div class="hero-eyebrow">MAOGAI · 1,344 QUESTIONS</div>' +
              '<h1 class="hero-heading">毛泽东思想和中国特色社会主义理论体系概论</h1>' +
            '</div>' +
            '<div class="hero-actions">' +
              '<button type="button" class="btn btn-primary btn-lg" data-action="quickSmart">' +
                Icons.icon('spark', { size: 17 }) + '智能刷题 20 题</button>' +
              '<button type="button" class="btn btn-secondary btn-lg" data-start-exam="standard">' +
                Icons.icon('award', { size: 17 }) + '标准模拟卷 100 分</button>' +
              '<button type="button" class="btn btn-secondary btn-lg" data-nav="essay">' +
                Icons.icon('book', { size: 17 }) + '简答背诵 26</button>' +
            '</div>' +
          '</div>' +
          '<div class="stats-grid">' +
            '<div class="panel stat-card">' +
              '<span class="stat-label">已练题量</span>' +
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
              '<span class="stat-label">待攻克错题</span>' +
              '<span class="stat-value">' + ov.wrongCount + '</span>' +
              '<span class="stat-meta">收藏 ' + ov.starredCount + ' 题</span>' +
            '</div>' +
          '</div>' +
        '</section>' +

        '<section class="panel panel-pad" style="margin-bottom:22px">' +
          '<div class="section-row">' +
            '<h2 class="section-title">自定义专项练习</h2>' +
            '<button type="button" class="btn btn-primary" data-action="startCustom">' +
              Icons.icon('arrowRight', { size: 16 }) + '开始练习</button>' +
          '</div>' +
          '<div class="config-grid" style="margin-bottom:14px">' +
            '<label class="field"><span class="field-label">章节范围</span>' +
              '<select class="select-input" id="cfgChapter">' + chapterOptions + '</select>' +
            '</label>' +
            '<label class="field"><span class="field-label">抽题方式</span>' +
              '<select class="select-input" id="cfgOrder">' +
                '<option value="smart" ' + (ui.config.order === 'smart' ? 'selected' : '') + '>智能加权（优先未练与错题）</option>' +
                '<option value="sequential" ' + (ui.config.order === 'sequential' ? 'selected' : '') + '>按题库顺序</option>' +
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
          '<div class="field">' +
            '<span class="field-label">题型筛选</span>' +
            '<div class="pill-row">' + typePills + '</div>' +
          '</div>' +
          '<div class="mg-exam-grid">' +
            '<div class="mg-exam-box">' +
              '<div>' +
                '<div class="mg-exam-title">标准模拟卷 · 满分 100 分</div>' +
                '<div class="mg-exam-desc">单选 40 × 1 分 + 多选 20 × 2 分 + 判断 20 × 1 分，60 分及格</div>' +
              '</div>' +
              '<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">' +
                '<label class="toggle-line"><input type="checkbox" id="cfgPreferWeak" ' + (ui.config.preferWeakExam ? 'checked' : '') + ' />优先薄弱题</label>' +
                '<button type="button" class="btn btn-secondary btn-sm" data-start-exam="standard">进入模考</button>' +
              '</div>' +
            '</div>' +
            '<div class="mg-exam-box">' +
              '<div>' +
                '<div class="mg-exam-title">快速小测 · 满分 50 分</div>' +
                '<div class="mg-exam-desc">单选 20 × 1 分 + 多选 10 × 2 分 + 判断 10 × 1 分，30 分及格</div>' +
              '</div>' +
              '<div style="display:flex;justify-content:flex-end">' +
                '<button type="button" class="btn btn-secondary btn-sm" data-start-exam="quick">开始小测</button>' +
              '</div>' +
            '</div>' +
          '</div>' +
        '</section>' +

        '<section>' +
          '<div class="section-row">' +
            '<h2 class="section-title">按章节直达</h2>' +
            '<span class="stat-meta">点击卡片直接进入该章智能练习</span>' +
          '</div>' +
          '<div class="chapter-grid">' + chapterCards + '</div>' +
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
    var isMulti = q.type === 'multi';
    var isFill = q.type === 'fill';
    var selectedArr = Array.isArray(draft) ? draft : (draft ? [draft] : []);

    var stemHtml;
    if (isFill) {
      var fillDisplay = res ? (res.isCorrect ? (draft || q.acceptedAnswers[0]) : '') : '';
      stemHtml = '<div class="question-stem is-serif">' + renderBlankStem(q.title, fillDisplay, res && res.isCorrect ? 'is-ok' : '') + '</div>';
    } else {
      stemHtml = '<div class="question-stem is-serif">' + Core.escapeHtml(q.title) + '</div>';
    }

    var bodyHtml = '';
    if (isFill) {
      var inputVal = typeof draft === 'string' ? draft : '';
      bodyHtml =
        '<div class="fill-row">' +
          '<input type="text" class="fill-input" id="fillInput" placeholder="输入填空答案…" value="' + Core.escapeHtml(inputVal) + '" ' + (res && !sess.isExam ? 'disabled' : '') + ' autocomplete="off" />' +
          (res && !sess.isExam
            ? ''
            : '<button type="button" class="btn btn-primary" data-action="submitFill">' + (sess.isExam ? '暂存答案' : '提交核对') + '</button>') +
        '</div>';
    } else {
      bodyHtml = '<div class="options-list">' +
        orderKeys.map(function (origKey, dispIdx) {
          var dispLetter = String.fromCharCode(65 + dispIdx);
          var isSelected = selectedArr.indexOf(origKey) !== -1;
          var cls = 'option-btn';
          var disabled = '';
          if (res && !sess.isExam) {
            disabled = ' disabled';
            var isCorrectOpt = q.answer.indexOf(origKey) !== -1;
            if (isSelected && isCorrectOpt) cls += ' is-correct';
            else if (isSelected && !isCorrectOpt) cls += ' is-wrong';
            else if (!isSelected && isCorrectOpt) cls += ' is-missed';
          } else if (isSelected) {
            cls += ' is-selected';
          }
          return (
            '<button type="button" class="' + cls + '" data-option="' + origKey + '"' + disabled + '>' +
              '<span class="option-key">' + dispLetter + '</span>' +
              '<span class="option-text">' + Core.escapeHtml(q.options[origKey]) + '</span>' +
            '</button>'
          );
        }).join('') +
      '</div>';

      if (isMulti && !(res && !sess.isExam)) {
        bodyHtml +=
          '<div style="margin-top:14px;display:flex;align-items:center;gap:10px;flex-wrap:wrap">' +
            '<button type="button" class="btn btn-primary" data-action="submitMulti" ' + (selectedArr.length === 0 ? 'disabled' : '') + '>' +
              (sess.isExam ? '已选 ' + selectedArr.length + ' 项（暂存）' : '确认提交') +
            '</button>' +
            '<span class="stat-meta">多选题需选项集合完全一致才得分</span>' +
          '</div>';
      }
    }

    var feedbackHtml = '';
    if (res && !sess.isExam) {
      var expectedLabel = isFill
        ? (q.acceptedAnswers ? q.acceptedAnswers.join(' / ') : q.answer)
        : (q.type === 'judge' ? q.options[q.answer] : mapOrigToDisplay(orderKeys, q.answer));
      var extraDetail = '';
      if (isFill) {
        extraDetail = '<div>你的作答：<strong>' + Core.escapeHtml(res.userAnswer || '（未填）') + '</strong> · 参考答案：<strong>' + Core.escapeHtml(expectedLabel) + '</strong></div>' +
          '<div class="mg-override-row">' +
            (res.isCorrect
              ? '<button type="button" class="btn btn-secondary btn-sm" data-override="wrong">仍算答错（留待复习）</button>'
              : '<button type="button" class="btn btn-ok btn-sm" data-override="correct">表述等价，改判正确</button>') +
          '</div>';
      } else {
        var answerTexts = q.answer.split('').map(function (k) { return q.options[k]; }).join('；');
        extraDetail = '<div>正确答案：<strong>' + Core.escapeHtml(expectedLabel) + '</strong>' + (q.type !== 'judge' ? '（' + Core.escapeHtml(answerTexts) + '）' : '') + '</div>';
      }
      feedbackHtml =
        '<div class="feedback-box ' + (res.isCorrect ? 'is-ok' : 'is-bad') + '">' +
          '<div class="feedback-head">' +
            '<span>' + (res.isCorrect ? '回答正确' : '回答有误') + (res.overridden ? '（已手动复核）' : '') + '</span>' +
          '</div>' +
          '<div class="feedback-body">' + extraDetail + '</div>' +
        '</div>';
    }

    var answeredCount = sess.itemIds.filter(function (id) {
      if (sess.isExam) {
        var d = sess.drafts[id];
        return d !== undefined && d !== null && (Array.isArray(d) ? d.length > 0 : String(d).trim() !== '');
      }
      return Boolean(sess.results[id]);
    }).length;

    var navDots = sess.itemIds.map(function (id, idx) {
      var cls = 'nav-dot';
      if (idx === sess.index) cls += ' is-current';
      if (sess.isExam) {
        var d = sess.drafts[id];
        var hasD = d !== undefined && d !== null && (Array.isArray(d) ? d.length > 0 : String(d).trim() !== '');
        if (hasD) cls += ' is-pending';
      } else if (sess.results[id]) {
        cls += sess.results[id].isCorrect ? ' is-ok' : ' is-bad';
      }
      return '<button type="button" class="' + cls + '" data-jump="' + idx + '">' + (idx + 1) + '</button>';
    }).join('');

    var isLast = sess.index === sess.itemIds.length - 1;
    var shortcutHint = store.prefs.showShortcuts
      ? '<div class="shortcut-hint">' +
          '<span><kbd>A–' + (q.optionCount === 5 ? 'E' : 'D') + '</kbd> / <kbd>1–' + (q.optionCount || 4) + '</kbd> 选答案</span>' +
          '<span><kbd>Enter</kbd> 提交/下一题</span>' +
          '<span><kbd>←</kbd> <kbd>→</kbd> 切题</span>' +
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
                '<span class="status-chip mg-type-' + q.type + '">' + TYPE_LABEL[q.type] + (sess.isExam && sess.scoreRules ? ' · ' + sess.scoreRules[q.type] + '分' : '') + '</span>' +
                '<span class="quiz-tag quiz-tag-muted">' + Core.escapeHtml(q.chapter) + '</span>' +
                '<span class="stat-meta tabular">#' + q.order + '</span>' +
              '</div>' +
              '<button type="button" class="star-btn ' + (isStarred ? 'is-starred' : '') + '" data-star="' + q.id + '">' +
                Icons.icon('star', { size: 14, filled: isStarred }) + (isStarred ? '已收藏' : '收藏') +
              '</button>' +
            '</div>' +
            stemHtml +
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
              '<span>答题卡</span>' +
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
      : (s.accuracy >= 80 ? '掌握得不错' : s.accuracy >= 60 ? '继续巩固薄弱项' : '建议重练本轮错题');

    var typeRows = Object.keys(s.byType).map(function (t) {
      var bt = s.byType[t];
      var pct = bt.total > 0 ? Math.round((bt.correct / bt.total) * 100) : 0;
      return '<tr><td>' + TYPE_LABEL[t] + '</td><td class="tabular">' + bt.correct + ' / ' + bt.total + '</td><td class="tabular">' + pct + '%</td>' +
        (r.isExam ? '<td class="tabular">' + bt.score + ' / ' + bt.maxScore + ' 分</td>' : '') + '</tr>';
    }).join('');

    var wrongItems = r.items.filter(function (q) { return s.wrongIds.indexOf(q.id) !== -1; });
    var reviewHtml = wrongItems.length
      ? wrongItems.map(function (q) {
          var res = r.results[q.id] || {};
          var ord = r.optionOrders[q.id] || Object.keys(q.options || {});
          var ansStr = q.type === 'fill'
            ? (q.acceptedAnswers ? q.acceptedAnswers.join(' / ') : q.answer)
            : (q.type === 'judge' ? q.options[q.answer] : mapOrigToDisplay(ord, q.answer) + '（' + q.answer.split('').map(function (k) { return q.options[k]; }).join('；') + '）');
          var userStr = res.answered
            ? (q.type === 'fill' ? res.userAnswer : (q.type === 'judge' ? (q.options[res.userAnswer] || res.userAnswer) : mapOrigToDisplay(ord, res.userAnswer)))
            : '未作答';
          return (
            '<div class="browse-item">' +
              '<div class="browse-item-head">' +
                '<div class="browse-tags">' +
                  '<span class="status-chip mg-type-' + q.type + '">' + TYPE_LABEL[q.type] + '</span>' +
                  '<span class="quiz-tag quiz-tag-muted">' + Core.escapeHtml(q.chapter) + '</span>' +
                '</div>' +
                '<span class="status-chip status-wrong">#' + q.order + '</span>' +
              '</div>' +
              '<div class="browse-stem">' + Core.escapeHtml(q.title) + '</div>' +
              '<div class="browse-answer-bar">' +
                '你的作答：<strong style="color:var(--bad)">' + Core.escapeHtml(userStr) + '</strong> &nbsp;·&nbsp; ' +
                '正确答案：<strong style="color:var(--ok)">' + Core.escapeHtml(ansStr) + '</strong>' +
              '</div>' +
            '</div>'
          );
        }).join('')
      : '<div class="panel empty-state"><div class="empty-state-title">本轮全部答对</div><div>没有需要复盘的错题。</div></div>';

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
              (wrongItems.length ? '<button type="button" class="btn btn-primary" data-action="retryResultWrongs">重练本轮错题（' + wrongItems.length + '）</button>' : '') +
              '<button type="button" class="btn btn-secondary" data-nav="home">返回概览</button>' +
              '<button type="button" class="btn btn-secondary" data-nav="history">查看历史</button>' +
            '</div>' +
          '</div>' +
        '</section>' +

        '<section class="panel panel-pad" style="margin-bottom:20px">' +
          '<h2 class="section-title">分题型统计</h2>' +
          '<div class="table-wrap"><table class="data-table">' +
            '<thead><tr><th>题型</th><th>答对 / 总数</th><th>正确率</th>' + (r.isExam ? '<th>题型得分</th>' : '') + '</tr></thead>' +
            '<tbody>' + typeRows + '</tbody>' +
          '</table></div>' +
        '</section>' +

        '<section>' +
          '<h2 class="section-title">错题与未答复盘（' + wrongItems.length + '）</h2>' +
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
          return (q.title + ' ' + q.chapter + ' ' + q.answer).toLowerCase().indexOf(keyword) !== -1;
        })
      : allItems;
    var objectiveList = list.filter(function (q) { return q.type !== 'essay'; });
    var title = kind === 'wrong' ? '错题本' : '收藏夹';

    var body = list.length
      ? '<div class="list-stack">' + list.map(function (q) {
          var st = Core.getMasteryStatus(store.stats[q.id]);
          var s = store.stats[q.id] || {};
          var ansText = q.type === 'fill'
            ? (q.acceptedAnswers ? q.acceptedAnswers.join(' / ') : q.answer)
            : (q.type === 'essay' ? q.answer : (q.type === 'judge' ? q.options[q.answer] : q.answer + ' · ' + q.answer.split('').map(function (k) { return q.options[k]; }).join('；')));
          return (
            '<div class="browse-item">' +
              '<div class="browse-item-head">' +
                '<div class="browse-tags">' +
                  '<span class="status-chip mg-type-' + q.type + '">' + TYPE_LABEL[q.type] + '</span>' +
                  '<span class="quiz-tag quiz-tag-muted">' + Core.escapeHtml(q.chapter) + '</span>' +
                  '<span class="status-chip status-' + st + '">' + STATUS_LABEL[st] + '</span>' +
                  '<span class="stat-meta tabular">练 ' + (s.practiceCount || 0) + ' · 错 ' + (s.wrongCount || 0) + '</span>' +
                '</div>' +
                '<div class="hero-actions">' +
                  (q.type !== 'essay' ? '<button type="button" class="btn btn-secondary btn-sm" data-practice-one="' + q.id + '">练习</button>' : '') +
                  (kind === 'wrong'
                    ? '<button type="button" class="btn btn-ghost btn-sm" data-remove-wrong="' + q.id + '">移出</button>'
                    : '<button type="button" class="btn btn-ghost btn-sm" data-star="' + q.id + '">取消收藏</button>') +
                '</div>' +
              '</div>' +
              '<div class="browse-stem">' + Core.escapeHtml(q.title) + '</div>' +
              (ui.showListAnswers ? '<div class="browse-answer-bar">答案：<strong>' + Core.escapeHtml(ansText) + '</strong></div>' : '') +
            '</div>'
          );
        }).join('') + '</div>'
      : '<div class="panel empty-state"><div class="empty-state-title">' + (allItems.length ? '无匹配题目' : title + '为空') + '</div><div>' +
          (allItems.length ? '换个关键词试试。' : (kind === 'wrong' ? '答错的题目会自动收录到这里，连续答对后自动移出。' : '刷题时点击收藏或按 S 键加入重点题目。')) +
        '</div></div>';

    return (
      '<main class="app-main is-narrow">' +
        '<div class="section-row">' +
          '<h1 class="section-title" style="font-size:24px">' + title + '（' + allItems.length + '）</h1>' +
          '<div class="hero-actions">' +
            (objectiveList.length ? '<button type="button" class="btn btn-primary btn-sm" data-start-list="' + kind + '">重练全部（' + objectiveList.length + '）</button>' : '') +
            (kind === 'wrong' && allItems.length ? '<button type="button" class="btn btn-danger btn-sm" data-action="clearWrong">清空错题</button>' : '') +
          '</div>' +
        '</div>' +
        '<div class="toolbar">' +
          '<div class="search-wrap">' + Icons.icon('search', { size: 16 }) +
            '<input type="search" class="text-input" id="collectionSearch" data-kind="' + kind + '" placeholder="按题干或章节搜索…" value="' + Core.escapeHtml(kind === 'wrong' ? ui.wrongFilter : ui.starredFilter) + '" />' +
          '</div>' +
          '<label class="toggle-line"><input type="checkbox" id="toggleListAns" ' + (ui.showListAnswers ? 'checked' : '') + ' />显示答案</label>' +
        '</div>' +
        body +
      '</main>'
    );
  }

  function renderEssay() {
    var allEssay = QUESTIONS.filter(function (q) { return q.type === 'essay'; });
    var pool = getEssayPool();
    var filterPills = [
      { id: 'all', label: '全部 ' + allEssay.length },
      { id: 'unpracticed', label: '未背' },
      { id: 'weak', label: '待加强' },
      { id: 'mastered', label: '已掌握' },
      { id: 'starred', label: '收藏' },
    ].map(function (p) {
      return '<button type="button" class="pill ' + (ui.essay.filter === p.id ? 'is-active' : '') + '" data-essay-filter="' + p.id + '">' + p.label + '</button>';
    }).join('');

    var content;
    if (!pool.length) {
      content = '<div class="panel empty-state"><div class="empty-state-title">当前筛选下没有简答题</div><div>切换上方状态标签查看全部 26 题。</div></div>';
    } else if (ui.essay.mode === 'list') {
      content = '<div class="list-stack">' + pool.map(function (q, idx) {
        var parsed = Core.splitEssayPoints(q.answer);
        var st = Core.getMasteryStatus(store.stats[q.id]);
        var isStarred = store.starredIds.indexOf(q.id) !== -1;
        return (
          '<div class="panel panel-pad">' +
            '<div class="browse-item-head">' +
              '<div class="browse-tags">' +
                '<span class="quiz-tag">第 ' + (idx + 1) + ' 题</span>' +
                '<span class="status-chip status-' + st + '">' + STATUS_LABEL[st] + '</span>' +
              '</div>' +
              '<button type="button" class="star-btn ' + (isStarred ? 'is-starred' : '') + '" data-star="' + q.id + '">' +
                Icons.icon('star', { size: 14, filled: isStarred }) + (isStarred ? '已收藏' : '收藏') +
              '</button>' +
            '</div>' +
            '<h3 style="font-family:var(--font-serif);font-size:18px;margin:10px 0 6px">' + Core.escapeHtml(q.title) + '</h3>' +
            (parsed.intro ? '<div class="essay-intro">' + Core.escapeHtml(parsed.intro) + '</div>' : '') +
            '<ul class="essay-points">' + parsed.points.map(function (pt) { return '<li>' + Core.escapeHtml(pt) + '</li>'; }).join('') + '</ul>' +
          '</div>'
        );
      }).join('') + '</div>';
    } else {
      ui.essay.index = Math.min(Math.max(0, ui.essay.index), pool.length - 1);
      var q = pool[ui.essay.index];
      var parsed = Core.splitEssayPoints(q.answer);
      var st = Core.getMasteryStatus(store.stats[q.id]);
      var isStarred = store.starredIds.indexOf(q.id) !== -1;
      content =
        '<div class="panel essay-card">' +
          '<div class="browse-item-head">' +
            '<div class="browse-tags">' +
              '<span class="quiz-tag tabular">' + (ui.essay.index + 1) + ' / ' + pool.length + '</span>' +
              '<span class="status-chip status-' + st + '">' + STATUS_LABEL[st] + '</span>' +
            '</div>' +
            '<button type="button" class="star-btn ' + (isStarred ? 'is-starred' : '') + '" data-star="' + q.id + '">' +
              Icons.icon('star', { size: 14, filled: isStarred }) + (isStarred ? '已收藏' : '收藏') +
            '</button>' +
          '</div>' +
          '<h2 class="essay-prompt">' + Core.escapeHtml(q.title) + '</h2>' +
          (ui.essay.revealed
            ? '<div class="essay-answer-box">' +
                (parsed.intro ? '<div class="essay-intro">' + Core.escapeHtml(parsed.intro) + '</div>' : '') +
                '<ul class="essay-points">' + parsed.points.map(function (pt) { return '<li>' + Core.escapeHtml(pt) + '</li>'; }).join('') + '</ul>' +
              '</div>'
            : '<div style="padding:28px;text-align:center;background:var(--surface-muted);border-radius:var(--radius-sm);border:1px dashed var(--border-strong)">' +
                '<button type="button" class="btn btn-primary" data-action="revealEssay">' + Icons.icon('eye', { size: 16 }) + '显示参考要点（Space）</button>' +
              '</div>') +
          '<div class="quiz-footer">' +
            '<div class="quiz-footer-left">' +
              '<button type="button" class="btn btn-secondary" data-essay-nav="-1" ' + (ui.essay.index === 0 ? 'disabled' : '') + '>上一题</button>' +
              '<button type="button" class="btn btn-secondary" data-essay-nav="1" ' + (ui.essay.index >= pool.length - 1 ? 'disabled' : '') + '>下一题</button>' +
            '</div>' +
            '<div class="quiz-footer-right">' +
              '<button type="button" class="btn btn-danger btn-sm" data-essay-grade="weak">待加强</button>' +
              '<button type="button" class="btn btn-ok btn-sm" data-essay-grade="mastered">已掌握</button>' +
            '</div>' +
          '</div>' +
        '</div>';
    }

    return (
      '<main class="app-main is-narrow">' +
        '<div class="section-row">' +
          '<h1 class="section-title" style="font-size:24px">简答背诵（26 题）</h1>' +
          '<div class="pill-row">' +
            '<button type="button" class="pill ' + (ui.essay.mode === 'card' ? 'is-active' : '') + '" data-essay-mode="card">卡片模式</button>' +
            '<button type="button" class="pill ' + (ui.essay.mode === 'list' ? 'is-active' : '') + '" data-essay-mode="list">清单速览</button>' +
          '</div>' +
        '</div>' +
        '<div class="pill-row" style="margin-bottom:16px">' + filterPills + '</div>' +
        content +
      '</main>'
    );
  }

  function renderBrowse() {
    var filtered = getFilteredBrowse();
    var totalPages = Math.max(1, Math.ceil(filtered.length / ui.browse.pageSize));
    ui.browse.page = Math.min(Math.max(1, ui.browse.page), totalPages);
    var start = (ui.browse.page - 1) * ui.browse.pageSize;
    var slice = filtered.slice(start, start + ui.browse.pageSize);

    var chOpts = '<option value="all">全部章节</option>' + BANK.chapters.map(function (c) {
      return '<option value="' + c.id + '" ' + (ui.browse.chapterId === c.id ? 'selected' : '') + '>' + Core.escapeHtml(c.shortLabel) + '（' + c.total + '）</option>';
    }).join('');

    var rows = slice.length
      ? slice.map(function (q) {
          var st = Core.getMasteryStatus(store.stats[q.id]);
          var s = store.stats[q.id] || {};
          var isStarred = store.starredIds.indexOf(q.id) !== -1;
          var optsHtml = '';
          if (q.optionCount > 0) {
            optsHtml = '<div class="browse-options">' + Object.keys(q.options).map(function (k) {
              var isAns = ui.browse.showAnswers && q.answer.indexOf(k) !== -1;
              return '<div class="browse-opt ' + (isAns ? 'is-answer' : '') + '">' + k + '. ' + Core.escapeHtml(q.options[k]) + '</div>';
            }).join('') + '</div>';
          }
          var ansBar = ui.browse.showAnswers
            ? '<div class="browse-answer-bar">答案：<strong>' + Core.escapeHtml(q.type === 'judge' ? q.options[q.answer] : (q.acceptedAnswers ? q.acceptedAnswers.join(' / ') : q.answer)) + '</strong></div>'
            : '';
          return (
            '<div class="browse-item">' +
              '<div class="browse-item-head">' +
                '<div class="browse-tags">' +
                  '<span class="stat-meta tabular">#' + q.order + '</span>' +
                  '<span class="status-chip mg-type-' + q.type + '">' + TYPE_LABEL[q.type] + '</span>' +
                  '<span class="quiz-tag quiz-tag-muted">' + Core.escapeHtml(q.chapter) + '</span>' +
                  '<span class="status-chip status-' + st + '">' + STATUS_LABEL[st] + '</span>' +
                  (s.practiceCount ? '<span class="stat-meta tabular">练 ' + s.practiceCount + '</span>' : '') +
                '</div>' +
                '<div class="hero-actions">' +
                  '<button type="button" class="star-btn ' + (isStarred ? 'is-starred' : '') + '" data-star="' + q.id + '">' + Icons.icon('star', { size: 13, filled: isStarred }) + '</button>' +
                  (q.type !== 'essay' ? '<button type="button" class="btn btn-secondary btn-sm" data-practice-one="' + q.id + '">练习</button>' : '') +
                '</div>' +
              '</div>' +
              '<div class="browse-stem">' + Core.escapeHtml(q.title) + '</div>' +
              optsHtml +
              ansBar +
            '</div>'
          );
        }).join('')
      : '<div class="panel empty-state"><div class="empty-state-title">没有匹配题目</div><div>尝试放宽关键词或筛选条件。</div></div>';

    return (
      '<main class="app-main">' +
        '<div class="section-row">' +
          '<h1 class="section-title" style="font-size:24px">总题库检索（' + filtered.length + ' / ' + QUESTIONS.length + '）</h1>' +
          '<label class="toggle-line"><input type="checkbox" id="browseShowAns" ' + (ui.browse.showAnswers ? 'checked' : '') + ' />显示答案</label>' +
        '</div>' +
        '<div class="toolbar">' +
          '<div class="search-wrap">' + Icons.icon('search', { size: 16 }) +
            '<input type="search" class="text-input" id="browseSearch" placeholder="搜索题干、选项或答案…" value="' + Core.escapeHtml(ui.browse.search) + '" />' +
          '</div>' +
          '<select class="select-input" style="width:auto" id="browseChapter">' + chOpts + '</select>' +
          '<select class="select-input" style="width:auto" id="browseType">' +
            '<option value="all">全部题型</option>' +
            ['single', 'multi', 'judge', 'fill', 'essay'].map(function (t) {
              return '<option value="' + t + '" ' + (ui.browse.type === t ? 'selected' : '') + '>' + TYPE_LABEL[t] + '</option>';
            }).join('') +
          '</select>' +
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
          var scoreCell = h.isExam && h.examMaxScore
            ? '<strong>' + h.examScore + ' / ' + h.examMaxScore + ' 分</strong>'
            : '—';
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
      : '<tr><td colspan="5" style="text-align:center;color:var(--text-muted);padding:28px">暂无练习或模考记录</td></tr>';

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
            '<label class="field"><span class="field-label">错题自动移出规则</span>' +
              '<select class="select-input" id="prefAutoRemove">' +
                [[1, '连续答对 1 次移出'], [2, '连续答对 2 次移出'], [3, '连续答对 3 次移出'], [0, '仅手动移出']].map(function (p) {
                  return '<option value="' + p[0] + '" ' + (Number(store.prefs.autoRemoveWrongAfter) === p[0] ? 'selected' : '') + '>' + p[1] + '</option>';
                }).join('') +
              '</select>' +
            '</label>' +
            '<div class="field"><span class="field-label">答题交互</span>' +
              '<label class="toggle-line"><input type="checkbox" id="prefAutoNext" ' + (store.prefs.autoNextOnCorrect ? 'checked' : '') + ' />练习答对后自动跳下一题</label>' +
              '<label class="toggle-line"><input type="checkbox" id="prefShuffleOpts" ' + (store.prefs.shuffleOptions ? 'checked' : '') + ' />打乱选择题选项顺序</label>' +
              '<label class="toggle-line"><input type="checkbox" id="prefShortcuts" ' + (store.prefs.showShortcuts ? 'checked' : '') + ' />显示键盘快捷键提示</label>' +
            '</div>' +
          '</div>' +
          '<div class="danger-zone">' +
            '<div class="hero-actions">' +
              '<button type="button" class="btn btn-secondary btn-sm" data-action="exportBackup">' + Icons.icon('download', { size: 15 }) + '导出毛概进度 JSON</button>' +
              '<label class="btn btn-secondary btn-sm" style="cursor:pointer">' + Icons.icon('upload', { size: 15 }) + '导入毛概进度 JSON' +
                '<input type="file" id="importBackupInput" accept="application/json,.json" hidden />' +
              '</label>' +
            '</div>' +
            '<button type="button" class="btn btn-danger btn-sm" data-action="resetAll">' + Icons.icon('trash', { size: 15 }) + '重置毛概全部进度</button>' +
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
    else if (ui.view === 'essay') body = renderEssay();
    else if (ui.view === 'browse') body = renderBrowse();
    else if (ui.view === 'history') body = renderHistory();
    else body = renderHome();

    appEl.innerHTML = renderHeader() + body;
    bindDynamicInputs();
  }

  function bindDynamicInputs() {
    var cfgChapter = document.getElementById('cfgChapter');
    if (cfgChapter) cfgChapter.addEventListener('change', function (e) { ui.config.chapterId = e.target.value; });
    var cfgOrder = document.getElementById('cfgOrder');
    if (cfgOrder) cfgOrder.addEventListener('change', function (e) { ui.config.order = e.target.value; });
    var cfgCount = document.getElementById('cfgCount');
    if (cfgCount) cfgCount.addEventListener('change', function (e) { ui.config.count = e.target.value; });
    var cfgPreferWeak = document.getElementById('cfgPreferWeak');
    if (cfgPreferWeak) cfgPreferWeak.addEventListener('change', function (e) { ui.config.preferWeakExam = e.target.checked; });

    var fillInput = document.getElementById('fillInput');
    if (fillInput && ui.session) {
      fillInput.addEventListener('input', function (e) {
        var q = BY_ID[ui.session.itemIds[ui.session.index]];
        ui.session.drafts[q.id] = e.target.value;
      });
      fillInput.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') {
          e.preventDefault();
          var q = BY_ID[ui.session.itemIds[ui.session.index]];
          if (ui.session.isExam) {
            saveActiveSession();
            showToast('已暂存答案');
          } else {
            submitPracticeItem(q, fillInput.value);
          }
        }
      });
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
    var browseChapter = document.getElementById('browseChapter');
    if (browseChapter) browseChapter.addEventListener('change', function (e) { ui.browse.chapterId = e.target.value; ui.browse.page = 1; render(); });
    var browseType = document.getElementById('browseType');
    if (browseType) browseType.addEventListener('change', function (e) { ui.browse.type = e.target.value; ui.browse.page = 1; render(); });
    var browseStatus = document.getElementById('browseStatus');
    if (browseStatus) browseStatus.addEventListener('change', function (e) { ui.browse.status = e.target.value; ui.browse.page = 1; render(); });
    var browseShowAns = document.getElementById('browseShowAns');
    if (browseShowAns) browseShowAns.addEventListener('change', function (e) { ui.browse.showAnswers = e.target.checked; render(); });

    var prefAutoRemove = document.getElementById('prefAutoRemove');
    if (prefAutoRemove) prefAutoRemove.addEventListener('change', function (e) { store.prefs.autoRemoveWrongAfter = Number(e.target.value); persist(); showToast('已保存设置'); });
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
          showToast('已导入 ' + res.summary.statCount + ' 条答题记录');
          render();
        };
        reader.readAsText(file);
      });
    }
  }

  function onClick(e) {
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

    var toggleType = e.target.closest('[data-toggle-type]');
    if (toggleType) {
      var t = toggleType.getAttribute('data-toggle-type');
      ui.config.types[t] = !ui.config.types[t];
      render();
      return;
    }

    var startCh = e.target.closest('[data-start-chapter]');
    if (startCh) {
      startChapter(startCh.getAttribute('data-start-chapter'));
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
      if (q.type === 'multi') {
        var arr = Array.isArray(ui.session.drafts[q.id]) ? ui.session.drafts[q.id].slice() : [];
        var idx = arr.indexOf(origKey);
        if (idx === -1) arr.push(origKey);
        else arr.splice(idx, 1);
        ui.session.drafts[q.id] = arr.sort();
        saveActiveSession();
        render();
      } else if (ui.session.isExam) {
        ui.session.drafts[q.id] = origKey;
        saveActiveSession();
        render();
      } else {
        submitPracticeItem(q, origKey);
      }
      return;
    }

    var overrideBtn = e.target.closest('[data-override]');
    if (overrideBtn && ui.session) {
      var curQ = BY_ID[ui.session.itemIds[ui.session.index]];
      overrideFillResult(curQ, overrideBtn.getAttribute('data-override') === 'correct');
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
      var nowStarred = Core.toggleStar(store, qid);
      persist();
      showToast(nowStarred ? '已加入收藏' : '已取消收藏');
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
      if (item) startSession({ mode: 'single', title: '单题练习', items: [item], isExam: false });
      return;
    }

    var startList = e.target.closest('[data-start-list]');
    if (startList) {
      var kind = startList.getAttribute('data-start-list');
      var ids = kind === 'wrong' ? store.wrongIds : store.starredIds;
      var items = ids.map(function (id) { return BY_ID[id]; }).filter(function (q) { return q && q.type !== 'essay'; });
      startSession({
        mode: kind,
        title: kind === 'wrong' ? '错题重练' : '收藏专项',
        items: Core.shuffleArray(items),
        isExam: false,
      });
      return;
    }

    var essayFilter = e.target.closest('[data-essay-filter]');
    if (essayFilter) {
      ui.essay.filter = essayFilter.getAttribute('data-essay-filter');
      ui.essay.index = 0;
      ui.essay.revealed = false;
      render();
      return;
    }

    var essayMode = e.target.closest('[data-essay-mode]');
    if (essayMode) {
      ui.essay.mode = essayMode.getAttribute('data-essay-mode');
      render();
      return;
    }

    var essayNav = e.target.closest('[data-essay-nav]');
    if (essayNav) {
      ui.essay.index += Number(essayNav.getAttribute('data-essay-nav'));
      ui.essay.revealed = false;
      render();
      return;
    }

    var essayGrade = e.target.closest('[data-essay-grade]');
    if (essayGrade) {
      var epool = getEssayPool();
      var eq = epool[ui.essay.index];
      if (eq) {
        var ok = essayGrade.getAttribute('data-essay-grade') === 'mastered';
        Core.recordAnswer(store, eq.id, ok);
        persist();
        showToast(ok ? '已标记为掌握' : '已标记待加强');
        if (ui.essay.index < epool.length - 1) ui.essay.index += 1;
        ui.essay.revealed = false;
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
    if (act === 'quickSmart') {
      var pool = QUESTIONS.filter(function (q) { return q.type !== 'essay'; });
      startSession({ mode: 'smart', title: '智能刷题 20 题', items: Core.pickWeightedQuestions(pool, store.stats, 20), isExam: false });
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
    } else if (act === 'submitMulti' && ui.session) {
      var mq = BY_ID[ui.session.itemIds[ui.session.index]];
      var mdraft = ui.session.drafts[mq.id] || [];
      if (!mdraft.length) return;
      if (ui.session.isExam) {
        saveActiveSession();
        if (ui.session.index < ui.session.itemIds.length - 1) ui.session.index += 1;
        render();
      } else {
        submitPracticeItem(mq, mdraft);
      }
    } else if (act === 'submitFill' && ui.session) {
      var fq = BY_ID[ui.session.itemIds[ui.session.index]];
      var inp = document.getElementById('fillInput');
      var val = inp ? inp.value : (ui.session.drafts[fq.id] || '');
      if (ui.session.isExam) {
        ui.session.drafts[fq.id] = val;
        saveActiveSession();
        showToast('已暂存答案');
      } else {
        submitPracticeItem(fq, val);
      }
    } else if (act === 'finishQuiz' && ui.session) {
      if (ui.session.isExam) {
        var unanswered = ui.session.itemIds.filter(function (id) {
          var d = ui.session.drafts[id];
          return d === undefined || d === null || (Array.isArray(d) ? d.length === 0 : String(d).trim() === '');
        }).length;
        if (unanswered > 0 && !window.confirm('还有 ' + unanswered + ' 道题未作答，确定现在交卷评分吗？')) return;
      }
      finishSession();
    } else if (act === 'retryResultWrongs' && ui.lastResult) {
      var wrs = ui.lastResult.items.filter(function (q) { return ui.lastResult.summary.wrongIds.indexOf(q.id) !== -1; });
      startSession({ mode: 'wrong', title: '本轮错题重练', items: Core.shuffleArray(wrs), isExam: false });
    } else if (act === 'revealEssay') {
      ui.essay.revealed = true;
      render();
    } else if (act === 'clearWrong') {
      if (window.confirm('确定清空毛概错题本吗？')) {
        store.wrongIds = [];
        persist();
        render();
      }
    } else if (act === 'clearHistory') {
      if (window.confirm('确定清空毛概答题历史吗？（不会清除错题本和单题统计）')) {
        store.history = [];
        persist();
        render();
      }
    } else if (act === 'exportBackup') {
      var blob = new Blob([Core.exportBackup(store)], { type: 'application/json;charset=utf-8' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = 'maogai-progress-' + new Date().toISOString().slice(0, 10) + '.json';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      showToast('已导出进度文件');
    } else if (act === 'resetAll') {
      if (window.confirm('确定重置毛概刷题站的全部进度、错题本、收藏与历史吗？此操作无法撤销。')) {
        store = Core.createEmptyStore(BANK_KEY);
        persist();
        showToast('已重置毛概全部进度');
        render();
      }
    }
  }

  function onKeyDown(e) {
    var tag = e.target && e.target.tagName ? e.target.tagName.toLowerCase() : '';
    var inInput = tag === 'input' || tag === 'textarea' || tag === 'select';

    if (ui.view === 'essay' && ui.essay.mode === 'card' && !inInput) {
      if (e.key === ' ') {
        e.preventDefault();
        ui.essay.revealed = !ui.essay.revealed;
        render();
      } else if (e.key === 'ArrowLeft' && ui.essay.index > 0) {
        ui.essay.index -= 1;
        ui.essay.revealed = false;
        render();
      } else if (e.key === 'ArrowRight') {
        var ep = getEssayPool();
        if (ui.essay.index < ep.length - 1) {
          ui.essay.index += 1;
          ui.essay.revealed = false;
          render();
        }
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
    if (e.key.toLowerCase() === 's') {
      e.preventDefault();
      var st = Core.toggleStar(store, q.id);
      persist();
      showToast(st ? '已加入收藏' : '已取消收藏');
      render();
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      var res = ui.session.results[q.id];
      if (!ui.session.isExam && !res && q.type === 'multi') {
        var dr = ui.session.drafts[q.id] || [];
        if (dr.length) submitPracticeItem(q, dr);
      } else if (ui.session.index < ui.session.itemIds.length - 1) {
        clearAutoNext();
        ui.session.index += 1;
        saveActiveSession();
        render();
      }
      return;
    }

    if (q.optionCount > 0 && (ui.session.isExam || !ui.session.results[q.id])) {
      var orderKeys = getOptionOrder(q, ui.session);
      var key = e.key.toUpperCase();
      var idx = -1;
      if (/^[1-9]$/.test(key)) idx = Number(key) - 1;
      else if (/^[A-E]$/.test(key)) idx = key.charCodeAt(0) - 65;
      if (idx >= 0 && idx < orderKeys.length) {
        e.preventDefault();
        var origKey = orderKeys[idx];
        if (q.type === 'multi') {
          var arr = Array.isArray(ui.session.drafts[q.id]) ? ui.session.drafts[q.id].slice() : [];
          var p = arr.indexOf(origKey);
          if (p === -1) arr.push(origKey);
          else arr.splice(p, 1);
          ui.session.drafts[q.id] = arr.sort();
          saveActiveSession();
          render();
        } else if (ui.session.isExam) {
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
    var validViews = ['home','quiz','result','wrong','starred','essay','browse','history'];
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
    var validViews = ['home','quiz','result','wrong','starred','essay','browse','history'];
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
  window.ExamQuizModules['maogai'] = { mount: mount, unmount: unmount, setView: setView };
})();
