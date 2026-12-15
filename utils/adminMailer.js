'use strict';

const CANONICAL_ORIGIN = 'https://pixelcraftaitools.com';

const FEATURED_EMAIL_TOOLS = Object.freeze([
  {
    icon: '🖼️',
    name: 'Image Compressor',
    desc: 'Compress JPG, PNG & WebP cleanly to exact 20KB–200KB exam or web targets in your browser.',
    url: `${CANONICAL_ORIGIN}/tools/image-compressor.html`
  },
  {
    icon: '📐',
    name: 'Smart Photo Resize',
    desc: '25 instant presets for Indian exam portals (UPSC, SSC, IBPS, Passport) & social formats.',
    url: `${CANONICAL_ORIGIN}/tools/smart-resize.html`
  },
  {
    icon: '🛡️',
    name: 'Phishing Link Scanner',
    desc: 'Inspect suspicious URLs, SMS forwards & QR codes with IDN homoglyph & DNS/TLS forensics.',
    url: `${CANONICAL_ORIGIN}/tools/phishing-scanner.html`
  },
  {
    icon: '🎬',
    name: 'AI Captions Studio',
    desc: 'Generate accurate SRT/VTT subtitles, speaker labels & burn-ins across 13 language modes.',
    url: `${CANONICAL_ORIGIN}/tools/ai-captions.html`
  }
]);

const EMAIL_THEMES = Object.freeze({
  'obsidian-cyan': {
    id: 'obsidian-cyan',
    label: 'Obsidian Cyber',
    outerBg: '#030712',
    cardBg: '#0b1222',
    cardBorder: '#1e293b',
    heroBg: '#0c1c36',
    heroGradient: 'linear-gradient(135deg, #06b6d4 0%, #3b82f6 52%, #6366f1 100%)',
    heroText: '#ffffff',
    heroSub: '#e0f2fe',
    badgeBg: 'rgba(255, 255, 255, 0.16)',
    badgeBorder: 'rgba(255, 255, 255, 0.28)',
    badgeColor: '#ffffff',
    accent: '#22d3ee',
    accentSoft: 'rgba(34, 211, 238, 0.10)',
    accentBorder: '#06b6d4',
    heading: '#f8fafc',
    bodyText: '#cbd5e1',
    mutedText: '#94a3b8',
    tileBg: '#0f172a',
    tileBorder: '#1e293b',
    ctaBg: 'linear-gradient(135deg, #06b6d4 0%, #4f46e5 100%)',
    ctaSolid: '#0284c7',
    ctaText: '#ffffff',
    footerBg: '#070c18',
    divider: '#1e293b'
  },
  'emerald-aurora': {
    id: 'emerald-aurora',
    label: 'Emerald Aurora',
    outerBg: '#030d0a',
    cardBg: '#071712',
    cardBorder: '#13352a',
    heroBg: '#064e3b',
    heroGradient: 'linear-gradient(135deg, #059669 0%, #10b981 55%, #14b8a6 100%)',
    heroText: '#ffffff',
    heroSub: '#d1fae5',
    badgeBg: 'rgba(255, 255, 255, 0.16)',
    badgeBorder: 'rgba(255, 255, 255, 0.30)',
    badgeColor: '#ffffff',
    accent: '#34d399',
    accentSoft: 'rgba(16, 185, 129, 0.10)',
    accentBorder: '#10b981',
    heading: '#f0fdf4',
    bodyText: '#cbd5e1',
    mutedText: '#94a3b8',
    tileBg: '#0b221b',
    tileBorder: '#134e3a',
    ctaBg: 'linear-gradient(135deg, #10b981 0%, #059669 100%)',
    ctaSolid: '#059669',
    ctaText: '#ffffff',
    footerBg: '#04100c',
    divider: '#13352a'
  },
  'royal-violet': {
    id: 'royal-violet',
    label: 'Royal Studio',
    outerBg: '#070514',
    cardBg: '#110d24',
    cardBorder: '#2e2359',
    heroBg: '#3b0764',
    heroGradient: 'linear-gradient(135deg, #7c3aed 0%, #9333ea 52%, #ec4899 100%)',
    heroText: '#ffffff',
    heroSub: '#f3e8ff',
    badgeBg: 'rgba(255, 255, 255, 0.16)',
    badgeBorder: 'rgba(255, 255, 255, 0.28)',
    badgeColor: '#ffffff',
    accent: '#c084fc',
    accentSoft: 'rgba(168, 85, 247, 0.11)',
    accentBorder: '#a855f7',
    heading: '#faf5ff',
    bodyText: '#d8cfe8',
    mutedText: '#a79ec0',
    tileBg: '#171133',
    tileBorder: '#2e2359',
    ctaBg: 'linear-gradient(135deg, #8b5cf6 0%, #ec4899 100%)',
    ctaSolid: '#7c3aed',
    ctaText: '#ffffff',
    footerBg: '#0a0717',
    divider: '#2e2359'
  },
  'inverted-light': {
    id: 'inverted-light',
    label: 'Crisp Light Editorial',
    outerBg: '#eef2f6',
    cardBg: '#ffffff',
    cardBorder: '#cbd5e1',
    heroBg: '#0f172a',
    heroGradient: 'linear-gradient(135deg, #0f172a 0%, #1e293b 55%, #0284c7 100%)',
    heroText: '#ffffff',
    heroSub: '#cbd5e1',
    badgeBg: 'rgba(56, 189, 248, 0.20)',
    badgeBorder: 'rgba(56, 189, 248, 0.45)',
    badgeColor: '#e0f2fe',
    accent: '#0284c7',
    accentSoft: '#f0f9ff',
    accentBorder: '#0284c7',
    heading: '#0f172a',
    bodyText: '#334155',
    mutedText: '#64748b',
    tileBg: '#f8fafc',
    tileBorder: '#e2e8f0',
    ctaBg: 'linear-gradient(135deg, #0284c7 0%, #2563eb 100%)',
    ctaSolid: '#0284c7',
    ctaText: '#ffffff',
    footerBg: '#f8fafc',
    divider: '#e2e8f0'
  }
});

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sanitizeSingleLine(str, maxLen = 160) {
  return String(str ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function isValidEmailAddress(email) {
  const s = String(email || '').trim();
  if (!s || s.length > 254 || /[\r\n]/.test(s)) return false;
  return /^[^\s@<>()[\]\\,;:"']+@[^\s@<>()[\]\\,;:"']+\.[^\s@<>()[\]\\,;:"']{2,}$/.test(s);
}

function sanitizeCtaUrl(rawUrl) {
  const raw = sanitizeSingleLine(rawUrl, 500);
  if (!raw) return `${CANONICAL_ORIGIN}/#tools`;
  if (raw.startsWith('/') && !raw.startsWith('//')) {
    return `${CANONICAL_ORIGIN}${raw}`;
  }
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch (_) {}
  return `${CANONICAL_ORIGIN}/#tools`;
}

function linkifyEscapedText(escapedText, accentColor) {
  return escapedText.replace(
    /https?:\/\/[^\s<>"')]+/gi,
    (url) => `<a href="${url}" target="_blank" rel="noopener noreferrer" style="color:${accentColor};text-decoration:underline;font-weight:600;word-break:break-all;">${url}</a>`
  );
}

function formatMessageToRichHtml(message, theme) {
  const normalized = String(message || '').replace(/\r\n/g, '\n').trim();
  const blocks = normalized.split(/\n{2,}/).filter(b => b.trim() !== '');

  return blocks.map(block => {
    const lines = block.split('\n').map(l => l.trimEnd()).filter(l => l.trim() !== '');
    const isListBlock = lines.length > 0 && lines.every(l => /^(\s*[-*•✓✔]\s+|\s*\d+[.)]\s+)/.test(l));

    if (isListBlock) {
      const itemsHtml = lines.map(line => {
        const cleanLine = line.replace(/^(\s*[-*•✓✔]\s+|\s*\d+[.)]\s+)/, '').trim();
        const safeLine = linkifyEscapedText(escapeHtml(cleanLine), theme.accent);
        return `
          <tr>
            <td valign="top" style="width:22px;padding:5px 0;color:${theme.accent};font-weight:700;font-size:14px;">✦</td>
            <td valign="top" style="padding:5px 0 5px 6px;color:${theme.bodyText};font-size:14.5px;line-height:1.62;">${safeLine}</td>
          </tr>`;
      }).join('');
      return `
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:14px 0;background:${theme.tileBg};border:1px solid ${theme.tileBorder};border-left:4px solid ${theme.accentBorder};border-radius:10px;">
          <tr>
            <td style="padding:12px 16px;">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">${itemsHtml}</table>
            </td>
          </tr>
        </table>`;
    }

    // Handle mixed lines inside a single paragraph cleanly (convert inline bullets inside a block too)
    const renderedLines = [];
    let pendingList = [];

    const flushList = () => {
      if (!pendingList.length) return;
      renderedLines.push(`
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:12px 0;background:${theme.tileBg};border:1px solid ${theme.tileBorder};border-left:4px solid ${theme.accentBorder};border-radius:10px;">
          <tr>
            <td style="padding:10px 15px;">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
                ${pendingList.map(item => `
                  <tr>
                    <td valign="top" style="width:20px;padding:4px 0;color:${theme.accent};font-weight:700;font-size:13px;">✦</td>
                    <td valign="top" style="padding:4px 0 4px 6px;color:${theme.bodyText};font-size:14.5px;line-height:1.6;">${item}</td>
                  </tr>
                `).join('')}
              </table>
            </td>
          </tr>
        </table>`);
      pendingList = [];
    };

    for (const rawLine of lines) {
      const trimmed = rawLine.trim();
      if (/^([-*•✓✔]\s+|\d+[.)]\s+)/.test(trimmed)) {
        const clean = trimmed.replace(/^([-*•✓✔]\s+|\d+[.)]\s+)/, '').trim();
        pendingList.push(linkifyEscapedText(escapeHtml(clean), theme.accent));
      } else {
        flushList();
        const escaped = linkifyEscapedText(escapeHtml(trimmed), theme.accent);
        if (trimmed.endsWith(':') && trimmed.length <= 72 && lines.length > 1) {
          renderedLines.push(`<p style="margin:14px 0 4px 0;font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:0.08em;color:${theme.accent};">${escaped}</p>`);
        } else {
          renderedLines.push(`<p style="margin:0 0 12px 0;font-size:15px;line-height:1.7;color:${theme.bodyText};">${escaped}</p>`);
        }
      }
    }
    flushList();
    return renderedLines.join('');
  }).join('');
}

function validateAdminEmailInput(input = {}) {
  const to = String(input.to || '').trim().slice(0, 254);
  if (!isValidEmailAddress(to)) {
    return { valid: false, error: 'Enter a valid recipient email address.' };
  }

  const subject = sanitizeSingleLine(input.subject, 160);
  if (!subject) {
    return { valid: false, error: 'Email subject cannot be empty.' };
  }

  const rawMessage = String(input.message || '').replace(/\r\n/g, '\n').trim();
  if (!rawMessage) {
    return { valid: false, error: 'Message content cannot be empty.' };
  }
  if (rawMessage.length > 4000) {
    return { valid: false, error: 'Message content must be 4,000 characters or fewer.' };
  }

  const themeKey = Object.prototype.hasOwnProperty.call(EMAIL_THEMES, input.templateTheme)
    ? input.templateTheme
    : 'obsidian-cyan';

  const recipientName = sanitizeSingleLine(input.recipientName, 80);
  const badgeText = sanitizeSingleLine(input.badgeText || 'PIXELCRAFT AI STUDIO', 48);
  const heroTitle = sanitizeSingleLine(input.heroTitle || subject, 120);
  const heroSubtitle = sanitizeSingleLine(input.heroSubtitle || 'Privacy-First Media, QR, PDF & Threat Forensics Workspace', 140);
  const greeting = sanitizeSingleLine(
    input.greeting || (recipientName ? `Hi ${recipientName.split(/\s+/)[0]},` : 'Hello there,'),
    90
  );
  const ctaLabel = sanitizeSingleLine(input.ctaLabel || 'Explore All 16 Free Tools ->', 60);
  const ctaUrl = sanitizeCtaUrl(input.ctaUrl);
  const includeToolsShowcase = input.includeToolsShowcase !== false;

  return {
    valid: true,
    data: {
      to,
      recipientName,
      subject,
      message: rawMessage,
      templateTheme: themeKey,
      badgeText,
      heroTitle,
      heroSubtitle,
      greeting,
      ctaLabel,
      ctaUrl,
      includeToolsShowcase
    }
  };
}

function buildBrandedAdminEmailHtml(rawInput = {}) {
  const checked = validateAdminEmailInput(rawInput);
  if (!checked.valid) {
    throw new Error(checked.error);
  }
  const d = checked.data;
  const theme = EMAIL_THEMES[d.templateTheme] || EMAIL_THEMES['obsidian-cyan'];

  const safeBadge = escapeHtml(d.badgeText);
  const safeHeroTitle = escapeHtml(d.heroTitle);
  const safeHeroSub = escapeHtml(d.heroSubtitle);
  const safeGreeting = escapeHtml(d.greeting);
  const safeCtaLabel = escapeHtml(d.ctaLabel);
  const safeCtaUrl = escapeHtml(d.ctaUrl);
  const richBodyHtml = formatMessageToRichHtml(d.message, theme);

  const toolsShowcaseHtml = d.includeToolsShowcase
    ? `
      <tr>
        <td style="padding:4px 28px 24px 28px;">
          <div style="font-size:11.5px;font-weight:700;text-transform:uppercase;letter-spacing:0.09em;color:${theme.accent};margin-bottom:12px;">Featured Workspace Highlights</div>
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
            <tr>
              <td width="49%" valign="top" style="padding:0 6px 10px 0;">
                <a href="${escapeHtml(FEATURED_EMAIL_TOOLS[0].url)}" target="_blank" rel="noopener noreferrer" style="display:block;text-decoration:none;background:${theme.tileBg};border:1px solid ${theme.tileBorder};border-radius:12px;padding:14px;">
                  <div style="font-size:18px;margin-bottom:6px;">${FEATURED_EMAIL_TOOLS[0].icon}</div>
                  <div style="font-size:13.5px;font-weight:700;color:${theme.heading};margin-bottom:4px;">${escapeHtml(FEATURED_EMAIL_TOOLS[0].name)}</div>
                  <div style="font-size:12px;line-height:1.5;color:${theme.mutedText};">${escapeHtml(FEATURED_EMAIL_TOOLS[0].desc)}</div>
                </a>
              </td>
              <td width="49%" valign="top" style="padding:0 0 10px 6px;">
                <a href="${escapeHtml(FEATURED_EMAIL_TOOLS[1].url)}" target="_blank" rel="noopener noreferrer" style="display:block;text-decoration:none;background:${theme.tileBg};border:1px solid ${theme.tileBorder};border-radius:12px;padding:14px;">
                  <div style="font-size:18px;margin-bottom:6px;">${FEATURED_EMAIL_TOOLS[1].icon}</div>
                  <div style="font-size:13.5px;font-weight:700;color:${theme.heading};margin-bottom:4px;">${escapeHtml(FEATURED_EMAIL_TOOLS[1].name)}</div>
                  <div style="font-size:12px;line-height:1.5;color:${theme.mutedText};">${escapeHtml(FEATURED_EMAIL_TOOLS[1].desc)}</div>
                </a>
              </td>
            </tr>
            <tr>
              <td width="49%" valign="top" style="padding:0 6px 0 0;">
                <a href="${escapeHtml(FEATURED_EMAIL_TOOLS[2].url)}" target="_blank" rel="noopener noreferrer" style="display:block;text-decoration:none;background:${theme.tileBg};border:1px solid ${theme.tileBorder};border-radius:12px;padding:14px;">
                  <div style="font-size:18px;margin-bottom:6px;">${FEATURED_EMAIL_TOOLS[2].icon}</div>
                  <div style="font-size:13.5px;font-weight:700;color:${theme.heading};margin-bottom:4px;">${escapeHtml(FEATURED_EMAIL_TOOLS[2].name)}</div>
                  <div style="font-size:12px;line-height:1.5;color:${theme.mutedText};">${escapeHtml(FEATURED_EMAIL_TOOLS[2].desc)}</div>
                </a>
              </td>
              <td width="49%" valign="top" style="padding:0 0 0 6px;">
                <a href="${escapeHtml(FEATURED_EMAIL_TOOLS[3].url)}" target="_blank" rel="noopener noreferrer" style="display:block;text-decoration:none;background:${theme.tileBg};border:1px solid ${theme.tileBorder};border-radius:12px;padding:14px;">
                  <div style="font-size:18px;margin-bottom:6px;">${FEATURED_EMAIL_TOOLS[3].icon}</div>
                  <div style="font-size:13.5px;font-weight:700;color:${theme.heading};margin-bottom:4px;">${escapeHtml(FEATURED_EMAIL_TOOLS[3].name)}</div>
                  <div style="font-size:12px;line-height:1.5;color:${theme.mutedText};">${escapeHtml(FEATURED_EMAIL_TOOLS[3].desc)}</div>
                </a>
              </td>
            </tr>
          </table>
        </td>
      </tr>`
    : '';

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(d.subject)}</title>
</head>
<body style="margin:0;padding:24px 12px;background-color:${theme.outerBg};font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:${theme.bodyText};">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:620px;margin:0 auto;background-color:${theme.cardBg};border:1px solid ${theme.cardBorder};border-radius:18px;overflow:hidden;">
    <tr>
      <td style="background:${theme.heroBg};background-image:${theme.heroGradient};padding:28px 28px 26px 28px;color:${theme.heroText};">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
          <tr>
            <td valign="middle">
              <table role="presentation" cellspacing="0" cellpadding="0" border="0">
                <tr>
                  <td valign="middle" style="padding-right:10px;">
                    <img src="${CANONICAL_ORIGIN}/logo.webp?v=6" alt="PixelCraft AI" width="32" height="32" style="display:block;border-radius:8px;border:1px solid rgba(255,255,255,0.25);" />
                  </td>
                  <td valign="middle">
                    <span style="font-size:13px;font-weight:800;letter-spacing:0.06em;color:${theme.heroText};">PIXELCRAFT AI</span>
                  </td>
                </tr>
              </table>
            </td>
            <td align="right" valign="middle">
              <span style="display:inline-block;padding:5px 11px;border-radius:999px;background:${theme.badgeBg};border:1px solid ${theme.badgeBorder};font-size:10.5px;font-weight:700;letter-spacing:0.08em;color:${theme.badgeColor};">${safeBadge}</span>
            </td>
          </tr>
        </table>
        <h1 style="margin:20px 0 8px 0;font-size:24px;line-height:1.25;font-weight:800;color:${theme.heroText};letter-spacing:-0.01em;">${safeHeroTitle}</h1>
        <p style="margin:0;font-size:13.5px;line-height:1.5;color:${theme.heroSub};">${safeHeroSub}</p>
      </td>
    </tr>
    <tr>
      <td style="padding:28px 28px 18px 28px;">
        <p style="margin:0 0 14px 0;font-size:17px;font-weight:700;color:${theme.heading};">${safeGreeting}</p>
        <div style="background:${theme.accentSoft};border:1px solid ${theme.cardBorder};border-radius:14px;padding:18px 20px;">
          ${richBodyHtml}
        </div>
      </td>
    </tr>
    ${toolsShowcaseHtml}
    <tr>
      <td align="center" style="padding:6px 28px 28px 28px;">
        <a href="${safeCtaUrl}" target="_blank" rel="noopener noreferrer" style="display:inline-block;background-color:${theme.ctaSolid};background-image:${theme.ctaBg};color:${theme.ctaText};padding:14px 30px;border-radius:12px;text-decoration:none;font-size:15px;font-weight:700;letter-spacing:0.01em;">
          ${safeCtaLabel}
        </a>
        <div style="margin-top:12px;font-size:12px;color:${theme.mutedText};word-break:break-all;">
          Direct link: <a href="${safeCtaUrl}" target="_blank" rel="noopener noreferrer" style="color:${theme.accent};text-decoration:underline;">${safeCtaUrl}</a>
        </div>
      </td>
    </tr>
    <tr>
      <td style="background:${theme.footerBg};border-top:1px solid ${theme.divider};padding:18px 24px;text-align:center;font-size:12px;line-height:1.6;color:${theme.mutedText};">
        <div style="font-weight:700;color:${theme.heading};margin-bottom:4px;">PixelCraft AI — 16 Free Image, PDF, QR, AI &amp; Privacy Utilities</div>
        <div>
          <a href="${CANONICAL_ORIGIN}/#tools" target="_blank" rel="noopener noreferrer" style="color:${theme.accent};text-decoration:none;font-weight:600;">Explore Tools</a>
          &nbsp;&bull;&nbsp;
          <a href="${CANONICAL_ORIGIN}/blog/index.html" target="_blank" rel="noopener noreferrer" style="color:${theme.mutedText};text-decoration:none;">Guides</a>
          &nbsp;&bull;&nbsp;
          <a href="${CANONICAL_ORIGIN}/data-practices.html" target="_blank" rel="noopener noreferrer" style="color:${theme.mutedText};text-decoration:none;">Privacy Architecture</a>
          &nbsp;&bull;&nbsp;
          <a href="${CANONICAL_ORIGIN}/contact-us.html" target="_blank" rel="noopener noreferrer" style="color:${theme.mutedText};text-decoration:none;">Support</a>
        </div>
      </td>
    </tr>
  </table>
</body>
</html>`;

  const textLines = [
    `PIXELCRAFT AI — ${d.badgeText}`,
    d.heroTitle,
    '='.repeat(48),
    '',
    d.greeting,
    '',
    d.message,
    ''
  ];

  if (d.includeToolsShowcase) {
    textLines.push('Featured Tools:');
    FEATURED_EMAIL_TOOLS.forEach(t => textLines.push(`- ${t.name}: ${t.url}`));
    textLines.push('');
  }
  textLines.push(`${d.ctaLabel}: ${d.ctaUrl}`);
  textLines.push('', 'PixelCraft AI — https://pixelcraftaitools.com/');

  return {
    to: d.to,
    subject: d.subject,
    html,
    text: textLines.join('\n'),
    theme: theme.id,
    data: d
  };
}

module.exports = {
  CANONICAL_ORIGIN,
  EMAIL_THEMES,
  FEATURED_EMAIL_TOOLS,
  escapeHtml,
  sanitizeSingleLine,
  isValidEmailAddress,
  sanitizeCtaUrl,
  formatMessageToRichHtml,
  validateAdminEmailInput,
  buildBrandedAdminEmailHtml
};
