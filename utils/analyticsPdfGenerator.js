const zlib = require('zlib');

// A4 Portrait (points)
const PAGE_W = 595.28;
const PAGE_H = 841.89;
const MARGIN = 28;
const CONTENT_W = PAGE_W - MARGIN * 2;

// Dark Control Room Cyber Palette (RGB 0..1)
const COLORS = {
  bg: [0.024, 0.043, 0.086],          // #060b16
  panel: [0.055, 0.090, 0.165],       // #0e172a
  panelAlt: [0.075, 0.118, 0.212],    // #131e36
  panelDark: [0.039, 0.067, 0.125],   // #0a1120
  border: [0.145, 0.220, 0.345],      // #253858
  borderGlow: [0.0, 0.72, 0.85],      // cyan glow border
  cyan: [0.0, 0.949, 0.996],          // #00f2fe
  sky: [0.220, 0.741, 0.973],         // #38bdf8
  emerald: [0.063, 0.725, 0.506],     // #10b981
  emeraldBright: [0.204, 0.827, 0.600], // #34d399
  amber: [0.984, 0.749, 0.141],       // #fbbf24
  orange: [0.961, 0.620, 0.043],      // #f59e0b
  violet: [0.655, 0.545, 0.980],      // #a78bfa
  pink: [0.957, 0.447, 0.714],        // #f472b6
  red: [0.973, 0.443, 0.443],         // #f87171
  redBg: [0.24, 0.09, 0.11],
  greenBg: [0.05, 0.20, 0.15],
  amberBg: [0.23, 0.17, 0.06],
  cyanBg: [0.04, 0.18, 0.25],
  slate: [0.392, 0.455, 0.545],       // #64748b
  muted: [0.580, 0.639, 0.722],       // #94a3b8
  text: [0.886, 0.910, 0.941],        // #e2e8f0
  white: [1.0, 1.0, 1.0],
  gold: [0.984, 0.749, 0.141],
  silver: [0.796, 0.835, 0.882],
  bronze: [0.851, 0.467, 0.024],
  mapOcean: [0.035, 0.075, 0.145],
  mapLand: [0.105, 0.195, 0.310],
  mapStroke: [0.18, 0.39, 0.56],
  grid: [0.11, 0.17, 0.27]
};

// Simplified world continent polygons in [lon, lat] for crisp vector map rendering
const WORLD_POLYGONS = [
  // North America
  [[-168,66],[-162,55],[-140,60],[-130,54],[-124,49],[-124,40],[-117,32],[-110,23],[-105,20],[-97,26],[-97,18],[-88,16],[-83,9],[-79,9],[-83,15],[-88,21],[-90,29],[-82,25],[-80,32],[-75,36],[-70,42],[-60,46],[-64,51],[-56,52],[-60,60],[-72,62],[-78,52],[-85,55],[-95,60],[-105,68],[-125,70],[-142,70],[-160,70],[-168,66]],
  // Greenland
  [[-55,60],[-42,60],[-20,70],[-18,81],[-45,83],[-68,78],[-56,70],[-55,60]],
  // South America
  [[-79,9],[-72,12],[-62,10],[-50,0],[-35,-6],[-38,-14],[-42,-23],[-50,-30],[-58,-38],[-65,-46],[-68,-55],[-74,-52],[-73,-40],[-71,-28],[-72,-18],[-81,-5],[-78,2],[-79,9]],
  // Europe
  [[-9,37],[-9,43],[-2,43],[-4,48],[2,51],[8,54],[10,58],[5,61],[10,65],[20,70],[30,70],[40,67],[55,68],[60,60],[50,48],[42,43],[32,46],[28,41],[24,37],[18,40],[14,45],[8,44],[2,42],[-5,36],[-9,37]],
  // UK/Ireland
  [[-10,52],[-6,55],[-2,58],[2,53],[-5,50],[-10,52]],
  // Africa
  [[-17,15],[-12,28],[-6,35],[10,37],[12,33],[25,31],[33,31],[38,22],[43,12],[51,11],[45,2],[40,-10],[35,-24],[28,-33],[18,-34],[14,-22],[12,-10],[9,4],[0,5],[-8,5],[-15,10],[-17,15]],
  // Madagascar
  [[44,-25],[47,-13],[50,-15],[48,-25],[44,-25]],
  // Asia
  [[28,41],[35,36],[44,31],[52,25],[59,22],[50,15],[43,12],[36,28],[40,42],[50,48],[60,60],[55,68],[75,72],[105,74],[140,72],[170,66],[160,56],[142,54],[136,44],[128,36],[122,38],[122,30],[114,22],[108,16],[104,10],[100,2],[98,12],[92,22],[88,22],[80,8],[72,20],[66,25],[58,26],[52,25],[44,31],[34,34],[28,41]],
  // Japan
  [[130,31],[133,34],[136,35],[140,36],[141,40],[145,44],[141,44],[139,38],[135,33],[130,31]],
  // Indonesia / Maritime SE Asia
  [[96,5],[105,-6],[115,-8],[120,-6],[116,-2],[106,-1],[96,5]],
  // Philippines
  [[120,18],[124,14],[126,7],[122,8],[120,18]],
  // Australia
  [[114,-22],[122,-18],[131,-12],[136,-12],[142,-11],[149,-20],[154,-28],[150,-37],[140,-38],[130,-32],[120,-34],[114,-28],[114,-22]],
  // New Zealand
  [[167,-46],[172,-41],[176,-37],[178,-38],[173,-43],[167,-46]]
];

function fmtColor(rgb) {
  return `${rgb[0].toFixed(3)} ${rgb[1].toFixed(3)} ${rgb[2].toFixed(3)}`;
}

function pdfTextSafe(input, maxLen = 80) {
  let s = String(input === null || input === undefined ? '' : input);
  s = s
    .replace(/[—–]/g, '-')
    .replace(/[•·]/g, '|')
    .replace(/[→⇒]/g, '->')
    .replace(/[←]/g, '<-')
    .replace(/[✓✔]/g, 'OK')
    .replace(/[×]/g, 'x')
    .replace(/[≥]/g, '>=')
    .replace(/[≤]/g, '<=')
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/…/g, '...')
    .replace(/[^\x20-\x7E]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (maxLen > 0 && s.length > maxLen) {
    s = s.slice(0, Math.max(1, maxLen - 3)) + '...';
  }
  return s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

function approxTextWidth(str, fontSize, isMono = false) {
  const clean = String(str || '').replace(/[^\x20-\x7E]/g, '');
  return clean.length * fontSize * (isMono ? 0.60 : 0.51);
}

function fmtDur(sec) {
  const s = Math.max(0, Math.round(Number(sec) || 0));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${s % 60}s`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}

function fmtIstShort(dateVal) {
  if (!dateVal) return '-';
  try {
    return new Date(dateVal).toLocaleString('en-IN', {
      timeZone: 'Asia/Kolkata',
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true
    });
  } catch (e) {
    return '-';
  }
}

class PdfPageCanvas {
  constructor() {
    this.ops = [];
    this.fill(COLORS.bg);
    this.rectRaw(0, 0, PAGE_W, PAGE_H, 'f');
  }

  py(topY) {
    return PAGE_H - topY;
  }

  fill(rgb) {
    this.ops.push(`${fmtColor(rgb)} rg`);
  }

  stroke(rgb, width = 1) {
    this.ops.push(`${width.toFixed(2)} w`);
    this.ops.push(`${fmtColor(rgb)} RG`);
  }

  rectRaw(x, bottomY, w, h, mode = 'f') {
    this.ops.push(`${x.toFixed(2)} ${bottomY.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re ${mode}`);
  }

  rect(x, topY, w, h, fillColor, strokeColor = null, lineWidth = 0.75) {
    const by = this.py(topY + h);
    if (fillColor) this.fill(fillColor);
    if (strokeColor) this.stroke(strokeColor, lineWidth);
    const mode = fillColor && strokeColor ? 'B' : (fillColor ? 'f' : 'S');
    this.rectRaw(x, by, w, h, mode);
  }

  roundedRect(x, topY, w, h, r, fillColor, strokeColor = null, lineWidth = 0.75) {
    const radius = Math.min(r, w / 2, h / 2);
    const by = this.py(topY + h);
    const k = 0.5522847498;
    const kr = radius * k;
    const ops = this.ops;
    if (fillColor) this.fill(fillColor);
    if (strokeColor) this.stroke(strokeColor, lineWidth);
    ops.push(`${(x + radius).toFixed(2)} ${by.toFixed(2)} m`);
    ops.push(`${(x + w - radius).toFixed(2)} ${by.toFixed(2)} l`);
    ops.push(`${(x + w - radius + kr).toFixed(2)} ${by.toFixed(2)} ${(x + w).toFixed(2)} ${(by + radius - kr).toFixed(2)} ${(x + w).toFixed(2)} ${(by + radius).toFixed(2)} c`);
    ops.push(`${(x + w).toFixed(2)} ${(by + h - radius).toFixed(2)} l`);
    ops.push(`${(x + w).toFixed(2)} ${(by + h - radius + kr).toFixed(2)} ${(x + w - radius + kr).toFixed(2)} ${(by + h).toFixed(2)} ${(x + w - radius).toFixed(2)} ${(by + h).toFixed(2)} c`);
    ops.push(`${(x + radius).toFixed(2)} ${(by + h).toFixed(2)} l`);
    ops.push(`${(x + radius - kr).toFixed(2)} ${(by + h).toFixed(2)} ${x.toFixed(2)} ${(by + h - radius + kr).toFixed(2)} ${x.toFixed(2)} ${(by + h - radius).toFixed(2)} c`);
    ops.push(`${x.toFixed(2)} ${(by + radius).toFixed(2)} l`);
    ops.push(`${x.toFixed(2)} ${(by + radius - kr).toFixed(2)} ${(x + radius - kr).toFixed(2)} ${by.toFixed(2)} ${(x + radius).toFixed(2)} ${by.toFixed(2)} c`);
    ops.push(fillColor && strokeColor ? 'B' : (fillColor ? 'f' : 'S'));
  }

  card(x, topY, w, h, opts = {}) {
    const {
      fill = COLORS.panel,
      border = COLORS.border,
      accent = null,
      radius = 8
    } = opts;
    this.roundedRect(x, topY, w, h, radius, fill, border, 0.7);
    if (accent) {
      this.roundedRect(x + 1, topY + 6, 3, Math.max(4, h - 12), 1.5, accent, null);
    }
  }

  line(x1, topY1, x2, topY2, color, width = 0.7) {
    this.stroke(color, width);
    this.ops.push(`${x1.toFixed(2)} ${this.py(topY1).toFixed(2)} m ${x2.toFixed(2)} ${this.py(topY2).toFixed(2)} l S`);
  }

  circle(cx, topCy, r, fillColor, strokeColor = null, lineWidth = 0.7) {
    const cy = this.py(topCy);
    const k = 0.5522847498 * r;
    if (fillColor) this.fill(fillColor);
    if (strokeColor) this.stroke(strokeColor, lineWidth);
    const o = this.ops;
    o.push(`${(cx + r).toFixed(2)} ${cy.toFixed(2)} m`);
    o.push(`${(cx + r).toFixed(2)} ${(cy + k).toFixed(2)} ${(cx + k).toFixed(2)} ${(cy + r).toFixed(2)} ${cx.toFixed(2)} ${(cy + r).toFixed(2)} c`);
    o.push(`${(cx - k).toFixed(2)} ${(cy + r).toFixed(2)} ${(cx - r).toFixed(2)} ${(cy + k).toFixed(2)} ${(cx - r).toFixed(2)} ${cy.toFixed(2)} c`);
    o.push(`${(cx - r).toFixed(2)} ${(cy - k).toFixed(2)} ${(cx - k).toFixed(2)} ${(cy - r).toFixed(2)} ${cx.toFixed(2)} ${(cy - r).toFixed(2)} c`);
    o.push(`${(cx + k).toFixed(2)} ${(cy - r).toFixed(2)} ${(cx + r).toFixed(2)} ${(cy - k).toFixed(2)} ${(cx + r).toFixed(2)} ${cy.toFixed(2)} c`);
    o.push(fillColor && strokeColor ? 'B' : (fillColor ? 'f' : 'S'));
  }

  arcStroke(cx, topCy, r, startDegFromTop, sweepDeg, color, lineWidth = 8) {
    if (Math.abs(sweepDeg) < 0.2) return;
    const steps = Math.max(4, Math.ceil(Math.abs(sweepDeg) / 4));
    this.ops.push('1 J'); // round line cap
    this.stroke(color, lineWidth);
    for (let i = 0; i <= steps; i++) {
      const deg = startDegFromTop + (sweepDeg * i) / steps;
      const rad = ((deg - 90) * Math.PI) / 180;
      const x = cx + r * Math.cos(rad);
      const y = this.py(topCy + r * Math.sin(rad));
      this.ops.push(`${x.toFixed(2)} ${y.toFixed(2)} ${i === 0 ? 'm' : 'l'}`);
    }
    this.ops.push('S');
    this.ops.push('0 J');
  }

  text(str, x, topY, opts = {}) {
    const {
      size = 9,
      font = 'F1', // F1=Helvetica, F2=Helvetica-Bold, F3=Courier, F4=Courier-Bold
      color = COLORS.text,
      align = 'left',
      maxLen = 90
    } = opts;
    const safe = pdfTextSafe(str, maxLen);
    if (!safe) return;
    const rawStr = safe.replace(/\\\(/g, '(').replace(/\\\)/g, ')').replace(/\\\\/g, '\\');
    const isMono = font === 'F3' || font === 'F4';
    const w = approxTextWidth(rawStr, size, isMono);
    let tx = x;
    if (align === 'center') tx = x - w / 2;
    else if (align === 'right') tx = x - w;
    const ty = this.py(topY + size * 0.82);
    this.fill(color);
    this.ops.push(`BT /${font} ${size.toFixed(1)} Tf ${tx.toFixed(2)} ${ty.toFixed(2)} Td (${safe}) Tj ET`);
  }

  pill(label, x, topY, opts = {}) {
    const {
      bg = COLORS.cyanBg,
      border = COLORS.cyan,
      color = COLORS.cyan,
      size = 6.8,
      padX = 6,
      h = 13
    } = opts;
    const safe = pdfTextSafe(label, 28);
    const w = approxTextWidth(safe, size, false) + padX * 2;
    this.roundedRect(x, topY, w, h, h / 2, bg, border, 0.5);
    this.text(safe, x + w / 2, topY + (h - size) / 2 - 0.5, { size, font: 'F2', color, align: 'center', maxLen: 28 });
    return w;
  }

  progressBar(x, topY, w, h, pct, fillColor = COLORS.cyan, bgColor = COLORS.grid) {
    const clamped = Math.min(100, Math.max(0, Number(pct) || 0));
    this.roundedRect(x, topY, w, h, h / 2, bgColor, null);
    if (clamped > 0.5) {
      const fw = Math.max(h, (w * clamped) / 100);
      this.roundedRect(x, topY, Math.min(w, fw), h, h / 2, fillColor, null);
    }
  }

  polygon(pts, fillColor, strokeColor = null, lineWidth = 0.5) {
    if (!pts || pts.length < 3) return;
    if (fillColor) this.fill(fillColor);
    if (strokeColor) this.stroke(strokeColor, lineWidth);
    pts.forEach(([px, topPy], idx) => {
      this.ops.push(`${px.toFixed(2)} ${this.py(topPy).toFixed(2)} ${idx === 0 ? 'm' : 'l'}`);
    });
    this.ops.push('h');
    this.ops.push(fillColor && strokeColor ? 'B' : (fillColor ? 'f' : 'S'));
  }

  toStreamString() {
    return this.ops.join('\n');
  }
}

function drawChrome(page, report, pageNum, totalPages, sectionTitle) {
  // Top glowing accent strip (3-segment cyan -> sky -> emerald)
  const seg = PAGE_W / 3;
  page.rect(0, 0, seg, 4, COLORS.cyan);
  page.rect(seg, 0, seg, 4, COLORS.sky);
  page.rect(seg * 2, 0, seg + 1, 4, COLORS.emerald);

  if (pageNum > 1) {
    page.text('PIXELCRAFT AI | MISSION CONTROL ANALYTICS', MARGIN, 16, { size: 7.5, font: 'F4', color: COLORS.cyan, maxLen: 60 });
    page.text(sectionTitle.toUpperCase(), PAGE_W - MARGIN, 16, { size: 7.5, font: 'F4', color: COLORS.muted, align: 'right', maxLen: 50 });
    page.line(MARGIN, 29, PAGE_W - MARGIN, 29, COLORS.border, 0.7);
  }

  // Footer
  const fy = PAGE_H - 22;
  page.line(MARGIN, fy - 7, PAGE_W - MARGIN, fy - 7, COLORS.border, 0.6);
  page.text(`PixelCraft AI  |  ${report.periodLabel}  |  Generated: ${report.generatedIst}`, MARGIN, fy - 1, { size: 6.8, font: 'F3', color: COLORS.muted, maxLen: 85 });
  page.text(`PAGE ${pageNum} / ${totalPages}`, PAGE_W - MARGIN, fy - 1, { size: 7.2, font: 'F4', color: COLORS.cyan, align: 'right', maxLen: 20 });
}

function drawWorldMap(page, x, topY, w, h, geoPins = []) {
  page.roundedRect(x, topY, w, h, 8, COLORS.mapOcean, COLORS.border, 0.7);
  const project = (lon, lat) => {
    const px = x + ((lon + 180) / 360) * w;
    const py = topY + ((90 - lat) / 180) * h;
    return [px, py];
  };
  // Subtle lat/lon graticule
  for (const lon of [-120, -60, 0, 60, 120]) {
    const [gx] = project(lon, 0);
    page.line(gx, topY + 2, gx, topY + h - 2, [0.06, 0.13, 0.22], 0.35);
  }
  for (const lat of [-45, 0, 45]) {
    const [, gy] = project(0, lat);
    page.line(x + 2, gy, x + w - 2, gy, [0.06, 0.13, 0.22], 0.35);
  }
  // Continents
  for (const poly of WORLD_POLYGONS) {
    page.polygon(poly.map(([lon, lat]) => project(lon, lat)), COLORS.mapLand, COLORS.mapStroke, 0.4);
  }
  // Visitor pins
  const validPins = (geoPins || []).filter(p => Number.isFinite(Number(p.lat)) && Number.isFinite(Number(p.lon)));
  for (const pin of validPins.slice(0, 120)) {
    const [px, py] = project(Number(pin.lon), Number(pin.lat));
    const visits = Math.max(1, Number(pin.visits) || 1);
    const r = Math.min(5.2, 2.0 + Math.log2(visits + 1) * 0.9);
    const pinColor = visits >= 10 ? COLORS.amber : (visits >= 3 ? COLORS.emeraldBright : COLORS.cyan);
    page.circle(px, py, r + 2.1, [pinColor[0] * 0.3, pinColor[1] * 0.3, pinColor[2] * 0.3], null);
    page.circle(px, py, r, pinColor, COLORS.white, 0.35);
  }
  // Legend inside map bottom-left
  page.roundedRect(x + 7, topY + h - 18, 178, 13, 4, COLORS.panelDark, COLORS.border, 0.4);
  page.circle(x + 15, topY + h - 11.5, 2.4, COLORS.cyan, null);
  page.text('1-2 visits', x + 21, topY + h - 15, { size: 6.2, font: 'F3', color: COLORS.text });
  page.circle(x + 68, topY + h - 11.5, 2.8, COLORS.emeraldBright, null);
  page.text('3-9 visits', x + 74, topY + h - 15, { size: 6.2, font: 'F3', color: COLORS.text });
  page.circle(x + 124, topY + h - 11.5, 3.2, COLORS.amber, null);
  page.text('10+ hotspot', x + 131, topY + h - 15, { size: 6.2, font: 'F3', color: COLORS.text });
}

function drawDonutChart(page, cx, topCy, outerR, thickness, segments) {
  const total = segments.reduce((a, s) => a + (Number(s.count) || 0), 0);
  if (total <= 0) {
    page.arcStroke(cx, topCy, outerR, 0, 359, COLORS.grid, thickness);
    page.text('0', cx, topCy - 5, { size: 11, font: 'F2', color: COLORS.muted, align: 'center' });
    return;
  }
  let angle = 0;
  for (const seg of segments) {
    const val = Number(seg.count) || 0;
    if (val <= 0) continue;
    const sweep = (val / total) * 360;
    page.arcStroke(cx, topCy, outerR, angle, Math.max(2, sweep - (segments.length > 1 ? 3 : 0)), seg.color, thickness);
    angle += sweep;
  }
  page.text(String(total), cx, topCy - 6, { size: 12, font: 'F2', color: COLORS.white, align: 'center' });
  page.text('TOTAL', cx, topCy + 6, { size: 5.5, font: 'F4', color: COLORS.muted, align: 'center' });
}

function buildPage1(report) {
  const p = new PdfPageCanvas();
  const s = report.summary || {};
  const cmp = report.comparison || null;
  const cc = report.consentCounts || { accepted: 0, rejected: 0, pending: 0 };
  const world = report.world || { visitedCount: 0, total: 195, unvisitedCount: 195, coveragePct: 0 };

  // Hero Cover Banner
  p.roundedRect(MARGIN, 18, CONTENT_W, 92, 10, COLORS.panelAlt, COLORS.borderGlow, 0.9);
  p.roundedRect(MARGIN + 14, 30, 6, 68, 3, COLORS.cyan, null);
  p.text('PIXELCRAFT AI', MARGIN + 30, 30, { size: 10.5, font: 'F4', color: COLORS.cyan });
  p.text('Executive Analytics & Intelligence Report', MARGIN + 30, 46, { size: 20, font: 'F2', color: COLORS.white, maxLen: 48 });
  p.text(`Period: ${report.periodLabel}   |   Scope: Human Traffic (Bots & Cloud Crawlers Filtered)`, MARGIN + 30, 74, { size: 8.5, font: 'F1', color: COLORS.muted, maxLen: 88 });
  p.text(`Generated: ${report.generatedIst}  |  DB: ${report.dbConnected ? 'MongoDB Atlas LIVE' : 'Offline Snapshot'}`, MARGIN + 30, 88, { size: 7.5, font: 'F3', color: COLORS.emeraldBright, maxLen: 88 });
  const pillText = String(report.period || 'daily').toUpperCase() + ' REPORT';
  p.pill(pillText, PAGE_W - MARGIN - 96, 30, { bg: COLORS.cyanBg, border: COLORS.cyan, color: COLORS.cyan, size: 7.0, padX: 8, h: 15 });
  p.pill('4-PAGE PDF', PAGE_W - MARGIN - 80, 50, { bg: COLORS.greenBg, border: COLORS.emerald, color: COLORS.emeraldBright, size: 6.5, padX: 8, h: 13 });

  // Executive Summary Insight Box
  p.card(MARGIN, 122, CONTENT_W, 56, { fill: COLORS.panelDark, border: COLORS.border, accent: COLORS.amber });
  p.text('EXECUTIVE BRIEFING', MARGIN + 14, 130, { size: 7.2, font: 'F4', color: COLORS.amber });
  const topCityLabel = report.highlights?.topCity ? `${report.highlights.topCity.city} (${report.highlights.topCity.totalVisits} visits)` : 'N/A';
  const topCountryLabel = report.highlights?.topCountry ? `${report.highlights.topCountry.country} (${report.highlights.topCountry.totalVisits} visits)` : 'N/A';
  const totalConsent = Math.max(1, (cc.accepted || 0) + (cc.rejected || 0) + (cc.pending || 0));
  const consentPct = Math.round(((cc.accepted || 0) / totalConsent) * 1000) / 10;
  p.text(
    `Recorded ${s.totalVisits || 0} total visits from ${s.totalVisitors || 0} unique humans (${s.returningVisitors || 0} returning, ${s.repeatRate || 0}% repeat rate).`,
    MARGIN + 14, 143, { size: 8.5, font: 'F1', color: COLORS.white, maxLen: 102 }
  );
  p.text(
    `Top City: ${topCityLabel} | Top Country: ${topCountryLabel} | World Reach: ${world.visitedCount}/${world.total} (${world.coveragePct}%) | Consent Accept: ${consentPct}%.`,
    MARGIN + 14, 157, { size: 8.0, font: 'F1', color: COLORS.text, maxLen: 108 }
  );

  // 8 KPI Cards (2x4 Grid)
  const kpiGap = 10;
  const kpiW = (CONTENT_W - kpiGap * 3) / 4;
  const kpiH = 62;
  const kpis = [
    { label: 'UNIQUE HUMANS', val: String(s.totalVisitors || 0), sub: `${s.newVisitors || 0} new visitors`, accent: COLORS.sky, delta: cmp ? cmp.visitorsDelta : null },
    { label: 'TOTAL VISITS', val: String(s.totalVisits || 0), sub: `${s.totalReturnVisits || 0} return visits`, accent: COLORS.cyan, delta: cmp ? cmp.visitsDelta : null },
    { label: 'RETURNING USERS', val: String(s.returningVisitors || 0), sub: `${s.vipCount || 0} VIP / high-loyalty`, accent: COLORS.emerald, delta: cmp ? cmp.returningDelta : null },
    { label: 'REPEAT RATE', val: `${s.repeatRate || 0}%`, sub: 'human retention ratio', accent: COLORS.amber, delta: null },
    { label: 'AVG WATCH TIME', val: fmtDur(s.avgDurationOverall || 0), sub: `ret ${fmtDur(s.avgDurationReturning || 0)} vs new ${fmtDur(s.avgDurationNew || 0)}`, accent: COLORS.violet, delta: null },
    { label: 'AVG SCROLL DEPTH', val: `${s.avgScrollOverall || 0}%`, sub: `ret ${s.avgScrollReturning || 0}% vs new ${s.avgScrollNew || 0}%`, accent: COLORS.pink, delta: null },
    { label: 'WORLD COVERAGE', val: `${world.visitedCount}/${world.total}`, sub: `${world.coveragePct}% (${world.unvisitedCount} left)`, accent: COLORS.emeraldBright, delta: null },
    { label: 'BOTS FILTERED', val: String(s.botCount || 0), sub: `${s.flaggedCount || 0} flagged | ${s.watchlistedCount || 0} watch`, accent: COLORS.red, delta: null }
  ];

  kpis.forEach((k, idx) => {
    const row = Math.floor(idx / 4);
    const col = idx % 4;
    const kx = MARGIN + col * (kpiW + kpiGap);
    const ky = 190 + row * (kpiH + 9);
    p.card(kx, ky, kpiW, kpiH, { accent: k.accent });
    p.text(k.label, kx + 10, ky + 9, { size: 6.5, font: 'F4', color: COLORS.muted, maxLen: 22 });
    p.text(k.val, kx + 10, ky + 22, { size: 17.5, font: 'F2', color: k.accent, maxLen: 14 });
    if (k.delta !== null && k.delta !== undefined) {
      const sign = k.delta >= 0 ? '+' : '';
      const dc = k.delta >= 0 ? COLORS.emeraldBright : COLORS.red;
      p.text(`${sign}${k.delta}% vs prev`, kx + kpiW - 7, ky + 25, { size: 6.2, font: 'F4', color: dc, align: 'right', maxLen: 16 });
    }
    p.text(k.sub, kx + 10, ky + 45, { size: 6.5, font: 'F1', color: COLORS.text, maxLen: 28 });
  });

  // Cookie Consent Funnel Card
  const fnY = 334;
  p.card(MARGIN, fnY, CONTENT_W, 114, { accent: COLORS.emerald });
  p.text('COOKIE CONSENT & ENGAGEMENT FUNNEL', MARGIN + 14, fnY + 10, { size: 8.5, font: 'F4', color: COLORS.cyan });
  p.text(`Accepted: ${cc.accepted || 0}  |  Rejected: ${cc.rejected || 0}  |  No Action: ${cc.pending || 0}`, PAGE_W - MARGIN - 12, fnY + 10, { size: 7.0, font: 'F3', color: COLORS.muted, align: 'right' });
  const funnelMax = Math.max(1, s.totalVisitors || 0);
  const fRows = [
    { label: 'Total Human Visitors', count: s.totalVisitors || 0, color: COLORS.sky },
    { label: 'Consent: Accepted All', count: cc.accepted || 0, color: COLORS.emeraldBright },
    { label: 'Consent: No Action (Pending)', count: cc.pending || 0, color: COLORS.amber },
    { label: 'Consent: Rejected', count: cc.rejected || 0, color: COLORS.red },
    { label: 'Used >= 1 Tool / Downloaded', count: s.toolUsersCount || 0, color: COLORS.violet }
  ];
  fRows.forEach((fr, i) => {
    const ry = fnY + 29 + i * 16;
    const pct = Math.round((fr.count / funnelMax) * 1000) / 10;
    p.text(fr.label, MARGIN + 14, ry, { size: 7.6, font: 'F1', color: COLORS.text, maxLen: 30 });
    p.progressBar(MARGIN + 150, ry + 1.5, CONTENT_W - 245, 7, pct, fr.color);
    p.text(`${fr.count} (${pct}%)`, PAGE_W - MARGIN - 12, ry, { size: 7.2, font: 'F4', color: fr.color, align: 'right' });
  });

  // Stacked Trend Bar Chart (New vs Returning Visits)
  const trY = 460;
  const trH = 190;
  p.card(MARGIN, trY, CONTENT_W, trH, { accent: COLORS.cyan });
  p.text('NEW VS RETURNING TRAFFIC TREND (IST)', MARGIN + 14, trY + 10, { size: 8.5, font: 'F4', color: COLORS.cyan });
  p.rect(PAGE_W - MARGIN - 135, trY + 11, 8, 6, COLORS.emeraldBright);
  p.text('Returning', PAGE_W - MARGIN - 124, trY + 10, { size: 6.7, font: 'F1', color: COLORS.text });
  p.rect(PAGE_W - MARGIN - 68, trY + 11, 8, 6, COLORS.sky);
  p.text('New', PAGE_W - MARGIN - 57, trY + 10, { size: 6.7, font: 'F1', color: COLORS.text });

  const trend = (report.trend || []).slice(-14);
  const chartX = MARGIN + 34;
  const chartY = trY + 34;
  const chartW = CONTENT_W - 50;
  const chartH = trH - 62;
  const maxTrend = Math.max(1, ...trend.map(t => (t.newVisits || 0) + (t.returnVisits || 0)));

  for (let g = 0; g <= 4; g++) {
    const gy = chartY + chartH - (chartH * g) / 4;
    p.line(chartX, gy, chartX + chartW, gy, COLORS.grid, 0.45);
    const val = Math.round((maxTrend * g) / 4);
    p.text(String(val), chartX - 6, gy - 3, { size: 6.0, font: 'F3', color: COLORS.muted, align: 'right' });
  }
  if (trend.length > 0) {
    const slotW = chartW / trend.length;
    const barW = Math.min(20, Math.max(6, slotW * 0.56));
    trend.forEach((t, i) => {
      const nv = t.newVisits || 0;
      const rv = t.returnVisits || 0;
      const bx = chartX + i * slotW + (slotW - barW) / 2;
      const newH = (nv / maxTrend) * chartH;
      const retH = (rv / maxTrend) * chartH;
      if (retH > 0) p.roundedRect(bx, chartY + chartH - retH, barW, retH, 1.5, COLORS.emeraldBright, null);
      if (newH > 0) p.roundedRect(bx, chartY + chartH - retH - newH, barW, newH, 1.5, COLORS.sky, null);
      const lbl = String(t.date || '').slice(5);
      if (trend.length <= 14 || i % 2 === 0) {
        p.text(lbl, bx + barW / 2, chartY + chartH + 5, { size: 5.5, font: 'F3', color: COLORS.muted, align: 'center', maxLen: 8 });
      }
    });
  } else {
    p.text('No session trend data recorded for this period yet.', chartX + chartW / 2, chartY + chartH / 2 - 4, { size: 8.5, font: 'F1', color: COLORS.muted, align: 'center' });
  }

  // 24-Hour IST Activity Heatmap
  const hmY = 662;
  const hmH = 140;
  p.card(MARGIN, hmY, CONTENT_W, hmH, { accent: COLORS.violet });
  p.text('24-HOUR IST ACTIVITY HEATMAP (NEW + RETURNING SESSIONS)', MARGIN + 14, hmY + 10, { size: 8.5, font: 'F4', color: COLORS.violet });
  const hrRet = (report.hourlyActivity && report.hourlyActivity.returns) || new Array(24).fill(0);
  const hrNew = (report.hourlyActivity && report.hourlyActivity.newVisits) || new Array(24).fill(0);
  const hrTot = hrRet.map((r, i) => (r || 0) + (hrNew[i] || 0));
  const maxHr = Math.max(1, ...hrTot);
  const peakHour = hrTot.indexOf(Math.max(...hrTot));
  p.text(`Peak Hour: ${String(peakHour).padStart(2, '0')}:00 IST (${hrTot[peakHour] || 0} sessions)`, PAGE_W - MARGIN - 12, hmY + 10, { size: 7.0, font: 'F3', color: COLORS.amber, align: 'right' });

  const cellGap = 4;
  const cellW = (CONTENT_W - 28 - cellGap * 11) / 12;
  const cellH = 42;
  for (let hr = 0; hr < 24; hr++) {
    const row = Math.floor(hr / 12);
    const col = hr % 12;
    const cx = MARGIN + 14 + col * (cellW + cellGap);
    const cy = hmY + 32 + row * (cellH + 8);
    const val = hrTot[hr] || 0;
    const intensity = val / maxHr;
    const fill = val === 0
      ? COLORS.panelDark
      : [
          0.04 + intensity * 0.06,
          0.14 + intensity * 0.56,
          0.18 + intensity * 0.34
        ];
    p.roundedRect(cx, cy, cellW, cellH, 5, fill, val > 0 ? COLORS.emerald : COLORS.border, 0.45);
    p.text(`${String(hr).padStart(2, '0')}h`, cx + cellW / 2, cy + 7, { size: 6.2, font: 'F3', color: COLORS.muted, align: 'center' });
    p.text(String(val), cx + cellW / 2, cy + 20, { size: 11.5, font: 'F2', color: val > 0 ? COLORS.white : COLORS.slate, align: 'center' });
  }

  drawChrome(p, report, 1, 4, 'Executive Overview');
  return p;
}

function buildPage2(report) {
  const p = new PdfPageCanvas();
  const world = report.world || { visitedCount: 0, total: 195, unvisitedCount: 195, coveragePct: 0, regions: [] };
  const cities = report.cities || [];
  const countries = report.countries || [];
  const h = report.highlights || {};

  // World Coverage Ring + Highlights Hero
  p.card(MARGIN, 40, CONTENT_W, 118, { fill: COLORS.panelAlt, border: COLORS.borderGlow });
  const rCx = MARGIN + 72;
  const rCy = 99;
  p.arcStroke(rCx, rCy, 38, 0, 359, COLORS.grid, 9);
  if (world.coveragePct > 0) {
    p.arcStroke(rCx, rCy, 38, 0, Math.min(359, (world.coveragePct / 100) * 360), COLORS.cyan, 9);
  }
  p.text(`${world.coveragePct}%`, rCx, rCy - 9, { size: 15, font: 'F2', color: COLORS.white, align: 'center' });
  p.text(`${world.visitedCount}/${world.total}`, rCx, rCy + 8, { size: 7.2, font: 'F4', color: COLORS.cyan, align: 'center' });
  p.text(`${world.unvisitedCount} left`, rCx, rCy + 19, { size: 6.0, font: 'F3', color: COLORS.red, align: 'center' });

  const hCards = [
    { lbl: '#1 TOP CITY', val: h.topCity ? h.topCity.city : '-', sub: h.topCity ? `${h.topCity.totalVisits} visits | ${h.topCity.uniqueVisitors} unique` : 'No data', color: COLORS.gold },
    { lbl: '#1 TOP COUNTRY', val: h.topCountry ? h.topCountry.country : '-', sub: h.topCountry ? `${h.topCountry.totalVisits} visits | ${h.topCountry.cityCount} cities` : 'No data', color: COLORS.emeraldBright },
    { lbl: 'LEAST VISITED COUNTRY', val: h.leastCountry ? h.leastCountry.country : '-', sub: h.leastCountry ? `${h.leastCountry.totalVisits} visit(s) among visited` : 'No data', color: COLORS.red },
    { lbl: 'DEEPEST SCROLL CITY', val: h.deepestScrollCity ? h.deepestScrollCity.city : '-', sub: h.deepestScrollCity ? `Avg ${h.deepestScrollCity.avgScrollDepth}% | ${fmtDur(h.deepestScrollCity.avgDurationSeconds)}` : 'No data', color: COLORS.sky }
  ];
  const hcW = (CONTENT_W - 156 - 10) / 2;
  hCards.forEach((hc, idx) => {
    const row = Math.floor(idx / 2);
    const col = idx % 2;
    const x = MARGIN + 146 + col * (hcW + 10);
    const y = 52 + row * 50;
    p.card(x, y, hcW, 43, { fill: COLORS.panelDark, accent: hc.color, radius: 6 });
    p.text(hc.lbl, x + 9, y + 6, { size: 5.8, font: 'F4', color: COLORS.muted, maxLen: 26 });
    p.text(hc.val, x + 9, y + 16, { size: 11.2, font: 'F2', color: hc.color, maxLen: 22 });
    p.text(hc.sub, x + 9, y + 30, { size: 6.2, font: 'F1', color: COLORS.text, maxLen: 32 });
  });

  // Top 3 Cities Podium
  const podY = 170;
  const podium = cities.slice(0, 3);
  const podW = (CONTENT_W - 20) / 3;
  const podColors = [COLORS.gold, COLORS.silver, COLORS.bronze];
  const podTitles = ['#1 GOLD CITY', '#2 SILVER CITY', '#3 BRONZE CITY'];
  for (let i = 0; i < 3; i++) {
    const c = podium[i];
    const px = MARGIN + i * (podW + 10);
    p.card(px, podY, podW, 68, { border: c ? podColors[i] : COLORS.border, accent: podColors[i] });
    p.text(podTitles[i], px + 10, podY + 8, { size: 6.5, font: 'F4', color: podColors[i] });
    if (c) {
      p.text(`${c.sharePercent}%`, px + podW - 9, podY + 8, { size: 6.5, font: 'F4', color: COLORS.emeraldBright, align: 'right' });
      p.text(c.city, px + 10, podY + 21, { size: 12.5, font: 'F2', color: COLORS.white, maxLen: 20 });
      p.text(c.country, px + 10, podY + 36, { size: 7.2, font: 'F1', color: COLORS.muted, maxLen: 24 });
      p.text(`${c.totalVisits} visits | ${c.uniqueVisitors} uniq | ${c.returnVisits} ret`, px + 10, podY + 49, { size: 6.3, font: 'F3', color: COLORS.sky, maxLen: 30 });
      const maxCV = Math.max(1, cities[0]?.totalVisits || 1);
      p.progressBar(px + 10, podY + 60, podW - 20, 4, (c.totalVisits / maxCV) * 100, podColors[i]);
    } else {
      p.text('No city data yet', px + 10, podY + 28, { size: 8.5, font: 'F1', color: COLORS.muted });
    }
  }

  // Vector World Map Plot
  p.text('GLOBAL VISITOR GEO MAP (LIVE COORDINATE PINS)', MARGIN, 249, { size: 8.0, font: 'F4', color: COLORS.cyan });
  p.text(`${(report.geoPins || []).length} geo-located clusters plotted`, PAGE_W - MARGIN, 249, { size: 6.8, font: 'F3', color: COLORS.muted, align: 'right' });
  drawWorldMap(p, MARGIN, 261, CONTENT_W, 154, report.geoPins || []);

  // Top 10 Cities Table
  const ctY = 426;
  p.card(MARGIN, ctY, CONTENT_W, 184, { accent: COLORS.sky });
  p.text(`TOP CITIES RANKING (Showing ${Math.min(10, cities.length)} of ${cities.length})`, MARGIN + 12, ctY + 9, { size: 8.0, font: 'F4', color: COLORS.sky });
  const cHeadY = ctY + 24;
  p.rect(MARGIN + 8, cHeadY, CONTENT_W - 16, 15, COLORS.panelDark);
  p.text('#', MARGIN + 14, cHeadY + 4, { size: 6.4, font: 'F4', color: COLORS.cyan });
  p.text('CITY / COUNTRY', MARGIN + 34, cHeadY + 4, { size: 6.4, font: 'F4', color: COLORS.cyan });
  p.text('VISITS & SHARE', MARGIN + 210, cHeadY + 4, { size: 6.4, font: 'F4', color: COLORS.cyan });
  p.text('UNIQ', MARGIN + 332, cHeadY + 4, { size: 6.4, font: 'F4', color: COLORS.cyan, align: 'right' });
  p.text('RET', MARGIN + 368, cHeadY + 4, { size: 6.4, font: 'F4', color: COLORS.cyan, align: 'right' });
  p.text('SCROLL', MARGIN + 414, cHeadY + 4, { size: 6.4, font: 'F4', color: COLORS.cyan, align: 'right' });
  p.text('TIME', MARGIN + 462, cHeadY + 4, { size: 6.4, font: 'F4', color: COLORS.cyan, align: 'right' });
  p.text('DEVICE', PAGE_W - MARGIN - 14, cHeadY + 4, { size: 6.4, font: 'F4', color: COLORS.cyan, align: 'right' });

  const maxCityV = Math.max(1, cities[0]?.totalVisits || 1);
  if (!cities.length) {
    p.text('No city records available for this period.', MARGIN + CONTENT_W / 2, cHeadY + 60, { size: 8.5, font: 'F1', color: COLORS.muted, align: 'center' });
  } else {
    cities.slice(0, 10).forEach((c, i) => {
      const ry = cHeadY + 17 + i * 13.8;
      if (i % 2 === 1) p.rect(MARGIN + 8, ry - 1.5, CONTENT_W - 16, 13.5, [0.045, 0.075, 0.138]);
      p.text(`#${i + 1}`, MARGIN + 14, ry + 1.5, { size: 6.7, font: 'F4', color: i < 3 ? podColors[i] : COLORS.muted });
      p.text(`${c.city}, ${c.country}`, MARGIN + 34, ry + 1.5, { size: 6.8, font: 'F2', color: COLORS.white, maxLen: 30 });
      p.progressBar(MARGIN + 210, ry + 3, 62, 5, (c.totalVisits / maxCityV) * 100, i === 0 ? COLORS.gold : COLORS.sky);
      p.text(`${c.totalVisits} (${c.sharePercent}%)`, MARGIN + 276, ry + 1.5, { size: 6.3, font: 'F3', color: COLORS.emeraldBright });
      p.text(String(c.uniqueVisitors), MARGIN + 332, ry + 1.5, { size: 6.6, font: 'F3', color: COLORS.text, align: 'right' });
      p.text(String(c.returnVisits), MARGIN + 368, ry + 1.5, { size: 6.6, font: 'F3', color: COLORS.violet, align: 'right' });
      p.text(`${c.avgScrollDepth}%`, MARGIN + 414, ry + 1.5, { size: 6.6, font: 'F3', color: COLORS.amber, align: 'right' });
      p.text(fmtDur(c.avgDurationSeconds), MARGIN + 462, ry + 1.5, { size: 6.6, font: 'F3', color: COLORS.text, align: 'right' });
      p.text(c.topDevice || '-', PAGE_W - MARGIN - 14, ry + 1.5, { size: 6.3, font: 'F3', color: COLORS.muted, align: 'right', maxLen: 10 });
    });
  }

  // Bottom Row: Top Countries Table (Left) + Continent Coverage Bars (Right)
  const botY = 622;
  const leftW = CONTENT_W * 0.65;
  const rightW = CONTENT_W - leftW - 10;
  p.card(MARGIN, botY, leftW, 180, { accent: COLORS.emerald });
  p.text(`TOP COUNTRIES (${Math.min(10, countries.length)} of ${countries.length})`, MARGIN + 12, botY + 9, { size: 8.0, font: 'F4', color: COLORS.emeraldBright });
  const coHeadY = botY + 24;
  p.rect(MARGIN + 8, coHeadY, leftW - 16, 14, COLORS.panelDark);
  p.text('#', MARGIN + 14, coHeadY + 3.5, { size: 6.1, font: 'F4', color: COLORS.cyan });
  p.text('COUNTRY (TOP CITY)', MARGIN + 32, coHeadY + 3.5, { size: 6.1, font: 'F4', color: COLORS.cyan });
  p.text('VISITS', MARGIN + 225, coHeadY + 3.5, { size: 6.1, font: 'F4', color: COLORS.cyan, align: 'right' });
  p.text('CITIES', MARGIN + 266, coHeadY + 3.5, { size: 6.1, font: 'F4', color: COLORS.cyan, align: 'right' });
  p.text('SHARE', MARGIN + leftW - 14, coHeadY + 3.5, { size: 6.1, font: 'F4', color: COLORS.cyan, align: 'right' });

  const maxCoV = Math.max(1, countries[0]?.totalVisits || 1);
  countries.slice(0, 10).forEach((co, i) => {
    const ry = coHeadY + 16 + i * 13.5;
    if (i % 2 === 1) p.rect(MARGIN + 8, ry - 1.5, leftW - 16, 13, [0.045, 0.075, 0.138]);
    p.text(`#${i + 1}`, MARGIN + 14, ry + 1.2, { size: 6.4, font: 'F4', color: COLORS.muted });
    p.text(`${co.country} (${co.topCity || '-'})`, MARGIN + 32, ry + 1.2, { size: 6.4, font: 'F1', color: COLORS.white, maxLen: 28 });
    p.progressBar(MARGIN + 158, ry + 3, 40, 4.5, (co.totalVisits / maxCoV) * 100, COLORS.emeraldBright);
    p.text(String(co.totalVisits), MARGIN + 225, ry + 1.2, { size: 6.4, font: 'F4', color: COLORS.emeraldBright, align: 'right' });
    p.text(String(co.cityCount), MARGIN + 266, ry + 1.2, { size: 6.4, font: 'F3', color: COLORS.sky, align: 'right' });
    p.text(`${co.sharePercent}%`, MARGIN + leftW - 14, ry + 1.2, { size: 6.3, font: 'F3', color: COLORS.text, align: 'right' });
  });

  // Continent Coverage
  const rX = MARGIN + leftW + 10;
  p.card(rX, botY, rightW, 180, { accent: COLORS.cyan });
  p.text('CONTINENT COVERAGE', rX + 12, botY + 9, { size: 8.0, font: 'F4', color: COLORS.cyan });
  const regions = world.regions || [];
  regions.forEach((rg, i) => {
    const ry = botY + 32 + i * 27;
    p.text(rg.region, rX + 12, ry, { size: 7.4, font: 'F2', color: COLORS.white });
    p.text(`${rg.visited}/${rg.total} (${rg.pct}%)`, rX + rightW - 12, ry, { size: 6.6, font: 'F3', color: COLORS.emeraldBright, align: 'right' });
    p.progressBar(rX + 12, ry + 12, rightW - 24, 6.5, rg.pct, COLORS.cyan);
  });

  drawChrome(p, report, 2, 4, 'Global City & Country Intelligence');
  return p;
}

function buildPage3(report) {
  const p = new PdfPageCanvas();
  const topRet = report.topReturners || [];
  const scrollBuckets = report.scrollBuckets || [];
  const topTools = report.topTools || [];
  const topPages = report.topPages || [];
  const sources = report.trafficSources || [];
  const devices = report.devices || [];

  // Top 10 Returning Visitors Leaderboard
  p.card(MARGIN, 40, CONTENT_W, 198, { accent: COLORS.emerald });
  p.text(`TOP RETURNING VISITORS LEADERBOARD (${topRet.length})`, MARGIN + 12, 49, { size: 8.5, font: 'F4', color: COLORS.emeraldBright });
  const rhY = 65;
  p.rect(MARGIN + 8, rhY, CONTENT_W - 16, 15, COLORS.panelDark);
  p.text('#', MARGIN + 14, rhY + 4, { size: 6.2, font: 'F4', color: COLORS.cyan });
  p.text('VISITOR / CODE', MARGIN + 34, rhY + 4, { size: 6.2, font: 'F4', color: COLORS.cyan });
  p.text('TIER', MARGIN + 188, rhY + 4, { size: 6.2, font: 'F4', color: COLORS.cyan });
  p.text('CONSENT', MARGIN + 240, rhY + 4, { size: 6.2, font: 'F4', color: COLORS.cyan });
  p.text('VIS/RET', MARGIN + 314, rhY + 4, { size: 6.2, font: 'F4', color: COLORS.cyan, align: 'right' });
  p.text('AVG SCROLL', MARGIN + 382, rhY + 4, { size: 6.2, font: 'F4', color: COLORS.cyan, align: 'right' });
  p.text('TIME', MARGIN + 428, rhY + 4, { size: 6.2, font: 'F4', color: COLORS.cyan, align: 'right' });
  p.text('CITY / COUNTRY', PAGE_W - MARGIN - 14, rhY + 4, { size: 6.2, font: 'F4', color: COLORS.cyan, align: 'right' });

  if (!topRet.length) {
    p.text('No returning visitors recorded in this window yet.', MARGIN + CONTENT_W / 2, rhY + 60, { size: 8.5, font: 'F1', color: COLORS.muted, align: 'center' });
  } else {
    topRet.slice(0, 10).forEach((v, i) => {
      const ry = rhY + 17 + i * 15;
      if (i % 2 === 1) p.rect(MARGIN + 8, ry - 1.5, CONTENT_W - 16, 14.5, [0.045, 0.075, 0.138]);
      p.text(`#${i + 1}`, MARGIN + 14, ry + 2, { size: 6.5, font: 'F4', color: i === 0 ? COLORS.gold : COLORS.muted });
      const label = v.displayName && v.displayName !== v.shortCode ? `${v.displayName} (${v.shortCode})` : (v.shortCode || 'Visitor');
      p.text(label, MARGIN + 34, ry + 2, { size: 6.5, font: 'F2', color: COLORS.white, maxLen: 26 });
      p.text(String(v.loyaltyTier || 'Return').toUpperCase(), MARGIN + 188, ry + 2, { size: 6.0, font: 'F4', color: COLORS.violet, maxLen: 10 });
      const cs = String(v.consentStatus || 'pending').toLowerCase();
      const csColor = cs === 'accepted' ? COLORS.emeraldBright : (cs === 'rejected' ? COLORS.red : COLORS.amber);
      const csTxt = cs === 'accepted' ? 'ACCEPTED' : (cs === 'rejected' ? 'REJECTED' : 'NO ACTION');
      p.text(csTxt, MARGIN + 240, ry + 2, { size: 6.0, font: 'F4', color: csColor });
      p.text(`${v.visitCount || 1} / ${v.returnCount || 0}`, MARGIN + 314, ry + 2, { size: 6.5, font: 'F3', color: COLORS.emeraldBright, align: 'right' });
      p.progressBar(MARGIN + 324, ry + 3.5, 34, 4.5, v.avgScrollDepthPercent || 0, COLORS.amber);
      p.text(`${Math.round(v.avgScrollDepthPercent || 0)}%`, MARGIN + 382, ry + 2, { size: 6.3, font: 'F3', color: COLORS.amber, align: 'right' });
      p.text(fmtDur(v.totalActiveSeconds || 0), MARGIN + 428, ry + 2, { size: 6.4, font: 'F3', color: COLORS.text, align: 'right' });
      p.text(`${v.city || 'Unknown'}, ${v.country || ''}`, PAGE_W - MARGIN - 14, ry + 2, { size: 6.2, font: 'F1', color: COLORS.muted, align: 'right', maxLen: 20 });
    });
  }

  // Row 2: Scroll Depth Bar Chart (Left) + Traffic Sources Donut (Middle) + Device Donut (Right)
  const midY = 250;
  const midH = 178;
  const boxGap = 10;
  const boxW = (CONTENT_W - boxGap * 2) / 3;

  // Scroll Depth Distribution
  p.card(MARGIN, midY, boxW, midH, { accent: COLORS.amber });
  p.text('SCROLL DEPTH BUCKETS', MARGIN + 10, midY + 9, { size: 7.5, font: 'F4', color: COLORS.amber });
  const maxSB = Math.max(1, ...scrollBuckets.map(b => b.count || 0));
  const sbColors = [COLORS.red, COLORS.orange, COLORS.sky, COLORS.emerald, COLORS.cyan];
  scrollBuckets.forEach((b, i) => {
    const bx = MARGIN + 12;
    const by = midY + 34 + i * 26;
    p.text(b.label, bx, by, { size: 7.0, font: 'F3', color: COLORS.text });
    p.text(String(b.count || 0), MARGIN + boxW - 12, by, { size: 7.0, font: 'F4', color: sbColors[i % sbColors.length], align: 'right' });
    p.progressBar(bx, by + 11, boxW - 24, 6.5, ((b.count || 0) / maxSB) * 100, sbColors[i % sbColors.length]);
  });

  // Traffic Sources Donut
  const srcX = MARGIN + boxW + boxGap;
  p.card(srcX, midY, boxW, midH, { accent: COLORS.cyan });
  p.text('TRAFFIC SOURCES', srcX + 10, midY + 9, { size: 7.5, font: 'F4', color: COLORS.cyan });
  const palette = [COLORS.cyan, COLORS.emeraldBright, COLORS.amber, COLORS.violet, COLORS.pink, COLORS.sky];
  const srcSegs = sources.slice(0, 5).map((s, i) => ({ label: s.label, count: s.count, color: palette[i % palette.length] }));
  drawDonutChart(p, srcX + boxW / 2, midY + 70, 32, 10, srcSegs);
  srcSegs.forEach((sg, i) => {
    const ly = midY + 118 + i * 11;
    p.circle(srcX + 14, ly + 3, 2.6, sg.color, null);
    p.text(sg.label, srcX + 21, ly, { size: 6.2, font: 'F1', color: COLORS.text, maxLen: 18 });
    p.text(String(sg.count), srcX + boxW - 12, ly, { size: 6.2, font: 'F4', color: sg.color, align: 'right' });
  });

  // Devices Donut
  const devX = srcX + boxW + boxGap;
  p.card(devX, midY, boxW, midH, { accent: COLORS.pink });
  p.text('DEVICE BREAKDOWN', devX + 10, midY + 9, { size: 7.5, font: 'F4', color: COLORS.pink });
  const devColors = [COLORS.sky, COLORS.emeraldBright, COLORS.amber, COLORS.violet];
  const devSegs = devices.slice(0, 4).map((d, i) => ({ label: d.label, count: d.count, color: devColors[i % devColors.length] }));
  drawDonutChart(p, devX + boxW / 2, midY + 70, 32, 10, devSegs);
  devSegs.forEach((sg, i) => {
    const ly = midY + 120 + i * 12.5;
    p.circle(devX + 14, ly + 3, 2.6, sg.color, null);
    p.text(sg.label, devX + 21, ly, { size: 6.5, font: 'F1', color: COLORS.text, maxLen: 18 });
    p.text(String(sg.count), devX + boxW - 12, ly, { size: 6.5, font: 'F4', color: sg.color, align: 'right' });
  });

  // Top Tools Performance Table
  const tlY = 440;
  p.card(MARGIN, tlY, CONTENT_W, 174, { accent: COLORS.violet });
  p.text(`TOP TOOLS PERFORMANCE (${Math.min(8, topTools.length)})`, MARGIN + 12, tlY + 9, { size: 8.2, font: 'F4', color: COLORS.violet });
  const thY = tlY + 25;
  p.rect(MARGIN + 8, thY, CONTENT_W - 16, 15, COLORS.panelDark);
  p.text('TOOL NAME', MARGIN + 14, thY + 4, { size: 6.3, font: 'F4', color: COLORS.cyan });
  p.text('OPENS', MARGIN + 260, thY + 4, { size: 6.3, font: 'F4', color: COLORS.cyan, align: 'right' });
  p.text('DONE', MARGIN + 315, thY + 4, { size: 6.3, font: 'F4', color: COLORS.cyan, align: 'right' });
  p.text('DOWNLOADS', MARGIN + 382, thY + 4, { size: 6.3, font: 'F4', color: COLORS.cyan, align: 'right' });
  p.text('USAGE INTENSITY', PAGE_W - MARGIN - 14, thY + 4, { size: 6.3, font: 'F4', color: COLORS.cyan, align: 'right' });

  const maxTool = Math.max(1, ...topTools.map(t => (t.opens || 0) + (t.completions || 0) + (t.downloads || 0)));
  if (!topTools.length) {
    p.text('No consented tool completion/open events recorded yet in this period.', MARGIN + CONTENT_W / 2, thY + 55, { size: 8.0, font: 'F1', color: COLORS.muted, align: 'center' });
  } else {
    topTools.slice(0, 8).forEach((t, i) => {
      const ry = thY + 17 + i * 15.2;
      if (i % 2 === 1) p.rect(MARGIN + 8, ry - 1.5, CONTENT_W - 16, 14.5, [0.045, 0.075, 0.138]);
      p.text(t.name || 'Tool', MARGIN + 14, ry + 2, { size: 6.8, font: 'F2', color: COLORS.white, maxLen: 36 });
      p.text(String(t.opens || 0), MARGIN + 260, ry + 2, { size: 6.8, font: 'F3', color: COLORS.sky, align: 'right' });
      p.text(String(t.completions || 0), MARGIN + 315, ry + 2, { size: 6.8, font: 'F3', color: COLORS.emeraldBright, align: 'right' });
      p.text(String(t.downloads || 0), MARGIN + 382, ry + 2, { size: 6.8, font: 'F3', color: COLORS.amber, align: 'right' });
      const score = (t.opens || 0) + (t.completions || 0) + (t.downloads || 0);
      p.progressBar(MARGIN + 412, ry + 4, CONTENT_W - 428, 5, (score / maxTool) * 100, COLORS.violet);
    });
  }

  // Top Pages Table
  const pgY = 626;
  p.card(MARGIN, pgY, CONTENT_W, 176, { accent: COLORS.sky });
  p.text(`TOP PAGES & RETURN VIEWS (${Math.min(8, topPages.length)})`, MARGIN + 12, pgY + 9, { size: 8.2, font: 'F4', color: COLORS.sky });
  const phY = pgY + 25;
  p.rect(MARGIN + 8, phY, CONTENT_W - 16, 15, COLORS.panelDark);
  p.text('PAGE PATH', MARGIN + 14, phY + 4, { size: 6.3, font: 'F4', color: COLORS.cyan });
  p.text('VIEWS', MARGIN + 320, phY + 4, { size: 6.3, font: 'F4', color: COLORS.cyan, align: 'right' });
  p.text('RETURN VIEWS', MARGIN + 402, phY + 4, { size: 6.3, font: 'F4', color: COLORS.cyan, align: 'right' });
  p.text('AVG SCROLL', PAGE_W - MARGIN - 14, phY + 4, { size: 6.3, font: 'F4', color: COLORS.cyan, align: 'right' });

  topPages.slice(0, 8).forEach((pg, i) => {
    const ry = phY + 17 + i * 15.2;
    if (i % 2 === 1) p.rect(MARGIN + 8, ry - 1.5, CONTENT_W - 16, 14.5, [0.045, 0.075, 0.138]);
    p.text(pg.path || '/', MARGIN + 14, ry + 2, { size: 6.6, font: 'F3', color: COLORS.text, maxLen: 46 });
    p.text(String(pg.views || 0), MARGIN + 320, ry + 2, { size: 6.8, font: 'F4', color: COLORS.sky, align: 'right' });
    p.text(String(pg.returnViews || 0), MARGIN + 402, ry + 2, { size: 6.8, font: 'F3', color: COLORS.emeraldBright, align: 'right' });
    p.progressBar(MARGIN + 422, ry + 4, 52, 5, pg.avgScroll || 0, COLORS.amber);
    p.text(`${pg.avgScroll || 0}%`, PAGE_W - MARGIN - 14, ry + 2, { size: 6.5, font: 'F3', color: COLORS.amber, align: 'right' });
  });

  drawChrome(p, report, 3, 4, 'Returning Visitors, Tools & Scroll');
  return p;
}

function buildPage4(report) {
  const p = new PdfPageCanvas();
  const guests = report.recentGuests || [];
  const sec = report.security || {};
  const world = report.world || { unvisitedSample: [], unvisitedCount: 0 };
  const insights = report.insights || [];

  // Recent Guest Sessions (Masked Privacy-Safe Tracer)
  p.card(MARGIN, 40, CONTENT_W, 250, { accent: COLORS.cyan });
  p.text(`RECENT GUEST SESSIONS - PRIVACY-SAFE TRACER (${Math.min(12, guests.length)})`, MARGIN + 12, 49, { size: 8.2, font: 'F4', color: COLORS.cyan });
  p.text('Masked /24 subnets only | Zero unmasked guest PII', PAGE_W - MARGIN - 12, 49, { size: 6.4, font: 'F3', color: COLORS.muted, align: 'right' });
  const ghY = 65;
  p.rect(MARGIN + 8, ghY, CONTENT_W - 16, 15, COLORS.panelDark);
  p.text('SESSION', MARGIN + 14, ghY + 4, { size: 6.0, font: 'F4', color: COLORS.cyan });
  p.text('PAGE / TOOL', MARGIN + 100, ghY + 4, { size: 6.0, font: 'F4', color: COLORS.cyan });
  p.text('SUBNET & LOCATION', MARGIN + 225, ghY + 4, { size: 6.0, font: 'F4', color: COLORS.cyan });
  p.text('WATCH', MARGIN + 392, ghY + 4, { size: 6.0, font: 'F4', color: COLORS.cyan, align: 'right' });
  p.text('DEVICE', MARGIN + 455, ghY + 4, { size: 6.0, font: 'F4', color: COLORS.cyan, align: 'right' });
  p.text('TIME (IST)', PAGE_W - MARGIN - 14, ghY + 4, { size: 6.0, font: 'F4', color: COLORS.cyan, align: 'right' });

  if (!guests.length) {
    p.text('No guest sessions available in this window.', MARGIN + CONTENT_W / 2, ghY + 75, { size: 8.5, font: 'F1', color: COLORS.muted, align: 'center' });
  } else {
    guests.slice(0, 12).forEach((g, i) => {
      const ry = ghY + 17 + i * 17.5;
      if (i % 2 === 1) p.rect(MARGIN + 8, ry - 1.5, CONTENT_W - 16, 16.5, [0.045, 0.075, 0.138]);
      p.text(String(g.sessionId || '-').slice(0, 14), MARGIN + 14, ry + 3, { size: 6.0, font: 'F3', color: COLORS.amber, maxLen: 15 });
      p.text(g.toolName || 'Website', MARGIN + 100, ry + 3, { size: 6.3, font: 'F2', color: COLORS.white, maxLen: 22 });
      p.text(`${g.maskedIp || '-'} | ${g.location || 'Unknown'}`, MARGIN + 225, ry + 3, { size: 6.0, font: 'F3', color: COLORS.text, maxLen: 30 });
      p.text(fmtDur(g.activeSeconds || 0), MARGIN + 392, ry + 3, { size: 6.3, font: 'F4', color: COLORS.emeraldBright, align: 'right' });
      p.text(`${g.deviceType || '-'} / ${g.browser || '-'}`, MARGIN + 455, ry + 3, { size: 5.8, font: 'F3', color: COLORS.muted, align: 'right', maxLen: 14 });
      p.text(fmtIstShort(g.endedAt), PAGE_W - MARGIN - 14, ry + 3, { size: 5.8, font: 'F3', color: COLORS.muted, align: 'right', maxLen: 18 });
    });
  }

  // Security & Bot Defense Cards (2x3 mini grid)
  const sY = 304;
  p.card(MARGIN, sY, CONTENT_W, 114, { accent: COLORS.red });
  p.text('SECURITY, BOT DEFENSE & SYSTEM HEALTH', MARGIN + 12, sY + 9, { size: 8.2, font: 'F4', color: COLORS.red });
  const secCards = [
    { lbl: 'BOTS FILTERED', val: String(sec.botsFiltered || 0), color: COLORS.red },
    { lbl: 'REGISTERED USERS', val: String(sec.registeredUsers || 0), color: COLORS.emeraldBright },
    { lbl: 'FLAGGED VISITORS', val: String(sec.flaggedCount || 0), color: COLORS.amber },
    { lbl: 'WATCHLISTED VIPs', val: String(sec.watchlistedCount || 0), color: COLORS.pink },
    { lbl: 'SERVER UPTIME', val: `${sec.uptimeMin || 0} min`, color: COLORS.cyan },
    { lbl: 'ENGINE / HEAP', val: `${sec.nodeVersion || process.version} / ${sec.heapUsedMb || 0}MB`, color: COLORS.sky }
  ];
  const scW = (CONTENT_W - 24 - 16) / 3;
  secCards.forEach((sc, i) => {
    const row = Math.floor(i / 3);
    const col = i % 3;
    const x = MARGIN + 12 + col * (scW + 8);
    const y = sY + 28 + row * 40;
    p.roundedRect(x, y, scW, 33, 6, COLORS.panelDark, COLORS.border, 0.5);
    p.text(sc.lbl, x + 9, y + 6, { size: 5.9, font: 'F4', color: COLORS.muted });
    p.text(sc.val, x + 9, y + 17, { size: 11.2, font: 'F2', color: sc.color, maxLen: 22 });
  });

  // Unvisited World Snapshot
  const uY = 432;
  p.card(MARGIN, uY, CONTENT_W, 128, { accent: COLORS.amber });
  p.text(`UNVISITED COUNTRIES SNAPSHOT (${world.unvisitedCount || 0} OF 195 LEFT TO REACH)`, MARGIN + 12, uY + 9, { size: 8.2, font: 'F4', color: COLORS.amber });
  const sample = (world.unvisitedSample || []).slice(0, 24);
  if (!sample.length) {
    p.text('Incredible! All 195 UN-recognized countries have been reached.', MARGIN + 14, uY + 46, { size: 9.0, font: 'F2', color: COLORS.emeraldBright });
  } else {
    const cols = 4;
    const cw = (CONTENT_W - 24 - 18) / cols;
    sample.forEach((c, idx) => {
      const r = Math.floor(idx / cols);
      const col = idx % cols;
      const cx = MARGIN + 12 + col * (cw + 6);
      const cy = uY + 28 + r * 15.5;
      p.roundedRect(cx, cy, cw, 13, 3.5, COLORS.panelDark, COLORS.border, 0.35);
      p.text(`${c.code}  ${c.name}`, cx + 6, cy + 3, { size: 5.9, font: 'F3', color: COLORS.text, maxLen: 20 });
    });
  }

  // Actionable Growth & SEO Insights
  const inY = 574;
  p.card(MARGIN, inY, CONTENT_W, 152, { accent: COLORS.emeraldBright });
  p.text('AUTOMATED GROWTH, SEO & CONVERSION RECOMMENDATIONS', MARGIN + 12, inY + 9, { size: 8.2, font: 'F4', color: COLORS.emeraldBright });
  const safeInsights = insights.length ? insights : [
    'Publish tool-specific how-to blog guides targeting your highest-converting city clusters.',
    'Encourage cookie banner interaction with concise value messaging to boost GA4/tool tracking visibility.',
    'Expand outreach into unvisited regions shown in the World Coverage panel above.'
  ];
  safeInsights.slice(0, 5).forEach((line, idx) => {
    const iy = inY + 30 + idx * 23;
    p.circle(MARGIN + 18, iy + 5, 3, COLORS.emeraldBright, null);
    p.text(line, MARGIN + 27, iy + 1, { size: 7.7, font: 'F1', color: COLORS.text, maxLen: 95 });
  });

  // Closing Verification Strip
  p.card(MARGIN, 742, CONTENT_W, 56, { fill: COLORS.panelDark, border: COLORS.borderGlow });
  p.text('REPORT INTEGRITY & PRIVACY CERTIFICATION', MARGIN + 14, 751, { size: 7.2, font: 'F4', color: COLORS.cyan });
  p.text('Generated natively by PixelCraft PDF Vector Engine (zero third-party browser dependencies). Normal guest rows strictly use masked /24 subnets.', MARGIN + 14, 765, { size: 7.0, font: 'F1', color: COLORS.muted, maxLen: 108 });
  p.text(`Report ID: ${report.reportId || 'PCR-AUTO'}  |  Channel: ${report.deliveryChannel || 'PixelCraft Analytics Report Bot'}`, MARGIN + 14, 779, { size: 6.8, font: 'F3', color: COLORS.emeraldBright, maxLen: 100 });

  drawChrome(p, report, 4, 4, 'Guest Tracer, Security & Recommendations');
  return p;
}

function assemblePdf(pages) {
  const objects = [];
  const addObj = (body) => {
    objects.push(body);
    return objects.length; // 1-indexed object number
  };

  const catalogId = addObj(''); // placeholder 1
  const pagesId = addObj('');   // placeholder 2
  const f1Id = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  const f2Id = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
  const f3Id = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>');
  const f4Id = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Courier-Bold /Encoding /WinAnsiEncoding >>');

  const pageIds = [];
  for (const page of pages) {
    const rawStream = Buffer.from(page.toStreamString(), 'latin1');
    const compressed = zlib.deflateSync(rawStream, { level: 6 });
    const streamHeader = Buffer.from(`<< /Length ${compressed.length} /Filter /FlateDecode >>\nstream\n`, 'latin1');
    const streamFooter = Buffer.from('\nendstream', 'latin1');
    const contentId = addObj(Buffer.concat([streamHeader, compressed, streamFooter]));
    const pageObj = `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${PAGE_W.toFixed(2)} ${PAGE_H.toFixed(2)}] /Resources << /Font << /F1 ${f1Id} 0 R /F2 ${f2Id} 0 R /F3 ${f3Id} 0 R /F4 ${f4Id} 0 R >> >> /Contents ${contentId} 0 R >>`;
    pageIds.push(addObj(pageObj));
  }

  objects[catalogId - 1] = `<< /Type /Catalog /Pages ${pagesId} 0 R >>`;
  objects[pagesId - 1] = `<< /Type /Pages /Kids [${pageIds.map(id => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`;

  const chunks = [];
  let offset = 0;
  const pushBuf = (buf) => {
    chunks.push(buf);
    offset += buf.length;
  };

  pushBuf(Buffer.from('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n', 'binary'));
  const offsets = [0]; // object 0
  for (let i = 0; i < objects.length; i++) {
    offsets.push(offset);
    pushBuf(Buffer.from(`${i + 1} 0 obj\n`, 'latin1'));
    const body = objects[i];
    if (Buffer.isBuffer(body)) {
      pushBuf(body);
    } else {
      pushBuf(Buffer.from(body, 'latin1'));
    }
    pushBuf(Buffer.from('\nendobj\n', 'latin1'));
  }

  const xrefOffset = offset;
  let xref = `xref\n0 ${objects.length + 1}\n`;
  xref += '0000000000 65535 f \n';
  for (let i = 1; i < offsets.length; i++) {
    xref += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  xref += `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  pushBuf(Buffer.from(xref, 'latin1'));

  return Buffer.concat(chunks);
}

function generateAnalyticsPdf(reportData = {}) {
  const pages = [
    buildPage1(reportData),
    buildPage2(reportData),
    buildPage3(reportData),
    buildPage4(reportData)
  ];
  const buffer = assemblePdf(pages);
  return {
    buffer,
    pages: pages.length,
    sizeBytes: buffer.length
  };
}

module.exports = {
  generateAnalyticsPdf,
  pdfTextSafe,
  PAGE_W,
  PAGE_H
};
