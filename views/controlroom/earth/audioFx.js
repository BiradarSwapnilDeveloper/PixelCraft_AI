/**
 * Procedural Web Audio Sci-Fi Sound Engine (Zero external MP3 files!)
 * Muted by default to respect browser autoplay policies and quiet monitoring rooms.
 */
(function (root) {
  const STORAGE_KEY = 'pc_earth_audio_enabled';

  function createAudioFx() {
    let ctx = null;
    let enabled = false;
    try { enabled = localStorage.getItem(STORAGE_KEY) === '1'; } catch (_) {}

    function ensureContext() {
      if (!ctx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (AC) ctx = new AC();
      }
      if (ctx && ctx.state === 'suspended') {
        ctx.resume().catch(() => {});
      }
      return ctx;
    }

    function setEnabled(val) {
      enabled = Boolean(val);
      try { localStorage.setItem(STORAGE_KEY, enabled ? '1' : '0'); } catch (_) {}
      if (enabled) {
        ensureContext();
        playChime();
      }
      return enabled;
    }

    function playTone(freqStart, freqEnd, duration, volume, type = 'sine', delay = 0) {
      if (!enabled) return;
      const ac = ensureContext();
      if (!ac) return;
      const now = ac.currentTime + delay;
      const osc = ac.createOscillator();
      const gain = ac.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freqStart, now);
      if (freqEnd !== freqStart) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(40, freqEnd), now + duration);
      }
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(volume, now + Math.min(0.025, duration * 0.2));
      gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
      osc.connect(gain);
      gain.connect(ac.destination);
      osc.start(now);
      osc.stop(now + duration + 0.03);
    }

    function playSonarPing() {
      playTone(880, 1180, 0.24, 0.028, 'sine', 0);
      playTone(1760, 1760, 0.18, 0.01, 'sine', 0.05);
    }

    function playChime() {
      playTone(523.25, 523.25, 0.22, 0.026, 'sine', 0);
      playTone(783.99, 783.99, 0.34, 0.022, 'sine', 0.06);
    }

    function playWhoosh() {
      playTone(165, 68, 0.55, 0.022, 'triangle', 0);
    }

    function playThreatSiren() {
      playTone(460, 290, 0.18, 0.05, 'sawtooth', 0);
      playTone(560, 320, 0.22, 0.045, 'sawtooth', 0.21);
    }

    return {
      isEnabled: () => enabled,
      setEnabled,
      toggle: () => setEnabled(!enabled),
      playSonarPing,
      playChime,
      playWhoosh,
      playThreatSiren
    };
  }

  root.EarthAudioFx = { create: createAudioFx };
})(typeof window !== 'undefined' ? window : globalThis);
