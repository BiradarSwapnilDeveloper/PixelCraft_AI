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
  httpsAgent: new https.Agent({ keepAlive: true, maxSockets: 16 })
});

try {
  if (typeof net.setDefaultAutoSelectFamily === 'function') {
    net.setDefaultAutoSelectFamily(false);
  }
  dns.setDefaultResultOrder('ipv4first');
} catch (e) {}

const MAX_MEDIA_SIZE_BYTES = 100 * 1024 * 1024; // 100 MB
const INLINE_FAST_PATH_BYTES = 10 * 1024 * 1024; // <= 10 MB uses direct REST inline data (0 Files API delay)
const GEMINI_REST_BASE = 'https://generativelanguage.googleapis.com/v1beta';

// Ordered from fastest / highest Free Tier quota to frontier fallback
const MULTIMODAL_MODEL_CANDIDATES = [
  { model: 'gemini-3.5-flash-lite', thinkingLevel: 'MINIMAL', maxOutputTokens: 16384 },
  { model: 'gemini-flash-lite-latest', thinkingLevel: 'MINIMAL', maxOutputTokens: 16384 },
  { model: 'gemini-3.5-flash', thinkingLevel: 'LOW', maxOutputTokens: 32768 },
  { model: 'gemini-3.8-flash', thinkingLevel: 'LOW', maxOutputTokens: 32768 },
  { model: 'gemini-4-hydrogen', thinkingLevel: 'LOW', maxOutputTokens: 65536 }
];

const modelCooldownUntil = new Map();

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

let cachedFfmpegAvailable = null;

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
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      return JSON.parse(cleaned.slice(firstBrace, lastBrace + 1));
    }
    throw new Error('Failed to parse structured JSON output from Gemini.');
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

function groupWordAnnotationsIntoSegments(annotations, captionPace = 'standard', includeSpeakers = true, timeOffsetSec = 0) {
  if (!Array.isArray(annotations) || annotations.length === 0) return [];
  const words = annotations
    .filter(a => a && a.type === 'word_info' && String(a.text || '').trim())
    .map(a => ({
      text: String(a.text).trim(),
      start: parseOffsetSeconds(a.start_offset) + timeOffsetSec,
      end: Math.max(parseOffsetSeconds(a.end_offset), parseOffsetSeconds(a.start_offset) + 0.08) + timeOffsetSec,
      speaker: normalizeSpeakerTag(a.speaker, includeSpeakers)
    }));

  if (words.length === 0) return [];

  const maxWords = captionPace === 'short' ? 4 : 11;
  const maxChars = captionPace === 'short' ? 28 : 68;
  const maxDur = captionPace === 'short' ? 2.2 : 5.0;
  const gapBreak = captionPace === 'short' ? 0.65 : 0.9;
  const minSentenceWords = captionPace === 'short' ? 2 : 4;

  const groups = [];
  let cur = [];

  const flush = () => {
    if (!cur.length) return;
    groups.push({
      startSeconds: Math.round(cur[0].start * 1000) / 1000,
      endSeconds: Math.round(Math.max(cur[cur.length - 1].end, cur[0].start + 0.35) * 1000) / 1000,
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

    if (
      speakerChanged ||
      gap > gapBreak ||
      cur.length >= maxWords ||
      curTextLen > maxChars ||
      curDur > maxDur ||
      (prevEndedSentence && cur.length >= minSentenceWords)
    ) {
      flush();
    }
    cur.push(w);
  }
  flush();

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
  const msg = extractGeminiErrorMessage(err).toLowerCase();
  return (
    status === 429 ||
    status === 503 ||
    status === 500 ||
    status === 404 ||
    msg.includes('429') ||
    msg.includes('quota') ||
    msg.includes('rate limit') ||
    msg.includes('resource_exhausted') ||
    msg.includes('not found') ||
    msg.includes('overloaded') ||
    msg.includes('high demand') ||
    msg.includes('timed out') ||
    msg.includes('timeout')
  );
}

function getCooldownDurationMs(err) {
  const status = err?.response?.status || err?.status || err?.statusCode;
  const msg = extractGeminiErrorMessage(err).toLowerCase();
  if (msg.includes('perday') || msg.includes('per day') || msg.includes('daily')) {
    return 5 * 60 * 1000; // 5 min cooldown for exhausted daily quota
  }
  if (status === 429 || status === 503 || msg.includes('high demand') || msg.includes('quota')) {
    return 25 * 1000; // 25s cooldown for RPM / transient demand spikes
  }
  return 0;
}

function getAvailableModelCandidates(preferredOffset = 0) {
  const now = Date.now();
  const ready = MULTIMODAL_MODEL_CANDIDATES.filter(c => (modelCooldownUntil.get(c.model) || 0) <= now);
  const pool = ready.length > 0 ? ready : MULTIMODAL_MODEL_CANDIDATES;
  if (preferredOffset > 0 && pool.length > 1) {
    const rot = preferredOffset % Math.min(2, pool.length);
    return [...pool.slice(rot), ...pool.slice(0, rot)];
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
    customVocabulary = ''
  } = options;

  const isTranslated = targetLanguage && targetLanguage !== 'Original';
  const langInstruction = targetLanguage === 'Roman Urdu'
    ? 'Roman Urdu (Urdu/Hindi written naturally in Latin/English script)'
    : targetLanguage;

  const paceRule = captionPace === 'short'
    ? 'Split captions into snappy short-form cues (2-6 words per cue, 1.0-2.8s each).'
    : 'Split captions into natural subtitle phrases (1-2 short lines, 2.0-6.0s each).';

  const modeRule = mode === 'verbatim'
    ? 'Preserve exact spoken words verbatim.'
    : 'Clean filler sounds ("um", "uh") and punctuate naturally while preserving exact meaning.';

  const speakerRule = includeSpeakers
    ? 'Identify distinct speakers consistently (e.g. "Speaker 1", "Speaker 2").'
    : 'Use "Speaker 1" for all segments.';

  const translationRule = isTranslated
    ? `Translate EVERY segment accurately into ${langInstruction} in "translated_text", and put the full translation in "translated_full_transcript".`
    : 'Set "translated_text" and "translated_full_transcript" to "".';

  const vocabRule = customVocabulary ? `Preferred terms/names: ${customVocabulary}.` : '';

  return [
    'Transcribe this media accurately and return VALID JSON ONLY (no markdown) matching this exact structure:',
    '{"detected_language":"English","summary":"2-sentence summary","key_points":[{"timestamp_seconds":0,"title":"Topic"}],"full_transcript":"...","translated_full_transcript":"...","segments":[{"start_seconds":0.0,"end_seconds":3.2,"speaker":"Speaker 1","text":"...","translated_text":"..."}]}',
    modeRule,
    paceRule,
    speakerRule,
    translationRule,
    vocabRule,
    'Handle Hindi/Urdu/English/Hinglish code-switching faithfully. Never hallucinate speech if silent (return empty segments).'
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
  const res = await geminiHttpClient.post(
    `${GEMINI_REST_BASE}/models/${modelCfg.model}:streamGenerateContent?alt=sse`,
    {
      contents: [{ role: 'user', parts }],
      generationConfig: {
        temperature: 0.1,
        maxOutputTokens: modelCfg.maxOutputTokens || 16384,
        responseMimeType: 'application/json',
        thinkingConfig: { thinkingLevel: modelCfg.thinkingLevel || 'MINIMAL' }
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
    try {
      const parsed = await callGenerateContentRest({ apiKey, modelCfg: cfg, parts, timeoutMs });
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
 * Fast text-only enrichment pass after ultra-fast gemini-3.5-transcribe ASR:
 * Produces detected_language, summary, key_points, cleaned transcript (if smart mode), and translations.
 */
async function enrichTranscriptWithFastLlm({ apiKey, segments, rawTranscript, targetLanguage, mode, customVocabulary = '' }) {
  const hasTranslation = targetLanguage && targetLanguage !== 'Original';
  const langInstruction = targetLanguage === 'Roman Urdu'
    ? 'Roman Urdu (Urdu/Hindi written naturally in Latin/English alphabet)'
    : targetLanguage;

  const compactInput = segments.map(s => ({
    id: s.id,
    t: Math.round(s.startSeconds * 10) / 10,
    text: s.text
  }));

  const schema = {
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
      items: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            id: { type: 'number' },
            ...(mode === 'smart' ? { clean_text: { type: 'string' } } : {}),
            ...(hasTranslation ? { translated_text: { type: 'string' } } : {})
          },
          required: [
            'id',
            ...(mode === 'smart' ? ['clean_text'] : []),
            ...(hasTranslation ? ['translated_text'] : [])
          ]
        }
      }
    },
    required: ['detected_language', 'summary', 'key_points', 'items']
  };

  const vocabNote = customVocabulary
    ? `Preferred spelling if matched: ${customVocabulary}.`
    : '';

  const prompt = [
    `Analyze these timestamped speech segments (${rawTranscript.length} chars).`,
    '1. Set detected_language and a 2-sentence summary.',
    '2. Set 2-4 key_points using exact timestamps from t.',
    mode === 'smart'
      ? `3. In items[].clean_text, fix punctuation/capitalization & remove fillers (um/uh). ${vocabNote}`
      : '',
    hasTranslation
      ? `4. Translate EVERY item accurately into ${langInstruction} in items[].translated_text.`
      : '',
    `Segments:\n${JSON.stringify(compactInput)}`
  ].filter(Boolean).join('\n');

  const { parsed, modelUsed } = await runWithModelFallback(apiKey, [{ text: prompt }], schema, 30000);
  return { parsed, modelUsed };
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

  while (state === 'PROCESSING' || state === '') {
    if (Date.now() - startMs > timeoutMs) {
      throw new Error('Media processing timed out while preparing file on Gemini Files API.');
    }
    await new Promise(resolve => setTimeout(resolve, 2000));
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

async function processAudioBufferFast({ apiKey, buffer, mimeType, options, timeOffsetSec = 0, chunkIndex = 0 }) {
  const b64 = buffer.toString('base64');
  const { mode, captionPace, includeSpeakers, targetLanguage, customVocabulary } = options;

  // Single-pass ultra-fast streaming JSON path (5-12s vs 2-pass 30-70s)
  const prompt = buildTranscriptionPrompt({ mode, targetLanguage, includeSpeakers, captionPace, customVocabulary });
  const { parsed, modelUsed } = await runWithModelFallback(
    apiKey,
    [
      { inlineData: { mimeType, data: b64 } },
      { text: prompt }
    ],
    null,
    40000,
    chunkIndex
  );

  const segments = sanitizeSegments(parsed.segments).map((s, idx) => ({
    ...s,
    id: idx + 1,
    startSeconds: Math.round((s.startSeconds + timeOffsetSec) * 1000) / 1000,
    endSeconds: Math.round((s.endSeconds + timeOffsetSec) * 1000) / 1000
  }));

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

async function transcribeAndCaptionMedia({ filePath, mimeType, mediaKind, originalName, options = {} }) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }

  const targetLanguage = SUPPORTED_LANGUAGES.includes(options.targetLanguage)
    ? options.targetLanguage
    : 'Original';
  const mode = options.mode === 'verbatim' ? 'verbatim' : 'smart';
  const captionPace = options.captionPace === 'short' ? 'short' : 'standard';
  const includeSpeakers = options.includeSpeakers !== false;
  const includeVisualContext = Boolean(options.includeVisualContext);
  const customVocabulary = String(options.customVocabulary || '').replace(/[\r\n<>]/g, ' ').trim().slice(0, 300);

  const cleanOptions = { mode, targetLanguage, includeSpeakers, captionPace, includeVisualContext, customVocabulary };

  const stat = await fs.promises.stat(filePath);
  const useInlineFastPath = stat.size <= INLINE_FAST_PATH_BYTES;

  let segments = [];
  let detectedLanguage = 'Auto-Detected';
  let summary = '';
  let keyPoints = [];
  let fullTranscript = '';
  let translatedTranscript = '';
  let modelUsed = 'gemini-3.5-flash-lite';

  // ULTRA-FAST PATH A: Audio inline (including client-extracted PCM WAV from video!)
  if (mediaKind === 'audio' && useInlineFastPath) {
    const fileBuf = await fs.promises.readFile(filePath);
    const wavChunks = mimeType === 'audio/wav' ? splitPcmWavBuffer(fileBuf, 150) : null;
    const workChunks = wavChunks || [{ buffer: fileBuf, offsetSeconds: 0 }];

    const chunkResults = await runWithConcurrency(workChunks, 2, async (chunk, idx) => {
      return processAudioBufferFast({
        apiKey,
        buffer: chunk.buffer,
        mimeType,
        options: cleanOptions,
        timeOffsetSec: chunk.offsetSeconds,
        chunkIndex: idx
      });
    });

    const anyNeedsEnrichment = chunkResults.some(r => r.needsEnrichment);
    const mergedSegments = [];
    const rawParts = [];
    const fallbackSummaries = [];
    const mergedKeyPoints = [];

    for (const cr of chunkResults) {
      if (cr.modelUsed) modelUsed = cr.modelUsed;
      if (cr.rawTranscript) rawParts.push(cr.rawTranscript);
      if (cr.fullTranscript) rawParts.push(cr.fullTranscript);
      if (cr.summary) fallbackSummaries.push(cr.summary);
      if (cr.detectedLanguage && detectedLanguage === 'Auto-Detected') detectedLanguage = cr.detectedLanguage;
      if (Array.isArray(cr.keyPoints)) mergedKeyPoints.push(...cr.keyPoints);
      for (const s of (cr.segments || [])) {
        mergedSegments.push({ ...s, id: mergedSegments.length + 1 });
      }
    }

    segments = mergedSegments;
    fullTranscript = rawParts.join(' ').trim() || segments.map(s => s.text).join(' ');

    if (segments.length > 0 && anyNeedsEnrichment) {
      try {
        const enriched = await enrichTranscriptWithFastLlm({
          apiKey,
          segments,
          rawTranscript: fullTranscript,
          targetLanguage,
          mode,
          customVocabulary
        });
        const ep = enriched.parsed;
        if (ep.detected_language) detectedLanguage = String(ep.detected_language).trim();
        if (ep.summary) summary = String(ep.summary).trim();
        if (Array.isArray(ep.key_points)) {
          keyPoints = ep.key_points
            .filter(k => k && Number.isFinite(Number(k.timestamp_seconds)) && k.title)
            .map(k => ({
              timestampSeconds: Math.max(0, Number(k.timestamp_seconds)),
              timeLabel: formatDisplayTime(Math.max(0, Number(k.timestamp_seconds))),
              title: String(k.title).trim().slice(0, 140)
            }));
        }
        const byId = new Map();
        if (Array.isArray(ep.items)) {
          for (const it of ep.items) {
            if (it && it.id != null) byId.set(Number(it.id), it);
          }
        }
        segments = segments.map(s => {
          const match = byId.get(s.id);
          return {
            ...s,
            text: (match && match.clean_text && mode === 'smart') ? String(match.clean_text).trim() : s.text,
            translatedText: (targetLanguage !== 'Original' && match && match.translated_text)
              ? String(match.translated_text).trim()
              : s.translatedText
          };
        });
        if (mode === 'smart') {
          fullTranscript = segments.map(s => s.text).join(' ').trim();
        }
        if (targetLanguage !== 'Original') {
          translatedTranscript = segments.map(s => s.translatedText).filter(Boolean).join(' ').trim();
        }
        modelUsed = `${modelUsed} + ${enriched.modelUsed}`;
      } catch (enrichErr) {
        summary = fallbackSummaries.join(' ').trim() || `Transcribed ${segments.length} segments.`;
      }
    } else {
      summary = fallbackSummaries.join(' ').trim();
      keyPoints = mergedKeyPoints.map(k => ({
        timestampSeconds: k.timestampSeconds,
        timeLabel: formatDisplayTime(k.timestampSeconds),
        title: k.title
      }));
    }
  } else {
    // PATH B: Inline Video <= 10MB OR Large Files API upload (10MB - 100MB)
    const prompt = buildTranscriptionPrompt(cleanOptions);
    const schema = buildTranscriptionSchema(targetLanguage !== 'Original');

    if (useInlineFastPath) {
      const b64 = (await fs.promises.readFile(filePath)).toString('base64');
      const { parsed, modelUsed: mUsed } = await runWithModelFallback(
        apiKey,
        [
          { inlineData: { mimeType, data: b64 } },
          { text: prompt }
        ],
        schema,
        90000
      );
      modelUsed = mUsed;
      segments = sanitizeSegments(parsed.segments);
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
      // > 10MB up to 100MB via Files API + direct generateContent REST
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
          file: filePath,
          config: { mimeType, displayName: safeDisplayName }
        });
        const activeFile = await waitForGeminiFileActive(ai, uploadedFile.name);
        const fileUri = activeFile.uri || uploadedFile.uri;
        const resolvedMime = activeFile.mimeType || mimeType;

        const { parsed, modelUsed: mUsed } = await runWithModelFallback(
          apiKey,
          [
            { fileData: { fileUri, mimeType: resolvedMime } },
            { text: prompt }
          ],
          schema,
          180000
        );
        modelUsed = mUsed;
        segments = sanitizeSegments(parsed.segments);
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
  };
}

async function checkFfmpegAvailable() {
  if (cachedFfmpegAvailable !== null) {
    return cachedFfmpegAvailable;
  }
  return new Promise((resolve) => {
    try {
      const proc = spawn('ffmpeg', ['-version'], { windowsHide: true });
      proc.on('error', () => {
        cachedFfmpegAvailable = false;
        resolve(false);
      });
      proc.on('close', (code) => {
        cachedFfmpegAvailable = code === 0;
        resolve(cachedFfmpegAvailable);
      });
    } catch (e) {
      cachedFfmpegAvailable = false;
      resolve(false);
    }
  });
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

async function burnSubtitlesWithFfmpeg({ videoPath, srtContent, style = {}, outputPath }) {
  const available = await checkFfmpegAvailable();
  if (!available) {
    const err = new Error('FFmpeg is not installed on this host.');
    err.code = 'FFMPEG_UNAVAILABLE';
    throw err;
  }

  const safeSrt = String(srtContent || '').trim();
  if (!safeSrt || safeSrt.length > 1024 * 1024) {
    throw new Error('Subtitle content is empty or exceeds size limit.');
  }

  const fontSize = Math.min(48, Math.max(12, Math.round(Number(style.fontSize) || 22)));
  const position = ['top', 'middle', 'bottom'].includes(style.position) ? style.position : 'bottom';
  const alignment = position === 'top' ? 8 : (position === 'middle' ? 5 : 2);
  const marginV = position === 'middle' ? 0 : 28;
  const bgStyle = style.bgStyle === 'outline' ? 'outline' : 'box';
  const primaryColor = hexToAssColor(style.textColor || '#FFFFFF', '00');
  const backColor = bgStyle === 'box' ? '&H66000000' : '&H80000000';
  const borderStyle = bgStyle === 'box' ? 3 : 1;
  const outline = bgStyle === 'box' ? 1 : 2;
  const shadow = bgStyle === 'box' ? 0 : 1;

  const tempSrtPath = path.join(os.tmpdir(), `pc_subs_${crypto.randomBytes(10).toString('hex')}.srt`);
  await fs.promises.writeFile(tempSrtPath, safeSrt + '\n', 'utf8');

  try {
    const escapedPath = escapeFfmpegSubtitlesPath(tempSrtPath);
    const forceStyle = [
      'FontName=DejaVu Sans',
      `FontSize=${fontSize}`,
      `PrimaryColour=${primaryColor}`,
      `OutlineColour=&H80000000`,
      `BackColour=${backColor}`,
      `BorderStyle=${borderStyle}`,
      `Outline=${outline}`,
      `Shadow=${shadow}`,
      `Alignment=${alignment}`,
      `MarginV=${marginV}`
    ].join(',');

    const filterArg = `subtitles='${escapedPath}':force_style='${forceStyle}'`;

    await new Promise((resolve, reject) => {
      const args = [
        '-y',
        '-i', videoPath,
        '-vf', filterArg,
        '-c:v', 'libx264',
        '-preset', 'veryfast',
        '-crf', '23',
        '-c:a', 'copy',
        '-movflags', '+faststart',
        outputPath
      ];

      const proc = spawn('ffmpeg', args, { windowsHide: true });
      let stderr = '';
      const timer = setTimeout(() => {
        try { proc.kill('SIGKILL'); } catch (e) {}
        reject(new Error('FFmpeg subtitle burn-in timed out after 5 minutes.'));
      }, 300000);

      proc.stderr.on('data', chunk => {
        if (stderr.length < 4000) stderr += chunk.toString();
      });

      proc.on('error', err => {
        clearTimeout(timer);
        reject(err);
      });

      proc.on('close', code => {
        clearTimeout(timer);
        if (code !== 0) {
          return reject(new Error(`FFmpeg failed (code ${code}): ${stderr.slice(-400)}`));
        }
        resolve();
      });
    });
  } finally {
    try {
      if (fs.existsSync(tempSrtPath)) await fs.promises.unlink(tempSrtPath);
    } catch (e) {}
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
  checkFfmpegAvailable,
  burnSubtitlesWithFfmpeg
};
