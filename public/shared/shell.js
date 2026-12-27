/* Unified single-site shell with Home (#home) + Bank Tabs (#maogai / #english) */
(function () {
  'use strict';

  var Core = window.QuizCore;
  var Icons = window.QuizIcons;
  var Modules = window.ExamQuizModules || {};

  var BANK_META = {
    home: { title: '刷题站 · 首页' },
    maogai: { title: '毛概 · 刷题站' },
    english: { title: '英语词汇填空 · 刷题站' },
  };

  var mountEl = document.getElementById('bankMount');
  var themeBtn = document.getElementById('themeToggle');
  var tabButtons = Array.prototype.slice.call(document.querySelectorAll('nav [data-bank-tab]'));
  var brandBtn = document.querySelector('.site-brand-btn');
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

  function parseHash() {
    var raw = String(window.location.hash || '').replace(/^#\/?/, '').trim();
    if (!raw) return { bank: null, subview: null };
    var parts = raw.split('/').filter(Boolean);
    var bank = parts[0] === 'home' || parts[0] === 'maogai' || parts[0] === 'english' ? parts[0] : null;
    var subview = parts[1] || null;
    return { bank: bank, subview: subview };
  }

  function updateHash(bankKey, subview) {
    var target = '#' + bankKey + (bankKey !== 'home' && subview && subview !== 'home' ? '/' + subview : '');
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
      switchBank: function (nextBank, nextView) {
        switchBank(nextBank, nextView);
      },
      onViewChange: function (viewName) {
        if (activeBank === bankKey && viewName !== 'quiz' && viewName !== 'result') {
          updateHash(bankKey, viewName);
        }
      },
    });

    var hashSub = subview && subview !== 'quiz' && subview !== 'result' && subview !== 'start' && subview !== 'resume' ? subview : null;
    updateHash(bankKey, hashSub);
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  tabButtons.forEach(function (btn) {
    btn.addEventListener('click', function () {
      switchBank(btn.getAttribute('data-bank-tab'), null);
    });
  });

  if (brandBtn) {
    brandBtn.addEventListener('click', function () {
      switchBank('home', null);
    });
  }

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
  switchBank(init.bank || 'home', init.subview, { force: true });
})();
