(function() {
  'use strict';

  // 195 UN-recognized sovereign states (193 members + Vatican City + Palestine)
  // Format: [code, name, region]
  const WORLD_COUNTRIES = [
    ['AF','Afghanistan','Asia'],['AL','Albania','Europe'],['DZ','Algeria','Africa'],['AD','Andorra','Europe'],
    ['AO','Angola','Africa'],['AG','Antigua and Barbuda','Americas'],['AR','Argentina','Americas'],['AM','Armenia','Asia'],
    ['AU','Australia','Oceania'],['AT','Austria','Europe'],['AZ','Azerbaijan','Asia'],['BS','Bahamas','Americas'],
    ['BH','Bahrain','Asia'],['BD','Bangladesh','Asia'],['BB','Barbados','Americas'],['BY','Belarus','Europe'],
    ['BE','Belgium','Europe'],['BZ','Belize','Americas'],['BJ','Benin','Africa'],['BT','Bhutan','Asia'],
    ['BO','Bolivia','Americas'],['BA','Bosnia and Herzegovina','Europe'],['BW','Botswana','Africa'],['BR','Brazil','Americas'],
    ['BN','Brunei','Asia'],['BG','Bulgaria','Europe'],['BF','Burkina Faso','Africa'],['BI','Burundi','Africa'],
    ['CV','Cabo Verde','Africa'],['KH','Cambodia','Asia'],['CM','Cameroon','Africa'],['CA','Canada','Americas'],
    ['CF','Central African Republic','Africa'],['TD','Chad','Africa'],['CL','Chile','Americas'],['CN','China','Asia'],
    ['CO','Colombia','Americas'],['KM','Comoros','Africa'],['CG','Congo','Africa'],['CD','DR Congo','Africa'],
    ['CR','Costa Rica','Americas'],['CI','Cote d Ivoire','Africa'],['HR','Croatia','Europe'],['CU','Cuba','Americas'],
    ['CY','Cyprus','Asia'],['CZ','Czechia','Europe'],['DK','Denmark','Europe'],['DJ','Djibouti','Africa'],
    ['DM','Dominica','Americas'],['DO','Dominican Republic','Americas'],['EC','Ecuador','Americas'],['EG','Egypt','Africa'],
    ['SV','El Salvador','Americas'],['GQ','Equatorial Guinea','Africa'],['ER','Eritrea','Africa'],['EE','Estonia','Europe'],
    ['SZ','Eswatini','Africa'],['ET','Ethiopia','Africa'],['FJ','Fiji','Oceania'],['FI','Finland','Europe'],
    ['FR','France','Europe'],['GA','Gabon','Africa'],['GM','Gambia','Africa'],['GE','Georgia','Asia'],
    ['DE','Germany','Europe'],['GH','Ghana','Africa'],['GR','Greece','Europe'],['GD','Grenada','Americas'],
    ['GT','Guatemala','Americas'],['GN','Guinea','Africa'],['GW','Guinea-Bissau','Africa'],['GY','Guyana','Americas'],
    ['HT','Haiti','Americas'],['HN','Honduras','Americas'],['HU','Hungary','Europe'],['IS','Iceland','Europe'],
    ['IN','India','Asia'],['ID','Indonesia','Asia'],['IR','Iran','Asia'],['IQ','Iraq','Asia'],
    ['IE','Ireland','Europe'],['IL','Israel','Asia'],['IT','Italy','Europe'],['JM','Jamaica','Americas'],
    ['JP','Japan','Asia'],['JO','Jordan','Asia'],['KZ','Kazakhstan','Asia'],['KE','Kenya','Africa'],
    ['KI','Kiribati','Oceania'],['KW','Kuwait','Asia'],['KG','Kyrgyzstan','Asia'],['LA','Laos','Asia'],
    ['LV','Latvia','Europe'],['LB','Lebanon','Asia'],['LS','Lesotho','Africa'],['LR','Liberia','Africa'],
    ['LY','Libya','Africa'],['LI','Liechtenstein','Europe'],['LT','Lithuania','Europe'],['LU','Luxembourg','Europe'],
    ['MG','Madagascar','Africa'],['MW','Malawi','Africa'],['MY','Malaysia','Asia'],['MV','Maldives','Asia'],
    ['ML','Mali','Africa'],['MT','Malta','Europe'],['MH','Marshall Islands','Oceania'],['MR','Mauritania','Africa'],
    ['MU','Mauritius','Africa'],['MX','Mexico','Americas'],['FM','Micronesia','Oceania'],['MD','Moldova','Europe'],
    ['MC','Monaco','Europe'],['MN','Mongolia','Asia'],['ME','Montenegro','Europe'],['MA','Morocco','Africa'],
    ['MZ','Mozambique','Africa'],['MM','Myanmar','Asia'],['NA','Namibia','Africa'],['NR','Nauru','Oceania'],
    ['NP','Nepal','Asia'],['NL','Netherlands','Europe'],['NZ','New Zealand','Oceania'],['NI','Nicaragua','Americas'],
    ['NE','Niger','Africa'],['NG','Nigeria','Africa'],['KP','North Korea','Asia'],['MK','North Macedonia','Europe'],
    ['NO','Norway','Europe'],['OM','Oman','Asia'],['PK','Pakistan','Asia'],['PW','Palau','Oceania'],
    ['PS','Palestine','Asia'],['PA','Panama','Americas'],['PG','Papua New Guinea','Oceania'],['PY','Paraguay','Americas'],
    ['PE','Peru','Americas'],['PH','Philippines','Asia'],['PL','Poland','Europe'],['PT','Portugal','Europe'],
    ['QA','Qatar','Asia'],['RO','Romania','Europe'],['RU','Russia','Europe'],['RW','Rwanda','Africa'],
    ['KN','Saint Kitts and Nevis','Americas'],['LC','Saint Lucia','Americas'],['VC','Saint Vincent and the Grenadines','Americas'],
    ['WS','Samoa','Oceania'],['SM','San Marino','Europe'],['ST','Sao Tome and Principe','Africa'],['SA','Saudi Arabia','Asia'],
    ['SN','Senegal','Africa'],['RS','Serbia','Europe'],['SC','Seychelles','Africa'],['SL','Sierra Leone','Africa'],
    ['SG','Singapore','Asia'],['SK','Slovakia','Europe'],['SI','Slovenia','Europe'],['SB','Solomon Islands','Oceania'],
    ['SO','Somalia','Africa'],['ZA','South Africa','Africa'],['KR','South Korea','Asia'],['SS','South Sudan','Africa'],
    ['ES','Spain','Europe'],['LK','Sri Lanka','Asia'],['SD','Sudan','Africa'],['SR','Suriname','Americas'],
    ['SE','Sweden','Europe'],['CH','Switzerland','Europe'],['SY','Syria','Asia'],['TJ','Tajikistan','Asia'],
    ['TZ','Tanzania','Africa'],['TH','Thailand','Asia'],['TL','Timor-Leste','Asia'],['TG','Togo','Africa'],
    ['TO','Tonga','Oceania'],['TT','Trinidad and Tobago','Americas'],['TN','Tunisia','Africa'],['TR','Turkey','Asia'],
    ['TM','Turkmenistan','Asia'],['TV','Tuvalu','Oceania'],['UG','Uganda','Africa'],['UA','Ukraine','Europe'],
    ['AE','United Arab Emirates','Asia'],['GB','United Kingdom','Europe'],['US','United States','Americas'],['UY','Uruguay','Americas'],
    ['UZ','Uzbekistan','Asia'],['VU','Vanuatu','Oceania'],['VA','Vatican City','Europe'],['VE','Venezuela','Americas'],
    ['VN','Vietnam','Asia'],['YE','Yemen','Asia'],['ZM','Zambia','Africa'],['ZW','Zimbabwe','Africa']
  ];

  const NAME_ALIASES = {
    'usa': 'US', 'united states of america': 'US', 'uk': 'GB', 'great britain': 'GB',
    'england': 'GB', 'scotland': 'GB', 'wales': 'GB', 'uae': 'AE', 'russia': 'RU',
    'russian federation': 'RU', 'south korea': 'KR', 'korea, republic of': 'KR',
    'viet nam': 'VN', 'czech republic': 'CZ', 'turkiye': 'TR', 'turkey': 'TR',
    'ivory coast': 'CI', 'cote d\'ivoire': 'CI', 'palestinian territory': 'PS',
    'democratic republic of the congo': 'CD', 'congo-kinshasa': 'CD',
    'congo-brazzaville': 'CG', 'iran, islamic republic of': 'IR'
  };

  const st = {
    subTab: 'cities', // cities | countries | world | insights
    range: 'all',
    search: '',
    exclude: '',
    citySort: 'visits',
    countrySort: 'visits_desc',
    worldFilter: 'unvisited', // all | visited | unvisited
    regionFilter: 'all',
    data: null,
    excludeTimer: null,
    searchTimer: null,
    geoReqId: 0,
    shellBuilt: false
  };

  function cr() {
    return window.PixelCraftControlRoom || {};
  }

  function esc(str) {
    if (str === null || str === undefined) return '';
    return String(str).replace(/[&<>"']/g, m => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[m]));
  }

  function flagEmoji(code) {
    const cc = String(code || '').trim().toUpperCase();
    if (!/^[A-Z]{2}$/.test(cc)) return '🌐';
    return String.fromCodePoint(...[...cc].map(ch => 127397 + ch.charCodeAt(0)));
  }

  function fmtDur(sec) {
    const s = Math.max(0, Math.round(Number(sec) || 0));
    if (s < 60) return s + 's';
    const m = Math.floor(s / 60);
    if (m < 60) return `${m}m ${s % 60}s`;
    return `${Math.floor(m / 60)}h ${m % 60}m`;
  }

  function fmtAgo(dateVal) {
    if (!dateVal) return 'Never';
    const sec = Math.max(0, Math.floor((Date.now() - new Date(dateVal).getTime()) / 1000));
    if (sec < 60) return `${sec}s ago`;
    if (sec < 3600) return `${Math.floor(sec / 60)}m ago`;
    if (sec < 86400) return `${Math.floor(sec / 3600)}h ago`;
    return `${Math.floor(sec / 86400)}d ago`;
  }

  async function api(url) {
    if (cr().apiJson) return cr().apiJson(url);
    const r = await fetch(url);
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
    return d;
  }

  function matchWorldCode(countryObj) {
    if (!countryObj) return '';
    const cc = String(countryObj.countryCode || '').trim().toUpperCase();
    if (cc && WORLD_COUNTRIES.some(c => c[0] === cc)) return cc;
    const raw = String(countryObj.country || '').trim().toLowerCase();
    if (NAME_ALIASES[raw]) return NAME_ALIASES[raw];
    const hit = WORLD_COUNTRIES.find(c => c[1].toLowerCase() === raw);
    return hit ? hit[0] : '';
  }

  function computeWorldStats(countries) {
    const visitedByCode = new Map();
    for (const co of (countries || [])) {
      const code = matchWorldCode(co);
      if (code) visitedByCode.set(code, co);
    }
    const entries = WORLD_COUNTRIES.map(([code, name, region]) => {
      const hit = visitedByCode.get(code) || null;
      return { code, name, region, visited: !!hit, stats: hit };
    });
    const visitedCount = entries.filter(e => e.visited).length;
    const total = WORLD_COUNTRIES.length;
    return {
      total,
      visitedCount,
      unvisitedCount: total - visitedCount,
      coveragePct: total > 0 ? Math.round((visitedCount / total) * 1000) / 10 : 0,
      entries
    };
  }

  function animateBars(root) {
    if (!root) return;
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        root.querySelectorAll('.gr-bar-fill[data-w]').forEach(el => {
          el.style.width = `${Math.min(100, Math.max(0, Number(el.dataset.w) || 0))}%`;
        });
        root.querySelectorAll('.gr-ring-fg[data-pct]').forEach(el => {
          const pct = Math.min(100, Math.max(0, Number(el.dataset.pct) || 0));
          const r = 74;
          const circ = 2 * Math.PI * r;
          el.style.strokeDasharray = `${circ}`;
          el.style.strokeDashoffset = `${circ * (1 - pct / 100)}`;
        });
      });
    });
  }

  function renderHero(d, world) {
    const t = d.totals || {};
    const h = d.highlights || {};
    const topCity = h.topCity;
    const topCountry = h.topCountry;
    const leastCountry = h.leastCountry;
    const circ = 2 * Math.PI * 74;

    return `
      <div class="gr-hero">
        <div class="gr-ring-wrap">
          <svg class="gr-ring-svg" viewBox="0 0 176 176">
            <defs>
              <linearGradient id="grRingGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stop-color="#00f2fe"/>
                <stop offset="55%" stop-color="#38bdf8"/>
                <stop offset="100%" stop-color="#10b981"/>
              </linearGradient>
            </defs>
            <circle class="gr-ring-bg" cx="88" cy="88" r="74"></circle>
            <circle class="gr-ring-fg" cx="88" cy="88" r="74" data-pct="${world.coveragePct}" style="stroke-dasharray:${circ}; stroke-dashoffset:${circ};"></circle>
          </svg>
          <div class="gr-ring-center">
            <div class="gr-ring-pct">${world.coveragePct}%</div>
            <div class="gr-ring-sub">${world.visitedCount} / ${world.total} countries</div>
            <div style="font-size:10px; color:#f87171; margin-top:3px;">${world.unvisitedCount} not visited</div>
          </div>
        </div>

        <div class="gr-kpi-grid">
          <div class="gr-kpi" style="border-left-color:#fbbf24;">
            <div class="gr-kpi-label">🥇 #1 Top City</div>
            <div class="gr-kpi-val" style="color:#fbbf24;">${topCity ? esc(topCity.city) : '—'}</div>
            <div class="gr-kpi-sub">${topCity ? `${flagEmoji(topCity.countryCode)} ${topCity.totalVisits} visits • ${topCity.uniqueVisitors} unique` : 'No data yet'}</div>
          </div>
          <div class="gr-kpi" style="border-left-color:#10b981;">
            <div class="gr-kpi-label">🌍 #1 Top Country</div>
            <div class="gr-kpi-val" style="color:#34d399;">${topCountry ? `${flagEmoji(topCountry.countryCode)} ${esc(topCountry.country)}` : '—'}</div>
            <div class="gr-kpi-sub">${topCountry ? `${topCountry.totalVisits} visits • ${topCountry.cityCount} cities` : 'No data yet'}</div>
          </div>
          <div class="gr-kpi" style="border-left-color:#f87171;">
            <div class="gr-kpi-label">📉 Least Visited Country</div>
            <div class="gr-kpi-val" style="color:#fca5a5;">${leastCountry ? `${flagEmoji(leastCountry.countryCode)} ${esc(leastCountry.country)}` : '—'}</div>
            <div class="gr-kpi-sub">${leastCountry ? `${leastCountry.totalVisits} visit${leastCountry.totalVisits === 1 ? '' : 's'} (among visited)` : 'No data yet'}</div>
          </div>
          <div class="gr-kpi" style="border-left-color:#38bdf8;">
            <div class="gr-kpi-label">🏙️ Total Cities</div>
            <div class="gr-kpi-val">${t.totalCities || 0}</div>
            <div class="gr-kpi-sub">${t.totalVisits || 0} total visits • ${t.uniqueVisitors || 0} humans</div>
          </div>
          <div class="gr-kpi" style="border-left-color:#a78bfa;">
            <div class="gr-kpi-label">🔁 Repeat &amp; Returns</div>
            <div class="gr-kpi-val" style="color:#c4b5fd;">${t.returnRate || 0}%</div>
            <div class="gr-kpi-sub">${t.returnVisits || 0} return visits • avg scroll ${t.avgScrollDepth || 0}%</div>
          </div>
          <div class="gr-kpi" style="border-left-color:#f472b6;">
            <div class="gr-kpi-label">🗺️ World Left</div>
            <div class="gr-kpi-val" style="color:#f472b6;">${world.unvisitedCount}</div>
            <div class="gr-kpi-sub">${world.visitedCount} visited of ${world.total} UN countries</div>
          </div>
        </div>
      </div>`;
  }

  function renderCitiesTab(d) {
    const q = st.search.trim().toLowerCase();
    let list = [...(d.cities || [])];
    if (q) list = list.filter(c => c.city.toLowerCase().includes(q) || c.country.toLowerCase().includes(q));
    if (st.citySort === 'unique') list.sort((a, b) => b.uniqueVisitors - a.uniqueVisitors);
    else if (st.citySort === 'returns') list.sort((a, b) => b.returnVisits - a.returnVisits);
    else if (st.citySort === 'scroll') list.sort((a, b) => b.avgScrollDepth - a.avgScrollDepth);
    else list.sort((a, b) => b.totalVisits - a.totalVisits || b.uniqueVisitors - a.uniqueVisitors);

    const maxVisits = Math.max(1, ...list.map(c => c.totalVisits));
    const podium = list.slice(0, 3);
    const medals = ['🥇 #1', '🥈 #2', '🥉 #3'];

    const podiumHtml = podium.length
      ? `<div class="gr-podium">${podium.map((c, idx) => `
          <div class="gr-podium-card gr-podium-${idx + 1}" style="animation-delay:${idx * 0.08}s;">
            <div style="display:flex; justify-content:space-between; align-items:center;">
              <span class="mono" style="font-size:12px; font-weight:700; color:${idx === 0 ? '#fbbf24' : '#cbd5e1'};">${medals[idx]}</span>
              <span style="font-size:11px; color:#34d399;" class="mono">${c.sharePercent}% share</span>
            </div>
            <div style="font-size:19px; font-weight:800; color:#fff; margin-top:8px;">${flagEmoji(c.countryCode)} ${esc(c.city)}</div>
            <div style="font-size:12px; color:#94a3b8; margin-top:2px;">${esc(c.country)}</div>
            <div style="display:flex; gap:12px; flex-wrap:wrap; margin-top:10px; font-size:12px;" class="mono">
              <span style="color:#38bdf8;"><b>${c.totalVisits}</b> visits</span>
              <span style="color:#34d399;"><b>${c.uniqueVisitors}</b> unique</span>
              <span style="color:#c4b5fd;"><b>${c.returnVisits}</b> returns</span>
            </div>
            <div class="gr-bar-bg"><div class="gr-bar-fill ${idx === 0 ? 'gold' : ''}" data-w="${Math.round((c.totalVisits / maxVisits) * 100)}"></div></div>
          </div>`).join('')}</div>`
      : '';

    const rows = list.length
      ? list.map((c, i) => `
          <tr>
            <td class="mono" style="font-weight:700;">${i < 3 ? ['🥇','🥈','🥉'][i] : '#' + (i + 1)}</td>
            <td>
              <div style="font-weight:700; color:#fff;">${c.onlineNow > 0 ? '<span class="rv-online-dot"></span> ' : ''}${flagEmoji(c.countryCode)} ${esc(c.city)}</div>
              <div class="mono" style="font-size:10.5px; color:#94a3b8;">${esc(c.country)} • ${esc(c.topDevice)} • ${esc(c.topBrowser)}</div>
            </td>
            <td style="min-width:170px;">
              <div style="display:flex; justify-content:space-between; font-size:11.5px;" class="mono">
                <b style="color:#38bdf8;">${c.totalVisits} visits</b>
                <span style="color:#34d399;">${c.sharePercent}%</span>
              </div>
              <div class="gr-bar-bg"><div class="gr-bar-fill ${i === 0 ? 'gold' : ''}" data-w="${Math.round((c.totalVisits / maxVisits) * 100)}"></div></div>
            </td>
            <td class="mono">${c.uniqueVisitors}</td>
            <td class="mono" style="color:#c4b5fd;">${c.returnVisits}</td>
            <td class="mono" style="color:#fbbf24;">${c.avgScrollDepth}%</td>
            <td class="mono">${fmtDur(c.avgDurationSeconds)}</td>
            <td class="mono" style="font-size:11px; color:#94a3b8;">${fmtAgo(c.lastSeenAt)}</td>
          </tr>`).join('')
      : `<tr><td colspan="8" style="text-align:center; padding:26px; color:#94a3b8;">No cities match this filter yet.</td></tr>`;

    return `
      ${podiumHtml}
      <div class="panel">
        <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; margin-bottom:12px;">
          <div class="mono" style="font-size:12px; color:#00f2fe;">🏙️ FULL CITY RANKING (${list.length})</div>
          <select class="select" id="gr-city-sort">
            <option value="visits" ${st.citySort === 'visits' ? 'selected' : ''}>Sort: Most Visits</option>
            <option value="unique" ${st.citySort === 'unique' ? 'selected' : ''}>Sort: Most Unique</option>
            <option value="returns" ${st.citySort === 'returns' ? 'selected' : ''}>Sort: Most Returns</option>
            <option value="scroll" ${st.citySort === 'scroll' ? 'selected' : ''}>Sort: Highest Scroll %</option>
          </select>
        </div>
        <div class="table-wrap">
          <table class="mc-table">
            <thead><tr><th>Rank</th><th>City / Country</th><th>Visits &amp; Share</th><th>Unique</th><th>Returns</th><th>Avg Scroll</th><th>Avg Time</th><th>Last Seen</th></tr></thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
      </div>`;
  }

  function renderCountriesTab(d) {
    const q = st.search.trim().toLowerCase();
    let list = [...(d.countries || [])];
    if (q) list = list.filter(c => c.country.toLowerCase().includes(q) || (c.topCity || '').toLowerCase().includes(q));
    if (st.countrySort === 'visits_asc') list.sort((a, b) => a.totalVisits - b.totalVisits || a.uniqueVisitors - b.uniqueVisitors);
    else if (st.countrySort === 'returns') list.sort((a, b) => b.returnVisits - a.returnVisits);
    else if (st.countrySort === 'cities') list.sort((a, b) => b.cityCount - a.cityCount);
    else list.sort((a, b) => b.totalVisits - a.totalVisits || b.uniqueVisitors - a.uniqueVisitors);

    const maxVisits = Math.max(1, ...list.map(c => c.totalVisits));
    const rows = list.length
      ? list.map((c, i) => `
          <tr>
            <td class="mono" style="font-weight:700;">#${i + 1}</td>
            <td>
              <div style="font-weight:700; color:#fff;">${flagEmoji(c.countryCode)} ${esc(c.country)}</div>
              <div class="mono" style="font-size:10.5px; color:#94a3b8;">Top City: ${esc(c.topCity)} (${c.topCityVisits}) • ${c.cityCount} cities</div>
            </td>
            <td style="min-width:170px;">
              <div style="display:flex; justify-content:space-between; font-size:11.5px;" class="mono">
                <b style="color:#34d399;">${c.totalVisits} visits</b>
                <span style="color:#7dd3fc;">${c.sharePercent}%</span>
              </div>
              <div class="gr-bar-bg"><div class="gr-bar-fill ${st.countrySort === 'visits_asc' ? 'low' : ''}" data-w="${Math.round((c.totalVisits / maxVisits) * 100)}"></div></div>
            </td>
            <td class="mono">${c.uniqueVisitors}</td>
            <td class="mono" style="color:#c4b5fd;">${c.returnVisits}</td>
            <td class="mono">${c.cityCount}</td>
            <td class="mono" style="color:#fbbf24;">${c.avgScrollDepth}%</td>
            <td class="mono" style="font-size:11px; color:#94a3b8;">${fmtAgo(c.lastSeenAt)}</td>
          </tr>`).join('')
      : `<tr><td colspan="8" style="text-align:center; padding:26px; color:#94a3b8;">No visited countries match this filter.</td></tr>`;

    return `
      <div class="panel">
        <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; margin-bottom:12px;">
          <div class="mono" style="font-size:12px; color:#34d399;">🌍 COUNTRY RANKING (${list.length} visited)</div>
          <select class="select" id="gr-country-sort">
            <option value="visits_desc" ${st.countrySort === 'visits_desc' ? 'selected' : ''}>Most Visited First (High → Low)</option>
            <option value="visits_asc" ${st.countrySort === 'visits_asc' ? 'selected' : ''}>Least Visited First (Low → High)</option>
            <option value="returns" ${st.countrySort === 'returns' ? 'selected' : ''}>Most Returning Visits</option>
            <option value="cities" ${st.countrySort === 'cities' ? 'selected' : ''}>Most Cities Reached</option>
          </select>
        </div>
        <div class="table-wrap">
          <table class="mc-table">
            <thead><tr><th>#</th><th>Country &amp; Top City</th><th>Visits &amp; Share</th><th>Unique</th><th>Returns</th><th>Cities</th><th>Avg Scroll</th><th>Last Seen</th></tr></thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
      </div>`;
  }

  function renderWorldTab(world) {
    const q = st.search.trim().toLowerCase();
    let list = world.entries;
    if (st.worldFilter === 'visited') list = list.filter(e => e.visited);
    else if (st.worldFilter === 'unvisited') list = list.filter(e => !e.visited);
    if (st.regionFilter !== 'all') list = list.filter(e => e.region === st.regionFilter);
    if (q) list = list.filter(e => e.name.toLowerCase().includes(q) || e.region.toLowerCase().includes(q));

    return `
      <div class="panel">
        <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; margin-bottom:12px;">
          <div class="rv-chips" style="margin:0;">
            <button type="button" class="rv-chip ${st.worldFilter === 'unvisited' ? 'active' : ''}" data-grwf="unvisited">🚫 Not Visited (${world.unvisitedCount})</button>
            <button type="button" class="rv-chip ${st.worldFilter === 'visited' ? 'active' : ''}" data-grwf="visited">✅ Visited (${world.visitedCount})</button>
            <button type="button" class="rv-chip ${st.worldFilter === 'all' ? 'active' : ''}" data-grwf="all">🌐 All World (${world.total})</button>
          </div>
          <select class="select" id="gr-region">
            ${['all','Asia','Europe','Americas','Africa','Oceania'].map(r => `<option value="${r}" ${st.regionFilter === r ? 'selected' : ''}>${r === 'all' ? 'All Regions' : r}</option>`).join('')}
          </select>
        </div>
        <div class="gr-country-grid">
          ${list.map(e => `
            <div class="gr-country-pill ${e.visited ? 'visited' : 'unvisited'}">
              <span style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${flagEmoji(e.code)} ${esc(e.name)}</span>
              <span class="mono" style="font-size:10px; opacity:0.85;">${e.visited ? `${e.stats.totalVisits}` : esc(e.region.slice(0,2))}</span>
            </div>`).join('')}
        </div>
      </div>`;
  }

  function renderInsightsTab(d, world) {
    const h = d.highlights || {};
    const regions = ['Asia','Europe','Americas','Africa','Oceania'].map(r => {
      const total = world.entries.filter(e => e.region === r).length;
      const visited = world.entries.filter(e => e.region === r && e.visited).length;
      return { region: r, total, visited, pct: total ? Math.round((visited / total) * 100) : 0 };
    });

    return `
      <div class="gr-insight-grid">
        <div class="gr-insight-card" style="border-top:3px solid #fbbf24;">
          <div class="gr-kpi-label">🏆 Most Visited City</div>
          <div style="font-size:22px; font-weight:800; color:#fff; margin-top:6px;">${h.topCity ? `${flagEmoji(h.topCity.countryCode)} ${esc(h.topCity.city)}` : '—'}</div>
          <div style="font-size:12px; color:#cbd5e1; margin-top:6px;">${h.topCity ? `${h.topCity.totalVisits} total visits • ${h.topCity.uniqueVisitors} unique visitors • ${h.topCity.sharePercent}% share` : 'No data yet.'}</div>
        </div>
        <div class="gr-insight-card" style="border-top:3px solid #34d399;">
          <div class="gr-kpi-label">🔁 Most Returning City</div>
          <div style="font-size:22px; font-weight:800; color:#fff; margin-top:6px;">${h.topReturnCity ? `${flagEmoji(h.topReturnCity.countryCode)} ${esc(h.topReturnCity.city)}` : '—'}</div>
          <div style="font-size:12px; color:#cbd5e1; margin-top:6px;">${h.topReturnCity ? `${h.topReturnCity.returnVisits} repeat visits • ${h.topReturnCity.returningVisitors} returning users` : 'No data yet.'}</div>
        </div>
        <div class="gr-insight-card" style="border-top:3px solid #38bdf8;">
          <div class="gr-kpi-label">📏 Deepest Scroll City</div>
          <div style="font-size:22px; font-weight:800; color:#fff; margin-top:6px;">${h.deepestScrollCity ? `${flagEmoji(h.deepestScrollCity.countryCode)} ${esc(h.deepestScrollCity.city)}` : '—'}</div>
          <div style="font-size:12px; color:#cbd5e1; margin-top:6px;">${h.deepestScrollCity ? `Avg scroll ${h.deepestScrollCity.avgScrollDepth}% • Avg time ${fmtDur(h.deepestScrollCity.avgDurationSeconds)}` : 'No data yet.'}</div>
        </div>
        <div class="gr-insight-card" style="border-top:3px solid #f87171;">
          <div class="gr-kpi-label">📉 Least Visited Country</div>
          <div style="font-size:22px; font-weight:800; color:#fff; margin-top:6px;">${h.leastCountry ? `${flagEmoji(h.leastCountry.countryCode)} ${esc(h.leastCountry.country)}` : '—'}</div>
          <div style="font-size:12px; color:#cbd5e1; margin-top:6px;">${h.leastCountry ? `${h.leastCountry.totalVisits} total visit${h.leastCountry.totalVisits === 1 ? '' : 's'} • Top city: ${esc(h.leastCountry.topCity)}` : 'No data yet.'}</div>
        </div>
      </div>
      <div class="panel" style="margin-top:14px;">
        <div class="mono" style="font-size:12px; color:#00f2fe; margin-bottom:12px;">🌐 CONTINENT COVERAGE BREAKDOWN</div>
        ${regions.map(rg => `
          <div style="margin-bottom:12px;">
            <div style="display:flex; justify-content:space-between; font-size:12px;" class="mono">
              <span style="color:#fff;">${rg.region}</span>
              <span style="color:#34d399;">${rg.visited} / ${rg.total} countries (${rg.pct}%)</span>
            </div>
            <div class="gr-bar-bg"><div class="gr-bar-fill" data-w="${rg.pct}"></div></div>
          </div>`).join('')}
      </div>`;
  }

  function ensureShell(stage) {
    if (st.shellBuilt && document.getElementById('gr-body-slot') && document.getElementById('gr-search')) return;
    st.shellBuilt = true;
    stage.innerHTML = `
      <div class="panel" style="margin-bottom:14px;">
        <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:12px;">
          <div>
            <h2 style="margin:0; font-size:21px; color:#fff;">🌍 Global City &amp; Country Ranking Hub</h2>
            <div class="mono" style="font-size:11.5px; color:#94a3b8; margin-top:4px;">Live city rankings, top vs least countries &amp; 195 world country coverage tracker (bots excluded).</div>
          </div>
          <button type="button" class="btn" id="gr-refresh-btn">↻ Refresh</button>
        </div>
        <div class="rv-chips" style="margin-top:12px;">
          ${[['today','Today'],['yesterday','Yesterday'],['daybefore','2d Ago'],['7d','7 Days'],['30d','30 Days'],['all','All Time']]
            .map(([k, lbl]) => `<button type="button" class="rv-chip ${st.range === k ? 'active' : ''}" data-grrange="${k}">${lbl}</button>`).join('')}
        </div>
        <div class="rv-toolbar" style="margin-top:10px; margin-bottom:0;">
          <input type="search" class="input" id="gr-search" autocomplete="off" placeholder="🔍 Search city or country (e.g. London, Japan)..." value="${esc(st.search)}" style="flex:1; min-width:200px;">
          <input type="search" class="input" id="gr-exclude" autocomplete="off" placeholder="🚫 Except / Exclude (e.g. Nanded)" value="${esc(st.exclude)}" style="flex:1; min-width:190px; max-width:290px; border-color:rgba(248,113,113,0.4);">
        </div>
      </div>

      <div id="gr-warn-slot"></div>
      <div id="gr-hero-slot"></div>
      <div class="rv-subtabs" id="gr-tabs-slot"></div>
      <div id="gr-body-slot"><div class="panel"><div class="mono" style="color:#00f2fe;">Loading global city &amp; country rankings...</div></div></div>
    `;

    const refreshBtn = document.getElementById('gr-refresh-btn');
    if (refreshBtn) refreshBtn.onclick = () => fetchGeoData();
    stage.querySelectorAll('[data-grrange]').forEach(btn => {
      btn.onclick = () => {
        st.range = btn.dataset.grrange;
        stage.querySelectorAll('[data-grrange]').forEach(c => c.classList.toggle('active', c === btn));
        fetchGeoData();
      };
    });

    const searchInput = document.getElementById('gr-search');
    if (searchInput) {
      searchInput.oninput = (e) => {
        st.search = e.target.value;
        clearTimeout(st.searchTimer);
        st.searchTimer = setTimeout(() => paintBodyOnly(), 150);
      };
    }
    const exclInput = document.getElementById('gr-exclude');
    if (exclInput) {
      exclInput.oninput = (e) => {
        st.exclude = e.target.value;
        clearTimeout(st.excludeTimer);
        st.excludeTimer = setTimeout(() => fetchGeoData(), 300);
      };
    }
  }

  function paintBodyOnly() {
    const bodySlot = document.getElementById('gr-body-slot');
    if (!bodySlot) return;
    const d = st.data || { totals: {}, cities: [], countries: [], highlights: {} };
    const world = computeWorldStats(d.countries);

    let bodyHtml = '';
    if (st.subTab === 'cities') bodyHtml = renderCitiesTab(d);
    else if (st.subTab === 'countries') bodyHtml = renderCountriesTab(d);
    else if (st.subTab === 'world') bodyHtml = renderWorldTab(world);
    else bodyHtml = renderInsightsTab(d, world);

    bodySlot.innerHTML = bodyHtml;

    bodySlot.querySelectorAll('[data-grwf]').forEach(btn => {
      btn.onclick = () => { st.worldFilter = btn.dataset.grwf; paintBodyOnly(); };
    });
    const citySort = document.getElementById('gr-city-sort');
    if (citySort) citySort.onchange = (e) => { st.citySort = e.target.value; paintBodyOnly(); };
    const countrySort = document.getElementById('gr-country-sort');
    if (countrySort) countrySort.onchange = (e) => { st.countrySort = e.target.value; paintBodyOnly(); };
    const regionSel = document.getElementById('gr-region');
    if (regionSel) regionSel.onchange = (e) => { st.regionFilter = e.target.value; paintBodyOnly(); };

    animateBars(bodySlot);
  }

  function paint() {
    const stage = document.getElementById('mc-stage');
    if (!stage) return;
    ensureShell(stage);
    const d = st.data || { totals: {}, cities: [], countries: [], highlights: {} };
    const world = computeWorldStats(d.countries);

    const warnSlot = document.getElementById('gr-warn-slot');
    if (warnSlot) {
      warnSlot.innerHTML = d.dbOffline
        ? `<div class="panel" style="border-color:#f59e0b; color:#fbbf24; margin-bottom:14px; font-size:12.5px;">⚠️ MongoDB is disconnected locally. Live geo ranking populates on production Atlas.</div>`
        : d.errorMsg
          ? `<div class="panel" style="border-color:#ef4444; color:#fca5a5; margin-bottom:14px; font-size:12.5px;">⚠️ Geo API error: ${esc(d.errorMsg)}</div>`
          : '';
    }

    const heroSlot = document.getElementById('gr-hero-slot');
    if (heroSlot) {
      heroSlot.innerHTML = renderHero(d, world);
      animateBars(heroSlot);
    }

    const tabsSlot = document.getElementById('gr-tabs-slot');
    if (tabsSlot) {
      tabsSlot.innerHTML = `
        <button type="button" class="rv-subtab-btn ${st.subTab === 'cities' ? 'active' : ''}" data-grtab="cities">🏙️ City Ranking (${(d.cities || []).length})</button>
        <button type="button" class="rv-subtab-btn ${st.subTab === 'countries' ? 'active' : ''}" data-grtab="countries">🌍 Country Ranking (${(d.countries || []).length})</button>
        <button type="button" class="rv-subtab-btn ${st.subTab === 'world' ? 'active' : ''}" data-grtab="world">🗺️ World Coverage (${world.unvisitedCount} Left)</button>
        <button type="button" class="rv-subtab-btn ${st.subTab === 'insights' ? 'active' : ''}" data-grtab="insights">📊 Top vs Least Insights</button>
      `;
      tabsSlot.querySelectorAll('[data-grtab]').forEach(btn => {
        btn.onclick = () => {
          st.subTab = btn.dataset.grtab;
          tabsSlot.querySelectorAll('[data-grtab]').forEach(b => b.classList.toggle('active', b === btn));
          paintBodyOnly();
        };
      });
    }

    paintBodyOnly();
  }

  async function fetchGeoData() {
    const reqId = ++st.geoReqId;
    const bodySlot = document.getElementById('gr-body-slot');
    if (bodySlot && !st.data) {
      bodySlot.innerHTML = `<div class="panel"><div class="mono" style="color:#00f2fe;">Loading global city &amp; country rankings...</div></div>`;
    }
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), 15000) : null;
    try {
      const qs = new URLSearchParams({ range: st.range });
      if (st.exclude.trim()) qs.set('exclude', st.exclude.trim());
      const url = `/api/admin/visitors/geo/intelligence?${qs.toString()}`;
      const resData = cr().apiJson
        ? await cr().apiJson(url, ctrl ? { signal: ctrl.signal } : undefined)
        : await api(url);
      if (timer) clearTimeout(timer);
      if (reqId !== st.geoReqId) return;
      st.data = resData;
    } catch (e) {
      if (timer) clearTimeout(timer);
      if (reqId !== st.geoReqId) return;
      const msg = (e && e.name === 'AbortError') ? 'Request timed out (15s) — click Refresh' : ((e && e.message) || 'Failed to load geo ranking');
      st.data = { dbOffline: false, errorMsg: msg, totals: {}, cities: [], countries: [], highlights: {} };
    }
    paint();
  }

  async function renderView() {
    st.shellBuilt = false;
    const stage = document.getElementById('mc-stage');
    if (stage) ensureShell(stage);
    await fetchGeoData();
  }

  window.PixelCraftGeoRanking = { renderView };
})();
