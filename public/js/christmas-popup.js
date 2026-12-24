/**
 * PixelCraft AI — Isolated Christmas Welcome Popup Component
 * Self-contained, session-gated, accessible, consent-safe, zero external dependencies.
 *
 * Public API:
 *   window.PixelCraftChristmasPopup.open({ force?: boolean })
 *   window.PixelCraftChristmasPopup.close()
 *   window.PixelCraftChristmasPopup.shouldShow()
 *   window.PixelCraftChristmasPopup.resetSession()
 */
(function () {
  'use strict';

  var STORAGE_KEY = 'pc_xmas_popup_seen_2026';
  var OVERLAY_ID = 'pc-xmas-overlay';
  var STYLE_ID = 'pc-xmas-styles';
  var OPEN_DELAY_MS = 1000;
  var LOAD_FALLBACK_MS = 2400;
  var CONSENT_BREATHER_MS = 450;

  // Capture base path from this script's own URL so the component works on any route depth
  var currentScript = document.currentScript;
  var scriptBaseUrl = (function () {
    if (currentScript && currentScript.src) {
      return currentScript.src.replace(/\/js\/christmas-popup\.js(?:\?.*)?$/i, '');
    }
    return '';
  })();

  var forceOnPage = Boolean(
    currentScript && currentScript.getAttribute('data-force-page') === 'true'
  );

  var CSS_URL = (scriptBaseUrl ? scriptBaseUrl : '') + '/css/christmas-popup.css?v=3';
  var HERO_IMG_URL = (scriptBaseUrl ? scriptBaseUrl : '') + '/assets/christmas-popup-hero.webp?v=3';

  // Light positions aligned to the Christmas tree star, fairy lights, and snowy pine branches
  var TREE_LIGHTS = [
    { left: 20.0, top: 6.5, size: 22, delay: 0.0, dur: 2.8, warm: false },
    { left: 17.5, top: 20.5, size: 13, delay: 0.7, dur: 3.1, warm: true },
    { left: 22.8, top: 26.2, size: 13, delay: 1.4, dur: 2.7, warm: false },
    { left: 15.0, top: 34.0, size: 14, delay: 0.3, dur: 3.3, warm: true },
    { left: 25.0, top: 38.0, size: 14, delay: 1.8, dur: 2.9, warm: true },
    { left: 13.5, top: 47.0, size: 14, delay: 0.9, dur: 3.2, warm: false },
    { left: 21.8, top: 50.5, size: 15, delay: 1.2, dur: 2.8, warm: true },
    { left: 16.5, top: 60.5, size: 14, delay: 0.5, dur: 3.4, warm: true },
    { left: 26.8, top: 61.5, size: 13, delay: 1.6, dur: 3.0, warm: false },
    { left: 82.0, top: 47.0, size: 14, delay: 0.4, dur: 3.2, warm: true },
    { left: 93.2, top: 36.8, size: 13, delay: 1.3, dur: 2.9, warm: false },
    { left: 94.5, top: 54.5, size: 13, delay: 0.8, dur: 3.1, warm: true }
  ];

  // Subtle twinkling golden sparkles over the starry sky, tree star & handed golden gift
  var HERO_SPARKLES = [
    { left: 20.0, top: 6.5, size: 18, delay: 0.1, dur: 3.0 },
    { left: 48.6, top: 55.2, size: 13, delay: 0.8, dur: 2.8 },
    { left: 48.5, top: 18.0, size: 11, delay: 1.5, dur: 3.4 },
    { left: 61.5, top: 21.5, size: 12, delay: 0.4, dur: 3.1 },
    { left: 38.2, top: 10.5, size: 10, delay: 1.9, dur: 3.6 },
    { left: 64.5, top: 82.5, size: 11, delay: 1.1, dur: 2.9 },
    { left: 19.5, top: 86.0, size: 10, delay: 2.0, dur: 3.2 }
  ];

  // Falling snowflake descriptors (pure CSS GPU transforms)
  var SNOWFLAKES = [
    { left: 4, size: 3.5, dur: 11.5, delay: -2.0, drift: 22, op: 0.55 },
    { left: 11, size: 5.0, dur: 14.0, delay: -6.5, drift: -18, op: 0.42 },
    { left: 19, size: 2.8, dur: 9.8, delay: -1.2, drift: 16, op: 0.62 },
    { left: 27, size: 4.2, dur: 13.2, delay: -8.0, drift: 28, op: 0.48 },
    { left: 35, size: 3.0, dur: 10.6, delay: -4.1, drift: -20, op: 0.58 },
    { left: 44, size: 4.8, dur: 15.0, delay: -9.4, drift: 14, op: 0.36 },
    { left: 53, size: 2.6, dur: 9.4, delay: -3.2, drift: -15, op: 0.65 },
    { left: 61, size: 4.4, dur: 12.8, delay: -7.3, drift: 26, op: 0.44 },
    { left: 69, size: 3.2, dur: 11.0, delay: -0.8, drift: -22, op: 0.56 },
    { left: 77, size: 5.2, dur: 14.6, delay: -5.5, drift: 19, op: 0.38 },
    { left: 85, size: 3.0, dur: 10.2, delay: -2.9, drift: -14, op: 0.60 },
    { left: 93, size: 4.0, dur: 12.4, delay: -6.0, drift: 18, op: 0.46 },
    { left: 16, size: 2.5, dur: 8.8, delay: -4.8, drift: 12, op: 0.52 },
    { left: 48, size: 3.6, dur: 12.0, delay: -10.2, drift: -16, op: 0.50 },
    { left: 74, size: 2.8, dur: 9.6, delay: -3.9, drift: 20, op: 0.58 },
    { left: 89, size: 4.6, dur: 13.8, delay: -1.7, drift: -24, op: 0.40 }
  ];

  // Crisp luxury Santa sleigh + leaping reindeer inline SVG silhouette
  var SANTA_SLEIGH_SVG =
    '<svg viewBox="0 0 210 56" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">' +
      '<defs>' +
        '<linearGradient id="pcXmasGoldGrad" x1="0" y1="0" x2="210" y2="30" gradientUnits="userSpaceOnUse">' +
          '<stop offset="0%" stop-color="#f2c96b" stop-opacity="0.72"/>' +
          '<stop offset="55%" stop-color="#ffe7a3" stop-opacity="0.98"/>' +
          '<stop offset="100%" stop-color="#fff6d6" stop-opacity="1"/>' +
        '</linearGradient>' +
        '<radialGradient id="pcXmasRudolph" cx="50%" cy="50%" r="50%">' +
          '<stop offset="0%" stop-color="#ff6b6b" stop-opacity="1"/>' +
          '<stop offset="100%" stop-color="#ff3b3b" stop-opacity="0"/>' +
        '</radialGradient>' +
      '</defs>' +
      // Delicate golden harness reins
      '<path d="M62 29 C84 31, 102 25, 118 26 M128 24 C140 24, 152 21, 166 21" stroke="#f7dc92" stroke-width="0.9" stroke-opacity="0.7" fill="none"/>' +
      // Sleigh runner curves
      '<path d="M12 43 H56 C63 43, 68 38, 66 33 C65 31, 62 31, 61 33 C60 35, 62 36, 63 35" stroke="url(#pcXmasGoldGrad)" stroke-width="2.1" stroke-linecap="round" fill="none"/>' +
      '<path d="M8 42 C10 43, 12 43, 14 43 M22 36 L20 43 M48 36 L49 43" stroke="url(#pcXmasGoldGrad)" stroke-width="1.8" stroke-linecap="round"/>' +
      // Sleigh ornate body
      '<path d="M14 27 C13 24, 16 22, 18 24 L21 31 C22 34, 24 36, 28 36 H51 C56 36, 59 32, 60 27 C60 24, 62 23, 63 25 C63 31, 59 39, 51 39 H26 C20 39, 16 35, 14 27 Z" fill="url(#pcXmasGoldGrad)"/>' +
      // Gift sack silhouette in back of sleigh
      '<path d="M22 28 C21 21, 26 16, 32 18 C35 19, 36 22, 36 28 Z" fill="url(#pcXmasGoldGrad)" opacity="0.92"/>' +
      '<circle cx="27" cy="18" r="2.2" fill="#ffe9a8"/>' +
      // Santa figure with flowing hat & beard
      '<path d="M36 30 C36 22, 41 18, 46 20 C49 21, 50 25, 49 30 Z" fill="url(#pcXmasGoldGrad)"/>' +
      '<circle cx="44" cy="15.8" r="3.2" fill="#fff1c4"/>' +
      '<path d="M41.5 14.5 C42 9.5, 37.5 9.2, 35 11.2 C38 11.8, 39.5 13.5, 41 14.8 Z" fill="url(#pcXmasGoldGrad)"/>' +
      '<circle cx="34.5" cy="11.3" r="1.4" fill="#fff8de"/>' +
      // Leading arm holding reins
      '<path d="M46 22 L54 24.5" stroke="#ffe7a3" stroke-width="2" stroke-linecap="round"/>' +
      // Reindeer 1 (rear)
      '<g transform="translate(106,12)">' +
        '<path d="M12 18 C16 14, 24 14, 29 17 L34 11 C35 9.5, 37.5 9.5, 38.5 11 L41 12.2 C42 12.6, 41.8 14, 40.4 14 L36 14.5 L31 20 C27 22, 18 22, 14 21 Z" fill="url(#pcXmasGoldGrad)"/>' +
        // Antlers
        '<path d="M35.5 10 L33 4.5 M33 4.5 L30.5 3.5 M33 4.5 L33.8 2 M36.8 9.8 L38.5 4.2 M38.5 4.2 L41.2 3.2 M38.5 4.2 L37.8 1.5" stroke="#ffe8a6" stroke-width="1.05" stroke-linecap="round"/>' +
        // Leaping legs
        '<path d="M15 20 L8 25 L5 24 M18 21 L14 28 L12 29 M28 20 L33 27 L36 26.5 M31 19 L38 23.5 L40 22" stroke="url(#pcXmasGoldGrad)" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" fill="none"/>' +
        // Tail
        '<path d="M12 18 L9.2 15.8" stroke="url(#pcXmasGoldGrad)" stroke-width="1.5" stroke-linecap="round"/>' +
      '</g>' +
      // Reindeer 2 (lead — higher leap!)
      '<g transform="translate(154,6)">' +
        '<path d="M12 18 C16 14, 24 14, 29 17 L34 11 C35 9.5, 37.5 9.5, 38.5 11 L41.5 12.2 C42.4 12.6, 42.1 14, 40.7 14 L36 14.5 L31 20 C27 22, 18 22, 14 21 Z" fill="url(#pcXmasGoldGrad)"/>' +
        // Antlers
        '<path d="M35.5 10 L33 4.5 M33 4.5 L30.5 3.5 M33 4.5 L33.8 2 M36.8 9.8 L38.5 4.2 M38.5 4.2 L41.2 3.2 M38.5 4.2 L37.8 1.5" stroke="#fff0c0" stroke-width="1.1" stroke-linecap="round"/>' +
        // Leaping legs
        '<path d="M15 20 L7.5 25.5 L4.5 24.5 M18 21 L14 28.5 L12 29.5 M28 20 L33.5 26.8 L36.5 26 M31 19 L39 22.8 L41 21" stroke="url(#pcXmasGoldGrad)" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" fill="none"/>' +
        '<path d="M12 18 L9 15.5" stroke="url(#pcXmasGoldGrad)" stroke-width="1.5" stroke-linecap="round"/>' +
        // Subtle warm crimson Rudolph nose glow
        '<circle cx="42" cy="13.2" r="4.8" fill="url(#pcXmasRudolph)"/>' +
        '<circle cx="42" cy="13.2" r="1.4" fill="#ff7575"/>' +
      '</g>' +
    '</svg>';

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
    openTimer: null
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

  function isCompetingOverlayOpen() {
    if (document.getElementById('cookie-consent-banner')) return true;
    var settingsDrawer = document.getElementById('settings-drawer');
    if (settingsDrawer && settingsDrawer.classList.contains('active')) return true;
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
      // Safety fallback so popup still renders even if stylesheet event doesn't fire
      setTimeout(done, 1500);
    });
    return state.cssPromise;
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

  function buildOverlay() {
    var overlay = document.createElement('div');
    overlay.id = OVERLAY_ID;
    overlay.className = 'pc-xmas-overlay';
    overlay.setAttribute('aria-hidden', 'true');

    var snowHtml = SNOWFLAKES.map(function (f) {
      return '<span class="pc-xmas-flake" style="left:' + f.left + '%;--pc-size:' + f.size + 'px;--pc-dur:' + f.dur + 's;--pc-delay:' + f.delay + 's;--pc-drift:' + f.drift + 'px;--pc-op:' + f.op + ';"></span>';
    }).join('');

    var lightsHtml = TREE_LIGHTS.map(function (l) {
      return '<span class="pc-xmas-light' + (l.warm ? ' is-warm' : '') + '" style="left:' + l.left + '%;top:' + l.top + '%;--pc-lsize:' + l.size + 'px;--pc-ldur:' + l.dur + 's;--pc-ldelay:' + l.delay + 's;"></span>';
    }).join('');

    var sparklesHtml = HERO_SPARKLES.map(function (s) {
      return '<span class="pc-xmas-sparkle" style="left:' + s.left + '%;top:' + s.top + '%;--pc-ssize:' + s.size + 'px;--pc-sdur:' + s.dur + 's;--pc-sdelay:' + s.delay + 's;">' + SPARKLE_SVG + '</span>';
    }).join('');

    overlay.innerHTML =
      '<div class="pc-xmas-snow" aria-hidden="true">' + snowHtml + '</div>' +
      '<div class="pc-xmas-card" role="dialog" aria-modal="true" aria-labelledby="pc-xmas-title" aria-describedby="pc-xmas-desc" tabindex="-1">' +
        '<div class="pc-xmas-card-glow" aria-hidden="true"></div>' +
        '<div class="pc-xmas-topbar">' +
          '<span class="pc-xmas-pill">Christmas Special</span>' +
          '<button type="button" class="pc-xmas-close" data-pc-xmas-close aria-label="Close Christmas welcome popup">' +
            CLOSE_ICON_SVG +
          '</button>' +
        '</div>' +

        '<div class="pc-xmas-hero" aria-hidden="true">' +
          '<img class="pc-xmas-hero-img" src="' + HERO_IMG_URL + '" alt="" width="920" height="520" decoding="async" />' +
          '<div class="pc-xmas-hero-vignette"></div>' +
          '<div class="pc-xmas-lights">' + lightsHtml + '</div>' +
          '<div class="pc-xmas-sparkles">' + sparklesHtml + '</div>' +
          '<div class="pc-xmas-sleigh-track">' +
            '<div class="pc-xmas-sleigh-wrap">' +
              '<span class="pc-xmas-sleigh-trail"></span>' +
              '<div class="pc-xmas-sleigh-svg">' + SANTA_SLEIGH_SVG + '</div>' +
            '</div>' +
          '</div>' +
        '</div>' +

        '<div class="pc-xmas-content">' +
          '<h2 id="pc-xmas-title" class="pc-xmas-title">Merry Christmas!</h2>' +
          '<p class="pc-xmas-subtitle">Joy, Warmth &amp; Festive Magic <span class="pc-xmas-sub-sparkle" aria-hidden="true">✨</span></p>' +
          '<p id="pc-xmas-desc" class="pc-xmas-desc">Wishing you and your loved ones happiness, gifts, and bright smiles this season.</p>' +

          '<button type="button" class="pc-xmas-cta" data-pc-xmas-cta>' +
            '<span>Explore PixelCraft AI</span>' +
            '<span class="pc-xmas-cta-sparkle" aria-hidden="true">' + CTA_SPARKLES_SVG + '</span>' +
          '</button>' +

          '<p class="pc-xmas-wish-line">' +
            '<span class="pc-xmas-wish-star" aria-hidden="true">' + SPARKLE_SVG + '</span>' +
            '<span>Spread love, laughter &amp; kindness this Christmas</span>' +
            '<span class="pc-xmas-wish-star" aria-hidden="true">' + SPARKLE_SVG + '</span>' +
          '</p>' +
        '</div>' +
      '</div>';

    // Graceful fallback if the hero WebP ever fails to load (never show broken image icon)
    var img = overlay.querySelector('.pc-xmas-hero-img');
    if (img) {
      img.addEventListener('error', function () {
        img.style.display = 'none';
        var hero = overlay.querySelector('.pc-xmas-hero');
        if (hero) hero.classList.add('is-fallback');
      }, { once: true });
    }

    // Backdrop outside-click closes popup
    overlay.addEventListener('click', function (e) {
      if (e.target === overlay) {
        closePopup();
      }
    });

    // Close triggers (top X & Maybe Later)
    var closeBtns = overlay.querySelectorAll('[data-pc-xmas-close]');
    for (var i = 0; i < closeBtns.length; i++) {
      closeBtns[i].addEventListener('click', function () {
        closePopup();
      });
    }

    // Primary CTA closes popup and smoothly scrolls to the tools showcase on homepage
    var ctaBtn = overlay.querySelector('[data-pc-xmas-cta]');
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
              // ignore focus option unsupported
            }
          }, 120);
        }
      });
    }

    return overlay;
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

  function openPopup(opts) {
    var force = Boolean(opts && opts.force);
    if (state.isOpen) return Promise.resolve(false);
    if (!force && !shouldShow()) return Promise.resolve(false);

    // Mark shown for this browser session immediately to prevent repeat popups across navigation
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

      // Keyboard Escape & accessible Tab focus trap
      state.escHandler = function (e) {
        if (e.key === 'Escape' || e.key === 'Esc') {
          e.preventDefault();
          closePopup();
        }
      };
      state.tabHandler = function (e) {
        if (e.key !== 'Tab') return;
        var card = overlay.querySelector('.pc-xmas-card');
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

      // Force reflow so scale-in + fade-in entrance animates smoothly
      overlay.setAttribute('aria-hidden', 'false');
      void overlay.offsetWidth;
      overlay.classList.add('is-open');

      var dialogFocusTarget = overlay.querySelector('.pc-xmas-card');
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
      // Cap wait if an external ad/font script stalls window.load
      setTimeout(startOnce, LOAD_FALLBACK_MS);
    }
  }

  // Expose reusable public API
  window.PixelCraftChristmasPopup = {
    open: function (options) {
      return openPopup(options || { force: true });
    },
    close: closePopup,
    shouldShow: shouldShow,
    resetSession: function () {
      safeSessionRemove(STORAGE_KEY);
    }
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})();
