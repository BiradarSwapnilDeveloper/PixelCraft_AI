/* ==========================================================
   J.A.R.V.I.S. MARK VII — Real-Time ChatGPT-Style Voice Core
   Zero-Delay Parallel TTS Queue + Full-Screen-Text Reader +
   Hands-Free Live Talk Orb + 100% Feminine Hinglish/English
   ========================================================== */
(function () {
  'use strict';

  const STORAGE_KEY = 'pc_cr_jarvis_history_v3';
  const PREFS_KEY = 'pc_cr_jarvis_prefs_v3';

  const EMOTION_UI = {
    warm: { label: 'Warm & Caring', emoji: '💗', color: '#ff7eb6', bg: 'rgba(255,126,182,0.14)', border: 'rgba(255,126,182,0.48)', rate: 1.0, pitch: 1.14 },
    excited: { label: 'Excited', emoji: '✨', color: '#fbbf24', bg: 'rgba(251,191,36,0.14)', border: 'rgba(251,191,36,0.48)', rate: 1.09, pitch: 1.2 },
    proud: { label: 'Proud & Happy', emoji: '🌟', color: '#34d399', bg: 'rgba(52,211,153,0.14)', border: 'rgba(52,211,153,0.46)', rate: 1.03, pitch: 1.16 },
    playful: { label: 'Playful', emoji: '😊', color: '#c084fc', bg: 'rgba(192,132,252,0.14)', border: 'rgba(192,132,252,0.48)', rate: 1.06, pitch: 1.18 },
    concerned: { label: 'Concerned', emoji: '😟', color: '#fb923c', bg: 'rgba(251,146,60,0.14)', border: 'rgba(251,146,60,0.48)', rate: 0.96, pitch: 1.06 },
    alert: { label: 'Urgent Alert', emoji: '🚨', color: '#f87171', bg: 'rgba(248,113,113,0.16)', border: 'rgba(248,113,113,0.52)', rate: 1.1, pitch: 1.1 },
    calm: { label: 'Calm & Soft', emoji: '🌙', color: '#00f2fe', bg: 'rgba(0,242,254,0.12)', border: 'rgba(0,242,254,0.42)', rate: 0.98, pitch: 1.1 }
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
    liveTalkMode: false,
    liveMicMuted: false,
    micStream: null,
    meterRaf: null,
    silenceTimer: null,
    voicePanelOpen: false,
    activeAudio: null,
    speakSessionId: 0,
    playingMsgIdx: -1,
    speakingActive: false,
    lastUserTranscript: '',
    lastAiLine: '',
    prefs: {
      voiceReply: true,
      voiceEngine: 'auto', // auto | browser | cloud
      voiceMood: 'auto',
      readMode: 'full',    // full (reads EVERYTHING on screen!) | summary
      voiceName: '',
      speedMul: 1.06,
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

  function toFullSpeakableText(raw) {
    return String(raw || '')
      .replace(/\[EMOTION:[a-z]+\]/gi, '')
      .replace(/```(?:[a-zA-Z0-9_-]+)?\n([\s\S]*?)```/g, ' Details screen par display hain. ')
      .replace(/`([^`\n]+)`/g, '$1')
      .replace(/\*\*([^*]+)\*\*/g, '$1')
      .replace(/\*([^*\n]+)\*/g, '$1')
      .replace(/https?:\/\/[^\s)]+/g, ' link ')
      .replace(/\|/g, ', ')
      .replace(/#{1,6}\s*/g, '')
      .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/gu, '')
      .replace(/(\d+)\s*\/\s*(\d+)/g, '$1 out of $2')
      .replace(/[•\-–—]+/g, ', ')
      .replace(/\s*\n+\s*/g, '. ')
      .replace(/\.\s*\./g, '.')
      .replace(/,\s*\./g, '.')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 4500);
  }

  function splitIntoSpeechChunks(rawText, maxLen = 165) {
    const cleaned = toFullSpeakableText(rawText);
    if (!cleaned) return [];
    const sentences = cleaned
      .split(/(?<=[.!?।])\s+/)
      .map(s => s.trim())
      .filter(Boolean);

    const chunks = [];
    let current = '';
    for (const s of sentences) {
      if (s.length <= maxLen) {
        if (!current) {
          current = s;
        } else if ((current + ' ' + s).length <= maxLen) {
          current += ' ' + s;
        } else {
          chunks.push(current);
          current = s;
        }
      } else {
        if (current) { chunks.push(current); current = ''; }
        const parts = s.split(/(?<=[,;:])\s+/);
        let sub = '';
        for (const p of parts) {
          if (!sub) sub = p;
          else if ((sub + ' ' + p).length <= maxLen) sub += ' ' + p;
          else { chunks.push(sub.slice(0, maxLen)); sub = p; }
        }
        if (sub) {
          for (let i = 0; i < sub.length; i += maxLen) {
            chunks.push(sub.slice(i, i + maxLen).trim());
          }
        }
      }
    }
    if (current) chunks.push(current);
    return chunks.filter(Boolean);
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
    const closeList = () => { if (listTag) { out.push(`</${listTag}>`); listTag = null; } };
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) { closeList(); out.push('<div style="height:5px;"></div>'); continue; }
      if (/^__JV_BLOCK_\d+__$/.test(trimmed)) { closeList(); out.push(trimmed); continue; }
      const hMatch = trimmed.match(/^#{2,4}\s+(.*)$/);
      if (hMatch) { closeList(); out.push(`<h4>${inline(hMatch[1])}</h4>`); continue; }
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

  // Subtle Web Audio chimes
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
      osc.connect(gain); gain.connect(audioCtx.destination);
      if (kind === 'open' || kind === 'listen') {
        osc.type = 'sine';
        osc.frequency.setValueAtTime(kind === 'open' ? 540 : 660, now);
        osc.frequency.exponentialRampToValueAtTime(kind === 'open' ? 920 : 880, now + 0.1);
        gain.gain.setValueAtTime(0.035, now);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.15);
        osc.start(now); osc.stop(now + 0.16);
      } else if (kind === 'done') {
        osc.type = 'sine';
        osc.frequency.setValueAtTime(700, now);
        osc.frequency.exponentialRampToValueAtTime(1040, now + 0.09);
        gain.gain.setValueAtTime(0.03, now);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.14);
        osc.start(now); osc.stop(now + 0.15);
      } else if (kind === 'alert') {
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(340, now);
        osc.frequency.linearRampToValueAtTime(240, now + 0.16);
        gain.gain.setValueAtTime(0.035, now);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.22);
        osc.start(now); osc.stop(now + 0.23);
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

  // --- Female Voice Ranking ---
  function rankFemaleVoice(v, targetLang = 'hi') {
    const name = String(v.name || '');
    const lang = String(v.lang || '');
    if (MALE_VOICE_HINTS.test(name) && !FEMALE_VOICE_HINTS.test(name)) return -60;
    let score = 0;
    if (FEMALE_VOICE_HINTS.test(name)) score += 32;
    if (/natural|neural|online/i.test(name)) score += 50;
    if (/swara|neerja|kavya|heera|kalpana/i.test(name)) score += 55;
    if (/google\s*हिन्दी/i.test(name)) score += 45;
    if (targetLang === 'hi' && /hi[-_]?in/i.test(lang)) score += 28;
    if (/en[-_]?in/i.test(lang)) score += 22;
    if (/en[-_]?(gb|us)/i.test(lang)) score += 10;
    if (/zira/i.test(name)) score += 14;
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

  function hasFastNeuralFemaleBrowserVoice(targetLang = 'hi') {
    const v = pickBestFemaleVoice(targetLang);
    return Boolean(v && /natural|neural|online|swara|neerja|kavya|google\s*हिन्दी/i.test(v.name) && !MALE_VOICE_HINTS.test(v.name));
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
    if (/\b(aap|aapka|main|mera|hoon|hai|hain|karo|batao|dikhao|bilkul|bahut|thoda|achha|accha|nahi|haan|yaar|sab|poora|abhi|shukriya|khush|mast|kya|kaise|kaisa|kitne|koi|lekin|aur|bhi|mein|rahi|karti|samajh|rakh)\b/i.test(text)) {
      return 'hi';
    }
    return state.prefs.lang === 'hi-IN' ? 'hi' : 'en';
  }

  function syncSpeakingUi(active, caption = '', msgIdx = -1) {
    state.speakingActive = active;
    state.playingMsgIdx = active ? msgIdx : -1;
    if (els.speakingBar) {
      els.speakingBar.classList.toggle('active', active);
      if (els.speakingText) els.speakingText.textContent = caption || 'Bol rahi hoon...';
    }
    if (active && caption) {
      state.lastAiLine = caption;
      syncLiveOverlayUi();
    }
    document.querySelectorAll('.jv-replay-btn').forEach(btn => {
      const idx = Number(btn.dataset.jvReplayIdx);
      const playingThis = active && idx === msgIdx;
      btn.classList.toggle('is-playing', playingThis);
      btn.textContent = playingThis ? '⏹ Stop' : '🔊 Replay Full';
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
    syncLiveOverlayUi();
  }

  // --- ZERO-DELAY Parallel-Prefetch Cloud MP3 Streaming Queue ---
  const clientTtsCache = new Map();
  async function fetchCloudChunk(chunkText, lang, emotionKey) {
    const cacheKey = `${lang}:${emotionKey}:${chunkText}`;
    if (clientTtsCache.has(cacheKey)) return clientTtsCache.get(cacheKey);
    const bridge = getBridge();
    const res = await fetch('/api/admin/jarvis/tts', {
      method: 'POST',
      headers: bridge ? bridge.csrfHeaders() : { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: chunkText, lang, emotion: emotionKey, single: true })
    });
    if (!res.ok) throw new Error('TTS HTTP ' + res.status);
    const data = await res.json();
    const b64 = data.base64 || (data.segments && data.segments[0]) || '';
    if (!b64) throw new Error('Empty audio');
    const item = { base64: b64, playbackRate: Number(data.playbackRate || 1.0) };
    if (clientTtsCache.size > 60) {
      const first = clientTtsCache.keys().next().value;
      clientTtsCache.delete(first);
    }
    clientTtsCache.set(cacheKey, item);
    return item;
  }

  async function speakViaCloudStream(chunks, lang, emotionKey, sid, msgIdx) {
    const meta = EMOTION_UI[emotionKey] || EMOTION_UI.warm;
    const total = chunks.length;
    const pending = new Map();
    const prefetch = (i) => {
      if (i < total && !pending.has(i)) {
        pending.set(i, fetchCloudChunk(chunks[i], lang, emotionKey).catch(() => null));
      }
    };

    // Start prefetching first 3 chunks IMMEDIATELY in parallel!
    prefetch(0);
    prefetch(1);
    prefetch(2);

    for (let i = 0; i < total; i++) {
      if (sid !== state.speakSessionId) return;
      prefetch(i + 2);
      const item = await pending.get(i);
      pending.delete(i);
      if (sid !== state.speakSessionId) return;
      if (!item || !item.base64) continue;

      await new Promise((resolve) => {
        const audio = new Audio(`data:audio/mpeg;base64,${item.base64}`);
        const rate = Math.max(0.85, Math.min(1.42, item.playbackRate * Number(state.prefs.speedMul || 1.0)));
        audio.playbackRate = rate;
        if ('preservesPitch' in audio) audio.preservesPitch = true;
        state.activeAudio = audio;
        setOrbState('speaking');
        syncSpeakingUi(true, `${meta.emoji} [${i + 1}/${total}] ${chunks[i]}`, msgIdx);
        audio.onended = () => { state.activeAudio = null; resolve(); };
        audio.onerror = () => { state.activeAudio = null; resolve(); };
        audio.play().catch(() => { state.activeAudio = null; resolve(); });
      });
    }
  }

  // --- ZERO-DELAY Browser Neural Female Voice (Full Text, Keepalive Safe) ---
  async function speakViaBrowser(chunks, lang, emotionKey, sid, msgIdx) {
    if (!window.speechSynthesis) return;
    const meta = EMOTION_UI[emotionKey] || EMOTION_UI.warm;
    const voice = pickBestFemaleVoice(lang);
    const total = chunks.length;
    const baseRate = meta.rate * Number(state.prefs.speedMul || 1.0);

    setOrbState('speaking');
    for (let i = 0; i < total; i++) {
      if (sid !== state.speakSessionId) return;
      const chunk = chunks[i];
      const isExclaim = /[!✨]/.test(chunk);
      const isQuestion = /\?/.test(chunk);
      await new Promise((resolve) => {
        const utter = new SpeechSynthesisUtterance(chunk);
        utter.lang = voice ? voice.lang : (lang === 'hi' ? 'hi-IN' : 'en-IN');
        if (voice) utter.voice = voice;
        utter.pitch = Math.max(0.88, Math.min(1.42, meta.pitch + (isExclaim ? 0.05 : 0) + (isQuestion ? 0.04 : 0)));
        utter.rate = Math.max(0.8, Math.min(1.42, baseRate + (isExclaim ? 0.03 : 0)));
        syncSpeakingUi(true, `${meta.emoji} [${i + 1}/${total}] ${chunk}`, msgIdx);
        let settled = false;
        const done = () => { if (!settled) { settled = true; resolve(); } };
        utter.onend = done;
        utter.onerror = done;
        // Safety timeout in case Chromium drops onend event
        setTimeout(done, Math.max(9000, chunk.length * 140));
        window.speechSynthesis.speak(utter);
      });
    }
  }

  async function speakText(rawText, emotionKey = 'warm', opts = {}) {
    if (!opts.force && !state.prefs.voiceReply) return;
    const sourceText = (state.prefs.readMode === 'full' && opts.fullText) ? opts.fullText : rawText;
    const chunks = splitIntoSpeechChunks(sourceText, 165);
    if (!chunks.length) return;

    stopSpeaking();
    const sid = state.speakSessionId;
    const msgIdx = typeof opts.msgIdx === 'number' ? opts.msgIdx : -1;
    const effectiveEmo = (state.prefs.voiceMood && state.prefs.voiceMood !== 'auto')
      ? state.prefs.voiceMood
      : (emotionKey || state.currentEmotion || 'warm');
    const lang = opts.lang || detectLangForSpeech(chunks[0]);

    // In Live Talk Mode, pause mic while she speaks to prevent speaker echo loop!
    if (state.liveTalkMode && state.listening) {
      pauseRecognitionOnly();
    }

    applyEmotionTheme(effectiveEmo);
    syncLiveOverlayUi();

    try {
      if (state.prefs.voiceEngine === 'cloud') {
        await speakViaCloudStream(chunks, lang, effectiveEmo, sid, msgIdx);
      } else if (state.prefs.voiceEngine === 'browser') {
        await speakViaBrowser(chunks, lang, effectiveEmo, sid, msgIdx);
      } else {
        // AUTO: Instant Edge/Chrome Natural female voice (~100ms!) else parallel-prefetched Cloud MP3!
        if (hasFastNeuralFemaleBrowserVoice(lang)) {
          await speakViaBrowser(chunks, lang, effectiveEmo, sid, msgIdx);
        } else {
          try {
            await speakViaCloudStream(chunks, lang, effectiveEmo, sid, msgIdx);
          } catch (_) {
            await speakViaBrowser(chunks, lang, effectiveEmo, sid, msgIdx);
          }
        }
      }
    } finally {
      if (sid === state.speakSessionId) {
        syncSpeakingUi(false, '', -1);
        if (state.orbState === 'speaking') setOrbState('idle');
        syncLiveOverlayUi();
        // Auto-resume listening immediately in ChatGPT Live Talk Mode!
        if (state.liveTalkMode && !state.liveMicMuted && !state.busy) {
          setTimeout(() => {
            if (state.liveTalkMode && !state.liveMicMuted && !state.busy && !state.speakingActive) {
              startListeningEngine();
            }
          }, 160);
        }
      }
    }
  }

  // --- Mount DOM (Chat Drawer + ChatGPT-Style Live Voice Overlay) ---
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
              <span id="jv-status-text">Ready — instant girl voice ON</span>
            </div>
          </div>
        </div>
        <div class="jv-controls">
          <button type="button" class="jv-ctrl-btn ${state.prefs.voiceReply ? 'active' : ''}" id="jv-voice-btn" title="Auto Voice Reply ON/OFF">${state.prefs.voiceReply ? '🔊' : '🔇'}</button>
          <button type="button" class="jv-ctrl-btn" id="jv-tune-btn" title="Voice & Speed Settings">🎚️</button>
          <button type="button" class="jv-ctrl-btn ${state.prefs.sfx ? 'active' : ''}" id="jv-sfx-btn" title="Toggle HUD Sound FX">♪</button>
          <button type="button" class="jv-ctrl-btn" id="jv-clear-btn" title="Clear Console">⌫</button>
          <button type="button" class="jv-ctrl-btn" id="jv-close-btn" title="Close (Esc)">✕</button>
        </div>
      </header>

      <div class="jv-voice-panel" id="jv-voice-panel">
        <div class="jv-vp-grid">
          <div class="jv-vp-field">
            <label for="jv-engine-select">Voice Engine (Speed)</label>
            <select id="jv-engine-select" class="jv-vp-select">
              <option value="auto">Auto Fastest Girl Voice</option>
              <option value="browser">Instant Browser Neural (~0.1s)</option>
              <option value="cloud">Cloud Girl MP3 (HI/EN Stream)</option>
            </select>
          </div>
          <div class="jv-vp-field">
            <label for="jv-readmode-select">Reading Mode</label>
            <select id="jv-readmode-select" class="jv-vp-select">
              <option value="full">Read ALL Screen Text (Full)</option>
              <option value="summary">Short Quick Summary</option>
            </select>
          </div>
        </div>
        <div class="jv-vp-grid">
          <div class="jv-vp-field">
            <label for="jv-mood-select">Emotional Tone</label>
            <select id="jv-mood-select" class="jv-vp-select">
              <option value="auto">Auto Emotion (Smart)</option>
              <option value="warm">💗 Warm &amp; Caring</option>
              <option value="excited">✨ Excited</option>
              <option value="proud">🌟 Proud &amp; Happy</option>
              <option value="playful">😊 Playful</option>
              <option value="calm">🌙 Calm &amp; Soft</option>
              <option value="concerned">😟 Concerned</option>
            </select>
          </div>
          <div class="jv-vp-field">
            <label for="jv-speed-range">Voice Speed (<span id="jv-speed-val">${state.prefs.speedMul.toFixed(2)}x</span>)</label>
            <input type="range" id="jv-speed-range" min="0.88" max="1.32" step="0.02" value="${state.prefs.speedMul}">
          </div>
        </div>
        <div class="jv-vp-field">
          <label for="jv-voice-select">Browser Female Voice</label>
          <select id="jv-voice-select" class="jv-vp-select"><option value="">Auto Best Girl Voice</option></select>
        </div>
        <div style="display:flex; justify-content:flex-end;">
          <button type="button" class="jv-jump-btn" id="jv-test-voice-btn">▶ Test Girl Voice</button>
        </div>
      </div>

      <div class="jv-quickbar">
        <div class="jv-quickbar-top">
          <button type="button" class="jv-scan-btn" id="jv-full-scan-btn">⚡ Full Room Sweep</button>
          <button type="button" class="jv-livetalk-btn" id="jv-livetalk-btn" title="Open ChatGPT-Style Hands-Free Live Voice Mode">🎙️ Live Talk</button>
          <select class="jv-lang-select" id="jv-lang-select" title="Voice Input Language">
            <option value="en-IN">EN/HI</option>
            <option value="hi-IN">Hindi</option>
            <option value="en-US">EN-US</option>
            <option value="en-GB">EN-UK</option>
          </select>
        </div>
        <div class="jv-chips-row">
          <button type="button" class="jv-chip" data-jv-cmd="Poora control room scan karo">🔍 Room Check</button>
          <button type="button" class="jv-chip" data-jv-cmd="Kaise ho?">💗 Kaise Ho?</button>
          <button type="button" class="jv-chip" data-jv-cmd="Who is live right now?">🟢 Live Visitors</button>
          <button type="button" class="jv-chip" data-jv-cmd="Run engine diagnostics">⚙️ Diagnostics</button>
          <button type="button" class="jv-chip" data-jv-cmd="Check security vault and lockouts">🔐 Security</button>
          <button type="button" class="jv-chip" data-jv-cmd="Show contact inquiries">📬 Inquiries</button>
          <button type="button" class="jv-chip" data-jv-cmd="Ek joke sunao">😊 Joke Sunao</button>
          <button type="button" class="jv-chip" data-jv-cmd="Open 3D Live Earth">🌍 3D Earth</button>
          <button type="button" class="jv-chip" data-jv-cmd="Open Email Studio">✉️ Email Studio</button>
        </div>
      </div>

      <div class="jv-feed" id="jv-feed"></div>

      <div class="jv-speaking-bar" id="jv-speaking-bar">
        <span class="jv-wave"><span></span><span></span><span></span><span></span><span></span></span>
        <span class="jv-speaking-text" id="jv-speaking-text">Bol rahi hoon...</span>
        <button type="button" class="jv-ctrl-btn" id="jv-stop-speak-btn" style="padding:2px 7px; font-size:10px;">⏹ Stop</button>
      </div>

      <div class="jv-transcript-bar" id="jv-transcript-bar">
        <span class="jv-wave"><span></span><span></span><span></span><span></span><span></span></span>
        <span id="jv-transcript-text">Sun rahi hoon...</span>
      </div>

      <form class="jv-composer" id="jv-form">
        <button type="button" class="jv-mic-btn" id="jv-mic-btn" title="Hold-free Voice Command (auto-sends on pause)">🎙️</button>
        <textarea class="jv-input" id="jv-input" rows="1" placeholder="Bolo ya type karo — poora text girl voice mein padhungi!"></textarea>
        <button type="submit" class="jv-send-btn" id="jv-send-btn" title="Transmit Command">➤</button>
      </form>

      <!-- CHATGPT-STYLE HANDS-FREE LIVE VOICE OVERLAY -->
      <div class="jv-voice-overlay" id="jv-voice-overlay" aria-hidden="true">
        <div class="jv-vo-top">
          <span class="jv-vo-pill" id="jv-vo-pill">● LIVE VOICE MODE</span>
          <button type="button" class="jv-ctrl-btn" id="jv-vo-chat-btn" title="Back to Chat Text">💬 Chat View</button>
        </div>
        <div class="jv-vo-center">
          <button type="button" class="jv-vo-orb-btn" id="jv-vo-orb-btn" data-mode="listening" title="Tap to Interrupt or Speak">
            <span class="jv-vo-orb-halo"></span>
            <span class="jv-vo-orb-core" id="jv-vo-orb-core"></span>
          </button>
          <div class="jv-vo-state" id="jv-vo-state">Sun rahi hoon... boliye!</div>
          <div class="jv-vo-hint" id="jv-vo-hint">Pause karte hi automatically send ho jayega • Orb tap karke interrupt karein</div>
          <div class="jv-vo-captions" id="jv-vo-captions">
            <div class="jv-vo-cap-user" id="jv-vo-cap-user">Aap: ...</div>
            <div class="jv-vo-cap-ai" id="jv-vo-cap-ai">J.A.R.V.I.S.: Main sun rahi hoon, boliye aaj kya check karun?</div>
          </div>
        </div>
        <div class="jv-vo-bar">
          <button type="button" class="jv-vo-action" id="jv-vo-mute-btn" title="Pause / Resume Mic">🎙️</button>
          <button type="button" class="jv-vo-action" id="jv-vo-stop-btn" title="Interrupt / Stop Speaking">⏹</button>
          <button type="button" class="jv-vo-action is-end" id="jv-vo-end-btn" title="End Live Voice Mode">✕</button>
        </div>
      </div>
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
      readModeSelect: document.getElementById('jv-readmode-select'),
      moodSelect: document.getElementById('jv-mood-select'),
      voiceSelect: document.getElementById('jv-voice-select'),
      speedRange: document.getElementById('jv-speed-range'),
      speedVal: document.getElementById('jv-speed-val'),
      testVoiceBtn: document.getElementById('jv-test-voice-btn'),
      sfxBtn: document.getElementById('jv-sfx-btn'),
      clearBtn: document.getElementById('jv-clear-btn'),
      closeBtn: document.getElementById('jv-close-btn'),
      fullScanBtn: document.getElementById('jv-full-scan-btn'),
      liveTalkBtn: document.getElementById('jv-livetalk-btn'),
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
      sendBtn: document.getElementById('jv-send-btn'),
      voiceOverlay: document.getElementById('jv-voice-overlay'),
      voPill: document.getElementById('jv-vo-pill'),
      voOrbBtn: document.getElementById('jv-vo-orb-btn'),
      voOrbCore: document.getElementById('jv-vo-orb-core'),
      voState: document.getElementById('jv-vo-state'),
      voHint: document.getElementById('jv-vo-hint'),
      voCapUser: document.getElementById('jv-vo-cap-user'),
      voCapAi: document.getElementById('jv-vo-cap-ai'),
      voChatBtn: document.getElementById('jv-vo-chat-btn'),
      voMuteBtn: document.getElementById('jv-vo-mute-btn'),
      voStopBtn: document.getElementById('jv-vo-stop-btn'),
      voEndBtn: document.getElementById('jv-vo-end-btn')
    };

    els.langSelect.value = state.prefs.lang || 'en-IN';
    els.engineSelect.value = state.prefs.voiceEngine || 'auto';
    els.readModeSelect.value = state.prefs.readMode || 'full';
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
        idle: 'Ready — instant full-read girl voice',
        listening: 'Sun rahi hoon... boliye!',
        thinking: 'Check kar rahi hoon...',
        speaking: 'Poora jawab padh rahi hoon...',
        alert: 'Attention chahiye — SITREP dekhein'
      };
      els.statusText.textContent = labelMap[next] || labelMap.idle;
    }
    syncLiveOverlayUi();
  }

  function syncLiveOverlayUi() {
    if (!els.voiceOverlay) return;
    if (els.voOrbBtn) {
      const mode = state.speakingActive ? 'speaking' : (state.busy ? 'thinking' : (state.listening ? 'listening' : 'idle'));
      els.voOrbBtn.dataset.mode = mode;
      if (els.voState) {
        if (state.liveMicMuted) els.voState.textContent = 'Mic paused hai — unmute karke boliye';
        else if (mode === 'speaking') els.voState.textContent = 'Bol rahi hoon...';
        else if (mode === 'thinking') els.voState.textContent = 'Soch rahi hoon & check kar rahi hoon...';
        else if (mode === 'listening') els.voState.textContent = 'Sun rahi hoon... boliye!';
        else els.voState.textContent = 'Tap orb to speak';
      }
      if (els.voHint) {
        els.voHint.textContent = mode === 'speaking'
          ? 'Beech mein rokne ke liye Orb par tap karein'
          : (state.liveMicMuted ? 'Mic resume karne ke liye neeche 🎙️ dabayein' : 'Bolna band karte hi automatically send ho jayega');
      }
    }
    if (els.voCapUser && state.lastUserTranscript) {
      els.voCapUser.textContent = `Aap: ${state.lastUserTranscript}`;
    }
    if (els.voCapAi && state.lastAiLine) {
      els.voCapAi.textContent = `J.A.R.V.I.S.: ${state.lastAiLine}`;
    }
    if (els.voMuteBtn) {
      els.voMuteBtn.classList.toggle('is-muted', state.liveMicMuted);
      els.voMuteBtn.textContent = state.liveMicMuted ? '🔇' : '🎙️';
    }
    if (els.liveTalkBtn) els.liveTalkBtn.classList.toggle('is-active', state.liveTalkMode);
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
        els.corePill.textContent = data.neuralCore === 'gemini' ? 'GEMINI LIVE' : 'VOICE READY';
        els.corePill.className = 'jv-pill ' + (data.neuralCore === 'gemini' ? 'ok' : 'info');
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
    if (!state.liveTalkMode) setTimeout(() => { try { els.input.focus(); } catch (_) {} }, 180);
  }

  function closeHud() {
    endLiveTalkMode();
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
              <span class="jv-emo-pill">💗 Ready to Talk</span>
              <span class="mono" style="font-size:9.5px; color:#94a3b8;">Full-Read Voice ON</span>
            </div>
            <h4>Hey! Main Aapki J.A.R.V.I.S. Hoon ✨</h4>
            <div>Ab <strong>bilkul ChatGPT Voice Mode</strong> ki tarah baat kar sakte hain! <strong>🎙️ Live Talk</strong> dabaiye aur bina koi button dabaye naturally bolte jaiye — main har reply ka <strong>poora screen text</strong> turant padhungi!</div>
          </div>
          <div class="jv-next-actions">
            <button type="button" class="jv-next-chip" id="jv-welcome-live-btn">🎙️ Start Live Talk</button>
            <button type="button" class="jv-next-chip" data-jv-cmd="Poora control room scan karo">⚡ Full Scan</button>
            <button type="button" class="jv-next-chip" data-jv-cmd="Kaise ho?">💗 Kaise Ho?</button>
          </div>
        </div>`;
      const wl = document.getElementById('jv-welcome-live-btn');
      if (wl) wl.onclick = startLiveTalkMode;
      return;
    }

    els.feed.innerHTML = state.history.map((m, idx) => {
      if (m.role === 'user') return `<div class="jv-msg user"><div class="jv-bubble">${esc(m.text)}</div></div>`;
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
              <button type="button" class="jv-replay-btn ${isPlaying ? 'is-playing' : ''}" data-jv-replay-idx="${idx}">${isPlaying ? '⏹ Stop' : '🔊 Replay Full'}</button>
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
      <span class="mono" style="font-size:11.5px;">Checking &amp; taiyaar kar rahi hoon...</span>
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
        } else if (act.type === 'OPEN_EARTH') bridge.openLiveEarth();
        else if (act.type === 'OPEN_EMAIL') bridge.openEmailComposer({ to: act.to || '', name: act.name || '', customSubject: act.subject || '', preset: act.preset || 'welcome' });
        else if (act.type === 'OPEN_DOSSIER') {
          const uid = act.userId || (act.email ? bridge.findUserIdByEmail(act.email) : '');
          if (uid) await bridge.openUserDossier(uid);
        } else if (act.type === 'SYNC_CONFIG' && act.config) bridge.syncConfig(act.config);
        else if (act.type === 'SYNC_LOGIN_WALL') bridge.syncLoginWall(act.enabled);
        else if (act.type === 'LOCK_DESK') { closeHud(); await bridge.lockDeskNow('jarvis'); }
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
        await bridge.apiJson('/api/admin/settings', { method: 'POST', headers: bridge.csrfHeaders(), body: JSON.stringify({ requireLoginForTools: Boolean(payload.requireLoginForTools) }) });
        bridge.syncLoginWall(Boolean(payload.requireLoginForTools));
        bridge.toast(`Global Login Wall set to ${payload.requireLoginForTools ? 'ON' : 'OFF'}`);
        speakText(`Done! Global Login Wall ab ${payload.requireLoginForTools ? 'on' : 'off'} kar diya gaya hai.`, 'proud', { force: true });
      } else if (kind === 'PANIC_FREEZE') {
        await bridge.apiJson('/api/admin/security/panic-freeze', { method: 'POST', headers: bridge.csrfHeaders(), body: JSON.stringify(payload) });
        bridge.toast(payload.freeze ? 'Panic Freeze ENGAGED' : 'Panic Freeze LIFTED');
        speakText(payload.freeze ? 'Panic Freeze activate kar diya gaya hai!' : 'Panic Freeze hata diya gaya hai!', payload.freeze ? 'alert' : 'proud', { force: true });
      } else if (kind === 'REVOKE_OTHER_SESSIONS') {
        await bridge.apiJson('/api/admin/security/sessions/revoke-others', { method: 'POST', headers: bridge.csrfHeaders(), body: JSON.stringify({}) });
        bridge.toast('All other admin sessions revoked');
        speakText('Doosre sabhi admin sessions sign out kar diye gaye hain!', 'proud', { force: true });
      }
      cardEl.innerHTML = `<div style="font-size:12px; color:#34d399;">✓ Authorized and executed!</div>`;
      playFx('done');
    } catch (err) {
      if (yesBtn) { yesBtn.disabled = false; yesBtn.textContent = 'Retry'; }
      bridge.toast(err.message || 'Authorization cancelled', false);
    }
  }

  function formatNowIst() {
    try { return new Date().toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit' }); }
    catch (_) { return ''; }
  }

  async function apiPost(url, body) {
    const bridge = getBridge();
    if (bridge && typeof bridge.apiJson === 'function') {
      return bridge.apiJson(url, { method: 'POST', headers: bridge.csrfHeaders(), body: JSON.stringify(body || {}) });
    }
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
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

    state.lastUserTranscript = 'Full Room Sweep';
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
        speechText: data.reply || data.speechText,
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
      state.busy = false;
      els.fullScanBtn.disabled = false;
      els.sendBtn.disabled = false;
      // Read the ENTIRE text shown on screen without skipping anything!
      speakText(msgObj.text, msgObj.emotion, { fullText: msgObj.text, lang: msgObj.speechLang, msgIdx });
    } catch (err) {
      removeThinkingBubble();
      state.history.push({ role: 'assistant', text: `Sweep error: ${err.message}`, emotion: 'concerned', steps: [], modelUsed: 'error', time: formatNowIst() });
      renderFeed();
      state.busy = false;
      els.fullScanBtn.disabled = false;
      els.sendBtn.disabled = false;
      setOrbState('alert');
      playFx('alert');
    }
  }

  async function sendCommand(rawText) {
    const text = String(rawText || '').trim();
    if (!text || state.busy) return;
    if (!state.open) openHud();

    // Stop current voice if user sends a new command
    stopSpeaking();
    state.busy = true;
    els.sendBtn.disabled = true;
    els.fullScanBtn.disabled = true;
    els.input.value = '';
    els.input.style.height = 'auto';
    state.lastUserTranscript = text;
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
        speechText: data.reply || data.speechText,
        speechLang: data.speechLang || detectLangForSpeech(data.reply || ''),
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
      if (data.report && data.report.type === 'sweep' && data.report.data) syncRailBadge(data.report.data.overallStatus);
      applyEmotionTheme(msgObj.emotion);
      await applyClientActions(data.clientActions);
      playFx(msgObj.emotion === 'alert' ? 'alert' : 'done');

      state.busy = false;
      els.sendBtn.disabled = false;
      els.fullScanBtn.disabled = false;
      // Read the ENTIRE text shown on screen immediately!
      speakText(msgObj.text, msgObj.emotion, { fullText: msgObj.text, lang: msgObj.speechLang, msgIdx, force: state.liveTalkMode });
      return data;
    } catch (err) {
      removeThinkingBubble();
      state.history.push({
        role: 'assistant',
        text: `Command error: ${err.message}`,
        emotion: 'concerned',
        steps: [],
        modelUsed: 'error',
        time: formatNowIst()
      });
      renderFeed();
      state.busy = false;
      els.sendBtn.disabled = false;
      els.fullScanBtn.disabled = false;
      setOrbState('alert');
      playFx('alert');
    }
  }

  // --- Rock-Solid ChatGPT-Style Speech Recognition + Live Volume Meter ---
  function getSpeechRecognitionCtor() {
    return window.SpeechRecognition || window.webkitSpeechRecognition || null;
  }

  function clearSilenceTimer() {
    if (state.silenceTimer) { clearTimeout(state.silenceTimer); state.silenceTimer = null; }
  }

  function stopMicMeter() {
    if (state.meterRaf) { cancelAnimationFrame(state.meterRaf); state.meterRaf = null; }
    if (state.micStream) {
      try { state.micStream.getTracks().forEach(t => t.stop()); } catch (_) {}
      state.micStream = null;
    }
    if (els.voOrbBtn) els.voOrbBtn.style.setProperty('--vo-scale', '1');
  }

  async function startMicMeter() {
    if (state.micStream || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      state.micStream = stream;
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      const ctx = new Ctx();
      const src = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      src.connect(analyser);
      const buf = new Uint8Array(analyser.frequencyBinCount);
      const tick = () => {
        if (!state.micStream || !state.liveTalkMode) return;
        analyser.getByteFrequencyData(buf);
        let sum = 0;
        for (let i = 0; i < buf.length; i++) sum += buf[i];
        const avg = sum / buf.length;
        const scale = state.listening ? Math.min(1.28, 1 + (avg / 180)) : 1;
        if (els.voOrbBtn) els.voOrbBtn.style.setProperty('--vo-scale', scale.toFixed(3));
        state.meterRaf = requestAnimationFrame(tick);
      };
      tick();
    } catch (_) {
      // SpeechRecognition itself will show clear permission error if blocked
    }
  }

  function pauseRecognitionOnly() {
    clearSilenceTimer();
    state.listening = false;
    if (state.recognition) {
      const r = state.recognition;
      state.recognition = null;
      r.onend = null;
      try { r.abort(); } catch (_) {}
    }
    if (els.micBtn) els.micBtn.classList.remove('recording');
    if (els.transcriptBar) els.transcriptBar.classList.remove('active');
  }

  function startListeningEngine() {
    const Ctor = getSpeechRecognitionCtor();
    const bridge = getBridge();
    if (!Ctor) {
      if (bridge) bridge.toast('Voice command ke liye Chrome ya Edge browser use karein.', false);
      if (els.voState) els.voState.textContent = 'Use Chrome / Edge for Voice Mode';
      return;
    }
    if (state.liveTalkMode && state.liveMicMuted) return;

    pauseRecognitionOnly();
    stopSpeaking();

    const rec = new Ctor();
    rec.lang = state.prefs.lang || 'en-IN';
    rec.interimResults = true;
    rec.continuous = true;
    rec.maxAlternatives = 1;
    state.recognition = rec;
    state.listening = true;

    let capturedText = '';
    let submitted = false;

    const commitCaptured = () => {
      clearSilenceTimer();
      const finalCmd = capturedText.trim();
      if (!finalCmd || submitted) return;
      submitted = true;
      capturedText = '';
      pauseRecognitionOnly();
      sendCommand(finalCmd);
    };

    rec.onstart = () => {
      if (els.micBtn) els.micBtn.classList.add('recording');
      if (!state.liveTalkMode && els.transcriptBar) {
        els.transcriptBar.classList.add('active');
        els.transcriptText.textContent = 'Sun rahi hoon... boliye (pause karte hi auto-send hoga)';
      }
      setOrbState('listening');
      playFx('listen');
    };

    rec.onresult = (event) => {
      let interim = '';
      let finalJoined = '';
      for (let i = 0; i < event.results.length; i++) {
        const res = event.results[i];
        const piece = res[0] ? res[0].transcript : '';
        if (res.isFinal) finalJoined += piece + ' ';
        else interim += piece;
      }
      capturedText = (finalJoined + interim).trim();
      if (capturedText) {
        state.lastUserTranscript = capturedText;
        if (els.transcriptText) els.transcriptText.textContent = capturedText;
        syncLiveOverlayUi();
        // Auto-send after 1.15s of natural silence (just like ChatGPT Voice!)
        clearSilenceTimer();
        state.silenceTimer = setTimeout(commitCaptured, 1150);
      }
    };

    rec.onerror = (ev) => {
      if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') {
        state.liveMicMuted = true;
        if (bridge) bridge.toast('Microphone blocked! URL bar ke lock icon se Mic allow karein.', false);
        if (els.voState) els.voState.textContent = 'Mic Blocked — URL bar mein allow karein';
        if (els.voHint) els.voHint.textContent = 'Chrome/Edge lock icon → Microphone → Allow';
        pauseRecognitionOnly();
        syncLiveOverlayUi();
        return;
      }
      if (ev.error === 'no-speech' || ev.error === 'aborted') return;
      if (ev.error === 'network' && bridge) {
        bridge.toast('Voice recognition network error — retrying...', false);
      }
    };

    rec.onend = () => {
      const hasPending = Boolean(capturedText.trim()) && !submitted;
      if (els.micBtn) els.micBtn.classList.remove('recording');
      if (els.transcriptBar) els.transcriptBar.classList.remove('active');
      state.listening = false;
      state.recognition = null;

      if (hasPending) {
        commitCaptured();
        return;
      }

      // Keep listening seamlessly in ChatGPT Live Talk Mode!
      if (state.liveTalkMode && !state.liveMicMuted && !state.busy && !state.speakingActive) {
        setTimeout(() => {
          if (state.liveTalkMode && !state.liveMicMuted && !state.busy && !state.speakingActive && !state.listening) {
            startListeningEngine();
          }
        }, 250);
      } else if (state.orbState === 'listening') {
        setOrbState('idle');
      }
    };

    try {
      rec.start();
    } catch (_) {
      pauseRecognitionOnly();
      if (bridge) bridge.toast('Mic start nahi ho saka — dubara click karein.', false);
    }
  }

  function startLiveTalkMode() {
    if (!state.open) openHud();
    state.liveTalkMode = true;
    state.liveMicMuted = false;
    els.voiceOverlay.classList.add('open');
    els.voiceOverlay.setAttribute('aria-hidden', 'false');
    syncLiveOverlayUi();
    startMicMeter();
    startListeningEngine();
  }

  function endLiveTalkMode() {
    state.liveTalkMode = false;
    state.liveMicMuted = false;
    pauseRecognitionOnly();
    stopMicMeter();
    if (els.voiceOverlay) {
      els.voiceOverlay.classList.remove('open');
      els.voiceOverlay.setAttribute('aria-hidden', 'true');
    }
    syncLiveOverlayUi();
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
    els.liveTalkBtn.onclick = () => (state.liveTalkMode ? endLiveTalkMode() : startLiveTalkMode());
    els.stopSpeakBtn.onclick = stopSpeaking;

    // Live Talk Overlay Controls
    els.voChatBtn.onclick = () => {
      els.voiceOverlay.classList.remove('open');
      els.voiceOverlay.setAttribute('aria-hidden', 'true');
      state.liveTalkMode = false;
      pauseRecognitionOnly();
      stopMicMeter();
      syncLiveOverlayUi();
    };
    els.voEndBtn.onclick = () => { stopSpeaking(); endLiveTalkMode(); };
    els.voStopBtn.onclick = () => {
      stopSpeaking();
      if (state.liveTalkMode && !state.liveMicMuted) startListeningEngine();
    };
    els.voMuteBtn.onclick = () => {
      state.liveMicMuted = !state.liveMicMuted;
      if (state.liveMicMuted) pauseRecognitionOnly();
      else startListeningEngine();
      syncLiveOverlayUi();
    };
    // Tap big orb to interrupt speech OR trigger mic immediately!
    els.voOrbBtn.onclick = () => {
      if (state.speakingActive) {
        stopSpeaking();
        state.liveMicMuted = false;
        startListeningEngine();
      } else if (!state.listening) {
        state.liveMicMuted = false;
        startListeningEngine();
      }
      syncLiveOverlayUi();
    };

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

    els.engineSelect.onchange = () => { state.prefs.voiceEngine = els.engineSelect.value; savePrefs(); };
    els.readModeSelect.onchange = () => { state.prefs.readMode = els.readModeSelect.value; savePrefs(); };
    els.moodSelect.onchange = () => {
      state.prefs.voiceMood = els.moodSelect.value;
      savePrefs();
      if (state.prefs.voiceMood !== 'auto') applyEmotionTheme(state.prefs.voiceMood);
    };
    els.voiceSelect.onchange = () => { state.prefs.voiceName = els.voiceSelect.value; savePrefs(); };
    els.speedRange.oninput = () => {
      state.prefs.speedMul = Number(els.speedRange.value || 1.06);
      els.speedVal.textContent = state.prefs.speedMul.toFixed(2) + 'x';
      savePrefs();
    };
    els.testVoiceBtn.onclick = () => {
      const mood = state.prefs.voiceMood === 'auto' ? 'warm' : state.prefs.voiceMood;
      speakText(
        'Hey! Main aapki Jarvis hoon. Ab main bilkul fast bolti hoon, screen ka poora text padh rahi hoon, aur aap Live Talk se mujhse ChatGPT ki tarah baat kar sakte hain!',
        mood,
        { force: true, lang: 'hi' }
      );
    };

    els.sfxBtn.onclick = () => {
      state.prefs.sfx = !state.prefs.sfx;
      savePrefs();
      els.sfxBtn.classList.toggle('active', state.prefs.sfx);
    };

    els.langSelect.onchange = () => { state.prefs.lang = els.langSelect.value; savePrefs(); };

    els.clearBtn.onclick = () => {
      state.history = [];
      saveHistory();
      renderFeed();
      stopSpeaking();
      syncRailBadge('READY');
    };

    els.micBtn.onclick = () => {
      if (state.listening) pauseRecognitionOnly();
      else startListeningEngine();
    };

    els.form.onsubmit = (e) => { e.preventDefault(); sendCommand(els.input.value); };
    els.input.addEventListener('input', () => {
      els.input.style.height = 'auto';
      els.input.style.height = Math.min(110, els.input.scrollHeight) + 'px';
    });
    els.input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendCommand(els.input.value); }
    });

    els.drawer.addEventListener('click', (e) => {
      const cmdBtn = e.target.closest('[data-jv-cmd]');
      if (cmdBtn) { sendCommand(cmdBtn.dataset.jvCmd); return; }
      const replayBtn = e.target.closest('[data-jv-replay-idx]');
      if (replayBtn) {
        const idx = Number(replayBtn.dataset.jvReplayIdx);
        if (state.playingMsgIdx === idx) stopSpeaking();
        else {
          const msg = state.history[idx];
          if (msg && msg.text) speakText(msg.text, msg.emotion || 'warm', { force: true, fullText: msg.text, lang: msg.speechLang, msgIdx: idx });
        }
        return;
      }
      const navBtn = e.target.closest('[data-jv-nav]');
      if (navBtn) { const bridge = getBridge(); if (bridge) bridge.switchView(navBtn.dataset.jvNav); return; }
      const confirmBtn = e.target.closest('[data-jv-do-confirm]');
      if (confirmBtn) {
        const card = confirmBtn.closest('[data-jv-confirm-id]');
        if (!card) return;
        if (confirmBtn.dataset.jvDoConfirm === 'no') { card.innerHTML = `<div style="font-size:11.5px; color:#94a3b8;">Action dismissed.</div>`; return; }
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
        if (state.liveTalkMode) endLiveTalkMode();
        else closeHud();
      }
    });

    const lockEl = document.getElementById('desk-lock-overlay');
    if (lockEl && typeof MutationObserver === 'function') {
      new MutationObserver(() => {
        if (lockEl.classList.contains('open')) {
          endLiveTalkMode();
          stopSpeaking();
          if (state.open) closeHud();
        }
      }).observe(lockEl, { attributes: true, attributeFilter: ['class'] });
    }
  }

  window.JARVIS = {
    open: openHud,
    close: closeHud,
    liveTalk: startLiveTalkMode,
    sweep: runFullSweep,
    execute: sendCommand,
    speak: (t, emo = 'warm') => speakText(t, emo, { force: true, fullText: t })
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mountDom);
  else mountDom();
})();
