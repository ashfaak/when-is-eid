import './styles.css';
import empiricalData from './data/empirical_model.json';
import jurisdictionsData from './data/jurisdictions_map.json';
import citiesData from './data/cities.json';
import saStations from './data/sa_stations.json';
import saReports from './data/sa_reports.json';
import saHorizonProfiles from './data/sa_horizon_profiles.json';
import {
  addDaysIso,
  buildHijriYearMonths,
  buildIslamicEvents,
  buildSingleLunarEvent,
  classifyYallopZone,
  computeEidDayProbabilities,
  evaluateCrescent,
  findEmpiricalAnalogs,
  formatDisplayDate,
  formatShortDate,
  formatUtcTime,
  HIJRI_MONTH_SHORT,
  MAX_HIJRI_YEAR,
  MIN_HIJRI_YEAR,
  predictNakedEyeProb,
  stepHijriMonth,
  yallopZoneLabel,
} from './astronomy.js';
import { formatLocalTime } from './timezones.js';
import { EidMapController, FLAT_BANDS, HistoryMapController, YALLOP_BANDS } from './map.js';
import { renderEmpiricalScatter } from './scatter.js';

const { events, historicEvents, upcomingEvents, nextEventId, nextEidId, defaultEventId } = buildIslamicEvents(
  new Date(),
  empiricalData.historical_observations
);

const obsByKeyMap = new Map(
  empiricalData.historical_observations.map((o) => [`${o.hy}-${o.hm}`, o])
);

const sortedHistory = [...empiricalData.historical_observations].sort((a, b) =>
  b.ev.localeCompare(a.ev)
);

const DEFAULT_SA_SELECTION = {
  name: 'South Africa (National COSSA Network)',
  country: 'South Africa',
  iso: '710',
  lat: -29.0,
  lon: 24.5,
  elevation_m: 340,
  zone: 'local_sighting',
  zoom: 5,
};

const initialEvent = events.find((e) => e.id === defaultEventId) || upcomingEvents[0] || events[0];
const savedUiMode = (() => {
  try {
    return localStorage.getItem('when_is_eid_ui_mode') === 'expert' ? 'expert' : 'simple';
  } catch {
    return 'simple';
  }
})();

const state = {
  uiMode: savedUiMode, // 'simple' | 'expert'
  viewMode: 'forecast', // 'forecast' | 'history'
  eventId: initialEvent.id,
  activeEvent: initialEvent,
  popoverYear: initialEvent.hijriYear,
  eveningIdx: 0, // 0 = Evening 1 (29th), 1 = Evening 2 (30th)
  surfaceMode: 'yallop',
  heatmapEnabled: true,
  showStations: true,
  showReports: false,
  showJurisdictions: false,
  showArcs: false,
  selectedHistoryKey: sortedHistory[0] ? `${sortedHistory[0].hy}-${sortedHistory[0].hm}` : null,
  histShowReports: false,
  selection: { ...DEFAULT_SA_SELECTION, lat: -33.9178, lon: 18.4028 },
};

const dom = {
  app: document.getElementById('app'),
  forecastControls: document.getElementById('forecast-controls'),
  forecastView: document.getElementById('forecast-view'),
  historyView: document.getElementById('history-view'),
  eventSelect: document.getElementById('event-select'),
  btnPrevMonth: document.getElementById('btn-prev-month'),
  btnNextMonth: document.getElementById('btn-next-month'),
  btnAllMonths: document.getElementById('btn-all-months'),
  monthPopover: document.getElementById('month-popover'),
  mpPrevYear: document.getElementById('mp-prev-year'),
  mpNextYear: document.getElementById('mp-next-year'),
  mpYearInput: document.getElementById('mp-year-input'),
  mpJumpEid: document.getElementById('mp-jump-eid'),
  mpMonthGrid: document.getElementById('mp-month-grid'),
  searchInput: document.getElementById('location-search'),
  searchResults: document.getElementById('search-results'),
  clearSearch: document.getElementById('clear-search'),
  lblEvening: document.getElementById('lbl-evening'),
  btnEv1: document.getElementById('btn-ev1'),
  btnEv2: document.getElementById('btn-ev2'),
  btnUiSimple: document.getElementById('btn-ui-simple'),
  btnUiExpert: document.getElementById('btn-ui-expert'),
  btnHistory: document.getElementById('btn-history'),
  btnMethodology: document.getElementById('btn-methodology'),
  btnAcknowledgements: document.getElementById('btn-acknowledgements'),
  modal: document.getElementById('methodology-modal'),
  modalCloseBtn: document.getElementById('modal-close-btn'),
  modalCloseBg: document.getElementById('modal-close-bg'),
  methodologyBody: document.getElementById('methodology-body'),
  ackModal: document.getElementById('acknowledgements-modal'),
  ackCloseBtn: document.getElementById('ack-close-btn'),
  ackCloseBg: document.getElementById('ack-close-bg'),
  ackBody: document.getElementById('acknowledgements-body'),
  heroEyebrow: document.getElementById('hero-eyebrow'),
  heroTitle: document.getElementById('hero-title'),
  btnBackToEid: document.getElementById('btn-back-to-eid'),
  heroVerdict: document.getElementById('hero-verdict'),
  heroHistoricDetail: document.getElementById('hero-historic-detail'),
  adhaTimeline: document.getElementById('adha-timeline'),
  heroPlainReason: document.getElementById('hero-plain-reason'),
  simpleSkyTitle: document.getElementById('simple-sky-title'),
  simpleSkyDatePill: document.getElementById('simple-sky-date-pill'),
  simpleSkyGrid: document.getElementById('simple-sky-grid'),
  btnExpandExpert: document.getElementById('btn-expand-expert'),
  jurisdictionBadge: document.getElementById('jurisdiction-badge'),
  selectedLocationLine: document.getElementById('selected-location-line'),
  eidDaysContainer: document.getElementById('eid-days-container'),
  ruleExplanation: document.getElementById('rule-explanation'),
  analogSummaryPill: document.getElementById('analog-summary-pill'),
  analogDescription: document.getElementById('analog-description'),
  scatterContainer: document.getElementById('scatter-container'),
  analogList: document.getElementById('analog-list'),
  yallopPill: document.getElementById('yallop-pill'),
  metricsGrid: document.getElementById('metrics-grid'),
  stationsTitle: document.getElementById('stations-title'),
  stationsCountPill: document.getElementById('stations-count-pill'),
  stationsList: document.getElementById('stations-list'),
  mapCaption: document.getElementById('map-caption'),
  btnToggleLayers: document.getElementById('btn-toggle-layers'),
  layerPanel: document.getElementById('layer-panel'),
  modeYallop: document.getElementById('mode-yallop'),
  modeContinuous: document.getElementById('mode-continuous'),
  modeQuantized: document.getElementById('mode-quantized'),
  lblChkJurisdictions: document.getElementById('lbl-chk-jurisdictions'),
  chkHeatmap: document.getElementById('chk-heatmap'),
  chkStations: document.getElementById('chk-stations'),
  chkReports: document.getElementById('chk-reports'),
  chkJurisdictions: document.getElementById('chk-jurisdictions'),
  chkArcs: document.getElementById('chk-arcs'),
  mapLegend: document.getElementById('map-legend'),
  // History view DOM
  historyKpis: document.getElementById('history-kpis'),
  histPillAll: document.getElementById('hist-pill-all'),
  histPillEids: document.getElementById('hist-pill-eids'),
  histFilterMonth: document.getElementById('hist-filter-month'),
  histFilterOutcome: document.getElementById('hist-filter-outcome'),
  histFilterSearch: document.getElementById('hist-filter-search'),
  histChkReports: document.getElementById('hist-chk-reports'),
  histGpsLabel: document.getElementById('hist-gps-label'),
  histOptAll: document.getElementById('hist-opt-all'),
  historyArchiveTitle: document.getElementById('history-archive-title'),
  histScatterTitle: document.getElementById('hist-scatter-title'),
  histCountPill: document.getElementById('hist-count-pill'),
  historyTableBody: document.getElementById('history-table-body'),
  historyDetailCard: document.getElementById('history-detail-card'),
  histSelectedPill: document.getElementById('hist-selected-pill'),
  historyScatterContainer: document.getElementById('history-scatter-container'),
  histMapDatePill: document.getElementById('hist-map-date-pill'),
  appTooltip: document.getElementById('app-tooltip'),
};

let historyMapCtrl = null;

function normalizeText(s) {
  return String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function populateEventDropdown() {
  dom.eventSelect.innerHTML = '';
  const upcomingGroup = document.createElement('optgroup');
  upcomingGroup.label = 'Upcoming Ramadan & Eid';
  for (const ev of upcomingEvents) {
    const opt = document.createElement('option');
    opt.value = ev.id;
    opt.textContent = ev.label;
    if (ev.id === state.eventId) opt.selected = true;
    upcomingGroup.appendChild(opt);
  }
  dom.eventSelect.appendChild(upcomingGroup);

  if (historicEvents.length) {
    const histGroup = document.createElement('optgroup');
    histGroup.label = 'Past Year — Historic Sightings';
    for (const ev of historicEvents) {
      const opt = document.createElement('option');
      opt.value = ev.id;
      opt.textContent = ev.label;
      if (ev.id === state.eventId) opt.selected = true;
      histGroup.appendChild(opt);
    }
    dom.eventSelect.appendChild(histGroup);
  }
}

populateEventDropdown();

const mapCtrl = new EidMapController({
  containerId: 'map',
  modelParams: empiricalData.model,
  jurisdictionsData,
  saStations,
  saReports,
  onSelectLocation: (loc) => selectLocation(loc, loc.is_sa_station ? 9 : 7),
  onSelectCountry: (countryMeta) => {
    selectLocation(
      {
        name: countryMeta.name,
        country: countryMeta.name,
        iso: countryMeta.iso,
        lat: countryMeta.center[0],
        lon: countryMeta.center[1],
        elevation_m: 0,
        zone: countryMeta.zone,
        authority: countryMeta.authority,
        rule_summary: countryMeta.rule_summary,
      },
      countryMeta.zoom || 5
    );
  },
  onResetCustomPoint: () => resetToSouthAfrica(),
});

function resetToSouthAfrica() {
  state.selection = { ...DEFAULT_SA_SELECTION };
  dom.searchInput.value = 'South Africa';
  dom.searchResults.classList.add('hidden');
  mapCtrl.setActiveCountry('710');
  mapCtrl.resetView(-29.0, 24.5, 5);
  renderAll();
}

function getCurrentEvent() {
  return state.activeEvent || events.find((e) => e.id === state.eventId) || upcomingEvents[0] || events[0];
}

function syncEventDropdownSelection(ev) {
  const existingCustom = document.getElementById('custom-month-group');
  if (existingCustom) existingCustom.remove();
  const isStandard = events.some((e) => e.id === ev.id);
  if (!isStandard) {
    const grp = document.createElement('optgroup');
    grp.id = 'custom-month-group';
    grp.label = 'Selected Hijri Month';
    const opt = document.createElement('option');
    opt.value = ev.id;
    opt.textContent = ev.label;
    opt.selected = true;
    grp.appendChild(opt);
    dom.eventSelect.appendChild(grp);
  } else {
    dom.eventSelect.value = ev.id;
  }
}

function closeMonthPopover() {
  dom.monthPopover.classList.add('hidden');
  dom.btnAllMonths.setAttribute('aria-expanded', 'false');
}

const SOURCE_LABELS = {
  wifaq_sa: 'Wifaqul Ulama SA',
  mcw: 'MCW',
  icop: 'ICOP',
  hilalwatch_za: 'HilalWatchZA',
  icouk: 'ICOUK',
};

function formatSourceList(srcArr) {
  return (srcArr || []).map((s) => SOURCE_LABELS[s] || s).join(', ') || 'Historical archive';
}

function getHistoricSightingMeta(obs) {
  const matchingReports = saReports.filter((r) => r.m === obs.ev || r.d === obs.ev);
  const observers = [...(obs.obs || [])];
  const seenObs = new Set(observers.map((n) => n.toLowerCase()));
  const reportList = obs.sighted
    ? matchingReports.filter((r) => r.vis && r.vis !== 'none').concat(matchingReports.filter((r) => !r.vis || r.vis === 'none'))
    : matchingReports;
  for (const r of reportList) {
    if (r.by && !seenObs.has(r.by.toLowerCase())) {
      seenObs.add(r.by.toLowerCase());
      observers.push(r.by);
    }
  }
  const cities = [...(obs.cities || [])];
  const seenCities = new Set(cities.map((c) => c.toLowerCase()));
  for (const r of reportList) {
    if (r.loc && !seenCities.has(r.loc.toLowerCase())) {
      seenCities.add(r.loc.toLowerCase());
      cities.push(r.loc);
    }
  }
  return {
    observers,
    cities,
    sourcesText: formatSourceList(obs.src),
  };
}

function buildHistoricSightingHtml(obs) {
  const { observers, cities, sourcesText } = getHistoricSightingMeta(obs);
  const statusText = obs.sighted
    ? `Confirmed sighted on ${formatShortDate(obs.ev)}`
    : `Not sighted on ${formatShortDate(obs.ev)} (completed 30 days)`;
  const whoLabel = obs.sighted ? 'Observed / reported by' : 'Reported by';
  const whoHtml = observers.length
    ? `<div class="historic-detail-row"><strong>${whoLabel}:</strong> ${observers.join(', ')}</div>`
    : `<div class="historic-detail-row"><strong>Recorded by:</strong> ${sourcesText}</div>`;
  const whereText = cities.length
    ? cities.join(', ')
    : 'South Africa (national bulletin)';
  const sourcesRow = observers.length
    ? `<div class="historic-detail-row"><strong>Sources:</strong> ${sourcesText}</div>`
    : '';
  const conflictHtml = obs.conflict
    ? `<div class="historic-conflict-note"><strong>Source conflict:</strong> ${obs.conflict} (resolved by source precedence).</div>`
    : '';
  return `
    <div class="historic-detail-status">${statusText}</div>
    ${whoHtml}
    <div class="historic-detail-row"><strong>Where:</strong> ${whereText}</div>
    ${sourcesRow}
    ${conflictHtml}
  `;
}

function formatProbPct(pctVal) {
  return state.uiMode === 'simple' ? `${Math.round(pctVal)}%` : `${pctVal.toFixed(1)}%`;
}

function renderMonthPopover(year) {
  const clamped = Math.max(MIN_HIJRI_YEAR, Math.min(MAX_HIJRI_YEAR, Number(year) || getCurrentEvent().hijriYear));
  state.popoverYear = clamped;
  dom.mpYearInput.value = String(clamped);
  const months = buildHijriYearMonths(clamped, new Date(), empiricalData.historical_observations);
  const cur = getCurrentEvent();
  dom.mpMonthGrid.innerHTML = '';
  for (const ev of months) {
    const btn = document.createElement('button');
    btn.type = 'button';
    const isActive = cur.hijriYear === ev.hijriYear && cur.monthNum === ev.monthNum;
    btn.className = `month-tile ${ev.isMajorEvent ? 'major-month' : ''} ${isActive ? 'active' : ''}`;
    const shortMonth = HIJRI_MONTH_SHORT[ev.monthNum] || ev.monthName;
    const gregYear = Number(ev.day1Date.slice(0, 4));
    const tagDate = new Date(ev.day1Date + 'T00:00:00Z').toLocaleDateString('en-US', {
      month: 'short',
      year: gregYear < 1950 || gregYear > 2099 ? 'numeric' : '2-digit',
      timeZone: 'UTC',
    });
    btn.innerHTML = `
      <strong>${shortMonth}</strong>
      <span class="month-tile-sub">${tagDate}</span>
      ${ev.hasHistory ? '<span class="month-hist-dot" title="Verified South African history stored"></span>' : ''}
    `;
    btn.title = `${ev.label}${ev.hasHistory ? ' · Historical SA outcome stored' : ''}`;
    btn.addEventListener('click', () => selectEvent(ev));
    dom.mpMonthGrid.appendChild(btn);
  }
}

function selectEvent(ev) {
  state.eventId = ev.id;
  state.activeEvent = ev;
  state.popoverYear = ev.hijriYear;
  syncEventDropdownSelection(ev);
  closeMonthPopover();
  renderAll();
}

function jumpToNextEid() {
  const target = events.find((e) => e.id === nextEidId) || events.find((e) => e.id === defaultEventId) || events[0];
  if (target) selectEvent(target);
}

function getZoneLabel(zone) {
  return jurisdictionsData.zones[zone]?.label || 'Local Sighting';
}

function selectLocation(loc, zoom = 6) {
  state.selection = { ...loc };
  dom.searchInput.value = loc.country === loc.name ? loc.name : `${loc.name}, ${loc.country}`;
  dom.searchResults.classList.add('hidden');
  mapCtrl.setActiveCountry(loc.iso || null);
  mapCtrl.focusLocation(loc.lat, loc.lon, zoom, loc.name, { isCustom: Boolean(loc.isCustom) });
  renderAll();
}

function buildSearchIndex() {
  const countryEntries = jurisdictionsData.countries.map((c) => ({
    kind: 'country',
    label: c.name,
    sub: `${c.zone_label} · ${c.authority}`,
    searchKey: normalizeText(`${c.name} ${c.iso === '792' ? 'turkey' : ''} ${c.authority}`),
    payload: {
      name: c.name,
      country: c.name,
      iso: c.iso,
      lat: c.center[0],
      lon: c.center[1],
      elevation_m: 0,
      zone: c.zone,
      authority: c.authority,
      rule_summary: c.rule_summary,
      zoom: c.zoom || 5,
    },
  }));

  const cityEntries = citiesData.map((city) => ({
    kind: city.is_sa_station ? 'station' : 'city',
    label: `${city.name}, ${city.country}`,
    sub: city.is_sa_station
      ? `COSSA/SA Station · ${city.elevation_m}m ASL · ${city.organization}`
      : `${getZoneLabel(city.zone)} · ${city.lat.toFixed(2)}°, ${city.lon.toFixed(2)}°`,
    searchKey: normalizeText(
      `${city.name} ${city.city || ''} ${city.country} ${city.iso === '792' ? 'turkey' : ''} ${city.province || ''}`
    ),
    payload: {
      ...city,
      zoom: city.is_sa_station ? 10 : 8,
    },
  }));

  return [...countryEntries, ...cityEntries];
}

const searchIndex = buildSearchIndex();

function handleSearchInput() {
  const q = normalizeText(dom.searchInput.value.trim());
  if (!q) {
    dom.searchResults.classList.add('hidden');
    return;
  }
  const hits = searchIndex
    .filter((item) => item.searchKey.includes(q))
    .sort((a, b) => {
      const aStarts = normalizeText(a.label).startsWith(q) ? 0 : 1;
      const bStarts = normalizeText(b.label).startsWith(q) ? 0 : 1;
      if (aStarts !== bStarts) return aStarts - bStarts;
      if (a.kind !== b.kind && a.kind === 'country') return -1;
      return a.label.localeCompare(b.label);
    })
    .slice(0, 14);

  if (!hits.length) {
    dom.searchResults.innerHTML = `<div class="search-item"><span>No matching country or city</span></div>`;
    dom.searchResults.classList.remove('hidden');
    return;
  }

  dom.searchResults.innerHTML = '';
  for (const hit of hits) {
    const row = document.createElement('div');
    row.className = 'search-item';
    row.innerHTML = `<span>${hit.label}</span><small>${hit.kind === 'country' ? 'Country' : hit.kind === 'station' ? 'SA Station' : 'City'}</small>`;
    row.addEventListener('click', () => selectLocation(hit.payload, hit.payload.zoom));
    dom.searchResults.appendChild(row);
  }
  dom.searchResults.classList.remove('hidden');
}

function renderLegend() {
  const isSimple = state.uiMode === 'simple';
  let modeHtml;
  if (state.surfaceMode === 'yallop') {
    const title = isSimple ? 'Visibility Zones' : 'Yallop Visibility Bands';
    modeHtml = `<div><strong>${title}</strong></div>
       <div class="flat-legend-list">
         ${YALLOP_BANDS.map((b) => {
           const txt = isSimple ? b.label.replace(/^[A-E]\s*—\s*/, '') : b.label;
           return `<div class="zone-dot-item" data-tip="${b.title}"><span class="zone-dot" style="background:${b.color};border-radius:2px"></span>${txt}</div>`;
         }).join('')}
       </div>`;
  } else if (state.surfaceMode === 'quantized') {
    const title = isSimple ? 'Detailed Visibility Zones' : 'Flat Visibility Bands';
    modeHtml = `<div><strong>${title}</strong></div>
       <div class="flat-legend-list">
         ${FLAT_BANDS.map(
           (b) => `<div class="zone-dot-item" data-tip="${b.pctRange} local single-site naked-eye sighting probability"><span class="zone-dot" style="background:${b.color};border-radius:2px"></span>${b.label}</div>`
         ).join('')}
       </div>`;
  } else {
    const title = isSimple ? 'Sighting Chance %' : 'Continuous Empirical Naked-Eye Probability';
    modeHtml = `<div><strong>${title}</strong></div>
       <div class="legend-gradient"></div>
       <div class="legend-ticks"><span>0% (Below limit)</span><span>50%</span><span>100%</span></div>`;
  }

  const zoneHtml = state.showJurisdictions
    ? `<div class="zone-legend-grid">
         <div class="zone-dot-item"><span class="zone-dot" style="background:#14965a"></span>Local Sighting</div>
         <div class="zone-dot-item"><span class="zone-dot" style="background:#38bdf8"></span>Follows Saudi</div>
         <div class="zone-dot-item"><span class="zone-dot" style="background:#a855f7"></span>Türkiye / ECFR</div>
         <div class="zone-dot-item"><span class="zone-dot" style="background:#d9a742"></span>Regional Criteria</div>
         <div class="zone-dot-item"><span class="zone-dot" style="background:#ec4899"></span>Split Communities</div>
       </div>`
    : '';

  dom.mapLegend.innerHTML = modeHtml + zoneHtml;
}

function getPlainVisibilityText(yZone) {
  switch (yZone) {
    case 'A': return 'Easy to spot with naked eye';
    case 'B': return 'Visible if sky is very clear';
    case 'C': return 'May need binoculars to find';
    case 'D': return 'Needs binoculars or telescope';
    case 'E':
    case 'F':
    default:
      return 'Too faint to see tonight';
  }
}

function getHeroVerdictText(ev, result, isOfficialSaCheck) {
  const [d1, d2] = result.days;
  const prefix = ev.eidType === 'adha' ? 'Eid al-Adha: ' : '';
  if (isOfficialSaCheck && ev.historicSaDate) {
    return `${prefix}Observed on ${formatDisplayDate(ev.historicSaDate)}`;
  }
  const p1 = d1.probability * 100;
  const p2 = d2.probability * 100;
  if (p1 >= 85) return `${prefix}Most likely ${d1.displayDate}`;
  if (p2 >= 85) return `${prefix}Most likely ${d2.displayDate}`;
  if (p1 >= 60) return `${prefix}Likely ${d1.displayDate} (${p2.toFixed(0)}% chance of ${d2.weekday})`;
  if (p2 >= 60) return `${prefix}Likely ${d2.displayDate} (${p1.toFixed(0)}% chance of ${d1.weekday})`;
  return `${prefix}Too close to call — ${d1.weekday} or ${d2.weekday}`;
}

function getPlainReasonText(ev, sel, result) {
  const p1 = result.days[0].probability;
  const isSa = sel.iso === '710' || sel.country === 'South Africa';
  if (ev.eidType === 'adha') {
    const ev1Short = formatShortDate(ev.evening1);
    const ms1 = formatShortDate(ev.monthStart1);
    const ms2 = formatShortDate(ev.monthStart2);
    const eid1 = formatShortDate(ev.day1Date);
    const eid2 = formatShortDate(ev.day2Date);
    if (sel.zone === 'follow_turkey_diyanet') {
      return p1 >= 0.5
        ? `Follows Türkiye / ECFR global calculation: the moon meets the rule on ${ev1Short}, starting Dhul Hijjah on ${ms1} and placing Eid al-Adha 10 days later on ${eid1}.`
        : `Follows Türkiye / ECFR global calculation: the moon does not meet the rule on ${ev1Short}, so Dhul Qadah completes 30 days, starting Dhul Hijjah on ${ms2} and Eid al-Adha on ${eid2}.`;
    }
    if (sel.zone === 'follow_saudi') {
      return p1 >= 0.5
        ? `Follows Saudi Arabia: the crescent sets after the sun in Makkah on ${ev1Short}, pointing to 1st Dhul Hijjah on ${ms1} and Eid al-Adha 10 days later.`
        : `Follows Saudi Arabia: the crescent is unlikely to be visible in Makkah on ${ev1Short}, pointing to 1st Dhul Hijjah on ${ms2} and Eid al-Adha on ${eid2}.`;
    }
    if (p1 >= 0.7) {
      return `The crescent looks bright enough for ${isSa ? 'South African observers' : 'local observers'} on ${ev1Short}, which starts Dhul Hijjah on ${ms1} and puts Eid al-Adha 10 days later on ${eid1}.`;
    }
    if (p1 >= 0.35) {
      return `The ${ev1Short} sighting night sits on the borderline—if seen, 1st Dhul Hijjah is ${ms1} (Eid ${eid1}); otherwise 1st Dhul Hijjah is ${ms2} (Eid ${eid2}).`;
    }
    return `The crescent will likely be too faint on ${ev1Short}, so Dhul Qadah probably completes 30 days—making 1st Dhul Hijjah ${ms2} and Eid al-Adha 10 days later on ${eid2}.`;
  }
  const subject = ev.shortLabel;
  if (sel.zone === 'follow_turkey_diyanet') {
    return p1 >= 0.5
      ? `Follows Türkiye / ECFR global calculation: the moon meets the rule on the 29th evening, so ${subject} starts on the first date.`
      : `Follows Türkiye / ECFR global calculation: the moon does not meet the rule anywhere on Earth on the 29th evening, so the previous month completes 30 days.`;
  }
  if (sel.zone === 'follow_saudi') {
    return p1 >= 0.5
      ? `Follows Saudi Arabia: the crescent sets after the sun following New Moon in Makkah on the 29th evening.`
      : `Follows Saudi Arabia: the moon is unlikely to be visible in Makkah on the 29th evening, so the month likely completes 30 days.`;
  }
  if (p1 >= 0.7) {
    return `The crescent looks bright enough for ${isSa ? 'South African observers' : 'local observers'} to spot on the 29th evening in clear skies.`;
  }
  if (p1 >= 0.35) {
    return `This evening sits right on the borderline—clear weather and sharp eyes could go either way, so wait for official announcements.`;
  }
  return `The crescent will likely be too faint to spot on the 29th evening, so the previous month will probably complete 30 days.`;
}

function getHeroEyebrow(ev) {
  if (ev.eidType === 'month') return ev.isHistoric ? 'PAST LUNAR MONTH' : 'LUNAR MONTH FORECAST';
  if (ev.isHistoric) return 'HISTORIC SIGHTING';
  if (ev.id === nextEidId) return 'NEXT RELEVANT EID';
  if (ev.id === nextEventId && ev.eidType === 'ramadan') return 'NEXT RELEVANT EVENT';
  if (ev.eidType === 'ramadan') return 'FUTURE RAMADAN';
  return 'FUTURE EID';
}

function applyUiModeLabels() {
  const isSimple = state.uiMode === 'simple';
  dom.app.dataset.uiMode = state.uiMode;
  dom.btnUiSimple.classList.toggle('active', isSimple);
  dom.btnUiExpert.classList.toggle('active', !isSimple);
  dom.lblEvening.textContent = isSimple ? 'Check Sky On' : 'Observation Evening';
  dom.btnEv1.textContent = isSimple ? '1st Night (29th)' : '29th Evening';
  dom.btnEv2.textContent = isSimple ? 'Next Night (30th)' : '30th Evening';
  dom.modeYallop.textContent = isSimple ? 'Visibility Zones' : 'Yallop Bands';
  dom.modeQuantized.textContent = isSimple ? 'Detailed Zones' : 'Flat Bands';
  dom.modeContinuous.textContent = isSimple ? 'Chance %' : 'Continuous %';
  dom.lblChkJurisdictions.textContent = isSimple ? 'Country Sighting Rules' : 'Moonsighting Zones (Jurisdictions)';
}

function setUiMode(mode) {
  state.uiMode = mode === 'expert' ? 'expert' : 'simple';
  try {
    localStorage.setItem('when_is_eid_ui_mode', state.uiMode);
  } catch {
    // Ignore storage errors in private browsing
  }
  applyUiModeLabels();
  if (state.viewMode === 'history') {
    renderHistoryView();
  } else {
    renderAll();
  }
}

function renderAll() {
  const ev = getCurrentEvent();
  const sel = state.selection;
  const activeEvening = state.eveningIdx === 0 ? ev.evening1 : ev.evening2;

  const result = computeEidDayProbabilities(ev, sel, empiricalData.model);
  const isSouthAfrica = sel.iso === '710' || sel.country === 'South Africa';
  dom.heroEyebrow.textContent = getHeroEyebrow(ev);
  dom.heroTitle.textContent = ev.shortLabel;
  dom.btnBackToEid.classList.toggle('hidden', ev.eidType !== 'month');
  dom.heroVerdict.textContent = getHeroVerdictText(ev, result, isSouthAfrica && ev.isHistoric);
  dom.heroPlainReason.textContent = getPlainReasonText(ev, sel, result);

  const zone = sel.zone || 'local_sighting';
  dom.jurisdictionBadge.className = `badge badge-${zone}`;
  dom.jurisdictionBadge.textContent = getZoneLabel(zone);
  const isAdha = ev.eidType === 'adha';
  dom.selectedLocationLine.textContent = isAdha
    ? `${sel.name}${sel.country && sel.country !== sel.name ? ` · ${sel.country}` : ''} · Sighting night (29th D.Qad): ${formatShortDate(ev.evening1)}`
    : `${sel.name}${sel.country && sel.country !== sel.name ? ` · ${sel.country}` : ''} · 29th evening: ${ev.evening1}`;

  if (isAdha) {
    const arafah1 = formatShortDate(addDaysIso(ev.day1Date, -1));
    const arafah2 = formatShortDate(addDaysIso(ev.day2Date, -1));
    dom.adhaTimeline.classList.remove('hidden');
    dom.adhaTimeline.innerHTML = `
      <div class="adha-step" data-tip="29th Dhul Qadah evening — the moon sighting night shown on the map and sky card.">
        <span class="adha-step-label has-tip">1. Sighting</span>
        <span class="adha-step-val">${formatShortDate(ev.evening1)}</span>
      </div>
      <span class="adha-arrow" aria-hidden="true">→</span>
      <div class="adha-step" data-tip="1st Dhul Hijjah starts the morning after sighting, or a day later if Dhul Qadah completes 30 days.">
        <span class="adha-step-label has-tip">2. 1st D.Hij</span>
        <span class="adha-step-val">${formatShortDate(ev.monthStart1)}<br/>or ${formatShortDate(ev.monthStart2)}</span>
      </div>
      <span class="adha-arrow" aria-hidden="true">→</span>
      <div class="adha-step is-eid" data-tip="Eid al-Adha is on 10th Dhul Hijjah (10 days after sighting). Day of Arafah (9th) falls the day before: ${arafah1} or ${arafah2}.">
        <span class="adha-step-label has-tip">3. Eid (10th)</span>
        <span class="adha-step-val">${formatShortDate(ev.day1Date)}<br/>or ${formatShortDate(ev.day2Date)}</span>
      </div>
    `;
  } else {
    dom.adhaTimeline.classList.add('hidden');
    dom.adhaTimeline.innerHTML = '';
  }

  dom.btnEv1.title = `Sighting night: ${formatDisplayDate(ev.evening1)}`;
  dom.btnEv2.title = `Next evening: ${formatDisplayDate(ev.evening2)}`;

  const histObs = isSouthAfrica ? obsByKeyMap.get(`${ev.hijriYear}-${ev.monthNum}`) : null;
  if (histObs && ev.isHistoric) {
    dom.heroHistoricDetail.classList.remove('hidden');
    dom.heroHistoricDetail.classList.toggle('not-sighted', !histObs.sighted);
    dom.heroHistoricDetail.innerHTML = buildHistoricSightingHtml(histObs);
  } else {
    dom.heroHistoricDetail.classList.add('hidden');
    dom.heroHistoricDetail.classList.remove('not-sighted');
    dom.heroHistoricDetail.innerHTML = '';
  }

  dom.eidDaysContainer.innerHTML = '';
  const p1Round = Math.round(result.days[0].probability * 100);
  const roundedPcts = [p1Round, 100 - p1Round];
  result.days.forEach((day, idx) => {
    const pct = day.probability * 100;
    const pctText = state.uiMode === 'simple' ? `${roundedPcts[idx]}%` : `${pct.toFixed(1)}%`;
    const isLikely = pct >= 50;
    const barColor = pct >= 70 ? '#14965a' : pct >= 30 ? '#d9a742' : '#64748b';
    const isOfficialSa = isSouthAfrica && ev.historicSaDate === day.dateIso;
    const row = document.createElement('div');
    row.className = `eid-day-row ${isLikely || isOfficialSa ? 'likely' : ''}`;
    row.innerHTML = `
      <div class="eid-day-top">
        <span class="eid-date">${day.displayDate}</span>
        <span class="eid-pct" style="color:${barColor}">${pctText}</span>
      </div>
      <div class="eid-bar-track">
        <div class="eid-bar-fill" style="width:${pct.toFixed(1)}%;background:${barColor}"></div>
      </div>
      <div class="eid-sub">${day.label}${isOfficialSa ? ' · Official SA Date ✓' : ''}</div>
    `;
    dom.eidDaysContainer.appendChild(row);
  });

  const isSpecificSaSite =
    isSouthAfrica && sel.name !== 'South Africa (National COSSA Network)' && sel.name !== 'South Africa';
  if (isSpecificSaSite) {
    const note = document.createElement('div');
    note.className = 'site-vs-national-note';
    const localPctStr = formatProbPct(result.localStationProb1 * 100);
    const nat1Str = state.uiMode === 'simple' ? `${roundedPcts[0]}%` : `${(result.days[0].probability * 100).toFixed(1)}%`;
    const nat2Str = state.uiMode === 'simple' ? `${roundedPcts[1]}%` : `${(result.days[1].probability * 100).toFixed(1)}%`;
    note.innerHTML = `<strong>${sel.name} local horizon:</strong> ${localPctStr} single-site sighting chance · <strong>Official date:</strong> ${nat1Str} / ${nat2Str} (South Africa follows national UUCSA/COSSA consensus across all sites).`;
    dom.eidDaysContainer.appendChild(note);
  }
  dom.ruleExplanation.textContent = result.ruleExplanation;

  const activeMetrics =
    state.eveningIdx === 0
      ? result.saAnchorBest
        ? result.saAnchorBest.metrics
        : result.localEv1
      : result.localEv2;

  const analogsInfo = findEmpiricalAnalogs(activeMetrics?.q, empiricalData.historical_observations, 0.08);
  const localMForSimple = state.eveningIdx === 0 ? result.localEv1 : result.localEv2;
  const simpleYZone = classifyYallopZone(localMForSimple);
  const simpleSunset = formatLocalTime(localMForSimple.sunsetTime, sel);
  dom.simpleSkyTitle.textContent = isAdha ? 'Sighting Sky (1st Dhul Hijjah)' : 'Sky at a Glance';
  dom.simpleSkyDatePill.textContent = formatDisplayDate(activeEvening);
  dom.simpleSkyGrid.innerHTML = `
    <div class="simple-sky-item" data-tip="Local sunset time when observers start scanning the western horizon.">
      <span class="simple-sky-label has-tip">Local Sunset</span>
      <span class="simple-sky-val">${simpleSunset.text}</span>
    </div>
    <div class="simple-sky-item" data-tip="Plain-English summary of whether the crescent can be spotted from your selected spot.">
      <span class="simple-sky-label has-tip">Moon Visibility</span>
      <span class="simple-sky-val">${getPlainVisibilityText(simpleYZone)}</span>
    </div>
    <div class="simple-sky-item" data-tip="How often the crescent was actually spotted in South Africa on past nights with very similar sky conditions.">
      <span class="simple-sky-label has-tip">Past Track Record</span>
      <span class="simple-sky-val">${
        analogsInfo.count > 0
          ? `Seen ${analogsInfo.sightedCount} of ${analogsInfo.count} similar nights`
          : 'No close past matches'
      }</span>
    </div>
  `;

  const skyPrefix = isAdha
    ? `1st Dhul Hijjah sighting sky (${formatDisplayDate(activeEvening)})`
    : `Sky on ${formatDisplayDate(activeEvening)}`;
  if (state.surfaceMode === 'continuous') {
    dom.mapCaption.textContent = `${skyPrefix} · Green = likely seen · Gold = borderline · Red = unlikely`;
  } else {
    dom.mapCaption.textContent = `${skyPrefix} · Green = naked eye · Yellow/Orange = optical aid · Unshaded = not visible`;
  }
  if (analogsInfo.count > 0) {
    const empPct = (analogsInfo.empiricalRate * 100).toFixed(0);
    dom.analogSummaryPill.textContent = `${analogsInfo.sightedCount}/${analogsInfo.count} sighted (${empPct}%)`;
  } else {
    dom.analogSummaryPill.textContent = '0 historical analogs';
  }
  const oldestYr = sortedHistory[sortedHistory.length - 1]?.ev?.slice(0, 4) || '1999';
  const newestYr = sortedHistory[0]?.start?.slice(0, 4) || '2026';
  dom.analogSummaryPill.dataset.tip =
    `Count and percentage of historic South African 29th evenings (${oldestYr}–${newestYr}) whose Yallop q fell within ±0.08 of this evening.`;
  dom.analogDescription.textContent =
    `Evaluated for ${activeEvening} (${state.eveningIdx === 0 ? '29th' : '30th'} evening)${result.saAnchorBest && state.eveningIdx === 0 ? ` at SA best horizon (${result.saAnchorBest.name})` : ''}. Gold diamond = candidate evening; shaded band = similar visibility size (Δq ± ${analogsInfo.usedWindow?.toFixed(2) || '0.08'}).`;

  renderEmpiricalScatter(dom.scatterContainer, empiricalData.historical_observations, activeMetrics, analogsInfo);

  dom.analogList.innerHTML = '';
  for (const a of analogsInfo.analogs.slice(0, 8)) {
    const shortMonth = HIJRI_MONTH_SHORT[a.hm] || a.hname;
    const chip = document.createElement('span');
    chip.className = `analog-chip ${a.sighted ? 'yes' : 'no'}`;
    chip.title = `${a.hname} ${a.hy} AH (${a.ev}) — W=${a.w.toFixed(2)}', ARCV=${a.arcv.toFixed(1)}°, q=${a.sa_best_q.toFixed(2)}`;
    chip.textContent = `${shortMonth} ${a.hy} ${a.sighted ? '✓' : '✕'}`;
    dom.analogList.appendChild(chip);
  }

  const localM = state.eveningIdx === 0 ? result.localEv1 : result.localEv2;
  const yZone = classifyYallopZone(localM);
  const { stationProb } = predictNakedEyeProb(localM, empiricalData.model);
  dom.yallopPill.textContent = `Yallop ${yZone} · ${(stationProb * 100).toFixed(1)}%`;
  dom.yallopPill.dataset.tip =
    'Yallop 1997 visibility zone (A–F) paired with this specific location’s single-site naked-eye sighting probability.';

  const sunsetFmt = formatLocalTime(localM.sunsetTime, sel);
  const moonsetFmt = formatLocalTime(localM.moonsetTime, sel);
  const tzNote = sunsetFmt.ianaTz ? ` (${sunsetFmt.ianaTz}, automatic DST applied)` : ' (nautical longitude estimate)';

  const metricItems = [
    [
      sunsetFmt.isExact ? 'Sunset (Local)' : 'Sunset (Approx Local)',
      sunsetFmt.text,
      `Local solar sunset time on the selected observation evening${tzNote}.`,
    ],
    [
      moonsetFmt.isExact ? 'Moonset (Local)' : 'Moonset (Approx Local)',
      moonsetFmt.text,
      `Local upper-limb moonset time on the selected evening${tzNote}.`,
    ],
    [
      'Lag (Moonset − Sunset)',
      localM.valid ? `${localM.lagMin.toFixed(1)} min` : '—',
      'Minutes between sunset and moonset. Negative lag means the Moon sets before the Sun and cannot be seen.',
    ],
    [
      'Moon Age at Sunset',
      localM.ageHours !== null && localM.ageHours !== undefined ? `${localM.ageHours.toFixed(1)} hrs` : '—',
      'Hours elapsed since geocentric conjunction (astronomical New Moon) at local sunset.',
    ],
    [
      'Crescent Width W',
      localM.valid ? `${localM.wArcmin.toFixed(3)}'` : '—',
      'Topocentric angular thickness of the lit crescent in arcminutes (′). Wider crescents are easier for the naked eye to resolve.',
    ],
    [
      'Arc of Vision (ARCV)',
      localM.valid ? `${localM.arcvDeg.toFixed(2)}°` : '—',
      'Altitude difference between the Moon and Sun at best observation time (sunset + 4/9 of lag). Controls twilight sky brightness.',
    ],
    [
      'Elongation (ARCL)',
      localM.valid ? `${localM.arclDeg.toFixed(2)}°` : '—',
      'Angular separation between the Sun and Moon in degrees. Below the Danjon limit (~6.4°–7°), no lit crescent can form.',
    ],
    [
      'Yallop q / Odeh V',
      localM.valid ? `${localM.q.toFixed(3)} / ${localM.v.toFixed(2)}` : '—',
      'Combined crescent visibility indices balancing ARCV against crescent width W. Higher values indicate an easier naked-eye sighting.',
    ],
    [
      'Conjunction (New Moon)',
      formatUtcTime(localM.conjunctionUtc ? { date: new Date(localM.conjunctionUtc) } : null),
      'Exact UTC instant of geocentric New Moon conjunction (0° ecliptic elongation) for this lunar month.',
    ],
    [
      'Yallop Classification',
      yallopZoneLabel(yZone),
      'Bernard Yallop (1997, HMNAO TN 69) global visibility category A–F based on q.',
    ],
  ];
  dom.metricsGrid.innerHTML = metricItems
    .map(
      ([k, v, tip]) =>
        `<div class="metric-box" data-tip="${tip}"><div class="metric-label has-tip">${k}</div><div class="metric-val">${v}</div></div>`
    )
    .join('');

  dom.stationsList.innerHTML = '';
  const stationRows = saStations
    .map((st) => {
      const m = evaluateCrescent(activeEvening, st.lat, st.lon, st.elevation_m || 0);
      const { stationProb: p } = predictNakedEyeProb(m, empiricalData.model);
      return { st, m, p };
    })
    .sort((a, b) => b.p - a.p);

  for (const { st, m, p } of stationRows) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `station-row ${sel.name === st.name ? 'active' : ''}`;
    const pctColor = p >= 0.7 ? '#34d399' : p >= 0.3 ? '#f2cb6b' : '#9fb0cb';
    btn.innerHTML = `
      <div>
        <div class="station-name">${st.name}</div>
        <div class="station-meta">${st.city} (${st.province}) · ${st.elevation_m}m · Lag ${m.valid ? m.lagMin.toFixed(0) : '—'}m</div>
      </div>
      <div class="station-prob" style="color:${pctColor}">${(p * 100).toFixed(0)}%</div>
    `;
    btn.addEventListener('click', () => {
      selectLocation(
        {
          name: st.name,
          city: st.city,
          country: 'South Africa',
          iso: '710',
          lat: st.lat,
          lon: st.lon,
          elevation_m: st.elevation_m || 0,
          zone: 'local_sighting',
          is_sa_station: true,
        },
        10
      );
    });
    dom.stationsList.appendChild(btn);
  }

  mapCtrl.updateVisibility({
    dateIso: activeEvening,
    mode: state.surfaceMode,
    heatmapEnabled: state.heatmapEnabled,
    showStations: state.showStations,
    showReports: state.showReports,
    showJurisdictions: state.showJurisdictions,
    showArcs: state.showArcs,
  });
  renderLegend();
}

// ---------------------------------------------------------------------------
// Dedicated History Archive Mode (Zero Forecasts)
// ---------------------------------------------------------------------------

function getFilteredHistory() {
  const mf = dom.histFilterMonth.value;
  const of = dom.histFilterOutcome.value;
  const q = normalizeText(dom.histFilterSearch.value.trim());

  return sortedHistory.filter((r) => {
    if (mf === 'eid_ram' && ![9, 10, 12].includes(r.hm)) return false;
    if (mf !== 'all' && mf !== 'eid_ram' && String(r.hm) !== mf) return false;
    if (of === 'sighted' && !r.sighted) return false;
    if (of === 'not_sighted' && r.sighted) return false;
    if (q) {
      const hay = normalizeText(
        `${r.hy} ${r.hname} ${HIJRI_MONTH_SHORT[r.hm] || ''} ${r.ev} ${r.start} ${r.eid || ''} ${(r.cities || []).join(' ')}`
      );
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function renderHistoryKpis() {
  const total = sortedHistory.length;
  const sighted = sortedHistory.filter((r) => r.sighted).length;
  const notSighted = total - sighted;
  const oldest = sortedHistory[sortedHistory.length - 1];
  const newest = sortedHistory[0];
  const multiSrc = sortedHistory.filter((r) => (r.src || []).length >= 2).length;
  if (dom.histOptAll) dom.histOptAll.textContent = `All Hijri Months (${total})`;
  if (dom.historyArchiveTitle) dom.historyArchiveTitle.textContent = `South African Historical Decisions Archive (${oldest?.hy}–${newest?.hy} AH)`;
  if (dom.histScatterTitle) dom.histScatterTitle.textContent = `All ${total} Historical Evenings (W vs ARCV)`;
  if (dom.histGpsLabel) dom.histGpsLabel.textContent = `GPS Field Logs (${saReports.length})`;
  dom.historyKpis.innerHTML = `
    <div class="kpi-chip" data-tip="Total verified monthly South African UUCSA / COSSA / ICOP / MCW / Wifaq / HilalWatchZA crescent decisions stored in the archive."><span class="kpi-label has-tip">Stored Decisions</span><strong>${total}</strong></div>
    <div class="kpi-chip kpi-yes" data-tip="Months where a verified naked-eye crescent sighting was confirmed in South Africa on the 29th evening (29-day preceding month)."><span class="kpi-label has-tip">Sighted on 29th</span><strong>${sighted}</strong></div>
    <div class="kpi-chip kpi-no" data-tip="Months with no confirmed South African sighting on the 29th evening, completing 30 days (Istikmal)."><span class="kpi-label has-tip">Not Sighted (30d)</span><strong>${notSighted}</strong></div>
    <div class="kpi-chip" data-tip="Hijri year range covered by the stored South African observation records."><span class="kpi-label has-tip">Archive Span</span><strong>${oldest?.hy}–${newest?.hy} AH</strong></div>
    <div class="kpi-chip" data-tip="Monthly decisions corroborated by two or more independent archives (reduces single-source dependency)."><span class="kpi-label has-tip">Multi-Source</span><strong>${multiSrc}</strong></div>
    <div class="kpi-chip" data-tip="Individual GPS-tagged South African field observer reports imported from HilalWatchZA."><span class="kpi-label has-tip">GPS Field Logs</span><strong>${saReports.length}</strong></div>
  `;
}

function renderHistoryInspector(obs) {
  if (!obs) return;
  const key = `${obs.hy}-${obs.hm}`;
  dom.histSelectedPill.textContent = `${HIJRI_MONTH_SHORT[obs.hm] || obs.hname} ${obs.hy}`;
  dom.histMapDatePill.textContent = obs.ev;

  const outcomeBadge = obs.sighted
    ? `<span class="badge badge-local_sighting">Sighted on 29th (29d prev) ✓</span>`
    : `<span class="badge badge-split_communities">Not Sighted (30d Istikmal) ✕</span>`;

  const { observers, cities, sourcesText } = getHistoricSightingMeta(obs);
  const citiesStr = cities.length ? cities.join(', ') : 'National bulletin';
  const obsLine = observers.length
    ? `<strong>${obs.sighted ? 'Observed / Reported by' : 'Reported by'}:</strong> ${observers.join(', ')} · `
    : '';
  const conflictHtml = obs.conflict
    ? `<div class="historic-conflict-note"><strong>Source conflict:</strong> ${obs.conflict} (resolved by source precedence).</div>`
    : '';

  dom.historyDetailCard.innerHTML = `
    <div class="card-header">
      <div>
        <div class="eyebrow">STORED HISTORICAL RECORD</div>
        <h2>${obs.hname} ${obs.hy} AH</h2>
      </div>
      ${outcomeBadge}
    </div>
    <div class="location-line">29th Evening: ${formatDisplayDate(obs.ev)} (${obs.ev})</div>
    <div class="metrics-grid">
      <div class="metric-box" data-tip="Official 1st Gregorian date of this Hijri month as declared in South Africa."><div class="metric-label has-tip">1st of Month (SA)</div><div class="metric-val">${obs.start || '—'}</div></div>
      <div class="metric-box" data-tip="${obs.hm === 12 || obs.hm === 10 ? 'Official Eid date celebrated in South Africa for this lunar month.' : 'Best-horizon South African weather hub used to score this evening.'}"><div class="metric-label has-tip">${obs.hm === 12 ? 'Eid al-Adha (10th)' : obs.hm === 10 ? 'Eid al-Fitr (1st)' : 'Anchor Station'}</div><div class="metric-val">${obs.eid || obs.best_st || '—'}</div></div>
      <div class="metric-box expert-only" data-tip="Topocentric Crescent Width (W′) in arcminutes at the best South African horizon."><div class="metric-label has-tip">Crescent Width W′</div><div class="metric-val">${obs.w.toFixed(3)}'</div></div>
      <div class="metric-box expert-only" data-tip="Arc of Vision (vertical Sun–Moon separation at best time) and Elongation (ARCL, angular Sun–Moon separation) in degrees."><div class="metric-label has-tip">ARCV / ARCL</div><div class="metric-val">${obs.arcv.toFixed(2)}° / ${obs.arcl.toFixed(2)}°</div></div>
      <div class="metric-box expert-only" data-tip="Minutes elapsed between local sunset and moonset at the anchor horizon."><div class="metric-label has-tip">Sunset–Moonset Lag</div><div class="metric-val">${obs.lag.toFixed(1)} min</div></div>
      <div class="metric-box expert-only" data-tip="Yallop 1997 (q) and Odeh 2004 (V) empirical visibility indices at South Africa’s best horizon."><div class="metric-label has-tip">Yallop q / Odeh V</div><div class="metric-val">${obs.sa_best_q.toFixed(3)} / ${obs.sa_best_v.toFixed(2)}</div></div>
    </div>
    <p class="rule-note">${obsLine}<strong>Logged Cities:</strong> ${citiesStr} · <strong>Sources:</strong> ${sourcesText}</p>
    ${conflictHtml}
    <button id="btn-open-3d-history" class="btn-3d-launch" type="button">
      🔭 View Historic Sky in 3D (${obs.ev})
    </button>
  `;
  document.getElementById('btn-open-3d-history')?.addEventListener('click', () => {
    const matched = saHorizonProfiles.profiles.find((p) => p.name === obs.best_st)
      || saHorizonProfiles.profiles.find((p) => p.station_id === 'three_anchor_bay')
      || saHorizonProfiles.profiles[0];
    openHorizon3dModal({
      dateIso: obs.ev,
      site: matched,
      historicalOutcome: { sighted: Boolean(obs.sighted), label: `${obs.hname} ${obs.hy} AH` },
    });
  });

  const pointMetrics = { valid: true, wArcmin: obs.w, arcvDeg: obs.arcv, q: obs.sa_best_q };
  renderEmpiricalScatter(dom.historyScatterContainer, sortedHistory, pointMetrics, { usedWindow: 0.05, analogs: [obs] });

  if (!historyMapCtrl) {
    historyMapCtrl = new HistoryMapController({
      containerId: 'history-map',
      modelParams: empiricalData.model,
      saStations,
      saReports,
    });
  }
  requestAnimationFrame(() => {
    historyMapCtrl.map.invalidateSize({ pan: false });
    historyMapCtrl.renderRecord(obs, state.histShowReports);
  });
}

function renderHistoryView() {
  renderHistoryKpis();
  const rows = getFilteredHistory();
  dom.histCountPill.textContent = `${rows.length} of ${sortedHistory.length} records`;

  let selectedObs = rows.find((r) => `${r.hy}-${r.hm}` === state.selectedHistoryKey) || rows[0] || sortedHistory[0];
  if (selectedObs) state.selectedHistoryKey = `${selectedObs.hy}-${selectedObs.hm}`;

  dom.historyTableBody.innerHTML = '';
  for (const r of rows) {
    const k = `${r.hy}-${r.hm}`;
    const tr = document.createElement('tr');
    tr.className = k === state.selectedHistoryKey ? 'active' : '';
    const dateCell = r.eid && r.hm === 12 ? `${r.start} (Eid ${r.eid})` : r.start;
    tr.innerHTML = `
      <td><strong>${HIJRI_MONTH_SHORT[r.hm] || r.hname} ${r.hy}</strong></td>
      <td class="mono-cell">${r.ev}</td>
      <td><span class="outcome-pill ${r.sighted ? 'yes' : 'no'}">${r.sighted ? 'Sighted ✓' : 'Not Sighted ✕'}</span></td>
      <td class="mono-cell">${dateCell || '—'}</td>
      <td class="mono-cell col-astro">${r.w.toFixed(2)}'</td>
      <td class="mono-cell col-astro">${r.arcv.toFixed(1)}°</td>
      <td class="mono-cell col-astro">${r.lag.toFixed(0)}m</td>
      <td class="mono-cell col-astro">${r.sa_best_q.toFixed(2)}</td>
      <td>${(r.cities || []).join(', ') || '—'}</td>
    `;
    tr.addEventListener('click', () => {
      state.selectedHistoryKey = k;
      renderHistoryView();
    });
    dom.historyTableBody.appendChild(tr);
  }
  renderHistoryInspector(selectedObs);
}

function setViewMode(mode) {
  state.viewMode = mode;
  const isHist = mode === 'history';
  dom.forecastView.classList.toggle('hidden', isHist);
  dom.forecastControls.classList.toggle('hidden', isHist);
  dom.historyView.classList.toggle('hidden', !isHist);
  dom.btnHistory.classList.toggle('btn-active-gold', isHist);
  dom.btnHistory.textContent = isHist ? '← Forecasts' : 'History';

  if (isHist) {
    renderHistoryView();
  } else {
    setTimeout(() => mapCtrl.invalidate(), 40);
  }
}

function renderMethodologyModal() {
  const cv = empiricalData.model.cv_metrics;
  const oldest = sortedHistory[sortedHistory.length - 1];
  const newest = sortedHistory[0];
  const oldestYr = oldest?.ev?.slice(0, 4) || '1999';
  const newestYr = newest?.start?.slice(0, 4) || '2026';
  const multiSrc = sortedHistory.filter((r) => (r.src || []).length >= 2).length;
  const binsHtml = empiricalData.calibration_bins
    .map(
      (b) => `<tr>
        <td>${b.label}</td>
        <td>${b.k} / ${b.n}</td>
        <td>${b.empirical_rate !== null ? (b.empirical_rate * 100).toFixed(1) + '%' : '—'}</td>
        <td>${b.predicted_mean !== null ? (b.predicted_mean * 100).toFixed(1) + '%' : '—'}</td>
      </tr>`
    )
    .join('');

  dom.methodologyBody.innerHTML = `
    <p><strong>Empirical Calibration:</strong> Calibrated on <strong>${cv.n_samples}</strong> historic South African 29th-evening decisions (${oldest?.hy}–${newest?.hy} AH / ${oldestYr}–${newestYr}) cross-checked across <strong>5 independent archives</strong> (${cv.n_sighted} sighted, ${cv.n_not_sighted} not sighted; <strong>${multiSrc}</strong> corroborated by ≥2 sources; 0 consecutive-month day-gap anomalies; 0 physical impossibility warnings).</p>
    <ul>
      <li><strong>5-Fold Cross-Validation:</strong> ROC-AUC = <code>${cv.roc_auc}</code> · Accuracy = <code>${(cv.accuracy * 100).toFixed(1)}%</code> · Brier Score = <code>${cv.brier_score}</code></li>
      <li><strong>50% National Sighting Threshold:</strong> <code>q = ${cv.q50_midpoint}</code> (with hard Danjon limit <code>ARCL ≥ 6.4°</code> and <code>lag &gt; 0 min</code>)</li>
    </ul>
    <h3>Empirical Calibration Bins (South Africa ${oldestYr}–${newestYr})</h3>
    <table>
      <thead><tr><th>Visibility Regime</th><th>Sighted / Total</th><th>Observed Rate</th><th>Model Pred</th></tr></thead>
      <tbody>${binsHtml}</tbody>
    </table>
    <h3>How It Works</h3>
    <p><strong>When is Eid</strong> computes continuous topocentric probabilities in the browser via <code>astronomy-engine</code> at viewport resolution, pairs every forecast with historical South African analogs at the same visibility size, and maps global moonsighting jurisdictions.</p>
  `;
}

function renderAcknowledgementsModal() {
  dom.ackBody.innerHTML = `
    <p><strong>When is Eid</strong> builds upon decades of dedicated physical crescent observation, community broadcasting, and open astronomical science across multiple independent archives (so no single archive is a single point of failure):</p>
    <h3>South African Sighting Bodies &amp; Archives</h3>
    <ul>
      <li><a href="https://www.cossa.co.za/" target="_blank" rel="noopener noreferrer">Crescent Observers Society of South Africa (COSSA)</a> — Cape Town <em>maankykers</em> since 1952/1953, naked-eye protocols, and Western Cape vantage points (Signal Hill, Three Anchor Bay, Bakoven, Stellenbosch, Gordon's Bay, Grabouw).</li>
      <li><a href="https://wifaq.org.za/" target="_blank" rel="noopener noreferrer">Wifaqul Ulama South Africa</a> — Official monthly Hilāl announcements and South African Islamic calendars (1442–1448+ AH / 2020–present).</li>
      <li><a href="https://hilalwatch.org.za/" target="_blank" rel="noopener noreferrer">HilalWatchZA</a> — Confirmed South African date and month-length overrides (1443–1448+ AH), horizon profiles, and GPS-tagged sighting reports.</li>
      <li><a href="https://mjc.org.za/" target="_blank" rel="noopener noreferrer">Muslim Judicial Council (MJC)</a> &amp; United Ulama Council of South Africa (UUCSA) — National Hilaal adjudication and community consensus.</li>
      <li><a href="https://jamiat.org.za/" target="_blank" rel="noopener noreferrer">Jamiatul Ulama KwaZulu-Natal</a> &amp; <a href="https://vocfm.co.za/" target="_blank" rel="noopener noreferrer">Voice of the Cape (VOC)</a> — Regional coordination and live 29th-evening broadcasts.</li>
    </ul>
    <h3>Independent Global Sighting Archives &amp; Jurisdiction Data</h3>
    <ul>
      <li><a href="https://www.astronomycenter.net/icop/" target="_blank" rel="noopener noreferrer">International Astronomical Center — ICOP</a> — Islamic Crescents' Observation Project archive of South African observer reports (including early COSSA reports from 1419 AH / 1999 CE) and official national start-date tables (1419–1445 AH).</li>
      <li><a href="https://www.moonsighting.com/" target="_blank" rel="noopener noreferrer">Moonsighting.com / Moonsighting Committee Worldwide (MCW)</a> — Founded by Syed Khalid Shaukat; South African observer archive reports (1429–1445 AH) by Rashid Motala, Dr. Abdurrazak Ebrahim, Abdullah Salie, Mohamed Iqbal Keeka, Shakil Vayani, and Tehseen Raza Hamdani, plus global country jurisdiction classifications.</li>
      <li><a href="https://www.moonsighting.org.uk/" target="_blank" rel="noopener noreferrer">Moon Sighting UK (ICOUK)</a> — Supplementary South African observer sighting reports (1438–1439 AH).</li>
    </ul>
    <h3>Astronomical Models &amp; Open-Source Libraries</h3>
    <ul>
      <li>B. D. Yallop (1997, <em>HMNAO Technical Note No. 69</em>), M. Sh. Odeh (2004/2006, <em>ICOP</em>), and J. A. R. Caldwell &amp; C. D. Laney (2001, <em>SAAO Cape Town</em>).</li>
      <li><a href="https://github.com/cosinekitty/astronomy" target="_blank" rel="noopener noreferrer">astronomy-engine</a> · <a href="https://leafletjs.com/" target="_blank" rel="noopener noreferrer">Leaflet</a> · <a href="https://www.openstreetmap.org/" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> · <a href="https://github.com/topojson/world-atlas" target="_blank" rel="noopener noreferrer">world-atlas</a>.</li>
    </ul>
  `;
}

// Event bindings
dom.eventSelect.addEventListener('change', (e) => {
  const chosen = events.find((ev) => ev.id === e.target.value);
  if (chosen) selectEvent(chosen);
});

dom.btnPrevMonth.addEventListener('click', () => {
  const cur = getCurrentEvent();
  const prev = stepHijriMonth(cur.hijriYear, cur.monthNum, -1);
  selectEvent(buildSingleLunarEvent(prev.hijriYear, prev.monthNum, new Date(), obsByKeyMap));
});

dom.btnNextMonth.addEventListener('click', () => {
  const cur = getCurrentEvent();
  const next = stepHijriMonth(cur.hijriYear, cur.monthNum, 1);
  selectEvent(buildSingleLunarEvent(next.hijriYear, next.monthNum, new Date(), obsByKeyMap));
});

dom.btnAllMonths.addEventListener('click', (e) => {
  e.stopPropagation();
  const opening = dom.monthPopover.classList.contains('hidden');
  if (opening) {
    renderMonthPopover(getCurrentEvent().hijriYear);
    dom.monthPopover.classList.remove('hidden');
    dom.btnAllMonths.setAttribute('aria-expanded', 'true');
  } else {
    closeMonthPopover();
  }
});

dom.mpPrevYear.addEventListener('click', () => {
  renderMonthPopover(Math.max(MIN_HIJRI_YEAR, state.popoverYear - 1));
});
dom.mpNextYear.addEventListener('click', () => {
  renderMonthPopover(Math.min(MAX_HIJRI_YEAR, state.popoverYear + 1));
});
dom.mpYearInput.addEventListener('change', () => {
  const parsed = parseInt(dom.mpYearInput.value, 10);
  if (Number.isFinite(parsed)) renderMonthPopover(parsed);
});
dom.mpYearInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    const parsed = parseInt(dom.mpYearInput.value, 10);
    if (Number.isFinite(parsed)) renderMonthPopover(parsed);
  }
});
dom.mpJumpEid.addEventListener('click', jumpToNextEid);
dom.btnBackToEid.addEventListener('click', jumpToNextEid);

dom.btnUiSimple.addEventListener('click', () => setUiMode('simple'));
dom.btnUiExpert.addEventListener('click', () => setUiMode('expert'));
dom.btnExpandExpert.addEventListener('click', () => setUiMode('expert'));

dom.btnToggleLayers.addEventListener('click', (e) => {
  e.stopPropagation();
  const opening = dom.layerPanel.classList.contains('hidden');
  dom.layerPanel.classList.toggle('hidden', !opening);
  dom.btnToggleLayers.setAttribute('aria-expanded', String(opening));
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    closeMonthPopover();
    dom.layerPanel.classList.add('hidden');
    dom.btnToggleLayers.setAttribute('aria-expanded', 'false');
    dom.modal.classList.add('hidden');
    dom.ackModal.classList.add('hidden');
  }
});

dom.searchInput.addEventListener('input', handleSearchInput);
dom.searchInput.addEventListener('focus', handleSearchInput);
document.addEventListener('click', (e) => {
  if (!e.target.closest('.search-group')) dom.searchResults.classList.add('hidden');
  if (!e.target.closest('.event-picker-wrap')) closeMonthPopover();
});

dom.clearSearch.addEventListener('click', () => resetToSouthAfrica());

dom.btnEv1.addEventListener('click', () => {
  state.eveningIdx = 0;
  dom.btnEv1.classList.add('active');
  dom.btnEv2.classList.remove('active');
  renderAll();
});

dom.btnEv2.addEventListener('click', () => {
  state.eveningIdx = 1;
  dom.btnEv2.classList.add('active');
  dom.btnEv1.classList.remove('active');
  renderAll();
});

function setSurfaceMode(mode) {
  state.surfaceMode = mode;
  dom.modeYallop.classList.toggle('active', mode === 'yallop');
  dom.modeQuantized.classList.toggle('active', mode === 'quantized');
  dom.modeContinuous.classList.toggle('active', mode === 'continuous');
  renderAll();
}

dom.modeYallop.addEventListener('click', () => setSurfaceMode('yallop'));
dom.modeQuantized.addEventListener('click', () => setSurfaceMode('quantized'));
dom.modeContinuous.addEventListener('click', () => setSurfaceMode('continuous'));

dom.chkHeatmap.addEventListener('change', (e) => {
  state.heatmapEnabled = e.target.checked;
  renderAll();
});
dom.chkStations.addEventListener('change', (e) => {
  state.showStations = e.target.checked;
  renderAll();
});
dom.chkReports.addEventListener('change', (e) => {
  state.showReports = e.target.checked;
  renderAll();
});
dom.chkJurisdictions.addEventListener('change', (e) => {
  state.showJurisdictions = e.target.checked;
  renderAll();
});
dom.chkArcs.addEventListener('change', (e) => {
  state.showArcs = e.target.checked;
  renderAll();
});

dom.btnHistory.addEventListener('click', () => {
  setViewMode(state.viewMode === 'forecast' ? 'history' : 'forecast');
});

function syncHistoryPills() {
  const val = dom.histFilterMonth.value;
  dom.histPillAll.classList.toggle('active', val === 'all');
  dom.histPillEids.classList.toggle('active', val === 'eid_ram');
}

dom.histPillAll.addEventListener('click', () => {
  dom.histFilterMonth.value = 'all';
  syncHistoryPills();
  renderHistoryView();
});
dom.histPillEids.addEventListener('click', () => {
  dom.histFilterMonth.value = 'eid_ram';
  syncHistoryPills();
  renderHistoryView();
});
dom.histFilterMonth.addEventListener('change', () => {
  syncHistoryPills();
  renderHistoryView();
});
dom.histFilterOutcome.addEventListener('change', renderHistoryView);
dom.histFilterSearch.addEventListener('input', renderHistoryView);
dom.histChkReports.addEventListener('change', (e) => {
  state.histShowReports = e.target.checked;
  renderHistoryView();
});

dom.btnMethodology.addEventListener('click', () => {
  renderMethodologyModal();
  dom.modal.classList.remove('hidden');
});
dom.modalCloseBtn.addEventListener('click', () => dom.modal.classList.add('hidden'));
dom.modalCloseBg.addEventListener('click', () => dom.modal.classList.add('hidden'));

dom.btnAcknowledgements.addEventListener('click', () => {
  renderAcknowledgementsModal();
  dom.ackModal.classList.remove('hidden');
});
dom.ackCloseBtn.addEventListener('click', () => dom.ackModal.classList.add('hidden'));
dom.ackCloseBg.addEventListener('click', () => dom.ackModal.classList.add('hidden'));

// Floating explainer tooltips
let activeTipTarget = null;
function showTooltipFor(el) {
  const text = el?.dataset?.tip;
  if (!text) return;
  activeTipTarget = el;
  dom.appTooltip.textContent = text;
  dom.appTooltip.classList.remove('hidden');
  const rect = el.getBoundingClientRect();
  const tipRect = dom.appTooltip.getBoundingClientRect();
  let top = rect.top - tipRect.height - 8;
  if (top < 8) top = rect.bottom + 8;
  let left = rect.left + rect.width / 2 - tipRect.width / 2;
  left = Math.max(8, Math.min(window.innerWidth - tipRect.width - 8, left));
  dom.appTooltip.style.top = `${top}px`;
  dom.appTooltip.style.left = `${left}px`;
}
function hideTooltip() {
  activeTipTarget = null;
  dom.appTooltip.classList.add('hidden');
}
document.addEventListener('mouseover', (e) => {
  const el = e.target.closest?.('[data-tip]');
  if (el) showTooltipFor(el);
  else if (activeTipTarget) hideTooltip();
});
document.addEventListener('mouseout', (e) => {
  if (activeTipTarget && (!e.relatedTarget || !activeTipTarget.contains(e.relatedTarget))) {
    hideTooltip();
  }
});
document.addEventListener('scroll', hideTooltip, true);

// ---------------------------------------------------------------------------
// Simulated 3D Horizon View Modal (Lazy-loaded sky3d engine)
// ---------------------------------------------------------------------------
const h3dDom = {
  modal: document.getElementById('horizon3d-modal'),
  closeBtn: document.getElementById('h3d-close-btn'),
  closeBg: document.getElementById('h3d-close-bg'),
  title: document.getElementById('h3d-title'),
  datePill: document.getElementById('h3d-date-pill'),
  stationSelect: document.getElementById('h3d-station-select'),
  viewport: document.getElementById('h3d-viewport'),
  labels: document.getElementById('h3d-labels'),
  binoOverlay: document.getElementById('h3d-bino-overlay'),
  historicBadge: document.getElementById('h3d-historic-badge'),
  loading: document.getElementById('h3d-loading'),
  playBtn: document.getElementById('h3d-play-btn'),
  timeSlider: document.getElementById('h3d-time-slider'),
  timeReadout: document.getElementById('h3d-time-readout'),
  jumpSunset: document.getElementById('h3d-jump-sunset'),
  jumpBest: document.getElementById('h3d-jump-best'),
  snapMoon: document.getElementById('h3d-snap-moon'),
  opt1x: document.getElementById('h3d-opt-1x'),
  opt5x: document.getElementById('h3d-opt-5x'),
  opt10x: document.getElementById('h3d-opt-10x'),
  hazeSlider: document.getElementById('h3d-haze-slider'),
  gridChk: document.getElementById('h3d-grid-chk'),
  telemetry: document.getElementById('h3d-telemetry'),
  btnOpenSimple: document.getElementById('btn-open-3d-simple'),
  btnOpenExpert: document.getElementById('btn-open-3d-expert'),
};

const h3dState = {
  viewer: null,
  dateIso: null,
  activeSite: null,
  localMetrics: null,
  historicalOutcome: null,
  bestOffsetMin: 20,
  playing: false,
  playTimer: null,
  opticalMode: '5x',
};

function populateH3dStations(customLoc = null) {
  h3dDom.stationSelect.innerHTML = '';
  if (customLoc) {
    const opt = document.createElement('option');
    opt.value = '__custom__';
    opt.textContent = `Current Map Point: ${customLoc.name}`;
    h3dDom.stationSelect.appendChild(opt);
  }
  for (const prof of saHorizonProfiles.profiles) {
    const opt = document.createElement('option');
    opt.value = prof.station_id;
    opt.textContent = `${prof.name} (${prof.elevation_m}m · ${prof.city})`;
    h3dDom.stationSelect.appendChild(opt);
  }
}

function stopH3dPlayback() {
  h3dState.playing = false;
  if (h3dState.playTimer) {
    clearInterval(h3dState.playTimer);
    h3dState.playTimer = null;
  }
  if (h3dDom.playBtn) h3dDom.playBtn.textContent = '▶ Play';
}

function updateH3dTelemetry(tel) {
  if (!h3dDom.telemetry || !tel) return;
  const m = h3dState.localMetrics;
  const { stationProb } = m ? predictNakedEyeProb(m, empiricalData.model) : { stationProb: 0 };
  const localClock = formatLocalTime({ date: tel.utcDate }, h3dState.activeSite);
  const offsetMin = Math.round(Number(h3dDom.timeSlider.value) || 0);
  h3dDom.timeReadout.textContent = `T${offsetMin >= 0 ? '+' : ''}${offsetMin}m · ${localClock.text}`;

  const clearCls = tel.occluded ? 'is-warn' : tel.clearanceDeg > 2 ? 'is-good' : '';
  const clearText = tel.occluded
    ? `Blocked (${tel.clearanceDeg.toFixed(1)}°)`
    : `+${tel.clearanceDeg.toFixed(1)}° clear`;

  h3dDom.telemetry.innerHTML = `
    <div class="h3d-tel-box"><div class="h3d-tel-label">Moon Alt / Az</div><div class="h3d-tel-val">${tel.moonAlt.toFixed(1)}° / ${tel.moonAz.toFixed(1)}°</div></div>
    <div class="h3d-tel-box"><div class="h3d-tel-label">DEM Horizon / Clearance</div><div class="h3d-tel-val ${clearCls}">${tel.horizonElevAtMoon.toFixed(2)}° · ${clearText}</div></div>
    <div class="h3d-tel-box"><div class="h3d-tel-label">W′ / ARCV / ARCL</div><div class="h3d-tel-val">${m?.valid ? `${m.wArcmin.toFixed(2)}' / ${m.arcvDeg.toFixed(1)}° / ${m.arclDeg.toFixed(1)}°` : '—'}</div></div>
    <div class="h3d-tel-box"><div class="h3d-tel-label">Lag / Sun Alt</div><div class="h3d-tel-val">${m?.valid ? `${m.lagMin.toFixed(0)}m` : '—'} · ${tel.sunAlt.toFixed(1)}°</div></div>
    <div class="h3d-tel-box"><div class="h3d-tel-label">Yallop q / Site Prob</div><div class="h3d-tel-val">${m?.valid ? `${m.q.toFixed(2)} · ${(stationProb * 100).toFixed(0)}%` : '—'}</div></div>
  `;
}

function setH3dOpticalUi(mode) {
  h3dState.opticalMode = mode;
  h3dDom.opt1x.classList.toggle('active', mode === '1x');
  h3dDom.opt5x.classList.toggle('active', mode === '5x');
  h3dDom.opt10x.classList.toggle('active', mode === '10x');
  h3dDom.binoOverlay.classList.toggle('hidden', mode !== '10x');
  h3dState.viewer?.setOpticalMode(mode);
}

function applyH3dSite(siteObj) {
  if (!siteObj || !h3dState.viewer) return;
  h3dState.activeSite = siteObj;
  const metrics = evaluateCrescent(h3dState.dateIso, siteObj.lat, siteObj.lon, siteObj.elevation_m || 0);
  h3dState.localMetrics = metrics;

  const lag = metrics.valid && metrics.lagMin > 0 ? metrics.lagMin : 45;
  const maxMin = Math.max(45, Math.min(140, Math.round(lag + 12)));
  const bestMin = Math.max(0, Math.min(maxMin, Math.round((4 / 9) * lag)));
  h3dState.bestOffsetMin = bestMin;
  h3dDom.timeSlider.min = '-5';
  h3dDom.timeSlider.max = String(maxMin);
  h3dDom.timeSlider.value = String(bestMin);

  h3dDom.title.textContent = `3D Horizon · ${siteObj.name}`;
  h3dDom.datePill.textContent = formatDisplayDate(h3dState.dateIso);

  const profile = siteObj.horizon_elev_deg ? siteObj : null;
  h3dState.viewer.setSceneContext({
    dateIso: h3dState.dateIso,
    lat: siteObj.lat,
    lon: siteObj.lon,
    elevation_m: siteObj.elevation_m || 0,
    name: siteObj.name,
    profile,
    localMetrics: metrics,
    historicalOutcome: h3dState.historicalOutcome,
  });
  h3dState.viewer.setTimeOffsetMin(bestMin);
  h3dState.viewer.setOpticalMode(h3dState.opticalMode);
}

async function openHorizon3dModal({ dateIso, site, historicalOutcome = null }) {
  stopH3dPlayback();
  h3dState.dateIso = dateIso;
  h3dState.historicalOutcome = historicalOutcome;

  if (historicalOutcome) {
    h3dDom.historicBadge.classList.remove('hidden', 'is-yes', 'is-no');
    h3dDom.historicBadge.classList.add(historicalOutcome.sighted ? 'is-yes' : 'is-no');
    h3dDom.historicBadge.textContent = historicalOutcome.sighted
      ? `Historical SA Outcome: Sighted ✓ (${historicalOutcome.label})`
      : `Historical SA Outcome: Not Sighted · 30d (${historicalOutcome.label})`;
  } else {
    h3dDom.historicBadge.classList.add('hidden');
  }

  const isKnownProfile = Boolean(site && site.station_id);
  populateH3dStations(isKnownProfile ? null : site);
  h3dDom.stationSelect.value = isKnownProfile ? site.station_id : '__custom__';

  h3dDom.modal.classList.remove('hidden');
  h3dDom.loading.classList.remove('hidden');

  if (!h3dState.viewer) {
    const { HorizonViewer } = await import('./sky3d/HorizonViewer.js');
    h3dState.viewer = new HorizonViewer(h3dDom.viewport, {
      labelsEl: h3dDom.labels,
      onTelemetry: updateH3dTelemetry,
    });
  }
  h3dDom.loading.classList.add('hidden');
  requestAnimationFrame(() => {
    h3dState.viewer?.resize();
    applyH3dSite(site || saHorizonProfiles.profiles[0]);
  });
}

function closeHorizon3dModal() {
  stopH3dPlayback();
  h3dDom.modal.classList.add('hidden');
}

function openForecast3d() {
  const ev = getCurrentEvent();
  const activeDate = state.eveningIdx === 0 ? ev.evening1 : ev.evening2;
  const sel = state.selection;
  const matched = saHorizonProfiles.profiles.find((p) => p.name === sel.name);
  const targetSite = matched
    || (sel.name?.startsWith('South Africa')
      ? saHorizonProfiles.profiles.find((p) => p.station_id === 'three_anchor_bay')
      : sel);
  openHorizon3dModal({ dateIso: activeDate, site: targetSite });
}

h3dDom.btnOpenSimple?.addEventListener('click', openForecast3d);
h3dDom.btnOpenExpert?.addEventListener('click', openForecast3d);
h3dDom.closeBtn?.addEventListener('click', closeHorizon3dModal);
h3dDom.closeBg?.addEventListener('click', closeHorizon3dModal);
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !h3dDom.modal.classList.contains('hidden')) closeHorizon3dModal();
});

h3dDom.stationSelect?.addEventListener('change', (e) => {
  const val = e.target.value;
  if (val === '__custom__') {
    applyH3dSite(state.selection);
    return;
  }
  const prof = saHorizonProfiles.profiles.find((p) => p.station_id === val);
  if (prof) applyH3dSite(prof);
});

h3dDom.timeSlider?.addEventListener('input', (e) => {
  h3dState.viewer?.setTimeOffsetMin(Number(e.target.value));
});

h3dDom.playBtn?.addEventListener('click', () => {
  if (h3dState.playing) {
    stopH3dPlayback();
    return;
  }
  h3dState.playing = true;
  h3dDom.playBtn.textContent = '⏸ Pause';
  h3dState.playTimer = setInterval(() => {
    const cur = Number(h3dDom.timeSlider.value);
    const max = Number(h3dDom.timeSlider.max);
    const next = cur >= max ? Number(h3dDom.timeSlider.min) : cur + 1;
    h3dDom.timeSlider.value = String(next);
    h3dState.viewer?.setTimeOffsetMin(next);
  }, 140);
});

h3dDom.jumpSunset?.addEventListener('click', () => {
  stopH3dPlayback();
  h3dDom.timeSlider.value = '0';
  h3dState.viewer?.setTimeOffsetMin(0);
  h3dState.viewer?.snapToSunset();
});
h3dDom.jumpBest?.addEventListener('click', () => {
  stopH3dPlayback();
  h3dDom.timeSlider.value = String(h3dState.bestOffsetMin);
  h3dState.viewer?.setTimeOffsetMin(h3dState.bestOffsetMin);
  h3dState.viewer?.snapToMoon();
});
h3dDom.snapMoon?.addEventListener('click', () => h3dState.viewer?.snapToMoon());

h3dDom.opt1x?.addEventListener('click', () => setH3dOpticalUi('1x'));
h3dDom.opt5x?.addEventListener('click', () => setH3dOpticalUi('5x'));
h3dDom.opt10x?.addEventListener('click', () => setH3dOpticalUi('10x'));

h3dDom.hazeSlider?.addEventListener('input', (e) => h3dState.viewer?.setHaze(Number(e.target.value)));
h3dDom.gridChk?.addEventListener('change', (e) => h3dState.viewer?.setGridVisible(e.target.checked));

// Initial boot
applyUiModeLabels();
dom.searchInput.value = 'South Africa';
mapCtrl.setActiveCountry('710');
mapCtrl.focusLocation(-29.0, 24.5, 5, 'South Africa (COSSA/UUCSA)');
renderAll();
