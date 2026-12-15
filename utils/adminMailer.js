'use strict';

const CANONICAL_ORIGIN = 'https://pixelcraftaitools.com';

const EMAIL_TOOL_CATALOG = Object.freeze({
  'image-compressor': {
    id: 'image-compressor',
    icon: '🖼️',
    name: 'Image Compressor',
    desc: 'Compress JPG, PNG & WebP cleanly to exact 20KB–200KB exam or web targets.',
    url: `${CANONICAL_ORIGIN}/tools/image-compressor.html`
  },
  'smart-resize': {
    id: 'smart-resize',
    icon: '📐',
    name: 'Smart Photo Resize',
    desc: '25 instant presets for Indian exam portals (UPSC, SSC, IBPS, Passport) & social.',
    url: `${CANONICAL_ORIGIN}/tools/smart-resize.html`
  },
  'format-converter': {
    id: 'format-converter',
    icon: '🔄',
    name: 'Format Converter',
    desc: 'Convert PNG, JPG, WebP & AVIF batches rapidly in your browser.',
    url: `${CANONICAL_ORIGIN}/tools/format-converter.html`
  },
  'images-to-pdf': {
    id: 'images-to-pdf',
    icon: '📄',
    name: 'Images to PDF',
    desc: 'Merge photos & scanned documents into clean PDFs locally.',
    url: `${CANONICAL_ORIGIN}/tools/images-to-pdf.html`
  },
  'pdf-to-link': {
    id: 'pdf-to-link',
    icon: '🔗',
    name: 'PDF to Link',
    desc: 'Generate a temporary 24-hour shareable link & QR code for PDF files.',
    url: `${CANONICAL_ORIGIN}/tools/pdf-to-link.html`
  },
  'qr-generator': {
    id: 'qr-generator',
    icon: '📱',
    name: 'Custom QR Studio',
    desc: 'Design custom logo QR codes & scan suspicious QR payloads safely.',
    url: `${CANONICAL_ORIGIN}/tools/qr-generator.html`
  },
  'phishing-scanner': {
    id: 'phishing-scanner',
    icon: '🛡️',
    name: 'Phishing Link Scanner',
    desc: 'Inspect suspicious URLs, SMS forwards & QR codes for IDN homoglyphs & DNS/TLS clues.',
    url: `${CANONICAL_ORIGIN}/tools/phishing-scanner.html`
  },
  'forensic-sanitizer': {
    id: 'forensic-sanitizer',
    icon: '🧹',
    name: 'Forensic Sanitizer',
    desc: 'Strip hidden metadata, inspect container trailers & re-encode clean images.',
    url: `${CANONICAL_ORIGIN}/tools/forensic-sanitizer.html`
  },
  'exif-viewer': {
    id: 'exif-viewer',
    icon: '🔍',
    name: 'EXIF Data Viewer',
    desc: 'Inspect camera telemetry, GPS tags & metadata right inside your browser.',
    url: `${CANONICAL_ORIGIN}/tools/exif-viewer.html`
  },
  'advanced-decoy': {
    id: 'advanced-decoy',
    icon: '🎭',
    name: 'Decoy Steganography',
    desc: 'Dual-password plausible deniability carrier encoding inside PNG images.',
    url: `${CANONICAL_ORIGIN}/tools/advanced-decoy.html`
  },
  'ai-captions': {
    id: 'ai-captions',
    icon: '🎬',
    name: 'AI Captions Studio',
    desc: 'Generate timestamps, SRT/VTT captions & burn-ins across 13 language modes.',
    url: `${CANONICAL_ORIGIN}/tools/ai-captions.html`
  },
  'ai-dubbing': {
    id: 'ai-dubbing',
    icon: '🎙️',
    name: 'AI Audio & Video Dubbing',
    desc: 'Translate & dub audio or video clips up to 20MB across supported languages.',
    url: `${CANONICAL_ORIGIN}/tools/ai-dubbing.html`
  }
});

const EMAIL_TOOL_BUNDLES = Object.freeze({
  popular: ['image-compressor', 'smart-resize', 'phishing-scanner', 'ai-captions'],
  'media-pdf': ['image-compressor', 'smart-resize', 'format-converter', 'images-to-pdf'],
  security: ['phishing-scanner', 'forensic-sanitizer', 'exif-viewer', 'advanced-decoy'],
  'ai-qr': ['ai-captions', 'ai-dubbing', 'qr-generator', 'pdf-to-link']
});

const FEATURED_EMAIL_TOOLS = Object.freeze(
  EMAIL_TOOL_BUNDLES.popular.map(id => EMAIL_TOOL_CATALOG[id])
);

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
    accentSoft: 'rgba(34, 211, 238, 0.08)',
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
    accentSoft: 'rgba(16, 185, 129, 0.08)',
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
    accentSoft: 'rgba(168, 85, 247, 0.09)',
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

function interpolateTokens(text, ctx) {
  return String(text ?? '')
    .replace(/\{\{\s*firstName\s*\}\}/gi, ctx.firstName || 'Creator')
    .replace(/\{\{\s*name\s*\}\}/gi, ctx.name || 'Creator')
    .replace(/\{\{\s*email\s*\}\}/gi, ctx.email || '')
    .replace(/\{\{\s*lastTool\s*\}\}/gi, ctx.lastTool || 'PixelCraft AI Studio')
    .replace(/\{\{\s*toolsUsed\s*\}\}/gi, String(ctx.toolsUsed || 0));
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
            <td valign="top" style="width:20px;padding:4px 0;color:${theme.accent};font-weight:700;font-size:13px;">✦</td>
            <td valign="top" style="padding:4px 0 4px 6px;color:${theme.bodyText};font-size:14px;line-height:1.58;">${safeLine}</td>
          </tr>`;
      }).join('');
      return `
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:12px 0;background:${theme.tileBg};border:1px solid ${theme.tileBorder};border-left:4px solid ${theme.accentBorder};border-radius:10px;">
          <tr>
            <td style="padding:10px 13px;">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">${itemsHtml}</table>
            </td>
          </tr>
        </table>`;
    }

    const renderedLines = [];
    let pendingList = [];

    const flushList = () => {
      if (!pendingList.length) return;
      renderedLines.push(`
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:10px 0;background:${theme.tileBg};border:1px solid ${theme.tileBorder};border-left:4px solid ${theme.accentBorder};border-radius:10px;">
          <tr>
            <td style="padding:10px 13px;">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
                ${pendingList.map(item => `
                  <tr>
                    <td valign="top" style="width:20px;padding:4px 0;color:${theme.accent};font-weight:700;font-size:13px;">✦</td>
                    <td valign="top" style="padding:4px 0 4px 6px;color:${theme.bodyText};font-size:14px;line-height:1.58;">${item}</td>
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
          renderedLines.push(`<p style="margin:12px 0 4px 0;font-size:11.5px;font-weight:700;text-transform:uppercase;letter-spacing:0.08em;color:${theme.accent};">${escaped}</p>`);
        } else {
          renderedLines.push(`<p style="margin:0 0 11px 0;font-size:14.5px;line-height:1.65;color:${theme.bodyText};">${escaped}</p>`);
        }
      }
    }
    flushList();
    return renderedLines.join('');
  }).join('');
}

function resolveShowcaseTools(input = {}) {
  if (Array.isArray(input.selectedToolIds) && input.selectedToolIds.length > 0) {
    const valid = input.selectedToolIds
      .map(id => EMAIL_TOOL_CATALOG[String(id || '').trim()])
      .filter(Boolean)
      .slice(0, 4);
    if (valid.length > 0) return valid;
  }
  const bundleKey = Object.prototype.hasOwnProperty.call(EMAIL_TOOL_BUNDLES, input.toolBundle)
    ? input.toolBundle
    : 'popular';
  return EMAIL_TOOL_BUNDLES[bundleKey].map(id => EMAIL_TOOL_CATALOG[id]).filter(Boolean);
}

function validateAdminEmailInput(input = {}) {
  const to = String(input.to || '').trim().slice(0, 254);
  if (!isValidEmailAddress(to)) {
    return { valid: false, error: 'Enter a valid recipient email address.' };
  }

  const recipientName = sanitizeSingleLine(input.recipientName, 80);
  const firstName = recipientName ? recipientName.split(/\s+/)[0] : '';
  const tokenCtx = {
    firstName,
    name: recipientName,
    email: to,
    lastTool: sanitizeSingleLine(input.lastTool, 64),
    toolsUsed: Math.max(0, Number(input.toolsUsed) || 0)
  };

  const subject = sanitizeSingleLine(interpolateTokens(input.subject, tokenCtx), 160);
  if (!subject) {
    return { valid: false, error: 'Email subject cannot be empty.' };
  }

  const rawMessage = interpolateTokens(String(input.message || '').replace(/\r\n/g, '\n').trim(), tokenCtx);
  if (!rawMessage) {
    return { valid: false, error: 'Message content cannot be empty.' };
  }
  if (rawMessage.length > 4000) {
    return { valid: false, error: 'Message content must be 4,000 characters or fewer.' };
  }

  const themeKey = Object.prototype.hasOwnProperty.call(EMAIL_THEMES, input.templateTheme)
    ? input.templateTheme
    : 'obsidian-cyan';

  const badgeText = sanitizeSingleLine(input.badgeText || 'PIXELCRAFT AI STUDIO', 48);
  const heroTitle = sanitizeSingleLine(interpolateTokens(input.heroTitle || subject, tokenCtx), 120);
  const heroSubtitle = sanitizeSingleLine(input.heroSubtitle || 'Privacy-First Media, QR, PDF & Threat Forensics Workspace', 140);
  const greeting = sanitizeSingleLine(
    interpolateTokens(input.greeting || (firstName ? `Hi ${firstName},` : 'Hello there,'), tokenCtx),
    90
  );
  const calloutText = sanitizeSingleLine(interpolateTokens(input.calloutText || '', tokenCtx), 180);
  const senderName = sanitizeSingleLine(input.senderName || '', 60);
  const senderRole = sanitizeSingleLine(input.senderRole || '', 80);
  const ctaLabel = sanitizeSingleLine(interpolateTokens(input.ctaLabel || 'Explore All 16 Free Tools ->', tokenCtx), 60);
  const ctaUrl = sanitizeCtaUrl(input.ctaUrl);
  const includeToolsShowcase = input.includeToolsShowcase !== false;
  const toolBundle = Object.prototype.hasOwnProperty.call(EMAIL_TOOL_BUNDLES, input.toolBundle)
    ? input.toolBundle
    : 'popular';
  const showcaseTools = resolveShowcaseTools(input);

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
      calloutText,
      senderName,
      senderRole,
      ctaLabel,
      ctaUrl,
      includeToolsShowcase,
      toolBundle,
      showcaseTools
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

  const calloutHtml = d.calloutText
    ? `
      <div style="margin:0 0 14px 0;padding:11px 14px;border-radius:10px;background:${theme.tileBg};border:1px solid ${theme.accentBorder};font-size:13px;line-height:1.5;color:${theme.heading};font-weight:600;">
        <span style="color:${theme.accent};margin-right:6px;">⚡</span>${linkifyEscapedText(escapeHtml(d.calloutText), theme.accent)}
      </div>`
    : '';

  const signatureHtml = d.senderName
    ? `
      <tr>
        <td class="pc-sec-pad" style="padding:2px 22px 14px 22px;">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background:${theme.tileBg};border:1px solid ${theme.tileBorder};border-radius:10px;">
            <tr>
              <td style="padding:11px 14px;">
                <div style="font-size:13px;font-weight:700;color:${theme.heading};">
                  ✓ ${escapeHtml(d.senderName)}
                </div>
                ${d.senderRole ? `<div style="font-size:11.5px;color:${theme.mutedText};margin-top:2px;">${escapeHtml(d.senderRole)}</div>` : ''}
              </td>
            </tr>
          </table>
        </td>
      </tr>`
    : '';

  const renderToolRow = (leftTool, rightTool) => `
    <tr>
      <td class="pc-tool-col" width="49%" valign="top" style="padding:0 6px 8px 0;">
        <a href="${escapeHtml(leftTool.url)}" target="_blank" rel="noopener noreferrer" class="pc-tool-card" style="display:block;text-decoration:none;background:${theme.tileBg};border:1px solid ${theme.tileBorder};border-radius:10px;padding:12px;">
          <div style="font-size:16px;margin-bottom:4px;">${leftTool.icon}</div>
          <div style="font-size:13px;font-weight:700;color:${theme.heading};margin-bottom:3px;">${escapeHtml(leftTool.name)}</div>
          <div style="font-size:11.5px;line-height:1.45;color:${theme.mutedText};">${escapeHtml(leftTool.desc)}</div>
        </a>
      </td>
      ${rightTool ? `
      <td class="pc-tool-col" width="49%" valign="top" style="padding:0 0 8px 6px;">
        <a href="${escapeHtml(rightTool.url)}" target="_blank" rel="noopener noreferrer" class="pc-tool-card" style="display:block;text-decoration:none;background:${theme.tileBg};border:1px solid ${theme.tileBorder};border-radius:10px;padding:12px;">
          <div style="font-size:16px;margin-bottom:4px;">${rightTool.icon}</div>
          <div style="font-size:13px;font-weight:700;color:${theme.heading};margin-bottom:3px;">${escapeHtml(rightTool.name)}</div>
          <div style="font-size:11.5px;line-height:1.45;color:${theme.mutedText};">${escapeHtml(rightTool.desc)}</div>
        </a>
      </td>` : '<td class="pc-tool-col" width="49%"></td>'}
    </tr>`;

  let toolRowsHtml = '';
  for (let i = 0; i < d.showcaseTools.length; i += 2) {
    toolRowsHtml += renderToolRow(d.showcaseTools[i], d.showcaseTools[i + 1]);
  }

  const toolsShowcaseHtml = d.includeToolsShowcase && d.showcaseTools.length > 0
    ? `
      <tr>
        <td class="pc-tools-pad" style="padding:4px 22px 16px 22px;">
          <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.08em;color:${theme.accent};margin-bottom:9px;">Featured Workspace Highlights</div>
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
            ${toolRowsHtml}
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
  <style type="text/css">
    @media only screen and (max-width: 600px) {
      .pc-body { padding: 10px 6px !important; }
      .pc-card { border-radius: 14px !important; }
      .pc-hero-pad { padding: 18px 14px 16px 14px !important; }
      .pc-hero-title { font-size: 20px !important; line-height: 1.25 !important; }
      .pc-sec-pad { padding: 16px 14px 10px 14px !important; }
      .pc-msg-box { padding: 13px 12px !important; border-radius: 10px !important; }
      .pc-tools-pad { padding: 4px 14px 14px 14px !important; }
      .pc-tool-col { display: block !important; width: 100% !important; padding: 0 0 8px 0 !important; }
      .pc-tool-card { padding: 11px 12px !important; }
      .pc-cta-pad { padding: 4px 14px 18px 14px !important; }
      .pc-cta-btn { display: block !important; width: 100% !important; box-sizing: border-box !important; text-align: center !important; padding: 13px 16px !important; }
      .pc-footer-pad { padding: 14px 12px !important; }
    }
  </style>
</head>
<body class="pc-body" style="margin:0;padding:18px 10px;background-color:${theme.outerBg};font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:${theme.bodyText};">
  <table role="presentation" class="pc-card" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:600px;margin:0 auto;background-color:${theme.cardBg};border:1px solid ${theme.cardBorder};border-radius:16px;overflow:hidden;">
    <tr>
      <td class="pc-hero-pad" style="background:${theme.heroBg};background-image:${theme.heroGradient};padding:22px 22px 20px 22px;color:${theme.heroText};">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
          <tr>
            <td valign="middle">
              <table role="presentation" cellspacing="0" cellpadding="0" border="0">
                <tr>
                  <td valign="middle" style="padding-right:8px;">
                    <img src="${CANONICAL_ORIGIN}/logo.webp?v=6" alt="PixelCraft AI" width="28" height="28" style="display:block;border-radius:7px;border:1px solid rgba(255,255,255,0.25);" />
                  </td>
                  <td valign="middle">
                    <span style="font-size:12.5px;font-weight:800;letter-spacing:0.06em;color:${theme.heroText};">PIXELCRAFT AI</span>
                  </td>
                </tr>
              </table>
            </td>
            <td align="right" valign="middle">
              <span style="display:inline-block;padding:4px 9px;border-radius:999px;background:${theme.badgeBg};border:1px solid ${theme.badgeBorder};font-size:10px;font-weight:700;letter-spacing:0.07em;color:${theme.badgeColor};">${safeBadge}</span>
            </td>
          </tr>
        </table>
        <h1 class="pc-hero-title" style="margin:16px 0 6px 0;font-size:22px;line-height:1.25;font-weight:800;color:${theme.heroText};letter-spacing:-0.01em;">${safeHeroTitle}</h1>
        <p style="margin:0;font-size:13px;line-height:1.45;color:${theme.heroSub};">${safeHeroSub}</p>
      </td>
    </tr>
    <tr>
      <td class="pc-sec-pad" style="padding:20px 22px 14px 22px;">
        <p style="margin:0 0 12px 0;font-size:16px;font-weight:700;color:${theme.heading};">${safeGreeting}</p>
        ${calloutHtml}
        <div class="pc-msg-box" style="background:${theme.accentSoft};border:1px solid ${theme.cardBorder};border-radius:12px;padding:15px 16px;">
          ${richBodyHtml}
        </div>
      </td>
    </tr>
    ${toolsShowcaseHtml}
    ${signatureHtml}
    <tr>
      <td class="pc-cta-pad" align="center" style="padding:6px 22px 22px 22px;">
        <a href="${safeCtaUrl}" target="_blank" rel="noopener noreferrer" class="pc-cta-btn" style="display:inline-block;background-color:${theme.ctaSolid};background-image:${theme.ctaBg};color:${theme.ctaText};padding:13px 26px;border-radius:10px;text-decoration:none;font-size:14.5px;font-weight:700;letter-spacing:0.01em;">
          ${safeCtaLabel}
        </a>
        <div style="margin-top:10px;font-size:11.5px;color:${theme.mutedText};word-break:break-all;">
          Direct link: <a href="${safeCtaUrl}" target="_blank" rel="noopener noreferrer" style="color:${theme.accent};text-decoration:underline;">${safeCtaUrl}</a>
        </div>
      </td>
    </tr>
    <tr>
      <td class="pc-footer-pad" style="background:${theme.footerBg};border-top:1px solid ${theme.divider};padding:15px 20px;text-align:center;font-size:11.5px;line-height:1.6;color:${theme.mutedText};">
        <div style="font-weight:700;color:${theme.heading};margin-bottom:3px;">PixelCraft AI — 16 Free Image, PDF, QR, AI &amp; Privacy Utilities</div>
        <div>
          <a href="${CANONICAL_ORIGIN}/#tools" target="_blank" rel="noopener noreferrer" style="color:${theme.accent};text-decoration:none;font-weight:600;">Explore Tools</a>
          &nbsp;&bull;&nbsp;
          <a href="${CANONICAL_ORIGIN}/blog/index.html" target="_blank" rel="noopener noreferrer" style="color:${theme.mutedText};text-decoration:none;">Guides</a>
          &nbsp;&bull;&nbsp;
          <a href="${CANONICAL_ORIGIN}/data-practices.html" target="_blank" rel="noopener noreferrer" style="color:${theme.mutedText};text-decoration:none;">Privacy</a>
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
    ''
  ];
  if (d.calloutText) {
    textLines.push(`[Highlight] ${d.calloutText}`, '');
  }
  textLines.push(d.message, '');

  if (d.includeToolsShowcase && d.showcaseTools.length > 0) {
    textLines.push('Featured Tools:');
    d.showcaseTools.forEach(t => textLines.push(`- ${t.name}: ${t.url}`));
    textLines.push('');
  }
  if (d.senderName) {
    textLines.push(`— ${d.senderName}${d.senderRole ? ` (${d.senderRole})` : ''}`, '');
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
  EMAIL_TOOL_CATALOG,
  EMAIL_TOOL_BUNDLES,
  FEATURED_EMAIL_TOOLS,
  escapeHtml,
  sanitizeSingleLine,
  isValidEmailAddress,
  sanitizeCtaUrl,
  interpolateTokens,
  formatMessageToRichHtml,
  resolveShowcaseTools,
  validateAdminEmailInput,
  buildBrandedAdminEmailHtml
};
