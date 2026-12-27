/* Unified single-site shell with top-level bank tabs (#maogai / #english) */
(function () {
  'use strict';

  var Core = window.QuizCore;
  var Icons = window.QuizIcons;
  var Modules = window.ExamQuizModules || {};
  var LAST_BANK_KEY = 'exam-quiz:last-bank:v1';

  var BANK_META = {
    maogai: { title: '毛概 · 刷题站' },
    english: { title: '英语词汇填空 · 刷题站' },
  };

  var mountEl = document.getElementById('bankMount');
  var themeBtn = document.getElementById('themeToggle');
  var tabButtons = Array.prototype.slice.call(document.querySelectorAll('[data-bank-tab]'));
  var toastEl = document.getElementById('toast');
  var toastTimer = null;

  var currentTheme = Core.loadTheme();
  Core.saveTheme(currentTheme);

  var activeBank = null;
  var activeModule = null;

  function showToast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.add('is-visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      toastEl.classList.remove('is-visible');
    }, 2200);
  }

  function renderThemeIcon() {
    themeBtn.innerHTML = Icons.icon(currentTheme === 'dark' ? 'sun' : 'moon', { size: 17 });
  }

  function readLastBank() {
    try {
      var saved = window.localStorage.getItem(LAST_BANK_KEY);
      if (saved === 'maogai' || saved === 'english') return saved;
    } catch (_) {}
    return 'maogai';
  }

  function writeLastBank(bankKey) {
    try {
      window.localStorage.setItem(LAST_BANK_KEY, bankKey);
    } catch (_) {}
  }

  function parseHash() {
    var raw = String(window.location.hash || '').replace(/^#\/?/, '').trim();
    if (!raw) return { bank: null, subview: null };
    var parts = raw.split('/').filter(Boolean);
    var bank = parts[0] === 'maogai' || parts[0] === 'english' ? parts[0] : null;
    var subview = parts[1] || null;
    return { bank: bank, subview: subview };
  }

  function updateHash(bankKey, subview) {
    var target = '#' + bankKey + (subview && subview !== 'home' ? '/' + subview : '');
    if (window.location.hash !== target) {
      if (window.history && window.history.replaceState) {
        window.history.replaceState(null, '', target);
      } else {
        window.location.hash = target;
      }
    }
  }

  function switchBank(bankKey, subview, opts) {
    if (!Modules[bankKey]) return;
    if (activeBank === bankKey && !(opts && opts.force)) {
      if (subview && activeModule && activeModule.setView) {
        activeModule.setView(subview);
      }
      return;
    }

    if (activeModule && activeModule.unmount) {
      activeModule.unmount();
    }

    activeBank = bankKey;
    activeModule = Modules[bankKey];
    writeLastBank(bankKey);

    document.documentElement.setAttribute('data-bank', bankKey);
    document.title = (BANK_META[bankKey] && BANK_META[bankKey].title) || '刷题站';

    tabButtons.forEach(function (btn) {
      var isActive = btn.getAttribute('data-bank-tab') === bankKey;
      btn.classList.toggle('is-active', isActive);
      btn.setAttribute('aria-current', isActive ? 'page' : 'false');
    });

    activeModule.mount(mountEl, {
      initialView: subview || 'home',
      showToast: showToast,
      onViewChange: function (viewName) {
        if (activeBank === bankKey && viewName !== 'quiz' && viewName !== 'result') {
          updateHash(bankKey, viewName);
        }
      },
    });

    updateHash(bankKey, subview && subview !== 'quiz' && subview !== 'result' ? subview : null);
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  tabButtons.forEach(function (btn) {
    btn.addEventListener('click', function () {
      switchBank(btn.getAttribute('data-bank-tab'), null);
    });
  });

  themeBtn.addEventListener('click', function () {
    currentTheme = currentTheme === 'dark' ? 'light' : 'dark';
    Core.saveTheme(currentTheme);
    renderThemeIcon();
  });

  window.addEventListener('hashchange', function () {
    var parsed = parseHash();
    if (!parsed.bank) return;
    if (parsed.bank !== activeBank) {
      switchBank(parsed.bank, parsed.subview);
    } else if (parsed.subview && activeModule && activeModule.setView) {
      activeModule.setView(parsed.subview);
    }
  });

  renderThemeIcon();
  var init = parseHash();
  switchBank(init.bank || readLastBank(), init.subview, { force: true });
})();
