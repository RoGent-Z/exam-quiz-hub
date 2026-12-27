/* 毛概分页：仅保留 随机刷题（50 题按比例）/ 错题本 / 题库 */
(function () {
  'use strict';

  var BANK_KEY = 'maogai';
  var QUIZ_SIZE = 50;
  var OBJECTIVE_TYPES = ['single', 'multi', 'judge'];
  var WHEEL_COOLDOWN_MS = 220;

  var Core = window.QuizCore;
  var Icons = window.QuizIcons;
  var BANK = window.EXAM_QUIZ_BANKS[BANK_KEY];
  var QUESTIONS = BANK.questions;
  var OBJECTIVE_POOL = QUESTIONS.filter(function (q) {
    return OBJECTIVE_TYPES.indexOf(q.type) !== -1;
  });
  var BY_ID = Object.create(null);
  QUESTIONS.forEach(function (q) { BY_ID[q.id] = q; });

  var TYPE_LABEL = {
    single: '单选题',
    multi: '多选题',
    judge: '判断题',
    fill: '填空题',
    essay: '简答题',
  };

  var TYPE_ALLOC = Core.allocateByTypeProportion({
    single: OBJECTIVE_POOL.filter(function (q) { return q.type === 'single'; }).length,
    multi: OBJECTIVE_POOL.filter(function (q) { return q.type === 'multi'; }).length,
    judge: OBJECTIVE_POOL.filter(function (q) { return q.type === 'judge'; }).length,
  }, QUIZ_SIZE);

  var store = Core.loadStore(BANK_KEY);
  var appEl = null;
  var hostCtx = null;
  var mounted = false;
  var lastNotifiedView = null;
  var lastWheelAt = 0;

  var ui = {
    view: 'home', // home | quiz | result | wrong | browse
    session: null,
    lastResult: null,
    wrong: {
      search: '',
      showAnswers: true,
    },
    browse: {
      search: '',
      type: 'all',
      showAnswers: true,
      page: 1,
      pageSize: 25,
    },
  };

  function showToast(msg) {
    if (hostCtx && hostCtx.showToast) hostCtx.showToast(msg);
  }

  function persist() {
    Core.saveStore(BANK_KEY, store);
  }

  function saveActiveSession() {
    if (!ui.session) {
      store.activeSession = null;
    } else {
      store.activeSession = {
        mode: ui.session.mode,
        title: ui.session.title,
        itemIds: ui.session.itemIds.slice(),
        index: ui.session.index,
        drafts: ui.session.drafts,
        results: ui.session.results,
      };
    }
    persist();
  }

  function startRandomRound() {
    var built = Core.buildProportionalQuiz(OBJECTIVE_POOL, store.stats, OBJECTIVE_TYPES, QUIZ_SIZE);
    ui.session = {
      mode: 'random',
      title: '随机刷题',
      itemIds: built.items.map(function (q) { return q.id; }),
      index: 0,
      drafts: {},
      results: {},
    };
    saveActiveSession();
    ui.view = 'quiz';
    render();
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  function startWrongRound(items) {
    var list = (items || []).filter(function (q) {
      return q && OBJECTIVE_TYPES.indexOf(q.type) !== -1;
    });
    if (!list.length) {
      showToast('当前没有可刷的选择/判断错题');
      return;
    }
    ui.session = {
      mode: 'wrong',
      title: '错题重练',
      itemIds: Core.shuffleArray(list).map(function (q) { return q.id; }),
      index: 0,
      drafts: {},
      results: {},
    };
    saveActiveSession();
    ui.view = 'quiz';
    render();
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  function resumeSession() {
    var saved = store.activeSession;
    if (!saved || !Array.isArray(saved.itemIds) || !saved.itemIds.length) return;
    var validIds = saved.itemIds.filter(function (id) {
      return Boolean(BY_ID[id]) && OBJECTIVE_TYPES.indexOf(BY_ID[id].type) !== -1;
    });
    if (!validIds.length) {
      store.activeSession = null;
      persist();
      return;
    }
    ui.session = {
      mode: saved.mode || 'random',
      title: saved.title || '随机刷题',
      itemIds: validIds,
      index: Math.min(Math.max(0, saved.index || 0), validIds.length - 1),
      drafts: saved.drafts || {},
      results: saved.results || {},
    };
    ui.view = 'quiz';
    render();
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  function submitAnswer(q, userAnswer) {
    var sess = ui.session;
    if (!sess || sess.results[q.id]) return;
    var prevWeight = Core.computeQuestionWeight(store.stats[q.id]);
    var graded = Core.gradeQuestion(q, userAnswer);
    var nextStat = Core.recordAnswer(store, q.id, graded.isCorrect);
    sess.drafts[q.id] = userAnswer;
    sess.results[q.id] = {
      answered: true,
      isCorrect: graded.isCorrect,
      userAnswer: graded.normalizedUser,
      expected: graded.expected,
      prevWeight: prevWeight,
      nextWeight: nextStat.weight,
    };
    saveActiveSession();
    render();
  }

  function submitCurrentMulti() {
    var sess = ui.session;
    if (!sess) return;
    var q = BY_ID[sess.itemIds[sess.index]];
    if (!q || q.type !== 'multi' || sess.results[q.id]) return;
    var picked = Array.isArray(sess.drafts[q.id]) ? sess.drafts[q.id] : [];
    if (!picked.length) {
      showToast('请先勾选至少一个选项');
      return;
    }
    submitAnswer(q, picked);
  }

  function moveQuestion(delta) {
    var sess = ui.session;
    if (!sess) return false;
    var next = sess.index + delta;
    if (next < 0 || next >= sess.itemIds.length) return false;
    sess.index = next;
    saveActiveSession();
    render();
    window.scrollTo({ top: 0, behavior: 'instant' });
    return true;
  }

  function finishRound() {
    var sess = ui.session;
    if (!sess) return;
    var items = sess.itemIds.map(function (id) { return BY_ID[id]; }).filter(Boolean);
    var correctCount = 0;
    var wrongItems = [];
    var byType = {};

    items.forEach(function (q) {
      if (!byType[q.type]) byType[q.type] = { total: 0, correct: 0 };
      byType[q.type].total += 1;
      var res = sess.results[q.id];
      if (res && res.isCorrect) {
        correctCount += 1;
        byType[q.type].correct += 1;
      } else {
        wrongItems.push(q);
      }
    });

    ui.lastResult = {
      title: sess.title,
      total: items.length,
      answered: Object.keys(sess.results).length,
      correct: correctCount,
      accuracy: items.length ? Math.round((correctCount / items.length) * 100) : 0,
      byType: byType,
      wrongItems: wrongItems,
      results: sess.results,
    };

    ui.session = null;
    store.activeSession = null;
    persist();
    ui.view = 'result';
    render();
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  function renderSubnav() {
    var wrongCount = store.wrongIds.filter(function (id) { return Boolean(BY_ID[id]); }).length;
    var tabs = [
      { id: 'home', label: '随机刷题' },
      { id: 'wrong', label: '错题本', badge: wrongCount },
      { id: 'browse', label: '题库', badge: QUESTIONS.length },
    ];
    return (
      '<nav class="subnav-bar" aria-label="毛概功能分页">' +
        '<div class="subnav-inner">' +
          tabs.map(function (t) {
            var active = ui.view === t.id || ((ui.view === 'quiz' || ui.view === 'result') && t.id === 'home');
            return '<button type="button" class="subnav-tab ' + (active ? 'is-active' : '') + '" data-nav="' + t.id + '">' +
              t.label +
              (typeof t.badge === 'number' && t.badge > 0 ? '<span class="tab-badge">' + t.badge + '</span>' : '') +
            '</button>';
          }).join('') +
        '</div>' +
      '</nav>'
    );
  }

  var TYPE_SPECS = [
    { type: 'single', label: '单选题', maxScore: TYPE_ALLOC.single * 2, prior: 0.25 },
    { type: 'multi', label: '多选题', maxScore: TYPE_ALLOC.multi * 2, prior: 0.1 },
    { type: 'judge', label: '判断题', maxScore: TYPE_ALLOC.judge * 2, prior: 0.5 },
  ];

  function renderTypeStatsTable() {
    var bd = Core.computeTypeBreakdown(OBJECTIVE_POOL, TYPE_SPECS, store);
    var renderRow = function (r, isTotal) {
      var accText = r.accuracy === null ? '—' : r.accuracy.toFixed(1) + '%';
      var estText = r.estimatedScore === null
        ? '—'
        : '<strong>' + r.estimatedScore.toFixed(1) + '</strong> <span class="score-den">/ ' + r.maxScore + '</span>';
      return (
        '<tr class="' + (isTotal ? 'is-total-row' : '') + '">' +
          '<td>' + r.label + '</td>' +
          '<td class="cov-cell">' +
            '<div class="cov-top tabular"><span>' + r.practiced + ' / ' + r.total + '</span><span>' + r.coverage.toFixed(1) + '%</span></div>' +
            '<div class="cov-bar"><div class="cov-fill" style="width:' + Math.min(100, r.coverage) + '%"></div></div>' +
          '</td>' +
          '<td class="tabular">' + accText + '</td>' +
          '<td class="tabular">' + estText + '</td>' +
        '</tr>'
      );
    };
    return (
      '<section class="panel stats-table-panel">' +
        '<div class="stats-table-head"><span>分题型统计</span></div>' +
        '<div class="table-wrap"><table class="data-table">' +
          '<thead><tr><th>题型</th><th>总覆盖率</th><th>正确率</th><th>加权推测得分</th></tr></thead>' +
          '<tbody>' +
            bd.rows.map(function (r) { return renderRow(r, false); }).join('') +
            renderRow(Object.assign({ label: '总计' }, bd.total), true) +
          '</tbody>' +
        '</table></div>' +
      '</section>'
    );
  }

  function renderHome() {
    var ov = Core.computeOverview(OBJECTIVE_POOL, store);
    var pct = ov.total > 0 ? Math.round((ov.practiced / ov.total) * 100) : 0;
    var saved = store.activeSession && Array.isArray(store.activeSession.itemIds) && store.activeSession.itemIds.length
      ? store.activeSession
      : null;
    var savedDone = saved ? Object.keys(saved.results || {}).length : 0;

    return (
      '<main class="app-main is-narrow">' +
        '<section class="panel start-panel">' +
          '<div class="start-top">' +
            '<div>' +
              '<h1 class="start-title">毛概随机刷题</h1>' +
              '<div class="start-meta">每轮 ' + QUIZ_SIZE + ' 题 · 单选 ' + TYPE_ALLOC.single + ' / 多选 ' + TYPE_ALLOC.multi + ' / 判断 ' + TYPE_ALLOC.judge + '</div>' +
            '</div>' +
            '<div class="start-actions">' +
              (saved
                ? '<button type="button" class="btn btn-primary btn-lg" data-action="resume">' +
                    '继续上次（' + ((saved.index || 0) + 1) + ' / ' + saved.itemIds.length + '）</button>' +
                  '<button type="button" class="btn btn-secondary btn-lg" data-action="startRandom">新抽 ' + QUIZ_SIZE + ' 题</button>'
                : '<button type="button" class="btn btn-primary btn-lg" data-action="startRandom">' +
                    Icons.icon('spark', { size: 17 }) + '开始随机刷题（' + QUIZ_SIZE + ' 题）</button>') +
            '</div>' +
          '</div>' +

          '<div class="progress-track" style="margin:20px 0 18px"><div class="progress-fill" style="width:' + pct + '%"></div></div>' +

          '<div class="compact-stats">' +
            '<div class="compact-stat"><span class="stat-label">已练题量</span><span class="compact-val">' + ov.practiced + ' / ' + ov.total + '</span></div>' +
            '<div class="compact-stat"><span class="stat-label">未练题量</span><span class="compact-val">' + ov.unpracticed + '</span></div>' +
            '<div class="compact-stat"><span class="stat-label">累计正确率</span><span class="compact-val">' + ov.accuracy + '%</span></div>' +
            '<div class="compact-stat"><span class="stat-label">错题本</span><span class="compact-val">' + ov.wrongCount + '</span></div>' +
          '</div>' +

          (saved ? '<div class="stat-meta" style="margin-top:14px">上次已作答 ' + savedDone + ' / ' + saved.itemIds.length + ' 题</div>' : '') +
        '</section>' +

        renderTypeStatsTable() +
      '</main>'
    );
  }

  function renderQuiz() {
    var sess = ui.session;
    if (!sess) return renderHome();
    var q = BY_ID[sess.itemIds[sess.index]];
    if (!q) return renderHome();

    var res = sess.results[q.id] || null;
    var draft = sess.drafts[q.id];
    var isMulti = q.type === 'multi';
    var selectedArr = Array.isArray(draft) ? draft : (draft ? [draft] : []);
    var optionKeys = Object.keys(q.options || {});
    var curWeight = Core.computeQuestionWeight(store.stats[q.id]);
    var answeredCount = Object.keys(sess.results).length;
    var isLast = sess.index === sess.itemIds.length - 1;

    var optionsHtml = '<div class="options-list">' +
      optionKeys.map(function (key) {
        var isSelected = selectedArr.indexOf(key) !== -1;
        var cls = 'option-btn';
        var disabled = '';
        if (res) {
          disabled = ' disabled';
          var isCorrectOpt = q.answer.indexOf(key) !== -1;
          if (isSelected && isCorrectOpt) cls += ' is-correct';
          else if (isSelected && !isCorrectOpt) cls += ' is-wrong';
          else if (!isSelected && isCorrectOpt) cls += ' is-missed';
        } else if (isSelected) {
          cls += ' is-selected';
        }
        return (
          '<button type="button" class="' + cls + '" data-option="' + key + '"' + disabled + '>' +
            '<span class="option-key">' + key + '</span>' +
            '<span class="option-text">' + Core.escapeHtml(q.options[key]) + '</span>' +
          '</button>'
        );
      }).join('') +
    '</div>';

    var multiSubmitHtml = isMulti && !res
      ? '<div class="multi-bar">' +
          '<button type="button" class="btn btn-primary" data-action="submitMulti" ' + (selectedArr.length === 0 ? 'disabled' : '') + '>确认答案（' + selectedArr.length + '）</button>' +
          '<span class="stat-meta">在题目卡片内右键也可直接确认</span>' +
        '</div>'
      : '';

    var feedbackHtml = '';
    if (res) {
      var ansLabel = q.type === 'judge'
        ? q.options[q.answer]
        : q.answer + '（' + q.answer.split('').map(function (k) { return q.options[k]; }).join('；') + '）';
      feedbackHtml =
        '<div class="feedback-box ' + (res.isCorrect ? 'is-ok' : 'is-bad') + '">' +
          '<div class="feedback-head">' +
            '<span>' + (res.isCorrect ? '回答正确' : '回答有误') + '</span>' +
            '<span class="weight-delta tabular">' + Core.formatWeight(res.prevWeight) + ' → ' + Core.formatWeight(res.nextWeight) + '</span>' +
          '</div>' +
          '<div class="feedback-body">正确答案：<strong>' + Core.escapeHtml(ansLabel) + '</strong></div>' +
        '</div>';
    }

    var navDots = sess.itemIds.map(function (id, idx) {
      var cls = 'nav-dot';
      if (idx === sess.index) cls += ' is-current';
      if (sess.results[id]) cls += sess.results[id].isCorrect ? ' is-ok' : ' is-bad';
      return '<button type="button" class="' + cls + '" data-jump="' + idx + '">' + (idx + 1) + '</button>';
    }).join('');

    return (
      '<main class="app-main">' +
        '<div class="quiz-topbar">' +
          '<div class="quiz-meta-left">' +
            '<button type="button" class="btn btn-secondary btn-sm" data-action="backHome">' + Icons.icon('arrowLeft', { size: 15 }) + '返回</button>' +
            '<span class="quiz-tag">' + Core.escapeHtml(sess.title) + '</span>' +
            '<span class="quiz-tag quiz-tag-muted tabular">' + (sess.index + 1) + ' / ' + sess.itemIds.length + '</span>' +
          '</div>' +
          '<div class="quiz-meta-left">' +
            '<span class="stat-meta tabular">已答 ' + answeredCount + ' / ' + sess.itemIds.length + '</span>' +
            '<button type="button" class="btn btn-primary btn-sm" data-action="finish">结束本轮</button>' +
          '</div>' +
        '</div>' +

        '<div class="progress-track" style="margin-bottom:18px"><div class="progress-fill" style="width:' + Math.round((answeredCount / sess.itemIds.length) * 100) + '%"></div></div>' +

        '<div class="quiz-layout">' +
          '<section class="panel question-card" id="questionCard">' +
            '<div class="browse-item-head">' +
              '<div class="browse-tags">' +
                '<span class="status-chip mg-type-' + q.type + '">' + TYPE_LABEL[q.type] + '</span>' +
                '<span class="weight-chip tabular">' + Core.formatWeight(curWeight) + '</span>' +
                '<span class="stat-meta tabular">#' + q.order + '</span>' +
              '</div>' +
              '<span class="stat-meta">' + (isMulti ? '右键确认' : '滚轮切题') + '</span>' +
            '</div>' +
            '<div class="question-stem is-serif">' + Core.escapeHtml(q.title) + '</div>' +
            optionsHtml +
            multiSubmitHtml +
            feedbackHtml +
            '<div class="quiz-footer">' +
              '<button type="button" class="btn btn-secondary" data-action="prevQ" ' + (sess.index === 0 ? 'disabled' : '') + '>' + Icons.icon('chevronLeft', { size: 16 }) + '上一题</button>' +
              (isLast
                ? '<button type="button" class="btn btn-primary" data-action="finish">查看本轮结果</button>'
                : '<button type="button" class="btn btn-primary" data-action="nextQ">下一题' + Icons.icon('chevronRight', { size: 16 }) + '</button>') +
            '</div>' +
          '</section>' +

          '<aside class="panel quiz-sidebar">' +
            '<div class="sidebar-head"><span>题号</span><span>' + answeredCount + ' / ' + sess.itemIds.length + '</span></div>' +
            '<div class="nav-grid">' + navDots + '</div>' +
          '</aside>' +
        '</div>' +
      '</main>'
    );
  }

  function renderResult() {
    var r = ui.lastResult;
    if (!r) return renderHome();
    var typeRows = Object.keys(r.byType).map(function (t) {
      var bt = r.byType[t];
      var pct = bt.total ? Math.round((bt.correct / bt.total) * 100) : 0;
      return '<tr><td>' + TYPE_LABEL[t] + '</td><td class="tabular">' + bt.correct + ' / ' + bt.total + '</td><td class="tabular">' + pct + '%</td></tr>';
    }).join('');

    var wrongHtml = r.wrongItems.length
      ? r.wrongItems.map(function (q) {
          var res = r.results[q.id] || {};
          var ansStr = q.type === 'judge'
            ? q.options[q.answer]
            : q.answer + '（' + q.answer.split('').map(function (k) { return q.options[k]; }).join('；') + '）';
          var userStr = res.answered
            ? (q.type === 'judge' ? (q.options[res.userAnswer] || res.userAnswer) : res.userAnswer)
            : '未作答';
          return (
            '<div class="browse-item">' +
              '<div class="browse-item-head">' +
                '<div class="browse-tags">' +
                  '<span class="status-chip mg-type-' + q.type + '">' + TYPE_LABEL[q.type] + '</span>' +
                  '<span class="stat-meta tabular">#' + q.order + '</span>' +
                '</div>' +
                '<span class="weight-chip tabular">' + Core.formatWeight(Core.computeQuestionWeight(store.stats[q.id])) + '</span>' +
              '</div>' +
              '<div class="browse-stem">' + Core.escapeHtml(q.title) + '</div>' +
              '<div class="browse-answer-bar">' +
                '你的作答：<strong style="color:var(--bad)">' + Core.escapeHtml(userStr) + '</strong> &nbsp;·&nbsp; ' +
                '正确答案：<strong style="color:var(--ok)">' + Core.escapeHtml(ansStr) + '</strong>' +
              '</div>' +
            '</div>'
          );
        }).join('')
      : '<div class="panel empty-state"><div class="empty-state-title">全部答对</div></div>';

    return (
      '<main class="app-main is-narrow">' +
        '<section class="panel result-hero">' +
          '<div class="score-ring ' + (r.accuracy >= 60 ? 'is-pass' : 'is-fail') + '">' +
            '<span class="score-ring-num">' + r.accuracy + '%</span>' +
            '<span class="score-ring-den">' + r.correct + ' / ' + r.total + '</span>' +
          '</div>' +
          '<div>' +
            '<h1 class="hero-heading" style="font-size:24px;margin:0 0 12px">' + Core.escapeHtml(r.title) + '完成</h1>' +
            '<div class="hero-actions">' +
              (r.wrongItems.length ? '<button type="button" class="btn btn-primary" data-action="retryResultWrongs">重练本轮错题（' + r.wrongItems.length + '）</button>' : '') +
              '<button type="button" class="btn btn-secondary" data-action="startRandom">再来 ' + QUIZ_SIZE + ' 题</button>' +
              '<button type="button" class="btn btn-ghost" data-nav="home">返回</button>' +
            '</div>' +
          '</div>' +
        '</section>' +

        '<section class="panel panel-pad" style="margin-bottom:20px">' +
          '<div class="table-wrap"><table class="data-table">' +
            '<thead><tr><th>题型</th><th>答对 / 总数</th><th>正确率</th></tr></thead>' +
            '<tbody>' + typeRows + '</tbody>' +
          '</table></div>' +
        '</section>' +

        '<section>' +
          '<h2 class="section-title">错题与未答（' + r.wrongItems.length + '）</h2>' +
          '<div class="list-stack">' + wrongHtml + '</div>' +
        '</section>' +
      '</main>'
    );
  }

  function renderWrong() {
    var kw = ui.wrong.search.trim().toLowerCase();
    var allWrong = store.wrongIds.map(function (id) { return BY_ID[id]; }).filter(Boolean);
    var filtered = kw
      ? allWrong.filter(function (q) {
          return (q.title + ' ' + q.answer + ' ' + Object.values(q.options || {}).join(' ')).toLowerCase().indexOf(kw) !== -1;
        })
      : allWrong;

    var listHtml = filtered.length
      ? '<div class="list-stack">' + filtered.map(function (q) {
          var s = store.stats[q.id] || {};
          var w = Core.computeQuestionWeight(s);
          var ansStr = q.type === 'judge'
            ? q.options[q.answer]
            : (q.optionCount > 0 ? q.answer + ' · ' + q.answer.split('').map(function (k) { return q.options[k]; }).join('；') : q.answer);
          return (
            '<div class="browse-item">' +
              '<div class="browse-item-head">' +
                '<div class="browse-tags">' +
                  '<span class="status-chip mg-type-' + q.type + '">' + TYPE_LABEL[q.type] + '</span>' +
                  '<span class="weight-chip tabular">' + Core.formatWeight(w) + '</span>' +
                  '<span class="stat-meta tabular">错 ' + (s.wrongCount || 0) + ' · 对 ' + (s.correctCount || 0) + '</span>' +
                '</div>' +
                '<div class="hero-actions">' +
                  (OBJECTIVE_TYPES.indexOf(q.type) !== -1 ? '<button type="button" class="btn btn-secondary btn-sm" data-practice-one="' + q.id + '">练习</button>' : '') +
                  '<button type="button" class="btn btn-ghost btn-sm" data-remove-wrong="' + q.id + '">移出</button>' +
                '</div>' +
              '</div>' +
              '<div class="browse-stem">' + Core.escapeHtml(q.title) + '</div>' +
              (ui.wrong.showAnswers ? '<div class="browse-answer-bar">答案：<strong>' + Core.escapeHtml(ansStr) + '</strong></div>' : '') +
            '</div>'
          );
        }).join('') + '</div>'
      : '<div class="panel empty-state"><div class="empty-state-title">' + (allWrong.length ? '无匹配错题' : '错题本为空') + '</div></div>';

    return (
      '<main class="app-main is-narrow">' +
        '<div class="section-row">' +
          '<h1 class="section-title" style="font-size:22px">错题本（' + allWrong.length + '）</h1>' +
          '<div class="hero-actions">' +
            (filtered.length ? '<button type="button" class="btn btn-primary btn-sm" data-action="startWrongAll">重练错题</button>' : '') +
            (allWrong.length ? '<button type="button" class="btn btn-danger btn-sm" data-action="clearWrong">清空</button>' : '') +
          '</div>' +
        '</div>' +
        '<div class="toolbar">' +
          '<div class="search-wrap">' + Icons.icon('search', { size: 16 }) +
            '<input type="search" class="text-input" id="wrongSearch" placeholder="搜索错题…" value="' + Core.escapeHtml(ui.wrong.search) + '" />' +
          '</div>' +
          '<label class="toggle-line"><input type="checkbox" id="wrongShowAns" ' + (ui.wrong.showAnswers ? 'checked' : '') + ' />显示答案</label>' +
        '</div>' +
        listHtml +
      '</main>'
    );
  }

  function renderBrowse() {
    var kw = ui.browse.search.trim().toLowerCase();
    var filtered = QUESTIONS.filter(function (q) {
      if (ui.browse.type !== 'all' && q.type !== ui.browse.type) return false;
      if (kw) {
        var hay = (q.title + ' ' + q.answer + ' ' + Object.values(q.options || {}).join(' ')).toLowerCase();
        if (hay.indexOf(kw) === -1) return false;
      }
      return true;
    });
    var totalPages = Math.max(1, Math.ceil(filtered.length / ui.browse.pageSize));
    ui.browse.page = Math.min(Math.max(1, ui.browse.page), totalPages);
    var start = (ui.browse.page - 1) * ui.browse.pageSize;
    var slice = filtered.slice(start, start + ui.browse.pageSize);

    var typeChips = [
      { id: 'all', label: '全部 ' + QUESTIONS.length },
      { id: 'single', label: '单选 ' + BANK.typeCounts.single },
      { id: 'multi', label: '多选 ' + BANK.typeCounts.multi },
      { id: 'judge', label: '判断 ' + BANK.typeCounts.judge },
      { id: 'fill', label: '填空 ' + BANK.typeCounts.fill },
      { id: 'essay', label: '简答 ' + BANK.typeCounts.essay },
    ].map(function (c) {
      return '<button type="button" class="pill ' + (ui.browse.type === c.id ? 'is-active' : '') + '" data-browse-type="' + c.id + '">' + c.label + '</button>';
    }).join('');

    var rows = slice.length
      ? slice.map(function (q) {
          var s = store.stats[q.id];
          var w = Core.computeQuestionWeight(s);
          var optsHtml = '';
          if (q.optionCount > 0) {
            optsHtml = '<div class="browse-options">' + Object.keys(q.options).map(function (k) {
              var isAns = ui.browse.showAnswers && q.answer.indexOf(k) !== -1;
              return '<div class="browse-opt ' + (isAns ? 'is-answer' : '') + '">' + k + '. ' + Core.escapeHtml(q.options[k]) + '</div>';
            }).join('') + '</div>';
          }
          var ansHtml = '';
          if (ui.browse.showAnswers) {
            if (q.type === 'essay') {
              var ep = Core.splitEssayPoints(q.answer);
              ansHtml = '<div class="browse-answer-bar">' +
                (ep.intro ? '<div style="margin-bottom:6px;font-weight:600">' + Core.escapeHtml(ep.intro) + '</div>' : '') +
                '<ul class="essay-points">' + ep.points.map(function (pt) { return '<li>' + Core.escapeHtml(pt) + '</li>'; }).join('') + '</ul>' +
              '</div>';
            } else {
              var aText = q.type === 'judge' ? q.options[q.answer] : (q.acceptedAnswers ? q.acceptedAnswers.join(' / ') : q.answer);
              ansHtml = '<div class="browse-answer-bar">答案：<strong>' + Core.escapeHtml(aText) + '</strong></div>';
            }
          }
          return (
            '<div class="browse-item">' +
              '<div class="browse-item-head">' +
                '<div class="browse-tags">' +
                  '<span class="stat-meta tabular">#' + q.order + '</span>' +
                  '<span class="status-chip mg-type-' + q.type + '">' + TYPE_LABEL[q.type] + '</span>' +
                  (OBJECTIVE_TYPES.indexOf(q.type) !== -1 ? '<span class="weight-chip tabular">' + Core.formatWeight(w) + '</span>' : '') +
                '</div>' +
              '</div>' +
              '<div class="browse-stem">' + Core.escapeHtml(q.title) + '</div>' +
              optsHtml +
              ansHtml +
            '</div>'
          );
        }).join('')
      : '<div class="panel empty-state"><div class="empty-state-title">没有匹配题目</div></div>';

    return (
      '<main class="app-main">' +
        '<div class="section-row">' +
          '<h1 class="section-title" style="font-size:22px">题库（' + filtered.length + ' / ' + QUESTIONS.length + '）</h1>' +
          '<label class="toggle-line"><input type="checkbox" id="browseShowAns" ' + (ui.browse.showAnswers ? 'checked' : '') + ' />显示答案</label>' +
        '</div>' +
        '<div class="pill-row" style="margin-bottom:12px">' + typeChips + '</div>' +
        '<div class="toolbar">' +
          '<div class="search-wrap">' + Icons.icon('search', { size: 16 }) +
            '<input type="search" class="text-input" id="browseSearch" placeholder="搜索题干、选项或答案…" value="' + Core.escapeHtml(ui.browse.search) + '" />' +
          '</div>' +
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

  function render() {
    if (!mounted || !appEl) return;
    if (hostCtx && hostCtx.onViewChange && ui.view !== lastNotifiedView) {
      lastNotifiedView = ui.view;
      hostCtx.onViewChange(ui.view);
    }
    var body;
    if (ui.view === 'quiz') body = renderQuiz();
    else if (ui.view === 'result') body = renderResult();
    else if (ui.view === 'wrong') body = renderWrong();
    else if (ui.view === 'browse') body = renderBrowse();
    else body = renderHome();

    appEl.innerHTML = renderSubnav() + body;
    bindInputs();
  }

  function bindInputs() {
    var wrongSearch = document.getElementById('wrongSearch');
    if (wrongSearch) {
      wrongSearch.addEventListener('input', function (e) {
        var pos = e.target.selectionStart;
        ui.wrong.search = e.target.value;
        render();
        var next = document.getElementById('wrongSearch');
        if (next) { next.focus(); next.setSelectionRange(pos, pos); }
      });
    }
    var wrongShowAns = document.getElementById('wrongShowAns');
    if (wrongShowAns) {
      wrongShowAns.addEventListener('change', function (e) {
        ui.wrong.showAnswers = e.target.checked;
        render();
      });
    }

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
    var browseShowAns = document.getElementById('browseShowAns');
    if (browseShowAns) {
      browseShowAns.addEventListener('change', function (e) {
        ui.browse.showAnswers = e.target.checked;
        render();
      });
    }
  }

  function onClick(e) {
    var navBtn = e.target.closest('[data-nav]');
    if (navBtn) {
      e.preventDefault();
      if (ui.view === 'quiz' && ui.session) saveActiveSession();
      ui.view = navBtn.getAttribute('data-nav');
      render();
      window.scrollTo({ top: 0, behavior: 'instant' });
      return;
    }

    var optBtn = e.target.closest('[data-option]');
    if (optBtn && ui.session) {
      var q = BY_ID[ui.session.itemIds[ui.session.index]];
      if (!q || ui.session.results[q.id]) return;
      var key = optBtn.getAttribute('data-option');
      if (q.type === 'multi') {
        var arr = Array.isArray(ui.session.drafts[q.id]) ? ui.session.drafts[q.id].slice() : [];
        var idx = arr.indexOf(key);
        if (idx === -1) arr.push(key);
        else arr.splice(idx, 1);
        ui.session.drafts[q.id] = arr.sort();
        saveActiveSession();
        render();
      } else {
        // Left-click immediately reveals answer for single & judge
        submitAnswer(q, key);
      }
      return;
    }

    var jumpBtn = e.target.closest('[data-jump]');
    if (jumpBtn && ui.session) {
      ui.session.index = Number(jumpBtn.getAttribute('data-jump'));
      saveActiveSession();
      render();
      window.scrollTo({ top: 0, behavior: 'instant' });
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
      if (item) startWrongRound([item]);
      return;
    }

    var browseType = e.target.closest('[data-browse-type]');
    if (browseType) {
      ui.browse.type = browseType.getAttribute('data-browse-type');
      ui.browse.page = 1;
      render();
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
    if (act === 'startRandom') startRandomRound();
    else if (act === 'resume') resumeSession();
    else if (act === 'backHome') {
      saveActiveSession();
      ui.view = 'home';
      render();
    } else if (act === 'prevQ') moveQuestion(-1);
    else if (act === 'nextQ') moveQuestion(1);
    else if (act === 'submitMulti') submitCurrentMulti();
    else if (act === 'finish') finishRound();
    else if (act === 'retryResultWrongs' && ui.lastResult) startWrongRound(ui.lastResult.wrongItems);
    else if (act === 'startWrongAll') {
      var allW = store.wrongIds.map(function (id) { return BY_ID[id]; }).filter(Boolean);
      startWrongRound(allW);
    } else if (act === 'clearWrong') {
      if (window.confirm('确定清空毛概错题本吗？')) {
        store.wrongIds = [];
        persist();
        render();
      }
    }
  }

  function onContextMenu(e) {
    if (!mounted || ui.view !== 'quiz' || !ui.session) return;
    var card = e.target.closest('#questionCard');
    if (!card) return;
    var q = BY_ID[ui.session.itemIds[ui.session.index]];
    if (!q || q.type !== 'multi' || ui.session.results[q.id]) return;
    e.preventDefault();
    submitCurrentMulti();
  }

  function onWheel(e) {
    if (!mounted || ui.view !== 'quiz' || !ui.session) return;
    if (Math.abs(e.deltaY) < 12) return;
    // Allow scrolling inside the question-number grid if it overflows
    var navGrid = e.target.closest && e.target.closest('.nav-grid');
    if (navGrid && navGrid.scrollHeight > navGrid.clientHeight) return;
    e.preventDefault();
    var now = Date.now();
    if (now - lastWheelAt < WHEEL_COOLDOWN_MS) return;
    lastWheelAt = now;
    moveQuestion(e.deltaY > 0 ? 1 : -1);
  }

  function onKeyDown(e) {
    if (!mounted || ui.view !== 'quiz' || !ui.session) return;
    var tag = e.target && e.target.tagName ? e.target.tagName.toLowerCase() : '';
    if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
    var q = BY_ID[ui.session.itemIds[ui.session.index]];
    if (!q) return;

    if (e.key === 'ArrowLeft') { e.preventDefault(); moveQuestion(-1); return; }
    if (e.key === 'ArrowRight') { e.preventDefault(); moveQuestion(1); return; }
    if (e.key === 'Enter') {
      e.preventDefault();
      if (q.type === 'multi' && !ui.session.results[q.id]) submitCurrentMulti();
      else moveQuestion(1);
      return;
    }
    if (!ui.session.results[q.id]) {
      var keys = Object.keys(q.options || {});
      var k = e.key.toUpperCase();
      var idx = /^[1-5]$/.test(k) ? Number(k) - 1 : (/^[A-E]$/.test(k) ? k.charCodeAt(0) - 65 : -1);
      if (idx >= 0 && idx < keys.length) {
        e.preventDefault();
        var origKey = keys[idx];
        if (q.type === 'multi') {
          var arr = Array.isArray(ui.session.drafts[q.id]) ? ui.session.drafts[q.id].slice() : [];
          var p = arr.indexOf(origKey);
          if (p === -1) arr.push(origKey);
          else arr.splice(p, 1);
          ui.session.drafts[q.id] = arr.sort();
          saveActiveSession();
          render();
        } else {
          submitAnswer(q, origKey);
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
    var valid = ['home', 'wrong', 'browse'];
    if (ctx && ctx.initialView && valid.indexOf(ctx.initialView) !== -1) {
      ui.view = ctx.initialView;
    } else if (ui.view === 'quiz' && !ui.session) {
      ui.view = 'home';
    }
    appEl.addEventListener('click', onClick);
    appEl.addEventListener('contextmenu', onContextMenu);
    window.addEventListener('wheel', onWheel, { passive: false });
    document.addEventListener('keydown', onKeyDown);
    render();
  }

  function unmount() {
    if (!mounted) return;
    if (ui.view === 'quiz' && ui.session) saveActiveSession();
    if (appEl) {
      appEl.removeEventListener('click', onClick);
      appEl.removeEventListener('contextmenu', onContextMenu);
    }
    window.removeEventListener('wheel', onWheel);
    document.removeEventListener('keydown', onKeyDown);
    mounted = false;
    appEl = null;
    hostCtx = null;
  }

  function setView(viewName) {
    if (!mounted) return;
    var valid = ['home', 'wrong', 'browse'];
    if (valid.indexOf(viewName) === -1) return;
    if (ui.view === 'quiz' && ui.session) saveActiveSession();
    ui.view = viewName;
    render();
  }

  window.ExamQuizModules = window.ExamQuizModules || {};
  window.ExamQuizModules['maogai'] = { mount: mount, unmount: unmount, setView: setView };
})();
