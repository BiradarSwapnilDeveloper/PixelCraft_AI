/* ==========================================================
   J.A.R.V.I.S. MARK VII — Autonomous Control Room Frontend
   Detailed Reports + Emotional Girl Voice (Cloud MP3 + Neural)
   ========================================================== */
(function () {
  'use strict';

  const STORAGE_KEY = 'pc_cr_jarvis_history_v2';
  const PREFS_KEY = 'pc_cr_jarvis_prefs_v2';

  const EMOTION_UI = {
    warm: { label: 'Warm & Caring', emoji: '💗', color: '#ff7eb6', bg: 'rgba(255,126,182,0.14)', border: 'rgba(255,126,182,0.48)', rate: 0.97, pitch: 1.13 },
    excited: { label: 'Excited', emoji: '✨', color: '#fbbf24', bg: 'rgba(251,191,36,0.14)', border: 'rgba(251,191,36,0.48)', rate: 1.08, pitch: 1.2 },
    proud: { label: 'Proud & Happy', emoji: '🌟', color: '#34d399', bg: 'rgba(52,211,153,0.14)', border: 'rgba(52,211,153,0.46)', rate: 1.02, pitch: 1.16 },
    playful: { label: 'Playful', emoji: '😊', color: '#c084fc', bg: 'rgba(192,132,252,0.14)', border: 'rgba(192,132,252,0.48)', rate: 1.05, pitch: 1.18 },
    concerned: { label: 'Concerned', emoji: '😟', color: '#fb923c', bg: 'rgba(251,146,60,0.14)', border: 'rgba(251,146,60,0.48)', rate: 0.93, pitch: 1.06 },
    alert: { label: 'Urgent Alert', emoji: '🚨', color: '#f87171', bg: 'rgba(248,113,113,0.16)', border: 'rgba(248,113,113,0.52)', rate: 1.09, pitch: 1.1 },
    calm: { label: 'Calm & Soft', emoji: '🌙', color: '#00f2fe', bg: 'rgba(0,242,254,0.12)', border: 'rgba(0,242,254,0.42)', rate: 0.95, pitch: 1.09 }
  };

  const FEMALE_VOICE_HINTS = /swara|neerja|kavya|heera|kalpana|aria|jenny|sonia|libby|samantha|victoria|karen|zira|hazel|susan|moira|tessa|veena|lekha|priya|aditi|raveena|female|woman|girl|google\s*हिन्दी|google\s*uk\s*english\s*female|google\s*us\s*english/i;
  const MALE_VOICE_HINTS = /\b(david|mark|george|daniel|ryan|guy|prabhat|madhur|rishi|richard|alex|fred|male|man)\b/i;

  const state = {
    open: false,
    busy: false,
    orbState: 'idle',
    currentEmotion: 'warm',
    history: [],
    statusInfo: null,
    recognition: null,
    listening: false,
    wakeMode: false,
    voicePanelOpen: false,
    activeAudio: null,
    speakSessionId: 0,
    playingMsgIdx: -1,
    prefs: {
      voiceReply: true,
      voiceEngine: 'auto', // auto | cloud | browser
      voiceMood: 'auto',   // auto | warm | excited | proud | playful | concerned | calm | alert
      voiceName: '',
      speedMul: 1.0,
      sfx: true,
      lang: 'en-IN'
    }
  };

  try {
    const savedPrefs = JSON.parse(localStorage.getItem(PREFS_KEY) || 'null');
    if (savedPrefs && typeof savedPrefs === 'object') state.prefs = Object.assign(state.prefs, savedPrefs);
  } catch (_) {}

  try {
    const savedHist = JSON.parse(sessionStorage.getItem(STORAGE_KEY) || '[]');
    if (Array.isArray(savedHist)) state.history = savedHist.slice(-24);
  } catch (_) {}

  function savePrefs() {
    try { localStorage.setItem(PREFS_KEY, JSON.stringify(state.prefs)); } catch (_) {}
  }
  function saveHistory() {
    try { sessionStorage.setItem(STORAGE_KEY, JSON.stringify(state.history.slice(-24))); } catch (_) {}
  }

  function esc(str) {
    if (str === null || str === undefined) return '';
    return String(str).replace(/[&<>"']/g, m => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[m]));
  }

  // Safe rich Markdown renderer (escapes HTML first!)
  function renderMarkdown(raw) {
    const escaped = esc(raw || '');
    const blocks = [];
    const withPlaceholders = escaped.replace(/```(?:[a-zA-Z0-9_-]+)?\n([\s\S]*?)```/g, (_, code) => {
      const idx = blocks.length;
      blocks.push(`<pre>${code.trim()}</pre>`);
      return `__JV_BLOCK_${idx}__`;
    });

    const inline = (s) => s
      .replace(/`([^`\n]+)`/g, '<code>$1</code>')
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/\*([^*\n]+)\*/g, '<em>$1</em>');

    const lines = withPlaceholders.split('\n');
    const out = [];
    let listTag = null;
    const closeList = () => {
      if (listTag) { out.push(`</${listTag}>`); listTag = null; }
    };

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) {
        closeList();
        out.push('<div style="height:5px;"></div>');
        continue;
      }
      if (/^__JV_BLOCK_\d+__$/.test(trimmed)) {
        closeList();
        out.push(trimmed);
        continue;
      }
      const hMatch = trimmed.match(/^#{2,4}\s+(.*)$/);
      if (hMatch) {
        closeList();
        out.push(`<h4>${inline(hMatch[1])}</h4>`);
        continue;
      }
      const ulMatch = trimmed.match(/^[•\-*]\s+(.*)$/);
      if (ulMatch) {
        if (listTag !== 'ul') { closeList(); out.push('<ul>'); listTag = 'ul'; }
        out.push(`<li>${inline(ulMatch[1])}</li>`);
        continue;
      }
      const olMatch = trimmed.match(/^\d+\.\s+(.*)$/);
      if (olMatch) {
        if (listTag !== 'ol') { closeList(); out.push('<ol>'); listTag = 'ol'; }
        out.push(`<li>${inline(olMatch[1])}</li>`);
        continue;
      }
      closeList();
      out.push(`<div>${inline(trimmed)}</div>`);
    }
    closeList();

    return out.join('').replace(/__JV_BLOCK_(\d+)__/g, (_, i) => blocks[Number(i)] || '');
  }

  function getBridge() {
    return window.PixelCraftControlRoom || null;
  }

  function applyEmotionTheme(emoKey) {
    const meta = EMOTION_UI[emoKey] || EMOTION_UI.warm;
    state.currentEmotion = emoKey in EMOTION_UI ? emoKey : 'warm';
    if (els.drawer) els.drawer.style.setProperty('--jv-accent', meta.color);
    if (els.orb) els.orb.dataset.emotion = state.currentEmotion;
  }

  // Subtle Web Audio confirmation chimes
  let audioCtx = null;
  function playFx(kind = 'open') {
    if (!state.prefs.sfx) return;
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      if (!audioCtx) audioCtx = new Ctx();
      if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
      const now = audioCtx.currentTime;
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      if (kind === 'open') {
        osc.type = 'sine';
        osc.frequency.setValueAtTime(520, now);
        osc.frequency.exponentialRampToValueAtTime(980, now + 0.14);
        gain.gain.setValueAtTime(0.045, now);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.22);
        osc.start(now); osc.stop(now + 0.23);
      } else if (kind === 'listen') {
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(660, now);
        osc.frequency.exponentialRampToValueAtTime(880, now + 0.09);
        gain.gain.setValueAtTime(0.04, now);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.13);
        osc.start(now); osc.stop(now + 0.14);
      } else if (kind === 'done') {
        osc.type = 'sine';
        osc.frequency.setValueAtTime(680, now);
        osc.frequency.exponentialRampToValueAtTime(1060, now + 0.12);
        gain.gain.setValueAtTime(0.04, now);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.2);
        osc.start(now); osc.stop(now + 0.21);
      } else if (kind === 'alert') {
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(340, now);
        osc.frequency.linearRampToValueAtTime(240, now + 0.18);
        gain.gain.setValueAtTime(0.032, now);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.24);
        osc.start(now); osc.stop(now + 0.25);
      }
    } catch (_) {}
  }

  let reactorSeq = 0;
  function reactorSvg(cls = 'jv-orb-svg') {
    const gid = `jvCoreGrad_${++reactorSeq}`;
    return `
      <svg class="${cls}" viewBox="0 0 100 100" aria-hidden="true">
        <defs>
          <radialGradient id="${gid}" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stop-color="#ffffff"/>
            <stop offset="42%" stop-color="#00f2fe"/>
            <stop offset="100%" stop-color="#ff7eb6" stop-opacity="0"/>
          </radialGradient>
        </defs>
        <g class="jv-ring-outer">
          <circle cx="50" cy="50" r="44" fill="none" stroke="rgba(0,242,254,0.35)" stroke-width="2"/>
          <circle cx="50" cy="50" r="44" fill="none" stroke="#00f2fe" stroke-width="3.2" stroke-dasharray="14 9" stroke-linecap="round"/>
        </g>
        <g class="jv-ring-inner">
          <circle cx="50" cy="50" r="31" fill="none" stroke="rgba(255,126,182,0.62)" stroke-width="2" stroke-dasharray="9 6"/>
          <polygon points="50,24 72,62 28,62" fill="none" stroke="rgba(0,242,254,0.75)" stroke-width="2.2"/>
        </g>
        <circle cx="50" cy="50" r="15" fill="url(#${gid})"/>
        <circle cx="50" cy="50" r="6.5" fill="#fff"/>
      </svg>`;
  }

  // --- Emotional Girl Voice Engine (Cloud MP3 + Natural Female Browser Voice) ---
  function rankFemaleVoice(v, targetLang = 'hi') {
    const name = String(v.name || '');
    const lang = String(v.lang || '');
    if (MALE_VOICE_HINTS.test(name) && !FEMALE_VOICE_HINTS.test(name)) return -50;
    let score = 0;
    if (FEMALE_VOICE_HINTS.test(name)) score += 30;
    if (/natural|neural|online/i.test(name)) score += 45;
    if (/swara|neerja|kavya|heera/i.test(name)) score += 50;
    if (/google\s*हिन्दी/i.test(name)) score += 40;
    if (targetLang === 'hi' && /hi[-_]?in/i.test(lang)) score += 25;
    if (/en[-_]?in/i.test(lang)) score += 20;
    if (/en[-_]?(gb|us)/i.test(lang)) score += 10;
    if (/zira/i.test(name)) score += 12;
    return score;
  }

  function pickBestFemaleVoice(targetLang = 'hi') {
    if (!window.speechSynthesis) return null;
    const voices = window.speechSynthesis.getVoices() || [];
    if (!voices.length) return null;
    if (state.prefs.voiceName) {
      const exact = voices.find(v => v.name === state.prefs.voiceName);
      if (exact) return exact;
    }
    const ranked = voices
      .map(v => ({ v, score: rankFemaleVoice(v, targetLang) }))
      .sort((a, b) => b.score - a.score);
    return ranked[0] && ranked[0].score > 0 ? ranked[0].v : voices[0];
  }

  function populateVoiceDropdown() {
    if (!els.voiceSelect || !window.speechSynthesis) return;
    const voices = window.speechSynthesis.getVoices() || [];
    const sorted = voices.slice().sort((a, b) => rankFemaleVoice(b, 'hi') - rankFemaleVoice(a, 'hi'));
    const current = state.prefs.voiceName || '';
    els.voiceSelect.innerHTML = `<option value="">Auto Best Girl Voice</option>` +
      sorted.map(v => {
        const isF = FEMALE_VOICE_HINTS.test(v.name) && !MALE_VOICE_HINTS.test(v.name);
        return `<option value="${esc(v.name)}" ${v.name === current ? 'selected' : ''}>${isF ? '👩 ' : ''}${esc(v.name)} (${esc(v.lang)})</option>`;
      }).join('');
  }

  function detectLangForSpeech(text) {
    if (/[\u0900-\u097F]/.test(text)) return 'hi';
    if (/\b(aap|aapka|main|mera|hoon|hai|hain|karo|batao|dikhao|bilkul|bahut|thoda|achha|accha|nahi|haan|yaar|sab|poora|abhi|shukriya|khush|mast|kya|kaise|kaisa|kitne|koi|lekin|aur|bhi|mein)\b/i.test(text)) {
      return 'hi';
    }
    return state.prefs.lang === 'hi-IN' ? 'hi' : 'en';
  }

  function syncSpeakingUi(active, caption = '', msgIdx = -1) {
    state.playingMsgIdx = active ? msgIdx : -1;
    if (els.speakingBar) {
      els.speakingBar.classList.toggle('active', active);
      if (els.speakingText) els.speakingText.textContent = caption || 'Speaking...';
    }
    document.querySelectorAll('.jv-replay-btn').forEach(btn => {
      const idx = Number(btn.dataset.jvReplayIdx);
      const playingThis = active && idx === msgIdx;
      btn.classList.toggle('is-playing', playingThis);
      btn.textContent = playingThis ? '⏹ Stop' : '🔊 Replay';
    });
  }

  function stopSpeaking() {
    state.speakSessionId++;
    try {
      if (state.activeAudio) {
        state.activeAudio.pause();
        state.activeAudio.src = '';
        state.activeAudio = null;
      }
    } catch (_) {}
    try {
      if (window.speechSynthesis) window.speechSynthesis.cancel();
    } catch (_) {}
    syncSpeakingUi(false, '', -1);
    if (state.orbState === 'speaking') setOrbState(state.listening ? 'listening' : 'idle');
  }

  function splitSentencesForEmotion(text) {
    return String(text || '')
      .split(/(?<=[.!?।])\s+/)
      .map(s => s.trim())
      .filter(Boolean)
      .slice(0, 12);
  }

  async function speakViaCloudTts(text, lang, emotionKey, sid, msgIdx) {
    const meta = EMOTION_UI[emotionKey] || EMOTION_UI.warm;
    const bridge = getBridge();
    const res = await fetch('/api/admin/jarvis/tts', {
      method: 'POST',
      headers: bridge ? bridge.csrfHeaders() : { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, lang, emotion: emotionKey })
    });
    if (!res.ok) throw new Error('Cloud TTS HTTP ' + res.status);
    const data = await res.json();
    if (!data.success || !Array.isArray(data.segments) || !data.segments.length) {
      throw new Error('Empty TTS audio');
    }

    const baseRate = Number(data.playbackRate || 1.0) * Number(state.prefs.speedMul || 1.0);
    const pauseMs = Number(data.pauseMs || 220);

    for (let i = 0; i < data.segments.length; i++) {
      if (sid !== state.speakSessionId) return;
      const b64 = data.segments[i];
      await new Promise((resolve) => {
        const audio = new Audio(`data:audio/mpeg;base64,${b64}`);
        audio.playbackRate = Math.max(0.75, Math.min(1.4, baseRate));
        if ('preservesPitch' in audio) audio.preservesPitch = true;
        state.activeAudio = audio;
        setOrbState('speaking');
        syncSpeakingUi(true, `${meta.emoji} ${meta.label}: ${text.slice(0, 110)}`, msgIdx);
        audio.onended = () => { state.activeAudio = null; resolve(); };
        audio.onerror = () => { state.activeAudio = null; resolve(); };
        audio.play().catch(() => { state.activeAudio = null; resolve(); });
      });
      if (i < data.segments.length - 1 && pauseMs > 0 && sid === state.speakSessionId) {
        await new Promise(r => setTimeout(r, pauseMs));
      }
    }
  }

  async function speakViaBrowser(text, lang, emotionKey, sid, msgIdx) {
    if (!window.speechSynthesis) return;
    const meta = EMOTION_UI[emotionKey] || EMOTION_UI.warm;
    const voice = pickBestFemaleVoice(lang);
    const sentences = splitSentencesForEmotion(text);
    const chunks = sentences.length ? sentences : [text];
    const baseRate = meta.rate * Number(state.prefs.speedMul || 1.0);
    const basePitch = meta.pitch;

    setOrbState('speaking');
    for (let i = 0; i < chunks.length; i++) {
      if (sid !== state.speakSessionId) return;
      const s = chunks[i];
      const isExclaim = /[!✨]/.test(s);
      const isQuestion = /\?/.test(s);
      await new Promise((resolve) => {
        const utter = new SpeechSynthesisUtterance(s);
        utter.lang = voice ? voice.lang : (lang === 'hi' ? 'hi-IN' : 'en-IN');
        if (voice) utter.voice = voice;
        // Subtle sentence-level emotional intonation curve
        utter.pitch = Math.max(0.85, Math.min(1.42, basePitch + (isExclaim ? 0.06 : 0) + (isQuestion ? 0.04 : 0)));
        utter.rate = Math.max(0.75, Math.min(1.38, baseRate + (isExclaim ? 0.03 : 0)));
        syncSpeakingUi(true, `${meta.emoji} ${meta.label}: ${s}`, msgIdx);
        utter.onend = () => resolve();
        utter.onerror = () => resolve();
        window.speechSynthesis.speak(utter);
      });
      if (i < chunks.length - 1 && sid === state.speakSessionId) {
        await new Promise(r => setTimeout(r, isExclaim ? 160 : 240));
      }
    }
  }

  async function speakText(text, emotionKey = 'warm', opts = {}) {
    if (!opts.force && !state.prefs.voiceReply) return;
    const clean = String(text || '').trim();
    if (!clean) return;
    stopSpeaking();
    const sid = state.speakSessionId;
    const msgIdx = typeof opts.msgIdx === 'number' ? opts.msgIdx : -1;
    const effectiveEmo = (state.prefs.voiceMood && state.prefs.voiceMood !== 'auto')
      ? state.prefs.voiceMood
      : (emotionKey || state.currentEmotion || 'warm');
    const lang = opts.lang || detectLangForSpeech(clean);

    applyEmotionTheme(effectiveEmo);

    try {
      const hasNeuralFemaleBrowser = (() => {
        if (!window.speechSynthesis) return false;
        const v = pickBestFemaleVoice(lang);
        return Boolean(v && /natural|neural|online|swara|neerja|google\s*हिन्दी/i.test(v.name) && !MALE_VOICE_HINTS.test(v.name));
      })();

      if (state.prefs.voiceEngine === 'cloud') {
        await speakViaCloudTts(clean, lang, effectiveEmo, sid, msgIdx);
      } else if (state.prefs.voiceEngine === 'browser') {
        await speakViaBrowser(clean, lang, effectiveEmo, sid, msgIdx);
      } else {
        // AUTO: prefer Edge/Chrome Online Neural female voice; else sweet Google Cloud female MP3!
        if (hasNeuralFemaleBrowser) {
          await speakViaBrowser(clean, lang, effectiveEmo, sid, msgIdx);
        } else {
          try {
            await speakViaCloudTts(clean, lang, effectiveEmo, sid, msgIdx);
          } catch (_) {
            await speakViaBrowser(clean, lang, effectiveEmo, sid, msgIdx);
          }
        }
      }
    } finally {
      if (sid === state.speakSessionId) {
        syncSpeakingUi(false, '', -1);
        if (state.orbState === 'speaking') setOrbState(state.listening ? 'listening' : 'idle');
      }
    }
  }

  // --- Mount Holographic DOM ---
  let els = {};
  function mountDom() {
    if (document.getElementById('jv-orb-btn')) return;

    const orb = document.createElement('button');
    orb.type = 'button';
    orb.id = 'jv-orb-btn';
    orb.className = 'jv-orb-btn';
    orb.dataset.state = 'idle';
    orb.dataset.emotion = 'warm';
    orb.title = 'Open J.A.R.V.I.S. AI Command Core (Ctrl+J)';
    orb.innerHTML = `<span class="jv-orb-pulse"></span>${reactorSvg('jv-orb-svg')}<span class="jv-orb-tag">JARVIS</span>`;
    document.body.appendChild(orb);

    const backdrop = document.createElement('div');
    backdrop.id = 'jv-backdrop';
    backdrop.className = 'jv-backdrop';
    document.body.appendChild(backdrop);

    const drawer = document.createElement('aside');
    drawer.id = 'jv-drawer';
    drawer.className = 'jv-drawer';
    drawer.setAttribute('aria-label', 'J.A.R.V.I.S. Autonomous Command Core');
    drawer.innerHTML = `
      <header class="jv-head">
        <div class="jv-head-left">
          <div class="jv-mini-reactor">${reactorSvg('')}</div>
          <div style="min-width:0;">
            <h3 class="jv-title">J.A.R.V.I.S. <span class="jv-pill info" id="jv-core-pill">INIT</span></h3>
            <div class="jv-sub">
              <span class="jv-status-dot" id="jv-status-dot"></span>
              <span id="jv-status-text">Initializing emotional girl voice...</span>
            </div>
          </div>
        </div>
        <div class="jv-controls">
          <button type="button" class="jv-ctrl-btn ${state.prefs.voiceReply ? 'active' : ''}" id="jv-voice-btn" title="Auto Girl Voice Reply ON/OFF">${state.prefs.voiceReply ? '🔊' : '🔇'}</button>
          <button type="button" class="jv-ctrl-btn" id="jv-tune-btn" title="Voice & Emotional Tone Settings">🎚️</button>
          <button type="button" class="jv-ctrl-btn" id="jv-wake-btn" title="Hands-Free Wake Word ('Hey Jarvis')">👂</button>
          <button type="button" class="jv-ctrl-btn ${state.prefs.sfx ? 'active' : ''}" id="jv-sfx-btn" title="Toggle HUD Sound FX">♪</button>
          <button type="button" class="jv-ctrl-btn" id="jv-clear-btn" title="Clear Console">⌫</button>
          <button type="button" class="jv-ctrl-btn" id="jv-close-btn" title="Close (Esc)">✕</button>
        </div>
      </header>

      <div class="jv-voice-panel" id="jv-voice-panel">
        <div class="jv-vp-grid">
          <div class="jv-vp-field">
            <label for="jv-engine-select">Girl Voice Engine</label>
            <select id="jv-engine-select" class="jv-vp-select">
              <option value="auto">Auto Best Girl Voice</option>
              <option value="cloud">Cloud Girl MP3 (HI/EN)</option>
              <option value="browser">Browser Neural Voice</option>
            </select>
          </div>
          <div class="jv-vp-field">
            <label for="jv-mood-select">Emotional Tone</label>
            <select id="jv-mood-select" class="jv-vp-select">
              <option value="auto">Auto Emotion (Smart)</option>
              <option value="warm">💗 Warm &amp; Caring</option>
              <option value="excited">✨ Excited &amp; Bubbly</option>
              <option value="proud">🌟 Proud &amp; Happy</option>
              <option value="playful">😊 Playful &amp; Cute</option>
              <option value="calm">🌙 Calm &amp; Soft</option>
              <option value="concerned">😟 Concerned &amp; Gentle</option>
            </select>
          </div>
        </div>
        <div class="jv-vp-grid">
          <div class="jv-vp-field">
            <label for="jv-voice-select">Browser Voice</label>
            <select id="jv-voice-select" class="jv-vp-select"><option value="">Auto Best Girl Voice</option></select>
          </div>
          <div class="jv-vp-field">
            <label for="jv-speed-range">Voice Speed (<span id="jv-speed-val">${state.prefs.speedMul.toFixed(2)}x</span>)</label>
            <input type="range" id="jv-speed-range" min="0.82" max="1.28" step="0.02" value="${state.prefs.speedMul}">
          </div>
        </div>
        <div style="display:flex; justify-content:flex-end;">
          <button type="button" class="jv-jump-btn" id="jv-test-voice-btn">▶ Test Girl Voice</button>
        </div>
      </div>

      <div class="jv-quickbar">
        <div class="jv-quickbar-top">
          <button type="button" class="jv-scan-btn" id="jv-full-scan-btn">⚡ Full Room Sweep</button>
          <select class="jv-lang-select" id="jv-lang-select" title="Voice Input Language">
            <option value="en-IN">EN/HI (en-IN)</option>
            <option value="hi-IN">Hindi (hi-IN)</option>
            <option value="en-US">English (US)</option>
            <option value="en-GB">English (UK)</option>
          </select>
        </div>
        <div class="jv-chips-row">
          <button type="button" class="jv-chip" data-jv-cmd="Poora control room scan karo">🔍 Room Check</button>
          <button type="button" class="jv-chip" data-jv-cmd="Kaise ho?">💗 Kaise Ho?</button>
          <button type="button" class="jv-chip" data-jv-cmd="Who is live right now?">🟢 Live Visitors</button>
          <button type="button" class="jv-chip" data-jv-cmd="Run engine diagnostics">⚙️ Diagnostics</button>
          <button type="button" class="jv-chip" data-jv-cmd="Check security vault and lockouts">🔐 Security</button>
          <button type="button" class="jv-chip" data-jv-cmd="Show contact inquiries">📬 Inquiries</button>
          <button type="button" class="jv-chip" data-jv-cmd="Show tool suggestions">💡 Suggestions</button>
          <button type="button" class="jv-chip" data-jv-cmd="Ek joke sunao">😊 Joke Sunao</button>
          <button type="button" class="jv-chip" data-jv-cmd="Take a database backup now">💾 Backup</button>
          <button type="button" class="jv-chip" data-jv-cmd="Open 3D Live Earth">🌍 3D Earth</button>
          <button type="button" class="jv-chip" data-jv-cmd="Open Email Studio">✉️ Email Studio</button>
          <button type="button" class="jv-chip" data-jv-cmd="Show recent audit logs">📜 Audit Log</button>
        </div>
      </div>

      <div class="jv-feed" id="jv-feed"></div>

      <div class="jv-speaking-bar" id="jv-speaking-bar">
        <span class="jv-wave"><span></span><span></span><span></span><span></span><span></span></span>
        <span class="jv-speaking-text" id="jv-speaking-text">Speaking...</span>
        <button type="button" class="jv-ctrl-btn" id="jv-stop-speak-btn" style="padding:2px 7px; font-size:10px;">⏹ Stop</button>
      </div>

      <div class="jv-transcript-bar" id="jv-transcript-bar">
        <span class="jv-wave"><span></span><span></span><span></span><span></span><span></span></span>
        <span id="jv-transcript-text">Listening...</span>
      </div>

      <form class="jv-composer" id="jv-form">
        <button type="button" class="jv-mic-btn" id="jv-mic-btn" title="Speak Command (Hindi / Hinglish / English)">🎙️</button>
        <textarea class="jv-input" id="jv-input" rows="1" placeholder="Kuch bhi pucho ya bolo... har jawab detailed + girl voice mein milega!"></textarea>
        <button type="submit" class="jv-send-btn" id="jv-send-btn" title="Transmit Command">➤</button>
      </form>
    `;
    document.body.appendChild(drawer);

    els = {
      orb, backdrop, drawer,
      railBtn: document.getElementById('rail-jarvis-btn'),
      railBadge: document.getElementById('rail-jarvis-badge'),
      corePill: document.getElementById('jv-core-pill'),
      statusDot: document.getElementById('jv-status-dot'),
      statusText: document.getElementById('jv-status-text'),
      voiceBtn: document.getElementById('jv-voice-btn'),
      tuneBtn: document.getElementById('jv-tune-btn'),
      voicePanel: document.getElementById('jv-voice-panel'),
      engineSelect: document.getElementById('jv-engine-select'),
      moodSelect: document.getElementById('jv-mood-select'),
      voiceSelect: document.getElementById('jv-voice-select'),
      speedRange: document.getElementById('jv-speed-range'),
      speedVal: document.getElementById('jv-speed-val'),
      testVoiceBtn: document.getElementById('jv-test-voice-btn'),
      wakeBtn: document.getElementById('jv-wake-btn'),
      sfxBtn: document.getElementById('jv-sfx-btn'),
      clearBtn: document.getElementById('jv-clear-btn'),
      closeBtn: document.getElementById('jv-close-btn'),
      fullScanBtn: document.getElementById('jv-full-scan-btn'),
      langSelect: document.getElementById('jv-lang-select'),
      feed: document.getElementById('jv-feed'),
      speakingBar: document.getElementById('jv-speaking-bar'),
      speakingText: document.getElementById('jv-speaking-text'),
      stopSpeakBtn: document.getElementById('jv-stop-speak-btn'),
      transcriptBar: document.getElementById('jv-transcript-bar'),
      transcriptText: document.getElementById('jv-transcript-text'),
      form: document.getElementById('jv-form'),
      micBtn: document.getElementById('jv-mic-btn'),
      input: document.getElementById('jv-input'),
      sendBtn: document.getElementById('jv-send-btn')
    };

    els.langSelect.value = state.prefs.lang || 'en-IN';
    els.engineSelect.value = state.prefs.voiceEngine || 'auto';
    els.moodSelect.value = state.prefs.voiceMood || 'auto';

    populateVoiceDropdown();
    if (window.speechSynthesis) {
      window.speechSynthesis.onvoiceschanged = populateVoiceDropdown;
    }

    wireEvents();
    renderFeed();
    fetchJarvisStatus();
  }

  function setOrbState(next) {
    state.orbState = next;
    if (els.orb) els.orb.dataset.state = next;
    if (els.statusDot) els.statusDot.className = 'jv-status-dot ' + (next !== 'idle' ? next : '');
    if (els.statusText) {
      const labelMap = {
        idle: state.wakeMode ? 'Listening for "Hey Jarvis"' : 'Girl Voice Ready • Detailed Mode ON',
        listening: 'Sun rahi hoon... boliye!',
        thinking: 'Scanning & preparing detailed reply...',
        speaking: 'Speaking with emotional tone...',
        alert: 'Attention needed — check SITREP'
      };
      els.statusText.textContent = labelMap[next] || labelMap.idle;
    }
  }

  function syncRailBadge(level = 'READY') {
    if (!els.railBadge) return;
    els.railBadge.classList.remove('is-warn', 'is-crit');
    if (level === 'CRITICAL') {
      els.railBadge.textContent = 'CRIT';
      els.railBadge.classList.add('is-crit');
      setOrbState('alert');
    } else if (level === 'ATTENTION') {
      els.railBadge.textContent = 'ATTN';
      els.railBadge.classList.add('is-warn');
    } else {
      els.railBadge.textContent = level === 'NOMINAL' ? 'OK' : 'READY';
    }
  }

  async function fetchJarvisStatus() {
    try {
      const res = await fetch('/api/admin/jarvis/status', { cache: 'no-store' });
      if (!res.ok) throw new Error('status unavailable');
      const data = await res.json();
      state.statusInfo = data;
      if (els.corePill) {
        els.corePill.textContent = data.neuralCore === 'gemini' ? 'GEMINI + VOICE' : 'EMOTIONAL AI';
        els.corePill.className = 'jv-pill ' + (data.neuralCore === 'gemini' ? 'ok' : 'info');
      }
      if (els.statusText && state.orbState === 'idle') {
        els.statusText.textContent = `${data.toolCount} tools • ${data.liveVisitorsNow} live • Girl Voice ON`;
      }
    } catch (_) {
      if (els.corePill) {
        els.corePill.textContent = 'STANDBY';
        els.corePill.className = 'jv-pill warn';
      }
    }
  }

  function isDeskLocked() {
    const lockEl = document.getElementById('desk-lock-overlay');
    const bridge = getBridge();
    return Boolean((lockEl && lockEl.classList.contains('open')) || (bridge && bridge.getState().deskLocked));
  }

  function openHud() {
    if (isDeskLocked()) return;
    state.open = true;
    els.drawer.classList.add('open');
    els.backdrop.classList.add('open');
    els.orb.classList.add('is-hidden');
    if (els.railBtn) els.railBtn.classList.add('is-open');
    playFx('open');
    fetchJarvisStatus();
    setTimeout(() => { try { els.input.focus(); } catch (_) {} }, 220);
  }

  function closeHud() {
    state.open = false;
    els.drawer.classList.remove('open');
    els.backdrop.classList.remove('open');
    els.orb.classList.remove('is-hidden');
    if (els.railBtn) els.railBtn.classList.remove('is-open');
  }

  function renderReportCard(report) {
    if (!report || !report.data) return '';
    const d = report.data;

    if (report.type === 'sweep') {
      const k = d.kpis || {};
      const h = d.health || {};
      const s = d.security || {};
      const pillCls = d.overallStatus === 'CRITICAL' ? 'crit' : (d.overallStatus === 'ATTENTION' ? 'warn' : 'ok');
      const issuesHtml = (d.issues || []).slice(0, 6).map(i => `
        <div class="jv-issue-row">
          <span><strong style="color:${i.severity === 'CRITICAL' ? '#fca5a5' : (i.severity === 'ATTENTION' ? '#fbbf24' : '#67e8f9')}">[${esc(i.severity)}]</strong> ${esc(i.text)}</span>
          ${i.view ? `<button type="button" class="jv-jump-btn" data-jv-nav="${esc(i.view)}">Open →</button>` : ''}
        </div>
      `).join('');

      const enginesHtml = d.diagnostics
        ? Object.entries(d.diagnostics).map(([n, v]) => `<span class="jv-pill ${v.ok ? 'ok' : 'crit'}">${v.ok ? '✓' : '✕'} ${esc(n)}</span>`).join(' ')
        : '';

      return `
        <div class="jv-sitrep">
          <div class="jv-sitrep-head">
            <span class="jv-sitrep-title">SITREP • ${esc((d.range || '7d').toUpperCase())} DEEP SWEEP</span>
            <span class="jv-pill ${pillCls}">${esc(d.overallStatus || 'NOMINAL')}</span>
          </div>
          <div class="jv-kpi-grid">
            <div class="jv-kpi"><div class="jv-kpi-lbl">Live Now</div><div class="jv-kpi-val" style="color:#34d399;">${k.liveNow ?? 0}</div></div>
            <div class="jv-kpi"><div class="jv-kpi-lbl">Users</div><div class="jv-kpi-val">${k.registeredUsers ?? 0}</div></div>
            <div class="jv-kpi"><div class="jv-kpi-lbl">Sessions</div><div class="jv-kpi-val">${k.totalSessions ?? 0}</div></div>
            <div class="jv-kpi"><div class="jv-kpi-lbl">Active Time</div><div class="jv-kpi-val" style="font-size:13px;">${esc(k.activeWatchHuman || '0s')}</div></div>
            <div class="jv-kpi"><div class="jv-kpi-lbl">Completion</div><div class="jv-kpi-val" style="color:#67e8f9;">${k.completionRate ?? 0}%</div></div>
            <div class="jv-kpi"><div class="jv-kpi-lbl">Errors</div><div class="jv-kpi-val" style="color:${(k.errors || 0) > 0 ? '#fbbf24' : '#34d399'};">${k.errors ?? 0}</div></div>
          </div>
          <div style="display:flex; flex-wrap:wrap; gap:5px;">
            <span class="jv-pill ${h.dbConnected ? 'ok' : (h.localDevIsolated ? 'info' : 'crit')}">DB: ${esc(h.dbStatus || 'N/A')}</span>
            <span class="jv-pill info">RAM: ${h.rssMb ?? 0} MB</span>
            <span class="jv-pill info">UP: ${esc(h.uptimeHuman || '0s')}</span>
            <span class="jv-pill info">Passkeys: ${s.passkeyCount ?? 0}</span>
            <span class="jv-pill ${(s.activeLockoutCount || 0) > 0 ? 'warn' : 'ok'}">Lockouts: ${s.activeLockoutCount ?? 0}</span>
            <span class="jv-pill ${s.requireLoginForTools ? 'warn' : 'info'}">Wall: ${s.requireLoginForTools ? 'ON' : 'OFF'}</span>
          </div>
          ${enginesHtml ? `<div style="display:flex; flex-wrap:wrap; gap:4px;">${enginesHtml}</div>` : ''}
          ${issuesHtml ? `<div class="jv-issues">${issuesHtml}</div>` : `<div style="font-size:11.2px; color:#34d399;">✓ Zero anomalies or critical warnings detected.</div>`}
        </div>`;
    }

    if (report.type === 'diagnostics' && d.checks) {
      return `
        <div class="jv-sitrep">
          <div class="jv-sitrep-head">
            <span class="jv-sitrep-title">ENGINE DIAGNOSTICS</span>
            <span class="jv-pill ${d.okCount === d.total ? 'ok' : 'warn'}">${d.okCount}/${d.total} ONLINE</span>
          </div>
          <div class="jv-issues">
            ${Object.entries(d.checks).map(([k, v]) => `
              <div class="jv-issue-row">
                <span><strong>${esc(k)}</strong> — ${esc(v.detail)}</span>
                <span class="jv-pill ${v.ok ? 'ok' : 'crit'}">${v.ok ? 'OK' : 'FAIL'}</span>
              </div>
            `).join('')}
          </div>
        </div>`;
    }

    if (report.type === 'live') {
      return `
        <div class="jv-sitrep">
          <div class="jv-sitrep-head">
            <span class="jv-sitrep-title">LIVE RADAR TELEMETRY</span>
            <button type="button" class="jv-jump-btn" data-jv-nav="live">Open Radar →</button>
          </div>
          <div class="jv-kpi-grid">
            <div class="jv-kpi"><div class="jv-kpi-lbl">Total Live</div><div class="jv-kpi-val" style="color:#34d399;">${d.total ?? 0}</div></div>
            <div class="jv-kpi"><div class="jv-kpi-lbl">In Tools</div><div class="jv-kpi-val">${d.tools ?? 0}</div></div>
            <div class="jv-kpi"><div class="jv-kpi-lbl">Website</div><div class="jv-kpi-val">${d.website ?? 0}</div></div>
          </div>
        </div>`;
    }

    return '';
  }

  function renderConfirmCards(confirmActions) {
    if (!Array.isArray(confirmActions) || !confirmActions.length) return '';
    return confirmActions.map(act => `
      <div class="jv-confirm-card ${esc(act.severity || 'warning')}" data-jv-confirm-id="${esc(act.id)}" data-jv-kind="${esc(act.kind)}" data-jv-payload="${esc(JSON.stringify(act.payload || {}))}">
        <div style="display:flex; justify-content:space-between; align-items:center; gap:8px;">
          <strong style="color:#fff; font-size:12.5px;">🛡️ ${esc(act.title)}</strong>
          <span class="jv-pill ${act.severity === 'critical' ? 'crit' : 'warn'}">AUTH REQ</span>
        </div>
        <div style="font-size:11.5px; color:#cbd5e1;">${esc(act.description || '')}</div>
        <div class="jv-confirm-actions">
          <button type="button" class="btn btn-green" style="padding:5px 11px; font-size:11px;" data-jv-do-confirm="yes">Authorize &amp; Execute</button>
          <button type="button" class="btn btn-ghost" style="padding:5px 10px; font-size:11px;" data-jv-do-confirm="no">Dismiss</button>
        </div>
      </div>
    `).join('');
  }

  function renderFeed() {
    if (!els.feed) return;
    if (!state.history.length) {
      els.feed.innerHTML = `
        <div class="jv-msg assistant">
          <div class="jv-bubble">
            <div class="jv-msg-head">
              <span class="jv-emo-pill">💗 Warm &amp; Ready</span>
              <span class="mono" style="font-size:9.5px; color:#94a3b8;">Girl Voice ON</span>
            </div>
            <h4>Hey! Main Aapki J.A.R.V.I.S. Hoon ✨</h4>
            <div>Ab kuch bhi message bhejne par main <strong>poori detail + emotional girl voice</strong> ke saath jawab doongi!</div>
            <ul>
              <li><em>"Poora control room scan karo"</em> — Complete 6-section SITREP report</li>
              <li><em>"Kaise ho?"</em> / <em>"Ek joke sunao"</em> — Warm &amp; expressive conversation</li>
              <li><em>"Live visitors dikhao"</em> / <em>"Run diagnostics"</em> / <em>"Security vault"</em></li>
              <li><em>"AI Captions ko maintenance pe daal do"</em> / <em>"Login wall ON karo"</em></li>
            </ul>
            <div style="font-size:11px; color:#94a3b8;">🎚️ Upar slider button se apni favorite <strong>Voice &amp; Emotional Mood</strong> choose kar sakte hain!</div>
          </div>
          <div class="jv-next-actions">
            <button type="button" class="jv-next-chip" data-jv-cmd="Poora control room scan karo">⚡ Start Full Scan</button>
            <button type="button" class="jv-next-chip" data-jv-cmd="Kaise ho?">💗 Say Hello</button>
            <button type="button" class="jv-next-chip" data-jv-cmd="Ek joke sunao">😊 Hear a Joke</button>
          </div>
        </div>
      `;
      return;
    }

    els.feed.innerHTML = state.history.map((m, idx) => {
      if (m.role === 'user') {
        return `<div class="jv-msg user"><div class="jv-bubble">${esc(m.text)}</div></div>`;
      }
      const emo = EMOTION_UI[m.emotion] || EMOTION_UI.warm;
      const stepsHtml = Array.isArray(m.steps) && m.steps.length
        ? `<div class="jv-steps">${m.steps.map(s => `<span class="jv-step-pill ${s.ok ? '' : 'fail'}" title="${esc(s.summary || '')}">${s.ok ? '✓' : '⚠'} ${esc(s.name)} · ${s.durationMs || 0}ms</span>`).join('')}</div>`
        : '';
      const nextHtml = Array.isArray(m.nextActions) && m.nextActions.length
        ? `<div class="jv-next-actions">${m.nextActions.map(a => `<button type="button" class="jv-next-chip" data-jv-cmd="${esc(a.cmd)}">${esc(a.label)}</button>`).join('')}</div>`
        : '';
      const isPlaying = state.playingMsgIdx === idx;
      const meta = [m.modelUsed || 'jarvis', m.time || ''].filter(Boolean).join(' • ');
      return `
        <div class="jv-msg assistant">
          <div class="jv-bubble">
            <div class="jv-msg-head">
              <span class="jv-emo-pill" style="color:${emo.color}; background:${emo.bg}; border-color:${emo.border};">${emo.emoji} ${esc(emo.label)}</span>
              ${m.speechText ? `<button type="button" class="jv-replay-btn ${isPlaying ? 'is-playing' : ''}" data-jv-replay-idx="${idx}">${isPlaying ? '⏹ Stop' : '🔊 Replay'}</button>` : ''}
            </div>
            ${renderMarkdown(m.text)}
          </div>
          ${stepsHtml}
          ${renderReportCard(m.report)}
          ${renderConfirmCards(m.confirmActions)}
          ${nextHtml}
          <div class="jv-meta-line">${esc(meta)}</div>
        </div>`;
    }).join('');

    els.feed.scrollTop = els.feed.scrollHeight;
  }

  function appendThinkingBubble() {
    const id = 'jv-thinking-row';
    const existing = document.getElementById(id);
    if (existing) existing.remove();
    const div = document.createElement('div');
    div.id = id;
    div.className = 'jv-msg assistant';
    div.innerHTML = `<div class="jv-bubble" style="display:flex; align-items:center; gap:10px; color:#ff9ec8;">
      <span class="jv-wave"><span></span><span></span><span></span><span></span><span></span></span>
      <span class="mono" style="font-size:11.5px;">Checking everything &amp; preparing voice reply...</span>
    </div>`;
    els.feed.appendChild(div);
    els.feed.scrollTop = els.feed.scrollHeight;
  }

  function removeThinkingBubble() {
    const el = document.getElementById('jv-thinking-row');
    if (el) el.remove();
  }

  async function applyClientActions(actions) {
    const bridge = getBridge();
    if (!bridge || !Array.isArray(actions)) return;
    for (const act of actions) {
      try {
        if (act.type === 'NAVIGATE' && act.view) {
          if (act.range) await bridge.setRange(act.range);
          await bridge.switchView(act.view);
        } else if (act.type === 'OPEN_EARTH') {
          bridge.openLiveEarth();
        } else if (act.type === 'OPEN_EMAIL') {
          bridge.openEmailComposer({ to: act.to || '', name: act.name || '', customSubject: act.subject || '', preset: act.preset || 'welcome' });
        } else if (act.type === 'OPEN_DOSSIER') {
          const uid = act.userId || (act.email ? bridge.findUserIdByEmail(act.email) : '');
          if (uid) await bridge.openUserDossier(uid);
        } else if (act.type === 'SYNC_CONFIG' && act.config) {
          bridge.syncConfig(act.config);
        } else if (act.type === 'SYNC_LOGIN_WALL') {
          bridge.syncLoginWall(act.enabled);
        } else if (act.type === 'LOCK_DESK') {
          closeHud();
          await bridge.lockDeskNow('jarvis');
        }
      } catch (_) {}
    }
  }

  async function runConfirmedAction(cardEl, kind, payload) {
    const bridge = getBridge();
    if (!bridge) return;
    const yesBtn = cardEl.querySelector('[data-jv-do-confirm="yes"]');
    if (yesBtn) { yesBtn.disabled = true; yesBtn.textContent = 'Authorizing...'; }
    try {
      if (kind === 'SET_LOGIN_WALL') {
        await bridge.apiJson('/api/admin/settings', {
          method: 'POST', headers: bridge.csrfHeaders(),
          body: JSON.stringify({ requireLoginForTools: Boolean(payload.requireLoginForTools) })
        });
        bridge.syncLoginWall(Boolean(payload.requireLoginForTools));
        bridge.toast(`Global Login Wall set to ${payload.requireLoginForTools ? 'ON' : 'OFF'}`);
        speakText(`Done! Global Login Wall ab ${payload.requireLoginForTools ? 'on' : 'off'} kar diya gaya hai.`, 'proud');
      } else if (kind === 'PANIC_FREEZE') {
        await bridge.apiJson('/api/admin/security/panic-freeze', {
          method: 'POST', headers: bridge.csrfHeaders(), body: JSON.stringify(payload)
        });
        bridge.toast(payload.freeze ? 'Panic Freeze ENGAGED' : 'Panic Freeze LIFTED');
        speakText(payload.freeze ? 'Panic Freeze activate kar diya gaya hai. Sab secure hai.' : 'Panic Freeze hata diya gaya hai. Sab normal hai.', payload.freeze ? 'alert' : 'proud');
      } else if (kind === 'REVOKE_OTHER_SESSIONS') {
        await bridge.apiJson('/api/admin/security/sessions/revoke-others', {
          method: 'POST', headers: bridge.csrfHeaders(), body: JSON.stringify({})
        });
        bridge.toast('All other admin sessions revoked');
        speakText('Doosre sabhi admin sessions sign out kar diye gaye hain!', 'proud');
      }
      cardEl.innerHTML = `<div style="font-size:12px; color:#34d399;">✓ Authorized and executed successfully!</div>`;
      playFx('done');
    } catch (err) {
      if (yesBtn) { yesBtn.disabled = false; yesBtn.textContent = 'Retry'; }
      bridge.toast(err.message || 'Authorization cancelled', false);
    }
  }

  function formatNowIst() {
    try {
      return new Date().toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit' });
    } catch (_) { return ''; }
  }

  async function apiPost(url, body) {
    const bridge = getBridge();
    if (bridge && typeof bridge.apiJson === 'function') {
      return bridge.apiJson(url, {
        method: 'POST',
        headers: bridge.csrfHeaders(),
        body: JSON.stringify(body || {})
      });
    }
    const r = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body || {})
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
    return d;
  }

  async function runFullSweep() {
    if (state.busy) return;
    if (!state.open) openHud();
    state.busy = true;
    els.fullScanBtn.disabled = true;
    els.sendBtn.disabled = true;
    setOrbState('thinking');

    state.history.push({ role: 'user', text: '⚡ Run Full Room Sweep' });
    renderFeed();
    appendThinkingBubble();

    try {
      const bridge = getBridge();
      const range = (bridge && bridge.getState().range) || '7d';
      const data = await apiPost('/api/admin/jarvis/sweep', { range, includeDiagnostics: true, hinglish: state.prefs.lang !== 'en-US' && state.prefs.lang !== 'en-GB' });
      removeThinkingBubble();
      const msgObj = {
        role: 'assistant',
        text: data.reply || 'Sweep complete!',
        speechText: data.speechText || data.reply,
        speechLang: data.speechLang || 'hi',
        emotion: data.emotion || 'warm',
        nextActions: data.nextActions || [],
        steps: data.steps || [],
        report: data.report || null,
        confirmActions: data.confirmActions || [],
        modelUsed: data.modelUsed || 'sweep-core',
        time: formatNowIst()
      };
      state.history.push(msgObj);
      const msgIdx = state.history.length - 1;
      saveHistory();
      renderFeed();
      const overall = data.report && data.report.data ? data.report.data.overallStatus : 'NOMINAL';
      syncRailBadge(overall);
      applyEmotionTheme(msgObj.emotion);
      playFx(overall === 'CRITICAL' ? 'alert' : 'done');
      speakText(msgObj.speechText, msgObj.emotion, { lang: msgObj.speechLang, msgIdx });
    } catch (err) {
      removeThinkingBubble();
      state.history.push({ role: 'assistant', text: `Unable to complete sweep: ${err.message}`, emotion: 'concerned', steps: [], modelUsed: 'error', time: formatNowIst() });
      renderFeed();
      setOrbState('alert');
      playFx('alert');
    } finally {
      state.busy = false;
      els.fullScanBtn.disabled = false;
      els.sendBtn.disabled = false;
    }
  }

  async function sendCommand(rawText) {
    const text = String(rawText || '').trim();
    if (!text || state.busy) return;
    if (!state.open) openHud();

    state.busy = true;
    els.sendBtn.disabled = true;
    els.fullScanBtn.disabled = true;
    els.input.value = '';
    els.input.style.height = 'auto';
    setOrbState('thinking');

    const priorHistory = state.history.slice(-8).map(h => ({ role: h.role, text: h.text }));
    state.history.push({ role: 'user', text });
    saveHistory();
    renderFeed();
    appendThinkingBubble();

    try {
      const bridge = getBridge();
      const curState = bridge ? bridge.getState() : { activeView: 'overview', range: '7d' };
      const data = await apiPost('/api/admin/jarvis/command', {
        message: text,
        history: priorHistory,
        activeView: curState.activeView,
        range: curState.range,
        mood: state.prefs.voiceMood === 'auto' ? '' : state.prefs.voiceMood
      });
      removeThinkingBubble();
      const msgObj = {
        role: 'assistant',
        text: data.reply || 'Done!',
        speechText: data.speechText || data.reply,
        speechLang: data.speechLang || detectLangForSpeech(data.speechText || data.reply),
        emotion: data.emotion || 'warm',
        nextActions: data.nextActions || [],
        steps: data.steps || [],
        report: data.report || null,
        confirmActions: data.confirmActions || [],
        modelUsed: data.modelUsed || 'jarvis',
        time: formatNowIst()
      };
      state.history.push(msgObj);
      const msgIdx = state.history.length - 1;
      saveHistory();
      renderFeed();
      if (data.report && data.report.type === 'sweep' && data.report.data) {
        syncRailBadge(data.report.data.overallStatus);
      }
      applyEmotionTheme(msgObj.emotion);
      await applyClientActions(data.clientActions);
      playFx(msgObj.emotion === 'alert' ? 'alert' : 'done');
      speakText(msgObj.speechText, msgObj.emotion, { lang: msgObj.speechLang, msgIdx });
      return data;
    } catch (err) {
      removeThinkingBubble();
      state.history.push({
        role: 'assistant',
        text: `Command interrupted: ${err.message}`,
        speechText: 'Oops, thoda issue aa gaya. Please ek baar phir try karo.',
        emotion: 'concerned',
        steps: [],
        modelUsed: 'error',
        time: formatNowIst()
      });
      renderFeed();
      setOrbState('alert');
      playFx('alert');
    } finally {
      state.busy = false;
      els.sendBtn.disabled = false;
      els.fullScanBtn.disabled = false;
    }
  }

  // --- Web Speech Recognition ---
  function getSpeechRecognitionCtor() {
    return window.SpeechRecognition || window.webkitSpeechRecognition || null;
  }

  function stopVoice() {
    state.listening = false;
    if (state.recognition) {
      try { state.recognition.stop(); } catch (_) {}
      state.recognition = null;
    }
    if (els.micBtn) els.micBtn.classList.remove('recording');
    if (els.transcriptBar) els.transcriptBar.classList.remove('active');
    if (state.orbState === 'listening') setOrbState('idle');
  }

  function startVoice({ wakeOnly = false } = {}) {
    const Ctor = getSpeechRecognitionCtor();
    const bridge = getBridge();
    if (!Ctor) {
      if (bridge) bridge.toast('Voice recognition requires Chrome or Edge browser.', false);
      return;
    }
    stopSpeaking();
    stopVoice();

    const rec = new Ctor();
    rec.lang = state.prefs.lang || 'en-IN';
    rec.interimResults = true;
    rec.continuous = wakeOnly;
    rec.maxAlternatives = 1;
    state.recognition = rec;
    state.listening = true;
    let finalTranscript = '';

    rec.onstart = () => {
      if (!wakeOnly) {
        els.micBtn.classList.add('recording');
        els.transcriptBar.classList.add('active');
        els.transcriptText.textContent = 'Sun rahi hoon... Hindi, Hinglish ya English mein boliye!';
        setOrbState('listening');
        playFx('listen');
      } else {
        setOrbState('idle');
      }
    };

    rec.onresult = (event) => {
      let interim = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const res = event.results[i];
        const piece = res[0] ? res[0].transcript : '';
        if (res.isFinal) finalTranscript += piece + ' ';
        else interim += piece;
      }

      if (wakeOnly) {
        const combined = (finalTranscript + interim).toLowerCase().trim();
        const wakeMatch = combined.match(/\b(?:hey\s+jarvis|ok\s+jarvis|jarvis)\b[\s,:]*(.*)/i);
        if (wakeMatch && event.results[event.results.length - 1].isFinal) {
          const cmd = (wakeMatch[1] || '').trim();
          finalTranscript = '';
          openHud();
          if (cmd.length >= 2) sendCommand(cmd);
          else {
            playFx('listen');
            speakText('Haan ji, main sun rahi hoon! Boliye kya karna hai?', 'warm');
          }
        }
        return;
      }

      const shown = (finalTranscript + interim).trim();
      if (shown) els.transcriptText.textContent = shown;
    };

    rec.onerror = (ev) => {
      if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') {
        state.wakeMode = false;
        els.wakeBtn.classList.remove('wake-on');
        if (bridge) bridge.toast('Microphone permission denied by browser.', false);
      }
      stopVoice();
    };

    rec.onend = () => {
      const captured = finalTranscript.trim();
      els.micBtn.classList.remove('recording');
      els.transcriptBar.classList.remove('active');
      state.listening = false;
      state.recognition = null;
      if (wakeOnly && state.wakeMode) {
        setTimeout(() => { if (state.wakeMode && !state.listening) startVoice({ wakeOnly: true }); }, 400);
        return;
      }
      if (!wakeOnly && captured) sendCommand(captured);
      else if (state.orbState === 'listening') setOrbState('idle');
    };

    try { rec.start(); } catch (_) { stopVoice(); }
  }

  function wireEvents() {
    els.orb.onclick = () => (state.open ? closeHud() : openHud());
    els.backdrop.onclick = closeHud;
    els.closeBtn.onclick = closeHud;
    if (els.railBtn) els.railBtn.onclick = () => {
      const bridge = getBridge();
      if (bridge && window.innerWidth <= 920) bridge.closeMobileRail();
      openHud();
    };

    els.fullScanBtn.onclick = runFullSweep;
    els.stopSpeakBtn.onclick = stopSpeaking;

    els.voiceBtn.onclick = () => {
      state.prefs.voiceReply = !state.prefs.voiceReply;
      savePrefs();
      els.voiceBtn.classList.toggle('active', state.prefs.voiceReply);
      els.voiceBtn.textContent = state.prefs.voiceReply ? '🔊' : '🔇';
      if (!state.prefs.voiceReply) stopSpeaking();
    };

    els.tuneBtn.onclick = () => {
      state.voicePanelOpen = !state.voicePanelOpen;
      els.voicePanel.classList.toggle('open', state.voicePanelOpen);
      els.tuneBtn.classList.toggle('active', state.voicePanelOpen);
      if (state.voicePanelOpen) populateVoiceDropdown();
    };

    els.engineSelect.onchange = () => {
      state.prefs.voiceEngine = els.engineSelect.value;
      savePrefs();
    };
    els.moodSelect.onchange = () => {
      state.prefs.voiceMood = els.moodSelect.value;
      savePrefs();
      if (state.prefs.voiceMood !== 'auto') applyEmotionTheme(state.prefs.voiceMood);
    };
    els.voiceSelect.onchange = () => {
      state.prefs.voiceName = els.voiceSelect.value;
      savePrefs();
    };
    els.speedRange.oninput = () => {
      state.prefs.speedMul = Number(els.speedRange.value || 1);
      els.speedVal.textContent = state.prefs.speedMul.toFixed(2) + 'x';
      savePrefs();
    };
    els.testVoiceBtn.onclick = () => {
      const mood = state.prefs.voiceMood === 'auto' ? 'warm' : state.prefs.voiceMood;
      const sample = mood === 'excited'
        ? 'Yay! Main aapki Jarvis hoon, aur sab kuch kitna amazing chal raha hai!'
        : mood === 'playful'
          ? 'Hehe hi! Main ready hoon — bolo aaj kya masti aur kaam karein?'
          : mood === 'concerned'
            ? 'Hey, tension mat lo. Main saari cheezein dhyan se check kar rahi hoon.'
            : 'Hey! Main aapki Jarvis hoon. Har message ke baad main aapko poori detail aur pyaari voice ke saath jawab doongi!';
      speakText(sample, mood, { force: true, lang: 'hi' });
    };

    els.sfxBtn.onclick = () => {
      state.prefs.sfx = !state.prefs.sfx;
      savePrefs();
      els.sfxBtn.classList.toggle('active', state.prefs.sfx);
    };

    els.wakeBtn.onclick = () => {
      state.wakeMode = !state.wakeMode;
      els.wakeBtn.classList.toggle('wake-on', state.wakeMode);
      const bridge = getBridge();
      if (state.wakeMode) {
        if (bridge) bridge.toast('Wake word enabled — say "Hey Jarvis"');
        startVoice({ wakeOnly: true });
      } else {
        stopVoice();
        if (bridge) bridge.toast('Wake word disabled');
      }
      setOrbState('idle');
    };

    els.langSelect.onchange = () => {
      state.prefs.lang = els.langSelect.value;
      savePrefs();
    };

    els.clearBtn.onclick = () => {
      state.history = [];
      saveHistory();
      renderFeed();
      stopSpeaking();
      syncRailBadge('READY');
    };

    els.micBtn.onclick = () => {
      if (state.listening && !state.wakeMode) stopVoice();
      else startVoice({ wakeOnly: false });
    };

    els.form.onsubmit = (e) => {
      e.preventDefault();
      sendCommand(els.input.value);
    };

    els.input.addEventListener('input', () => {
      els.input.style.height = 'auto';
      els.input.style.height = Math.min(110, els.input.scrollHeight) + 'px';
    });
    els.input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        sendCommand(els.input.value);
      }
    });

    // Delegated clicks for quick chips, next-step chips, replay buttons, nav & confirm cards
    els.drawer.addEventListener('click', (e) => {
      const cmdBtn = e.target.closest('[data-jv-cmd]');
      if (cmdBtn) {
        sendCommand(cmdBtn.dataset.jvCmd);
        return;
      }
      const replayBtn = e.target.closest('[data-jv-replay-idx]');
      if (replayBtn) {
        const idx = Number(replayBtn.dataset.jvReplayIdx);
        if (state.playingMsgIdx === idx) {
          stopSpeaking();
        } else {
          const msg = state.history[idx];
          if (msg && msg.speechText) {
            speakText(msg.speechText, msg.emotion || 'warm', { force: true, lang: msg.speechLang, msgIdx: idx });
          }
        }
        return;
      }
      const navBtn = e.target.closest('[data-jv-nav]');
      if (navBtn) {
        const bridge = getBridge();
        if (bridge) bridge.switchView(navBtn.dataset.jvNav);
        return;
      }
      const confirmBtn = e.target.closest('[data-jv-do-confirm]');
      if (confirmBtn) {
        const card = confirmBtn.closest('[data-jv-confirm-id]');
        if (!card) return;
        if (confirmBtn.dataset.jvDoConfirm === 'no') {
          card.innerHTML = `<div style="font-size:11.5px; color:#94a3b8;">Action dismissed.</div>`;
          return;
        }
        let payload = {};
        try { payload = JSON.parse(card.dataset.jvPayload || '{}'); } catch (_) {}
        runConfirmedAction(card, card.dataset.jvKind, payload);
      }
    });

    document.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'j') {
        e.preventDefault();
        if (state.open) closeHud(); else openHud();
      } else if (e.altKey && e.key.toLowerCase() === 'j') {
        e.preventDefault();
        if (state.open) closeHud(); else openHud();
      } else if (e.key === 'Escape' && state.open) {
        closeHud();
      }
    });

    const lockEl = document.getElementById('desk-lock-overlay');
    if (lockEl && typeof MutationObserver === 'function') {
      new MutationObserver(() => {
        if (lockEl.classList.contains('open')) {
          stopVoice();
          stopSpeaking();
          state.wakeMode = false;
          if (els.wakeBtn) els.wakeBtn.classList.remove('wake-on');
          if (state.open) closeHud();
        }
      }).observe(lockEl, { attributes: true, attributeFilter: ['class'] });
    }
  }

  window.JARVIS = {
    open: openHud,
    close: closeHud,
    sweep: runFullSweep,
    execute: sendCommand,
    speak: (t, emo = 'warm') => speakText(t, emo, { force: true })
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', mountDom);
  } else {
    mountDom();
  }
})();
