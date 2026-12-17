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

function cleanCredential(val) {
  return String(val ?? '').replace(/["']/g, '').trim();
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
    return { token: overrideToken, chatId: overrideChatId, source: 'override' };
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
  const chatId = vaultChatId || envChatId;
  const source = (vaultToken || vaultChatId)
    ? ((vaultToken && vaultChatId) ? 'vault' : 'vault+env')
    : ((envToken && envChatId) ? 'env' : 'missing');

  return { token, chatId, source, hasEnvToken: Boolean(envToken), hasEnvChatId: Boolean(envChatId), hasVaultToken: Boolean(vaultToken), hasVaultChatId: Boolean(vaultChatId) };
}

function explainTelegramError(statusCode, description = '') {
  const desc = String(description || '');
  const low = desc.toLowerCase();
  if (statusCode === 401 || low.includes('unauthorized') || low.includes('not found') && low.includes('token')) {
    return 'Bot Token invalid hai. @BotFather se token check/regenerate karein.';
  }
  if (low.includes('chat not found')) {
    return 'Chat ID galat hai ya aapne Telegram app me apne bot ko open karke /start nahi bheja.';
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
        chatLabel: chat ? (chat.username ? `@${chat.username}` : (chat.title || String(chat.id))) : '',
        statusCode: 200,
        error: '',
        hint: 'Telegram alert delivered successfully.'
      };
      lastTelegramResult = result;
      return result;
    }

    const desc = (response.data && response.data.description) || 'Unknown Telegram API response';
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
    lastTelegramResult = result;
    console.error('❌ Telegram alert failed:', desc);
    return result;
  } catch (error) {
    const statusCode = (error.response && error.response.status) || null;
    const desc = (error.response && error.response.data && error.response.data.description) || error.message || 'Request failed';
    const result = {
      ok: false,
      at: new Date().toISOString(),
      source: creds.source,
      botUsername: lastTelegramResult.botUsername || '',
      statusCode,
      error: desc,
      hint: explainTelegramError(statusCode, desc)
    };
    lastTelegramResult = result;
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

  let botInfo = null;
  try {
    const meRes = await axios.get(`https://api.telegram.org/bot${creds.token}/getMe`, {
      timeout: 6500,
      httpsAgent: ipv4HttpsAgent
    });
    if (!meRes.data || !meRes.data.ok) {
      return {
        ok: false,
        step: 'getMe',
        error: (meRes.data && meRes.data.description) || 'Invalid bot token',
        hint: explainTelegramError(401, meRes.data && meRes.data.description)
      };
    }
    botInfo = meRes.data.result || {};
    lastTelegramResult.botUsername = botInfo.username ? `@${botInfo.username}` : (botInfo.first_name || '');
  } catch (err) {
    const code = (err.response && err.response.status) || null;
    const desc = (err.response && err.response.data && err.response.data.description) || err.message;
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
      botUsername: botInfo.username ? `@${botInfo.username}` : '',
      error: 'Bot Token valid hai, par TELEGRAM_CHAT_ID missing hai.',
      hint: 'Apna numeric Chat ID (@userinfobot se milta hai) enter karein.'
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

module.exports = {
  sendTelegramAlert,
  sendTelegramAlertDetailed,
  sendTelegramRuleAlert,
  testTelegramConnection,
  getTelegramStatus
};
