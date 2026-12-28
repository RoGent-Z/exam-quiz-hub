/* Unified single-site shell with Home (#home) + Bank Tabs (#maogai / #english) */
(function () {
  'use strict';

  var Core = window.QuizCore;
  var Icons = window.QuizIcons;
  var Modules = window.ExamQuizModules || {};

  var BANK_META = {
    home: { title: '优绩主义 · 首页' },
    maogai: { title: '毛概 · 优绩主义' },
    english: { title: '英语词汇填空 · 优绩主义' },
  };

  var THEME_COLOR_MAP = {
    home: { light: '#f4f1ea', dark: '#121210' },
    maogai: { light: '#f5f0e6', dark: '#161311' },
    english: { light: '#f1f4f3', dark: '#0f1515' },
  };

  var mountEl = document.getElementById('bankMount');
  var fsBtn = document.getElementById('fullscreenToggle');
  var themeBtn = document.getElementById('themeToggle');
  var themeColorMeta = document.getElementById('themeColorMeta');
  var tabButtons = Array.prototype.slice.call(document.querySelectorAll('nav [data-bank-tab]'));
  var switcherEl = document.querySelector('.bank-switcher');
  var navIndicatorEl = document.querySelector('.bank-nav-indicator');
  var brandBtn = document.querySelector('.site-brand-btn');
  var toastEl = document.getElementById('toast');
  var toastTimer = null;

  var currentTheme = Core.loadTheme();
  Core.saveTheme(currentTheme);

  var activeBank = null;
  var activeModule = null;

  function syncNavIndicator(immediate) {
    if (!switcherEl || !navIndicatorEl) return;
    var activeBtn = null;
    for (var i = 0; i < tabButtons.length; i++) {
      if (tabButtons[i].classList.contains('is-active')) {
        activeBtn = tabButtons[i];
        break;
      }
    }
    if (!activeBtn || typeof activeBtn.offsetWidth !== 'number' || activeBtn.offsetWidth <= 0) {
      switcherEl.classList.remove('has-indicator');
      return;
    }
    if (immediate) {
      navIndicatorEl.style.transition = 'none';
    }
    navIndicatorEl.style.width = activeBtn.offsetWidth + 'px';
    navIndicatorEl.style.transform = 'translateX(' + activeBtn.offsetLeft + 'px)';
    switcherEl.classList.add('has-indicator');
    if (immediate) {
      void navIndicatorEl.offsetWidth;
      navIndicatorEl.style.transition = '';
    }
  }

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

  function syncThemeColor() {
    if (!themeColorMeta) return;
    var palette = THEME_COLOR_MAP[activeBank || 'home'] || THEME_COLOR_MAP.home;
    themeColorMeta.setAttribute('content', palette[currentTheme] || palette.light);
  }

  function getFullscreenElement() {
    return document.fullscreenElement || document.webkitFullscreenElement || null;
  }

  function renderFullscreenIcon() {
    if (!fsBtn) return;
    var isFs = Boolean(getFullscreenElement());
    fsBtn.innerHTML = Icons.icon(isFs ? 'minimize' : 'maximize', { size: 17 });
    fsBtn.setAttribute('aria-pressed', isFs ? 'true' : 'false');
    fsBtn.setAttribute('aria-label', isFs ? '退出全屏' : '进入全屏');
  }

  function toggleFullscreen() {
    var root = document.documentElement;
    if (getFullscreenElement()) {
      var exitFn = document.exitFullscreen || document.webkitExitFullscreen;
      if (typeof exitFn !== 'function') {
        showToast('无法退出全屏');
        return;
      }
      try {
        var exitPromise = exitFn.call(document);
        if (exitPromise && typeof exitPromise.catch === 'function') {
          exitPromise.catch(function () {
            showToast('无法退出全屏');
          });
        }
      } catch (_) {
        showToast('无法退出全屏');
      }
      return;
    }

    var reqFn = root && (root.requestFullscreen || root.webkitRequestFullscreen);
    var fsEnabled = document.fullscreenEnabled !== false && document.webkitFullscreenEnabled !== false;
    if (typeof reqFn !== 'function' || !fsEnabled) {
      showToast('当前浏览器不支持全屏，可添加到主屏幕');
      return;
    }
    try {
      var reqPromise = reqFn.call(root);
      if (reqPromise && typeof reqPromise.catch === 'function') {
        reqPromise.catch(function () {
          showToast('无法进入全屏');
        });
      }
    } catch (_) {
      showToast('无法进入全屏');
    }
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
        activeModule.setView(subview, opts);
      }
      return;
    }

    var isInitialSwitch = activeBank === null;

    if (activeModule && activeModule.unmount) {
      activeModule.unmount();
    }

    activeBank = bankKey;
    activeModule = Modules[bankKey];

    document.documentElement.setAttribute('data-bank', bankKey);
    document.title = (BANK_META[bankKey] && BANK_META[bankKey].title) || '优绩主义';
    syncThemeColor();

    tabButtons.forEach(function (btn) {
      var isActive = btn.getAttribute('data-bank-tab') === bankKey;
      btn.classList.toggle('is-active', isActive);
      btn.setAttribute('aria-current', isActive ? 'page' : 'false');
    });
    syncNavIndicator(isInitialSwitch);

    activeModule.mount(mountEl, {
      initialView: subview || 'home',
      initialChapter: opts && opts.chapter,
      initialGroup: opts && opts.group,
      showToast: showToast,
      switchBank: function (nextBank, nextView, nextOpts) {
        switchBank(nextBank, nextView, nextOpts);
      },
      onViewChange: function (viewName) {
        if (activeBank === bankKey && viewName !== 'quiz' && viewName !== 'result') {
          updateHash(bankKey, viewName);
        }
      },
    });

    if (mountEl && mountEl.classList) {
      mountEl.classList.remove('is-bank-entering');
      if (!isInitialSwitch) {
        void mountEl.offsetWidth;
        mountEl.classList.add('is-bank-entering');
      }
    }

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
    syncThemeColor();
  });

  if (fsBtn) {
    fsBtn.addEventListener('click', toggleFullscreen);
  }
  document.addEventListener('fullscreenchange', renderFullscreenIcon);
  document.addEventListener('webkitfullscreenchange', renderFullscreenIcon);
  window.addEventListener('resize', function () {
    syncNavIndicator(true);
  });
  if (document.fonts && document.fonts.ready && typeof document.fonts.ready.then === 'function') {
    document.fonts.ready.then(function () {
      syncNavIndicator(true);
    });
  }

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
  renderFullscreenIcon();
  var init = parseHash();
  switchBank(init.bank || 'home', init.subview, { force: true });
})();
