(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.PixelCraftToolRegistry = factory();
  }
}(typeof self !== 'undefined' ? self : this, function () {
  const TOOLS = [
    {
      toolId: 'qr-generator',
      name: 'Custom QR Generator',
      shortName: 'QR Studio',
      file: 'qr-generator.html',
      icon: '📱',
      category: 'Privacy & Utility',
      executionMode: 'client',
      executionLabel: '100% Client-Side',
      apiEndpoints: [],
      gscPagePath: '/tools/qr-generator.html',
      aliases: ['Custom QR Generator', 'Next-Gen QR Studio', 'qr-generator', 'qr-generator.html'],
      subFeatureGroups: {
        studioModes: ['create', 'scan', 'batch', 'vault'],
        payloadTypes: ['url', 'wifi', 'vcard', 'social', 'pdf', 'multi', 'app', 'whatsapp', 'sms', 'email', 'phone', 'geo', 'event', 'text'],
        customTabs: ['styles', 'icons', 'frames', 'ultra'],
        exportFormats: ['png', 'svg', 'gif', 'mp4', 'webm', 'zip']
      },
      opsPanel: 'qr_studio'
    },
    {
      toolId: 'audio-steganography',
      name: 'Audio & Video Steganography',
      shortName: 'A/V Stego',
      file: 'audio-steganography.html',
      icon: '🎬',
      category: 'Steganography & Defense',
      executionMode: 'hybrid',
      executionLabel: 'Client Audio + Server WCTSE/AVR',
      apiEndpoints: ['/api/tools/wctse/analyze', '/api/tools/wctse/embed', '/api/tools/wctse/extract', '/api/tools/avr-shield/analyze', '/api/tools/avr-shield/embed', '/api/tools/avr-shield/extract'],
      gscPagePath: '/tools/audio-steganography.html',
      aliases: ['Audio & Video Steganography', 'audio-steganography', 'audio-steganography.html'],
      subFeatureGroups: {
        modes: ['audio', 'video'],
        actions: ['encode', 'decode'],
        engines: ['dsss_lsb', 'wctse', 'avr_shield']
      },
      opsPanel: 'forensic_decoder'
    },
    {
      toolId: 'advanced-decoy',
      name: 'Decoy Steganography',
      shortName: 'Decoy Stego',
      file: 'advanced-decoy.html',
      icon: '🎭',
      category: 'Steganography & Defense',
      executionMode: 'client',
      executionLabel: '100% Client-Side',
      apiEndpoints: [],
      gscPagePath: '/tools/advanced-decoy.html',
      aliases: ['Decoy Steganography', 'Advanced Decoy Steganography', 'advanced-decoy', 'advanced-decoy.html'],
      subFeatureGroups: {
        actions: ['encrypt', 'decrypt'],
        modes: ['whatsapp', 'lossless']
      },
      opsPanel: 'forensic_decoder'
    },
    {
      toolId: 'digital-fingerprint-wiper',
      name: 'Digital Fingerprint Wiper',
      shortName: 'Fingerprint Wiper',
      file: 'digital-fingerprint-wiper.html',
      icon: '🛡️',
      category: 'Privacy & Forensics',
      executionMode: 'client',
      executionLabel: '100% Client-Side',
      apiEndpoints: [],
      gscPagePath: '/tools/digital-fingerprint-wiper.html',
      aliases: ['Digital Fingerprint Wiper', 'digital-fingerprint-wiper', 'digital-fingerprint-wiper.html'],
      subFeatureGroups: {
        modes: ['prnu_scrub', 'qim_watermark', 'batch_wipe'],
        exportFormats: ['jpg', 'png', 'webp']
      },
      opsPanel: 'forensic_decoder'
    },
    {
      toolId: 'forensic-sanitizer',
      name: 'Forensic Image Sanitizer',
      shortName: 'Forensic Sanitizer',
      file: 'forensic-sanitizer.html',
      icon: '🧹',
      category: 'Privacy & Forensics',
      executionMode: 'server',
      executionLabel: 'Server RAM + HMAC-SHA256',
      apiEndpoints: ['/api/tools/forensic-sanitize', '/api/tools/verify-seal'],
      gscPagePath: '/tools/forensic-sanitizer.html',
      aliases: ['Forensic Image Sanitizer', 'Forensic Metadata Sanitizer', 'forensic-sanitizer', 'forensic-sanitizer.html'],
      subFeatureGroups: {
        actions: ['sanitize', 'verify_seal'],
        sealSources: ['EXIF_METADATA_HEADER', 'PIXEL_DOMAIN_RECOVERED', 'NONE']
      },
      opsPanel: 'seal_verifier'
    },
    {
      toolId: 'exif-viewer',
      name: 'EXIF Data Viewer',
      shortName: 'EXIF Viewer',
      file: 'exif-viewer.html',
      icon: '🔍',
      category: 'Privacy & Forensics',
      executionMode: 'client',
      executionLabel: '100% Client-Side',
      apiEndpoints: [],
      gscPagePath: '/tools/exif-viewer.html',
      aliases: ['EXIF Data Viewer', 'exif-viewer', 'exif-viewer.html'],
      subFeatureGroups: {
        tabs: ['overview', 'ghost', 'ai_xray', 'ela_tampering', 'binary_hex', 'strip_batch']
      },
      opsPanel: 'feature_breakdown'
    },
    {
      toolId: 'phishing-scanner',
      name: 'Phishing Link Scanner',
      shortName: 'Phishing Scanner',
      file: 'phishing-scanner.html',
      icon: '🕸️',
      category: 'Security & Threat Intel',
      executionMode: 'server',
      executionLabel: 'DNS/TLS/RDAP + Gemini Threat Intel',
      apiEndpoints: ['/api/scan-link', '/api/scan-link/batch'],
      gscPagePath: '/tools/phishing-scanner.html',
      aliases: ['Phishing Link Scanner', 'Phishing & Malware Scanner', 'phishing-scanner', 'phishing-scanner.html'],
      subFeatureGroups: {
        riskTiers: ['verified_safe', 'safe', 'suspicious', 'high', 'critical', 'ssrf_blocked'],
        flags: ['shortener_unmasked', 'ai_reasoning', 'blocklist_hit', 'homograph_xray', 'batch_sms_triage', 'quishing_qr_decode']
      },
      opsPanel: 'phishing_sandbox'
    },
    {
      toolId: 'ai-dubbing',
      name: 'AI Audio & Video Dubbing',
      shortName: 'AI Dubbing',
      file: 'ai-dubbing.html',
      icon: '🎙️',
      category: 'AI Media',
      executionMode: 'server',
      executionLabel: 'Groq Whisper + Qwen + Google TTS + FFmpeg',
      apiEndpoints: ['/api/dub-media'],
      gscPagePath: '/tools/ai-dubbing.html',
      aliases: ['AI Audio & Video Dubbing', 'ai-dubbing', 'ai-dubbing.html'],
      subFeatureGroups: {
        languages: ['English', 'Hindi', 'Spanish', 'French', 'German', 'Japanese', 'Korean', 'Arabic'],
        mediaTypes: ['audio', 'video']
      },
      opsPanel: 'ai_dubbing_ops'
    },
    {
      toolId: 'ai-captions',
      name: 'AI Captions & Transcript Studio',
      shortName: 'AI Captions',
      file: 'ai-captions.html',
      icon: '📝',
      category: 'AI Media',
      executionMode: 'hybrid',
      executionLabel: 'Gemini Files API + FFmpeg / Browser Canvas',
      apiEndpoints: ['/api/tools/transcribe-media', '/api/tools/burn-subtitles', '/api/tools/captions-capabilities'],
      gscPagePath: '/tools/ai-captions.html',
      aliases: ['AI Captions & Transcript Studio', 'AI Captions', 'ai-captions', 'ai-captions.html', 'captions', 'transcript'],
      subFeatureGroups: {
        modes: ['smart_standard', 'smart_short', 'verbatim_standard', 'verbatim_short'],
        languages: ['Original', 'English', 'Hindi', 'Urdu', 'Roman Urdu', 'Spanish', 'French', 'German', 'Arabic'],
        exportFormats: ['srt', 'vtt', 'txt', 'json', 'mp4', 'webm']
      },
      opsPanel: 'feature_breakdown'
    },
    {
      toolId: 'pdf-to-link',
      name: 'PDF to Link Converter',
      shortName: 'PDF to Link',
      file: 'pdf-to-link.html',
      icon: '🔗',
      category: 'Document Utility',
      executionMode: 'server',
      executionLabel: 'Server 24h Ephemeral Vault',
      apiEndpoints: ['/api/upload-pdf'],
      gscPagePath: '/tools/pdf-to-link.html',
      aliases: ['PDF to Link', 'PDF to Link Converter', 'pdf-to-link', 'pdf-to-link.html'],
      subFeatureGroups: {
        actions: ['upload_pdf', 'copy_link', 'download_qr']
      },
      opsPanel: 'pdf_vault'
    },
    {
      toolId: 'images-to-pdf',
      name: 'Images to PDF',
      shortName: 'Images to PDF',
      file: 'images-to-pdf.html',
      icon: '📄',
      category: 'Document Utility',
      executionMode: 'client',
      executionLabel: '100% Client-Side',
      apiEndpoints: [],
      gscPagePath: '/tools/images-to-pdf.html',
      aliases: ['Images to PDF', 'images-to-pdf', 'images-to-pdf.html'],
      subFeatureGroups: {
        pageSizes: ['a4', 'letter', 'auto'],
        orientations: ['portrait', 'landscape', 'auto'],
        margins: ['none', 'small', 'large']
      },
      opsPanel: 'feature_breakdown'
    },
    {
      toolId: 'image-compressor',
      name: 'Image Compressor',
      shortName: 'Compressor',
      file: 'image-compressor.html',
      icon: '🗜️',
      category: 'Image Studio',
      executionMode: 'client',
      executionLabel: '100% Client-Side',
      apiEndpoints: [],
      gscPagePath: '/tools/image-compressor.html',
      aliases: ['Image Compressor', 'image-compressor', 'image-compressor.html'],
      subFeatureGroups: {
        formats: ['jpg', 'webp', 'png'],
        modes: ['quality_slider', 'target_kb']
      },
      opsPanel: 'feature_breakdown'
    },
    {
      toolId: 'format-converter',
      name: 'Format Converter',
      shortName: 'Format Converter',
      file: 'format-converter.html',
      icon: '🔄',
      category: 'Image Studio',
      executionMode: 'client',
      executionLabel: '100% Client-Side',
      apiEndpoints: [],
      gscPagePath: '/tools/format-converter.html',
      aliases: ['Format Converter', 'format-converter', 'format-converter.html'],
      subFeatureGroups: {
        formats: ['jpg', 'png', 'webp']
      },
      opsPanel: 'feature_breakdown'
    },
    {
      toolId: 'smart-resize',
      name: 'Smart Social Resize',
      shortName: 'Smart Resize',
      file: 'smart-resize.html',
      icon: '📐',
      category: 'Image Studio',
      executionMode: 'client',
      executionLabel: '100% Client-Side',
      apiEndpoints: [],
      gscPagePath: '/tools/smart-resize.html',
      aliases: ['Smart Social Resize', 'smart-resize', 'smart-resize.html'],
      subFeatureGroups: {
        units: ['px', 'cm', 'kb', 'social_preset']
      },
      opsPanel: 'feature_breakdown'
    },
    {
      toolId: 'watermark-adder',
      name: 'Watermark Adder',
      shortName: 'Watermark Adder',
      file: 'watermark-adder.html',
      icon: '🏷️',
      category: 'Image Studio',
      executionMode: 'client',
      executionLabel: '100% Client-Side',
      apiEndpoints: [],
      gscPagePath: '/tools/watermark-adder.html',
      aliases: ['Watermark Adder', 'watermark-adder', 'watermark-adder.html'],
      subFeatureGroups: {
        studioModes: ['studio', 'canary', 'verify'],
        layerTypes: ['text', 'logo', 'qr'],
        stegoEngines: ['hybrid', 'macro-haar', 'dct-qim'],
        positions: ['center', 'tile', 'staggered-tile', 'bottom-right', 'bottom-left', 'top-right', 'top-left', 'custom'],
        fonts: ['bold', 'normal', 'bold-italic'],
        exportFormats: ['png', 'jpg', 'webp', 'zip']
      },
      opsPanel: 'feature_breakdown'
    },
    {
      toolId: 'color-palette',
      name: 'Color Palette Extractor',
      shortName: 'Color Palette',
      file: 'color-palette.html',
      icon: '🎨',
      category: 'Image Studio',
      executionMode: 'client',
      executionLabel: '100% Client-Side',
      apiEndpoints: [],
      gscPagePath: '/tools/color-palette.html',
      aliases: ['Color Palette Extractor', 'color-palette', 'color-palette.html'],
      subFeatureGroups: {
        counts: ['5', '8', '12', '16'],
        exports: ['hex', 'png']
      },
      opsPanel: 'feature_breakdown'
    }
  ];

  const SITE_PAGES = [
    {
      toolId: 'site-homepage',
      name: 'PixelCraft Homepage',
      shortName: 'Homepage',
      file: 'index.html',
      icon: '🌐',
      category: 'Website Core',
      executionMode: 'website',
      executionLabel: 'Website Page',
      apiEndpoints: [],
      gscPagePath: '/',
      aliases: ['homepage', 'home', 'index', 'index.html', 'site-homepage', 'site-home', 'home page', 'main', 'site'],
      isSitePage: true
    },
    {
      toolId: 'site-hub',
      name: 'Decentralized Tools Hub',
      shortName: 'Tools Hub',
      file: 'hub.html',
      icon: '🚀',
      category: 'Website Core',
      executionMode: 'website',
      executionLabel: 'Website Page',
      apiEndpoints: [],
      gscPagePath: '/hub.html',
      aliases: ['hub', 'hub.html', 'tools-hub', 'site-hub'],
      isSitePage: true
    },
    {
      toolId: 'site-blog',
      name: 'Research & Blog Hub',
      shortName: 'Blog & Articles',
      file: 'blog.html',
      icon: '📚',
      category: 'Website Content',
      executionMode: 'website',
      executionLabel: 'Website Page',
      apiEndpoints: [],
      gscPagePath: '/blog.html',
      aliases: ['blog', 'blog.html', 'site-blog', 'articles', 'research-blog', 'blog/index.html'],
      isSitePage: true
    },
    {
      toolId: 'site-contact',
      name: 'Contact & Inquiries',
      shortName: 'Contact Us',
      file: 'contact-us.html',
      icon: '✉️',
      category: 'Website Core',
      executionMode: 'website',
      executionLabel: 'Website Page',
      apiEndpoints: ['/api/contact-us'],
      gscPagePath: '/contact-us.html',
      aliases: ['contact', 'contact-us', 'contact-us.html', 'site-contact'],
      isSitePage: true
    },
    {
      toolId: 'site-legal',
      name: 'Legal, Privacy & Compliance',
      shortName: 'Legal & Privacy',
      file: 'privacy-policy.html',
      icon: '📜',
      category: 'Website Legal',
      executionMode: 'website',
      executionLabel: 'Website Page',
      apiEndpoints: [],
      gscPagePath: '/privacy-policy.html',
      aliases: [
        'privacy', 'privacy-policy', 'privacy-policy.html',
        'terms', 'terms-conditions', 'terms-conditions.html',
        'data-practices', 'data-practices.html',
        'cookies-policy', 'cookies-policy.html',
        'disclaimer', 'disclaimer.html',
        'security-whitepaper', 'security-whitepaper.html',
        'legal', 'site-legal'
      ],
      isSitePage: true
    },
    {
      toolId: 'site-about',
      name: 'About PixelCraft AI',
      shortName: 'About Us',
      file: 'about-us.html',
      icon: 'ℹ️',
      category: 'Website Core',
      executionMode: 'website',
      executionLabel: 'Website Page',
      apiEndpoints: [],
      gscPagePath: '/about-us.html',
      aliases: ['about', 'about-us', 'about-us.html', 'site-about'],
      isSitePage: true
    },
    {
      toolId: 'site-auth',
      name: 'Account & Login Portal',
      shortName: 'Login Portal',
      file: 'login.html',
      icon: '🔐',
      category: 'Website Core',
      executionMode: 'website',
      executionLabel: 'Website Page',
      apiEndpoints: ['/auth/google'],
      gscPagePath: '/login.html',
      aliases: ['login', 'login.html', 'auth', 'site-auth'],
      isSitePage: true
    },
    {
      toolId: 'site-general',
      name: 'Website Browsing',
      shortName: 'Website Browsing',
      file: 'index.html',
      icon: '🌐',
      category: 'Website Core',
      executionMode: 'website',
      executionLabel: 'Website Page',
      apiEndpoints: [],
      gscPagePath: '/',
      aliases: ['site-general', 'site-wide', 'general-website'],
      isSitePage: true
    }
  ];

  const BY_ID = {};
  const ALIAS_MAP = {};

  TOOLS.forEach(t => {
    BY_ID[t.toolId] = t;
    ALIAS_MAP[t.toolId.toLowerCase()] = t.toolId;
    ALIAS_MAP[t.file.toLowerCase()] = t.toolId;
    ALIAS_MAP[t.name.toLowerCase()] = t.toolId;
    (t.aliases || []).forEach(a => {
      ALIAS_MAP[String(a).toLowerCase()] = t.toolId;
    });
  });

  SITE_PAGES.forEach(sp => {
    BY_ID[sp.toolId] = sp;
    ALIAS_MAP[sp.toolId.toLowerCase()] = sp.toolId;
    ALIAS_MAP[sp.file.toLowerCase()] = sp.toolId;
    ALIAS_MAP[sp.name.toLowerCase()] = sp.toolId;
    (sp.aliases || []).forEach(a => {
      ALIAS_MAP[String(a).toLowerCase()] = sp.toolId;
    });
  });

  function resolveToolId(input) {
    if (!input || typeof input !== 'string') return null;
    const clean = input.trim().toLowerCase().replace(/^\/?tools\//, '').replace(/[?#].*$/, '');
    if (ALIAS_MAP[clean]) return ALIAS_MAP[clean];
    const noHtml = clean.replace(/\.html$/, '');
    if (ALIAS_MAP[noHtml]) return ALIAS_MAP[noHtml];
    if (clean === '' || clean === '/') return 'site-homepage';
    if (clean.indexOf('blog/') === 0 || clean.indexOf('/blog/') === 0) return 'site-blog';
    if (clean.indexOf('site-') === 0 && BY_ID[clean]) return clean;
    return null;
  }

  function getToolById(input) {
    const id = resolveToolId(input);
    return id ? BY_ID[id] : null;
  }

  function isSitePage(input) {
    const id = resolveToolId(input);
    return !!(id && BY_ID[id] && BY_ID[id].isSitePage);
  }

  return {
    TOOLS,
    SITE_PAGES,
    ALL_PAGES: [...TOOLS, ...SITE_PAGES],
    BY_ID,
    resolveToolId,
    getToolById,
    isSitePage
  };
}));
