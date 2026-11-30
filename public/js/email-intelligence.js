/**
 * PixelCraft AI - Isomorphic Email Intelligence & Typo Correction Engine
 * Runs identically in the browser (window.PixelCraftEmailIntelligence) and Node.js (module.exports).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.PixelCraftEmailIntelligence = factory();
  }
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // Verified legitimate email providers (never flagged as typos)
  const KNOWN_VALID_PROVIDERS = new Set([
    'gmail.com', 'googlemail.com',
    'yahoo.com', 'yahoo.in', 'yahoo.co.in', 'yahoo.co.uk', 'ymail.com', 'rocketmail.com',
    'hotmail.com', 'hotmail.co.uk',
    'outlook.com', 'outlook.in', 'outlook.co.uk', 'live.com', 'live.in', 'msn.com',
    'icloud.com', 'me.com', 'mac.com',
    'proton.me', 'protonmail.com', 'protonmail.ch', 'pm.me',
    'zoho.com', 'zohomail.com', 'zohomail.in',
    'aol.com', 'rediffmail.com', 'yandex.com', 'yandex.ru',
    'gmx.com', 'gmx.net', 'gmx.de', 'web.de',
    'mail.com', 'email.com', 'fastmail.com',
    'tutanota.com', 'tuta.io', 'tuta.com',
    'duck.com', 'hey.com', 'hey.ai', 'hushmail.com', 'inbox.com',
    'mail.ru', 'qq.com', '163.com'
  ]);

  // Major providers used as targets for fuzzy typo correction (ordered by popularity)
  const FUZZY_TARGET_PROVIDERS = [
    { domain: 'gmail.com', sld: 'gmail', tld: 'com', rank: 100 },
    { domain: 'yahoo.com', sld: 'yahoo', tld: 'com', rank: 90 },
    { domain: 'outlook.com', sld: 'outlook', tld: 'com', rank: 88 },
    { domain: 'hotmail.com', sld: 'hotmail', tld: 'com', rank: 85 },
    { domain: 'icloud.com', sld: 'icloud', tld: 'com', rank: 82 },
    { domain: 'protonmail.com', sld: 'protonmail', tld: 'com', rank: 78 },
    { domain: 'proton.me', sld: 'proton', tld: 'me', rank: 77 },
    { domain: 'rediffmail.com', sld: 'rediffmail', tld: 'com', rank: 74 },
    { domain: 'zohomail.com', sld: 'zohomail', tld: 'com', rank: 72 },
    { domain: 'zoho.com', sld: 'zoho', tld: 'com', rank: 70 },
    { domain: 'googlemail.com', sld: 'googlemail', tld: 'com', rank: 68 },
    { domain: 'yandex.com', sld: 'yandex', tld: 'com', rank: 65 },
    { domain: 'fastmail.com', sld: 'fastmail', tld: 'com', rank: 63 },
    { domain: 'tutanota.com', sld: 'tutanota', tld: 'com', rank: 61 },
    { domain: 'rocketmail.com', sld: 'rocketmail', tld: 'com', rank: 60 },
    { domain: 'ymail.com', sld: 'ymail', tld: 'com', rank: 59 },
    { domain: 'yahoo.co.in', sld: 'yahoo', tld: 'co.in', rank: 58 },
    { domain: 'yahoo.co.uk', sld: 'yahoo', tld: 'co.uk', rank: 57 },
    { domain: 'hotmail.co.uk', sld: 'hotmail', tld: 'co.uk', rank: 56 },
    { domain: 'outlook.in', sld: 'outlook', tld: 'in', rank: 55 }
  ];

  // Authoritative dictionary of provider SLD typos (catches any TLD or in-progress typing)
  const PROVIDER_SLD_TYPOS = {
    // Gmail variants
    gmaif: 'gmail.com',
    gamil: 'gmail.com',
    gmial: 'gmail.com',
    gmai: 'gmail.com',
    gmaill: 'gmail.com',
    gmeil: 'gmail.com',
    gmaik: 'gmail.com',
    gmaip: 'gmail.com',
    gmaio: 'gmail.com',
    gmaol: 'gmail.com',
    gmaul: 'gmail.com',
    gmal: 'gmail.com',
    gmali: 'gmail.com',
    gmil: 'gmail.com',
    gnail: 'gmail.com',
    gemail: 'gmail.com',
    gimail: 'gmail.com',
    gmqil: 'gmail.com',
    ggmail: 'gmail.com',
    hmail: 'gmail.com',
    'g-mail': 'gmail.com',
    'g.mail': 'gmail.com',
    // Yahoo variants
    yaho: 'yahoo.com',
    yahooo: 'yahoo.com',
    yahho: 'yahoo.com',
    yhoo: 'yahoo.com',
    yaoo: 'yahoo.com',
    yhaoo: 'yahoo.com',
    yahool: 'yahoo.com',
    // Outlook variants
    outlok: 'outlook.com',
    outloo: 'outlook.com',
    outllok: 'outlook.com',
    outloook: 'outlook.com',
    otulook: 'outlook.com',
    oultook: 'outlook.com',
    outlookk: 'outlook.com',
    // Hotmail variants
    hotmial: 'hotmail.com',
    hotmaill: 'hotmail.com',
    hotmal: 'hotmail.com',
    homtail: 'hotmail.com',
    htmail: 'hotmail.com',
    hotmeil: 'hotmail.com',
    hitmail: 'hotmail.com',
    hotamil: 'hotmail.com',
    // iCloud variants
    iclud: 'icloud.com',
    icoud: 'icloud.com',
    iclod: 'icloud.com',
    icluod: 'icloud.com',
    iclouds: 'icloud.com',
    // Proton variants
    protonmal: 'protonmail.com',
    prtonmail: 'protonmail.com',
    protonmial: 'protonmail.com',
    protonmaill: 'protonmail.com',
    prton: 'proton.me',
    protom: 'proton.me',
    // Rediff variants
    rediffmal: 'rediffmail.com',
    redifmail: 'rediffmail.com',
    rediffmial: 'rediffmail.com',
    // Zoho variants
    zohoo: 'zoho.com',
    zohomai: 'zohomail.com'
  };

  // Comprehensive disposable / burner email domains (plus subdomain check)
  const DISPOSABLE_DOMAINS = new Set([
    'mailinator.com', 'mailinater.com', 'mailin8r.com', 'mailnator.com', 'notmailinator.com',
    'tempmail.com', 'temp-mail.org', 'temp-mail.io', 'temp-mail.de', 'tempmail.net',
    'tempmail.eu', 'tempmail.plus', 'tempmailo.com', 'tempmailaddress.com', 'tempmail2.com',
    'tempmaildemo.com', 'tempmailer.com', 'tmpmail.org', 'tmpmail.net', 'tempr.email',
    '10minutemail.com', '10minutemail.net', '10minutemail.org', '20minutemail.com',
    'guerrillamail.com', 'guerrillamail.net', 'guerrillamail.org', 'guerrillamail.biz',
    'guerrillamail.de', 'guerrillamailblock.com', 'sharklasers.com', 'grr.la', 'pokemail.net', 'spam4.me',
    'yopmail.com', 'yopmail.fr', 'yopmail.net', 'cool.fr.nf', 'jetable.fr.nf', 'jetable.org',
    'trashmail.com', 'trashmail.net', 'trashmail.org', 'trashmail.de', 'trash-mail.com',
    'trash-mail.de', 'trash-mail.at', 'trashemail.de', 'trashymail.com', 'mytrashmail.com',
    'dispostable.com', 'disposablemail.com', 'discard.email', 'getairmail.com',
    'throwawaymail.com', 'throwaway.email', 'fakeinbox.com', 'fakemailgenerator.com',
    'emailondeck.com', 'mohmal.com', 'mytemp.email', 'mytempemail.com', 'crazymailing.com',
    'generator.email', 'dropmail.me', 'inboxkitten.com', 'burnermail.io', 'getnada.com',
    'nada.email', 'nada.ltd', 'maildrop.cc', 'mailcatch.com', 'emailfake.com',
    'mailnesia.com', 'mintemail.com', 'spamgourmet.com', 'mailnull.com', 'harakirimail.com',
    'incognitomail.org', 'anonymbox.com', '33mail.com', 'spambox.us', 'wegwerfemail.de',
    'wegwerfmail.de', 'wegwerfmail.net', 'wegwerfmail.org', 'byom.de', 'filzmail.com',
    'kasmail.com', 'meltmail.com', 'mailexpire.com', 'nowmymail.com', 'spamex.com',
    'binkmail.com', 'bobmail.info', 'devnullmail.com', 'dodgit.com', 'e4ward.com',
    'gishpuppy.com', 'haltospam.com', 'inboxalias.com', 'klzlk.com', 'kurzepost.de',
    'lookugly.com', 'mail-temporaire.fr', 'mailbidon.com', 'mailblocks.com', 'maileater.com',
    'mailforspam.com', 'mailfreeonline.com', 'mailismagic.com', 'mailmate.com', 'mailmetrash.com',
    'mailmoat.com', 'mailscrap.com', 'mailshell.com', 'mailsiphon.com', 'mailslite.com',
    'mailtemp.info', 'mailtothis.com', 'mailzilla.com', 'mbx.cc', 'mierdamail.com',
    'neverbox.com', 'nobulk.com', 'noclickemail.com', 'nomail.pw', 'nomorespamemails.com',
    'nospam4.us', 'nospamfor.us', 'objectmail.com', 'oneoffemail.com', 'onewaymail.com',
    'otherinbox.com', 'outlawspam.com', 'owlpic.com', 'pookmail.com', 'proxymail.eu',
    'quickinbox.com', 'rcpt.at', 'recode.me', 'recursor.net', 'regbypass.com',
    'rppkn.com', 'rtrtr.com', 'safe-mail.net', 'safetymail.info', 'sandelf.de',
    'selfdestructingmail.com', 'sendspamhere.com', 'shiftmail.com', 'shitmail.me',
    'shortmail.net', 'skeefmail.com', 'slopsbox.com', 'smellfear.com', 'snakemail.com',
    'sneakemail.com', 'snkmail.com', 'sofimail.com', 'sofort-mail.de', 'sogetthis.com',
    'spam.la', 'spam.su', 'spamavert.com', 'spambob.com', 'spambog.com', 'spambog.de',
    'spambog.ru', 'spamcannon.com', 'spamcero.com', 'spamcowboy.com', 'spamday.com',
    'spamfree24.com', 'spamfree24.de', 'spamfree24.org', 'spamherelots.com', 'spamhole.com',
    'spamify.com', 'spaminator.de', 'spaml.com', 'spammotel.com', 'spamobox.com',
    'spamslicer.com', 'spamspot.com', 'spamthisplease.com', 'spamtrail.com',
    'supergreatmail.com', 'suremail.info', 'teleworm.com', 'teleworm.us', 'tempalias.com',
    'tempemail.biz', 'tempemail.com', 'tempemail.net', 'tempinbox.com', 'tempinbox.co.uk',
    'temporaryemail.net', 'temporaryinbox.com', 'thisisnotmyrealemail.com', 'throam.com',
    'tmailinator.com', 'upliftnow.com', 'venompen.com', 'veryrealemail.com',
    'whyspam.me', 'willselfdestruct.com', 'wuzup.net', 'wuzupmail.net', 'xoxy.net',
    'yep.it', 'yuurok.com', 'zehnminuten.de', 'zehnminutenmail.de', 'zippymail.info',
    'mail.tm', '1secmail.com', '1secmail.org', '1secmail.net', 'internxt-temp.invalid'
  ]);

  const RESERVED_TEST_DOMAINS = new Set([
    'example.com', 'example.org', 'example.net', 'example.edu',
    'test.com', 'test.org', 'test.net', 'invalid.com', 'domain.com',
    'sample.com', 'fake.com', 'localhost', 'localhost.localdomain',
    'email.test', 'mail.test', 'no-domain.com', 'none.com'
  ]);

  // Common TLD typos applicable to any domain
  const TLD_TYPOS = {
    'con': 'com', 'cmo': 'com', 'ocm': 'com', 'cm': 'com', 'om': 'com',
    'cpm': 'com', 'vom': 'com', 'xom': 'com', 'fom': 'com', 'dom': 'com',
    'comm': 'com', 'coom': 'com', 'comn': 'com', 'cim': 'com', 'coim': 'com',
    'coml': 'com', 'col': 'com', 'clm': 'com', 'copm': 'com', 'conm': 'com',
    'c0m': 'com', 'ckm': 'com', 'ocn': 'com', 'coj': 'com', 'cok': 'com',
    'ogr': 'org', 'rog': 'org', 'orh': 'org', 'orf': 'org', 'orgg': 'org', 'oeg': 'org',
    'nte': 'net', 'ner': 'net', 'met': 'net', 'nett': 'net', 'ney': 'net',
    'eud': 'edu', 'eduu': 'edu',
    'con.in': 'co.in', 'co.ni': 'co.in', 'co.im': 'co.in', 'c.in': 'co.in',
    'co.ul': 'co.uk', 'co.ik': 'co.uk', 'c.uk': 'co.uk', 'co.k': 'co.uk'
  };

  // Explicit high-confidence domain typo overrides
  const EXACT_DOMAIN_TYPOS = {
    // Missing dot
    'gmailcom': 'gmail.com',
    'yahoocom': 'yahoo.com',
    'hotmailcom': 'hotmail.com',
    'outlookcom': 'outlook.com',
    'icloudcom': 'icloud.com',
    'protonmailcom': 'protonmail.com',
    'rediffmailcom': 'rediffmail.com',
    'ymailcom': 'ymail.com',
    'zohocom': 'zoho.com',
    'zohomailcom': 'zohomail.com',
    'googlemailcom': 'googlemail.com',
    // Gmail variants
    'gamil.com': 'gmail.com',
    'gmaill.com': 'gmail.com',
    'gmial.com': 'gmail.com',
    'gmai.com': 'gmail.com',
    'gmeil.com': 'gmail.com',
    'gmaif.com': 'gmail.com',
    'gmaik.com': 'gmail.com',
    'gmaip.com': 'gmail.com',
    'gmaio.com': 'gmail.com',
    'gmaol.com': 'gmail.com',
    'gmaul.com': 'gmail.com',
    'gmal.com': 'gmail.com',
    'gmali.com': 'gmail.com',
    'gmil.com': 'gmail.com',
    'gnail.com': 'gmail.com',
    'gemail.com': 'gmail.com',
    'gimail.com': 'gmail.com',
    'gmqil.com': 'gmail.com',
    'ggmail.com': 'gmail.com',
    'hmail.com': 'gmail.com',
    'g-mail.com': 'gmail.com',
    'g.mail.com': 'gmail.com',
    'gmail.co': 'gmail.com',
    'gmail.in': 'gmail.com',
    'gmail.co.in': 'gmail.com',
    'gmail.co.uk': 'gmail.com',
    'gmail.org': 'gmail.com',
    'gmail.net': 'gmail.com',
    'gmail.info': 'gmail.com',
    'gmail.biz': 'gmail.com',
    'gmail.xyz': 'gmail.com',
    // Yahoo variants
    'yaho.com': 'yahoo.com',
    'yahooo.com': 'yahoo.com',
    'yahho.com': 'yahoo.com',
    'yhoo.com': 'yahoo.com',
    'yaoo.com': 'yahoo.com',
    'yhaoo.com': 'yahoo.com',
    'yahool.com': 'yahoo.com',
    'yahoo.co': 'yahoo.com',
    'yahoo.org': 'yahoo.com',
    'yahoo.net': 'yahoo.com',
    // Hotmail variants
    'hotmial.com': 'hotmail.com',
    'hotmaill.com': 'hotmail.com',
    'hotmal.com': 'hotmail.com',
    'homtail.com': 'hotmail.com',
    'htmail.com': 'hotmail.com',
    'hotmeil.com': 'hotmail.com',
    'hitmail.com': 'hotmail.com',
    'hotamil.com': 'hotmail.com',
    'hotmail.co': 'hotmail.com',
    'hotmail.in': 'hotmail.com',
    'hotmail.org': 'hotmail.com',
    'hotmail.net': 'hotmail.com',
    // Outlook variants
    'outlok.com': 'outlook.com',
    'outloo.com': 'outlook.com',
    'outllok.com': 'outlook.com',
    'outloook.com': 'outlook.com',
    'otulook.com': 'outlook.com',
    'oultook.com': 'outlook.com',
    'outlookk.com': 'outlook.com',
    'outlook.co': 'outlook.com',
    'outlook.org': 'outlook.com',
    'outlook.net': 'outlook.com',
    // iCloud variants
    'iclud.com': 'icloud.com',
    'icoud.com': 'icloud.com',
    'iclod.com': 'icloud.com',
    'icluod.com': 'icloud.com',
    'iclouds.com': 'icloud.com',
    'icloud.co': 'icloud.com',
    'icloud.in': 'icloud.com',
    // Proton / Rediff variants
    'protonmal.com': 'protonmail.com',
    'prtonmail.com': 'protonmail.com',
    'protonmial.com': 'protonmail.com',
    'protonmaill.com': 'protonmail.com',
    'protonmail.co': 'protonmail.com',
    'rediffmal.com': 'rediffmail.com',
    'redifmail.com': 'rediffmail.com',
    'rediffmial.com': 'rediffmail.com',
    'rediffmail.co': 'rediffmail.com',
    'rediffmail.in': 'rediffmail.com'
  };

  // QWERTY keyboard neighbor map for smarter tie-breaking
  const QWERTY_NEIGHBORS = {
    q: 'wa', w: 'qase', e: 'wsdr', r: 'edft', t: 'rfgy', y: 'tghu', u: 'yhji', i: 'ujko', o: 'iklp', p: 'ol',
    a: 'qwsz', s: 'qwedxza', d: 'wersfxc', f: 'ertdgcv', g: 'rtyfhvb', h: 'tyugjbn', j: 'yuihknm', k: 'uiojlm', l: 'iopk',
    z: 'asx', x: 'zsdc', c: 'xdfv', v: 'cfgb', b: 'vghn', n: 'bhjm', m: 'njk'
  };

  const KEYBOARD_ROWS = [
    new Set('qwertyuiop'.split('')),
    new Set('asdfghjkl'.split('')),
    new Set('zxcvbnm'.split(''))
  ];

  function damerauLevenshtein(a, b) {
    const lenA = a.length;
    const lenB = b.length;
    if (lenA === 0) return lenB;
    if (lenB === 0) return lenA;

    const d = Array.from({ length: lenA + 1 }, () => new Array(lenB + 1).fill(0));
    for (let i = 0; i <= lenA; i++) d[i][0] = i;
    for (let j = 0; j <= lenB; j++) d[0][j] = j;

    for (let i = 1; i <= lenA; i++) {
      for (let j = 1; j <= lenB; j++) {
        const cost = a[i - 1] === b[j - 1] ? 0 : 1;
        d[i][j] = Math.min(
          d[i - 1][j] + 1,
          d[i][j - 1] + 1,
          d[i - 1][j - 1] + cost
        );
        if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
          d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + cost);
        }
      }
    }
    return d[lenA][lenB];
  }

  function hasKeyboardSubstitution(a, b) {
    if (a.length !== b.length) return false;
    let diffs = 0;
    let adjacent = false;
    for (let i = 0; i < a.length; i++) {
      if (a[i] !== b[i]) {
        diffs++;
        const neighbors = QWERTY_NEIGHBORS[b[i]] || '';
        if (neighbors.includes(a[i])) adjacent = true;
      }
    }
    return diffs === 1 && adjacent;
  }

  function collapseRepeats(str) {
    return str.replace(/(.)\1+/g, '$1');
  }

  function isDisposableDomain(domain) {
    if (!domain) return false;
    const d = domain.toLowerCase();
    if (DISPOSABLE_DOMAINS.has(d)) return true;
    // Check subdomains of disposable domains (e.g. foo.yopmail.com)
    const parts = d.split('.');
    for (let i = 1; i < parts.length - 1; i++) {
      const parent = parts.slice(i).join('.');
      if (DISPOSABLE_DOMAINS.has(parent)) return true;
    }
    return false;
  }

  function checkGibberishUsername(localPart) {
    if (!localPart) return { isGibberish: false };
    // Strip plus-addressing tag before analyzing base handle
    const base = localPart.split('+')[0];
    const clean = base.toLowerCase().replace(/[^a-z]/g, '');
    if (clean.length < 3) return { isGibberish: false };

    const vowelsWithY = new Set(['a', 'e', 'i', 'o', 'u', 'y']);
    const strictVowels = new Set(['a', 'e', 'i', 'o', 'u']);

    let maxConsonants = 0;
    let currentConsonants = 0;
    let vowelYCount = 0;
    let strictVowelCount = 0;

    for (const ch of clean) {
      if (strictVowels.has(ch)) strictVowelCount++;
      if (vowelsWithY.has(ch)) {
        vowelYCount++;
        currentConsonants = 0;
      } else {
        currentConsonants++;
        if (currentConsonants > maxConsonants) maxConsonants = currentConsonants;
      }
    }

    // 1. 6+ consecutive consonants even counting 'y' (e.g. "dslvkjl", "qwrtyp")
    if (maxConsonants >= 6) {
      return {
        isGibberish: true,
        reason: `Unnatural character sequence (${maxConsonants} consecutive consonants)`
      };
    }

    // 2. 6+ alpha chars with ZERO vowels (including 'y') all mashed on a single keyboard row
    if (clean.length >= 6 && vowelYCount === 0) {
      const chars = clean.split('');
      const sameRow = KEYBOARD_ROWS.some((row) => chars.every((c) => row.has(c)));
      if (sameRow) {
        return {
          isGibberish: true,
          reason: `Keyboard-row mash pattern ("${base}")`
        };
      }
    }

    // 3. Excessively low vowel ratio for longer usernames (7+ letters)
    if (clean.length >= 7 && (vowelYCount / clean.length) < 0.14) {
      return {
        isGibberish: true,
        reason: 'Unnatural vowel-to-consonant ratio'
      };
    }

    // 4. Low unique-character diversity for longer strings (e.g. "ababab", "ererer")
    if (clean.length >= 6) {
      const uniqueChars = new Set(clean.split('')).size;
      if (uniqueChars <= 2) {
        return {
          isGibberish: true,
          reason: 'Repetitive character pattern'
        };
      }
    }

    // 5. 4+ repeated identical characters (e.g. "aaaaa", "zzzz")
    if (/(.)\1{3,}/.test(clean)) {
      return {
        isGibberish: true,
        reason: 'Excessive repeated characters'
      };
    }

    // 6. Keyboard walks
    const longWalks = [
      'asdfgh', 'sdfghj', 'dfghjk', 'fghjkl', 'lkjhgf', 'kjhgfd',
      'qwerty', 'wertyu', 'ertyui', 'rtyuio', 'tyuiop', 'poiuyt',
      'zxcvbn', 'xcvbnm', 'mnbvcx', '123456', '234567', '345678', '456789', '654321'
    ];
    for (const walk of longWalks) {
      if (clean.includes(walk) || base.toLowerCase().includes(walk)) {
        return {
          isGibberish: true,
          reason: `Keyboard sequence pattern ("${walk}")`
        };
      }
    }

    // Short 4-char keyboard walks when they dominate a zero-strict-vowel string (e.g. "asdf", "qwer", "zxcv")
    const shortWalks = ['asdf', 'sdfg', 'dfgh', 'fghj', 'ghjk', 'hjkl', 'qwer', 'wert', 'erty', 'zxcv', 'xcvb', 'cvbn', 'vbnm'];
    if (strictVowelCount <= 1 && clean.length <= 6) {
      for (const sw of shortWalks) {
        if (clean === sw || clean.startsWith(sw)) {
          return {
            isGibberish: true,
            reason: `Keyboard sequence pattern ("${sw}")`
          };
        }
      }
    }

    return { isGibberish: false };
  }

  function splitDomainParts(domain) {
    const parts = domain.split('.').filter(Boolean);
    if (parts.length < 2) {
      return { sld: domain, tld: '' };
    }
    // Check two-part ccTLDs (co.uk, co.in, com.au, co.jp, etc.)
    if (parts.length >= 3) {
      const lastTwo = parts.slice(-2).join('.');
      if (/^(co|com|org|net|ac|edu|gov)\.[a-z]{2}$/.test(lastTwo) || /^(con\.in|co\.ni|co\.im|c\.in|co\.ul|co\.ik|c\.uk|co\.k)$/.test(lastTwo)) {
        return {
          sld: parts.slice(0, -2).join('.'),
          tld: lastTwo
        };
      }
    }
    return {
      sld: parts.slice(0, -1).join('.'),
      tld: parts[parts.length - 1]
    };
  }

  /**
   * Finds typo suggestions for a domain using:
   * 1. Explicit overrides & missing-dot repair
   * 2. TLD typo repair (even on custom company domains)
   * 3. Provider wrong-TLD correction (e.g. gmail.co.in -> gmail.com)
   * 4. Collapsed-repeats + Damerau-Levenshtein + keyboard-adjacency fuzzy match
   */
  function findSmartDomainSuggestion(rawDomain) {
    if (!rawDomain) return null;
    const domain = rawDomain.toLowerCase();

    if (KNOWN_VALID_PROVIDERS.has(domain) || isDisposableDomain(domain) || RESERVED_TEST_DOMAINS.has(domain)) {
      return null;
    }

    // 1. Direct known typo override
    if (EXACT_DOMAIN_TYPOS[domain]) {
      return {
        suggestedDomain: EXACT_DOMAIN_TYPOS[domain],
        confidence: 'high',
        reason: 'domain_typo'
      };
    }

    // 2. Missing dot before TLD (e.g. mydomaincom -> not always safe, but known providers without dot)
    const missingDotMatch = domain.match(/^(gmail|googlemail|yahoo|hotmail|outlook|icloud|protonmail|rediffmail|ymail|zoho|zohomail)(com|net|org)$/);
    if (missingDotMatch) {
      return {
        suggestedDomain: `${missingDotMatch[1]}.${missingDotMatch[2]}`,
        confidence: 'high',
        reason: 'missing_dot'
      };
    }

    // 3. Domain without TLD for major providers (e.g. user@gmail -> user@gmail.com)
    if (!domain.includes('.')) {
      const noTldProviders = {
        gmail: 'gmail.com',
        googlemail: 'googlemail.com',
        yahoo: 'yahoo.com',
        hotmail: 'hotmail.com',
        outlook: 'outlook.com',
        icloud: 'icloud.com',
        protonmail: 'protonmail.com',
        proton: 'proton.me',
        rediffmail: 'rediffmail.com',
        ymail: 'ymail.com',
        zoho: 'zoho.com',
        zohomail: 'zohomail.com'
      };
      if (noTldProviders[domain]) {
        return {
          suggestedDomain: noTldProviders[domain],
          confidence: 'high',
          reason: 'missing_tld'
        };
      }
      // Fuzzy match even when user forgot the TLD completely (e.g. user@gmaif -> user@gmail.com)
      let bestNoTld = null;
      for (const [provSld, provFull] of Object.entries(noTldProviders)) {
        const dist = damerauLevenshtein(domain, provSld);
        if ((provSld.length >= 5 && dist <= 1) || (provSld.length >= 7 && dist <= 2)) {
          if (!bestNoTld || dist < bestNoTld.dist) {
            bestNoTld = { domain: provFull, dist };
          }
        }
      }
      if (bestNoTld) {
        return {
          suggestedDomain: bestNoTld.domain,
          confidence: 'high',
          reason: 'missing_tld_and_typo'
        };
      }
      return null;
    }

    // 4. Split SLD & TLD and repair TLD typos first
    const { sld, tld } = splitDomainParts(domain);
    const repairedTld = TLD_TYPOS[tld] || tld;
    const tldWasRepaired = repairedTld !== tld;
    const domainWithRepairedTld = `${sld}.${repairedTld}`;

    // Direct check against PROVIDER_SLD_TYPOS (handles gmaif, gmaif.c, gmaif.co, gmaif.con, yaho, etc.)
    if (PROVIDER_SLD_TYPOS[sld]) {
      return {
        suggestedDomain: PROVIDER_SLD_TYPOS[sld],
        confidence: 'high',
        reason: 'provider_sld_typo'
      };
    }

    // If repairing TLD produces a known valid provider (e.g. gmail.con -> gmail.com)
    if (tldWasRepaired && KNOWN_VALID_PROVIDERS.has(domainWithRepairedTld)) {
      return {
        suggestedDomain: domainWithRepairedTld,
        confidence: 'high',
        reason: 'tld_typo'
      };
    }

    // Check explicit typos after TLD repair (e.g. gmaif.con -> gmaif.com -> gmail.com)
    if (tldWasRepaired && EXACT_DOMAIN_TYPOS[domainWithRepairedTld]) {
      return {
        suggestedDomain: EXACT_DOMAIN_TYPOS[domainWithRepairedTld],
        confidence: 'high',
        reason: 'sld_and_tld_typo'
      };
    }

    // 5. Provider wrong-TLD rule (e.g. gmail.co, gmail.in, gmail.xyz, gmail.c)
    if (sld === 'gmail' && repairedTld !== 'com') {
      return { suggestedDomain: 'gmail.com', confidence: 'high', reason: 'provider_wrong_tld' };
    }
    if (sld === 'googlemail' && repairedTld !== 'com') {
      return { suggestedDomain: 'googlemail.com', confidence: 'high', reason: 'provider_wrong_tld' };
    }
    if (sld === 'icloud' && repairedTld !== 'com') {
      return { suggestedDomain: 'icloud.com', confidence: 'high', reason: 'provider_wrong_tld' };
    }
    if (sld === 'rediffmail' && repairedTld !== 'com') {
      return { suggestedDomain: 'rediffmail.com', confidence: 'high', reason: 'provider_wrong_tld' };
    }
    if (sld === 'protonmail' && repairedTld !== 'com' && repairedTld !== 'ch') {
      return { suggestedDomain: 'protonmail.com', confidence: 'high', reason: 'provider_wrong_tld' };
    }

    // 6. Misplaced dot inside known provider SLD (e.g. gma.il.com -> gmail.com, gmailc.om -> gmail.com)
    const strippedSld = sld.replace(/\./g, '');
    if (strippedSld !== sld && (repairedTld === 'com' || tld === 'com')) {
      const joinedCandidate = `${strippedSld}.com`;
      if (KNOWN_VALID_PROVIDERS.has(joinedCandidate)) {
        return { suggestedDomain: joinedCandidate, confidence: 'high', reason: 'misplaced_dot' };
      }
    }

    // Full-domain edit distance === 1 across the dot boundary (e.g. gmailc.om, gmai.lcom -> gmail.com)
    for (const target of FUZZY_TARGET_PROVIDERS) {
      if (target.rank >= 78 && tld !== target.tld && damerauLevenshtein(domain, target.domain) === 1) {
        return {
          suggestedDomain: target.domain,
          confidence: 'high',
          reason: 'domain_near_match'
        };
      }
    }

    // 7. Collapsed consecutive duplicate letters (e.g. gmaaaill.com -> gmail.com, yyaahoo.com -> yahoo.com)
    const collapsedSld = collapseRepeats(sld);
    if (collapsedSld !== sld) {
      for (const target of FUZZY_TARGET_PROVIDERS) {
        const collapsedTargetSld = collapseRepeats(target.sld);
        if (
          (repairedTld === target.tld || tld === target.tld) &&
          (collapsedSld === collapsedTargetSld || (damerauLevenshtein(collapsedSld, collapsedTargetSld) === 1 && collapsedSld[0] === collapsedTargetSld[0] && sld.length >= 5))
        ) {
          return {
            suggestedDomain: target.domain,
            confidence: 'high',
            reason: 'repeated_chars_typo'
          };
        }
      }
    }

    // 8. Algorithmic Damerau-Levenshtein + Keyboard Proximity against FUZZY_TARGET_PROVIDERS
    let bestMatch = null;
    for (const target of FUZZY_TARGET_PROVIDERS) {
      const sameTld = repairedTld === target.tld;
      const isComTarget = target.tld === 'com';
      const isPartialOrComTld = !tld || tld === 'com' || tld === 'co' || tld === 'c' || tld === 'cm' || tld === 'con';
      const closeTld = sameTld || (isComTarget && isPartialOrComTld) || tld === 'co' || damerauLevenshtein(repairedTld, target.tld) <= 1;
      if (!closeTld) continue;

      // Avoid false positives on very short custom domains like "aol", "zoho", "live" unless TLD was also broken
      const minLenForFuzzy = tldWasRepaired ? 3 : 5;
      if (target.sld.length < minLenForFuzzy && !sameTld) continue;
      if (target.sld.length < 5 && sld !== target.sld) continue;

      const dist = damerauLevenshtein(sld, target.sld);
      const maxDist = target.sld.length >= 7 ? 2 : 1;

      if (dist > 0 && dist <= maxDist) {
        // Compute tie-breaking score (lower is better)
        let score = dist * 10;
        if (!sameTld) score += 4;
        if (hasKeyboardSubstitution(sld, target.sld)) score -= 3;
        if (sld[0] === target.sld[0]) score -= 2;
        score -= target.rank / 100;

        if (!bestMatch || score < bestMatch.score) {
          bestMatch = { target, dist, sameTld, score };
        }
      }
    }

    if (bestMatch) {
      const { target, dist, sameTld } = bestMatch;
      // Classify confidence:
      // High if TLD was invalid/repaired, OR same starting char & dist === 1 on top provider, OR dist <= 2 on 7+ char provider sharing prefix
      const sharesFirstChar = sld[0] === target.sld[0];
      const isHighConfidence =
        tldWasRepaired ||
        !sameTld ||
        (dist === 1 && sharesFirstChar && target.rank >= 74) ||
        (target.sld.length >= 7 && dist <= 2 && sld.slice(0, 2) === target.sld.slice(0, 2));

      return {
        suggestedDomain: target.domain,
        confidence: isHighConfidence ? 'high' : 'medium',
        reason: 'fuzzy_match'
      };
    }

    // 9. Even for custom domains (like mycompany.con -> mycompany.com), suggest TLD fix!
    if (tldWasRepaired && sld.length >= 2) {
      return {
        suggestedDomain: domainWithRepairedTld,
        confidence: 'high',
        reason: 'tld_typo'
      };
    }

    return null;
  }

  /**
   * Main unified email analyzer (used synchronously on client & as pre-DNS stage on server).
   */
  function analyzeEmail(rawEmail) {
    if (typeof rawEmail !== 'string' || !rawEmail.trim()) {
      return {
        valid: false,
        status: 'invalid',
        normalizedEmail: '',
        localPart: '',
        domain: '',
        isTypo: false,
        confidence: null,
        canOverride: false,
        suggestedEmail: null,
        suggestedDomain: null,
        reason: 'empty',
        error: 'Email address is required.',
        gibberishWarning: null,
        isKnownProvider: false
      };
    }

    // Strip invisible zero-width characters
    const cleaned = rawEmail.replace(/[\u200B-\u200D\uFEFF]/g, '').trim();
    const lower = cleaned.toLowerCase();

    // Detect internal spaces (e.g. "john @gmail.com" or "john doe@gmail.com")
    if (/\s/.test(lower)) {
      const noSpaces = lower.replace(/\s+/g, '');
      const hasValidAt = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(noSpaces);
      return {
        valid: false,
        status: 'format_fix',
        normalizedEmail: lower,
        localPart: '',
        domain: '',
        isTypo: true,
        confidence: 'high',
        canOverride: false,
        suggestedEmail: hasValidAt ? noSpaces : null,
        suggestedDomain: null,
        reason: 'whitespace',
        error: hasValidAt
          ? `Spaces are not allowed in email addresses. Did you mean ${noSpaces}?`
          : 'Email addresses cannot contain spaces.',
        gibberishWarning: null,
        isKnownProvider: false
      };
    }

    // Detect multiple '@' symbols (e.g. "john@@gmail.com")
    const atMatches = lower.match(/@/g);
    if (atMatches && atMatches.length > 1) {
      const collapsedAt = lower.replace(/@+/g, '@');
      const validFix = /^[^@]+@[^@]+\.[^@]{2,}$/.test(collapsedAt);
      return {
        valid: false,
        status: 'format_fix',
        normalizedEmail: lower,
        localPart: '',
        domain: '',
        isTypo: validFix,
        confidence: validFix ? 'high' : null,
        canOverride: false,
        suggestedEmail: validFix ? collapsedAt : null,
        suggestedDomain: null,
        reason: 'multiple_at',
        error: validFix
          ? `Extra "@" symbol detected. Did you mean ${collapsedAt}?`
          : 'Email address must contain only one "@" symbol.',
        gibberishWarning: null,
        isKnownProvider: false
      };
    }

    // Detect missing '@' with recognizable major provider suffix (e.g. "johngmail.com")
    if (!lower.includes('@')) {
      const missingAtMatch = lower.match(/^([a-z0-9._%+-]{2,}?)\.?((?:gmail|googlemail|yahoo|hotmail|outlook|icloud|protonmail|rediffmail|ymail)\.com)$/);
      if (missingAtMatch) {
        const fixed = `${missingAtMatch[1]}@${missingAtMatch[2]}`;
        return {
          valid: false,
          status: 'format_fix',
          normalizedEmail: lower,
          localPart: missingAtMatch[1],
          domain: missingAtMatch[2],
          isTypo: true,
          confidence: 'high',
          canOverride: false,
          suggestedEmail: fixed,
          suggestedDomain: missingAtMatch[2],
          reason: 'missing_at',
          error: `Missing "@" symbol. Did you mean ${fixed}?`,
          gibberishWarning: null,
          isKnownProvider: false
        };
      }
      return {
        valid: false,
        status: 'invalid',
        normalizedEmail: lower,
        localPart: lower,
        domain: '',
        isTypo: false,
        confidence: null,
        canOverride: false,
        suggestedEmail: null,
        suggestedDomain: null,
        reason: 'missing_at',
        error: 'Please include "@" and a valid domain (e.g. name@gmail.com).',
        gibberishWarning: null,
        isKnownProvider: false
      };
    }

    const [localPart, domainRaw] = lower.split('@');
    if (!localPart || localPart.length < 2) {
      return {
        valid: false,
        status: 'invalid',
        normalizedEmail: lower,
        localPart,
        domain: domainRaw || '',
        isTypo: false,
        confidence: null,
        canOverride: false,
        suggestedEmail: null,
        suggestedDomain: null,
        reason: 'short_username',
        error: 'Email username before "@" is too short (minimum 2 characters).',
        gibberishWarning: null,
        isKnownProvider: false
      };
    }

    if (localPart.length > 64 || lower.length > 120) {
      return {
        valid: false,
        status: 'invalid',
        normalizedEmail: lower,
        localPart,
        domain: domainRaw || '',
        isTypo: false,
        confidence: null,
        canOverride: false,
        suggestedEmail: null,
        suggestedDomain: null,
        reason: 'too_long',
        error: 'Email address exceeds maximum allowed length (120 characters).',
        gibberishWarning: null,
        isKnownProvider: false
      };
    }

    // Check consecutive dots or leading/trailing dots in local part
    if (localPart.startsWith('.') || localPart.endsWith('.') || localPart.includes('..')) {
      const cleanLocal = localPart.replace(/^\.+|\.+$/g, '').replace(/\.{2,}/g, '.');
      const suggested = cleanLocal.length >= 2 && domainRaw ? `${cleanLocal}@${domainRaw}` : null;
      return {
        valid: false,
        status: 'format_fix',
        normalizedEmail: lower,
        localPart,
        domain: domainRaw || '',
        isTypo: Boolean(suggested),
        confidence: suggested ? 'high' : null,
        canOverride: false,
        suggestedEmail: suggested,
        suggestedDomain: null,
        reason: 'invalid_local_dots',
        error: 'Email username cannot start/end with a dot or have consecutive dots (..).',
        gibberishWarning: null,
        isKnownProvider: false
      };
    }

    // Normalize domain punctuation slips: commas, double dots, trailing/leading dots
    if (domainRaw && (/[,]/.test(domainRaw) || domainRaw.includes('..') || domainRaw.startsWith('.') || domainRaw.endsWith('.'))) {
      const repairedDomain = domainRaw
        .replace(/,/g, '.')
        .replace(/\.{2,}/g, '.')
        .replace(/^\.+|\.+$/g, '');
      const nestedTypo = findSmartDomainSuggestion(repairedDomain);
      const finalDomain = nestedTypo ? nestedTypo.suggestedDomain : repairedDomain;
      if (finalDomain && finalDomain.includes('.')) {
        return {
          valid: false,
          status: 'format_fix',
          normalizedEmail: lower,
          localPart,
          domain: domainRaw,
          isTypo: true,
          confidence: 'high',
          canOverride: false,
          suggestedEmail: `${localPart}@${finalDomain}`,
          suggestedDomain: finalDomain,
          reason: 'domain_punctuation',
          error: `Invalid punctuation in domain "@${domainRaw}". Did you mean @${finalDomain}?`,
          gibberishWarning: null,
          isKnownProvider: false
        };
      }
    }

    const domain = domainRaw || '';
    const gibberishCheck = checkGibberishUsername(localPart);
    const gibberishWarning = gibberishCheck.isGibberish
      ? `Unnatural or keyboard-mashed username ("${localPart}"): ${gibberishCheck.reason}.`
      : null;

    // Smart typo check runs BEFORE generic domain-regex failure so "john@gmailcom" or "john@gmail" or "sfdf@gmaif.com" gets a smart fix!
    const domainTypo = findSmartDomainSuggestion(domain);
    if (domainTypo) {
      const suggestedEmail = `${localPart}@${domainTypo.suggestedDomain}`;
      return {
        valid: false,
        status: 'typo',
        normalizedEmail: lower,
        localPart,
        domain,
        isTypo: true,
        confidence: domainTypo.confidence,
        canOverride: domainTypo.confidence === 'medium',
        suggestedEmail,
        suggestedDomain: domainTypo.suggestedDomain,
        reason: domainTypo.reason,
        error: `Did you mean @${domainTypo.suggestedDomain} instead of @${domain}?`,
        gibberishWarning,
        isKnownProvider: false
      };
    }

    // Strict RFC 5322 syntax + domain TLD validation
    const rfcRegex = /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+$/;
    const tldPart = domain.split('.').pop() || '';
    if (!rfcRegex.test(lower) || tldPart.length < 2 || /^\d+$/.test(tldPart)) {
      return {
        valid: false,
        status: 'invalid',
        normalizedEmail: lower,
        localPart,
        domain,
        isTypo: false,
        confidence: null,
        canOverride: false,
        suggestedEmail: null,
        suggestedDomain: null,
        reason: 'invalid_syntax',
        error: 'Please enter a complete, valid email (e.g. name@gmail.com).',
        gibberishWarning,
        isKnownProvider: false
      };
    }

    // Placeholder / reserved test domains
    if (RESERVED_TEST_DOMAINS.has(domain)) {
      return {
        valid: false,
        status: 'placeholder',
        normalizedEmail: lower,
        localPart,
        domain,
        isTypo: false,
        confidence: null,
        canOverride: false,
        suggestedEmail: null,
        suggestedDomain: null,
        reason: 'placeholder_domain',
        error: `Please enter your real email address instead of placeholder domain "@${domain}".`,
        gibberishWarning,
        isKnownProvider: false
      };
    }

    // Disposable / burner email check
    if (isDisposableDomain(domain)) {
      return {
        valid: false,
        status: 'disposable',
        normalizedEmail: lower,
        localPart,
        domain,
        isTypo: false,
        confidence: null,
        canOverride: false,
        suggestedEmail: null,
        suggestedDomain: null,
        reason: 'disposable_domain',
        error: 'Temporary or disposable email addresses are not permitted. Please use your permanent email.',
        gibberishWarning,
        isKnownProvider: false
      };
    }

    // Obvious test local-part + test-like phrasing
    if (/^(noreply|no-reply|donotreply|do-not-reply)$/.test(localPart)) {
      return {
        valid: false,
        status: 'invalid',
        normalizedEmail: lower,
        localPart,
        domain,
        isTypo: false,
        confidence: null,
        canOverride: false,
        suggestedEmail: null,
        suggestedDomain: null,
        reason: 'noreply_address',
        error: 'No-reply addresses cannot receive support responses. Please enter your personal or work email.',
        gibberishWarning,
        isKnownProvider: false
      };
    }

    // Username gibberish / keyboard-mash check
    if (gibberishCheck.isGibberish) {
      return {
        valid: false,
        status: 'gibberish',
        normalizedEmail: lower,
        localPart,
        domain,
        isTypo: false,
        confidence: null,
        canOverride: false,
        suggestedEmail: null,
        suggestedDomain: null,
        reason: 'gibberish_username',
        error: `Unnatural or keyboard-mashed email detected (${gibberishCheck.reason}). Please enter a real, active email so we can reply.`,
        gibberishWarning,
        isKnownProvider: KNOWN_VALID_PROVIDERS.has(domain)
      };
    }

    return {
      valid: true,
      status: 'valid',
      normalizedEmail: lower,
      localPart,
      domain,
      isTypo: false,
      confidence: null,
      canOverride: false,
      suggestedEmail: null,
      suggestedDomain: null,
      reason: null,
      error: null,
      gibberishWarning: null,
      isKnownProvider: KNOWN_VALID_PROVIDERS.has(domain)
    };
  }

  return {
    KNOWN_VALID_PROVIDERS,
    DISPOSABLE_DOMAINS,
    RESERVED_TEST_DOMAINS,
    TLD_TYPOS,
    EXACT_DOMAIN_TYPOS,
    damerauLevenshtein,
    isDisposableDomain,
    checkGibberishUsername,
    PROVIDER_SLD_TYPOS,
    findSmartDomainSuggestion,
    analyzeEmail
  };
}));
