const https = require('https');
const axios = require('axios');

const ipv4HttpsAgent = new https.Agent({ family: 4 });

let lastTelegramResult = {
  ok: null,
  at: null,
  source: 'none',
  botUsername: '',
  statusCode: null,
  error: '',
  hint: ''
};

const TELEGRAM_BOT_TOKEN_PATTERN = /^\d{5,15}:[A-Za-z0-9_-]{20,128}$/;

function cleanCredential(val) {
  return String(val ?? '').replace(/["']/g, '').trim();
}

function isValidBotTokenFormat(val) {
  return TELEGRAM_BOT_TOKEN_PATTERN.test(cleanCredential(val));
}

function redactTelegramSecret(text, token = '') {
  let out = String(text ?? '');
  const cleanTok = cleanCredential(token);
  if (cleanTok) {
    out = out.split(cleanTok).join('[REDACTED]');
  }
  return out.replace(/bot\d{5,15}:[A-Za-z0-9_-]{10,}/g, 'bot[REDACTED]');
}

function maskSecret(val) {
  const s = cleanCredential(val);
  if (!s) return '';
  if (s.length <= 10) return '••••••';
  return `${s.slice(0, 6)}••••••${s.slice(-4)}`;
}

async function resolveTelegramCredentials(override = {}) {
  const overrideToken = cleanCredential(override.botToken);
  const overrideChatId = cleanCredential(override.chatId);
  if (overrideToken && overrideChatId) {
    return { token: overrideToken, chatId: overrideChatId, source: 'override', hasOverrideToken: true, hasOverrideChatId: true };
  }
  // Never fall back to saved Vault/Env tokens or chat IDs when the caller explicitly supplied a new bot token
  if (overrideToken) {
    return { token: overrideToken, chatId: '', source: 'override', hasOverrideToken: true, hasOverrideChatId: false };
  }

  let vaultToken = '';
  let vaultChatId = '';
  try {
    const telemetryStore = require('./telemetryStore');
    if (typeof telemetryStore.getRawTelegramOverrides === 'function') {
      const v = await telemetryStore.getRawTelegramOverrides();
      vaultToken = cleanCredential(v && v.botToken);
      vaultChatId = cleanCredential(v && v.chatId);
    }
  } catch (e) { }

  const envToken = cleanCredential(process.env.TELEGRAM_BOT_TOKEN);
  const envChatId = cleanCredential(process.env.TELEGRAM_CHAT_ID);

  const token = vaultToken || envToken;
  if (overrideChatId) {
    const source = vaultToken ? 'override+vault' : (envToken ? 'override+env' : 'override');
    return { token, chatId: overrideChatId, source, hasEnvToken: Boolean(envToken), hasEnvChatId: Boolean(envChatId), hasVaultToken: Boolean(vaultToken), hasVaultChatId: Boolean(vaultChatId), hasOverrideToken: false, hasOverrideChatId: true };
  }
  const chatId = vaultChatId || envChatId;
  const source = (vaultToken || vaultChatId)
    ? ((vaultToken && vaultChatId) ? 'vault' : 'vault+env')
    : ((envToken && envChatId) ? 'env' : 'missing');

  return { token, chatId, source, hasEnvToken: Boolean(envToken), hasEnvChatId: Boolean(envChatId), hasVaultToken: Boolean(vaultToken), hasVaultChatId: Boolean(vaultChatId), hasOverrideToken: false, hasOverrideChatId: false };
}

function explainTelegramError(statusCode, description = '') {
  const desc = String(description || '');
  const low = desc.toLowerCase();
  if (statusCode === 401 || low.includes('unauthorized') || (low.includes('not found') && low.includes('token'))) {
    return 'Bot Token invalid hai. @BotFather se token check/regenerate karein.';
  }
  if (low.includes("bots can't send messages to bots") || low.includes('bot cannot send')) {
    return 'Aapne Bot ka Username daala hai! Telegram bot khud ko message nahi bhej sakta — Box 2 me apna numeric Personal Chat ID daalein (jaise @userinfobot se milta hai) ya "Auto-Detect Chat ID" click karein.';
  }
  if (low.includes('chat not found')) {
    return 'Chat ID galat hai ya aapne Telegram app me apne bot ko open karke /start nahi bheja. Agar aapne @BotUsername daala hai to uski jagah apna numeric Chat ID daalein ya "Auto-Detect Chat ID" click karein.';
  }
  if (statusCode === 403 || low.includes('blocked by the user') || low.includes('kicked')) {
    return 'Telegram bot user/group se blocked hai. Bot ko unblock karein aur /start bhejein.';
  }
  if (low.includes('can\'t parse entities') || low.includes('parse')) {
    return 'HTML formatting error in message payload.';
  }
  if (low.includes('etimedout') || low.includes('econnreset') || low.includes('enotfound') || low.includes('timeout')) {
    return 'Network/DNS timeout reaching api.telegram.org. Server internet/firewall check karein.';
  }
  return desc || 'Telegram request failed.';
}

function isBotUsernameInput(chatIdVal, botUsername = '') {
  const clean = cleanCredential(chatIdVal);
  if (!clean || /^-?\d+$/.test(clean)) return false;
  const noAt = clean.replace(/^@+/, '');
  if (botUsername && noAt.toLowerCase() === String(botUsername).replace(/^@+/, '').toLowerCase()) {
    return true;
  }
  return /^@?[a-z0-9_]{3,}bot$/i.test(clean);
}

async function postTelegramWithRetry(url, payload) {
  const attempt = async () => axios.post(url, payload, {
    timeout: 7500,
    httpsAgent: ipv4HttpsAgent
  });
  try {
    return await attempt();
  } catch (err) {
    const code = err && (err.code || err.response?.status);
    const transient = code === 'ECONNRESET' || code === 'ETIMEDOUT' || code === 'EAI_AGAIN' || code === 429;
    if (transient) {
      await new Promise(r => setTimeout(r, 600));
      return await attempt();
    }
    throw err;
  }
}

async function sendTelegramAlertDetailed(message, options = {}) {
  const creds = await resolveTelegramCredentials(options);
  if (!creds.token || !creds.chatId) {
    const missingParts = [];
    if (!creds.token) missingParts.push('TELEGRAM_BOT_TOKEN');
    if (!creds.chatId) missingParts.push('TELEGRAM_CHAT_ID');
    const result = {
      ok: false,
      at: new Date().toISOString(),
      source: creds.source,
      botUsername: '',
      statusCode: null,
      error: `Missing ${missingParts.join(' & ')}`,
      hint: 'Set TELEGRAM_BOT_TOKEN & TELEGRAM_CHAT_ID in .env / Render Env OR save them directly in Control Room Vault.'
    };
    lastTelegramResult = result;
    console.warn(`⚠️ Telegram Alert Warning: ${result.error}`);
    return result;
  }

  if (!isValidBotTokenFormat(creds.token)) {
    const result = {
      ok: false,
      step: 'tokenFormat',
      at: new Date().toISOString(),
      source: creds.source,
      botUsername: '',
      statusCode: null,
      error: 'Invalid TELEGRAM_BOT_TOKEN format.',
      hint: 'Paste the full Bot Token from @BotFather (format: 123456789:ABC..., without quotes or @username).'
    };
    if (!creds.hasOverrideToken) lastTelegramResult = result;
    console.warn(`⚠️ Telegram Alert Warning: ${result.error}`);
    return result;
  }

  const url = `https://api.telegram.org/bot${creds.token}/sendMessage`;
  const payload = {
    chat_id: creds.chatId,
    text: String(message || '').slice(0, 4096),
    parse_mode: options.parseMode || 'HTML',
    disable_web_page_preview: options.disableWebPagePreview !== undefined ? Boolean(options.disableWebPagePreview) : true
  };

  try {
    const response = await postTelegramWithRetry(url, payload);
    if (response.data && response.data.ok) {
      const chat = response.data.result && response.data.result.chat;
      const result = {
        ok: true,
        at: new Date().toISOString(),
        source: creds.source,
        botUsername: lastTelegramResult.botUsername || '',
        messageId: (response.data.result && response.data.result.message_id) || null,
        chatLabel: chat ? (chat.username ? `@${chat.username}` : (chat.title || String(chat.id))) : '',
        statusCode: 200,
        error: '',
        hint: 'Telegram alert delivered successfully.'
      };
      lastTelegramResult = result;
      return result;
    }

    const desc = redactTelegramSecret((response.data && response.data.description) || 'Unknown Telegram API response', creds.token);
    const code = (response.data && response.data.error_code) || response.status || 400;
    const result = {
      ok: false,
      at: new Date().toISOString(),
      source: creds.source,
      botUsername: lastTelegramResult.botUsername || '',
      statusCode: code,
      error: desc,
      hint: explainTelegramError(code, desc)
    };
    if (!creds.hasOverrideToken) lastTelegramResult = result;
    console.error('❌ Telegram alert failed:', desc);
    return result;
  } catch (error) {
    const statusCode = (error.response && error.response.status) || null;
    const desc = redactTelegramSecret((error.response && error.response.data && error.response.data.description) || error.message || 'Request failed', creds.token);
    const result = {
      ok: false,
      at: new Date().toISOString(),
      source: creds.source,
      botUsername: lastTelegramResult.botUsername || '',
      statusCode,
      error: desc,
      hint: explainTelegramError(statusCode, desc)
    };
    if (!creds.hasOverrideToken) lastTelegramResult = result;
    console.error('❌ Telegram alert error:', desc);
    return result;
  }
}

/**
 * Sends a Telegram notification alert (legacy boolean interface preserved)
 * @param {string} message - Message text (HTML formatting supported)
 * @param {object} options - Optional config { parseMode, disableWebPagePreview, botToken, chatId }
 * @returns {Promise<boolean>}
 */
async function sendTelegramAlert(message, options = {}) {
  if (process.env.NODE_ENV === 'test' && !options.allowInTest) return false;
  const res = await sendTelegramAlertDetailed(message, options);
  return Boolean(res && res.ok);
}

async function sendTelegramRuleAlert(ruleKey, message, options = {}) {
  if (process.env.NODE_ENV === 'test' && !options.allowInTest) return false;
  try {
    const telemetryStore = require('./telemetryStore');
    const cfg = await telemetryStore.getConfig();
    const rules = (cfg && cfg.telegramRules) || {};
    if (ruleKey && !options.force && rules[ruleKey] === false) {
      return false;
    }
  } catch (e) { }
  return sendTelegramAlert(message, options);
}

async function sendTelegramLocationDetailed(latitude, longitude, options = {}) {
  const lat = Number(latitude);
  const lon = Number(longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
    return {
      ok: false,
      step: 'coordinates',
      at: new Date().toISOString(),
      statusCode: null,
      error: 'Invalid latitude/longitude coordinates.',
      hint: 'Latitude must be between -90..90 and longitude between -180..180.'
    };
  }

  const creds = await resolveTelegramCredentials(options);
  if (!creds.token || !creds.chatId) {
    const missingParts = [];
    if (!creds.token) missingParts.push('TELEGRAM_BOT_TOKEN');
    if (!creds.chatId) missingParts.push('TELEGRAM_CHAT_ID');
    return {
      ok: false,
      step: 'credentials',
      at: new Date().toISOString(),
      source: creds.source,
      statusCode: null,
      error: `Missing ${missingParts.join(' & ')}`,
      hint: 'Set TELEGRAM_BOT_TOKEN & TELEGRAM_CHAT_ID in .env / Render Env OR save them directly in Control Room Vault.'
    };
  }

  if (!isValidBotTokenFormat(creds.token)) {
    return {
      ok: false,
      step: 'tokenFormat',
      at: new Date().toISOString(),
      source: creds.source,
      statusCode: null,
      error: 'Invalid TELEGRAM_BOT_TOKEN format.',
      hint: 'Paste the full Bot Token from @BotFather (format: 123456789:ABC..., without quotes or @username).'
    };
  }

  const url = `https://api.telegram.org/bot${creds.token}/sendLocation`;
  const payload = {
    chat_id: creds.chatId,
    latitude: lat,
    longitude: lon
  };
  if (options.replyToMessageId) {
    payload.reply_to_message_id = options.replyToMessageId;
  }
  if (options.disableNotification) {
    payload.disable_notification = true;
  }

  try {
    const response = await postTelegramWithRetry(url, payload);
    if (response.data && response.data.ok) {
      return {
        ok: true,
        at: new Date().toISOString(),
        source: creds.source,
        messageId: (response.data.result && response.data.result.message_id) || null,
        statusCode: 200,
        error: '',
        hint: 'Telegram map location delivered successfully.'
      };
    }
    const desc = redactTelegramSecret((response.data && response.data.description) || 'Unknown Telegram API response', creds.token);
    const code = (response.data && response.data.error_code) || response.status || 400;
    return {
      ok: false,
      at: new Date().toISOString(),
      source: creds.source,
      statusCode: code,
      error: desc,
      hint: explainTelegramError(code, desc)
    };
  } catch (error) {
    const statusCode = (error.response && error.response.status) || null;
    const desc = redactTelegramSecret((error.response && error.response.data && error.response.data.description) || error.message || 'Request failed', creds.token);
    return {
      ok: false,
      at: new Date().toISOString(),
      source: creds.source,
      statusCode,
      error: desc,
      hint: explainTelegramError(statusCode, desc)
    };
  }
}

async function sendTelegramLocation(latitude, longitude, options = {}) {
  if (process.env.NODE_ENV === 'test' && !options.allowInTest) return false;
  const res = await sendTelegramLocationDetailed(latitude, longitude, options);
  return Boolean(res && res.ok);
}

async function sendTelegramRuleAlertWithMap(ruleKey, message, coords = null, options = {}) {
  if (process.env.NODE_ENV === 'test' && !options.allowInTest) {
    return { ok: false, skippedInTest: true, textResult: null, locationResult: null };
  }
  try {
    const telemetryStore = require('./telemetryStore');
    const cfg = await telemetryStore.getConfig();
    const rules = (cfg && cfg.telegramRules) || {};
    if (ruleKey && !options.force && rules[ruleKey] === false) {
      return { ok: false, ruleDisabled: true, textResult: null, locationResult: null };
    }
  } catch (e) { }

  const textResult = await sendTelegramAlertDetailed(message, options);
  let locationResult = null;
  const hasCoords = Boolean(
    coords &&
    coords.lat !== null && coords.lat !== undefined && coords.lat !== '' &&
    coords.lon !== null && coords.lon !== undefined && coords.lon !== '' &&
    Number.isFinite(Number(coords.lat)) &&
    Number.isFinite(Number(coords.lon))
  );
  if (textResult && textResult.ok && hasCoords) {
    locationResult = await sendTelegramLocationDetailed(Number(coords.lat), Number(coords.lon), Object.assign({}, options, {
      replyToMessageId: textResult.messageId || undefined,
      disableNotification: true
    }));
  }
  return {
    ok: Boolean(textResult && textResult.ok),
    textResult,
    locationResult
  };
}

async function testTelegramConnection({ botToken, chatId, sendTestMessage = true, testMessage = '' } = {}) {
  const creds = await resolveTelegramCredentials({ botToken, chatId });
  if (!creds.token) {
    return {
      ok: false,
      step: 'credentials',
      error: 'Missing TELEGRAM_BOT_TOKEN',
      hint: 'Enter your BotFather token in Control Room Vault or set TELEGRAM_BOT_TOKEN in .env / Render.'
    };
  }
  if (!isValidBotTokenFormat(creds.token)) {
    return {
      ok: false,
      step: 'tokenFormat',
      source: creds.source,
      error: 'Invalid TELEGRAM_BOT_TOKEN format.',
      hint: 'Paste the full Bot Token from @BotFather (format: 123456789:ABC..., without quotes or @username).'
    };
  }

  let botInfo = null;
  try {
    const meRes = await axios.get(`https://api.telegram.org/bot${creds.token}/getMe`, {
      timeout: 6500,
      httpsAgent: ipv4HttpsAgent
    });
    if (!meRes.data || !meRes.data.ok) {
      const desc = redactTelegramSecret((meRes.data && meRes.data.description) || 'Invalid bot token', creds.token);
      return {
        ok: false,
        step: 'getMe',
        error: desc,
        hint: explainTelegramError(401, desc)
      };
    }
    botInfo = meRes.data.result || {};
    if (!creds.hasOverrideToken) {
      lastTelegramResult.botUsername = botInfo.username ? `@${botInfo.username}` : (botInfo.first_name || '');
    }
  } catch (err) {
    const code = (err.response && err.response.status) || null;
    const desc = redactTelegramSecret((err.response && err.response.data && err.response.data.description) || err.message, creds.token);
    return {
      ok: false,
      step: 'getMe',
      statusCode: code,
      error: desc,
      hint: explainTelegramError(code, desc)
    };
  }

  if (!creds.chatId) {
    return {
      ok: false,
      step: 'chatId',
      source: creds.source,
      botUsername: botInfo.username ? `@${botInfo.username}` : '',
      error: 'Bot Token valid hai, par TELEGRAM_CHAT_ID missing hai.',
      hint: 'Bot ko Telegram me /start bhej kar "Auto-Detect Chat ID" click karein ya apna numeric Chat ID (@userinfobot se) enter karein.'
    };
  }

  if (isBotUsernameInput(creds.chatId, botInfo.username || '')) {
    const botHandle = botInfo.username ? `@${botInfo.username}` : 'apne bot';
    return {
      ok: false,
      step: 'chatId',
      botUsername: botInfo.username ? `@${botInfo.username}` : '',
      error: `Aapne Chat ID box me Bot Username (${creds.chatId}) daal diya hai — numeric Chat ID chahiye.`,
      hint: `Telegram bot khud ko message nahi bhej sakta. Telegram me ${botHandle} khol kar /start bhejein aur "Auto-Detect Chat ID" button dabayein (aapka numeric Chat ID automatically bhar jayega).`
    };
  }

  if (!sendTestMessage) {
    return {
      ok: true,
      step: 'verified',
      source: creds.source,
      botUsername: botInfo.username ? `@${botInfo.username}` : '',
      botName: botInfo.first_name || '',
      chatIdMasked: maskSecret(creds.chatId)
    };
  }

  const msg = testMessage || (
    `🛰️ <b>Control Room Telegram Diagnostics OK!</b>\n\n` +
    `🤖 <b>Bot:</b> @${botInfo.username || 'bot'}\n` +
    `📡 <b>Config Source:</b> ${creds.source.toUpperCase()}\n` +
    `🕒 <b>Time (IST):</b> ${new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}`
  );
  const sendRes = await sendTelegramAlertDetailed(msg, { botToken: creds.token, chatId: creds.chatId });
  return Object.assign({}, sendRes, {
    step: 'sendMessage',
    botUsername: botInfo.username ? `@${botInfo.username}` : ''
  });
}

async function getTelegramStatus() {
  const creds = await resolveTelegramCredentials();
  return {
    configured: Boolean(creds.token && creds.chatId),
    hasToken: Boolean(creds.token),
    hasChatId: Boolean(creds.chatId),
    tokenMasked: maskSecret(creds.token),
    chatIdMasked: maskSecret(creds.chatId),
    source: creds.source,
    hasEnvToken: Boolean(creds.hasEnvToken),
    hasEnvChatId: Boolean(creds.hasEnvChatId),
    hasVaultToken: Boolean(creds.hasVaultToken),
    hasVaultChatId: Boolean(creds.hasVaultChatId),
    lastResult: lastTelegramResult
  };
}

async function detectTelegramChatId({ botToken } = {}) {
  const creds = await resolveTelegramCredentials({ botToken });
  if (!creds.token) {
    return {
      ok: false,
      step: 'credentials',
      error: 'Missing TELEGRAM_BOT_TOKEN',
      hint: 'Pehle Box 1 me @BotFather ka Bot Token paste karein.'
    };
  }
  if (!isValidBotTokenFormat(creds.token)) {
    return {
      ok: false,
      step: 'tokenFormat',
      source: creds.source,
      error: 'Invalid TELEGRAM_BOT_TOKEN format.',
      hint: 'Pehle Box 1 me @BotFather ka valid Bot Token paste karein (format: 123456789:ABC...).'
    };
  }

  let botInfo = null;
  try {
    const meRes = await axios.get(`https://api.telegram.org/bot${creds.token}/getMe`, {
      timeout: 6500,
      httpsAgent: ipv4HttpsAgent
    });
    if (!meRes.data || !meRes.data.ok) {
      const desc = redactTelegramSecret((meRes.data && meRes.data.description) || 'Invalid bot token', creds.token);
      return {
        ok: false,
        step: 'getMe',
        error: desc,
        hint: explainTelegramError(401, desc)
      };
    }
    botInfo = meRes.data.result || {};
    if (!creds.hasOverrideToken) {
      lastTelegramResult.botUsername = botInfo.username ? `@${botInfo.username}` : (botInfo.first_name || '');
    }
  } catch (err) {
    const code = (err.response && err.response.status) || null;
    const desc = redactTelegramSecret((err.response && err.response.data && err.response.data.description) || err.message, creds.token);
    return {
      ok: false,
      step: 'getMe',
      statusCode: code,
      error: desc,
      hint: explainTelegramError(code, desc)
    };
  }

  const botHandle = botInfo.username ? `@${botInfo.username}` : 'apne bot';
  try {
    const updRes = await axios.get(`https://api.telegram.org/bot${creds.token}/getUpdates?limit=30`, {
      timeout: 6500,
      httpsAgent: ipv4HttpsAgent
    });
    const updates = (updRes.data && Array.isArray(updRes.data.result)) ? updRes.data.result : [];
    const seen = new Map();
    for (let i = updates.length - 1; i >= 0; i--) {
      const u = updates[i] || {};
      const msg = u.message || u.edited_message || u.channel_post || u.my_chat_member;
      const chat = msg && msg.chat;
      if (!chat || chat.id === undefined || chat.id === null) continue;
      if (botInfo.id && String(chat.id) === String(botInfo.id)) continue;
      const key = String(chat.id);
      if (!seen.has(key)) {
        seen.set(key, {
          chatId: key,
          type: String(chat.type || 'private'),
          username: chat.username ? `@${chat.username}` : '',
          title: chat.title || '',
          firstName: chat.first_name || ''
        });
      }
    }
    const chats = Array.from(seen.values()).sort((a, b) => (a.type === 'private' ? -1 : 1) - (b.type === 'private' ? -1 : 1));
    if (!chats.length) {
      return {
        ok: false,
        step: 'updates',
        botUsername: botInfo.username ? `@${botInfo.username}` : '',
        error: `${botHandle} par abhi tak koi /start message nahi mila.`,
        hint: `Telegram app me ${botHandle} open karke Start (/start) bhejein, phir dobara "Auto-Detect Chat ID" click karein.`
      };
    }
    return {
      ok: true,
      botUsername: botInfo.username ? `@${botInfo.username}` : '',
      chatId: chats[0].chatId,
      chats
    };
  } catch (err) {
    const code = (err.response && err.response.status) || null;
    const desc = redactTelegramSecret((err.response && err.response.data && err.response.data.description) || err.message, creds.token);
    const hint = code === 409
      ? 'Bot par webhook active hai isliye getUpdates nahi chal saka. Apna numeric Chat ID (@userinfobot se) manually daalein.'
      : explainTelegramError(code, desc);
    return {
      ok: false,
      step: 'updates',
      statusCode: code,
      botUsername: botInfo.username ? `@${botInfo.username}` : '',
      error: desc,
      hint
    };
  }
}

module.exports = {
  sendTelegramAlert,
  sendTelegramAlertDetailed,
  sendTelegramRuleAlert,
  sendTelegramLocation,
  sendTelegramLocationDetailed,
  sendTelegramRuleAlertWithMap,
  testTelegramConnection,
  detectTelegramChatId,
  getTelegramStatus,
  resolveTelegramCredentials,
  isValidBotTokenFormat,
  redactTelegramSecret,
  isBotUsernameInput
};
