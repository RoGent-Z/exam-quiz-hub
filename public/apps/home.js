/* 统一首页仪表盘 — 汇总毛概与英语词汇填空两套独立进度与模型预测 */
(function () {
  'use strict';

  var Core = window.QuizCore;
  var Icons = window.QuizIcons;
  var MG_BANK = window.EXAM_QUIZ_BANKS.maogai;
  var EN_BANK = window.EXAM_QUIZ_BANKS.english;
  var MG_OBJ_TYPES = ['single', 'multi', 'judge'];
  var MG_OBJ_POOL = MG_BANK.questions.filter(function (q) {
    return MG_OBJ_TYPES.indexOf(q.type) !== -1;
  });

  var MG_ALLOC = Core.allocateByTypeProportion({
    single: MG_OBJ_POOL.filter(function (q) { return q.type === 'single'; }).length,
    multi: MG_OBJ_POOL.filter(function (q) { return q.type === 'multi'; }).length,
    judge: MG_OBJ_POOL.filter(function (q) { return q.type === 'judge'; }).length,
  }, 50);

  var MG_SPECS = [
    { type: 'single', label: '单选题', maxScore: MG_ALLOC.single * 2, prior: 0.25 },
    { type: 'multi', label: '多选题', maxScore: MG_ALLOC.multi * 2, prior: 0.1 },
    { type: 'judge', label: '判断题', maxScore: MG_ALLOC.judge * 2, prior: 0.5 },
  ];

  var EN_SPECS = [
    { type: 'single', label: '词汇填空', maxScore: 100, prior: 0.25 },
  ];

  var appEl = null;
  var hostCtx = null;
  var mounted = false;

  function shortLabel(str) {
    var text = String(str || '');
    var spaceIdx = text.indexOf(' ');
    if (spaceIdx > 0 && text.charAt(0) === '第') return text.slice(0, spaceIdx);
    var parenIdx = text.indexOf('（');
    if (parenIdx > 0) return text.slice(0, parenIdx);
    return text;
  }

  function renderWeakChips(list) {
    if (!list.length) return '';
    return (
      '<div class="weak-row">' +
        '<span class="weak-label">薄弱</span>' +
        list.map(function (item) {
          return '<span class="weak-chip">' + Core.escapeHtml(shortLabel(item.label)) + ' ' + item.accuracy + '%</span>';
        }).join('') +
      '</div>'
    );
  }

  function renderActivity(mgStore, enStore, nowMs) {
    var mgDays = Core.getRecentDailyActivity(mgStore, 7, nowMs);
    var enDays = Core.getRecentDailyActivity(enStore, 7, nowMs);
    var maxTotal = 1;
    var merged = mgDays.map(function (d, i) {
      var mgC = d.count;
      var enC = enDays[i].count;
      var sum = mgC + enC;
      if (sum > maxTotal) maxTotal = sum;
      return { date: d.date, label: d.label, mg: mgC, en: enC, total: sum };
    });

    return (
      '<section class="panel activity-panel">' +
        '<div class="activity-head">' +
          '<h2 class="activity-title">近 7 日刷题量</h2>' +
          '<div class="activity-legend">' +
            '<span><i style="background:var(--home-mg)"></i>毛概</span>' +
            '<span><i style="background:var(--home-en)"></i>英语</span>' +
          '</div>' +
        '</div>' +
        '<div class="activity-chart">' +
          merged.map(function (col) {
            var mgH = col.mg > 0 ? Math.max(4, Math.round((col.mg / maxTotal) * 100)) : 0;
            var enH = col.en > 0 ? Math.max(4, Math.round((col.en / maxTotal) * 100)) : 0;
            var tip = col.date + '：毛概 ' + col.mg + ' / 英语 ' + col.en;
            return (
              '<div class="act-col" title="' + Core.escapeHtml(tip) + '">' +
                '<span class="act-count">' + (col.total > 0 ? col.total : '') + '</span>' +
                '<div class="act-bar-track">' +
                  (enH > 0 ? '<div class="act-seg-en" style="height:' + enH + '%"></div>' : '') +
                  (mgH > 0 ? '<div class="act-seg-mg" style="height:' + mgH + '%"></div>' : '') +
                '</div>' +
                '<span class="act-day">' + col.label + '</span>' +
              '</div>'
            );
          }).join('') +
        '</div>' +
      '</section>'
    );
  }

  function renderSubjectCard(opts) {
    var bd = opts.breakdown;
    var ov = opts.overview;
    var tot = bd.total;
    var scoreMain = tot.estimatedScore === null ? '—' : tot.estimatedScore.toFixed(1);
    var scoreMeta = tot.estimatedScore === null
      ? '/ 100'
      : '± ' + tot.scoreMargin.toFixed(1) + ' / 100';
    var accText = tot.accuracy === null ? '—' : tot.accuracy.toFixed(1) + '%';
    var saved = opts.saved;
    var primaryLabel = saved
      ? '继续第 ' + ((saved.index || 0) + 1) + ' / ' + saved.itemIds.length + ' 题'
      : '开始 50 题';

    var bdRows = bd.rows.map(function (r) {
      var ra = r.accuracy === null ? '—' : r.accuracy.toFixed(0) + '%';
      var rs = r.estimatedScore === null ? '—' : '<strong>' + r.estimatedScore.toFixed(1) + '</strong>/' + r.maxScore;
      return (
        '<div class="bd-row">' +
          '<span class="bd-label">' + r.label.replace('题', '') + '</span>' +
          '<div class="bd-bar"><div class="bd-fill" style="width:' + Math.min(100, r.coverage) + '%"></div></div>' +
          '<span class="bd-acc">' + ra + '</span>' +
          '<span class="bd-score">' + rs + '</span>' +
        '</div>'
      );
    }).join('');

    return (
      '<article class="panel subject-card ' + opts.variantClass + '">' +
        '<div class="subject-head">' +
          '<h2 class="subject-title">' + opts.title + '</h2>' +
          '<span class="subject-badge">' + opts.badge + '</span>' +
        '</div>' +

        '<div class="subject-score-row">' +
          '<span class="subject-score-label">推测得分</span>' +
          '<div><span class="subject-score-main">' + scoreMain + '</span><span class="subject-score-meta">' + scoreMeta + '</span></div>' +
        '</div>' +

        '<div class="progress-track"><div class="progress-fill" style="width:' + Math.min(100, tot.coverage) + '%"></div></div>' +

        '<div class="subject-mini-stats">' +
          '<div class="subject-mini"><span class="stat-label">覆盖率</span><span class="subject-mini-val">' + tot.coverage.toFixed(1) + '%</span></div>' +
          '<div class="subject-mini"><span class="stat-label">正确率</span><span class="subject-mini-val">' + accText + '</span></div>' +
          '<div class="subject-mini"><span class="stat-label">错题本</span><span class="subject-mini-val">' + ov.wrongCount + '</span></div>' +
        '</div>' +

        '<div class="subject-breakdown">' + bdRows + '</div>' +

        renderWeakChips(opts.weak) +

        '<div class="subject-actions">' +
          '<button type="button" class="btn ' + opts.btnClass + '" data-go-bank="' + opts.bankKey + '" data-go-view="' + (saved ? 'resume' : 'start') + '">' +
            Icons.icon('spark', { size: 15 }) + primaryLabel +
          '</button>' +
          '<button type="button" class="btn btn-secondary" data-go-bank="' + opts.bankKey + '" data-go-view="home">' +
            '进入' +
          '</button>' +
        '</div>' +
      '</article>'
    );
  }

  function render() {
    if (!mounted || !appEl) return;
    var nowMs = Date.now();
    var mgStore = Core.loadStore('maogai');
    var enStore = Core.loadStore('english');

    var mgOv = Core.computeOverview(MG_OBJ_POOL, mgStore);
    var enOv = Core.computeOverview(EN_BANK.questions, enStore);
    var mgBd = Core.computeTypeBreakdown(MG_OBJ_POOL, MG_SPECS, mgStore, nowMs);
    var enBd = Core.computeTypeBreakdown(EN_BANK.questions, EN_SPECS, enStore, nowMs);

    var mgToday = Core.getRecentDailyActivity(mgStore, 1, nowMs)[0].count;
    var enToday = Core.getRecentDailyActivity(enStore, 1, nowMs)[0].count;
    var totalPool = mgOv.total + enOv.total;
    var totalPracticed = mgOv.practiced + enOv.practiced;
    var totalCovPct = totalPool > 0 ? (totalPracticed / totalPool * 100).toFixed(1) : '0.0';
    var totalWrong = mgOv.wrongCount + enOv.wrongCount;
    var totalAttempts = mgOv.totalAttempts + enOv.totalAttempts;

    var mgWeak = Core.getWeakestGroups(MG_OBJ_POOL, mgStore, 'chapterId', 'chapter', 3);
    var enWeak = Core.getWeakestGroups(EN_BANK.questions, enStore, 'groupId', 'group', 3);

    var mgSaved = mgStore.activeSession && Array.isArray(mgStore.activeSession.itemIds) && mgStore.activeSession.itemIds.length
      ? mgStore.activeSession
      : null;
    var enSaved = enStore.activeSession && Array.isArray(enStore.activeSession.itemIds) && enStore.activeSession.itemIds.length
      ? enStore.activeSession
      : null;

    appEl.innerHTML =
      '<main class="app-main">' +
        '<section class="home-summary-grid">' +
          '<div class="panel home-kpi"><span class="stat-label">今日已刷</span><span class="home-kpi-val">' + (mgToday + enToday) + '</span><span class="home-kpi-sub">毛概 ' + mgToday + ' · 英语 ' + enToday + '</span></div>' +
          '<div class="panel home-kpi"><span class="stat-label">总覆盖率</span><span class="home-kpi-val">' + totalCovPct + '%</span><span class="home-kpi-sub">' + totalPracticed + ' / ' + totalPool + ' 题</span></div>' +
          '<div class="panel home-kpi"><span class="stat-label">累计作答</span><span class="home-kpi-val">' + totalAttempts + '</span><span class="home-kpi-sub">两科合计次数</span></div>' +
          '<div class="panel home-kpi"><span class="stat-label">待清错题</span><span class="home-kpi-val">' + totalWrong + '</span><span class="home-kpi-sub">毛概 ' + mgOv.wrongCount + ' · 英语 ' + enOv.wrongCount + '</span></div>' +
        '</section>' +

        '<section class="home-cards-grid">' +
          renderSubjectCard({
            bankKey: 'maogai',
            variantClass: 'is-mg',
            btnClass: 'btn-mg',
            title: '毛概',
            badge: '1,278 客观题',
            overview: mgOv,
            breakdown: mgBd,
            weak: mgWeak,
            saved: mgSaved,
          }) +
          renderSubjectCard({
            bankKey: 'english',
            variantClass: 'is-en',
            btnClass: 'btn-en',
            title: '英语词汇填空',
            badge: '475 题',
            overview: enOv,
            breakdown: enBd,
            weak: enWeak,
            saved: enSaved,
          }) +
        '</section>' +

        renderActivity(mgStore, enStore, nowMs) +
      '</main>';
  }

  function onClick(e) {
    var go = e.target.closest('[data-go-bank]');
    if (!go || !hostCtx || !hostCtx.switchBank) return;
    hostCtx.switchBank(go.getAttribute('data-go-bank'), go.getAttribute('data-go-view') || 'home');
  }

  function mount(container, ctx) {
    appEl = container;
    hostCtx = ctx || {};
    mounted = true;
    appEl.addEventListener('click', onClick);
    render();
  }

  function unmount() {
    if (!mounted) return;
    if (appEl) appEl.removeEventListener('click', onClick);
    mounted = false;
    appEl = null;
    hostCtx = null;
  }

  window.ExamQuizModules = window.ExamQuizModules || {};
  window.ExamQuizModules.home = { mount: mount, unmount: unmount };
})();
