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

  var MG_CHAPTER_ORDER = ['intro', 'ch1', 'ch2', 'ch3', 'ch4', 'ch5', 'ch6', 'ch7', 'ch8', 'review'];
  var MG_CHAPTER_TICKS = ['导', '一', '二', '三', '四', '五', '六', '七', '八', '综'];
  var EN_GROUP_ORDER = ['g01', 'g02', 'g03', 'g04', 'g05', 'g06', 'g07', 'g08', 'g09', 'g10'];
  var EN_GROUP_TICKS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10'];

  var ARC_LEN = Math.PI * 62;

  var appEl = null;
  var hostCtx = null;
  var mounted = false;

  function clamp(val, min, max) {
    return val < min ? min : (val > max ? max : val);
  }

  function shortLabel(str) {
    var text = String(str || '').trim();
    var groupMatch = text.match(/^第\s*\d+\s*组/);
    if (groupMatch) return groupMatch[0].replace(/\s+/g, ' ');
    var parenIdx = text.indexOf('（');
    if (parenIdx > 0) text = text.slice(0, parenIdx).trim();
    var chMatch = text.match(/^(第[^ ]+章)/);
    if (chMatch) return chMatch[1];
    return text;
  }

  function renderScoreArc(estScore, margin, opts) {
    var isCompact = opts && opts.compact;
    var wrapCls = 'score-arc-wrap' + (isCompact ? ' is-compact' : '');
    var trackD = 'M 18 80 A 62 62 0 0 1 142 80';
    var lenStr = ARC_LEN.toFixed(2);

    if (estScore === null) {
      return (
        '<div class="subject-gauge-col">' +
          '<div class="' + wrapCls + '">' +
            '<svg class="score-arc-svg" viewBox="0 0 160 92" aria-hidden="true">' +
              '<path class="score-arc-track is-empty" d="' + trackD + '" />' +
            '</svg>' +
            '<div class="score-arc-readout">' +
              '<span class="score-arc-val tabular">—</span>' +
              '<span class="score-arc-meta tabular">/ 100</span>' +
            '</div>' +
          '</div>' +
          '<span class="score-arc-caption">暂无估分</span>' +
        '</div>'
      );
    }

    var score = clamp(estScore, 0, 100);
    var valLen = (score / 100) * ARC_LEN;
    var bandSvg = '';
    if (typeof margin === 'number' && margin > 0) {
      var low = clamp(score - margin, 0, 100) / 100;
      var high = clamp(score + margin, 0, 100) / 100;
      var bandStart = low * ARC_LEN;
      var bandLen = Math.max(0, (high - low) * ARC_LEN);
      bandSvg =
        '<path class="score-arc-band" d="' + trackD + '" ' +
          'stroke-dasharray="' + bandLen.toFixed(2) + ' ' + lenStr + '" ' +
          'stroke-dashoffset="' + (-bandStart).toFixed(2) + '" />';
    }

    var metaText = typeof margin === 'number' ? '±' + margin.toFixed(1) + ' / 100' : '/ 100';
    return (
      '<div class="subject-gauge-col">' +
        '<div class="' + wrapCls + '">' +
          '<svg class="score-arc-svg" viewBox="0 0 160 92" aria-hidden="true">' +
            '<path class="score-arc-track" d="' + trackD + '" />' +
            bandSvg +
            '<path class="score-arc-fill" d="' + trackD + '" ' +
              'stroke-dasharray="' + valLen.toFixed(2) + ' ' + lenStr + '" />' +
          '</svg>' +
          '<div class="score-arc-readout">' +
            '<span class="score-arc-val tabular">' + score.toFixed(1) + '</span>' +
            '<span class="score-arc-meta tabular">' + metaText + '</span>' +
          '</div>' +
        '</div>' +
        '<span class="score-arc-caption">推测得分</span>' +
      '</div>'
    );
  }

  function renderMasteryStrip(bankKey, pool, groupField, labelField, order, ticks, store, titleText, stripMode) {
    var stats = (store && store.stats) || {};
    var agg = Object.create(null);
    var i;
    for (i = 0; i < order.length; i++) {
      agg[order[i]] = { id: order[i], label: '', tick: ticks[i] || '', total: 0, practiced: 0, attempts: 0, correct: 0 };
    }
    for (i = 0; i < pool.length; i++) {
      var q = pool[i];
      var key = q[groupField];
      if (!agg[key]) continue;
      if (!agg[key].label) agg[key].label = q[labelField] || key;
      agg[key].total += 1;
      var s = stats[q.id];
      if (s && s.practiceCount > 0) {
        agg[key].practiced += 1;
        agg[key].attempts += s.practiceCount || 0;
        agg[key].correct += s.correctCount || 0;
      }
    }

    var seenUnits = 0;
    var isBars = stripMode === 'bars';
    var cols = order.map(function (id) {
      var item = agg[id];
      if (item.practiced > 0) seenUnits += 1;
      var pct = item.total > 0 ? Math.round((item.practiced / item.total) * 100) : 0;
      var fillH = item.practiced > 0 && item.total > 0
        ? Math.max(12, pct)
        : 0;
      var acc = item.attempts > 0 ? Math.round((item.correct / item.attempts) * 100) : null;
      var cls = acc === null ? '' : (acc >= 80 ? 'is-ok' : (acc >= 60 ? 'is-warn' : 'is-bad'));
      var label = item.label || id;
      var tip = label + '：已练 ' + item.practiced + ' / ' + item.total +
        (acc !== null ? '，正确率 ' + acc + '%' : '，未练') + '（点击看题库）';
      if (isBars) {
        var rangeMatch = label.match(/（([^）]+)）/);
        var rangeText = rangeMatch ? rangeMatch[1] : '';
        var rightText = item.practiced + '/' + item.total + (acc !== null ? ' · ' + acc + '%' : '');
        return (
          '<button type="button" class="mastery-col mastery-bar-row" data-jump-bank="' + bankKey + '" data-jump-unit="' + id + '" data-jump-label="' + Core.escapeHtml(label) + '" title="' + Core.escapeHtml(tip) + '" aria-label="' + Core.escapeHtml(tip) + '">' +
            '<span class="mbar-top">' +
              '<span class="mbar-left">' +
                '<span class="mbar-num tabular">' + Core.escapeHtml(item.tick) + '</span>' +
                (rangeText ? '<span class="mbar-range tabular">' + Core.escapeHtml(rangeText) + '</span>' : '') +
              '</span>' +
              '<span class="mbar-meta tabular ' + cls + '">' + Core.escapeHtml(rightText) + '</span>' +
            '</span>' +
            '<span class="mbar-track" aria-hidden="true">' +
              (pct > 0 ? '<span class="mbar-fill ' + cls + '" style="width:' + Math.max(4, pct) + '%"></span>' : '') +
            '</span>' +
          '</button>'
        );
      }
      return (
        '<button type="button" class="mastery-col" data-jump-bank="' + bankKey + '" data-jump-unit="' + id + '" data-jump-label="' + Core.escapeHtml(label) + '" title="' + Core.escapeHtml(tip) + '" aria-label="' + Core.escapeHtml(tip) + '">' +
          '<div class="mastery-bar-slot">' +
            (fillH > 0 ? '<div class="mastery-bar-fill ' + cls + '" style="height:' + fillH + '%"></div>' : '') +
          '</div>' +
          '<span class="mastery-tick">' + Core.escapeHtml(item.tick) + '</span>' +
        '</button>'
      );
    }).join('');

    return (
      '<div class="mastery-block">' +
        '<div class="mastery-head">' +
          '<span class="mastery-title">' + Core.escapeHtml(titleText) + '</span>' +
          '<span class="tabular">已涉 ' + seenUnits + ' / ' + order.length + '</span>' +
        '</div>' +
        '<div class="mastery-strip' + (isBars ? ' is-bars' : '') + '">' + cols + '</div>' +
      '</div>'
    );
  }

  function renderWeakLine(list) {
    var low = (list || []).filter(function (item) { return item.accuracy < 60; });
    if (!low.length) return '';
    var worst = low[0];
    return '<div class="subject-weak-line tabular">最弱：' + Core.escapeHtml(shortLabel(worst.label)) + ' ' + worst.accuracy + '%</div>';
  }

  function renderActivity(mgStore, enStore, nowMs) {
    var mgDays = Core.getRecentDailyActivity(mgStore, 7, nowMs);
    var enDays = Core.getRecentDailyActivity(enStore, 7, nowMs);
    var maxTotal = 1;
    var weekTotal = 0;
    var merged = mgDays.map(function (d, i) {
      var mgC = d.count;
      var enC = enDays[i].count;
      var sum = mgC + enC;
      weekTotal += sum;
      if (sum > maxTotal) maxTotal = sum;
      return { date: d.date, label: d.label, mg: mgC, en: enC, total: sum, isToday: i === mgDays.length - 1 };
    });

    return (
      '<div class="activity-panel">' +
        '<div class="activity-head">' +
          '<div class="activity-title-group">' +
            '<h2 class="activity-title">近 7 日刷题量</h2>' +
            '<span class="activity-total tabular">近 7 日共 ' + weekTotal + ' 次</span>' +
          '</div>' +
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
              '<div class="act-col' + (col.isToday ? ' is-today' : '') + '" title="' + Core.escapeHtml(tip) + '">' +
                '<span class="act-count tabular">' + (col.total > 0 ? col.total : '') + '</span>' +
                '<div class="act-bar-track">' +
                  (enH > 0 ? '<div class="act-seg-en" style="height:' + enH + '%"></div>' : '') +
                  (mgH > 0 ? '<div class="act-seg-mg" style="height:' + mgH + '%"></div>' : '') +
                '</div>' +
                '<span class="act-day">' + col.label + '</span>' +
              '</div>'
            );
          }).join('') +
        '</div>' +
      '</div>'
    );
  }

  function renderSubjectCard(opts) {
    var bd = opts.breakdown;
    var ov = opts.overview;
    var tot = bd.total;
    var accText = tot.accuracy === null ? '—' : tot.accuracy.toFixed(1) + '%';
    var saved = opts.saved;
    var savedDone = saved ? Object.keys(saved.results || {}).length : 0;
    var savedLeft = saved ? Math.max(0, saved.itemIds.length - savedDone) : 0;
    var primaryLabel = saved
      ? '继续第 ' + ((saved.index || 0) + 1) + ' / ' + saved.itemIds.length + ' 题'
      : '开始 50 题';

    var bdHtml = '';
    if (bd.rows.length > 1) {
      bdHtml = '<div class="subject-breakdown">' + bd.rows.map(function (r) {
        var ra = r.accuracy === null ? '—' : r.accuracy.toFixed(0) + '%';
        var rs = r.estimatedScore === null ? '—' : '<strong>' + r.estimatedScore.toFixed(1) + '</strong>/' + r.maxScore;
        return (
          '<div class="bd-row">' +
            '<span class="bd-label">' + r.label.replace('题', '') + '</span>' +
            '<div class="bd-bar"><div class="bd-fill" style="width:' + Math.min(100, r.coverage) + '%"></div></div>' +
            '<span class="bd-acc tabular">' + ra + '</span>' +
            '<span class="bd-score tabular">' + rs + '</span>' +
          '</div>'
        );
      }).join('') + '</div>';
    }

    return (
      '<article class="panel subject-card ' + opts.variantClass + '">' +
        '<div class="subject-head">' +
          '<h2 class="subject-title">' + Core.escapeHtml(opts.title) + '</h2>' +
          (opts.countMeta ? '<span class="subject-count-meta tabular">' + Core.escapeHtml(opts.countMeta) + '</span>' : '') +
        '</div>' +

        '<div class="subject-score-row">' +
          renderScoreArc(tot.estimatedScore, tot.scoreMargin, { compact: true }) +
          '<div class="subject-mini-stats">' +
            '<div class="subject-mini"><span class="stat-label">覆盖率</span><span class="subject-mini-val tabular">' + tot.coverage.toFixed(1) + '%</span></div>' +
            '<div class="subject-mini"><span class="stat-label">正确率</span><span class="subject-mini-val tabular">' + accText + '</span></div>' +
            '<div class="subject-mini"><span class="stat-label">错题本</span><span class="subject-mini-val tabular">' + ov.wrongCount + '</span></div>' +
          '</div>' +
        '</div>' +

        bdHtml +

        renderMasteryStrip(
          opts.bankKey,
          opts.pool,
          opts.groupField,
          opts.labelField,
          opts.order,
          opts.ticks,
          opts.store,
          opts.stripTitle,
          opts.stripMode
        ) +

        renderWeakLine(opts.weak) +

        '<div class="subject-actions">' +
          '<button type="button" class="btn ' + opts.btnClass + '" data-go-bank="' + opts.bankKey + '" data-go-view="' + (saved ? 'resume' : 'start') + '">' +
            primaryLabel + Icons.icon('arrowRight', { size: 15 }) +
          '</button>' +
          '<button type="button" class="btn btn-secondary" data-go-bank="' + opts.bankKey + '" data-go-view="home">详情</button>' +
        '</div>' +
        (saved ? '<div class="subject-resume-sub tabular">还剩 ' + savedLeft + ' 题</div>' : '') +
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
    var todayTotal = mgToday + enToday;
    var totalPool = mgOv.total + enOv.total;
    var totalPracticed = mgOv.practiced + enOv.practiced;
    var totalCovPct = totalPool > 0 ? (totalPracticed / totalPool * 100).toFixed(1) : '0.0';
    var totalWrong = mgOv.wrongCount + enOv.wrongCount;
    var totalAttempts = mgOv.totalAttempts + enOv.totalAttempts;

    var mgWeak = Core.getWeakestGroups(MG_OBJ_POOL, mgStore, 'chapterId', 'chapter', 10);
    var enWeak = Core.getWeakestGroups(EN_BANK.questions, enStore, 'groupId', 'group', 10);

    var mgSaved = mgStore.activeSession && Array.isArray(mgStore.activeSession.itemIds) && mgStore.activeSession.itemIds.length
      ? mgStore.activeSession
      : null;
    var enSaved = enStore.activeSession && Array.isArray(enStore.activeSession.itemIds) && enStore.activeSession.itemIds.length
      ? enStore.activeSession
      : null;

    appEl.innerHTML =
      '<main class="app-main">' +
        '<section class="home-cards-grid">' +
          renderSubjectCard({
            bankKey: 'maogai',
            variantClass: 'is-mg',
            btnClass: 'btn-mg',
            title: '毛概',
            countMeta: MG_OBJ_POOL.length.toLocaleString('en-US') + ' 客观题',
            pool: MG_OBJ_POOL,
            groupField: 'chapterId',
            labelField: 'chapter',
            order: MG_CHAPTER_ORDER,
            ticks: MG_CHAPTER_TICKS,
            stripTitle: '章节掌握',
            store: mgStore,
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
            countMeta: '',
            pool: EN_BANK.questions,
            groupField: 'groupId',
            labelField: 'group',
            order: EN_GROUP_ORDER,
            ticks: EN_GROUP_TICKS,
            stripTitle: '分组掌握',
            stripMode: 'bars',
            store: enStore,
            overview: enOv,
            breakdown: enBd,
            weak: enWeak,
            saved: enSaved,
          }) +
        '</section>' +

        '<section class="panel home-ledger-band">' +
          '<div class="ledger-today">' +
            '<div class="ledger-today-top">' +
              '<span class="ledger-today-label">今日已刷</span>' +
              '<span class="ledger-today-val tabular">' + todayTotal + '</span>' +
              '<span class="ledger-today-sub">' + (todayTotal === 0 ? '今日还没刷' : '毛概 ' + mgToday + ' · 英语 ' + enToday) + '</span>' +
            '</div>' +
            '<div class="ledger-mini-list">' +
              '<div class="ledger-mini-row">' +
                '<span class="ledger-mini-label">总覆盖率</span>' +
                '<span class="ledger-mini-right">' +
                  '<span class="ledger-mini-sub tabular">已练 ' + totalPracticed + ' / ' + totalPool + '</span>' +
                  '<span class="ledger-mini-val tabular">' + totalCovPct + '%</span>' +
                '</span>' +
              '</div>' +
              '<div class="ledger-mini-row">' +
                '<span class="ledger-mini-label">累计作答</span>' +
                '<span class="ledger-mini-right">' +
                  '<span class="ledger-mini-val tabular">' + totalAttempts + '</span>' +
                '</span>' +
              '</div>' +
              '<div class="ledger-mini-row">' +
                '<span class="ledger-mini-label">待清错题</span>' +
                '<span class="ledger-mini-right">' +
                  '<span class="ledger-mini-sub tabular">毛概 ' + mgOv.wrongCount + ' · 英语 ' + enOv.wrongCount + '</span>' +
                  '<span class="ledger-mini-val tabular">' + totalWrong + '</span>' +
                '</span>' +
              '</div>' +
            '</div>' +
          '</div>' +
          renderActivity(mgStore, enStore, nowMs) +
        '</section>' +
      '</main>';
  }

  function onClick(e) {
    var col = e.target.closest('.mastery-col');
    if (col) {
      var bank = col.getAttribute('data-jump-bank');
      var unit = col.getAttribute('data-jump-unit');
      var label = col.getAttribute('data-jump-label');
      if (bank && unit && hostCtx && hostCtx.switchBank) {
        var opts = bank === 'maogai' ? { chapter: unit } : { group: unit };
        var toastFn = hostCtx.showToast;
        hostCtx.switchBank(bank, 'browse', opts);
        if (toastFn && label) toastFn('已筛选：' + label);
        return;
      }
      var tip = col.getAttribute('title');
      if (tip && hostCtx && hostCtx.showToast) hostCtx.showToast(tip);
      return;
    }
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
