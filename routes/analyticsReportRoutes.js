const {
  getPublicSettingsPayload,
  updateSettings,
  normalizePeriod,
  buildReportData,
  sendReportPdfToBot,
  testAnalyticsBot,
  recordHistoryEntry,
  resolveAnalyticsBotCredentials,
  loadState
} = require('../utils/analyticsReportService');
const { generateAnalyticsPdf } = require('../utils/analyticsPdfGenerator');
const { detectTelegramChatId } = require('../utils/telegramAlert');

function registerAnalyticsReportRoutes(app, deps = {}) {
  const { requireAdminSession, Visitor, User, ToolTelemetryEvent } = deps;

  app.get('/api/admin/reports/settings', requireAdminSession, (req, res) => {
    try {
      res.setHeader('Cache-Control', 'no-store, private');
      return res.json({ ok: true, ...getPublicSettingsPayload() });
    } catch (err) {
      return res.status(500).json({ ok: false, error: 'Failed to load report settings' });
    }
  });

  app.post('/api/admin/reports/settings', requireAdminSession, (req, res) => {
    try {
      const payload = updateSettings(req.body || {});
      return res.json({ ok: true, ...payload, message: 'Analytics report settings saved!' });
    } catch (err) {
      return res.status(400).json({ ok: false, error: err.message || 'Invalid report settings' });
    }
  });

  app.get('/api/admin/reports/pdf', requireAdminSession, async (req, res) => {
    try {
      const period = normalizePeriod(req.query.period);
      const isDownload = String(req.query.download || '') === '1';
      const data = await buildReportData(period, { Visitor, User, ToolTelemetryEvent });
      const pdf = generateAnalyticsPdf(data);

      if (isDownload) {
        recordHistoryEntry({
          period: data.period,
          trigger: 'manual_download',
          fileName: data.fileName,
          sizeBytes: pdf.sizeBytes,
          pages: pdf.pages,
          sentOk: true,
          source: 'browser_download',
          error: ''
        });
      }

      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader(
        'Content-Disposition',
        `${isDownload ? 'attachment' : 'inline'}; filename="${data.fileName}"`
      );
      res.setHeader('Content-Length', String(pdf.sizeBytes));
      return res.status(200).send(pdf.buffer);
    } catch (err) {
      console.error('Analytics PDF generation error:', err.message);
      return res.status(500).json({ ok: false, error: 'Failed to generate analytics PDF report' });
    }
  });

  app.post('/api/admin/reports/send', requireAdminSession, async (req, res) => {
    try {
      const period = normalizePeriod((req.body && req.body.period) || req.query.period);
      const result = await sendReportPdfToBot(period, { Visitor, User, ToolTelemetryEvent }, { trigger: 'manual' });
      if (!result.ok) {
        return res.status(result.source === 'missing' ? 400 : 502).json({
          ok: false,
          error: result.error || 'Failed to deliver PDF to Analytics Bot',
          source: result.source || 'missing'
        });
      }
      return res.json({
        ok: true,
        message: `${period.toUpperCase()} PDF report (${result.pages} pages, ${Math.round(result.sizeBytes / 1024)} KB) sent to Telegram!`,
        ...result
      });
    } catch (err) {
      return res.status(500).json({ ok: false, error: 'Failed to dispatch analytics PDF report' });
    }
  });

  app.post('/api/admin/reports/test-bot', requireAdminSession, async (req, res) => {
    try {
      const result = await testAnalyticsBot();
      if (!result.ok) {
        return res.status(result.source === 'missing' ? 400 : 502).json({
          ok: false,
          error: result.error || 'Analytics Bot test failed',
          source: result.source || 'missing'
        });
      }
      return res.json({ ok: true, message: result.message, source: result.source });
    } catch (err) {
      return res.status(500).json({ ok: false, error: 'Analytics Bot connection test error' });
    }
  });

  app.post('/api/admin/reports/detect-chat-id', requireAdminSession, async (req, res) => {
    try {
      const providedToken = String((req.body && req.body.botToken) || '').replace(/["']/g, '').trim();
      const savedState = loadState();
      const savedToken = String(savedState.botConfig?.botToken || '').replace(/["']/g, '').trim();
      const envAnalyticsToken = String(process.env.ANALYTICS_TELEGRAM_BOT_TOKEN || '').replace(/["']/g, '').trim();
      const effectiveToken = providedToken || savedToken || envAnalyticsToken;
      if (!effectiveToken) {
        return res.status(400).json({
          ok: false,
          error: 'Pehle Bot Token box me @BotFather token paste karein (ya Render env ANALYTICS_TELEGRAM_BOT_TOKEN set karein).'
        });
      }
      const detected = await detectTelegramChatId({ botToken: effectiveToken });
      if (!detected.ok) {
        return res.status(400).json({
          ok: false,
          error: detected.hint || detected.error || 'Chat ID detect nahi ho saka — bot ko Telegram me /start bhej kar dobara try karein.'
        });
      }
      return res.json({
        ok: true,
        chatId: detected.chatId,
        chatTitle: detected.chatTitle || detected.label || '',
        botUsername: detected.botUsername || '',
        message: `Chat ID detected: ${detected.chatId}`
      });
    } catch (err) {
      return res.status(500).json({ ok: false, error: 'Chat ID auto-detect failed' });
    }
  });
}

module.exports = { registerAnalyticsReportRoutes };
