/**
 * PixelCraft AI — Isolated Japanese Emotional Proverb & Word of the Day (Kotowaza)
 * Self-contained, zero cookies, zero localStorage, zero external requests.
 * Daily selection rotates automatically using Japan Standard Time (Asia/Tokyo).
 *
 * Public API:
 *   window.PixelCraftJapanWisdom.next()
 *   window.PixelCraftJapanWisdom.prev()
 *   window.PixelCraftJapanWisdom.random()
 *   window.PixelCraftJapanWisdom.getEntries()
 */
(function () {
  'use strict';

  var STYLE_ID = 'pc-jw-styles';
  var CONTAINER_ID = 'pc-japan-wisdom';

  var currentScript = document.currentScript;
  var scriptBaseUrl = (function () {
    if (currentScript && currentScript.src) {
      return currentScript.src.replace(/\/js\/japan-wisdom\.js(?:\?.*)?$/i, '');
    }
    return '';
  })();
  var CSS_URL = (scriptBaseUrl ? scriptBaseUrl : '') + '/css/japan-wisdom.css?v=1';

  var ENTRIES = [
    {
      jp: '継続は力なり',
      romaji: 'Keizoku wa chikara nari',
      literal: 'Continuance is power',
      emotion: 'Perseverance',
      hanko: '継続',
      meaning: 'Every quiet day you refuse to quit quietly turns into unbreakable strength.'
    },
    {
      jp: '七転び八起き',
      romaji: 'Nana korobi, ya oki',
      literal: 'Fall seven times, stand up eight',
      emotion: 'Resilience',
      hanko: '八起',
      meaning: 'No matter how heavy the setback feels, rising one more time means your dream still lives.'
    },
    {
      jp: '一期一会',
      romaji: 'Ichigo ichie',
      literal: 'One time, one meeting',
      emotion: 'Wonder',
      hanko: '一期',
      meaning: 'Hold this moment close in your heart — it will never arrive in the exact same way again.'
    },
    {
      jp: '生き甲斐',
      romaji: 'Ikigai',
      literal: 'A reason for being',
      emotion: 'Purpose',
      hanko: '生甲',
      meaning: 'The quiet fire inside your chest that gives every morning a meaning worth waking up for.'
    },
    {
      jp: '木漏れ日',
      romaji: 'Komorebi',
      literal: 'Sunlight filtering through leaves',
      emotion: 'Serenity',
      hanko: '木漏',
      meaning: 'Soft light breaks through even the thickest trees — gentle days are quietly waiting ahead.'
    },
    {
      jp: '千里の道も一歩から',
      romaji: 'Senri no michi mo ippo kara',
      literal: 'A thousand-mile journey begins with one step',
      emotion: 'Journey',
      hanko: '一歩',
      meaning: 'Every distant place your heart aches to visit begins with one small, honest step taken today.'
    },
    {
      jp: '桜梅桃李',
      romaji: 'Ōbaitōri',
      literal: 'Cherry, plum, peach, and damson',
      emotion: 'Self-Worth',
      hanko: '桜梅',
      meaning: 'Never rush to match someone else’s bloom — every flower opens deeply in its own true season.'
    },
    {
      jp: '金継ぎ',
      romaji: 'Kintsugi',
      literal: 'Golden repair',
      emotion: 'Healing',
      hanko: '金継',
      meaning: 'Your scars are not the end of your beauty — mended with patience and gold, your story shines brighter.'
    },
    {
      jp: '初心忘るべからず',
      romaji: 'Shoshin wasuru bekarazu',
      literal: 'Never forget the beginner’s heart',
      emotion: 'Devotion',
      hanko: '初心',
      meaning: 'Remember the sparkle in your eyes on day one — protect that wonder whenever the road grows steep.'
    },
    {
      jp: '雨降って地固まる',
      romaji: 'Ame futte ji katamaru',
      literal: 'After rain, the earth hardens',
      emotion: 'Courage',
      hanko: '雨後',
      meaning: 'Heavy storms feel endless while you stand in them, yet they leave the ground beneath you stronger than ever.'
    },
    {
      jp: '石の上にも三年',
      romaji: 'Ishi no ue ni mo sannen',
      literal: 'Three years even on a cold stone',
      emotion: 'Patience',
      hanko: '三年',
      meaning: 'Even the coldest stone eventually warms beneath someone who stays faithful to their calling.'
    },
    {
      jp: '陽だまり',
      romaji: 'Hidamari',
      literal: 'A warm pocket of sunlight',
      emotion: 'Warmth',
      hanko: '陽溜',
      meaning: 'That rare, comforting warmth you feel when life finally slows down and lets your soul breathe.'
    },
    {
      jp: '物の哀れ',
      romaji: 'Mono no aware',
      literal: 'The gentle pathos of fleeting things',
      emotion: 'Tender',
      hanko: '哀れ',
      meaning: 'Cherry blossoms feel unforgettable precisely because they drift away — love each fleeting chapter deeply.'
    },
    {
      jp: '塵も積もれば山となる',
      romaji: 'Chiri mo tsumoreba yama to naru',
      literal: 'Even dust piled high becomes a mountain',
      emotion: 'Faith',
      hanko: '積山',
      meaning: 'Small daily habits that look invisible today are secretly building a mountain no one can ignore.'
    },
    {
      jp: '日進月歩',
      romaji: 'Nisshin geppo',
      literal: 'Advance daily, stride monthly',
      emotion: 'Momentum',
      hanko: '日進',
      meaning: 'You do not need perfection overnight — just stay gently in motion, one brighter day at a time.'
    },
    {
      jp: '思いやり',
      romaji: 'Omoiyari',
      literal: 'Quiet, instinctive empathy',
      emotion: 'Kindness',
      hanko: '思い',
      meaning: 'The rare grace of feeling another person’s heart silently and choosing gentleness before they ask.'
    },
    {
      jp: '案ずるより産むが易し',
      romaji: 'Anzuru yori umu ga yasushi',
      literal: 'Giving birth is easier than worrying about it',
      emotion: 'Bravery',
      hanko: '無畏',
      meaning: 'Fear is always louder in your imagination — taking the first step feels lighter than a week of doubt.'
    },
    {
      jp: '心の余裕',
      romaji: 'Kokoro no yoyū',
      literal: 'Breathing room in the heart',
      emotion: 'Peace',
      hanko: '余裕',
      meaning: 'Leave a soft margin inside your heart so joy has somewhere quiet to land when it finds you.'
    },
    {
      jp: '花鳥風月',
      romaji: 'Kachō fūgetsu',
      literal: 'Flower, bird, wind, and moon',
      emotion: 'Gratitude',
      hanko: '風月',
      meaning: 'Look up from the noise once in a while — the sky, the wind, and quiet beauty restore what exhaustion steals.'
    },
    {
      jp: '森林浴',
      romaji: 'Shinrin-yoku',
      literal: 'Forest bathing',
      emotion: 'Renewal',
      hanko: '森浴',
      meaning: 'Step into stillness and breathe deeply until your mind remembers how calm it was meant to be.'
    },
    {
      jp: '希望の光',
      romaji: 'Kibō no hikari',
      literal: 'Light of hope',
      emotion: 'Hope',
      hanko: '希望',
      meaning: 'Even before dawn touches the horizon, a single quiet light keeps pulling your heart eastward.'
    },
    {
      jp: '夢は逃げない',
      romaji: 'Yume wa nigenai',
      literal: 'Dreams never run away',
      emotion: 'Dream',
      hanko: '夢心',
      meaning: 'Your dream stays faithfully where you left it — it only waits for you to keep walking toward it.'
    },
    {
      jp: '今日を大切に',
      romaji: 'Kyō wo taisetsu ni',
      literal: 'Cherish this day',
      emotion: 'Presence',
      hanko: '今日',
      meaning: 'Tomorrow’s bright life is stitched gently from the care and effort you pour into right now.'
    },
    {
      jp: '一歩ずつ',
      romaji: 'Ippo zutsu',
      literal: 'One step at a time',
      emotion: 'Trust',
      hanko: '前進',
      meaning: 'No rush, no comparing, no giving up — keep breathing, keep building, keep going.'
    }
  ];

  function getJstDayNumber() {
    // Shift UTC by +9h (Japan Standard Time) to compute a deterministic YYYY-MM-DD day index
    var jstMs = Date.now() + 9 * 60 * 60 * 1000;
    return Math.floor(jstMs / 86400000);
  }

  function formatTokyoTime() {
    try {
      return new Date().toLocaleTimeString('en-GB', {
        timeZone: 'Asia/Tokyo',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false
      });
    } catch (e) {
      var d = new Date(Date.now() + 9 * 60 * 60 * 1000);
      var hh = String(d.getUTCHours()).padStart(2, '0');
      var mm = String(d.getUTCMinutes()).padStart(2, '0');
      return hh + ':' + mm;
    }
  }

  function loadStylesheet() {
    if (document.getElementById(STYLE_ID)) return;
    var link = document.createElement('link');
    link.id = STYLE_ID;
    link.rel = 'stylesheet';
    link.href = CSS_URL;
    document.head.appendChild(link);
  }

  var state = {
    index: Math.abs(getJstDayNumber()) % ENTRIES.length,
    root: null,
    swapTimer: null,
    clockTimer: null
  };

  function updateClock() {
    if (!state.root) return;
    var el = state.root.querySelector('[data-pc-jw-clock]');
    if (el) el.textContent = 'TOKYO ' + formatTokyoTime() + ' JST';
  }

  function renderEntry(idx, animate) {
    if (!state.root) return;
    var entry = ENTRIES[((idx % ENTRIES.length) + ENTRIES.length) % ENTRIES.length];
    state.index = ((idx % ENTRIES.length) + ENTRIES.length) % ENTRIES.length;

    var apply = function () {
      var hankoEl = state.root.querySelector('[data-pc-jw-hanko]');
      var emotionEl = state.root.querySelector('[data-pc-jw-emotion]');
      var jpEl = state.root.querySelector('[data-pc-jw-jp]');
      var romajiEl = state.root.querySelector('[data-pc-jw-romaji]');
      var litEl = state.root.querySelector('[data-pc-jw-literal]');
      var meanEl = state.root.querySelector('[data-pc-jw-meaning]');
      var idxEl = state.root.querySelector('[data-pc-jw-index]');

      if (hankoEl) {
        var chars = Array.from(entry.hanko || '');
        hankoEl.textContent = '';
        if (chars.length >= 2) {
          var s1 = document.createElement('span');
          s1.textContent = chars.slice(0, Math.ceil(chars.length / 2)).join('');
          var s2 = document.createElement('span');
          s2.textContent = chars.slice(Math.ceil(chars.length / 2)).join('');
          hankoEl.appendChild(s1);
          hankoEl.appendChild(s2);
        } else {
          hankoEl.textContent = entry.hanko || '言';
        }
      }
      if (emotionEl) emotionEl.textContent = entry.emotion;
      if (jpEl) jpEl.textContent = entry.jp;
      if (romajiEl) romajiEl.textContent = '· ' + entry.romaji;
      if (litEl) litEl.textContent = '“' + entry.literal + '”';
      if (meanEl) meanEl.textContent = entry.meaning;
      if (idxEl) idxEl.textContent = 'Kotowaza ' + (state.index + 1) + ' / ' + ENTRIES.length + ' · Rotates daily (JST)';
    };

    var body = state.root.querySelector('.pc-jw-body');
    if (animate && body) {
      if (state.swapTimer) clearTimeout(state.swapTimer);
      body.classList.add('is-swapping');
      state.swapTimer = setTimeout(function () {
        apply();
        body.classList.remove('is-swapping');
      }, 170);
    } else {
      apply();
    }
  }

  function next() {
    renderEntry(state.index + 1, true);
  }

  function prev() {
    renderEntry(state.index - 1, true);
  }

  function random() {
    if (ENTRIES.length < 2) return;
    var pick = state.index;
    while (pick === state.index) {
      pick = Math.floor(Math.random() * ENTRIES.length);
    }
    renderEntry(pick, true);
  }

  function copyCurrent(btn) {
    var entry = ENTRIES[state.index];
    if (!entry) return;
    var text = entry.jp + ' (' + entry.romaji + ') — ' + entry.meaning;
    var markCopied = function () {
      if (!btn) return;
      var orig = btn.textContent;
      btn.classList.add('is-copied');
      btn.textContent = '✓ Copied';
      setTimeout(function () {
        btn.classList.remove('is-copied');
        btn.textContent = orig;
      }, 1800);
    };
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      navigator.clipboard.writeText(text).then(markCopied).catch(function () {});
    } else {
      try {
        var ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
        markCopied();
      } catch (e) {}
    }
  }

  function buildWidget() {
    var section = document.createElement('section');
    section.id = CONTAINER_ID;
    section.className = 'pc-jw-section';
    section.setAttribute('aria-label', 'Japanese Word and Proverb of the Day');

    section.innerHTML =
      '<div class="pc-jw-top">' +
        '<div class="pc-jw-top-left">' +
          '<span class="pc-jw-label"><span class="pc-jw-dot" aria-hidden="true"></span><span>Kotowaza &middot; Word of the Day</span></span>' +
          '<span class="pc-jw-emotion" data-pc-jw-emotion></span>' +
        '</div>' +
        '<div class="pc-jw-top-right">' +
          '<span class="pc-jw-clock" aria-label="Current Tokyo time">🇯🇵 <span data-pc-jw-clock>TOKYO --:-- JST</span></span>' +
        '</div>' +
      '</div>' +
      '<div class="pc-jw-body">' +
        '<div class="pc-jw-hanko" data-pc-jw-hanko aria-hidden="true"></div>' +
        '<div class="pc-jw-copy-area">' +
          '<div class="pc-jw-jp-row">' +
            '<p class="pc-jw-jp" data-pc-jw-jp lang="ja"></p>' +
            '<span class="pc-jw-romaji" data-pc-jw-romaji></span>' +
          '</div>' +
          '<p class="pc-jw-literal" data-pc-jw-literal></p>' +
          '<p class="pc-jw-meaning" data-pc-jw-meaning></p>' +
        '</div>' +
      '</div>' +
      '<div class="pc-jw-actions">' +
        '<span class="pc-jw-index" data-pc-jw-index></span>' +
        '<div class="pc-jw-btns">' +
          '<button type="button" class="pc-jw-btn" data-pc-jw-prev aria-label="Previous Japanese quote">&lsaquo; Prev</button>' +
          '<button type="button" class="pc-jw-btn" data-pc-jw-next aria-label="Next Japanese quote">Next &rsaquo;</button>' +
          '<button type="button" class="pc-jw-btn is-accent" data-pc-jw-rand aria-label="Show another emotional Japanese quote">&#10022; Another</button>' +
          '<button type="button" class="pc-jw-btn" data-pc-jw-copy aria-label="Copy quote to clipboard">Copy</button>' +
        '</div>' +
      '</div>';

    section.querySelector('[data-pc-jw-prev]').addEventListener('click', prev);
    section.querySelector('[data-pc-jw-next]').addEventListener('click', next);
    section.querySelector('[data-pc-jw-rand]').addEventListener('click', random);
    var copyBtn = section.querySelector('[data-pc-jw-copy]');
    copyBtn.addEventListener('click', function () { copyCurrent(copyBtn); });

    return section;
  }

  function mount() {
    if (document.getElementById(CONTAINER_ID)) return;
    var footerContainer = document.querySelector('.saas-footer .footer-container');
    if (!footerContainer) return;

    loadStylesheet();
    var widget = buildWidget();
    var bottomBar = footerContainer.querySelector('.footer-bottom-bar');
    if (bottomBar) {
      footerContainer.insertBefore(widget, bottomBar);
    } else {
      footerContainer.appendChild(widget);
    }

    state.root = widget;
    renderEntry(state.index, false);
    updateClock();
    state.clockTimer = setInterval(updateClock, 30000);
  }

  window.PixelCraftJapanWisdom = {
    next: next,
    prev: prev,
    random: random,
    getEntries: function () { return ENTRIES.slice(); }
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', mount, { once: true });
  } else {
    mount();
  }
})();
