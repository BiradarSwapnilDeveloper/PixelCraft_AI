'use strict';

const assert = require('assert');
const axios = require('axios');
const telegramAlert = require('./utils/telegramAlert');
const telemetryStore = require('./utils/telemetryStore');

const OLD_VAULT_TOK = '111111111:OLD_VAULT_FAKE_TOKEN_AAAAAAAAAAAAAA';
const OLD_VAULT_CHAT = '111111111';
const ENV_TOK = '222222222:OLD_ENV_FAKE_TOKEN_BBBBBBBBBBBBBBBB';
const ENV_CHAT = '222222222';
const NEW_TOK = '333333333:NEW_USER_FAKE_TOKEN_CCCCCCCCCCCCCCC';
const NEW_CHAT = '333333333';

async function run() {
  let passed = 0;
  let failed = 0;
  async function check(name, fn) {
    try {
      await fn();
      passed++;
      console.log(`  [PASS] ${name}`);
    } catch (err) {
      failed++;
      console.error(`  [FAIL] ${name}: ${err.message}`);
    }
  }

  const origGet = axios.get;
  const origPost = axios.post;
  const origGetRaw = telemetryStore.getRawTelegramOverrides;
  const origGetCfg = telemetryStore.getConfig;
  const origEnvTok = process.env.TELEGRAM_BOT_TOKEN;
  const origEnvChat = process.env.TELEGRAM_CHAT_ID;
  const calls = [];

  function resetMocks({ vaultToken = '', vaultChatId = '', envToken = '', envChatId = '' } = {}) {
    calls.length = 0;
    telemetryStore.getRawTelegramOverrides = async () => ({ botToken: vaultToken, chatId: vaultChatId });
    telemetryStore.getConfig = async () => ({ telegramRules: { newSignup: true } });
    if (envToken) process.env.TELEGRAM_BOT_TOKEN = envToken;
    else delete process.env.TELEGRAM_BOT_TOKEN;
    if (envChatId) process.env.TELEGRAM_CHAT_ID = envChatId;
    else delete process.env.TELEGRAM_CHAT_ID;

    axios.get = async (url) => {
      const tag = url.includes(NEW_TOK) ? 'NEW' : (url.includes(OLD_VAULT_TOK) ? 'VAULT' : (url.includes(ENV_TOK) ? 'ENV' : 'OTHER'));
      calls.push({ method: 'GET', tag, endpoint: url.split('/').pop() });
      if (url.includes('/getMe')) {
        return { data: { ok: true, result: { id: 999, username: `${tag}TestBot`, first_name: tag } } };
      }
      if (url.includes('/getUpdates')) {
        return { data: { ok: true, result: [{ message: { chat: { id: 555666, type: 'private', username: 'owner_test' } } }] } };
      }
      return { data: { ok: false, description: 'unexpected endpoint' } };
    };
    axios.post = async (url, payload) => {
      const tag = url.includes(NEW_TOK) ? 'NEW' : (url.includes(OLD_VAULT_TOK) ? 'VAULT' : (url.includes(ENV_TOK) ? 'ENV' : 'OTHER'));
      calls.push({ method: 'POST', tag, chatId: String(payload && payload.chat_id) });
      return { data: { ok: true, result: { chat: { id: payload.chat_id, username: 'owner_test' } } } };
    };
  }

  console.log('Starting Telegram Override & Safety Regression Suite...\n');

  try {
    await check('New token + blank Chat ID resolves to new token only (empty Vault/Env)', async () => {
      resetMocks();
      const creds = await telegramAlert.resolveTelegramCredentials({ botToken: NEW_TOK, chatId: '' });
      assert.strictEqual(creds.token, NEW_TOK);
      assert.strictEqual(creds.chatId, '');
      assert.strictEqual(creds.source, 'override');
      assert.strictEqual(creds.hasOverrideToken, true);

      const det = await telegramAlert.detectTelegramChatId({ botToken: NEW_TOK });
      assert.strictEqual(det.ok, true);
      assert.strictEqual(det.chatId, '555666');
      assert.strictEqual(det.botUsername, '@NEWTestBot');
      assert.deepStrictEqual(calls.map(c => c.tag), ['NEW', 'NEW']);
    });

    await check('New token + existing Vault/Env credentials NEVER falls back to old Vault token or chatId', async () => {
      resetMocks({ vaultToken: OLD_VAULT_TOK, vaultChatId: OLD_VAULT_CHAT, envToken: ENV_TOK, envChatId: ENV_CHAT });
      const creds = await telegramAlert.resolveTelegramCredentials({ botToken: NEW_TOK });
      assert.strictEqual(creds.token, NEW_TOK);
      assert.strictEqual(creds.chatId, '');
      assert.strictEqual(creds.source, 'override');

      const det = await telegramAlert.detectTelegramChatId({ botToken: NEW_TOK });
      assert.strictEqual(det.ok, true);
      assert.strictEqual(det.botUsername, '@NEWTestBot');
      assert.deepStrictEqual(calls.map(c => c.tag), ['NEW', 'NEW']);

      // Token-only testTelegramConnection must verify NEW token via getMe and stop at step='chatId' without pinging old Vault chat
      calls.length = 0;
      const testRes = await telegramAlert.testTelegramConnection({ botToken: NEW_TOK, chatId: '', sendTestMessage: true });
      assert.strictEqual(testRes.ok, false);
      assert.strictEqual(testRes.step, 'chatId');
      assert.strictEqual(testRes.source, 'override');
      assert.strictEqual(testRes.botUsername, '@NEWTestBot');
      assert.deepStrictEqual(calls.map(c => `${c.method}:${c.tag}`), ['GET:NEW']);
      assert.strictEqual(JSON.stringify(testRes).includes(NEW_TOK), false);
    });

    await check('New token + supplied Chat ID uses both overrides end-to-end', async () => {
      resetMocks({ vaultToken: OLD_VAULT_TOK, vaultChatId: OLD_VAULT_CHAT, envToken: ENV_TOK, envChatId: ENV_CHAT });
      const res = await telegramAlert.testTelegramConnection({ botToken: NEW_TOK, chatId: NEW_CHAT, sendTestMessage: true });
      assert.strictEqual(res.ok, true);
      assert.strictEqual(res.source, 'override');
      assert.strictEqual(res.botUsername, '@NEWTestBot');
      assert.deepStrictEqual(calls.map(c => `${c.method}:${c.tag}`), ['GET:NEW', 'POST:NEW']);
      assert.strictEqual(calls[1].chatId, NEW_CHAT);
    });

    await check('Missing and invalid bot tokens fail safely BEFORE any HTTP request', async () => {
      resetMocks({ vaultToken: OLD_VAULT_TOK, vaultChatId: OLD_VAULT_CHAT });
      for (const bad of ['not-a-token', '@ControlRoom205Bot', '123:short', 'abc:AABBCCDDEEFFGGHHIIJJKKLLMMNNOOPP']) {
        calls.length = 0;
        const det = await telegramAlert.detectTelegramChatId({ botToken: bad });
        assert.strictEqual(det.ok, false);
        assert.strictEqual(det.step, 'tokenFormat');
        assert.strictEqual(calls.length, 0);

        const tst = await telegramAlert.testTelegramConnection({ botToken: bad, chatId: NEW_CHAT });
        assert.strictEqual(tst.ok, false);
        assert.strictEqual(tst.step, 'tokenFormat');
        assert.strictEqual(calls.length, 0);
        assert.strictEqual(JSON.stringify(det).includes(bad), false);
      }

      // Empty Vault + Env + empty override => credentials error
      resetMocks();
      const missDet = await telegramAlert.detectTelegramChatId({});
      assert.strictEqual(missDet.ok, false);
      assert.strictEqual(missDet.step, 'credentials');
      const missTest = await telegramAlert.testTelegramConnection({});
      assert.strictEqual(missTest.ok, false);
      assert.strictEqual(missTest.step, 'credentials');
      assert.strictEqual(calls.length, 0);
    });

    await check('Token-only invalid override does NOT pollute active bot status or leak secrets in errors', async () => {
      resetMocks({ vaultToken: OLD_VAULT_TOK, vaultChatId: OLD_VAULT_CHAT });
      // Seed active bot username
      await telegramAlert.testTelegramConnection({ sendTestMessage: false });
      const beforeStatus = await telegramAlert.getTelegramStatus();
      assert.strictEqual(beforeStatus.lastResult.botUsername, '@VAULTTestBot');

      // Override throws Axios error whose message embeds the raw bot URL/token
      axios.get = async () => {
        throw new Error(`Request failed calling https://api.telegram.org/bot${NEW_TOK}/getMe`);
      };
      const detErr = await telegramAlert.detectTelegramChatId({ botToken: NEW_TOK });
      assert.strictEqual(detErr.ok, false);
      assert.strictEqual(detErr.step, 'getMe');
      assert.strictEqual(detErr.error.includes(NEW_TOK), false, 'Raw token leaked in error!');
      assert.ok(detErr.error.includes('[REDACTED]'));

      const afterStatus = await telegramAlert.getTelegramStatus();
      assert.strictEqual(afterStatus.lastResult.botUsername, '@VAULTTestBot');
      assert.strictEqual(JSON.stringify(afterStatus).includes(OLD_VAULT_TOK), false);
      assert.strictEqual(JSON.stringify(afterStatus).includes(NEW_TOK), false);
      assert.ok(afterStatus.tokenMasked.includes('••••••'));
    });

    await check('Existing automated alerts continue using Vault and Env fallback cleanly', async () => {
      // Vault takes priority
      resetMocks({ vaultToken: OLD_VAULT_TOK, vaultChatId: OLD_VAULT_CHAT, envToken: ENV_TOK, envChatId: ENV_CHAT });
      const vRes = await telegramAlert.sendTelegramAlertDetailed('Vault alert check');
      assert.strictEqual(vRes.ok, true);
      assert.strictEqual(vRes.source, 'vault');
      assert.deepStrictEqual(calls.map(c => `${c.method}:${c.tag}:${c.chatId}`), [`POST:VAULT:${OLD_VAULT_CHAT}`]);

      // Env fallback works when Vault is empty
      resetMocks({ envToken: ENV_TOK, envChatId: ENV_CHAT });
      const eRes = await telegramAlert.sendTelegramAlertDetailed('Env alert check');
      assert.strictEqual(eRes.ok, true);
      assert.strictEqual(eRes.source, 'env');
      assert.deepStrictEqual(calls.map(c => `${c.method}:${c.tag}:${c.chatId}`), [`POST:ENV:${ENV_CHAT}`]);

      // overrideChatId only preserves existing Vault token
      resetMocks({ vaultToken: OLD_VAULT_TOK, vaultChatId: OLD_VAULT_CHAT });
      const cCreds = await telegramAlert.resolveTelegramCredentials({ chatId: NEW_CHAT });
      assert.strictEqual(cCreds.token, OLD_VAULT_TOK);
      assert.strictEqual(cCreds.chatId, NEW_CHAT);
      assert.strictEqual(cCreds.source, 'override+vault');

      // sendTelegramRuleAlert honors allowInTest
      const rOk = await telegramAlert.sendTelegramRuleAlert('newSignup', 'Rule alert', { allowInTest: true });
      assert.strictEqual(rOk, true);
    });
  } finally {
    axios.get = origGet;
    axios.post = origPost;
    telemetryStore.getRawTelegramOverrides = origGetRaw;
    telemetryStore.getConfig = origGetCfg;
    if (origEnvTok !== undefined) process.env.TELEGRAM_BOT_TOKEN = origEnvTok;
    else delete process.env.TELEGRAM_BOT_TOKEN;
    if (origEnvChat !== undefined) process.env.TELEGRAM_CHAT_ID = origEnvChat;
    else delete process.env.TELEGRAM_CHAT_ID;
  }

  console.log(`\nTelegram Override Fix Summary: ${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
