const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const net = require('net');
const dns = require('dns');
const https = require('https');
const { spawn } = require('child_process');
const axios = require('axios');
const { GoogleGenAI } = require('@google/genai');

const geminiHttpClient = axios.create({
  httpsAgent: new https.Agent({ keepAlive: true, keepAliveMsecs: 30000, maxSockets: 24 })
});

let lastWarmupAt = 0;
async function warmupConnections() {
  const now = Date.now();
  if (now - lastWarmupAt < 30000) return;
  lastWarmupAt = now;
  resolveFfmpegBinary().catch(() => {});
  if (process.env.NODE_ENV === 'test') return;
  try {
    await geminiHttpClient.head(GEMINI_REST_BASE, {
      timeout: 2500,
      validateStatus: () => true
    });
  } catch (e) {}
}

try {
  if (typeof net.setDefaultAutoSelectFamily === 'function') {
    net.setDefaultAutoSelectFamily(false);
  }
  dns.setDefaultResultOrder('ipv4first');
} catch (e) {}

const MAX_MEDIA_SIZE_BYTES = 100 * 1024 * 1024; // 100 MB
const INLINE_FAST_PATH_BYTES = 10 * 1024 * 1024; // <= 10 MB uses direct REST inline data (0 Files API delay)
const GEMINI_REST_BASE = 'https://generativelanguage.googleapis.com/v1beta';

// Ordered from fastest / healthiest to reliable fallback (dynamically reordered by rolling latency)
const MULTIMODAL_MODEL_CANDIDATES = [
  { model: 'gemini-3.5-flash-lite', thinkingLevel: 'MINIMAL', maxOutputTokens: 12288 },
  { model: 'gemini-flash-lite-latest', thinkingLevel: 'MINIMAL', maxOutputTokens: 12288 },
  { model: 'gemini-2.5-flash', thinkingBudget: 0, maxOutputTokens: 12288 },
  { model: 'gemini-3.1-flash-lite-preview', thinkingLevel: 'MINIMAL', maxOutputTokens: 12288 },
  { model: 'gemini-3.5-flash', thinkingLevel: 'MINIMAL', maxOutputTokens: 16384 },
  { model: 'gemini-3.8-flash', thinkingLevel: 'MINIMAL', maxOutputTokens: 16384 }
];

const modelCooldownUntil = new Map();
const modelLatencyMs = new Map();

const AUDIO_EXT_MIME_MAP = {
  '.mp3': 'audio/mp3',
  '.wav': 'audio/wav',
  '.wave': 'audio/wav',
  '.m4a': 'audio/m4a',
  '.aac': 'audio/aac',
  '.ogg': 'audio/ogg',
  '.oga': 'audio/ogg',
  '.flac': 'audio/flac',
  '.opus': 'audio/opus',
  '.aiff': 'audio/aiff',
  '.aif': 'audio/aiff',
  '.weba': 'audio/webm'
};

const VIDEO_EXT_MIME_MAP = {
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/mov',
  '.avi': 'video/avi',
  '.mpeg': 'video/mpeg',
  '.mpg': 'video/mpg',
  '.flv': 'video/x-flv',
  '.wmv': 'video/wmv',
  '.3gp': 'video/3gpp',
  '.3gpp': 'video/3gpp',
  '.mkv': 'video/webm'
};

const MIME_ALIAS_MAP = {
  'audio/mpeg': 'audio/mp3',
  'audio/x-mpeg': 'audio/mp3',
  'audio/x-wav': 'audio/wav',
  'audio/vnd.wave': 'audio/wav',
  'audio/x-m4a': 'audio/m4a',
  'audio/mp4': 'audio/m4a',
  'audio/x-aac': 'audio/aac',
  'audio/x-flac': 'audio/flac',
  'audio/x-aiff': 'audio/aiff',
  'video/quicktime': 'video/mov',
  'video/x-msvideo': 'video/avi',
  'video/msvideo': 'video/avi',
  'video/x-ms-wmv': 'video/wmv',
  'video/x-matroska': 'video/webm',
  'video/mp4v-es': 'video/mp4'
};

const SUPPORTED_LANGUAGES = [
  'Original',
  'English',
  'Hindi',
  'Urdu',
  'Roman Urdu',
  'Spanish',
  'French',
  'German',
  'Arabic',
  'Japanese',
  'Korean',
  'Portuguese',
  'Chinese'
];

let cachedFfmpegBin = null; // string path | null
let cachedFfmpegRetryAfter = 0;
let pendingFfmpegResolve = null;

function runSpawnCapture(bin, args, timeoutMs = 120000) {
  return new Promise((resolve, reject) => {
    let proc;
    try {
      proc = spawn(bin, args, { windowsHide: true });
    } catch (err) {
      return reject(err);
    }
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      try { proc.kill('SIGKILL'); } catch (e) {}
      reject(new Error(`Command timed out after ${Math.round(timeoutMs / 1000)}s`));
    }, timeoutMs);

    if (proc.stdout) {
      proc.stdout.on('data', d => { if (stdout.length < 4000) stdout += d.toString(); });
    }
    if (proc.stderr) {
      proc.stderr.on('data', d => { if (stderr.length < 4000) stderr += d.toString(); });
    }
    proc.on('error', err => {
      clearTimeout(timer);
      reject(err);
    });
    proc.on('close', code => {
      clearTimeout(timer);
      if (code !== 0) {
        return reject(new Error(stderr.trim() || `Process exited with code ${code}`));
      }
      resolve({ stdout, stderr });
    });
  });
}

async function resolveFfmpegBinary() {
  if (cachedFfmpegBin) return cachedFfmpegBin;
  if (Date.now() < cachedFfmpegRetryAfter) return false;
  if (pendingFfmpegResolve) return pendingFfmpegResolve;

  pendingFfmpegResolve = (async () => {
    try {
      const candidates = [];
      if (process.env.FFMPEG_PATH) candidates.push(process.env.FFMPEG_PATH);
      candidates.push('ffmpeg');

      try {
        const ffmpegStatic = require('ffmpeg-static');
        if (ffmpegStatic) candidates.push(ffmpegStatic);
      } catch (e) {}

      // Fast Windows direct probe for Python imageio_ffmpeg binary (sub-millisecond)
      if (process.platform === 'win32') {
        const pyRoot = path.join(os.homedir(), 'AppData', 'Local', 'Programs', 'Python');
        try {
          if (fs.existsSync(pyRoot)) {
            for (const dir of fs.readdirSync(pyRoot)) {
              const binDir = path.join(pyRoot, dir, 'Lib', 'site-packages', 'imageio_ffmpeg', 'binaries');
              if (fs.existsSync(binDir)) {
                for (const exe of fs.readdirSync(binDir)) {
                  if (exe.endsWith('.exe') && exe.startsWith('ffmpeg')) {
                    candidates.push(path.join(binDir, exe));
                  }
                }
              }
            }
          }
        } catch (e) {}
      }

      for (const bin of candidates) {
        try {
          await runSpawnCapture(bin, ['-version'], 5000);
          cachedFfmpegBin = bin;
          return bin;
        } catch (e) {}
      }

      for (const pyBin of ['python', 'python3']) {
        try {
          const { stdout } = await runSpawnCapture(
            pyBin,
            ['-c', 'import imageio_ffmpeg; print(imageio_ffmpeg.get_ffmpeg_exe())'],
            12000
          );
          const found = stdout.trim().split(/\r?\n/).pop();
          if (found && fs.existsSync(found)) {
            await runSpawnCapture(found, ['-version'], 5000);
            cachedFfmpegBin = found;
            return found;
          }
        } catch (e) {}
      }

      cachedFfmpegRetryAfter = Date.now() + 20000;
      return false;
    } finally {
      pendingFfmpegResolve = null;
    }
  })();

  return pendingFfmpegResolve;
}

async function checkFfmpegAvailable() {
  return Boolean(await resolveFfmpegBinary());
}

function isSupportedMediaFile(mimetype, originalname) {
  const ext = path.extname(originalname || '').toLowerCase();
  if (AUDIO_EXT_MIME_MAP[ext] || VIDEO_EXT_MIME_MAP[ext]) {
    return true;
  }
  const lowerMime = String(mimetype || '').toLowerCase().split(';')[0].trim();
  return lowerMime.startsWith('audio/') || lowerMime.startsWith('video/');
}

function normalizeMediaMimeType(mimetype, originalname) {
  const ext = path.extname(originalname || '').toLowerCase();
  const rawMime = String(mimetype || '').toLowerCase().split(';')[0].trim();

  if (ext === '.webm') {
    if (rawMime.startsWith('audio/')) return { mimeType: 'audio/webm', mediaKind: 'audio' };
    return { mimeType: 'video/webm', mediaKind: 'video' };
  }

  if (AUDIO_EXT_MIME_MAP[ext]) {
    return { mimeType: AUDIO_EXT_MIME_MAP[ext], mediaKind: 'audio' };
  }
  if (VIDEO_EXT_MIME_MAP[ext]) {
    return { mimeType: VIDEO_EXT_MIME_MAP[ext], mediaKind: 'video' };
  }

  const mapped = MIME_ALIAS_MAP[rawMime] || rawMime;
  if (mapped.startsWith('audio/')) {
    return { mimeType: mapped, mediaKind: 'audio' };
  }
  if (mapped.startsWith('video/')) {
    return { mimeType: mapped, mediaKind: 'video' };
  }

  return null;
}

function formatTimestampParts(seconds) {
  const safe = Number.isFinite(seconds) && seconds >= 0 ? seconds : 0;
  const totalMs = Math.round(safe * 1000);
  const hours = Math.floor(totalMs / 3600000);
  const minutes = Math.floor((totalMs % 3600000) / 60000);
  const secs = Math.floor((totalMs % 60000) / 1000);
  const ms = totalMs % 1000;
  return { hours, minutes, secs, ms };
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

function pad3(n) {
  return String(n).padStart(3, '0');
}

function formatSrtTime(seconds) {
  const { hours, minutes, secs, ms } = formatTimestampParts(seconds);
  return `${pad2(hours)}:${pad2(minutes)}:${pad2(secs)},${pad3(ms)}`;
}

function formatVttTime(seconds) {
  const { hours, minutes, secs, ms } = formatTimestampParts(seconds);
  return `${pad2(hours)}:${pad2(minutes)}:${pad2(secs)}.${pad3(ms)}`;
}

function formatDisplayTime(seconds) {
  const { hours, minutes, secs } = formatTimestampParts(seconds);
  if (hours > 0) {
    return `${pad2(hours)}:${pad2(minutes)}:${pad2(secs)}`;
  }
  return `${pad2(minutes)}:${pad2(secs)}`;
}

function sanitizeSegments(rawSegments) {
  if (!Array.isArray(rawSegments)) return [];
  const cleaned = [];
  let prevStart = 0;

  for (let i = 0; i < rawSegments.length; i++) {
    const item = rawSegments[i];
    if (!item || typeof item !== 'object') continue;

    const text = String(item.text || '').replace(/\s+/g, ' ').trim();
    const translatedText = String(item.translated_text || item.translatedText || '').replace(/\s+/g, ' ').trim();
    if (!text && !translatedText) continue;

    let start = Number(item.start_seconds ?? item.startSeconds ?? item.start ?? prevStart);
    let end = Number(item.end_seconds ?? item.endSeconds ?? item.end ?? (start + 2.5));

    if (!Number.isFinite(start) || start < 0) start = prevStart;
    if (start < prevStart) start = prevStart;
    if (!Number.isFinite(end) || end <= start) end = start + 1.5;

    start = Math.round(start * 1000) / 1000;
    end = Math.round(end * 1000) / 1000;
    prevStart = start;

    const speaker = String(item.speaker || 'Speaker 1').replace(/[\r\n]+/g, ' ').trim().slice(0, 60) || 'Speaker 1';

    cleaned.push({
      id: cleaned.length + 1,
      startSeconds: start,
      endSeconds: end,
      speaker,
      text: text || translatedText,
      translatedText
    });
  }

  return cleaned;
}

function formatCueLines(seg, options = {}) {
  const { textMode = 'original', includeSpeakers = true } = options;
  const orig = String(seg.text || '').trim();
  const trans = String(seg.translatedText || '').trim();
  const speakerPrefix = includeSpeakers && seg.speaker ? `[${seg.speaker}] ` : '';

  if (textMode === 'translated' && trans) {
    return `${speakerPrefix}${trans}`;
  }
  if (textMode === 'dual' && trans && trans !== orig) {
    return `${speakerPrefix}${orig}\n${trans}`;
  }
  return `${speakerPrefix}${orig}`;
}

function buildSrt(segments, options = {}) {
  const safeSegments = sanitizeSegments(segments);
  if (safeSegments.length === 0) return '';
  return safeSegments
    .map((seg, idx) => {
      const start = formatSrtTime(seg.startSeconds);
      const end = formatSrtTime(seg.endSeconds);
      const body = formatCueLines(seg, options);
      return `${idx + 1}\n${start} --> ${end}\n${body}`;
    })
    .join('\n\n') + '\n';
}

function buildVtt(segments, options = {}) {
  const safeSegments = sanitizeSegments(segments);
  if (safeSegments.length === 0) return 'WEBVTT\n\n';
  const cues = safeSegments
    .map((seg) => {
      const start = formatVttTime(seg.startSeconds);
      const end = formatVttTime(seg.endSeconds);
      const body = formatCueLines(seg, options);
      return `${start} --> ${end}\n${body}`;
    })
    .join('\n\n');
  return `WEBVTT\n\n${cues}\n`;
}

function buildTranscriptText(result, options = {}) {
  const {
    textMode = 'original',
    includeSpeakers = true,
    includeTimestamps = true
  } = options;
  const segments = sanitizeSegments(result.segments || []);
  if (segments.length === 0) {
    if (textMode === 'translated' && result.translatedTranscript) {
      return result.translatedTranscript;
    }
    return result.fullTranscript || '';
  }

  return segments
    .map((seg) => {
      const ts = includeTimestamps ? `[${formatDisplayTime(seg.startSeconds)}] ` : '';
      const spk = includeSpeakers && seg.speaker ? `${seg.speaker}: ` : '';
      const orig = seg.text;
      const trans = seg.translatedText;
      if (textMode === 'translated' && trans) {
        return `${ts}${spk}${trans}`;
      }
      if (textMode === 'dual' && trans && trans !== orig) {
        return `${ts}${spk}${orig}\n   → ${trans}`;
      }
      return `${ts}${spk}${orig}`;
    })
    .join('\n');
}

function sanitizeInvalidJsonEscapes(str) {
  return String(str || '').replace(
    /\\(["\\/bfnrt]|u[0-9a-fA-F]{4}|u\{[0-9a-fA-F]{1,6}\}|[\s\S]?)/g,
    (match, esc) => {
      if (!esc) return '\\\\';
      if (/^(?:["\\/bfnrt]|u[0-9a-fA-F]{4})$/.test(esc)) {
        return match;
      }
      if (esc.startsWith('u{') && esc.endsWith('}')) {
        const cp = parseInt(esc.slice(2, -1), 16);
        if (Number.isFinite(cp) && cp >= 0 && cp <= 0x10ffff) {
          return JSON.stringify(String.fromCodePoint(cp)).slice(1, -1);
        }
      }
      return '\\\\' + esc;
    }
  );
}

function recoverPartialJsonFromGemini(rawText) {
  const str = String(rawText || '');
  const segments = [];

  // Extract balanced JSON objects that look like caption segments
  const segArrIdx = str.indexOf('"segments"');
  const scanFrom = segArrIdx !== -1 ? segArrIdx : 0;
  let depth = 0;
  let objStart = -1;
  let inStr = false;
  let escaped = false;

  for (let i = scanFrom; i < str.length; i++) {
    const ch = str[i];
    if (inStr) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inStr = false;
      }
      continue;
    }
    if (ch === '"') {
      inStr = true;
      continue;
    }
    if (ch === '{') {
      if (depth === 0) objStart = i;
      depth++;
    } else if (ch === '}' && depth > 0) {
      depth--;
      if (depth === 0 && objStart !== -1) {
        const chunk = str.slice(objStart, i + 1);
        if (chunk.includes('"start_seconds"') || chunk.includes('"text"')) {
          try {
            const obj = JSON.parse(chunk);
            if (obj && (obj.text != null || obj.translated_text != null)) {
              segments.push(obj);
            }
          } catch (e) {
            try {
              const repairedObj = JSON.parse(sanitizeInvalidJsonEscapes(chunk).replace(/[\u0000-\u001F]/g, ' '));
              if (repairedObj && (repairedObj.text != null || repairedObj.translated_text != null)) {
                segments.push(repairedObj);
              }
            } catch (e2) {}
          }
        }
        objStart = -1;
      }
    }
  }

  if (segments.length === 0) return null;

  const pickStr = (key) => {
    const m = str.match(new RegExp(`"${key}"\\s*:\\s*"((?:[^"\\\\]|\\\\.)*)"`, 's'));
    if (!m) return '';
    try { return JSON.parse(`"${m[1]}"`); } catch { return m[1]; }
  };

  return {
    detected_language: pickStr('detected_language') || 'Auto-Detected',
    summary: pickStr('summary'),
    key_points: [],
    full_transcript: pickStr('full_transcript'),
    translated_full_transcript: pickStr('translated_full_transcript'),
    segments
  };
}

function parseJsonResponseSafely(rawText) {
  if (!rawText || typeof rawText !== 'string') {
    throw new Error('Empty response received from AI model.');
  }
  let cleaned = rawText.trim();
  if (cleaned.startsWith('```')) {
    cleaned = cleaned.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  }
  try {
    return JSON.parse(cleaned);
  } catch (e) {
    const firstBrace = cleaned.indexOf('{');
    const lastBrace = cleaned.lastIndexOf('}');
    const candidate = (firstBrace !== -1 && lastBrace > firstBrace)
      ? cleaned.slice(firstBrace, lastBrace + 1)
      : cleaned;
    try {
      return JSON.parse(candidate);
    } catch (e2) {
      const repaired = sanitizeInvalidJsonEscapes(candidate)
        .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, ' ');
      try {
        return JSON.parse(repaired);
      } catch (e3) {
        const salvaged = recoverPartialJsonFromGemini(cleaned);
        if (salvaged) {
          return salvaged;
        }
        throw new Error(`Failed to parse structured JSON output from Gemini: ${e2.message}`);
      }
    }
  }
}

function parseOffsetSeconds(offsetStr) {
  if (typeof offsetStr === 'number') return Number.isFinite(offsetStr) ? Math.max(0, offsetStr) : 0;
  const parsed = parseFloat(String(offsetStr || '0').replace(/s$/i, ''));
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
}

function normalizeSpeakerTag(rawSpeaker, includeSpeakers) {
  if (!includeSpeakers || !rawSpeaker) return 'Speaker 1';
  const str = String(rawSpeaker).trim();
  const m = str.match(/^(?:spk|speaker)[:_\s-]*(\d+)$/i);
  if (m) {
    const n = parseInt(m[1], 10);
    return `Speaker ${str.includes(':') ? n + 1 : Math.max(1, n)}`;
  }
  return str.slice(0, 60) || 'Speaker 1';
}

function tightenSequentialCueSync(segments) {
  if (!Array.isArray(segments) || segments.length <= 1) return segments || [];
  for (let i = 0; i < segments.length - 1; i++) {
    const cur = segments[i];
    const next = segments[i + 1];
    if (next.startSeconds < cur.startSeconds) {
      next.startSeconds = cur.startSeconds;
      if (next.endSeconds <= next.startSeconds) {
        next.endSeconds = Math.round((next.startSeconds + 0.15) * 1000) / 1000;
      }
    }
    const gap = next.startSeconds - cur.endSeconds;
    if (gap <= 0) {
      // Strictly avoid overlaps so incoming fast speech captions appear without lag
      const cappedEnd = Math.round((next.startSeconds - 0.005) * 1000) / 1000;
      if (cappedEnd > cur.startSeconds + 0.04) {
        cur.endSeconds = cappedEnd;
      }
    } else if (gap > 0 && gap <= 0.11) {
      // Bridge tiny micro-gaps during continuous speech to avoid subtitle flicker
      cur.endSeconds = Math.round((next.startSeconds - 0.005) * 1000) / 1000;
    }
  }
  return segments;
}

function groupWordAnnotationsIntoSegments(annotations, captionPace = 'standard', includeSpeakers = true, timeOffsetSec = 0) {
  if (!Array.isArray(annotations) || annotations.length === 0) return [];
  const words = annotations
    .filter(a => a && a.type === 'word_info' && String(a.text || '').trim())
    .map(a => ({
      text: String(a.text).trim(),
      start: parseOffsetSeconds(a.start_offset) + timeOffsetSec,
      end: Math.max(parseOffsetSeconds(a.end_offset), parseOffsetSeconds(a.start_offset) + 0.06) + timeOffsetSec,
      speaker: normalizeSpeakerTag(a.speaker, includeSpeakers)
    }));

  if (words.length === 0) return [];

  const maxWords = captionPace === 'short' ? 4 : 8;
  const maxChars = captionPace === 'short' ? 28 : 52;
  const maxDur = captionPace === 'short' ? 2.0 : 3.4;
  const gapBreak = captionPace === 'short' ? 0.38 : 0.48;
  const minSentenceWords = captionPace === 'short' ? 2 : 3;
  const minClauseWords = captionPace === 'short' ? 3 : 4;

  const groups = [];
  let cur = [];

  const flush = () => {
    if (!cur.length) return;
    groups.push({
      startSeconds: Math.round(cur[0].start * 1000) / 1000,
      endSeconds: Math.round(Math.max(cur[cur.length - 1].end, cur[0].start + 0.18) * 1000) / 1000,
      speaker: cur[0].speaker,
      text: cur.map(w => w.text).join(' ').replace(/\s+/g, ' ').trim(),
      translatedText: ''
    });
    cur = [];
  };

  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (cur.length === 0) {
      cur.push(w);
      continue;
    }

    const prev = cur[cur.length - 1];
    const speakerChanged = includeSpeakers && w.speaker !== cur[0].speaker;
    const gap = w.start - prev.end;
    const curTextLen = cur.reduce((acc, x) => acc + x.text.length + 1, 0) + w.text.length;
    const curDur = w.end - cur[0].start;
    const prevEndedSentence = /[.?!।۔]$/.test(prev.text);
    const prevEndedClause = /[,;:—–]$/.test(prev.text);

    if (
      speakerChanged ||
      gap > gapBreak ||
      cur.length >= maxWords ||
      curTextLen > maxChars ||
      curDur > maxDur ||
      (prevEndedSentence && cur.length >= minSentenceWords) ||
      (prevEndedClause && cur.length >= minClauseWords && curTextLen >= 22)
    ) {
      flush();
    }
    cur.push(w);
  }
  flush();

  tightenSequentialCueSync(groups);
  return groups.map((g, idx) => ({ ...g, id: idx + 1 }));
}

/**
 * Splits a standard uncompressed PCM WAV buffer into time-bounded valid WAV buffers.
 * Enables parallel multi-chunk transcription without FFmpeg!
 */
function splitPcmWavBuffer(wavBuffer, chunkSeconds = 90) {
  if (!Buffer.isBuffer(wavBuffer) || wavBuffer.length < 44) return null;
  if (wavBuffer.toString('ascii', 0, 4) !== 'RIFF' || wavBuffer.toString('ascii', 8, 12) !== 'WAVE') {
    return null;
  }

  let offset = 12;
  let audioFormat = 0;
  let numChannels = 0;
  let sampleRate = 0;
  let byteRate = 0;
  let blockAlign = 0;
  let bitsPerSample = 0;
  let dataOffset = -1;
  let dataSize = 0;

  while (offset + 8 <= wavBuffer.length) {
    const chunkId = wavBuffer.toString('ascii', offset, offset + 4);
    const chunkSize = wavBuffer.readUInt32LE(offset + 4);
    const chunkBody = offset + 8;

    if (chunkId === 'fmt ' && chunkSize >= 16 && chunkBody + 16 <= wavBuffer.length) {
      audioFormat = wavBuffer.readUInt16LE(chunkBody);
      numChannels = wavBuffer.readUInt16LE(chunkBody + 2);
      sampleRate = wavBuffer.readUInt32LE(chunkBody + 4);
      byteRate = wavBuffer.readUInt32LE(chunkBody + 8);
      blockAlign = wavBuffer.readUInt16LE(chunkBody + 12);
      bitsPerSample = wavBuffer.readUInt16LE(chunkBody + 14);
    } else if (chunkId === 'data') {
      dataOffset = chunkBody;
      dataSize = Math.min(chunkSize, wavBuffer.length - chunkBody);
      break;
    }
    offset = chunkBody + chunkSize + (chunkSize % 2);
  }

  // Only split standard PCM (format 1) WAV with valid header
  if (audioFormat !== 1 || dataOffset < 0 || !byteRate || !blockAlign || dataSize <= 0) {
    return null;
  }

  const totalDurationSec = dataSize / byteRate;
  if (totalDurationSec <= chunkSeconds + 15) {
    return [{ buffer: wavBuffer, offsetSeconds: 0, durationSeconds: totalDurationSec }];
  }

  const bytesPerChunkRaw = Math.floor(chunkSeconds * byteRate);
  const bytesPerChunk = Math.max(blockAlign, Math.floor(bytesPerChunkRaw / blockAlign) * blockAlign);
  const chunks = [];

  for (let pos = 0; pos < dataSize; pos += bytesPerChunk) {
    const end = Math.min(dataSize, pos + bytesPerChunk);
    const sliceLen = end - pos;
    if (sliceLen < blockAlign * 10) continue;

    const header = Buffer.alloc(44);
    header.write('RIFF', 0);
    header.writeUInt32LE(36 + sliceLen, 4);
    header.write('WAVE', 8);
    header.write('fmt ', 12);
    header.writeUInt32LE(16, 16);
    header.writeUInt16LE(1, 20);
    header.writeUInt16LE(numChannels, 22);
    header.writeUInt32LE(sampleRate, 24);
    header.writeUInt32LE(byteRate, 28);
    header.writeUInt16LE(blockAlign, 32);
    header.writeUInt16LE(bitsPerSample, 34);
    header.write('data', 36);
    header.writeUInt32LE(sliceLen, 40);

    chunks.push({
      buffer: Buffer.concat([header, wavBuffer.subarray(dataOffset + pos, dataOffset + end)]),
      offsetSeconds: Math.round((pos / byteRate) * 1000) / 1000,
      durationSeconds: Math.round((sliceLen / byteRate) * 1000) / 1000
    });
  }

  return chunks.length ? chunks : null;
}

async function runWithConcurrency(items, concurrency, fn) {
  const results = new Array(items.length);
  let nextIdx = 0;
  async function worker() {
    while (nextIdx < items.length) {
      const i = nextIdx++;
      results[i] = await fn(items[i], i);
    }
  }
  const count = Math.min(concurrency, items.length);
  await Promise.all(Array.from({ length: count }, () => worker()));
  return results;
}

function extractGeminiErrorMessage(err) {
  if (!err) return 'Unknown AI API error';
  const raw = err?.response?.data;
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      if (parsed?.error?.message) return parsed.error.message;
    } catch (e) {}
  } else if (raw && typeof raw === 'object' && raw.error?.message) {
    return raw.error.message;
  }
  return err.message || 'AI API request failed';
}

function isRetryableModelFallbackError(err) {
  const status = err?.response?.status || err?.status || err?.statusCode;
  const code = String(err?.code || '').toUpperCase();
  const msg = extractGeminiErrorMessage(err).toLowerCase();
  return (
    err instanceof SyntaxError ||
    status === 429 ||
    status === 503 ||
    status === 500 ||
    status === 404 ||
    code === 'ECONNABORTED' ||
    code === 'ETIMEDOUT' ||
    msg.includes('429') ||
    msg.includes('quota') ||
    msg.includes('rate limit') ||
    msg.includes('resource_exhausted') ||
    msg.includes('not found') ||
    msg.includes('overloaded') ||
    msg.includes('high demand') ||
    msg.includes('timed out') ||
    msg.includes('timeout') ||
    msg.includes('parse structured json') ||
    msg.includes('unicode escape') ||
    msg.includes('empty response')
  );
}

function getCooldownDurationMs(err) {
  const status = err?.response?.status || err?.status || err?.statusCode;
  const code = String(err?.code || '').toUpperCase();
  const msg = extractGeminiErrorMessage(err).toLowerCase();
  if (status === 404 || msg.includes('not found') || msg.includes('no longer available')) {
    return 30 * 60 * 1000; // 30 min cooldown for unavailable/retired models
  }
  if (msg.includes('perday') || msg.includes('per day') || msg.includes('daily')) {
    return 5 * 60 * 1000; // 5 min cooldown for exhausted daily quota
  }
  if (status === 429 || status === 503 || msg.includes('high demand') || msg.includes('overloaded') || msg.includes('quota') || code === 'ECONNABORTED' || msg.includes('timeout')) {
    return 2 * 60 * 1000; // 2 min cooldown so concurrent/subsequent requests skip throttled endpoint immediately
  }
  return 0;
}

function getAvailableModelCandidates(preferredOffset = 0) {
  const now = Date.now();
  const ready = MULTIMODAL_MODEL_CANDIDATES.filter(c => (modelCooldownUntil.get(c.model) || 0) <= now);
  const pool = (ready.length > 0 ? ready : MULTIMODAL_MODEL_CANDIDATES).slice();
  pool.sort((a, b) => {
    const la = modelLatencyMs.get(a.model);
    const lb = modelLatencyMs.get(b.model);
    if (la != null && lb != null) return la - lb;
    return 0;
  });
  if (preferredOffset > 0 && pool.length > 1) {
    const shift = preferredOffset % pool.length;
    return pool.slice(shift).concat(pool.slice(0, shift));
  }
  return pool;
}

function buildTranscriptionSchema(hasTranslation) {
  return {
    type: 'object',
    properties: {
      detected_language: { type: 'string' },
      summary: { type: 'string' },
      key_points: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            timestamp_seconds: { type: 'number' },
            title: { type: 'string' }
          },
          required: ['timestamp_seconds', 'title']
        }
      },
      speakers: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            label: { type: 'string' }
          },
          required: ['id', 'label']
        }
      },
      full_transcript: { type: 'string' },
      translated_full_transcript: {
        type: 'string',
        description: hasTranslation ? 'Full translation in requested target language' : 'Empty string'
      },
      segments: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            start_seconds: { type: 'number' },
            end_seconds: { type: 'number' },
            speaker: { type: 'string' },
            text: { type: 'string' },
            translated_text: { type: 'string' }
          },
          required: ['start_seconds', 'end_seconds', 'speaker', 'text', 'translated_text']
        }
      }
    },
    required: [
      'detected_language',
      'summary',
      'key_points',
      'speakers',
      'full_transcript',
      'translated_full_transcript',
      'segments'
    ]
  };
}

function buildTranscriptionPrompt(options) {
  const {
    mode = 'smart',
    targetLanguage = 'Original',
    includeSpeakers = true,
    captionPace = 'standard',
    customVocabulary = '',
    speechOnsetSec = 0,
    speechWindowsText = '',
    isChunk = false,
    chunkIndex = 0
  } = options;

  const isTranslated = targetLanguage && targetLanguage !== 'Original';
  const langInstruction = targetLanguage === 'Roman Urdu'
    ? 'Roman Urdu (Urdu/Hindi written naturally in Latin/English script)'
    : targetLanguage;

  const paceRule = captionPace === 'short'
    ? 'Split captions into ultra-snappy short-form cues (2-5 words, 0.8-2.0s each) tightly matched to spoken rhythm.'
    : 'Split captions into crisp, tightly synced phrases (max 8 words, 1.2-3.5s each) aligned to pauses/clauses.';

  const modeRule = mode === 'verbatim'
    ? 'Preserve exact spoken words verbatim.'
    : 'Clean filler sounds ("um", "uh") and punctuate naturally while preserving exact meaning.';

  const speakerRule = includeSpeakers
    ? 'Identify distinct speakers consistently (e.g. "Speaker 1", "Speaker 2").'
    : 'Use "Speaker 1" for all segments.';

  const translationRule = isTranslated
    ? (isChunk
        ? `Translate EVERY segment into ${langInstruction} in "translated_text".`
        : `Translate EVERY segment accurately into ${langInstruction} in "translated_text", and put the full translation in "translated_full_transcript".`)
    : (isChunk ? 'Set "translated_text" to "".' : 'Set "translated_text" and "translated_full_transcript" to "".');

  const vocabRule = customVocabulary ? `Preferred terms/names: ${customVocabulary}.` : '';
  const onsetRule = (Number.isFinite(speechOnsetSec) && speechOnsetSec >= 0.35)
    ? `ACOUSTIC VAD ANCHOR: Leading silence in this clip ends at ${speechOnsetSec.toFixed(2)}s. First speech segment MUST start at or after ${Math.max(0, speechOnsetSec - 0.1).toFixed(2)}s (do NOT start at 0.0s).`
    : '';
  const windowsRule = speechWindowsText
    ? `AUDIBLE SPEECH WINDOWS (FFmpeg acoustic VAD): ${speechWindowsText}. Align cue starts/ends strictly inside these windows.`
    : '';
  const chunkMetaRule = isChunk && chunkIndex > 0
    ? 'Set "summary":"" and "key_points":[] to keep JSON compact.'
    : 'Set concise 1-2 sentence "summary" and 1-3 "key_points" with exact timestamps.';

  const schemaExample = isChunk
    ? '{"detected_language":"English","summary":"...","key_points":[{"timestamp_seconds":0,"title":"Topic"}],"segments":[{"start_seconds":0.0,"end_seconds":2.1,"speaker":"Speaker 1","text":"...","translated_text":"..."}]}'
    : '{"detected_language":"English","summary":"2-sentence summary","key_points":[{"timestamp_seconds":0,"title":"Topic"}],"full_transcript":"...","translated_full_transcript":"...","segments":[{"start_seconds":0.0,"end_seconds":2.1,"speaker":"Speaker 1","text":"...","translated_text":"..."}]}';

  return [
    'Transcribe this media accurately and return VALID JSON ONLY (no markdown) matching this exact structure:',
    schemaExample,
    'CRITICAL SYNC RULE: Anchor EVERY segment start_seconds and end_seconds strictly to acoustic speech onset/offset on the true timeline (0.1s resolution). Never drift forward/backward or accumulate delay during fast speech.',
    onsetRule,
    windowsRule,
    chunkMetaRule,
    modeRule,
    paceRule,
    speakerRule,
    translationRule,
    vocabRule,
    'Handle Hindi/Urdu/English/Hinglish code-switching faithfully. Escape inner quotes properly; use raw UTF-8 characters directly (never \\uXXXX escapes). Never hallucinate speech if silent (return empty segments).'
  ].filter(Boolean).join('\n');
}

/**
 * Direct REST call to Gemini 3.5 Transcribe (zero hidden SDK retries, sub-2s to few-s latency).
 */
async function callGemini35TranscribeRest({ apiKey, base64Audio, mimeType, includeSpeakers, customVocabulary, timeoutMs = 45000 }) {
  const useCustomVocab = Boolean(customVocabulary) && !includeSpeakers;
  const transcriptionConfig = useCustomVocab
    ? { custom_vocabulary: customVocabulary.split(/[,;\n]+/).map(s => s.trim()).filter(Boolean).slice(0, 50) }
    : {
        mode: {
          type: 'verbatim',
          timestamp_granularities: ['word'],
          ...(includeSpeakers ? { diarization_mode: 'speaker' } : {})
        }
      };

  const res = await geminiHttpClient.post(
    `${GEMINI_REST_BASE}/interactions`,
    {
      model: 'gemini-3.5-transcribe',
      store: false,
      input: [{ type: 'audio', data: base64Audio, mime_type: mimeType }],
      generation_config: { transcription_config: transcriptionConfig }
    },
    {
      headers: { 'x-goog-api-key': apiKey, 'Content-Type': 'application/json' },
      timeout: timeoutMs
    }
  );

  const steps = Array.isArray(res.data?.steps) ? res.data.steps : [];
  let fullText = '';
  let annotations = [];
  for (const step of steps) {
    const content = Array.isArray(step?.content) ? step.content : [];
    for (const part of content) {
      if (part?.type === 'text' && typeof part.text === 'string') {
        fullText += (fullText ? ' ' : '') + part.text;
        if (Array.isArray(part.annotations)) {
          annotations = annotations.concat(part.annotations);
        }
      }
    }
  }
  return { fullText: fullText.trim(), annotations };
}

function parseSseTextChunks(sseBody) {
  if (typeof sseBody !== 'string') return '';
  const lines = sseBody.split(/\r?\n/);
  const textParts = [];
  for (const line of lines) {
    if (!line.startsWith('data:')) continue;
    const jsonStr = line.slice(5).trim();
    if (!jsonStr || jsonStr === '[DONE]') continue;
    try {
      const parsed = JSON.parse(jsonStr);
      const parts = parsed?.candidates?.[0]?.content?.parts;
      if (Array.isArray(parts)) {
        for (const p of parts) {
          if (typeof p?.text === 'string') {
            textParts.push(p.text);
          }
        }
      }
    } catch (e) {}
  }
  return textParts.join('');
}

/**
 * Direct SSE streaming REST call to Gemini generateContent (zero hidden retries, minimal thinking, no slow responseSchema compilation).
 */
async function callGenerateContentRest({ apiKey, modelCfg, parts, timeoutMs = 45000 }) {
  const thinkingConfig = modelCfg.thinkingBudget !== undefined
    ? { thinkingBudget: modelCfg.thinkingBudget }
    : { thinkingLevel: modelCfg.thinkingLevel || 'MINIMAL' };

  const res = await geminiHttpClient.post(
    `${GEMINI_REST_BASE}/models/${modelCfg.model}:streamGenerateContent?alt=sse`,
    {
      contents: [{ role: 'user', parts }],
      generationConfig: {
        temperature: 0.1,
        maxOutputTokens: modelCfg.maxOutputTokens || 16384,
        responseMimeType: 'application/json',
        thinkingConfig
      }
    },
    {
      headers: { 'x-goog-api-key': apiKey, 'Content-Type': 'application/json' },
      responseType: 'text',
      timeout: timeoutMs
    }
  );
  const assembled = parseSseTextChunks(res.data);
  if (assembled && assembled.trim()) {
    return parseJsonResponseSafely(assembled);
  }
  return parseJsonResponseSafely(typeof res.data === 'string' ? res.data : JSON.stringify(res.data));
}

async function runWithModelFallback(apiKey, parts, _unusedSchema, timeoutMs = 45000, preferredOffset = 0) {
  const candidates = getAvailableModelCandidates(preferredOffset);
  let lastError = null;
  for (const cfg of candidates) {
    const tCall = Date.now();
    try {
      const parsed = await callGenerateContentRest({ apiKey, modelCfg: cfg, parts, timeoutMs });
      const elapsed = Date.now() - tCall;
      const prev = modelLatencyMs.get(cfg.model);
      modelLatencyMs.set(cfg.model, prev != null ? (prev * 0.6 + elapsed * 0.4) : elapsed);
      return { parsed, modelUsed: cfg.model };
    } catch (err) {
      lastError = err;
      const cdMs = getCooldownDurationMs(err);
      if (cdMs > 0) {
        modelCooldownUntil.set(cfg.model, Date.now() + cdMs);
      }
      if (!isRetryableModelFallbackError(err)) {
        throw new Error(extractGeminiErrorMessage(err));
      }
    }
  }
  throw new Error(extractGeminiErrorMessage(lastError) || 'All Gemini models are currently unavailable or rate-limited.');
}

/**
 * Fast per-chunk text-only enricher (runs concurrently right inside each ASR chunk worker!).
 */
async function enrichChunkSegmentsFast({ apiKey, segments, targetLanguage, mode, customVocabulary = '', chunkIndex = 0 }) {
  const hasTranslation = targetLanguage && targetLanguage !== 'Original';
  const needClean = mode === 'smart';
  if (!Array.isArray(segments) || segments.length === 0 || (!hasTranslation && !needClean)) {
    return null;
  }

  const langInstruction = targetLanguage === 'Roman Urdu'
    ? 'Roman Urdu (Urdu/Hindi written naturally in Latin/English alphabet)'
    : targetLanguage;
  const compactInput = segments.map(s => ({ id: s.id, t: s.text }));
  const ex = {
    id: compactInput[0].id,
    ...(needClean ? { c: '...' } : {}),
    ...(hasTranslation ? { tr: '...' } : {})
  };
  const vocabNote = customVocabulary ? `Fix terms: ${customVocabulary}.` : '';
  const prompt = [
    'Return VALID JSON ONLY (no markdown) matching:',
    JSON.stringify({ lang: 'English', items: [ex] }),
    'Set lang to detected spoken language.',
    needClean ? `In c, punctuate/clean ASR text within each ID (keep same words). ${vocabNote}` : '',
    hasTranslation ? `In tr, translate each text accurately into ${langInstruction} using UTF-8 directly (no \\uXXXX).` : '',
    JSON.stringify(compactInput)
  ].filter(Boolean).join('\n');

  const { parsed, modelUsed } = await runWithModelFallback(apiKey, [{ text: prompt }], null, 14000, chunkIndex);
  const mapById = new Map();
  if (Array.isArray(parsed?.items)) {
    for (const it of parsed.items) {
      if (it && it.id != null) mapById.set(Number(it.id), it);
    }
  }
  return {
    modelUsed,
    detectedLanguage: String(parsed?.lang || '').trim(),
    mapById
  };
}

/**
 * Lightweight 1-call transcript summary & key topics generator (runs once over merged text).
 */
async function summarizeTranscriptFast({ apiKey, fullTranscript, segments }) {
  const text = String(fullTranscript || '').trim();
  if (!text) return { detectedLanguage: 'Auto-Detected', summary: '', keyPoints: [] };

  const sampleInput = segments
    .filter((_, idx) => segments.length <= 24 || idx % Math.ceil(segments.length / 24) === 0)
    .slice(0, 24)
    .map(s => ({ t: Math.round(s.startSeconds * 10) / 10, text: s.text }));

  const prompt = [
    'Return VALID JSON ONLY:',
    '{"detected_language":"English","summary":"Concise 2-sentence summary.","key_points":[{"timestamp_seconds":0,"title":"Topic"}]}',
    'Include 2-5 key_points using exact timestamps t from samples.',
    `Samples:${JSON.stringify(sampleInput)}`,
    `Transcript:${text.slice(0, 6000)}`
  ].join('\n');

  const { parsed } = await runWithModelFallback(apiKey, [{ text: prompt }], null, 9000, 0);
  const keyPoints = Array.isArray(parsed?.key_points)
    ? parsed.key_points
        .filter(k => k && Number.isFinite(Number(k.timestamp_seconds)) && k.title)
        .map(k => ({
          timestampSeconds: Math.max(0, Number(k.timestamp_seconds)),
          timeLabel: formatDisplayTime(Math.max(0, Number(k.timestamp_seconds))),
          title: String(k.title).trim().slice(0, 140)
        }))
        .slice(0, 8)
    : [];

  return {
    detectedLanguage: String(parsed?.detected_language || 'Auto-Detected').trim(),
    summary: String(parsed?.summary || '').trim(),
    keyPoints
  };
}

/**
 * Fast text-only parallel enrichment pass after ultra-fast gemini-3.5-transcribe ASR:
 * Produces detected_language, summary, key_points, cleaned text (smart mode), and translations
 * while keeping exact acoustic timestamps 100% locked to word_info segments.
 */
async function enrichTranscriptWithFastLlm({ apiKey, segments, targetLanguage, mode, customVocabulary = '' }) {
  const hasTranslation = targetLanguage && targetLanguage !== 'Original';
  const langInstruction = targetLanguage === 'Roman Urdu'
    ? 'Roman Urdu (Urdu/Hindi written naturally in Latin/English alphabet)'
    : targetLanguage;

  const BATCH_SIZE = 35;
  const batches = [];
  for (let i = 0; i < segments.length; i += BATCH_SIZE) {
    batches.push(segments.slice(i, i + BATCH_SIZE));
  }

  const vocabNote = customVocabulary
    ? `Fix misspelled domain terms using preferred vocabulary: ${customVocabulary}.`
    : '';

  const batchResults = await runWithConcurrency(batches, 6, async (batch, bIdx) => {
    const compactInput = batch.map(s => ({
      id: s.id,
      t: Math.round(s.startSeconds * 10) / 10,
      text: s.text
    }));

    const exampleItem = {
      id: compactInput[0]?.id || 1,
      ...(mode === 'smart' ? { clean_text: '...' } : {}),
      ...(hasTranslation ? { translated_text: '...' } : {})
    };

    const prompt = [
      `Process these time-locked speech segments and return VALID JSON ONLY (no markdown):`,
      JSON.stringify({
        detected_language: 'English',
        summary: bIdx === 0 ? '2-sentence summary' : '',
        key_points: [{ timestamp_seconds: compactInput[0]?.t || 0, title: 'Topic' }],
        items: [exampleItem]
      }),
      bIdx === 0
        ? '1. Set detected_language and a concise 2-sentence summary.'
        : '1. Set detected_language and summary="".',
      '2. Set 1-3 key_points using exact t values from these segments.',
      mode === 'smart'
        ? `3. In items[].clean_text, fix punctuation, capitalization, minor ASR misspellings, & filler sounds ("um"/"uh") WITHIN each exact ID (never move words between IDs). ${vocabNote}`
        : '',
      hasTranslation
        ? `4. Translate EVERY item accurately into ${langInstruction} in items[].translated_text using raw UTF-8 characters directly (never \\uXXXX escapes).`
        : '',
      `Segments:\n${JSON.stringify(compactInput)}`
    ].filter(Boolean).join('\n');

    return runWithModelFallback(apiKey, [{ text: prompt }], null, 30000, bIdx);
  });

  let detectedLanguage = 'Auto-Detected';
  const summaries = [];
  const keyPoints = [];
  const mapById = new Map();
  let modelUsed = 'gemini-3.5-flash-lite';

  for (const res of batchResults) {
    const parsed = res?.parsed || {};
    if (res?.modelUsed) modelUsed = res.modelUsed;
    if (parsed.detected_language && detectedLanguage === 'Auto-Detected') {
      detectedLanguage = String(parsed.detected_language).trim();
    }
    if (parsed.summary) summaries.push(String(parsed.summary).trim());
    if (Array.isArray(parsed.key_points)) {
      for (const k of parsed.key_points) {
        if (k && Number.isFinite(Number(k.timestamp_seconds)) && k.title) {
          keyPoints.push({
            timestampSeconds: Math.max(0, Number(k.timestamp_seconds)),
            timeLabel: formatDisplayTime(Math.max(0, Number(k.timestamp_seconds))),
            title: String(k.title).trim().slice(0, 140)
          });
        }
      }
    }
    if (Array.isArray(parsed.items)) {
      for (const it of parsed.items) {
        if (it && it.id != null) {
          mapById.set(Number(it.id), it);
        }
      }
    }
  }

  return {
    modelUsed,
    detectedLanguage,
    summary: summaries[0] || '',
    keyPoints: keyPoints.sort((a, b) => a.timestampSeconds - b.timestampSeconds).slice(0, 8),
    mapById
  };
}

function getFileStateName(fileObj) {
  if (!fileObj) return '';
  if (typeof fileObj.state === 'string') return fileObj.state;
  if (fileObj.state && typeof fileObj.state.name === 'string') return fileObj.state.name;
  return '';
}

async function waitForGeminiFileActive(ai, fileName, timeoutMs = 180000) {
  const startMs = Date.now();
  let fileInfo = await ai.files.get({ name: fileName });
  let state = getFileStateName(fileInfo);
  let attempt = 0;

  while (state === 'PROCESSING' || state === '') {
    if (Date.now() - startMs > timeoutMs) {
      throw new Error('Media processing timed out while preparing file on Gemini Files API.');
    }
    const pollDelayMs = attempt < 2 ? 350 : (attempt < 4 ? 650 : 1100);
    attempt++;
    await new Promise(resolve => setTimeout(resolve, pollDelayMs));
    fileInfo = await ai.files.get({ name: fileName });
    state = getFileStateName(fileInfo);
    if (state === 'ACTIVE') break;
    if (state === 'FAILED') {
      throw new Error('Gemini Files API failed to process this media file.');
    }
  }

  if (state === 'FAILED') {
    throw new Error('Gemini Files API failed to process this media file.');
  }

  return fileInfo;
}

async function ensureTranslatedSegments(apiKey, segments, targetLanguage, detectedLanguage) {
  if (!targetLanguage || targetLanguage === 'Original' || !segments.length) {
    return { segments, translatedTranscript: '' };
  }
  const sameLanguage = detectedLanguage && detectedLanguage.toLowerCase().includes(targetLanguage.toLowerCase().split(' ')[0]);
  const needsTranslation = !sameLanguage && segments.every(
    s => !s.translatedText || s.translatedText.trim().toLowerCase() === s.text.trim().toLowerCase()
  );

  if (!needsTranslation) {
    return {
      segments,
      translatedTranscript: segments.map(s => s.translatedText || s.text).join(' ')
    };
  }

  try {
    const langInstruction = targetLanguage === 'Roman Urdu'
      ? 'Roman Urdu (Urdu/Hindi written naturally in Latin/English alphabet)'
      : targetLanguage;
    const schema = {
      type: 'object',
      properties: {
        translated_full_transcript: { type: 'string' },
        items: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              id: { type: 'number' },
              translated_text: { type: 'string' }
            },
            required: ['id', 'translated_text']
          }
        }
      },
      required: ['translated_full_transcript', 'items']
    };
    const payload = segments.map(s => ({ id: s.id, text: s.text }));
    const { parsed } = await runWithModelFallback(
      apiKey,
      [{ text: `Translate every item's "text" accurately into ${langInstruction}. Preserve all IDs.\n${JSON.stringify(payload)}` }],
      schema,
      30000
    );
    const mapById = new Map();
    if (Array.isArray(parsed.items)) {
      for (const it of parsed.items) {
        if (it && it.id != null && it.translated_text) {
          mapById.set(Number(it.id), String(it.translated_text).trim());
        }
      }
    }
    const updated = segments.map(s => ({
      ...s,
      translatedText: mapById.get(s.id) || s.translatedText || s.text
    }));
    return {
      segments: updated,
      translatedTranscript: String(parsed.translated_full_transcript || '').trim() || updated.map(s => s.translatedText).join(' ')
    };
  } catch (e) {
    return {
      segments,
      translatedTranscript: segments.map(s => s.translatedText || s.text).join(' ')
    };
  }
}

function parseSilencedetectEnds(stderrText) {
  const ranges = [];
  if (!stderrText || typeof stderrText !== 'string') return ranges;
  let openStart = null;
  for (const line of stderrText.split(/\r?\n/)) {
    const ms = line.match(/silence_start:\s*([0-9.]+)/i);
    if (ms) {
      openStart = parseFloat(ms[1]);
      continue;
    }
    const me = line.match(/silence_end:\s*([0-9.]+)/i);
    if (me) {
      const end = parseFloat(me[1]);
      const start = Number.isFinite(openStart) ? openStart : 0;
      if (Number.isFinite(end) && end >= start) {
        ranges.push({ start, end });
      }
      openStart = null;
    }
  }
  return ranges;
}

function findChunkSpeechOnset(silenceRanges, chunkOffsetSec) {
  if (!Array.isArray(silenceRanges) || silenceRanges.length === 0) return 0;
  for (const r of silenceRanges) {
    // Check if silence covers start of this chunk cleanly (starts before or within 0.08s of chunk start)
    if (r.start <= chunkOffsetSec + 0.08 && r.end > chunkOffsetSec + 0.2) {
      const relEnd = r.end - chunkOffsetSec;
      if (relEnd > 0.2 && relEnd < 24) {
        return Math.round(relEnd * 1000) / 1000;
      }
    }
  }
  return 0;
}

function buildChunkSpeechWindowsHint(silenceRanges, chunkStartSec, chunkEndSec) {
  if (!Array.isArray(silenceRanges) || silenceRanges.length === 0 || chunkEndSec <= chunkStartSec) {
    return '';
  }
  const active = [];
  let cursor = chunkStartSec;
  for (const r of silenceRanges) {
    if (r.end <= chunkStartSec) continue;
    if (r.start >= chunkEndSec) break;
    if (r.start > cursor + 0.12) {
      active.push(`${(cursor - chunkStartSec).toFixed(1)}s-${(Math.min(r.start, chunkEndSec) - chunkStartSec).toFixed(1)}s`);
    }
    cursor = Math.max(cursor, Math.min(r.end, chunkEndSec));
  }
  if (chunkEndSec > cursor + 0.12) {
    active.push(`${(cursor - chunkStartSec).toFixed(1)}s-${(chunkEndSec - chunkStartSec).toFixed(1)}s`);
  }
  // Only add hint if silence intervals actually broke the chunk into sub-windows (or delayed start)
  if (active.length === 0) return '';
  if (active.length === 1 && cursor === chunkStartSec) return '';
  return active.slice(0, 8).join(', ');
}

async function processAudioBufferFast({
  apiKey,
  buffer,
  mimeType,
  options,
  timeOffsetSec = 0,
  chunkIndex = 0,
  speechOnsetSec = 0,
  speechWindowsText = '',
  isChunk = true
}) {
  const b64 = buffer.toString('base64');
  const { mode, captionPace, includeSpeakers, targetLanguage, customVocabulary } = options;

  // HIGH-SPEED SINGLE-PASS PARALLEL ENGINE: 11-20s OGG/Opus chunks + Flash-Lite + FFmpeg acoustic VAD windows
  const prompt = buildTranscriptionPrompt({
    mode,
    targetLanguage,
    includeSpeakers,
    captionPace,
    customVocabulary,
    speechOnsetSec,
    speechWindowsText,
    isChunk,
    chunkIndex
  });
  const reqTimeoutMs = isChunk ? 26000 : 30000;
  const { parsed, modelUsed } = await runWithModelFallback(
    apiKey,
    [
      { inlineData: { mimeType, data: b64 } },
      { text: prompt }
    ],
    null,
    reqTimeoutMs,
    0
  );

  const sanitized = sanitizeSegments(parsed.segments);
  if (sanitized.length > 0 && speechOnsetSec >= 0.35 && sanitized[0].startSeconds < speechOnsetSec - 0.25) {
    const anchoredStart = Math.round(Math.max(0, speechOnsetSec - 0.08) * 1000) / 1000;
    if (anchoredStart < sanitized[0].endSeconds - 0.15) {
      sanitized[0].startSeconds = anchoredStart;
    }
  }

  const segments = tightenSequentialCueSync(
    sanitized.map((s, idx) => ({
      ...s,
      id: idx + 1,
      startSeconds: Math.round((s.startSeconds + timeOffsetSec) * 1000) / 1000,
      endSeconds: Math.round((s.endSeconds + timeOffsetSec) * 1000) / 1000
    }))
  );

  return {
    modelUsed,
    detectedLanguage: String(parsed.detected_language || 'Auto-Detected').trim(),
    summary: String(parsed.summary || '').trim(),
    keyPoints: Array.isArray(parsed.key_points)
      ? parsed.key_points
          .filter(k => k && Number.isFinite(Number(k.timestamp_seconds)) && k.title)
          .map(k => ({
            timestampSeconds: Math.max(0, Number(k.timestamp_seconds) + timeOffsetSec),
            title: String(k.title).trim().slice(0, 140)
          }))
      : [],
    fullTranscript: String(parsed.full_transcript || '').trim() || segments.map(s => s.text).join(' '),
    translatedTranscript: targetLanguage !== 'Original' ? String(parsed.translated_full_transcript || '').trim() : '',
    segments,
    needsEnrichment: false
  };
}

function chooseAdaptiveChunkSeconds(durationSec) {
  if (!Number.isFinite(durationSec) || durationSec <= 0) return 45;
  // Single pass for clips up to 65s avoids multi-request rate contention and tiny tail chunks
  if (durationSec <= 65) return Math.ceil(durationSec) + 10;
  if (durationSec <= 180) {
    const numChunks = Math.max(2, Math.ceil(durationSec / 45));
    return Math.ceil(durationSec / numChunks) + 1;
  }
  const numChunks = Math.ceil(durationSec / 40);
  return Math.ceil(durationSec / numChunks) + 1;
}

async function extractAlignedAudioChunks(ffmpegBin, inputPath, tmpDir, baseTag, scratchFiles, durationSec = 0) {
  const segSec = chooseAdaptiveChunkSeconds(durationSec);
  const profiles = [
    { ext: 'ogg', mimeType: 'audio/ogg', codecArgs: ['-c:a', 'libopus', '-b:a', '16k', '-vbr', 'on', '-application', 'voip'] },
    { ext: 'mp3', mimeType: 'audio/mp3', codecArgs: ['-c:a', 'libmp3lame', '-b:a', '24k'] },
    { ext: 'flac', mimeType: 'audio/flac', codecArgs: ['-c:a', 'flac'] }
  ];

  let stderr = '';
  let csvPath = '';
  let chosen = profiles[0];
  let succeeded = false;

  for (const prof of profiles) {
    csvPath = path.join(tmpDir, `${baseTag}_segments_${prof.ext}.csv`);
    const chunkPattern = path.join(tmpDir, `${baseTag}_seg_%03d.${prof.ext}`);
    scratchFiles.push(csvPath);

    try {
      const res = await runSpawnCapture(
        ffmpegBin,
        [
          '-y', '-i', inputPath,
          '-vn',
          '-af', 'aresample=async=1:first_pts=0,silencedetect=noise=-30dB:d=0.2',
          '-ac', '1', '-ar', '16000',
          ...prof.codecArgs,
          '-f', 'segment', '-segment_time', String(segSec), '-reset_timestamps', '1',
          '-segment_list', csvPath, '-segment_list_type', 'csv',
          chunkPattern
        ],
        60000
      );
      stderr = res.stderr;
      chosen = prof;
      succeeded = true;
      break;
    } catch (profErr) {
      // Track partial files on failed codec attempt
      try {
        for (const f of fs.readdirSync(tmpDir)) {
          if (f.startsWith(`${baseTag}_seg_`)) scratchFiles.push(path.join(tmpDir, f));
        }
      } catch (e) {}
    }
  }

  if (!succeeded) {
    throw new Error('FFmpeg audio segmentation failed for all codecs.');
  }

  const silenceRanges = parseSilencedetectEnds(stderr);
  const chunks = [];
  if (fs.existsSync(csvPath)) {
    const lines = fs.readFileSync(csvPath, 'utf8')
      .split(/\r?\n/)
      .map(l => l.trim())
      .filter(Boolean);
    for (const line of lines) {
      const cols = line.split(',');
      const segName = path.basename(String(cols[0] || '').trim());
      if (!segName) continue;
      const fp = path.join(tmpDir, segName);
      scratchFiles.push(fp);
      if (fs.existsSync(fp)) {
        const buf = await fs.promises.readFile(fp);
        const rawStart = Number.parseFloat(cols[1]);
        const rawEnd = Number.parseFloat(cols[2]);
        const offsetSeconds = Number.isFinite(rawStart) && rawStart >= 0 ? rawStart : chunks.length * segSec;
        const endSeconds = Number.isFinite(rawEnd) && rawEnd > offsetSeconds ? rawEnd : offsetSeconds + segSec;
        if (buf.length > 0) {
          chunks.push({
            buffer: buf,
            offsetSeconds,
            speechOnsetSec: findChunkSpeechOnset(silenceRanges, offsetSeconds),
            speechWindowsText: buildChunkSpeechWindowsHint(silenceRanges, offsetSeconds, endSeconds)
          });
        }
      }
    }
  }

  if (chunks.length === 0) {
    const segFiles = fs.readdirSync(tmpDir)
      .filter(n => n.startsWith(`${baseTag}_seg_`) && n.endsWith(`.${chosen.ext}`))
      .sort();
    for (let i = 0; i < segFiles.length; i++) {
      const fp = path.join(tmpDir, segFiles[i]);
      scratchFiles.push(fp);
      const buf = await fs.promises.readFile(fp);
      const offsetSeconds = i * segSec;
      if (buf.length > 0) {
        chunks.push({
          buffer: buf,
          offsetSeconds,
          speechOnsetSec: findChunkSpeechOnset(silenceRanges, offsetSeconds),
          speechWindowsText: buildChunkSpeechWindowsHint(silenceRanges, offsetSeconds, offsetSeconds + segSec)
        });
      }
    }
  }

  return { chunks, mimeType: chosen.mimeType };
}

async function prepareOptimizedMediaForGemini({ filePath, mimeType, mediaKind, includeVisualContext }) {
  const stat = await fs.promises.stat(filePath);
  // Client-compressed 16kbps Ogg/Opus <= 220KB (~110s) or tiny audio <= 120KB goes straight to inline fast path with 0 FFmpeg overhead
  if (
    mediaKind === 'audio' &&
    (stat.size <= 120 * 1024 || ((mimeType === 'audio/ogg' || mimeType === 'audio/opus') && stat.size <= 220 * 1024))
  ) {
    return null;
  }

  const ffmpegBin = await resolveFfmpegBinary();
  if (!ffmpegBin) return null;

  const scratchFiles = [];
  const baseTag = `pc_opt_${crypto.randomBytes(8).toString('hex')}`;
  const tmpDir = os.tmpdir();

  const isLowCpuContainer = Boolean(process.env.RENDER);
  const ffmpegThreads = isLowCpuContainer ? '2' : '0';

  try {
    const mediaInfo = await probeVideoDimensions(ffmpegBin, filePath);

    // 1. Video without Visual OCR -> Extract PTS-locked 16kHz Mono Opus chunks (~24kbps, 20x lighter than FLAC)
    if (mediaKind === 'video' && !includeVisualContext) {
      const { chunks, mimeType: chunkMime } = await extractAlignedAudioChunks(
        ffmpegBin, filePath, tmpDir, baseTag, scratchFiles, mediaInfo.durationSec
      );
      if (chunks.length > 0) {
        return { mediaKind: 'audio', mimeType: chunkMime, chunks, scratchFiles };
      }
    }

    // 2. Video WITH Visual OCR and > 2.5MB -> Shrink to 512p 1fps ultra-fast MP4 (always fits inline <= 10MB)
    if (mediaKind === 'video' && includeVisualContext && stat.size > 2.5 * 1024 * 1024) {
      const vidPath = path.join(tmpDir, `${baseTag}.mp4`);
      scratchFiles.push(vidPath);
      await runSpawnCapture(
        ffmpegBin,
        [
          '-y', '-i', filePath,
          '-vf', "scale='min(512,iw)':-2,fps=1",
          '-af', 'aresample=async=1:first_pts=0',
          '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '33',
          '-threads', ffmpegThreads,
          '-ac', '1', '-ar', '16000', '-c:a', 'aac', '-b:a', '24k',
          '-movflags', '+faststart',
          vidPath
        ],
        60000
      );
      const vidStat = await fs.promises.stat(vidPath);
      if (vidStat.size > 0 && vidStat.size < stat.size) {
        return {
          mediaKind: 'video',
          mimeType: 'video/mp4',
          filePath: vidPath,
          sizeBytes: vidStat.size,
          scratchFiles
        };
      }
    }

    // 3. Audio (> 100KB or compressed container with possible priming delay) -> PTS-locked Opus chunks
    if (mediaKind === 'audio' && (stat.size > 100 * 1024 || mimeType !== 'audio/wav')) {
      const { chunks, mimeType: chunkMime } = await extractAlignedAudioChunks(
        ffmpegBin, filePath, tmpDir, baseTag, scratchFiles, mediaInfo.durationSec
      );
      if (chunks.length > 0) {
        return { mediaKind: 'audio', mimeType: chunkMime, chunks, scratchFiles };
      }
    }
  } catch (optErr) {
    for (const f of scratchFiles) {
      try { if (fs.existsSync(f)) await fs.promises.unlink(f); } catch (e) {}
    }
    return null;
  }

  for (const f of scratchFiles) {
    try { if (fs.existsSync(f)) await fs.promises.unlink(f); } catch (e) {}
  }
  return null;
}

async function transcribeAndCaptionMedia({ filePath, mimeType, mediaKind, originalName, options = {} }) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }

  const tJobStart = Date.now();
  const targetLanguage = SUPPORTED_LANGUAGES.includes(options.targetLanguage)
    ? options.targetLanguage
    : 'Original';
  const mode = options.mode === 'verbatim' ? 'verbatim' : 'smart';
  const captionPace = options.captionPace === 'short' ? 'short' : 'standard';
  const includeSpeakers = options.includeSpeakers !== false;
  const includeVisualContext = Boolean(options.includeVisualContext);
  const customVocabulary = String(options.customVocabulary || '').replace(/[\r\n<>]/g, ' ').trim().slice(0, 300);

  const cleanOptions = { mode, targetLanguage, includeSpeakers, captionPace, includeVisualContext, customVocabulary };

  let optimized = null;
  let effectivePath = filePath;
  let effectiveMime = mimeType;
  let effectiveKind = mediaKind;

  try {
    optimized = await prepareOptimizedMediaForGemini({
      filePath,
      mimeType,
      mediaKind,
      includeVisualContext
    });

    if (optimized && optimized.filePath) {
      effectivePath = optimized.filePath;
      effectiveMime = optimized.mimeType;
      effectiveKind = optimized.mediaKind;
    }

    const stat = await fs.promises.stat(effectivePath);
    const useInlineFastPath = stat.size <= INLINE_FAST_PATH_BYTES;

    let segments = [];
    let detectedLanguage = 'Auto-Detected';
    let summary = '';
    let keyPoints = [];
    let fullTranscript = '';
    let translatedTranscript = '';
    let modelUsed = 'gemini-3.5-flash-lite';

    // ULTRA-FAST PATH A: Audio chunks or inline audio (FFmpeg PTS-locked FLAC / client WAV)
    if ((optimized && Array.isArray(optimized.chunks)) || (effectiveKind === 'audio' && useInlineFastPath)) {
      let workChunks;
      let chunkMime = effectiveMime;
      if (optimized && Array.isArray(optimized.chunks)) {
        workChunks = optimized.chunks;
        chunkMime = optimized.mimeType;
      } else {
        const fileBuf = await fs.promises.readFile(effectivePath);
        const wavChunks = effectiveMime === 'audio/wav' ? splitPcmWavBuffer(fileBuf, 60) : null;
        workChunks = wavChunks || [{ buffer: fileBuf, offsetSeconds: 0 }];
      }

      const isMultiChunk = workChunks.length > 1;
      const chunkResults = await runWithConcurrency(workChunks, 6, async (chunk, idx) => {
        return processAudioBufferFast({
          apiKey,
          buffer: chunk.buffer,
          mimeType: chunkMime,
          options: cleanOptions,
          timeOffsetSec: chunk.offsetSeconds,
          chunkIndex: idx,
          speechOnsetSec: chunk.speechOnsetSec || 0,
          speechWindowsText: chunk.speechWindowsText || '',
          isChunk: isMultiChunk
        });
      });

      const mergedSegments = [];
      const rawParts = [];
      const fallbackSummaries = [];
      const mergedKeyPoints = [];
      let hasAsrSegments = false;

      for (const cr of chunkResults) {
        if (cr.modelUsed) modelUsed = cr.modelUsed;
        if (cr.rawTranscript) rawParts.push(cr.rawTranscript);
        if (cr.fullTranscript) rawParts.push(cr.fullTranscript);
        if (cr.summary) fallbackSummaries.push(cr.summary);
        if (cr.detectedLanguage && detectedLanguage === 'Auto-Detected') detectedLanguage = cr.detectedLanguage;
        if (Array.isArray(cr.keyPoints)) mergedKeyPoints.push(...cr.keyPoints);
        if (cr.needsEnrichment) hasAsrSegments = true;
        for (const s of (cr.segments || [])) {
          mergedSegments.push({ ...s, id: mergedSegments.length + 1 });
        }
      }

      segments = tightenSequentialCueSync(mergedSegments);
      fullTranscript = rawParts.join(' ').trim() || segments.map(s => s.text).join(' ');
      if (targetLanguage !== 'Original') {
        translatedTranscript = segments.map(s => s.translatedText || '').filter(Boolean).join(' ').trim();
      }
      summary = fallbackSummaries.slice(0, 2).join(' ').trim();
      keyPoints = mergedKeyPoints.map(k => ({
        timestampSeconds: k.timestampSeconds,
        timeLabel: formatDisplayTime(k.timestampSeconds),
        title: k.title
      })).slice(0, 8);

      // Run full enrichment ONLY if per-chunk translation missed segments
      if (hasAsrSegments && segments.length > 0) {
        try {
          const enriched = await enrichTranscriptWithFastLlm({
            apiKey,
            segments,
            targetLanguage,
            mode,
            customVocabulary
          });
          if (enriched.detectedLanguage && enriched.detectedLanguage !== 'Auto-Detected') {
            detectedLanguage = enriched.detectedLanguage;
          }
          if (enriched.summary && !summary) summary = enriched.summary;
          if (Array.isArray(enriched.keyPoints) && enriched.keyPoints.length > 0) {
            keyPoints = enriched.keyPoints;
          }
          for (const seg of segments) {
            const item = enriched.mapById.get(seg.id);
            if (!item) continue;
            if (mode === 'smart' && typeof item.clean_text === 'string' && item.clean_text.trim()) {
              seg.text = item.clean_text.replace(/\s+/g, ' ').trim();
            }
            if (targetLanguage !== 'Original' && typeof item.translated_text === 'string' && item.translated_text.trim()) {
              seg.translatedText = item.translated_text.replace(/\s+/g, ' ').trim();
            }
          }
          fullTranscript = segments.map(s => s.text).join(' ').trim() || fullTranscript;
          if (targetLanguage !== 'Original') {
            translatedTranscript = segments.map(s => s.translatedText || s.text).join(' ').trim();
          }
        } catch (enrichErr) {
          // Non-fatal
        }
      } else if (!summary && fullTranscript) {
        summary = fullTranscript.split(/(?<=[.!?])\s+/).slice(0, 2).join(' ').slice(0, 260);
      }

      if (keyPoints.length === 0 && segments.length > 0) {
        const step = Math.max(1, Math.floor(segments.length / Math.min(3, segments.length)));
        for (let k = 0; k < segments.length && keyPoints.length < 3; k += step) {
          const seg = segments[k];
          keyPoints.push({
            timestampSeconds: seg.startSeconds,
            timeLabel: formatDisplayTime(seg.startSeconds),
            title: String(seg.text || '').split(/\s+/).slice(0, 6).join(' ')
          });
        }
      }
    } else {
      // PATH B: Inline Video <= 10MB OR Large Files API upload (10MB - 100MB)
      const prompt = buildTranscriptionPrompt(cleanOptions);

      if (useInlineFastPath) {
        const b64 = (await fs.promises.readFile(effectivePath)).toString('base64');
        const { parsed, modelUsed: mUsed } = await runWithModelFallback(
          apiKey,
          [
            { inlineData: { mimeType: effectiveMime, data: b64 } },
            { text: prompt }
          ],
          null,
          60000
        );
        modelUsed = mUsed;
        segments = tightenSequentialCueSync(sanitizeSegments(parsed.segments));
        detectedLanguage = String(parsed.detected_language || 'Auto-Detected').trim();
        summary = String(parsed.summary || '').trim();
        fullTranscript = String(parsed.full_transcript || '').trim() || segments.map(s => s.text).join(' ');
        translatedTranscript = targetLanguage !== 'Original' ? String(parsed.translated_full_transcript || '').trim() : '';
        keyPoints = Array.isArray(parsed.key_points)
          ? parsed.key_points
              .filter(k => k && Number.isFinite(Number(k.timestamp_seconds)) && k.title)
              .map(k => ({
                timestampSeconds: Math.max(0, Number(k.timestamp_seconds)),
                timeLabel: formatDisplayTime(Math.max(0, Number(k.timestamp_seconds))),
                title: String(k.title).trim().slice(0, 140)
              }))
          : [];
      } else {
        const ai = new GoogleGenAI({
          apiKey,
          httpOptions: { timeout: 240000, retryOptions: { attempts: 1 } }
        });
        const safeDisplayName = String(originalName || 'media_upload')
          .replace(/[^a-zA-Z0-9._-]/g, '_')
          .slice(0, 80);
        let uploadedFile = null;
        try {
          uploadedFile = await ai.files.upload({
            file: effectivePath,
            config: { mimeType: effectiveMime, displayName: safeDisplayName }
          });
          const activeFile = await waitForGeminiFileActive(ai, uploadedFile.name);
          const fileUri = activeFile.uri || uploadedFile.uri;
          const resolvedMime = activeFile.mimeType || effectiveMime;

          const { parsed, modelUsed: mUsed } = await runWithModelFallback(
            apiKey,
            [
              { fileData: { fileUri, mimeType: resolvedMime } },
              { text: prompt }
            ],
            null,
            120000
          );
          modelUsed = mUsed;
          segments = tightenSequentialCueSync(sanitizeSegments(parsed.segments));
          detectedLanguage = String(parsed.detected_language || 'Auto-Detected').trim();
          summary = String(parsed.summary || '').trim();
          fullTranscript = String(parsed.full_transcript || '').trim() || segments.map(s => s.text).join(' ');
          translatedTranscript = targetLanguage !== 'Original' ? String(parsed.translated_full_transcript || '').trim() : '';
          keyPoints = Array.isArray(parsed.key_points)
            ? parsed.key_points
                .filter(k => k && Number.isFinite(Number(k.timestamp_seconds)) && k.title)
                .map(k => ({
                  timestampSeconds: Math.max(0, Number(k.timestamp_seconds)),
                  timeLabel: formatDisplayTime(Math.max(0, Number(k.timestamp_seconds))),
                  title: String(k.title).trim().slice(0, 140)
                }))
            : [];
        } finally {
          if (uploadedFile && uploadedFile.name) {
            try { await ai.files.delete({ name: uploadedFile.name }); } catch (e) {}
          }
        }
      }
    }

    // Translation safety net
    if (targetLanguage !== 'Original' && segments.length > 0) {
      const checked = await ensureTranslatedSegments(apiKey, segments, targetLanguage, detectedLanguage);
      segments = checked.segments;
      if (!translatedTranscript || translatedTranscript === fullTranscript) {
        translatedTranscript = checked.translatedTranscript;
      }
    }

    const speakersMap = new Map();
    for (const seg of segments) {
      if (!speakersMap.has(seg.speaker)) {
        speakersMap.set(seg.speaker, { id: seg.speaker, label: seg.speaker });
      }
    }

    console.log(`[AI Captions] Completed ${mediaKind} (${originalName}) in ${Date.now() - tJobStart}ms via ${modelUsed} (${segments.length} cues)`);

    const compactResponse = Boolean(options.compact);

    const normalizedResult = {
      modelUsed,
      detectedLanguage,
      targetLanguage,
      mode,
      captionPace,
      includeSpeakers,
      summary,
      keyPoints,
      speakers: Array.from(speakersMap.values()),
      fullTranscript,
      translatedTranscript,
      segments
    };

    const exportTextMode = targetLanguage !== 'Original' ? 'translated' : 'original';

    return {
      ...normalizedResult,
      stats: {
        segmentCount: segments.length,
        speakerCount: normalizedResult.speakers.length,
        wordCount: fullTranscript ? fullTranscript.split(/\s+/).filter(Boolean).length : 0,
        durationSeconds: segments.length > 0 ? segments[segments.length - 1].endSeconds : 0
      },
      ...(compactResponse ? {} : {
        exports: {
          srtOriginal: buildSrt(segments, { textMode: 'original', includeSpeakers }),
          vttOriginal: buildVtt(segments, { textMode: 'original', includeSpeakers }),
          srtTranslated: targetLanguage !== 'Original' ? buildSrt(segments, { textMode: 'translated', includeSpeakers }) : '',
          vttTranslated: targetLanguage !== 'Original' ? buildVtt(segments, { textMode: 'translated', includeSpeakers }) : '',
          srtDual: targetLanguage !== 'Original' ? buildSrt(segments, { textMode: 'dual', includeSpeakers }) : '',
          vttDual: targetLanguage !== 'Original' ? buildVtt(segments, { textMode: 'dual', includeSpeakers }) : '',
          txtTimestamped: buildTranscriptText(normalizedResult, {
            textMode: exportTextMode,
            includeSpeakers,
            includeTimestamps: true
          })
        }
      })
    };
  } finally {
    if (optimized && Array.isArray(optimized.scratchFiles)) {
      for (const f of optimized.scratchFiles) {
        try { if (fs.existsSync(f)) await fs.promises.unlink(f); } catch (e) {}
      }
    }
  }
}

function hexToAssColor(hexColor, alphaHex = '00') {
  const clean = /^#[0-9a-fA-F]{6}$/.test(String(hexColor || ''))
    ? String(hexColor).slice(1)
    : 'FFFFFF';
  const r = clean.slice(0, 2);
  const g = clean.slice(2, 4);
  const b = clean.slice(4, 6);
  const alpha = /^[0-9a-fA-F]{2}$/.test(alphaHex) ? alphaHex : '00';
  return `&H${alpha}${b}${g}${r}`.toUpperCase();
}

function escapeFfmpegSubtitlesPath(filePath) {
  return filePath
    .replace(/\\/g, '/')
    .replace(/:/g, '\\:')
    .replace(/'/g, "\\'");
}

async function probeVideoDimensions(ffmpegBin, videoPath) {
  let fileBytes = 0;
  try {
    fileBytes = fs.statSync(videoPath).size || 0;
  } catch (e) {}
  return new Promise((resolve) => {
    const proc = spawn(ffmpegBin, ['-i', videoPath], { windowsHide: true });
    let stderr = '';
    const timer = setTimeout(() => {
      try { proc.kill('SIGKILL'); } catch (e) {}
      resolve({ width: 1280, height: 720, fps: 30, durationSec: 0, audioCodec: '', bitrateKbps: 0 });
    }, 5000);

    proc.stderr.on('data', chunk => {
      if (stderr.length < 8000) stderr += chunk.toString();
    });
    proc.on('error', () => {
      clearTimeout(timer);
      resolve({ width: 1280, height: 720, fps: 30, durationSec: 0, audioCodec: '', bitrateKbps: 0 });
    });
    proc.on('close', () => {
      clearTimeout(timer);
      const vidLine = stderr.match(/Stream\s+#\d+:\d+[^\n]*Video:[^\n]+/i);
      const audLine = stderr.match(/Stream\s+#\d+:\d+[^\n]*Audio:\s*([a-zA-Z0-9_]+)/i);
      const audioCodec = audLine ? audLine[1].toLowerCase() : '';
      const dimMatch = vidLine ? vidLine[0].match(/,\s*(\d{2,5})x(\d{2,5})(?:[\s,[]|$)/) : null;
      const fpsMatch = vidLine ? vidLine[0].match(/,\s*(\d+(?:\.\d+)?)\s*(?:fps|tbr)/i) : null;
      const durMatch = stderr.match(/Duration:\s*(\d+):(\d{2}):(\d{2}(?:\.\d+)?)/i);
      const brMatch = stderr.match(/bitrate:\s*(\d+)\s*kb\/s/i);
      const durationSec = durMatch
        ? (parseInt(durMatch[1], 10) * 3600) + (parseInt(durMatch[2], 10) * 60) + parseFloat(durMatch[3])
        : 0;
      const safeDur = Number.isFinite(durationSec) && durationSec > 0 ? durationSec : 0;
      const bitrateKbps = brMatch
        ? parseInt(brMatch[1], 10)
        : (safeDur > 0 && fileBytes > 0 ? Math.round((fileBytes * 8) / safeDur / 1000) : 0);
      let width = dimMatch ? parseInt(dimMatch[1], 10) : 1280;
      let height = dimMatch ? parseInt(dimMatch[2], 10) : 720;
      const fps = fpsMatch ? parseFloat(fpsMatch[1]) : 30;
      const rotMatch = stderr.match(/rotation\s+of\s+(-?\d+(?:\.\d+)?)\s+deg/i)
        || stderr.match(/\brotate\s*:\s*(-?\d+(?:\.\d+)?)/i);
      if (rotMatch) {
        const deg = Math.abs(Math.round(parseFloat(rotMatch[1]))) % 180;
        if (deg >= 45 && deg <= 135) {
          const tmp = width;
          width = height;
          height = tmp;
        }
      }
      if (!width || !height || width < 64 || height < 64) {
        resolve({ width: 1280, height: 720, fps: Number.isFinite(fps) && fps > 0 ? fps : 30, durationSec: safeDur, audioCodec, bitrateKbps });
      } else {
        resolve({ width, height, fps: Number.isFinite(fps) && fps > 0 ? fps : 30, durationSec: safeDur, audioCodec, bitrateKbps });
      }
    });
  });
}

function parseAssTimeSec(ts) {
  const m = String(ts || '').trim().match(/^(\d+):(\d{2}):(\d{2}(?:\.\d+)?)$/);
  if (!m) return 0;
  return parseInt(m[1], 10) * 3600 + parseInt(m[2], 10) * 60 + parseFloat(m[3]);
}

function formatAssTimeSec(seconds) {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const totalCs = Math.round(safe * 100);
  const h = Math.floor(totalCs / 360000);
  const m = Math.floor((totalCs % 360000) / 6000);
  const s = Math.floor((totalCs % 6000) / 100);
  const cs = totalCs % 100;
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

function sliceAssForChunk(assDocument, chunkStartSec, chunkEndSec) {
  return String(assDocument || '')
    .split(/\r?\n/)
    .map((line) => {
      if (!line.startsWith('Dialogue:')) return line;
      const m = line.match(/^Dialogue:\s*(\d+),(\d+:\d{2}:\d{2}(?:\.\d+)?),(\d+:\d{2}:\d{2}(?:\.\d+)?),(.*)$/);
      if (!m) return line;
      const sSec = parseAssTimeSec(m[2]);
      const eSec = parseAssTimeSec(m[3]);
      if (eSec <= chunkStartSec || sSec >= chunkEndSec) return null;
      const relStart = Math.max(0, sSec - chunkStartSec);
      const relEnd = Math.max(relStart + 0.04, Math.min(eSec, chunkEndSec) - chunkStartSec);
      return `Dialogue: ${m[1]},${formatAssTimeSec(relStart)},${formatAssTimeSec(relEnd)},${m[4]}`;
    })
    .filter((l) => l !== null)
    .join('\n') + '\n';
}

function srtTimestampToAss(ts) {
  const m = String(ts || '').trim().match(/^(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})$/);
  if (!m) return '0:00:00.00';
  const h = parseInt(m[1], 10);
  const min = parseInt(m[2], 10);
  const sec = parseInt(m[3], 10);
  const ms = parseInt(m[4].padEnd(3, '0').slice(0, 3), 10);
  const totalCs = Math.max(0, Math.round(((h * 3600 + min * 60 + sec) * 1000 + ms) / 10));
  const ah = Math.floor(totalCs / 360000);
  const am = Math.floor((totalCs % 360000) / 6000);
  const as = Math.floor((totalCs % 6000) / 100);
  const acs = totalCs % 100;
  return `${ah}:${String(am).padStart(2, '0')}:${String(as).padStart(2, '0')}.${String(acs).padStart(2, '0')}`;
}

function buildAssFromSrt({ srtContent, width, height, style = {} }) {
  const fontSize = Math.min(48, Math.max(12, Math.round(Number(style.fontSize) || 24)));
  const position = ['top', 'middle', 'bottom'].includes(style.position) ? style.position : 'bottom';
  // True ASS V4+ Numpad Alignment: 8 = Top Center, 5 = Middle Center, 2 = Bottom Center
  const alignment = position === 'top' ? 8 : (position === 'middle' ? 5 : 2);
  const bgStyle = style.bgStyle === 'outline' ? 'outline' : 'box';
  const primaryColor = hexToAssColor(style.textColor || '#FFFFFF', '00');

  const scaleBase = Math.min(height, Math.round(width * 1.15));
  const assFontSize = Math.max(16, Math.round((scaleBase / 720) * fontSize * 1.35));
  const marginLR = Math.max(24, Math.round(width * 0.055));
  const marginV = position === 'middle'
    ? 0
    : position === 'top'
      ? Math.max(16, Math.round(height * 0.05))
      : Math.max(20, Math.round(height * 0.06));

  const outlineColour = bgStyle === 'box' ? '&H42020617' : '&H00000000';
  const backColour = bgStyle === 'box' ? '&H42020617' : '&H80000000';
  const borderStyle = bgStyle === 'box' ? 3 : 1;
  const outline = bgStyle === 'box' ? Math.max(5, Math.round(assFontSize * 0.25)) : Math.max(2, Math.round(assFontSize * 0.09));
  const shadow = bgStyle === 'box' ? 0 : Math.max(1, Math.round(assFontSize * 0.06));
  const fontName = process.platform === 'win32' ? 'Segoe UI' : 'DejaVu Sans';

  const events = [];
  const blocks = String(srtContent || '').trim().split(/\r?\n\s*\r?\n/);
  for (const block of blocks) {
    const lines = block.split(/\r?\n/);
    const timeIdx = lines.findIndex(l => /(\d{1,2}:\d{2}:\d{2}[,.]\d{1,3})\s*-->\s*(\d{1,2}:\d{2}:\d{2}[,.]\d{1,3})/.test(l));
    if (timeIdx === -1) continue;
    const tm = lines[timeIdx].match(/(\d{1,2}:\d{2}:\d{2}[,.]\d{1,3})\s*-->\s*(\d{1,2}:\d{2}:\d{2}[,.]\d{1,3})/);
    const startAss = srtTimestampToAss(tm[1]);
    const endAss = srtTimestampToAss(tm[2]);
    const textBody = lines
      .slice(timeIdx + 1)
      .join('\n')
      .trim()
      .replace(/\{/g, '\\{')
      .replace(/\}/g, '\\}')
      .replace(/\r?\n/g, '\\N');
    if (!textBody) continue;
    events.push(`Dialogue: 0,${startAss},${endAss},Default,,0,0,0,,${textBody}`);
  }

  return [
    '[Script Info]',
    'ScriptType: v4.00+',
    `PlayResX: ${width}`,
    `PlayResY: ${height}`,
    'WrapStyle: 0',
    'ScaledBorderAndShadow: yes',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    `Style: Default,${fontName},${assFontSize},${primaryColor},${primaryColor},${outlineColour},${backColour},-1,0,0,0,100,100,0,0,${borderStyle},${outline},${shadow},${alignment},${marginLR},${marginLR},${marginV},1`,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    ...events
  ].join('\n') + '\n';
}

function runSpawnWithTimeProgress(bin, args, totalDurationSec, onProgress, timeoutMs = 180000) {
  if (typeof onProgress !== 'function' || !Number.isFinite(totalDurationSec) || totalDurationSec <= 0) {
    return runSpawnCapture(bin, args, timeoutMs);
  }
  return new Promise((resolve, reject) => {
    let proc;
    try {
      proc = spawn(bin, args, { windowsHide: true });
    } catch (err) {
      return reject(err);
    }
    let stdout = '';
    let stderr = '';
    let lastPct = -1;
    const timer = setTimeout(() => {
      try { proc.kill('SIGKILL'); } catch (e) {}
      reject(new Error(`Command timed out after ${Math.round(timeoutMs / 1000)}s`));
    }, timeoutMs);

    if (proc.stdout) {
      proc.stdout.on('data', d => { if (stdout.length < 4000) stdout += d.toString(); });
    }
    if (proc.stderr) {
      proc.stderr.on('data', d => {
        const chunk = d.toString();
        if (stderr.length < 4000) stderr += chunk;
        const matches = chunk.match(/time=(\d+):(\d{2}):(\d{2}(?:\.\d+)?)/g);
        if (matches && matches.length > 0) {
          const last = matches[matches.length - 1];
          const m = last.match(/time=(\d+):(\d{2}):(\d{2}(?:\.\d+)?)/);
          if (m) {
            const curSec = parseInt(m[1], 10) * 3600 + parseInt(m[2], 10) * 60 + parseFloat(m[3]);
            const pct = Math.max(0, Math.min(99, Math.round((curSec / totalDurationSec) * 100)));
            if (pct > lastPct) {
              lastPct = pct;
              try { onProgress(pct); } catch (e) {}
            }
          }
        }
      });
    }
    proc.on('error', err => {
      clearTimeout(timer);
      reject(err);
    });
    proc.on('close', code => {
      clearTimeout(timer);
      if (code !== 0) {
        return reject(new Error(stderr.trim() || `Process exited with code ${code}`));
      }
      resolve({ stdout, stderr });
    });
  });
}

async function burnSubtitlesWithFfmpeg({ videoPath, srtContent, style = {}, outputPath, onProgress = null }) {
  const ffmpegBin = await resolveFfmpegBinary();
  if (!ffmpegBin) {
    const err = new Error('FFmpeg is not installed on this host.');
    err.code = 'FFMPEG_UNAVAILABLE';
    throw err;
  }

  const safeSrt = String(srtContent || '').trim();
  if (!safeSrt || safeSrt.length > 1024 * 1024) {
    throw new Error('Subtitle content is empty or exceeds size limit.');
  }

  const tBurnStart = Date.now();
  const { width, height, fps, durationSec, audioCodec, bitrateKbps } = await probeVideoDimensions(ffmpegBin, videoPath);
  const canCopyAudio = !audioCodec || ['aac', 'mp3', 'ac3', 'eac3'].includes(audioCodec);
  const audioArgs = canCopyAudio ? ['-c:a', 'copy'] : ['-c:a', 'aac', '-b:a', '96k'];
  const isFullHd = style.quality === '1080p';
  const targetMaxShort = isFullHd ? 1080 : 720;
  const shortSide = Math.min(width, height);
  let outWidth = width;
  let outHeight = height;
  const baseScaleFps = [];

  if (fps > 34) {
    baseScaleFps.push('fps=30');
  }
  if (shortSide > targetMaxShort) {
    const scaleFactor = targetMaxShort / shortSide;
    outWidth = Math.max(2, Math.round((width * scaleFactor) / 2) * 2);
    outHeight = Math.max(2, Math.round((height * scaleFactor) / 2) * 2);
    baseScaleFps.push(`scale=${outWidth}:${outHeight}:flags=fast_bilinear`);
  }

  const assDocument = buildAssFromSrt({ srtContent: safeSrt, width: outWidth, height: outHeight, style });
  const tempAssPath = path.join(os.tmpdir(), `pc_subs_${crypto.randomBytes(10).toString('hex')}.ass`);
  await fs.promises.writeFile(tempAssPath, assDocument, 'utf8');

  const isLowCpuCloud = Boolean(process.env.RENDER);
  // Constrained cloud containers (e.g. Render 0.1 vCPU / 512MB) suffer CFS thrash with cabac/bframes/multi-thread;
  // tune for 2x faster CPU + capped bitrate + strictly bounded threads (2 threads, 1 filter thread, no multi-process split).
  const defaultMaxKbps = isLowCpuCloud
    ? (isFullHd ? 3000 : 1600)
    : (isFullHd ? 3600 : 1800);
  const floorKbps = isFullHd ? 1400 : 750;
  const ceilKbps = isLowCpuCloud
    ? (isFullHd ? 3400 : 1800)
    : (isFullHd ? 4000 : 2000);
  const targetMaxKbps = bitrateKbps > 0
    ? Math.min(ceilKbps, Math.max(floorKbps, Math.round(bitrateKbps * 0.95)))
    : defaultMaxKbps;
  const maxRate = `${targetMaxKbps}k`;
  const bufSize = `${targetMaxKbps * 2}k`;
  const crfVal = isLowCpuCloud
    ? (isFullHd ? '26' : '27')
    : (isFullHd ? '25' : '26');

  const makeX264Args = (threadsArg = '0') => [
    '-c:v', 'libx264',
    '-preset', 'ultrafast',
    ...(isLowCpuCloud ? ['-tune', 'zerolatency'] : []),
    '-crf', crfVal,
    '-maxrate', maxRate,
    '-bufsize', bufSize,
    '-x264-params', isLowCpuCloud
      ? 'rc-lookahead=0:sync-lookahead=0:bframes=0:ref=1:subme=0:me=dia:trellis=0'
      : 'cabac=1:deblock=1:bframes=2:b-adapt=0:rc-lookahead=4',
    '-pix_fmt', 'yuv420p',
    '-video_track_timescale', '90000',
    '-threads', isLowCpuCloud ? '2' : String(threadsArg),
    '-filter_threads', isLowCpuCloud ? '1' : '2'
  ];

  const parScratch = [];
  const cpuCount = os.cpus()?.length || 2;
  const totalMemGb = os.totalmem() / (1024 ** 3);
  const canParallelSplit = !isLowCpuCloud && durationSec >= 40 && cpuCount >= 6 && totalMemGb >= 3.5 && canCopyAudio;

  try {
    let usedEncoder = 'libx264-superfast';

    if (canParallelSplit) {
      try {
        const workersTarget = Math.min(4, Math.max(2, Math.floor(cpuCount / 3)));
        const segSec = Math.max(5, Math.ceil(durationSec / workersTarget));
        const tag = `pc_par_${crypto.randomBytes(8).toString('hex')}`;
        const tmpDir = os.tmpdir();
        const csvPath = path.join(tmpDir, `${tag}_split.csv`);
        const segPattern = path.join(tmpDir, `${tag}_in_%03d.mp4`);
        parScratch.push(csvPath);

        if (typeof onProgress === 'function') onProgress(8);
        await runSpawnCapture(
          ffmpegBin,
          [
            '-y', '-i', videoPath,
            '-map', '0:v:0', '-an', '-sn', '-dn',
            '-c:v', 'copy',
            '-f', 'segment', '-segment_time', String(segSec), '-reset_timestamps', '1',
            '-segment_list', csvPath, '-segment_list_type', 'csv',
            segPattern
          ],
          60000
        );

        const rows = fs.existsSync(csvPath)
          ? fs.readFileSync(csvPath, 'utf8')
              .trim()
              .split(/\r?\n/)
              .filter(Boolean)
              .map(line => {
                const cols = line.split(',');
                const inPath = path.join(tmpDir, path.basename((cols[0] || '').trim()));
                parScratch.push(inPath);
                return {
                  inPath,
                  startSec: parseFloat(cols[1]) || 0,
                  endSec: parseFloat(cols[2]) || (durationSec + 10)
                };
              })
              .filter(r => fs.existsSync(r.inPath))
          : [];

        if (rows.length >= 2) {
          const threadsPerWorker = Math.max(2, Math.floor(cpuCount / rows.length));
          const partOuts = new Array(rows.length);
          const workerPcts = new Array(rows.length).fill(0);

          await Promise.all(rows.map(async (row, idx) => {
            const pAss = path.join(tmpDir, `${tag}_sub_${idx}.ass`);
            const pOut = path.join(tmpDir, `${tag}_out_${idx}.mp4`);
            parScratch.push(pAss, pOut);
            partOuts[idx] = pOut;

            const chunkAss = sliceAssForChunk(assDocument, row.startSec, row.endSec);
            await fs.promises.writeFile(pAss, chunkAss, 'utf8');
            const filterStr = [...baseScaleFps, `ass='${escapeFfmpegSubtitlesPath(pAss)}'`].join(',');
            const chunkDur = Math.max(1, row.endSec - row.startSec);

            await runSpawnWithTimeProgress(
              ffmpegBin,
              [
                '-y', '-i', row.inPath,
                '-vf', filterStr,
                ...makeX264Args(threadsPerWorker),
                '-an', pOut
              ],
              chunkDur,
              typeof onProgress === 'function'
                ? (pct) => {
                    workerPcts[idx] = pct;
                    const avg = workerPcts.reduce((a, b) => a + b, 0) / rows.length;
                    onProgress(Math.min(92, Math.round(10 + avg * 0.82)));
                  }
                : null,
              180000
            );
          }));

          if (typeof onProgress === 'function') onProgress(94);
          const concatList = path.join(tmpDir, `${tag}_concat.txt`);
          parScratch.push(concatList);
          await fs.promises.writeFile(
            concatList,
            partOuts.map(p => `file '${p.replace(/'/g, "'\\''").replace(/\\/g, '/')}'`).join('\n'),
            'utf8'
          );

          await runSpawnCapture(
            ffmpegBin,
            [
              '-y', '-f', 'concat', '-safe', '0', '-i', concatList,
              '-i', videoPath,
              '-map', '0:v:0', '-map', '1:a:0?',
              '-c', 'copy',
              '-shortest',
              '-movflags', '+faststart',
              outputPath
            ],
            60000
          );

          if (typeof onProgress === 'function') onProgress(100);
          usedEncoder = `parallel-${rows.length}x-libx264-cabac`;
          console.log(`[AI Captions] Burned MP4 (${outWidth}x${outHeight} ${fps > 34 ? '30fps' : `${Math.round(fps)}fps`}) in ${Date.now() - tBurnStart}ms via ${usedEncoder}`);
          return;
        }
      } catch (parErr) {
        // Fallback seamlessly to single-pass encoder if container cannot be stream-copied cleanly
      }
    }

    const filterArg = [...baseScaleFps, `ass='${escapeFfmpegSubtitlesPath(tempAssPath)}'`].join(',');
    await runSpawnWithTimeProgress(
      ffmpegBin,
      [
        '-y',
        '-i', videoPath,
        '-vf', filterArg,
        ...makeX264Args(0),
        '-map', '0:v:0', '-map', '0:a:0?',
        ...audioArgs,
        '-movflags', '+faststart',
        outputPath
      ],
      durationSec,
      typeof onProgress === 'function' ? (pct) => onProgress(Math.min(99, pct)) : null,
      300000
    );
    if (typeof onProgress === 'function') onProgress(100);
    usedEncoder = 'libx264-cabac';

    console.log(`[AI Captions] Burned MP4 (${outWidth}x${outHeight} ${fps > 34 ? '30fps' : `${Math.round(fps)}fps`}) in ${Date.now() - tBurnStart}ms via ${usedEncoder}`);
  } finally {
    try {
      if (fs.existsSync(tempAssPath)) await fs.promises.unlink(tempAssPath);
    } catch (e) {}
    for (const f of parScratch) {
      try { if (fs.existsSync(f)) await fs.promises.unlink(f); } catch (e) {}
    }
  }
}

module.exports = {
  MAX_MEDIA_SIZE_BYTES,
  SUPPORTED_LANGUAGES,
  isSupportedMediaFile,
  normalizeMediaMimeType,
  formatSrtTime,
  formatVttTime,
  formatDisplayTime,
  sanitizeSegments,
  buildSrt,
  buildVtt,
  buildTranscriptText,
  groupWordAnnotationsIntoSegments,
  splitPcmWavBuffer,
  transcribeAndCaptionMedia,
  resolveFfmpegBinary,
  checkFfmpegAvailable,
  warmupConnections,
  burnSubtitlesWithFfmpeg
};
