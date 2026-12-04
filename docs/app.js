/* Huff-BR web application. Text comes from i18n.js (t), data from data/bootstrap.js. */

// Paper colours (ocean to ember), shared with the WRR figures.
const Q_COLORS = {
  1: '#24557F',
  2: '#45A29E',
  3: '#DA8A2E',
  4: '#A23B3B',
  none: '#A3B0BD',
};

// Original Huff (1967) curves at 5% steps, from the polynomial coefficients used for the paper figures
// (src/huff_curves_br/constants.py, clipped to 0-1 and made non-decreasing).
const HUFF_1967_TAU = Array.from({ length: 21 }, (_, i) => Math.round(i * 5) / 100);
const HUFF_1967 = {
  1: [0, 0.173, 0.315, 0.431, 0.524, 0.6, 0.661, 0.711, 0.752, 0.786, 0.815, 0.84, 0.862, 0.883, 0.902, 0.92, 0.938, 0.955, 0.971, 0.985, 1],
  2: [0, 0.048, 0.076, 0.107, 0.153, 0.22, 0.306, 0.404, 0.506, 0.603, 0.69, 0.762, 0.817, 0.856, 0.883, 0.903, 0.922, 0.943, 0.967, 0.988, 1],
  3: [0, 0.02, 0.057, 0.096, 0.129, 0.158, 0.184, 0.216, 0.259, 0.316, 0.39, 0.478, 0.576, 0.676, 0.769, 0.846, 0.9, 0.93, 0.941, 0.953, 1],
  4: [0, 0.029, 0.051, 0.073, 0.099, 0.128, 0.16, 0.193, 0.224, 0.254, 0.283, 0.312, 0.346, 0.389, 0.444, 0.517, 0.607, 0.713, 0.826, 0.93, 1],
};

const INK = '#13283D';
const MUTED = '#586B7E';
const GRID = 'rgba(19, 40, 61, 0.08)';

const state = {
  manifest: null,
  analytics: null,
  stations: [],
  filtered: [],
  selected: null,
  selectedCurves: null,
  activeStormQuartile: null,
  markers: null,
  markerByStation: {},
  charts: {},
  curveCache: {},
  view: 'atlasView',
};

if (window.Chart) {
  Chart.defaults.font.family = '"DM Sans", system-ui, sans-serif';
  Chart.defaults.font.size = 11.5;
  Chart.defaults.color = MUTED;
  Chart.defaults.plugins.tooltip.backgroundColor = '#16324F';
  Chart.defaults.plugins.tooltip.titleFont = { weight: '700' };
  Chart.defaults.plugins.tooltip.padding = 9;
  Chart.defaults.plugins.tooltip.cornerRadius = 8;
  Chart.defaults.plugins.tooltip.boxPadding = 4;
  Chart.defaults.animation.duration = 520;
}


// Draws the value of each bar at its end, for charts that set options.plugins.valueLabels.format.
const valueLabelsPlugin = {
  id: 'valueLabels',
  afterDatasetsDraw(chart, args, opts) {
    if (!opts || typeof opts.format !== 'function') return;
    const { ctx } = chart;
    const horizontal = chart.options.indexAxis === 'y';
    ctx.save();
    ctx.font = '600 11px "DM Sans", system-ui, sans-serif';
    ctx.fillStyle = '#13283D';
    chart.data.datasets.forEach((dataset, di) => {
      const meta = chart.getDatasetMeta(di);
      if (meta.hidden || meta.type !== 'bar') return;
      meta.data.forEach((bar, i) => {
        const label = opts.format(dataset.data[i], i);
        if (!label) return;
        if (horizontal) {
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.fillText(label, bar.x + 6, bar.y);
        } else {
          ctx.textAlign = 'center';
          ctx.textBaseline = 'bottom';
          ctx.fillText(label, bar.x, bar.y - 4);
        }
      });
    });
    ctx.restore();
  },
};

// Marks the peak bar of the design hyetograph with its intensity.
const peakLabelPlugin = {
  id: 'peakLabel',
  afterDatasetsDraw(chart, args, opts) {
    if (!opts || !opts.text) return;
    const meta = chart.getDatasetMeta(0);
    const bar = meta && meta.data && meta.data[opts.index];
    if (!bar) return;
    const { ctx } = chart;
    ctx.save();
    ctx.font = '700 11px "DM Sans", system-ui, sans-serif';
    const w = ctx.measureText(opts.text).width + 12;
    let x = bar.x + 8;
    if (x + w > chart.chartArea.right) x = bar.x - 8 - w;
    const y = Math.max(chart.chartArea.top + 2, bar.y - 4);
    ctx.fillStyle = 'rgba(251, 252, 253, 0.95)';
    ctx.strokeStyle = '#BCC8D4';
    ctx.lineWidth = 1;
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(x, y, w, 20, 6); else ctx.rect(x, y, w, 20);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#13283D';
    ctx.textBaseline = 'middle';
    ctx.fillText(opts.text, x + 6, y + 10.5);
    ctx.restore();
  },
};
if (window.Chart) Chart.register(valueLabelsPlugin, peakLabelPlugin);

const map = L.map('map', {
  preferCanvas: true,
  zoomControl: true,
  zoomSnap: 0.5,
}).setView([-14.5, -52.5], 4);

// Carto basemaps now need an API key; both layers below are free and keyless.
const basemaps = {
  'Light gray': L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}', {
    attribution: 'Tiles &copy; Esri &mdash; Esri, DeLorme, NAVTEQ',
    maxZoom: 16,
  }),
  OpenStreetMap: L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    maxZoom: 19,
  }),
};
basemaps['Light gray'].addTo(map);
L.control.layers(basemaps, null, { position: 'bottomleft' }).addTo(map);

function byId(id) {
  return document.getElementById(id);
}

function setText(id, value) {
  const node = byId(id);
  if (node) node.textContent = value;
}

function locale() {
  return (window.HuffI18n && window.HuffI18n.locale) || undefined;
}

function numberValue(value) {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function fmt(value, digits = 0) {
  const number = numberValue(value);
  if (number === null) return '-';
  return number.toLocaleString(locale(), { maximumFractionDigits: digits, minimumFractionDigits: 0 });
}

function fmtFixed(value, digits = 2) {
  const number = numberValue(value);
  if (number === null) return '-';
  return number.toLocaleString(locale(), { maximumFractionDigits: digits, minimumFractionDigits: digits });
}

function fmtPercentFraction(value, digits = 0) {
  const number = numberValue(value);
  if (number === null) return '-';
  return `${fmt(number * 100, digits)}%`;
}

function fmtPercentValue(value, digits = 0) {
  const number = numberValue(value);
  if (number === null) return '-';
  return `${fmt(number, digits)}%`;
}

function quartileLabel(value) {
  const q = numberValue(value);
  return q ? `Q${q}` : '-';
}

function qColor(value) {
  const q = numberValue(value);
  return Q_COLORS[q] || Q_COLORS.none;
}

function qBadge(value) {
  const q = numberValue(value);
  return `<span class="q-badge" style="background:${qColor(q)}">${q ? `Q${q}` : '–'}</span>`;
}

function statusLabel(status) {
  if (!status) return '-';
  const key = `status_${status}`;
  const text = t(key);
  return text === key ? String(status).replace(/_/g, ' ') : text;
}

function reasonLabel(reason) {
  if (!reason) return '-';
  return String(reason).split(',').map((part) => {
    const key = `reason_${part.trim()}`;
    const text = t(key);
    return text === key ? part.replace(/_/g, ' ') : text;
  }).join('; ');
}

function stationPlace(station) {
  return [station.municipality_name, station.state_abbrev, station.biome_name].filter(Boolean).join(' · ') || '-';
}

function stationSearchText(station) {
  return [
    station.station_id,
    station.municipality_name,
    station.state_abbrev,
    station.state_name,
    station.region_name,
    station.biome_name,
    station.network,
    station.status,
  ].filter(Boolean).join(' ').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
}

function markerRadius(station) {
  if (station.status !== 'ok') return 2.6;
  const events = numberValue(station.n_events) || 0;
  return Math.max(3.5, Math.min(12, 3 + Math.sqrt(events) / 6.5));
}

function hexAlpha(hex, alpha) {
  const h = hex.replace('#', '');
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function destroyChart(id) {
  if (state.charts[id]) {
    state.charts[id].destroy();
    delete state.charts[id];
  }
}

function makeChart(id, config) {
  destroyChart(id);
  const node = byId(id);
  if (!node) return null;
  state.charts[id] = new Chart(node, config);
  return state.charts[id];
}

function axisTitle(text) {
  return { display: true, text, color: MUTED, font: { weight: '600', size: 11.5 } };
}

function baseChartOptions(extra = {}) {
  return Object.assign({
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: { labels: { color: INK, boxWidth: 12, boxHeight: 12, usePointStyle: true, pointStyle: 'rectRounded' } },
      tooltip: { intersect: false, mode: 'nearest' },
    },
    scales: {
      x: { ticks: { color: MUTED, maxTicksLimit: 8 }, grid: { color: GRID }, border: { color: '#BCC8D4' } },
      y: { ticks: { color: MUTED }, grid: { color: GRID }, border: { color: '#BCC8D4' } },
    },
  }, extra);
}

function populateFilters() {
  const statusFilter = byId('statusFilter');
  const stateFilter = byId('stateFilter');
  const biomeFilter = byId('biomeFilter');
  [statusFilter, stateFilter, biomeFilter].forEach((select) => {
    while (select.options.length > 1) select.remove(1);
  });

  const statuses = Array.from(new Set(state.stations.map((s) => s.status).filter(Boolean))).sort((a, b) => (a === 'ok' ? -1 : b === 'ok' ? 1 : a.localeCompare(b)));
  statuses.forEach((status) => statusFilter.add(new Option(statusLabel(status), status)));

  const states = Array.from(new Set(state.stations.map((s) => s.state_abbrev).filter(Boolean))).sort();
  states.forEach((uf) => stateFilter.add(new Option(uf, uf)));

  const biomes = Array.from(new Set(state.stations.map((s) => s.biome_name).filter(Boolean))).sort((a, b) => a.localeCompare(b, 'pt'));
  biomes.forEach((biome) => biomeFilter.add(new Option(biome, biome)));
}

function renderGlobalStats() {
  const totals = state.analytics.totals || {};
  setText('totalStations', fmt(totals.stations));
  setText('okStations', fmt(totals.ok_stations));
  setText('totalEvents', fmt(totals.events));
  setText('dsTotal', fmt(totals.stations));
  setText('dsOk', fmt(totals.ok_stations));
  setText('dsEvents', fmt(totals.events));
  setText('medianYears', fmtFixed(totals.median_years_span, 1));
  setText('medianKge', fmtFixed(totals.median_kge_mean, 3));
  setText('medianMissing', fmtPercentFraction(totals.median_missing_fraction, 1));
  setText('assetStamp', state.manifest.generated_at ? state.manifest.generated_at.slice(0, 10) : '-');
}

function renderLegend() {
  const legend = byId('legendItems');
  const rows = [1, 2, 3, 4].map((q) => `
    <div class="legend-item"><span class="legend-swatch" style="background:${Q_COLORS[q]}"></span><strong>Q${q}</strong><span>${t(`qDesc${q}`)}</span></div>`).join('');
  // marker radius follows markerRadius(): 3 + sqrt(n) / 6.5
  const size = (n) => Math.max(3.5, Math.min(12, 3 + Math.sqrt(n) / 6.5)) * 2;
  legend.innerHTML = `
    <p class="legend-note">${t('legendNote')}</p>
    ${rows}
    <div class="legend-item"><span class="legend-swatch" style="background:${Q_COLORS.none};width:7px;height:7px;margin:0 2px"></span><strong>–</strong><span>${t('noClass')}</span></div>
    <div class="size-legend"><span>${t('sizeTitle')}</span>
      ${[100, 1000, 2500].map((n) => `<span><i style="width:${size(n)}px;height:${size(n)}px"></i>${fmt(n)}</span>`).join('')}
    </div>`;
}

function stationPassesFilters(station) {
  const query = byId('stationSearch').value.trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  const status = byId('statusFilter').value;
  const quartile = byId('quartileFilter').value;
  const stateFilter = byId('stateFilter').value;
  const biome = byId('biomeFilter').value;
  const minEvents = numberValue(byId('minEventsFilter').value) || 0;
  const minYears = numberValue(byId('minYearsFilter').value) || 0;

  if (query && stationSearchText(station).indexOf(query) < 0) return false;
  if (status !== 'all' && station.status !== status) return false;
  if (quartile !== 'all' && String(station.dominant_quartile || '') !== quartile) return false;
  if (stateFilter !== 'all' && station.state_abbrev !== stateFilter) return false;
  if (biome !== 'all' && station.biome_name !== biome) return false;
  if ((numberValue(station.n_events) || 0) < minEvents) return false;
  if ((numberValue(station.years_span) || 0) < minYears) return false;
  return true;
}

function applyFilters() {
  state.filtered = state.stations.filter(stationPassesFilters);
  renderStationList();
  renderMarkers();
  setText('visibleCount', t('shown', { n: fmt(state.filtered.length) }));
}

function sortedFiltered() {
  return state.filtered.slice().sort((a, b) => {
    const aOk = a.status === 'ok' ? 1 : 0;
    const bOk = b.status === 'ok' ? 1 : 0;
    if (aOk !== bOk) return bOk - aOk;
    return (numberValue(b.n_events) || 0) - (numberValue(a.n_events) || 0);
  });
}

function renderStationList() {
  const list = byId('stationList');
  list.innerHTML = '';
  const sorted = sortedFiltered();
  const frag = document.createDocumentFragment();

  sorted.slice(0, 320).forEach((station, index) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.setAttribute('role', 'listitem');
    button.className = `station-item ${state.selected && state.selected.station_id === station.station_id ? 'active' : ''}`;
    button.style.setProperty('--item-color', qColor(station.dominant_quartile));
    if (index < 24) button.style.animationDelay = `${index * 18}ms`;
    else button.style.animation = 'none';
    const meta = station.status === 'ok'
      ? `<span class="pill">${fmt(station.n_events)} ${t('events')}</span><span class="pill">${fmtFixed(station.years_span, 1)} ${t('yr')}</span><span class="pill">${station.network || 'ANA'}</span>`
      : `<span class="pill">${statusLabel(station.status)}</span>`;
    button.innerHTML = `
      <strong>${t('gauge')} ${station.station_id}</strong>
      ${qBadge(station.dominant_quartile)}
      <span class="si-place">${stationPlace(station)}</span>
      <span class="si-meta">${meta}</span>`;
    button.addEventListener('click', () => selectStation(station.station_id, true));
    frag.appendChild(button);
  });

  if (sorted.length > 320) {
    const note = document.createElement('div');
    note.className = 'empty-state';
    note.textContent = t('showingOf', { n: fmt(320), total: fmt(sorted.length) });
    frag.appendChild(note);
  }
  if (!sorted.length) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.textContent = t('noMatch');
    frag.appendChild(empty);
  }
  list.appendChild(frag);
}

function markerTooltip(station) {
  const cls = station.status === 'ok'
    ? `${quartileLabel(station.dominant_quartile)} · ${fmt(station.n_events)} ${t('events')}`
    : statusLabel(station.status);
  return `<b>${t('gauge')} ${station.station_id}</b><br>${stationPlace(station)}<br>${cls}`;
}

function renderMarkers() {
  if (!state.markers) {
    state.markers = L.layerGroup().addTo(map);
  }
  state.markers.clearLayers();
  state.markerByStation = {};

  // gauges without curves first, so the coloured gauges sit on top
  const ordered = state.filtered.slice().sort((a, b) => (a.status === 'ok') - (b.status === 'ok'));
  ordered.forEach((station) => {
    const lat = numberValue(station.lat);
    const lon = numberValue(station.lon);
    if (lat === null || lon === null) return;
    const ok = station.status === 'ok';
    const marker = L.circleMarker([lat, lon], {
      radius: markerRadius(station),
      color: ok ? '#FFFFFF' : '#8C9AAA',
      weight: ok ? 0.9 : 0.4,
      opacity: ok ? 0.95 : 0.6,
      fillColor: qColor(station.dominant_quartile),
      fillOpacity: ok ? 0.88 : 0.35,
    });
    marker.bindTooltip(markerTooltip(station), { direction: 'top', offset: [0, -4] });
    marker.on('click', () => selectStation(station.station_id, false));
    marker.addTo(state.markers);
    state.markerByStation[station.station_id] = marker;
  });
  highlightSelectedMarker();
}

function highlightSelectedMarker() {
  if (state.highlight) {
    map.removeLayer(state.highlight);
    state.highlight = null;
  }
  const station = state.selected;
  if (!station) return;
  const lat = numberValue(station.lat);
  const lon = numberValue(station.lon);
  if (lat === null || lon === null) return;
  state.highlight = L.circleMarker([lat, lon], {
    radius: markerRadius(station) + 6,
    color: '#D2593A',
    weight: 3,
    fill: false,
    interactive: false,
  }).addTo(map);
}

function fitFiltered() {
  const latLngs = state.filtered
    .map((station) => [numberValue(station.lat), numberValue(station.lon)])
    .filter(([lat, lon]) => lat !== null && lon !== null);
  if (!latLngs.length) return;
  map.fitBounds(latLngs, { padding: [28, 28], maxZoom: 9 });
}

function meanMae(station) {
  const maes = [1, 2, 3, 4].map((q) => (station.quartiles?.[String(q)] || {}).mae).filter((v) => v != null);
  return maes.length ? maes.reduce((a, b) => a + b, 0) / maes.length : null;
}

function renderSelectedCard(station) {
  setText('selectedStatus', statusLabel(station.status));
  setText('selectedTitle', `${t('gauge')} ${station.station_id}`);
  setText('selectedSubtitle', stationPlace(station));
  setText('selectedQuartile', quartileLabel(station.dominant_quartile));
  setText('selectedEvents', fmt(station.n_events));
  setText('selectedKge', fmtFixed(meanMae(station), 3));
  const card = byId('selectedCard');
  card.classList.remove('flash');
  void card.offsetWidth;
  card.classList.add('flash');
}

function metadataItems(station, english = false) {
  const L_ = (key) => (english && window.HuffI18n ? window.HuffI18n.tEn(key) : t(key));
  const sLabel = (s) => (english && window.HuffI18n ? (window.HuffI18n.tEn(`status_${s}`) || s) : statusLabel(s));
  const rLabel = (r) => {
    if (!r) return '-';
    return english && window.HuffI18n
      ? String(r).split(',').map((p) => window.HuffI18n.tEn(`reason_${p.trim()}`)).join('; ')
      : reasonLabel(r);
  };
  return [
    [L_('mId'), station.station_id],
    [L_('mNetwork'), station.network || 'ANA'],
    [L_('mMunicipality'), station.municipality_name],
    [L_('mState'), station.state_name || station.state_abbrev],
    [L_('mRegion'), station.region_name],
    [L_('mBiome'), station.biome_name],
    [L_('mStatus'), sLabel(station.status)],
    [L_('mReason'), station.status_reason ? rLabel(station.status_reason) : '-'],
    [L_('mSpan'), `${(station.first_timestamp || '-').slice(0, 10)} ${L_('to')} ${(station.last_timestamp || '-').slice(0, 10)}`],
    [L_('mYears'), fmtFixed(station.years_span, 2)],
    [L_('mObs'), fmt(station.n_observations)],
    [L_('mMissing'), fmtPercentFraction(station.missing_fraction, 1)],
    [L_('mStep'), `${fmt(station.dt_min)} min`],
    [L_('mMedVol'), `${fmtFixed(station.event_volume_median_mm, 1)} mm`],
    [L_('mP90Dur'), `${fmtFixed(station.event_duration_p90_h, 1)} h`],
    [L_('mP95Int'), `${fmtFixed(station.event_peak_intensity_p95_mm_h, 1)} mm/h`],
  ];
}

function renderMetadata(station) {
  const grid = byId('metadataGrid');
  grid.innerHTML = '';
  metadataItems(station).forEach(([label, value]) => {
    const item = document.createElement('div');
    item.innerHTML = `<dt>${label}</dt><dd title="${value || '-'}">${value || '-'}</dd>`;
    grid.appendChild(item);
  });
}

function renderQuartileTable(station) {
  const body = byId('quartileTable');
  body.innerHTML = '';
  for (let q = 1; q <= 4; q += 1) {
    const rec = station.quartiles[String(q)] || {};
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td><span class="q-cell"><span class="legend-swatch" style="background:${Q_COLORS[q]}"></span>Q${q}</span></td>
      <td>${fmt(rec.n_events)} <small>(${fmtPercentValue(rec.percent_events, 1)})</small></td>
      <td>${fmtFixed(rec.avg_volume_mm, 1)} mm</td>
      <td>${fmtFixed(rec.avg_duration_h, 1)} h</td>
      <td>${fmtFixed(rec.max_intensity_mm_h, 1)} mm/h</td>
      <td>${fmtFixed(rec.mae, 3)}</td>`;
    body.appendChild(tr);
  }
}

function renderCoefficientTable(station) {
  const body = byId('coefficientTable');
  body.innerHTML = '';
  for (let q = 1; q <= 4; q += 1) {
    const rec = station.quartiles[String(q)] || {};
    const coeffs = rec.coefficients || [];
    const tr = document.createElement('tr');
    tr.innerHTML = `<td><span class="q-cell"><span class="legend-swatch" style="background:${Q_COLORS[q]}"></span>Q${q}</span></td>${coeffs.map((v) => `<td>${fmtFixed(v, 5)}</td>`).join('')}`;
    body.appendChild(tr);
  }
}

// One 100% bar of the four classes, labelled inside when the segment is wide enough.
function classBarHtml(shares) {
  return shares.map((s, i) => `<div class="class-seg" style="background:${Q_COLORS[i + 1]}" data-w="${(s * 100).toFixed(2)}" title="Q${i + 1} · ${fmt(s * 100, 1)}%">${s >= 0.1 ? `${fmt(s * 100, 0)}%` : ''}</div>`).join('');
}

function brazilShares() {
  const e = (state.analytics && state.analytics.event_quartile_counts) || {};
  const counts = [1, 2, 3, 4].map((q) => numberValue(e[String(q)]) || 0);
  const total = counts.reduce((a, b) => a + b, 0);
  return total ? counts.map((c) => c / total) : [0, 0, 0, 0];
}

function renderEventBreakdown(station) {
  const counts = [1, 2, 3, 4].map((q) => numberValue((station.quartiles[String(q)] || {}).n_events) || 0);
  const total = counts.reduce((acc, value) => acc + value, 0);
  setText('quartileSummary', `${fmt(total)} ${t('events')}`);
  const bar = byId('classBar');
  const ref = byId('classBarBrazil');
  const legend = byId('classLegend');
  const national = brazilShares();
  ref.innerHTML = classBarHtml(national);
  if (!total) {
    bar.innerHTML = '';
    legend.innerHTML = '';
  } else {
    const shares = counts.map((c) => c / total);
    bar.innerHTML = classBarHtml(shares);
    legend.innerHTML = shares.map((s, i) => {
      const diff = (s - national[i]) * 100;
      const sign = diff > 0 ? '+' : diff < 0 ? '−' : '±';
      return `<div style="border-left-color:${Q_COLORS[i + 1]}"><b>Q${i + 1} · ${fmt(s * 100, 1)}%</b><small>${sign}${fmt(Math.abs(diff), 1)} pp · ${t('brazilAll')} ${fmt(national[i] * 100, 1)}%</small></div>`;
    }).join('');
  }
  requestAnimationFrame(() => requestAnimationFrame(() => {
    document.querySelectorAll('#classBar .class-seg, #classBarBrazil .class-seg').forEach((seg) => { seg.style.width = `${seg.dataset.w}%`; });
  }));
}

function renderKpis(station) {
  const q = numberValue(station.dominant_quartile);
  byId('kpiClass').innerHTML = q ? `<span class="legend-swatch" style="background:${qColor(q)}"></span>Q${q}` : '–';
  setText('kpiEvents', fmt(station.n_events));
  setText('kpiYears', fmtFixed(station.years_span, 1));
  setText('kpiStep', station.dt_min ? `${fmt(station.dt_min)} min` : '-');
  const sentence = byId('dominantSentence');
  if (q && station.status === 'ok') {
    sentence.innerHTML = t('dominantSentence', { q: `<b>Q${q}</b>`, nth: t(`ord${q}`) });
  } else {
    sentence.textContent = t('noDominant', { reason: station.status_reason ? reasonLabel(station.status_reason) : statusLabel(station.status) });
  }
}

async function fetchCurves(station) {
  state.selectedCurves = null;
  if (!station.curve_path) return null;
  if (state.curveCache[station.station_id]) return state.curveCache[station.station_id];
  if (window.HUFF_BOOTSTRAP && window.HUFF_BOOTSTRAP.curves && window.HUFF_BOOTSTRAP.curves[station.station_id]) {
    const embeddedCurves = window.HUFF_BOOTSTRAP.curves[station.station_id];
    state.curveCache[station.station_id] = embeddedCurves;
    return embeddedCurves;
  }
  const response = await fetch(station.curve_path);
  if (!response.ok) throw new Error(`Could not load ${station.curve_path}`);
  const curves = await response.json();
  state.curveCache[station.station_id] = curves;
  return curves;
}


function curvePanelDatasets(curves, q) {
  const rec = curves && curves.quartiles[String(q)];
  const datasets = [];
  if (rec && rec.p10 && rec.p90) {
    datasets.push({ label: '__p10', data: rec.tau.map((x, i) => ({ x, y: rec.p10[i] })), borderWidth: 0, pointRadius: 0, fill: false, spanGaps: true, order: 5 });
    datasets.push({ label: t('curveBand', { q }), data: rec.tau.map((x, i) => ({ x, y: rec.p90[i] })), borderWidth: 0, pointRadius: 0, backgroundColor: hexAlpha(Q_COLORS[q], 0.17), fill: '-1', spanGaps: true, order: 5 });
  }
  datasets.push({ label: t('curveUniform'), data: [{ x: 0, y: 0 }, { x: 1, y: 1 }], borderColor: '#A9B6C3', borderDash: [2, 3], borderWidth: 1, pointRadius: 0, order: 6 });
  datasets.push({ label: t('curveRef', { q }), data: HUFF_1967_TAU.map((x, i) => ({ x, y: HUFF_1967[q][i] })), borderColor: INK, borderDash: [5, 3], borderWidth: 1.3, pointRadius: 0, tension: 0.25, order: 2 });
  if (rec && rec.tau && rec.median) {
    datasets.push({ label: t('curveMedian', { q }), data: rec.tau.map((x, i) => ({ x, y: rec.median[i] })), borderColor: Q_COLORS[q], borderWidth: 2.4, pointRadius: 0, pointHoverRadius: 3.5, pointHoverBackgroundColor: Q_COLORS[q], tension: 0.25, spanGaps: true, order: 1 });
  }
  return datasets;
}

function renderCurvePanels(curves) {
  const station = state.selected;
  const active = Number(state.activeStormQuartile || (station && station.dominant_quartile) || 1);
  setText('curveStatus', curves ? '' : t('noCurve'));
  const total = station ? [1, 2, 3, 4].reduce((acc, q) => acc + (numberValue((station.quartiles[String(q)] || {}).n_events) || 0), 0) : 0;
  [1, 2, 3, 4].forEach((q) => {
    const rec = station && station.quartiles[String(q)] ? station.quartiles[String(q)] : {};
    const n = numberValue(rec.n_events) || 0;
    setText(`cpShare${q}`, total ? t('panelShare', { p: `${fmt((n / total) * 100, 1)}%` }) : '-');
    setText(`cpMae${q}`, rec.mae != null ? t('panelMae', { v: fmtFixed(rec.mae, 3) }) : '');
    const panel = document.querySelector(`.curve-panel[data-q="${q}"]`);
    if (panel) {
      panel.classList.toggle('active', q === active);
      panel.style.setProperty('--panel-color', Q_COLORS[q]);
      panel.setAttribute('aria-pressed', q === active ? 'true' : 'false');
    }
    const left = q === 1 || q === 3;
    const bottom = q === 3 || q === 4;
    makeChart(`curvePanel${q}`, {
      type: 'line',
      data: { datasets: curves ? curvePanelDatasets(curves, q) : [] },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        parsing: false,
        animation: { duration: 600, easing: 'easeOutCubic' },
        interaction: { intersect: false, mode: 'nearest', axis: 'x' },
        layout: { padding: { top: 4, right: 6 } },
        plugins: {
          legend: { display: false },
          tooltip: {
            filter: (item) => item.dataset.label !== '__p10',
            callbacks: {
              title: (items) => (items.length ? `t / T = ${fmtFixed(items[0].parsed.x, 2)}` : ''),
              label: (ctx) => `${ctx.dataset.label}: ${fmtFixed(ctx.parsed.y, 2)}`,
            },
          },
        },
        scales: {
          x: {
            type: 'linear', min: 0, max: 1,
            title: { display: bottom, text: t('axNormTime'), color: MUTED, font: { size: 11, weight: '600' }, padding: 2 },
            ticks: { display: bottom, color: MUTED, stepSize: 0.5, font: { size: 10.5 }, callback: (v) => fmt(v, 1) },
            grid: { color: GRID }, border: { color: '#BCC8D4' },
          },
          y: {
            min: 0, max: 1,
            title: { display: left, text: t('axCumFrac'), color: MUTED, font: { size: 11, weight: '600' }, padding: 2 },
            ticks: { display: left, color: MUTED, stepSize: 0.5, font: { size: 10.5 }, callback: (v) => fmt(v, 1) },
            grid: { color: GRID }, border: { color: '#BCC8D4' },
          },
        },
      },
    });
  });
}

// the single-chart name used elsewhere now draws the four panels
function renderCurveChart(curves) {
  renderCurvePanels(curves);
}

function availableQuartiles(curves) {
  if (!curves) return [];
  return [1, 2, 3, 4].filter((q) => {
    const rec = curves.quartiles[String(q)];
    return rec && rec.median && rec.median.some((value) => numberValue(value) !== null);
  });
}

function setDefaultStormQuartile(station, curves) {
  const available = availableQuartiles(curves);
  const dominant = Number(station.dominant_quartile);
  if (available.indexOf(dominant) >= 0) {
    state.activeStormQuartile = dominant;
  } else {
    state.activeStormQuartile = available[0] || dominant || 1;
  }
}

function renderStormQuartileButtons(curves) {
  const wrap = byId('stormQuartileButtons');
  wrap.innerHTML = '';
  const available = availableQuartiles(curves);
  for (let q = 1; q <= 4; q += 1) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = `Q${q}`;
    button.disabled = available.indexOf(q) < 0;
    const on = state.activeStormQuartile === q;
    button.className = on ? 'active' : '';
    button.setAttribute('aria-pressed', on ? 'true' : 'false');
    if (on) button.style.background = Q_COLORS[q];
    button.addEventListener('click', () => setActiveClass(q));
    wrap.appendChild(button);
  }
}

function setActiveClass(q) {
  if (!availableQuartiles(state.selectedCurves).includes(q)) return;
  state.activeStormQuartile = q;
  renderStormQuartileButtons(state.selectedCurves);
  document.querySelectorAll('.curve-panel').forEach((panel) => {
    const on = Number(panel.dataset.q) === q;
    panel.classList.toggle('active', on);
    panel.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
  renderStormChart();
}

function interpolateCurve(tauValues, curveValues, targetTau) {
  if (targetTau <= 0) return 0;
  if (targetTau >= 1) return 1;

  let previousTau = 0;
  let previousValue = 0;
  for (let i = 0; i < tauValues.length; i += 1) {
    const tau = numberValue(tauValues[i]);
    const value = numberValue(curveValues[i]);
    if (tau === null || value === null) continue;
    if (tau < targetTau) {
      previousTau = tau;
      previousValue = value;
      continue;
    }
    if (tau === targetTau || tau <= previousTau) return value;
    const weight = (targetTau - previousTau) / (tau - previousTau);
    return previousValue + weight * (value - previousValue);
  }
  return previousValue;
}

function stormRowsForQuartile(quartile) {
  const curves = state.selectedCurves;
  if (!curves || !quartile) return null;
  const rec = curves.quartiles[String(quartile)];
  if (!rec || !rec.tau || !rec.median) return null;

  const duration = Math.max(0.01, numberValue(byId('stormDuration').value) || 24);
  const volume = Math.max(0, numberValue(byId('stormVolume').value) || 100);
  const timestepMinutes = Math.max(1, numberValue(byId('stormTimestep').value) || 10);
  const timestepHours = timestepMinutes / 60;
  const nIntervals = Math.max(1, Math.min(5000, Math.ceil(duration / timestepHours)));
  const rows = [];
  let previous = 0;
  for (let i = 1; i <= nIntervals; i += 1) {
    const hourStart = Math.min((i - 1) * timestepHours, duration);
    const hourEnd = Math.min(i * timestepHours, duration);
    const t0 = hourStart / duration;
    const t1 = hourEnd / duration;
    const c1 = interpolateCurve(rec.tau, rec.median, t1);
    if (t1 <= t0) continue;
    const fraction = Math.max(0, c1 - previous);
    const depth = fraction * volume;
    const intervalHours = hourEnd - hourStart;
    const intensity = intervalHours > 0 ? depth / intervalHours : 0;
    rows.push({
      timestep_min: timestepMinutes,
      tau_start: t0,
      tau_end: t1,
      hour_start: hourStart,
      hour_end: hourEnd,
      midpoint: (t0 + t1) / 2,
      depth_mm: depth,
      intensity_mm_h: intensity,
      cumulative_mm: c1 * volume,
    });
    previous = Math.max(previous, c1);
  }
  return rows;
}

function stormSeries() {
  return stormRowsForQuartile(state.activeStormQuartile);
}

function allStormRows() {
  const curves = state.selectedCurves;
  if (!curves) return [];
  const rows = [];
  availableQuartiles(curves).forEach((quartile) => {
    const qRows = stormRowsForQuartile(quartile) || [];
    qRows.forEach((row, index) => {
      rows.push(Object.assign({ quartile, interval: index + 1 }, row));
    });
  });
  return rows;
}

// Hyetograph of the selected class as bars, with its cumulative depth as a line on the right axis.
function renderStormChart() {
  const curves = state.selectedCurves;
  const activeRows = stormSeries();
  if (!curves || !activeRows || !activeRows.length) {
    setText('stormPeak', t('noCurve'));
    makeChart('stormChart', { type: 'bar', data: { labels: [], datasets: [] }, options: baseChartOptions() });
    return;
  }
  const q = state.activeStormQuartile;
  const peak = activeRows.reduce((acc, row) => Math.max(acc, row.intensity_mm_h), 0);
  const peakIndex = activeRows.findIndex((row) => row.intensity_mm_h === peak);
  setText('stormPeak', t('stormPeak', { v: fmtFixed(peak, 1) }));
  const labels = activeRows.map((row) => row.hour_end);
  const stepDigits = activeRows[0].timestep_min % 60 === 0 ? 0 : 2;
  // ticks on round hours: the smallest step that gives about eight labels
  const duration = activeRows[activeRows.length - 1].hour_end;
  const tickStep = [0.25, 0.5, 1, 2, 3, 4, 6, 12, 24, 48].find((s) => duration / s <= 8) || 48;
  const onTick = (h) => Math.abs(h / tickStep - Math.round(h / tickStep)) < 1e-6;

  makeChart('stormChart', {
    data: {
      labels,
      datasets: [
        {
          type: 'bar',
          label: t('stormSeriesBars', { q }),
          data: activeRows.map((row) => row.intensity_mm_h),
          backgroundColor: hexAlpha(Q_COLORS[q], 0.85),
          hoverBackgroundColor: Q_COLORS[q],
          borderRadius: activeRows.length > 80 ? 0 : 3,
          barPercentage: 1,
          categoryPercentage: activeRows.length > 80 ? 1 : 0.86,
          yAxisID: 'y',
          order: 2,
        },
        {
          type: 'line',
          label: t('stormSeriesCum'),
          data: activeRows.map((row) => row.cumulative_mm),
          borderColor: INK,
          backgroundColor: INK,
          borderWidth: 2,
          pointRadius: 0,
          tension: 0.2,
          yAxisID: 'y1',
          order: 1,
        },
      ],
    },
    options: baseChartOptions({
      interaction: { intersect: false, mode: 'index' },
      plugins: {
        legend: { position: 'bottom', labels: { color: INK, boxWidth: 12, boxHeight: 12, usePointStyle: true, pointStyle: 'rectRounded' } },
        tooltip: {
          callbacks: {
            title: (items) => (items.length ? `${fmtFixed(items[0].label, stepDigits)} h` : ''),
            label: (ctx) => (ctx.dataset.yAxisID === 'y1'
              ? t('ttCumulative', { v: fmtFixed(ctx.parsed.y, 1) })
              : t('ttIntensity', { v: fmtFixed(ctx.parsed.y, 1) })),
            afterLabel: (ctx) => (ctx.dataset.yAxisID === 'y1' ? '' : t('ttDepth', { v: fmtFixed(activeRows[ctx.dataIndex].depth_mm, 2) })),
          },
        },
        peakLabel: { index: peakIndex, text: t('peakTag', { v: fmtFixed(peak, 1) }) },
      },
      scales: {
        x: {
          title: axisTitle(t('axStormTime')),
          ticks: {
            color: MUTED,
            autoSkip: false,
            maxRotation: 0,
            callback(value) {
              const h = Number(this.getLabelForValue(value));
              return onTick(h) ? fmt(h, 2) : null;
            },
          },
          grid: { display: false },
          border: { color: '#BCC8D4' },
        },
        y: { beginAtZero: true, title: axisTitle(t('axIntensity')), ticks: { color: MUTED }, grid: { color: GRID }, border: { color: '#BCC8D4' } },
        y1: { beginAtZero: true, position: 'right', title: axisTitle(t('axCumDepth')), ticks: { color: MUTED }, grid: { drawOnChartArea: false }, border: { color: '#BCC8D4' } },
      },
    }),
  });
}

function stormCsvText(rows) {
  const header = [
    'station_id',
    'quartile',
    'interval',
    'timestep_min',
    'tau_start',
    'tau_end',
    'hour_start',
    'hour_end',
    'depth_mm',
    'intensity_mm_h',
    'cumulative_mm',
  ];
  const lines = [header.join(',')];
  rows.forEach((row, index) => {
    lines.push([
      state.selected.station_id,
      row.quartile || state.activeStormQuartile,
      row.interval || index + 1,
      row.timestep_min,
      row.tau_start.toFixed(4),
      row.tau_end.toFixed(4),
      row.hour_start.toFixed(4),
      row.hour_end.toFixed(4),
      row.depth_mm.toFixed(5),
      row.intensity_mm_h.toFixed(5),
      row.cumulative_mm.toFixed(5),
    ].join(','));
  });
  return lines.join('\n');
}

function downloadStormCsv() {
  const rows = (stormSeries() || []).map((row, index) => Object.assign({
    quartile: state.activeStormQuartile,
    interval: index + 1,
  }, row));
  if (!rows.length || !state.selected) return;
  downloadText(stormCsvText(rows), `station_${state.selected.station_id}_q${state.activeStormQuartile}_hyetograph.csv`, 'text/csv');
}

function downloadAllStormCsv() {
  const rows = allStormRows();
  if (!rows.length || !state.selected) return;
  downloadText(stormCsvText(rows), `station_${state.selected.station_id}_all_quartile_hyetographs.csv`, 'text/csv');
}

function renderStationDetails(station) {
  setText('stationHeading', `${t('gauge')} ${station.station_id}`);
  setText('stationLocation', stationPlace(station));
  renderSelectedCard(station);
  renderKpis(station);
  renderMetadata(station);
  renderQuartileTable(station);
  renderCoefficientTable(station);
  renderEventBreakdown(station);
}

async function renderStationCurves(station) {
  setText('curveStatus', station.curve_path ? t('loadingCurve') : t('noCurve'));
  try {
    const curves = await fetchCurves(station);
    if (!state.selected || state.selected.station_id !== station.station_id) return;
    state.selectedCurves = curves;
    if (curves) setDefaultStormQuartile(station, curves);
    renderStormQuartileButtons(curves);
    renderCurveChart(curves);
    renderStormChart();
  } catch (error) {
    setText('curveStatus', t('curveError'));
    console.error(error);
    renderStormQuartileButtons(null);
    renderCurveChart(null);
    renderStormChart();
  }
}

function selectStation(stationId, zoom) {
  const station = state.stations.find((item) => item.station_id === stationId);
  if (!station) return;
  state.selected = station;
  updateUrlState(stationId);
  renderStationDetails(station);
  renderStationList();
  highlightSelectedMarker();
  renderStationCurves(station);
  if (zoom) {
    const lat = numberValue(station.lat);
    const lon = numberValue(station.lon);
    if (lat !== null && lon !== null) {
      map.flyTo([lat, lon], Math.max(map.getZoom(), 7), { duration: 0.8 });
    }
  }
  const active = byId('stationList').querySelector('.station-item.active');
  if (active) active.scrollIntoView({ block: 'nearest' });
}

function renderHistogramChart(id, histogram, color, xTitle) {
  const total = histogram.counts.reduce((a, b) => a + b, 0);
  makeChart(id, {
    type: 'bar',
    data: {
      labels: histogram.labels,
      datasets: [{ label: t('gaugesAxis'), data: histogram.counts, backgroundColor: color, hoverBackgroundColor: '#16324F', borderRadius: 4, borderWidth: 0, barPercentage: 0.92, categoryPercentage: 0.92 }],
    },
    options: baseChartOptions({
      layout: { padding: { top: 18 } },
      plugins: {
        legend: { display: false },
        valueLabels: { format: (v) => (v ? fmt(v) : '') },
        tooltip: { callbacks: { label: (ctx) => `${fmt(ctx.parsed.y)} ${t('gaugesAxis').toLowerCase()} (${fmt((ctx.parsed.y / total) * 100, 1)}%)` } },
      },
      scales: {
        x: { title: axisTitle(xTitle), ticks: { color: MUTED, maxRotation: 0, autoSkip: true }, grid: { display: false }, border: { color: '#BCC8D4' } },
        y: { beginAtZero: true, title: axisTitle(t('gaugesAxis')), ticks: { color: MUTED }, grid: { color: GRID }, border: { color: '#BCC8D4' } },
      },
    }),
  });
}

function renderAnalyticsCharts() {
  const analytics = state.analytics;
  const statusKeys = Object.keys(analytics.status_counts).sort((a, b) => analytics.status_counts[b] - analytics.status_counts[a]);
  const nStations = statusKeys.reduce((acc, key) => acc + analytics.status_counts[key], 0);
  makeChart('statusChart', {
    type: 'bar',
    data: {
      labels: statusKeys.map(statusLabel),
      datasets: [{
        label: t('gaugesAxis'),
        data: statusKeys.map((key) => analytics.status_counts[key]),
        backgroundColor: statusKeys.map((key) => (key === 'ok' ? '#24557F' : '#C3CFDB')),
        borderRadius: 4,
        borderWidth: 0,
        barPercentage: 0.8,
      }],
    },
    options: baseChartOptions({
      indexAxis: 'y',
      layout: { padding: { right: 64 } },
      plugins: { legend: { display: false }, valueLabels: { format: (v) => `${fmt(v)} (${fmt((v / nStations) * 100, 1)}%)` } },
      scales: {
        x: { beginAtZero: true, title: axisTitle(t('gaugesAxis')), ticks: { color: MUTED }, grid: { color: GRID }, border: { color: '#BCC8D4' } },
        y: { ticks: { color: INK }, grid: { display: false }, border: { color: '#BCC8D4' } },
      },
    }),
  });

  const shareBars = (id, values, axis, labelFor) => makeChart(id, {
    type: 'bar',
    data: {
      labels: ['Q1', 'Q2', 'Q3', 'Q4'],
      datasets: [{ data: values, backgroundColor: [Q_COLORS[1], Q_COLORS[2], Q_COLORS[3], Q_COLORS[4]], borderRadius: 4, borderWidth: 0, barPercentage: 0.78 }],
    },
    options: baseChartOptions({
      indexAxis: 'y',
      layout: { padding: { right: 58 } },
      plugins: {
        legend: { display: false },
        valueLabels: { format: (v) => `${fmt(v, 1)}%` },
        tooltip: { callbacks: { label: (ctx) => labelFor(ctx.dataIndex) } },
      },
      scales: {
        x: { beginAtZero: true, max: 100, title: axisTitle(axis), ticks: { color: MUTED, callback: (v) => `${fmt(v)}` }, grid: { color: GRID }, border: { color: '#BCC8D4' } },
        y: { ticks: { color: INK, font: { weight: '700' } }, grid: { display: false }, border: { color: '#BCC8D4' } },
      },
    }),
  });

  const ev = [1, 2, 3, 4].map((q) => numberValue(analytics.event_quartile_counts[String(q)]) || 0);
  const evTotal = ev.reduce((a, b) => a + b, 0);
  shareBars('eventSharesChart', ev.map((v) => (v / evTotal) * 100), t('axShareEvents'), (i) => `${fmt(ev[i])} ${t('events')}`);
  const dom = [1, 2, 3, 4].map((q) => numberValue(analytics.dominant_quartile_counts[String(q)]) || 0);
  const domTotal = dom.reduce((a, b) => a + b, 0);
  shareBars('dominantQuartileChart', dom.map((v) => (v / domTotal) * 100), t('axShareGauges'), (i) => `${fmt(dom[i])} ${t('gaugesAxis').toLowerCase()}`);

  renderHistogramChart('eventsHistogramChart', analytics.event_histogram, '#24557F', t('axEventsBin'));
  renderHistogramChart('yearsHistogramChart', analytics.years_histogram, '#8FA9C2', t('axYearsBin'));
  renderSummaryTables();
}

function renderSummaryTable(id, rows, nameKey) {
  const body = byId(id);
  body.innerHTML = '';
  rows.slice(0, 15).forEach((row) => {
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td>${row[nameKey] || row.name || '-'}</td>
      <td>${fmt(row.n_stations)}</td>
      <td>${fmt(row.n_events)}</td>
      <td>${qBadge(row.dominant_quartile)}</td>
      <td>${fmtFixed(row.median_kge_mean, 3)}</td>`;
    body.appendChild(tr);
  });
}

function renderSummaryTables() {
  renderSummaryTable('stateSummaryTable', state.analytics.by_state || [], 'name');
  renderSummaryTable('biomeSummaryTable', state.analytics.by_biome || [], 'name');
}

// ── Views and the sliding marker under the active tab ────────────────────
function placeNavIndicator(jump) {
  const nav = document.querySelector('.main-nav');
  const marker = nav && nav.querySelector('.nav-indicator');
  const active = nav && nav.querySelector('.nav-button.active');
  if (!marker || !active) return;
  nav.classList.add('has-indicator');
  if (jump) marker.style.transition = 'none';
  marker.style.width = `${active.offsetWidth}px`;
  marker.style.height = `${active.offsetHeight}px`;
  marker.style.transform = `translate(${active.offsetLeft}px, ${active.offsetTop}px)`;
  marker.style.opacity = '1';
  if (jump) { marker.getBoundingClientRect(); marker.style.transition = ''; }
}

function showView(viewId) {
  state.view = viewId;
  document.querySelectorAll('.nav-button').forEach((button) => {
    const on = button.dataset.view === viewId;
    button.classList.toggle('active', on);
    button.setAttribute('aria-current', on ? 'page' : 'false');
  });
  document.querySelectorAll('.view').forEach((view) => {
    const on = view.id === viewId;
    view.hidden = !on;
    view.classList.toggle('active', on);
  });
  placeNavIndicator(false);
  requestAnimationFrame(() => {
    if (viewId === 'atlasView') map.invalidateSize();
    Object.values(state.charts).forEach((chart) => chart.resize());
  });
  window.scrollTo({ top: 0 });
}

function csvEscape(value) {
  if (value === null || value === undefined) return '';
  const text = String(value);
  if (/[",\n]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

function downloadText(text, filename, type) {
  const blob = new Blob([text], { type });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

function exportFilteredCsv() {
  const cols = [
    'station_id',
    'network',
    'lat',
    'lon',
    'status',
    'status_reason',
    'municipality_name',
    'state_abbrev',
    'biome_name',
    'dominant_quartile',
    'n_events',
    'years_span',
    'missing_fraction',
    'mae_mean',
  ];
  const lines = [cols.join(',')];
  state.filtered.forEach((station) => {
    lines.push(cols.map((col) => csvEscape(station[col])).join(','));
  });
  downloadText(lines.join('\n'), 'huff_br_filtered_gauges.csv', 'text/csv');
}

function rerenderForLanguage() {
  if (window.Chart) Chart.defaults.locale = locale();
  populateFiltersKeepingValues();
  renderGlobalStats();
  renderLegend();
  renderAnalyticsCharts();
  applyFilters();
  if (state.selected) {
    renderStationDetails(state.selected);
    renderStormQuartileButtons(state.selectedCurves);
    renderCurveChart(state.selectedCurves);
    renderStormChart();
  }
  _gotoModalStep(_modalStep, true);
  requestAnimationFrame(() => placeNavIndicator(true));
}

function populateFiltersKeepingValues() {
  const keep = ['statusFilter', 'stateFilter', 'biomeFilter'].map((id) => [id, byId(id).value]);
  populateFilters();
  keep.forEach(([id, value]) => { byId(id).value = value; });
}

function wireEvents() {
  let filterTimer = null;
  ['stationSearch', 'minEventsFilter', 'minYearsFilter'].forEach((id) => {
    byId(id).addEventListener('input', () => {
      clearTimeout(filterTimer);
      filterTimer = setTimeout(applyFilters, 140);
    });
  });
  ['statusFilter', 'quartileFilter', 'stateFilter', 'biomeFilter'].forEach((id) => {
    byId(id).addEventListener('change', applyFilters);
  });
  byId('fitAllButton').addEventListener('click', fitFiltered);
  byId('exportCsvButton').addEventListener('click', exportFilteredCsv);
  byId('exportReportButton').addEventListener('click', exportStationReport);
  byId('shareButton').addEventListener('click', shareStation);
  byId('helpButton').addEventListener('click', openWelcomeModal);
  byId('downloadStormButton').addEventListener('click', downloadStormCsv);
  byId('downloadAllStormsButton').addEventListener('click', downloadAllStormCsv);
  byId('downloadCurveButton').addEventListener('click', downloadCurvePanels);
  document.querySelectorAll('.curve-panel').forEach((panel) => {
    panel.addEventListener('click', () => setActiveClass(Number(panel.dataset.q)));
  });
  byId('downloadStormChartButton').addEventListener('click', () => {
    const sid = state.selected ? state.selected.station_id : 'station';
    const q = state.activeStormQuartile || 1;
    downloadChart('stormChart', `design_storm_${sid}_q${q}.png`);
  });
  let stormTimer = null;
  ['stormDuration', 'stormVolume', 'stormTimestep'].forEach((id) => {
    byId(id).addEventListener('input', () => {
      clearTimeout(stormTimer);
      stormTimer = setTimeout(renderStormChart, 120);
    });
  });
  document.querySelectorAll('.nav-button').forEach((button) => {
    button.addEventListener('click', () => showView(button.dataset.view));
  });
  document.querySelectorAll('.language-button').forEach((button) => {
    button.addEventListener('click', () => window.HuffI18n.setLanguage(button.dataset.language));
  });
  window.addEventListener('resize', () => placeNavIndicator(true));
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => placeNavIndicator(true));
}

// The four curve panels as one PNG with titles and a legend, on white.
function downloadCurvePanels() {
  const charts = [1, 2, 3, 4].map((q) => state.charts[`curvePanel${q}`]);
  if (charts.some((c) => !c)) { showToast(t('noChart')); return; }
  const ratio = window.devicePixelRatio || 1;
  const cw = charts[0].canvas.width;
  const ch = charts[0].canvas.height;
  const head = 26 * ratio;
  const pad = 12 * ratio;
  const foot = 30 * ratio;
  const out = document.createElement('canvas');
  out.width = cw * 2 + pad * 3;
  out.height = (ch + head) * 2 + pad * 3 + foot;
  const ctx = out.getContext('2d');
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, out.width, out.height);
  charts.forEach((chart, i) => {
    const q = i + 1;
    const x = pad + (i % 2) * (cw + pad);
    const y = pad + Math.floor(i / 2) * (ch + head + pad);
    ctx.fillStyle = Q_COLORS[q];
    ctx.font = `700 ${14 * ratio}px "Fraunces", Georgia, serif`;
    ctx.fillText(`Q${q}`, x + 4 * ratio, y + 17 * ratio);
    ctx.fillStyle = '#586B7E';
    ctx.font = `500 ${11 * ratio}px "DM Sans", sans-serif`;
    ctx.fillText(`${byId(`cpShare${q}`).textContent}   ${byId(`cpMae${q}`).textContent}`, x + 30 * ratio, y + 17 * ratio);
    ctx.drawImage(chart.canvas, x, y + head);
  });
  ctx.fillStyle = '#13283D';
  ctx.font = `500 ${11 * ratio}px "DM Sans", sans-serif`;
  const sid = state.selected ? state.selected.station_id : 'station';
  ctx.fillText(`${t('gauge')} ${sid} · ${t('legMedian')} · ${t('legBand')} · ${t('legHuff')} (--) · ${t('legUniform')} (··) · Huff-BR`, pad, out.height - 11 * ratio);
  const link = document.createElement('a');
  link.href = out.toDataURL('image/png');
  link.download = `huff_curves_${sid}.png`;
  document.body.appendChild(link);
  link.click();
  link.remove();
}

// ── Info tooltips ──────────────────────────────────────────────────────────
const INFO_TIP_KEYS = { mae: 'tipMae', dominant: 'tipDominant', events: 'tipEvents', curves: 'tipCurves', storm: 'tipStorm' };

function initInfoTooltips() {
  const popup = byId('infoTipPopup');
  if (!popup) return;
  let hideTimer = null;
  document.addEventListener('mouseover', (event) => {
    const target = event.target.closest('[data-tip]');
    if (!target) return;
    const key = INFO_TIP_KEYS[target.dataset.tip];
    if (!key) return;
    clearTimeout(hideTimer);
    popup.textContent = t(key);
    popup.classList.add('visible');
    const rect = target.getBoundingClientRect();
    let left = rect.left;
    let top = rect.bottom + 8;
    if (left + 272 > window.innerWidth - 8) left = window.innerWidth - 280;
    if (top + 110 > window.innerHeight) top = rect.top - 118;
    popup.style.left = `${Math.max(8, left)}px`;
    popup.style.top = `${Math.max(8, top)}px`;
  });
  document.addEventListener('mouseout', (event) => {
    if (!event.target.closest('[data-tip]')) return;
    hideTimer = setTimeout(() => popup.classList.remove('visible'), 100);
  });
}

// ── Toast notification ────────────────────────────────────────────────────
function showToast(message, duration = 2200) {
  const toast = byId('toast');
  if (!toast) return;
  toast.textContent = message;
  toast.classList.add('show');
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => toast.classList.remove('show'), duration);
}

// ── URL deep-linking ──────────────────────────────────────────────────────
function updateUrlState(stationId) {
  if (!stationId || !window.history || !window.history.replaceState) return;
  const url = new URL(window.location.href);
  url.searchParams.set('s', String(stationId));
  window.history.replaceState(null, '', url.toString());
}

function getUrlStation() {
  try {
    return new URLSearchParams(window.location.search).get('s') || null;
  } catch (e) {
    return null;
  }
}

// ── Share: the system sheet on phones, otherwise copy the link ────────────
function shareStation() {
  const url = window.location.href;
  if (navigator.share && /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent)) {
    navigator.share({ title: 'Huff-BR', text: t('shareText'), url }).catch(() => {});
    return;
  }
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(url)
      .then(() => showToast(t('linkCopied')))
      .catch(() => { try { prompt(t('copyPrompt'), url); } catch (e2) { /* blocked */ } });
  } else {
    try { prompt(t('copyPrompt'), url); } catch (e) { /* blocked */ }
  }
}

// ── Huff curves SVG generator ─────────────────────────────────────────────
function generateHuffCurvesSVG(curves) {
  const W = 560, H = 320;
  const pL = 52, pR = 20, pT = 16, pB = 52;
  const cW = W - pL - pR;
  const cH = H - pT - pB;
  const QC = { '1': '#24557F', '2': '#45A29E', '3': '#DA8A2E', '4': '#A23B3B' };  // paper colours
  const QL = { '1': 'Q1 – 1st quartile', '2': 'Q2 – 2nd quartile', '3': 'Q3 – 3rd quartile', '4': 'Q4 – 4th quartile' };

  const tx = (v) => (pL + v * cW).toFixed(2);
  const ty = (v) => (pT + (1 - v) * cH).toFixed(2);

  function path(tau, vals) {
    if (!tau || !vals) return '';
    return tau.map((t, i) => `${i === 0 ? 'M' : 'L'}${tx(t)},${ty(vals[i])}`).join(' ');
  }

  const lines = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">`,
    `<rect width="${W}" height="${H}" fill="#ffffff" rx="4"/>`,
    `<rect x="${pL}" y="${pT}" width="${cW}" height="${cH}" fill="#f9f9f9" stroke="#dddddd" stroke-width="0.5"/>`,
  ];

  // Grid
  for (let i = 0; i <= 10; i++) {
    const gx = (+tx(i / 10)).toFixed(1);
    const gy = (+ty(i / 10)).toFixed(1);
    lines.push(`<line x1="${gx}" y1="${pT}" x2="${gx}" y2="${pT + cH}" stroke="#e0e0e0" stroke-width="0.5"/>`);
    lines.push(`<line x1="${pL}" y1="${gy}" x2="${pL + cW}" y2="${gy}" stroke="#e0e0e0" stroke-width="0.5"/>`);
    if (i % 2 === 0) {
      lines.push(`<text x="${gx}" y="${pT + cH + 14}" text-anchor="middle" fill="#666" font-size="9" font-family="Arial">${(i / 10).toFixed(1)}</text>`);
      lines.push(`<text x="${pL - 6}" y="${(+ty(i / 10) + 3).toFixed(1)}" text-anchor="end" fill="#666" font-size="9" font-family="Arial">${(i / 10).toFixed(1)}</text>`);
    }
  }

  // 1:1 diagonal
  lines.push(`<line x1="${tx(0)}" y1="${ty(0)}" x2="${tx(1)}" y2="${ty(1)}" stroke="#cccccc" stroke-width="1" stroke-dasharray="4,3"/>`);

  // Curves
  for (let q = 1; q <= 4; q++) {
    const rec = curves.quartiles?.[String(q)];
    if (!rec?.tau || !rec?.median) continue;
    lines.push(`<path d="${path(rec.tau, rec.median)}" fill="none" stroke="${QC[String(q)]}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`);
  }

  // Axes
  lines.push(`<line x1="${pL}" y1="${pT}" x2="${pL}" y2="${pT + cH}" stroke="#333" stroke-width="1.2"/>`);
  lines.push(`<line x1="${pL}" y1="${pT + cH}" x2="${pL + cW}" y2="${pT + cH}" stroke="#333" stroke-width="1.2"/>`);

  // Axis labels
  lines.push(`<text x="${(pL + cW / 2).toFixed(1)}" y="${H - 6}" text-anchor="middle" fill="#333" font-size="11" font-family="Arial">Normalized time (t / T)</text>`);
  lines.push(`<text x="11" y="${(pT + cH / 2).toFixed(1)}" text-anchor="middle" fill="#333" font-size="11" font-family="Arial" transform="rotate(-90 11 ${(pT + cH / 2).toFixed(1)})">Normalized precipitation (P / Pᵀ)</text>`);

  // Legend (right side, inside chart area)
  const legX = pL + cW - 130;
  const legY = pT + 12;
  lines.push(`<rect x="${legX - 4}" y="${legY - 10}" width="126" height="${4 * 20 + 4}" fill="white" fill-opacity="0.85" rx="3" stroke="#ddd" stroke-width="0.5"/>`);
  for (let q = 1; q <= 4; q++) {
    const ly = legY + (q - 1) * 20;
    lines.push(`<line x1="${legX}" y1="${ly}" x2="${legX + 20}" y2="${ly}" stroke="${QC[String(q)]}" stroke-width="2"/>`);
    lines.push(`<text x="${legX + 25}" y="${ly + 4}" fill="#333" font-size="10" font-family="Arial">${QL[String(q)]}</text>`);
  }

  lines.push('</svg>');
  return lines.join('\n');
}

// ── Station report export (.docx) ─────────────────────────────────────────
async function exportStationReport() {
  const station = state.selected;
  if (!station) { showToast(t('selectFirst')); return; }
  if (!window.docx) { showToast(t('reportLoading')); return; }

  showToast(t('reportBuilding'));

  const {
    Document, Packer, Paragraph, TextRun, Table, TableRow, TableCell,
    ImageRun, AlignmentType, BorderStyle, WidthType, ShadingType,
    HeadingLevel, Footer, PageNumber,
  } = window.docx;

  // A4, 1-inch margins
  const PAGE_W = 11906;
  const PAGE_H = 16838;
  const MARGIN = 1440;
  const CW = PAGE_W - 2 * MARGIN; // 9026 DXA content width

  const Q_HEX = { '1': '24557F', '2': '45A29E', '3': 'DA8A2E', '4': 'A23B3B' };  // paper colours
  const Q_LABEL = { '1': '1st Quartile', '2': '2nd Quartile', '3': '3rd Quartile', '4': '4th Quartile' };
  const BORDER = { style: BorderStyle.SINGLE, size: 1, color: 'CCCCCC' };
  const BORDERS = { top: BORDER, bottom: BORDER, left: BORDER, right: BORDER };
  const CM = { top: 80, bottom: 80, left: 120, right: 120 };

  function hCell(text, w, opts = {}) {
    const { align = AlignmentType.CENTER, fill = 'EEEEEE' } = opts;
    return new TableCell({
      width: { size: w, type: WidthType.DXA }, borders: BORDERS,
      shading: { fill, type: ShadingType.CLEAR }, margins: CM,
      children: [new Paragraph({
        alignment: align,
        children: [new TextRun({ text, bold: true, font: 'Arial', size: 18 })],
      })],
    });
  }

  function dCell(text, w, opts = {}) {
    const { align = AlignmentType.CENTER, fill = null, color = '000000', bold = false } = opts;
    const cell = new TableCell({
      width: { size: w, type: WidthType.DXA }, borders: BORDERS, margins: CM,
      children: [new Paragraph({
        alignment: align,
        children: [new TextRun({ text: String(text ?? '-'), font: 'Arial', size: 18, color, bold })],
      })],
    });
    if (fill) cell.properties = { shading: { fill, type: ShadingType.CLEAR } };
    return cell;
  }

  function qCell(q, w) {
    return new TableCell({
      width: { size: w, type: WidthType.DXA }, borders: BORDERS,
      shading: { fill: Q_HEX[String(q)], type: ShadingType.CLEAR }, margins: CM,
      children: [new Paragraph({
        alignment: AlignmentType.CENTER,
        children: [new TextRun({ text: Q_LABEL[String(q)], bold: true, font: 'Arial', size: 18, color: 'FFFFFF' })],
      })],
    });
  }

  function sp(n = 200) { return new Paragraph({ spacing: { after: n }, children: [] }); }

  function bodyText(text) {
    return new Paragraph({
      spacing: { after: 120 },
      children: [new TextRun({ text, font: 'Arial', size: 20 })],
    });
  }

  function h1(text) {
    return new Paragraph({
      heading: HeadingLevel.HEADING_1,
      spacing: { before: 400, after: 160 },
      children: [new TextRun({ text, font: 'Arial', bold: true, size: 28, color: '111111' })],
    });
  }

  // Huff curves PNG at ~300 DPI (SVG rendered to high-res canvas)
  let chartImage = null;
  if (state.selectedCurves) {
    try {
      const svgStr = generateHuffCurvesSVG(state.selectedCurves);
      // SVG viewBox is 560×320; scale ×4 ≈ 300 DPI at 500pt print width
      const scale = 4;
      const svgW = 560, svgH = 320;
      const pngBytes = await new Promise((resolve, reject) => {
        const blob = new Blob([svgStr], { type: 'image/svg+xml' });
        const url = URL.createObjectURL(blob);
        const img = new Image();
        img.onload = () => {
          const canvas = document.createElement('canvas');
          canvas.width = svgW * scale;
          canvas.height = svgH * scale;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          URL.revokeObjectURL(url);
          const b64 = canvas.toDataURL('image/png').split(',')[1];
          const bin = atob(b64);
          const buf = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
          resolve(buf.buffer);
        };
        img.onerror = (e) => { URL.revokeObjectURL(url); reject(e); };
        img.src = url;
      });
      chartImage = new ImageRun({
        type: 'png', data: pngBytes,
        transformation: { width: 500, height: 286 },
        altText: { title: 'Huff Curves', description: 'Normalized cumulative Huff curves', name: 'huffcurves' },
      });
    } catch (e) { console.error('Chart image generation failed:', e); }
  }

  // Metadata table (2 cols: 3000 | 6026)
  const META_W = [3000, CW - 3000];
  const metaItems = metadataItems(station, true).filter(([, v]) => v != null && String(v) !== '-');
  const metaTable = new Table({
    width: { size: CW, type: WidthType.DXA },
    columnWidths: META_W,
    rows: [
      new TableRow({ children: [hCell('Property', META_W[0], { align: AlignmentType.LEFT }), hCell('Value', META_W[1], { align: AlignmentType.LEFT })] }),
      ...metaItems.map(([label, value]) => new TableRow({
        children: [
          dCell(label, META_W[0], { align: AlignmentType.LEFT }),
          dCell(String(value), META_W[1], { align: AlignmentType.LEFT }),
        ],
      })),
    ],
  });

  // Quartile stats table (6 cols: 1402 | 1525×4 | 1524)
  const STAT_W = [1402, 1525, 1525, 1525, 1525, 1524];
  const statsTable = new Table({
    width: { size: CW, type: WidthType.DXA },
    columnWidths: STAT_W,
    rows: [
      new TableRow({ children: [
        hCell('Quartile', STAT_W[0]),
        hCell('Events (share)', STAT_W[1]),
        hCell('Avg. Volume (mm)', STAT_W[2]),
        hCell('Avg. Duration (h)', STAT_W[3]),
        hCell('Peak intensity (mm/h)', STAT_W[4]),
        hCell('MAE', STAT_W[5]),
      ] }),
      ...[1, 2, 3, 4].map((q) => {
        const rec = (station.quartiles && station.quartiles[String(q)]) || {};
        return new TableRow({ children: [
          qCell(q, STAT_W[0]),
          dCell(rec.n_events != null ? `${fmt(rec.n_events)} (${fmtPercentValue(rec.percent_events, 1)}%)` : '-', STAT_W[1]),
          dCell(rec.avg_volume_mm != null ? `${fmtFixed(rec.avg_volume_mm, 1)}` : '-', STAT_W[2]),
          dCell(rec.avg_duration_h != null ? `${fmtFixed(rec.avg_duration_h, 1)}` : '-', STAT_W[3]),
          dCell(rec.max_intensity_mm_h != null ? `${fmtFixed(rec.max_intensity_mm_h, 1)}` : '-', STAT_W[4]),
          dCell(rec.mae != null ? fmtFixed(rec.mae, 3) : '-', STAT_W[5]),
        ] });
      }),
    ],
  });

  // Coefficient table (9 cols: 1402 | 953×8)
  const COEF_W = [1402, ...Array(8).fill(953)]; // 1402 + 953*8 = 9026
  const coeffTable = new Table({
    width: { size: CW, type: WidthType.DXA },
    columnWidths: COEF_W,
    rows: [
      new TableRow({ children: [
        hCell('Quartile', COEF_W[0]),
        ...[1, 2, 3, 4, 5, 6, 7, 8].map((i) => hCell(`c${i}`, COEF_W[i])),
      ] }),
      ...[1, 2, 3, 4].map((q) => {
        const rec = (station.quartiles && station.quartiles[String(q)]) || {};
        const coeffs = rec.coefficients || Array(8).fill(null);
        return new TableRow({ children: [
          qCell(q, COEF_W[0]),
          ...coeffs.slice(0, 8).map((c, i) => dCell(c != null ? c.toFixed(6) : '-', COEF_W[i + 1])),
        ] });
      }),
    ],
  });

  const domQ = station.dominant_quartile;
  const domDesc = { 1: 'front-loaded (peak in the first quarter)', 2: 'early front-loaded (peak in the second quarter)', 3: 'late back-loaded (peak in the third quarter)', 4: 'back-loaded (peak in the final quarter)' };
  const dateStr = new Date().toISOString().split('T')[0];

  const doc = new Document({
    styles: {
      default: { document: { run: { font: 'Arial', size: 20 } } },
      paragraphStyles: [
        { id: 'Heading1', name: 'Heading 1', basedOn: 'Normal', next: 'Normal', quickFormat: true,
          run: { size: 28, bold: true, font: 'Arial', color: '111111' },
          paragraph: { spacing: { before: 400, after: 160 }, outlineLevel: 0 } },
      ],
    },
    sections: [{
      properties: {
        page: { size: { width: PAGE_W, height: PAGE_H }, margin: { top: MARGIN, right: MARGIN, bottom: MARGIN, left: MARGIN } },
      },
      footers: {
        default: new Footer({ children: [new Paragraph({
          alignment: AlignmentType.CENTER,
          children: [
            new TextRun({ text: `Huff-BR  |  Station ${station.station_id}  |  Page `, font: 'Arial', size: 16, color: '888888' }),
            new TextRun({ children: [PageNumber.CURRENT], font: 'Arial', size: 16, color: '888888' }),
          ],
        })] }),
      },
      children: [
        // Title block
        new Paragraph({
          spacing: { after: 80 },
          children: [new TextRun({ text: 'HUFF CURVES STATION REPORT', font: 'Arial', size: 40, bold: true, color: '36C5A3' })],
        }),
        new Paragraph({
          spacing: { after: 60 },
          children: [new TextRun({ text: `Station ${station.station_id}`, font: 'Arial', size: 32, bold: true }), new TextRun({ text: `  —  ${station.municipality_name || ''}, ${station.state_name || station.state_abbrev || ''}`, font: 'Arial', size: 28 })],
        }),
        new Paragraph({
          spacing: { after: 280 },
          border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: '36C5A3', space: 1 } },
          children: [new TextRun({ text: `${station.biome_name || ''}   |   ${station.region_name || ''}   |   Generated: ${dateStr}`, font: 'Arial', size: 18, color: '888888' })],
        }),

        // 1. Station Metadata
        h1('1. Station Metadata'),
        metaTable,
        sp(300),

        // 2. Quartile Statistics
        h1('2. Quartile Statistics'),
        bodyText(`The dominant quartile at this station is ${Q_LABEL[String(domQ)] || `Q${domQ}`}, meaning the majority of rainfall events exhibit a ${domDesc[domQ] || ''} temporal distribution.`),
        sp(120),
        statsTable,
        sp(300),

        // 3. Normalized Huff Curves
        h1('3. Normalized Huff Curves'),
        bodyText('The figure below shows the dimensionless cumulative Huff curves for each quartile (Q1–Q4), computed as the bootstrap median of all classified storm events at this station. The dashed band represents the 10th–90th percentile envelope of the dominant quartile. The x-axis represents normalized storm time (t / T) and the y-axis represents the cumulative rainfall fraction (P / Pᵀ).'),
        sp(80),
        ...(chartImage
          ? [new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 60 }, children: [chartImage] })]
          : [bodyText('[Curves chart not available — ensure the station curves are loaded before exporting.]')]),
        sp(300),

        // 4. Polynomial Coefficients
        h1('4. Polynomial Coefficients'),
        bodyText('Each Huff curve is approximated by an 8th-degree polynomial that maps normalized storm time t ∈ [0, 1] to cumulative rainfall fraction:'),
        new Paragraph({
          alignment: AlignmentType.CENTER,
          spacing: { before: 100, after: 100 },
          children: [new TextRun({ text: 'P / Pᵀ = c₁ t⁷ + c₂ t⁶ + c₃ t⁵ + c₄ t⁴ + c₅ t³ + c₆ t² + c₇ t + c₈', font: 'Arial', size: 20, italics: true })],
        }),
        bodyText('Coefficients for each quartile, fitted to the bootstrap median curve, are given in the table below.'),
        sp(80),
        coeffTable,
        sp(300),

        // 5. Methodology
        h1('5. Methodology'),
        bodyText('Huff curves are dimensionless cumulative mass curves that characterize the temporal distribution of rainfall within a storm event. Each event is classified into one of four quartiles (Q1–Q4) according to the normalized time at which peak intensity occurs: Q1 events concentrate the majority of rainfall in the first quarter of the storm duration (front-loaded), while Q4 events release most rainfall near the end (back-loaded).'),
        sp(80),
        bodyText('Storm events were extracted from sub-daily rainfall records using an inter-event time definition (IETD) criterion, with minimum thresholds applied for event volume and duration to ensure data quality. For each station, events were classified by quartile, and the bootstrap median of the normalized cumulative mass curves was computed across 1000 resamples to obtain a robust central estimate along with 10th–90th percentile uncertainty bounds.'),
        sp(80),
        bodyText('The Mean Absolute Error (MAE) measures the average absolute deviation between the observed cumulative curve and the fitted Huff reference curve, where lower values indicate better agreement.'),
        sp(300),

        // 6. Design Storm Timeseries
        ...(() => {
          const duration = Math.max(0.01, numberValue(byId('stormDuration').value) || 24);
          const volume = Math.max(0, numberValue(byId('stormVolume').value) || 100);
          const timestep = Math.max(1, numberValue(byId('stormTimestep').value) || 10);
          const rows1 = stormRowsForQuartile(1) || [];
          const rows2 = stormRowsForQuartile(2) || [];
          const rows3 = stormRowsForQuartile(3) || [];
          const rows4 = stormRowsForQuartile(4) || [];
          const nRows = Math.max(rows1.length, rows2.length, rows3.length, rows4.length);

          if (!nRows) return [];

          // 6 columns: Step | Period (h) | Q1 (mm) | Q2 (mm) | Q3 (mm) | Q4 (mm)
          const SW = [800, 1500, 1682, 1682, 1682, 1680];

          const stormTable = new Table({
            width: { size: CW, type: WidthType.DXA },
            columnWidths: SW,
            rows: [
              new TableRow({ children: [
                hCell('Step', SW[0]),
                hCell('Period (h)', SW[1]),
                hCell('Q1 depth (mm)', SW[2]),
                hCell('Q2 depth (mm)', SW[3]),
                hCell('Q3 depth (mm)', SW[4]),
                hCell('Q4 depth (mm)', SW[5]),
              ] }),
              ...Array.from({ length: nRows }, (_, i) => {
                const r1 = rows1[i]; const r2 = rows2[i]; const r3 = rows3[i]; const r4 = rows4[i];
                const ref = r1 || r2 || r3 || r4;
                return new TableRow({ children: [
                  dCell(String(i + 1), SW[0]),
                  dCell(ref ? `${fmtFixed(ref.hour_start, 2)} – ${fmtFixed(ref.hour_end, 2)}` : '-', SW[1]),
                  dCell(r1 ? fmtFixed(r1.depth_mm, 3) : '-', SW[2]),
                  dCell(r2 ? fmtFixed(r2.depth_mm, 3) : '-', SW[3]),
                  dCell(r3 ? fmtFixed(r3.depth_mm, 3) : '-', SW[4]),
                  dCell(r4 ? fmtFixed(r4.depth_mm, 3) : '-', SW[5]),
                ] });
              }),
            ],
          });

          return [
            h1('6. Design Storm Timeseries'),
            bodyText(`Incremental rainfall depth (mm) per time step for the design storm configuration: duration = ${fmtFixed(duration, 2)} h, total volume = ${fmtFixed(volume, 1)} mm, time step = ${fmt(timestep)} min. Each column represents the depth distribued according to the local Huff curve for that quartile.`),
            sp(80),
            stormTable,
            sp(300),
          ];
        })(),

        // Citation
        new Paragraph({
          spacing: { after: 60 },
          border: { top: { style: BorderStyle.SINGLE, size: 2, color: 'CCCCCC', space: 1 } },
          children: [new TextRun({ text: 'Reference: Gomes Junior, M.N., Ballarin, A.S., & de Oliveira, P.T.S. (under review). Empirical Huff curves for Brazil. Water Resources Research. Rain-gauge data: ANA and UNIPLU-BR (Lemos et al., 2026, doi:10.5281/zenodo.18883358).', font: 'Arial', size: 18, italics: true, color: '666666' })],
        }),
        new Paragraph({
          children: [new TextRun({ text: `Generated by Huff-BR  |  ${dateStr}  |  https://github.com/mngomes/Huff_Curves_BR`, font: 'Arial', size: 16, color: 'AAAAAA' })],
        }),
      ],
    }],
  });

  try {
    const blob = await Packer.toBlob(doc);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `huff_station_${station.station_id}.docx`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast(t('reportDone'));
  } catch (err) {
    console.error('DOCX export failed:', err);
    showToast(t('reportFailed'));
  }
}

// ── Chart PNG download ────────────────────────────────────────────────────
function downloadChart(chartKey, filename) {
  const chart = state.charts[chartKey];
  if (!chart) { showToast(t('noChart')); return; }
  const src = chart.canvas;
  const out = document.createElement('canvas');
  out.width = src.width;
  out.height = src.height;
  const ctx = out.getContext('2d');
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.drawImage(src, 0, 0);
  const dataUrl = out.toDataURL('image/png');
  const link = document.createElement('a');
  link.href = dataUrl;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
}


// ── First-visit guide ─────────────────────────────────────────────────────
const WELCOME_KEY = 'huffbr_v2_welcomed';
const _MODAL_STEPS = 5;
let _modalStep = 0;

function _gotoModalStep(index, silent) {
  const previous = _modalStep;
  _modalStep = Math.max(0, Math.min(_MODAL_STEPS - 1, index));
  const steps = byId('welcomeSteps');
  if (steps && !silent) steps.dataset.dir = _modalStep >= previous ? 'next' : 'back';
  for (let i = 0; i < _MODAL_STEPS; i += 1) {
    const el = byId(`welcomeStep${i}`);
    if (el) el.hidden = i !== _modalStep;
  }
  document.querySelectorAll('.modal-dot').forEach((dot, i) => {
    dot.classList.toggle('active', i === _modalStep);
    dot.setAttribute('aria-current', i === _modalStep ? 'step' : 'false');
  });
  const prev = byId('modalPrev');
  if (prev) prev.style.visibility = _modalStep === 0 ? 'hidden' : '';
  const nextLabel = byId('modalNextLabel');
  if (nextLabel) {
    const key = _modalStep === _MODAL_STEPS - 1 ? 'done' : 'next';
    nextLabel.dataset.i18n = key;
    nextLabel.textContent = t(key);
  }
  const overlay = byId('welcomeModal');
  if (window.HuffGuide && overlay && !overlay.classList.contains('hidden')) window.HuffGuide.play(_modalStep);
}

function openWelcomeModal() {
  const overlay = byId('welcomeModal');
  if (!overlay) return;
  overlay.classList.remove('hidden');
  _modalStep = 0;
  _gotoModalStep(0, true);
  const next = byId('modalNext');
  if (next) next.focus({ preventScroll: true });
}

function closeWelcomeModal() {
  const overlay = byId('welcomeModal');
  if (!overlay) return;
  const cb = byId('modalDontShow');
  try {
    if (cb && cb.checked) localStorage.setItem(WELCOME_KEY, '1');
  } catch (e) { /* private window */ }
  overlay.classList.add('hidden');
  if (window.HuffGuide) window.HuffGuide.stop();
}

function initWelcomeModal() {
  const overlay = byId('welcomeModal');
  if (!overlay) return;
  byId('modalPrev').addEventListener('click', () => _gotoModalStep(_modalStep - 1));
  byId('modalNext').addEventListener('click', () => {
    if (_modalStep === _MODAL_STEPS - 1) {
      try { localStorage.setItem(WELCOME_KEY, '1'); } catch (e) { /* private window */ }
      closeWelcomeModal();
    } else {
      _gotoModalStep(_modalStep + 1);
    }
  });
  byId('modalClose').addEventListener('click', closeWelcomeModal);
  overlay.addEventListener('click', (e) => { if (e.target === overlay) closeWelcomeModal(); });
  document.querySelectorAll('.modal-dot').forEach((dot) => {
    dot.addEventListener('click', () => _gotoModalStep(Number(dot.dataset.go)));
  });
  _gotoModalStep(0, true);

  let firstVisit = true;
  try { firstVisit = !localStorage.getItem(WELCOME_KEY); } catch (e) { /* private window */ }
  if (firstVisit) openWelcomeModal();
}

// ── Keyboard shortcuts ────────────────────────────────────────────────────
function initKeyboard() {
  document.addEventListener('keydown', (event) => {
    const tag = (document.activeElement || {}).tagName || '';
    const inField = /^(INPUT|TEXTAREA|SELECT)$/i.test(tag);
    const modalOpen = byId('welcomeModal') && !byId('welcomeModal').classList.contains('hidden');

    if (modalOpen) {
      if (event.key === 'Escape') { closeWelcomeModal(); return; }
      if (event.key === 'ArrowRight') { _gotoModalStep(_modalStep + 1); return; }
      if (event.key === 'ArrowLeft') { _gotoModalStep(_modalStep - 1); return; }
      return;
    }
    if (inField) return;

    if (event.key === '?' || event.key === 'h') { openWelcomeModal(); return; }

    if (event.key === '/') {
      event.preventDefault();
      showView('atlasView');
      const search = byId('stationSearch');
      if (search) { search.focus(); search.select(); }
      return;
    }

    if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && state.view === 'atlasView') {
      event.preventDefault();
      if (!state.filtered.length) return;
      const sorted = sortedFiltered();
      const cur = state.selected ? sorted.findIndex((s) => s.station_id === state.selected.station_id) : -1;
      const next = Math.max(0, Math.min(sorted.length - 1, event.key === 'ArrowDown' ? cur + 1 : cur - 1));
      selectStation(sorted[next].station_id, true);
    }
  });
}

function hideLoading() {
  const overlay = byId('loadingOverlay');
  if (!overlay) return;
  overlay.classList.add('done');
  // background tabs can freeze the fade, so the overlay is removed outright once it has had time to fade
  setTimeout(() => overlay.remove(), document.hidden ? 0 : 480);
}

async function init() {
  let manifest;
  let analytics;
  let stations;
  if (window.HUFF_BOOTSTRAP) {
    manifest = window.HUFF_BOOTSTRAP.manifest;
    analytics = window.HUFF_BOOTSTRAP.analytics;
    stations = window.HUFF_BOOTSTRAP.stations;
  } else {
    [manifest, analytics, stations] = await Promise.all([
      fetch('data/manifest.json').then((response) => response.json()),
      fetch('data/analytics.json').then((response) => response.json()),
      fetch('data/stations.json').then((response) => response.json()),
    ]);
  }

  state.manifest = manifest;
  state.analytics = analytics;
  state.stations = stations;

  if (window.HuffI18n) window.HuffI18n.applyI18n();
  if (window.Chart) Chart.defaults.locale = locale();
  populateFilters();
  renderGlobalStats();
  renderLegend();
  renderAnalyticsCharts();
  wireEvents();
  initInfoTooltips();
  initKeyboard();
  applyFilters();
  fitFiltered();
  placeNavIndicator(true);

  const urlId = getUrlStation();
  let first = urlId ? state.stations.find((s) => s.station_id === urlId) : null;
  if (!first) {
    first = state.stations
      .filter((s) => s.status === 'ok')
      .sort((a, b) => (numberValue(b.n_events) || 0) - (numberValue(a.n_events) || 0))[0]
      || state.stations[0];
  }
  if (first) selectStation(first.station_id, false);

  window.onHuffLanguageChange = rerenderForLanguage;
  hideLoading();
  initWelcomeModal();
}

init().catch((error) => {
  console.error(error);
  hideLoading();
  setText('selectedTitle', t('loadError'));
  setText('selectedSubtitle', error.message || String(error));
});
