/**
 * PixelCraft AI — Isolated New Year 2027 Welcome Popup Component
 * Self-contained, session-gated, accessible, consent-safe, zero external dependencies.
 *
 * Public API:
 *   window.PixelCraftNewYearPopup.open({ force?: boolean })
 *   window.PixelCraftNewYearPopup.close()
 *   window.PixelCraftNewYearPopup.shouldShow()
 *   window.PixelCraftNewYearPopup.resetSession()
 *   window.PixelCraftNewYearPopup.getCountdown()
 */
(function () {
  'use strict';

  var TARGET_YEAR = 2027;
  // Midnight Jan 1, 2027 in Japan Standard Time (JST, UTC+9) = Dec 31, 2026 15:00:00 UTC
  var TARGET_UTC_MS = Date.UTC(TARGET_YEAR - 1, 11, 31, 15, 0, 0);
  var STORAGE_KEY = 'pc_ny_popup_seen_2027_jp';
  var OVERLAY_ID = 'pc-ny-overlay';
  var STYLE_ID = 'pc-ny-styles';
  var OPEN_DELAY_MS = 1000;
  var LOAD_FALLBACK_MS = 2400;
  var CONSENT_BREATHER_MS = 450;

  // Capture base path from this script's own URL so the component works on any route depth
  var currentScript = document.currentScript;
  var scriptBaseUrl = (function () {
    if (currentScript && currentScript.src) {
      return currentScript.src.replace(/\/js\/newyear-popup\.js(?:\?.*)?$/i, '');
    }
    return '';
  })();

  var forceOnPage = Boolean(
    currentScript && currentScript.getAttribute('data-force-page') === 'true'
  );

  var CSS_URL = (scriptBaseUrl ? scriptBaseUrl : '') + '/css/newyear-popup.css?v=2';
  var HERO_IMG_URL = (scriptBaseUrl ? scriptBaseUrl : '') + '/assets/newyear-popup-hero.webp?v=2';

  var FIREWORK_BURSTS = [
    { left: 41, top: 26, size: 78, dur: 3.6, delay: 0.0, color: 'rgba(255, 224, 150, 0.86)', glow: 'rgba(244, 184, 72, 0.48)' },
    { left: 59, top: 22, size: 74, dur: 4.0, delay: 0.9, color: 'rgba(255, 168, 192, 0.84)', glow: 'rgba(244, 114, 150, 0.44)' },
    { left: 50, top: 34, size: 84, dur: 4.2, delay: 0.45, color: 'rgba(255, 196, 178, 0.82)', glow: 'rgba(225, 76, 76, 0.40)' },
    { left: 67, top: 36, size: 62, dur: 3.5, delay: 1.65, color: 'rgba(165, 228, 244, 0.78)', glow: 'rgba(94, 200, 228, 0.36)' },
    { left: 33, top: 38, size: 58, dur: 3.8, delay: 2.1, color: 'rgba(255, 198, 214, 0.80)', glow: 'rgba(244, 114, 150, 0.38)' }
  ];

  var HERO_SPARKLES = [
    { left: 26, top: 20, size: 13, delay: 0.2, dur: 2.9, color: '#ffd1dc' },
    { left: 50, top: 15, size: 16, delay: 0.6, dur: 3.1, color: '#fff3d6' },
    { left: 74, top: 20, size: 14, delay: 1.2, dur: 2.8, color: '#bae6fd' },
    { left: 38, top: 44, size: 12, delay: 1.7, dur: 3.3, color: '#ffb7c5' },
    { left: 63, top: 41, size: 12, delay: 0.4, dur: 2.7, color: '#fde68a' },
    { left: 21, top: 69, size: 11, delay: 2.0, dur: 3.4, color: '#fed7aa' },
    { left: 82, top: 64, size: 11, delay: 0.9, dur: 3.0, color: '#ffd1dc' }
  ];

  // Drifting sakura cherry blossom petals mixed with warm lantern gold dust
  var CONFETTI = [
    { left: 4, w: 9.0, h: 6.2, rad: '65% 0 65% 0', dur: 11.4, delay: -2.0, drift: 28, rot: 220, op: 0.72, color: 'linear-gradient(135deg, #ffe4ec 0%, #ff9eb5 100%)' },
    { left: 10, w: 3.6, h: 3.6, rad: '50%', dur: 13.0, delay: -6.2, drift: -18, rot: 180, op: 0.56, color: '#fde68a' },
    { left: 16, w: 10.5, h: 7.0, rad: '70% 0 70% 0', dur: 10.6, delay: -1.4, drift: 24, rot: -260, op: 0.68, color: 'linear-gradient(135deg, #ffd1dc 0%, #f48fb1 100%)' },
    { left: 23, w: 7.6, h: 5.4, rad: '65% 0 65% 0', dur: 12.8, delay: -7.5, drift: 32, rot: 310, op: 0.62, color: 'linear-gradient(135deg, #fff0f4 0%, #ffb7c5 100%)' },
    { left: 31, w: 3.2, h: 3.2, rad: '50%', dur: 10.2, delay: -4.1, drift: -16, rot: 140, op: 0.58, color: '#f6c873' },
    { left: 39, w: 9.6, h: 6.6, rad: '68% 0 68% 0', dur: 14.0, delay: -9.0, drift: -26, rot: 340, op: 0.65, color: 'linear-gradient(135deg, #ffe4ec 0%, #f9a8d4 100%)' },
    { left: 48, w: 3.0, h: 3.0, rad: '50%', dur: 9.6, delay: -3.2, drift: 14, rot: -160, op: 0.60, color: '#fef08a' },
    { left: 56, w: 8.8, h: 6.0, rad: '65% 0 65% 0', dur: 12.2, delay: -7.1, drift: 26, rot: 260, op: 0.66, color: 'linear-gradient(135deg, #ffd1dc 0%, #ff8fab 100%)' },
    { left: 64, w: 3.4, h: 3.4, rad: '50%', dur: 11.0, delay: -0.9, drift: -20, rot: -200, op: 0.52, color: '#fca5a5' },
    { left: 71, w: 10.2, h: 6.8, rad: '70% 0 70% 0', dur: 13.6, delay: -5.3, drift: -28, rot: 290, op: 0.70, color: 'linear-gradient(135deg, #ffe4ec 0%, #ffb7c5 100%)' },
    { left: 79, w: 7.4, h: 5.0, rad: '65% 0 65% 0', dur: 10.8, delay: -2.8, drift: 22, rot: -220, op: 0.64, color: 'linear-gradient(135deg, #fff1f2 0%, #fda4af 100%)' },
    { left: 86, w: 3.2, h: 3.2, rad: '50%', dur: 12.0, delay: -6.0, drift: -16, rot: -180, op: 0.58, color: '#fde68a' },
    { left: 92, w: 9.2, h: 6.2, rad: '65% 0 65% 0', dur: 11.6, delay: -4.6, drift: -24, rot: 240, op: 0.68, color: 'linear-gradient(135deg, #ffd6e0 0%, #f48fb1 100%)' },
    { left: 13, w: 7.2, h: 5.0, rad: '65% 0 65% 0', dur: 13.2, delay: -10.0, drift: 20, rot: 210, op: 0.58, color: 'linear-gradient(135deg, #ffe4ec 0%, #f9a8d4 100%)' },
    { left: 53, w: 8.0, h: 5.5, rad: '65% 0 65% 0', dur: 12.6, delay: -3.8, drift: -22, rot: -280, op: 0.62, color: 'linear-gradient(135deg, #fff0f4 0%, #ffb7c5 100%)' },
    { left: 88, w: 4.0, h: 4.0, rad: '50%', dur: 10.4, delay: -1.8, drift: -18, rot: 160, op: 0.54, color: '#f59e0b' }
  ];

  var SPARKLE_SVG =
    '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">' +
      '<path d="M12 0.8 C12.7 7.6, 16.4 11.3, 23.2 12 C16.4 12.7, 12.7 16.4, 12 23.2 C11.3 16.4, 7.6 12.7, 0.8 12 C7.6 11.3, 11.3 7.6, 12 0.8 Z"/>' +
    '</svg>';

  var CTA_SPARKLES_SVG =
    '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">' +
      '<path d="M10.5 2 C11.1 7.0, 13.5 9.4, 18.5 10 C13.5 10.6, 11.1 13.0, 10.5 18 C9.9 13.0, 7.5 10.6, 2.5 10 C7.5 9.4, 9.9 7.0, 10.5 2 Z"/>' +
      '<path d="M19 14 C19.3 16.0, 20.4 17.1, 22.4 17.4 C20.4 17.7, 19.3 18.8, 19 20.8 C18.7 18.8, 17.6 17.7, 15.6 17.4 C17.6 17.1, 18.7 16.0, 19 14 Z"/>' +
      '<circle cx="17.8" cy="4.2" r="1.25"/>' +
    '</svg>';

  var CLOSE_ICON_SVG =
    '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true">' +
      '<line x1="18" y1="6" x2="6" y2="18"></line>' +
      '<line x1="6" y1="6" x2="18" y2="18"></line>' +
    '</svg>';

  var state = {
    isOpen: false,
    previousFocus: null,
    prevHtmlOverflow: '',
    prevBodyOverflow: '',
    prevBodyPaddingRight: '',
    escHandler: null,
    tabHandler: null,
    cssPromise: null,
    waitObserver: null,
    openTimer: null,
    countdownTimer: null
  };

  function safeSessionGet(key) {
    try {
      return window.sessionStorage ? window.sessionStorage.getItem(key) : null;
    } catch (e) {
      return null;
    }
  }

  function safeSessionSet(key, val) {
    try {
      if (window.sessionStorage) window.sessionStorage.setItem(key, val);
    } catch (e) {
      // Ignore restricted storage errors gracefully
    }
  }

  function safeSessionRemove(key) {
    try {
      if (window.sessionStorage) window.sessionStorage.removeItem(key);
    } catch (e) {
      // Ignore restricted storage errors gracefully
    }
  }

  function isHomepage() {
    var p = (window.location && window.location.pathname) ? window.location.pathname : '/';
    return p === '/' || p === '' || /\/index\.html$/i.test(p);
  }

  function shouldShow() {
    if (!forceOnPage && !isHomepage()) return false;
    return safeSessionGet(STORAGE_KEY) !== '1';
  }

  function isReducedMotion() {
    try {
      return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    } catch (e) {
      return false;
    }
  }

  function getCountdown() {
    var diff = TARGET_UTC_MS - Date.now();
    if (diff <= 0) {
      return { arrived: true, days: 0, hours: 0, minutes: 0, seconds: 0, timezone: 'Asia/Tokyo' };
    }
    var totalSec = Math.floor(diff / 1000);
    var days = Math.floor(totalSec / 86400);
    var hours = Math.floor((totalSec % 86400) / 3600);
    var minutes = Math.floor((totalSec % 3600) / 60);
    var seconds = totalSec % 60;
    return { arrived: false, days: days, hours: hours, minutes: minutes, seconds: seconds, timezone: 'Asia/Tokyo' };
  }

  function pad2(n) {
    return (n < 10 ? '0' : '') + n;
  }

  function isCompetingOverlayOpen() {
    if (document.getElementById('cookie-consent-banner')) return true;
    var settingsDrawer = document.getElementById('settings-drawer');
    if (settingsDrawer && settingsDrawer.classList.contains('active')) return true;
    var pcSettingsDrawer = document.getElementById('pixelcraft-settings-drawer');
    if (pcSettingsDrawer && pcSettingsDrawer.classList.contains('active')) return true;
    var suggestModal = document.getElementById('tool-suggest-modal');
    if (suggestModal && suggestModal.classList.contains('active')) return true;
    var suggestStyle = suggestModal ? window.getComputedStyle(suggestModal) : null;
    if (suggestModal && suggestStyle && suggestStyle.display !== 'none' && suggestStyle.visibility !== 'hidden' && suggestStyle.opacity !== '0') {
      return true;
    }
    return false;
  }

  function loadStylesheet() {
    if (state.cssPromise) return state.cssPromise;
    var existing = document.getElementById(STYLE_ID);
    if (existing && existing.sheet) {
      state.cssPromise = Promise.resolve();
      return state.cssPromise;
    }
    state.cssPromise = new Promise(function (resolve) {
      var settled = false;
      function done() {
        if (!settled) {
          settled = true;
          resolve();
        }
      }
      var link = existing || document.createElement('link');
      link.id = STYLE_ID;
      link.rel = 'stylesheet';
      link.href = CSS_URL;
      link.addEventListener('load', done, { once: true });
      link.addEventListener('error', done, { once: true });
      if (!existing) {
        document.head.appendChild(link);
      }
      setTimeout(done, 1500);
    });
    return state.cssPromise;
  }

  function preloadHeroImage() {
    return new Promise(function (resolve) {
      var settled = false;
      function done() {
        if (!settled) {
          settled = true;
          resolve();
        }
      }
      var img = new Image();
      img.onload = done;
      img.onerror = done;
      img.src = HERO_IMG_URL;
      setTimeout(done, 550);
    });
  }

  function lockScroll() {
    var html = document.documentElement;
    var body = document.body;
    state.prevHtmlOverflow = html.style.overflow;
    state.prevBodyOverflow = body.style.overflow;
    state.prevBodyPaddingRight = body.style.paddingRight;

    var scrollbarWidth = window.innerWidth - html.clientWidth;
    html.style.overflow = 'hidden';
    body.style.overflow = 'hidden';
    if (scrollbarWidth > 0) {
      var currentPad = parseFloat(window.getComputedStyle(body).paddingRight) || 0;
      body.style.paddingRight = (currentPad + scrollbarWidth) + 'px';
    }
  }

  function unlockScroll() {
    document.documentElement.style.overflow = state.prevHtmlOverflow;
    document.body.style.overflow = state.prevBodyOverflow;
    document.body.style.paddingRight = state.prevBodyPaddingRight;
  }

  function getFocusableElements(container) {
    return Array.prototype.slice.call(
      container.querySelectorAll(
        'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
      )
    ).filter(function (el) {
      return el.offsetParent !== null;
    });
  }

  function stopCountdown() {
    if (state.countdownTimer) {
      clearInterval(state.countdownTimer);
      state.countdownTimer = null;
    }
  }

  function syncCountdownUi(overlay) {
    if (!overlay) return;
    var slot = overlay.querySelector('[data-pc-ny-timer]');
    var pill = overlay.querySelector('[data-pc-ny-pill]');
    var badge = overlay.querySelector('[data-pc-ny-year-badge]');
    var subtitle = overlay.querySelector('[data-pc-ny-subtitle]');
    var cd = getCountdown();

    if (cd.arrived) {
      if (pill) {
        pill.classList.add('is-celebrating');
        pill.innerHTML = '<span class="pc-ny-pill-dot" aria-hidden="true"></span><span>Welcome to 2027 • 賀正</span>';
      }
      if (badge) badge.textContent = '★ 2027 IS HERE • 正月 ★';
      if (subtitle) subtitle.textContent = 'あけましておめでとうございます！';
      if (slot) {
        slot.outerHTML = '<div class="pc-ny-celebrate-banner" data-pc-ny-timer>🌸 Cheers to a Bright &amp; Creative 2027!</div>';
      }
      stopCountdown();
      return;
    }

    var dEl = overlay.querySelector('[data-ny-days]');
    var hEl = overlay.querySelector('[data-ny-hours]');
    var mEl = overlay.querySelector('[data-ny-mins]');
    var sEl = overlay.querySelector('[data-ny-secs]');
    if (dEl) dEl.textContent = pad2(cd.days);
    if (hEl) hEl.textContent = pad2(cd.hours);
    if (mEl) mEl.textContent = pad2(cd.minutes);
    if (sEl) sEl.textContent = pad2(cd.seconds);
  }

  function buildOverlay() {
    var cd = getCountdown();
    var overlay = document.createElement('div');
    overlay.id = OVERLAY_ID;
    overlay.className = 'pc-ny-overlay';
    overlay.setAttribute('aria-hidden', 'true');

    var confettiHtml = CONFETTI.map(function (p) {
      return '<span class="pc-ny-particle" style="left:' + p.left + '%;--pc-w:' + p.w + 'px;--pc-h:' + p.h + 'px;--pc-rad:' + p.rad + ';--pc-dur:' + p.dur + 's;--pc-delay:' + p.delay + 's;--pc-drift:' + p.drift + 'px;--pc-rot:' + p.rot + 'deg;--pc-op:' + p.op + ';--pc-color:' + p.color + ';"></span>';
    }).join('');

    var burstsHtml = FIREWORK_BURSTS.map(function (b) {
      return '<span class="pc-ny-burst" style="left:' + b.left + '%;top:' + b.top + '%;--pc-bsize:' + b.size + 'px;--pc-bdur:' + b.dur + 's;--pc-bdelay:' + b.delay + 's;--pc-bcolor:' + b.color + ';--pc-bglow:' + b.glow + ';"></span>';
    }).join('');

    var sparklesHtml = HERO_SPARKLES.map(function (s) {
      return '<span class="pc-ny-sparkle" style="left:' + s.left + '%;top:' + s.top + '%;--pc-ssize:' + s.size + 'px;--pc-sdur:' + s.dur + 's;--pc-sdelay:' + s.delay + 's;--pc-scolor:' + s.color + ';">' + SPARKLE_SVG + '</span>';
    }).join('');

    var timerHtml = cd.arrived
      ? '<div class="pc-ny-celebrate-banner" data-pc-ny-timer>🌸 Cheers to a Bright &amp; Creative 2027!</div>'
      : '<div class="pc-ny-countdown" data-pc-ny-timer role="timer" aria-live="off" aria-label="Countdown to New Year 2027 in Japan Standard Time">' +
          '<div class="pc-ny-time-box"><span class="pc-ny-time-val" data-ny-days>' + pad2(cd.days) + '</span><span class="pc-ny-time-lbl">Days</span></div>' +
          '<div class="pc-ny-time-box"><span class="pc-ny-time-val" data-ny-hours>' + pad2(cd.hours) + '</span><span class="pc-ny-time-lbl">Hours</span></div>' +
          '<div class="pc-ny-time-box"><span class="pc-ny-time-val" data-ny-mins>' + pad2(cd.minutes) + '</span><span class="pc-ny-time-lbl">Mins</span></div>' +
          '<div class="pc-ny-time-box"><span class="pc-ny-time-val" data-ny-secs>' + pad2(cd.seconds) + '</span><span class="pc-ny-time-lbl">Secs</span></div>' +
        '</div>';

    var pillLabel = cd.arrived ? 'Welcome to 2027 • 賀正' : 'Japan New Year 2027 • 謹賀新年';
    var badgeLabel = cd.arrived ? '★ 2027 IS HERE • 正月 ★' : 'COUNTDOWN TO 2027 • 日本 JST';
    var subtitleLabel = cd.arrived
      ? 'あけましておめでとうございます！'
      : '良いお年を • Mount Fuji &amp; Sakura Edition';

    overlay.innerHTML =
      '<div class="pc-ny-confetti" aria-hidden="true">' + confettiHtml + '</div>' +
      '<div class="pc-ny-card" role="dialog" aria-modal="true" aria-labelledby="pc-ny-title" aria-describedby="pc-ny-desc" tabindex="-1">' +
        '<div class="pc-ny-card-glow" aria-hidden="true"></div>' +
        '<div class="pc-ny-topbar">' +
          '<span class="pc-ny-pill' + (cd.arrived ? ' is-celebrating' : '') + '" data-pc-ny-pill>' +
            '<span class="pc-ny-pill-dot" aria-hidden="true"></span>' +
            '<span>' + pillLabel + '</span>' +
          '</span>' +
          '<button type="button" class="pc-ny-close" data-pc-ny-close aria-label="Close Japan New Year welcome popup">' +
            CLOSE_ICON_SVG +
          '</button>' +
        '</div>' +

        '<div class="pc-ny-hero" aria-hidden="true">' +
          '<img class="pc-ny-hero-img" src="' + HERO_IMG_URL + '" alt="" width="920" height="520" decoding="async" />' +
          '<div class="pc-ny-hero-vignette"></div>' +
          '<div class="pc-ny-fireworks">' + burstsHtml + '</div>' +
          '<div class="pc-ny-sparkles">' + sparklesHtml + '</div>' +
          '<span class="pc-ny-year-badge" data-pc-ny-year-badge>' + badgeLabel + '</span>' +
        '</div>' +

        '<div class="pc-ny-content">' +
          '<h2 id="pc-ny-title" class="pc-ny-title">Happy New Year 2027!</h2>' +
          '<p class="pc-ny-subtitle" data-pc-ny-subtitle>' + subtitleLabel + '</p>' +
          '<p id="pc-ny-desc" class="pc-ny-desc">Wishing you peace, creativity, and good fortune all through 2027 — thank you for creating with PixelCraft AI.</p>' +
          timerHtml +
          '<button type="button" class="pc-ny-cta" data-pc-ny-cta>' +
            '<span>Explore PixelCraft AI</span>' +
            '<span class="pc-ny-cta-sparkle" aria-hidden="true">' + CTA_SPARKLES_SVG + '</span>' +
          '</button>' +
          '<p class="pc-ny-wish-line">' +
            '<span class="pc-ny-wish-star" aria-hidden="true">' + SPARKLE_SVG + '</span>' +
            '<span>Create faster, stay private &amp; shine in 2027 • 新年</span>' +
            '<span class="pc-ny-wish-star" aria-hidden="true">' + SPARKLE_SVG + '</span>' +
          '</p>' +
        '</div>' +
      '</div>';

    var img = overlay.querySelector('.pc-ny-hero-img');
    if (img) {
      img.addEventListener('error', function () {
        img.style.display = 'none';
        var hero = overlay.querySelector('.pc-ny-hero');
        if (hero) hero.classList.add('is-fallback');
      }, { once: true });
    }

    overlay.addEventListener('click', function (e) {
      if (e.target === overlay) {
        closePopup();
      }
    });

    var closeBtns = overlay.querySelectorAll('[data-pc-ny-close]');
    for (var i = 0; i < closeBtns.length; i++) {
      closeBtns[i].addEventListener('click', function () {
        closePopup();
      });
    }

    var ctaBtn = overlay.querySelector('[data-pc-ny-cta]');
    if (ctaBtn) {
      ctaBtn.addEventListener('click', function () {
        closePopup({ restoreFocus: false });
        var toolsEl = document.getElementById('tools') || document.querySelector('main');
        if (toolsEl) {
          setTimeout(function () {
            try {
              toolsEl.scrollIntoView({
                behavior: isReducedMotion() ? 'auto' : 'smooth',
                block: 'start'
              });
            } catch (e) {
              toolsEl.scrollIntoView();
            }
            if (!toolsEl.hasAttribute('tabindex')) {
              toolsEl.setAttribute('tabindex', '-1');
            }
            try {
              toolsEl.focus({ preventScroll: true });
            } catch (e) {
              // ignore
            }
          }, 120);
        }
      });
    }

    return overlay;
  }

  function openPopup(opts) {
    var force = Boolean(opts && opts.force);
    if (state.isOpen) return Promise.resolve(false);
    if (!force && !shouldShow()) return Promise.resolve(false);

    if (!force || safeSessionGet(STORAGE_KEY) !== '1') {
      safeSessionSet(STORAGE_KEY, '1');
    }

    return Promise.all([loadStylesheet(), preloadHeroImage()]).then(function () {
      if (state.isOpen) return false;

      var existing = document.getElementById(OVERLAY_ID);
      if (existing && existing.parentNode) {
        existing.parentNode.removeChild(existing);
      }

      var overlay = buildOverlay();
      document.body.appendChild(overlay);

      state.previousFocus = document.activeElement;
      state.isOpen = true;
      lockScroll();

      stopCountdown();
      if (!getCountdown().arrived) {
        state.countdownTimer = setInterval(function () {
          syncCountdownUi(overlay);
        }, 1000);
      }

      state.escHandler = function (e) {
        if (e.key === 'Escape' || e.key === 'Esc') {
          e.preventDefault();
          closePopup();
        }
      };
      state.tabHandler = function (e) {
        if (e.key !== 'Tab') return;
        var card = overlay.querySelector('.pc-ny-card');
        if (!card) return;
        var focusables = getFocusableElements(card);
        if (!focusables.length) return;
        var first = focusables[0];
        var last = focusables[focusables.length - 1];
        if (e.shiftKey) {
          if (document.activeElement === card || document.activeElement === first || !card.contains(document.activeElement)) {
            e.preventDefault();
            last.focus();
          }
        } else {
          if (document.activeElement === last || !card.contains(document.activeElement)) {
            e.preventDefault();
            first.focus();
          }
        }
      };
      document.addEventListener('keydown', state.escHandler);
      document.addEventListener('keydown', state.tabHandler);

      overlay.setAttribute('aria-hidden', 'false');
      void overlay.offsetWidth;
      overlay.classList.add('is-open');

      var dialogFocusTarget = overlay.querySelector('.pc-ny-card');
      if (dialogFocusTarget) {
        try {
          dialogFocusTarget.focus({ preventScroll: true });
        } catch (e) {
          dialogFocusTarget.focus();
        }
      }

      return true;
    });
  }

  function closePopup(opts) {
    if (!state.isOpen) return;
    var restoreFocus = !opts || opts.restoreFocus !== false;
    var overlay = document.getElementById(OVERLAY_ID);

    state.isOpen = false;
    stopCountdown();
    if (state.escHandler) {
      document.removeEventListener('keydown', state.escHandler);
      state.escHandler = null;
    }
    if (state.tabHandler) {
      document.removeEventListener('keydown', state.tabHandler);
      state.tabHandler = null;
    }

    unlockScroll();

    if (overlay) {
      overlay.classList.remove('is-open');
      overlay.classList.add('is-closing');
      overlay.setAttribute('aria-hidden', 'true');
      var removeDelay = isReducedMotion() ? 40 : 280;
      setTimeout(function () {
        if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
      }, removeDelay);
    }

    if (restoreFocus && state.previousFocus && typeof state.previousFocus.focus === 'function') {
      try {
        state.previousFocus.focus({ preventScroll: true });
      } catch (e) {
        // Ignore if element is no longer in DOM
      }
    }
    state.previousFocus = null;
  }

  function schedulePopup() {
    if (!shouldShow()) return;
    if (state.openTimer) clearTimeout(state.openTimer);

    function tryOpen() {
      if (!shouldShow() || state.isOpen) return;
      if (isCompetingOverlayOpen()) {
        waitForClearStage();
        return;
      }
      openPopup();
    }

    state.openTimer = setTimeout(tryOpen, OPEN_DELAY_MS);
  }

  function waitForClearStage() {
    if (state.waitObserver || !window.MutationObserver) return;
    state.waitObserver = new MutationObserver(function () {
      if (!shouldShow()) {
        disconnectObserver();
        return;
      }
      if (!isCompetingOverlayOpen()) {
        disconnectObserver();
        if (state.openTimer) clearTimeout(state.openTimer);
        state.openTimer = setTimeout(function () {
          if (shouldShow() && !state.isOpen && !isCompetingOverlayOpen()) {
            openPopup();
          }
        }, CONSENT_BREATHER_MS);
      }
    });
    state.waitObserver.observe(document.body, {
      childList: true,
      subtree: false,
      attributes: true,
      attributeFilter: ['class', 'style']
    });
  }

  function disconnectObserver() {
    if (state.waitObserver) {
      state.waitObserver.disconnect();
      state.waitObserver = null;
    }
  }

  function init() {
    if (!shouldShow()) return;
    var started = false;
    function startOnce() {
      if (started) return;
      started = true;
      schedulePopup();
    }

    if (document.readyState === 'complete') {
      startOnce();
    } else {
      window.addEventListener('load', startOnce, { once: true });
      setTimeout(startOnce, LOAD_FALLBACK_MS);
    }
  }

  window.PixelCraftNewYearPopup = {
    open: function (options) {
      return openPopup(options || { force: true });
    },
    close: closePopup,
    shouldShow: shouldShow,
    resetSession: function () {
      safeSessionRemove(STORAGE_KEY);
    },
    getCountdown: getCountdown
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})();
