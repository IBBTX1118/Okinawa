// Active Application State
let currentDayIndex = 0; // 0 = Day 1
let activeWeatherCity = 'naha'; // 'naha' or 'nago'
let currentExchangeRate = 0.215;
let map = null;
let markersLayer = null;
let routePolyline = null;
let movingMarker = null;
let isPlaying = false;
let animFrameId = null;

const TRIP_ID = OKINAWA_TRIP_DATA.meta.tripId || 'travel-template';
const featureFlags = OKINAWA_TRIP_DATA.meta.features || {};
const storage = TravelStorage.create(TRIP_ID);
storage.migrateLegacyKeys();

function isFeatureEnabled(name) {
  return featureFlags[name] !== false;
}

function applyFeatureFlags() {
  const featureSelectors = {
    weather: ['[onclick="toggleWeatherCity()"]'],
    interactiveMap: ['#mapSection'],
    diningGuide: ['#btnLeftTabDining'],
    checklist: ['[onclick*="checklistModal"]', '#checklistModal'],
    taxFreeGuide: ['[onclick*="taxFreeModal"]', '#taxFreeModal'],
    drivingGuide: ['[onclick*="drivingModal"]', '#drivingModal'],
    currencyConverter: ['[onclick*="currencyModal"]', '#currencyModal'],
    customStops: ['[onclick="openAddStopModal()"]', '[onclick="resetDayCustomStops()"]', '#addStopModal'],
    backupRestore: ['[data-feature="backupRestore"]']
  };
  Object.entries(featureSelectors).forEach(([feature, selectors]) => {
    if (isFeatureEnabled(feature)) return;
    selectors.forEach(selector => {
      document.querySelectorAll(selector).forEach(element => {
        element.classList.add('hidden');
        element.setAttribute('aria-hidden', 'true');
      });
    });
  });
}

// Load persisted data with version check to auto-sync upstream itinerary changes
const CURRENT_DATA_VERSION = (typeof OKINAWA_TRIP_DATA !== 'undefined' && OKINAWA_TRIP_DATA.meta && OKINAWA_TRIP_DATA.meta.version) ? OKINAWA_TRIP_DATA.meta.version : '20261204-v3.21';
const savedVersion = storage.get('data-version');
let tripData = null;

try {
  const storedData = storage.get('trip-data');
  if (typeof OKINAWA_TRIP_DATA !== 'undefined') {
    if (!storedData) {
      tripData = JSON.parse(JSON.stringify(OKINAWA_TRIP_DATA));
      storage.setJson('trip-data', tripData);
      storage.set('data-version', CURRENT_DATA_VERSION);
    } else if (savedVersion !== CURRENT_DATA_VERSION) {
      // Version updated: smart merge to preserve user's custom stops while adopting upstream fixes
      const oldData = JSON.parse(storedData);
      tripData = JSON.parse(JSON.stringify(OKINAWA_TRIP_DATA));

      if (oldData && Array.isArray(oldData.days)) {
        oldData.days.forEach(oldDay => {
          const targetDay = tripData.days.find(d => d.day === oldDay.day);
          if (targetDay && Array.isArray(oldDay.waypoints)) {
            // Preserve custom waypoints added by user
            const customWaypoints = oldDay.waypoints.filter(w => w && w.isCustom);
            customWaypoints.forEach(cw => {
              if (!targetDay.waypoints.some(w => w.id === cw.id)) {
                targetDay.waypoints.push(cw);
              }
            });
          }
        });
      }
      storage.setJson('trip-data', tripData);
      storage.set('data-version', CURRENT_DATA_VERSION);
    } else {
      tripData = JSON.parse(storedData);
      if (!tripData || !tripData.days || tripData.days.length === 0) {
        tripData = JSON.parse(JSON.stringify(OKINAWA_TRIP_DATA));
      }
    }
  } else if (storedData) {
    tripData = JSON.parse(storedData);
  }
} catch (e) {
  console.warn('TripData initialization recovery:', e);
  if (typeof OKINAWA_TRIP_DATA !== 'undefined') {
    tripData = JSON.parse(JSON.stringify(OKINAWA_TRIP_DATA));
  }
}

function mergeChecklistWithDefaults(existingChecklists) {
  const result = existingChecklists && typeof existingChecklists === 'object' ? existingChecklists : {};
  const defaultData = OKINAWA_TRIP_DATA.defaultChecklists || {};

  // Essentials: preserve checkmarks + custom items, adopt new default chk-* items
  const essDefaults = defaultData.essentials || [];
  if (!Array.isArray(result.essentials)) {
    result.essentials = JSON.parse(JSON.stringify(essDefaults));
  } else {
    essDefaults.forEach(defItem => {
      const existing = result.essentials.find(it => it.id === defItem.id);
      if (!existing) {
        result.essentials.push(JSON.parse(JSON.stringify(defItem)));
      } else if (existing.text !== defItem.text) {
        existing.text = defItem.text;
      }
    });
  }

  // Shopping: replace legacy shp-* defaults cleanly while preserving shop-* checkmarks & user custom items
  const shopDefaults = defaultData.shopping || [];
  const prevShopping = Array.isArray(result.shopping) ? result.shopping : [];
  const customShopping = prevShopping.filter(it => it && typeof it.id === 'string' && !it.id.startsWith('shp-') && !it.id.startsWith('shop-'));
  result.shopping = [
    ...shopDefaults.map(defItem => {
      const prevMatch = prevShopping.find(it => it && it.id === defItem.id);
      return {
        ...JSON.parse(JSON.stringify(defItem)),
        checked: prevMatch ? Boolean(prevMatch.checked) : Boolean(defItem.checked)
      };
    }),
    ...customShopping
  ];

  return result;
}

let checklists = null;
try {
  const storedChecklists = storage.get('checklists');
  if (typeof OKINAWA_TRIP_DATA !== 'undefined' && OKINAWA_TRIP_DATA.defaultChecklists) {
    if (!storedChecklists) {
      checklists = JSON.parse(JSON.stringify(OKINAWA_TRIP_DATA.defaultChecklists));
      storage.setJson('checklists', checklists);
    } else {
      const parsedChecklists = JSON.parse(storedChecklists);
      const hasLegacyShopping = Array.isArray(parsedChecklists.shopping) && parsedChecklists.shopping.some(it => it && typeof it.id === 'string' && it.id.startsWith('shp-'));
      const needsShoppingMetaSync = Array.isArray(parsedChecklists.shopping) && parsedChecklists.shopping.some(it => it && typeof it.id === 'string' && it.id.startsWith('shop-') && !it.image);
      if (savedVersion !== CURRENT_DATA_VERSION || hasLegacyShopping || needsShoppingMetaSync) {
        checklists = mergeChecklistWithDefaults(parsedChecklists);
        storage.setJson('checklists', checklists);
      } else {
        checklists = parsedChecklists;
      }
    }
  } else if (storedChecklists) {
    checklists = JSON.parse(storedChecklists);
  }
} catch (e) {
  console.warn('Checklists initialization recovery:', e);
  checklists = typeof OKINAWA_TRIP_DATA !== 'undefined' ? JSON.parse(JSON.stringify(OKINAWA_TRIP_DATA.defaultChecklists)) : null;
}
let currentChecklistTab = 'essentials';

// Card Folding & Disclosure State
let collapsedCardIds = new Set();
let isTimelineCollapsedMode = false;

/* =========================================================================
   1. INITIALIZATION ON LOAD
   ========================================================================= */

let currentAshibinaaFloor = '1f';
function openAshibinaaFloorModal(floor = '1f') {
  const modal = document.getElementById('ashibinaaFloorModal');
  if (modal) {
    modal.classList.remove('hidden');
    document.body.style.overflow = 'hidden';
    switchAshibinaaFloor(floor);
  }
}
function closeAshibinaaFloorModal() {
  const modal = document.getElementById('ashibinaaFloorModal');
  if (modal) {
    modal.classList.add('hidden');
    document.body.style.overflow = '';
  }
}
function switchAshibinaaFloor(floor) {
  currentAshibinaaFloor = floor;
  const img = document.getElementById('ashibinaaFloorImg');
  const tab1 = document.getElementById('ashibinaaTab1F');
  const tab2 = document.getElementById('ashibinaaTab2F');
  const storeBar = document.getElementById('ashibinaaStoreBar');

  if (floor === '1f') {
    if (img) img.src = 'ashibinaa-floor-1f.webp';
    if (tab1) tab1.className = 'px-3 py-1 rounded-lg bg-amber-500 text-white shadow-xs transition';
    if (tab2) tab2.className = 'px-3 py-1 rounded-lg text-white/70 hover:text-white transition';
    if (storeBar) storeBar.classList.remove('hidden');
  } else {
    if (img) img.src = 'ashibinaa-floor-2f.webp';
    if (tab2) tab2.className = 'px-3 py-1 rounded-lg bg-amber-500 text-white shadow-xs transition';
    if (tab1) tab1.className = 'px-3 py-1 rounded-lg text-white/70 hover:text-white transition';
    if (storeBar) storeBar.classList.add('hidden');
  }
}

function openSpeedCameraLightbox() {
  const box = document.getElementById('speedCameraLightbox');
  if (box) {
    box.classList.remove('hidden');
    document.body.style.overflow = 'hidden';
  }
}
function closeSpeedCameraLightbox() {
  const box = document.getElementById('speedCameraLightbox');
  if (box) {
    box.classList.add('hidden');
    document.body.style.overflow = '';
  }
}

window.addEventListener('DOMContentLoaded', () => {
  refreshGoogleMapsUrls();
  applyFeatureFlags();
  // 1. Prioritize UI layout rendering (tabs and timeline cards)
  try {
    renderDayTabs();
    renderActiveDay();
  } catch (e) {
    console.error('Day rendering error:', e);
  }

  // 2. Leaflet Map Initialization
  try {
    if (isFeatureEnabled('interactiveMap')) initMap();
  } catch (e) {
    console.error('Leaflet Map init error:', e);
  }

  // 3. Secondary widgets
  try {
    if (isFeatureEnabled('checklist')) initChecklist();
    initEmergencyContacts();
    if (isFeatureEnabled('drivingGuide')) initDrivingModal();
    if (isFeatureEnabled('weather')) fetchLiveWeather();
    registerServiceWorker();
  } catch (e) {
    console.warn('Widget init error:', e);
  }

  // Global Escape key listener to close active modals (topmost lightbox first)
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      const zoomBox = document.getElementById('productZoomLightbox');
      if (zoomBox && !zoomBox.classList.contains('hidden')) {
        closeProductImageModal();
        return;
      }
      const camBox = document.getElementById('speedCameraLightbox');
      if (camBox && !camBox.classList.contains('hidden')) {
        closeSpeedCameraLightbox();
        return;
      }
      const floorBox = document.getElementById('ashibinaaFloorModal');
      if (floorBox && !floorBox.classList.contains('hidden')) {
        closeAshibinaaFloorModal();
        return;
      }
      const openModals = document.querySelectorAll('[id$="Modal"]:not(.hidden)');
      openModals.forEach(m => closeModal(m.id));
    }
  });

  // Invalidate map layout on window resize & scroll to prevent tile tearing
  window.addEventListener('resize', () => {
    if (map) map.invalidateSize();
  });

  let scrollResizeTimer = null;
  window.addEventListener('scroll', () => {
    if (!scrollResizeTimer) {
      scrollResizeTimer = setTimeout(() => {
        if (map) map.invalidateSize({ pan: false });
        scrollResizeTimer = null;
      }, 150);
    }
  }, { passive: true });
});

/* =========================================================================
   2. LEAFLET MAP INITIALIZATION & DAY RENDERING
   ========================================================================= */
function initMap() {
  if (typeof L === 'undefined') {
    console.warn('Leaflet library is not available');
    return;
  }
  const mapEl = document.getElementById('routeMap');
  if (!mapEl) return;

  // Centered on southern Okinawa
  map = L.map('routeMap', {
    center: [26.1850, 127.6650],
    zoom: 12,
    zoomControl: true,
    scrollWheelZoom: false // Prevent mobile scroll capture
  });

  // 100% Free & No API Key Modern Minimalist Map Layers
  // Default: Japan GSI Pale Map (國土地理院・淡色地図 - Cleanest Japanese Minimalist Design)
  const gsiPaleLayer = L.tileLayer('https://cyberjapandata.gsi.go.jp/xyz/pale/{z}/{x}/{y}.png', {
    attribution: '&copy; <a href="https://maps.gsi.go.jp/development/ichiran.html" target="_blank" rel="noopener">國土地理院 (GSI)</a>',
    maxZoom: 18,
    minZoom: 5,
    keepBuffer: 8,
    crossOrigin: true
  });

  // Alternative 1: OSM Japan (Clean vector-style with crisp blue ocean)
  const osmJpLayer = L.tileLayer('https://tile.openstreetmap.jp/{z}/{x}/{y}.png', {
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap JP</a>',
    maxZoom: 18,
    keepBuffer: 8,
    crossOrigin: true
  });

  // Alternative 2: Esri Light Gray Canvas (Ultra-minimal monochromatic gray)
  const esriGrayLayer = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}', {
    attribution: 'Tiles &copy; Esri &mdash; Esri, DeLorme, NAVTEQ',
    maxZoom: 16,
    keepBuffer: 8,
    crossOrigin: true
  });

  // Add default GSI Pale to map
  gsiPaleLayer.addTo(map);

  // Layer Control (Allows user to seamlessly switch between modern minimalist styles)
  const baseMaps = {
    '🌸 淡色極簡 (GSI Pale)': gsiPaleLayer,
    '🌊 現代蔚藍 (OSM Japan)': osmJpLayer,
    '🏢 極簡淺灰 (Esri Gray)': esriGrayLayer
  };
  L.control.layers(baseMaps, null, { position: 'topright', collapsed: true }).addTo(map);

  markersLayer = L.layerGroup().addTo(map);

  // Moving Vehicle Marker (Q-version BMW Z4 Red Convertible)
  const carIcon = L.divIcon({
    className: 'car-div-icon',
    html: `<img loading="lazy" decoding="async" src="car-z4.png" class="moving-car-icon" alt="BMW Z4 紅色敞篷車" style="width: 46px; height: auto; display: block; filter: drop-shadow(0 4px 8px rgba(0,0,0,0.4));">`,
    iconSize: [46, 27],
    iconAnchor: [23, 14]
  });
  movingMarker = L.marker([26.2064, 127.6465], { icon: carIcon, zIndexOffset: 1000 }).addTo(map);

  // Render active day waypoints, polyline, and fit view immediately
  if (tripData && tripData.days && tripData.days[currentDayIndex]) {
    renderMapForDay(tripData.days[currentDayIndex]);
  }
}

function renderMapForDay(dayObj) {
  if (!map) return;
  stopRouteAnimation();

  markersLayer.clearLayers();
  if (routePolyline) {
    map.removeLayer(routePolyline);
  }

  const waypoints = dayObj.waypoints;
  if (!waypoints || waypoints.length === 0) return;

  const points = waypoints.map(w => w.coords);

  // Create Route Line
  routePolyline = L.polyline(points, {
    color: dayObj.themeColor || '#0284c7',
    weight: 4.5,
    opacity: 0.85,
    dashArray: '8, 8',
    smoothFactor: 1
  }).addTo(map);

  // Add Pins
  waypoints.forEach((wp, index) => {
    const pinIcon = L.divIcon({
      className: 'custom-map-div',
      html: `<div class="custom-map-pin" style="background-color: ${wp.color || dayObj.themeColor}; width: 34px; height: 34px; font-size: 13px;">${index + 1}</div>`,
      iconSize: [34, 34],
      iconAnchor: [17, 17]
    });

    const marker = L.marker(wp.coords, { icon: pinIcon }).addTo(markersLayer);

    const popupContent = `
      <div class="font-sans text-xs space-y-1.5 p-1 max-w-[200px]">
        <div class="flex items-center gap-1.5">
          <span class="text-sm">${wp.icon || '📍'}</span>
          <strong class="text-slate-900 text-sm font-bold">${index + 1}. ${wp.name}</strong>
        </div>
        <div class="text-sky-600 font-semibold">${wp.time}</div>
        <div class="text-slate-600 leading-snug">${wp.desc || ''}</div>
        ${wp.mapCode ? `<div class="bg-amber-50 text-amber-800 text-[10px] font-mono p-1 rounded font-bold">MapCode: ${wp.mapCode}</div>` : ''}
        <a href="${wp.navigationUrl}" target="_blank" class="inline-block mt-1 text-[11px] font-bold text-sky-600 hover:underline">🗺️ 在 Google Maps 中導航 ➔</a>
      </div>
    `;
    marker.bindPopup(popupContent);
  });

  // Position car at first point
  movingMarker.setLatLng(points[0]);

  // Smoothly fit view to bounds of the day, ensuring all waypoints are fully visible
  if (points.length > 1) {
    map.flyToBounds(L.latLngBounds(points), { padding: [55, 55], maxZoom: 14, duration: 0.5 });
  } else {
    map.flyTo(points[0], 13, { duration: 0.5 });
  }

  document.getElementById('mapStatusText').textContent = `${dayObj.title}：已載入 ${waypoints.length} 個站點`;
}

function resetMapView() {
  const dayObj = tripData.days[currentDayIndex];
  if (!dayObj) return;
  const points = dayObj.waypoints.map(w => w.coords);
  if (points.length > 1) {
    map.flyToBounds(L.latLngBounds(points), { padding: [40, 40], duration: 0.8 });
  } else {
    map.flyTo(points[0], 13, { duration: 0.5 });
  }
  document.getElementById('mapStatusText').textContent = '已重置為全日景觀';
}

function focusWaypoint(index) {
  const dayObj = tripData.days[currentDayIndex];
  const wp = dayObj.waypoints[index];
  if (!map || !wp) return;

  map.flyTo(wp.coords, 14.5, { duration: 1 });

  const status = document.getElementById('mapStatusText');
  status.innerHTML = `<strong style="color: ${wp.color || dayObj.themeColor}">第 ${index + 1} 站：</strong> ${wp.name} (${wp.time})`;

  // Scroll timeline card into view with highlight
  const card = document.getElementById(`timeline-card-${wp.id}`);
  if (card) {
    card.scrollIntoView({ behavior: 'smooth', block: 'center' });
    card.classList.add('ring-2', 'ring-okinawa-ocean');
    setTimeout(() => card.classList.remove('ring-2', 'ring-okinawa-ocean'), 2000);
  }
}

/* Route animation along waypoints with physical distance linear speed */
let animTotalDist = 0;
let animCurrentDist = 0;
let animPoints = [];
let animSegmentDists = [];
let animLastTimestamp = null;

function toggleRouteAnimation() {
  if (isPlaying) {
    stopRouteAnimation(false); // pause
    return;
  }

  const dayObj = tripData.days[currentDayIndex];
  const points = dayObj.waypoints.map(w => w.coords);
  if (points.length < 2) {
    showToast('該日僅有單一站點，無需路線播放', 'ℹ️');
    return;
  }

  // If starting fresh or new day, recalculate physical segment distances
  if (animPoints !== points || animCurrentDist >= animTotalDist) {
    animPoints = points;
    animSegmentDists = [];
    animTotalDist = 0;
    animCurrentDist = 0;

    for (let i = 0; i < points.length - 1; i++) {
      const p1 = L.latLng(points[i][0], points[i][1]);
      const p2 = L.latLng(points[i + 1][0], points[i + 1][1]);
      const dist = p1.distanceTo(p2); // real distance in meters
      animSegmentDists.push(dist);
      animTotalDist += dist;
    }
  }

  if (animTotalDist <= 0) return;

  isPlaying = true;
  animLastTimestamp = null;
  const playText = document.getElementById('playText');
  const playIcon = document.getElementById('playIcon');
  if (playText) playText.textContent = '暫停動態';
  if (playIcon) playIcon.textContent = '⏸';

  // Physical constant speed: full route tour takes ~13 seconds smoothly
  const speed = animTotalDist / 8666; // 提升 1.5 倍速度（約 8.6 秒巡航全線）

  function animate(timestamp) {
    if (!isPlaying) return;
    if (!animLastTimestamp) animLastTimestamp = timestamp;
    const dt = Math.min(timestamp - animLastTimestamp, 64); // clamp frame time
    animLastTimestamp = timestamp;

    animCurrentDist += speed * dt;

    if (animCurrentDist >= animTotalDist) {
      animCurrentDist = animTotalDist;
      movingMarker.setLatLng(animPoints[animPoints.length - 1]);
      stopRouteAnimation(true); // completed
      document.getElementById('mapStatusText').textContent = `${dayObj.title} 路線巡迴完成！`;
      showToast(`${dayObj.title} 軌跡導覽完畢！`, '🎉');
      return;
    }

    // Find current segment in physical meters
    let accumulated = 0;
    let segIdx = 0;
    for (let i = 0; i < animSegmentDists.length; i++) {
      if (accumulated + animSegmentDists[i] >= animCurrentDist) {
        segIdx = i;
        break;
      }
      accumulated += animSegmentDists[i];
    }

    const segDist = animSegmentDists[segIdx];
    const segProgress = segDist > 0 ? (animCurrentDist - accumulated) / segDist : 0;
    const start = animPoints[segIdx];
    const end = animPoints[segIdx + 1];

    // Linear interpolation in geographic coordinates proportional to distance
    const lat = start[0] + (end[0] - start[0]) * segProgress;
    const lng = start[1] + (end[1] - start[1]) * segProgress;
    movingMarker.setLatLng([lat, lng]);

    // Flip car orientation based on longitude direction
    const dLng = end[1] - start[1];
    const carEl = document.querySelector('.moving-car-icon');
    if (carEl) {
      carEl.style.transform = dLng < -0.0001 ? 'scaleX(-1)' : 'scaleX(1)';
    }

    const nextWp = dayObj.waypoints[segIdx + 1];
    document.getElementById('mapStatusText').innerHTML = `動態移動中：前往 <strong>${nextWp.name}</strong> (${nextWp.time})`;

    animFrameId = requestAnimationFrame(animate);
  }

  // Smoothly fit all waypoints in view
  const dayBounds = L.latLngBounds(points);
  map.flyToBounds(dayBounds, {
    padding: [55, 55],
    maxZoom: 14,
    duration: 0.45
  });
  setTimeout(() => {
    if (isPlaying) animFrameId = requestAnimationFrame(animate);
  }, 480);
}

function stopRouteAnimation(isFinished = false) {
  isPlaying = false;
  if (animFrameId) {
    cancelAnimationFrame(animFrameId);
    animFrameId = null;
  }
  animLastTimestamp = null;
  if (isFinished) {
    animCurrentDist = 0;
  }
  const playText = document.getElementById('playText');
  const playIcon = document.getElementById('playIcon');
  if (playText) playText.textContent = '播放移動軌跡';
  if (playIcon) playIcon.textContent = '▶';
}

/* =========================================================================
   3. DAY SELECTION & TIMELINE RENDERING
   ========================================================================= */
function renderDayTabs() {
  const container = document.getElementById('dayTabsContainer');
  if (!container) return;
  if (!tripData || !tripData.days || tripData.days.length === 0) {
    if (typeof OKINAWA_TRIP_DATA !== 'undefined' && OKINAWA_TRIP_DATA.days) {
      tripData = JSON.parse(JSON.stringify(OKINAWA_TRIP_DATA));
    } else {
      container.innerHTML = '<div class="text-xs text-slate-500 py-1">載入行程資料中...</div>';
      return;
    }
  }
  container.innerHTML = tripData.days.map((day, idx) => {
    const isActive = idx === currentDayIndex;
    const activeStyle = isActive
      ? `background-color: ${day.themeColor}; box-shadow: 0 4px 16px ${day.themeColor}55;`
      : '';
    return `
      <button onclick="switchDay(${idx})" style="${activeStyle}" class="flex items-center space-x-1.5 sm:space-x-2 px-3 py-1.5 sm:px-3.5 sm:py-2 rounded-xl text-xs font-semibold whitespace-nowrap transition-all duration-300 segmented-tab-btn chip-bounce ${
        isActive
          ? 'text-white ring-2 ring-white/60'
          : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
      }">
        <span class="w-2 h-2 rounded-full ${isActive ? 'bg-amber-300 animate-ping' : 'bg-slate-300'}"></span>
        <span>Day ${day.day} (${day.weekday})</span>
        <span class="text-[10px] opacity-85 hidden md:inline">${day.title.split('＆')[0]}</span>
      </button>
    `;
  }).join('');
}

function switchDay(index) {
  currentDayIndex = index;
  renderDayTabs();
  renderActiveDay();
  switchLeftTab('timeline');
  showToast(`已切換至 Day ${tripData.days[index].day} • ${tripData.days[index].title}`, '🗓️');
}

/* Jump directly to a waypoint from wooden signs or search */
function jumpToSpot(dayIndex, spotId) {
  if (currentDayIndex !== dayIndex) {
    currentDayIndex = dayIndex;
    renderDayTabs();
    renderActiveDay();
  }

  // Expand card if it was collapsed
  expandCard(spotId);

  setTimeout(() => {
    const card = document.getElementById(`timeline-card-${spotId}`);
    if (card) {
      card.scrollIntoView({ behavior: 'smooth', block: 'center' });
      card.classList.add('ring-4', 'ring-amber-400', 'transition-all', 'duration-500');
      setTimeout(() => card.classList.remove('ring-4', 'ring-amber-400'), 2500);
    }
  }, 250);
}

/* Spot Search across all 4 days */
function handleSpotSearch(rawQuery) {
  const query = (rawQuery || '').trim().toLowerCase();
  const container = document.getElementById('spotSearchResultsContainer');
  if (!container) return;

  if (!query) {
    container.innerHTML = `
      <div class="text-center py-6 text-slate-400 text-xs">
        <span>🏝️ 輸入關鍵字（如：水族館、牛排、飯糰、古宇利、MapCode）</span>
      </div>
    `;
    return;
  }

  // Smart intent recommendations at top of search results
  let intentCardsHtml = '';
  const isTaxQuery = query.includes('退稅') || query.includes('免稅') || query.includes('tax') || query.includes('pie') || query.includes('global blue');
  const isDiningQuery = query.includes('訂位') || query.includes('預約') || query.includes('避雷') || query.includes('排隊') || query.includes('tablecheck');

  if (isTaxQuery) {
    intentCardsHtml += `
      <button type="button" onclick="closeModal('searchModal'); openModal('taxFreeModal');" class="w-full text-left p-3.5 bg-gradient-to-r from-amber-50 to-orange-50 hover:from-amber-100 hover:to-orange-100 border-2 border-amber-300 rounded-2xl cursor-pointer transition flex items-center justify-between gap-3 shadow-xs">
        <div class="min-w-0">
          <div class="flex items-center gap-1.5 mb-0.5">
            <span class="text-[10px] bg-amber-500 text-white font-black px-2 py-0.5 rounded-full">退稅指南直達</span>
            <span class="text-[10px] text-amber-900 font-bold">2026/11 新制上路</span>
          </div>
          <h5 class="text-xs sm:text-sm font-black text-amber-950">🧾 點此開啟 2026/11 日本退稅新制 ＆ App 下載指南</h5>
          <p class="text-[11px] text-amber-800/90 truncate mt-0.5">先付後退流程 • PIE VAT / Global Blue 下載 • 機場海關 KIOSK 避坑</p>
        </div>
        <span class="text-xs font-black text-amber-800 bg-white/90 border border-amber-300 px-2.5 py-1.5 rounded-xl shrink-0 shadow-2xs">查看指南 →</span>
      </button>
    `;
  }

  if (isDiningQuery) {
    intentCardsHtml += `
      <button type="button" onclick="closeModal('searchModal'); switchLeftTab('dining'); document.getElementById('btnLeftTabDining').scrollIntoView({ behavior: 'smooth' });" class="w-full text-left p-3.5 bg-gradient-to-r from-rose-50 to-amber-50 hover:from-rose-100 hover:to-amber-100 border-2 border-rose-300 rounded-2xl cursor-pointer transition flex items-center justify-between gap-3 shadow-xs">
        <div class="min-w-0">
          <div class="flex items-center gap-1.5 mb-0.5">
            <span class="text-[10px] bg-rose-500 text-white font-black px-2 py-0.5 rounded-full">老饕避雷直達</span>
            <span class="text-[10px] text-rose-900 font-bold">4天精選</span>
          </div>
          <h5 class="text-xs sm:text-sm font-black text-rose-950">🍽️ 點此開啟沖繩 4 天 3 夜餐廳訂位 ＆ 避雷攻略</h5>
          <p class="text-[11px] text-rose-800/90 truncate mt-0.5">琉球的牛・菲力牛排・濱比嘉古民家・大家阿古豬・蝦蝦飯排隊密技</p>
        </div>
        <span class="text-xs font-black text-rose-800 bg-white/90 border border-rose-300 px-2.5 py-1.5 rounded-xl shrink-0 shadow-2xs">查看攻略 →</span>
      </button>
    `;
  }

  const results = [];
  tripData.days.forEach((day, dIdx) => {
    day.waypoints.forEach(wp => {
      const backupText = (wp.backupOptions || []).map(b => `${b.name} ${b.desc || ''} ${b.tag || ''}`).join(' ');
      const matchTarget = `${wp.name} ${wp.desc || ''} ${wp.tips || ''} ${(wp.tags || []).join(' ')} ${wp.category || ''} ${wp.mapCode || ''} ${backupText}`.toLowerCase();
      if (matchTarget.includes(query)) {
        results.push({ day, dIdx, wp });
      }
    });
  });

  if (results.length === 0) {
    if (intentCardsHtml) {
      container.innerHTML = intentCardsHtml;
      return;
    }
    container.innerHTML = `
      <div class="text-center py-8 text-slate-400 text-xs">
        <p class="text-2xl mb-1">🔍</p>
        <p>查無符合「${rawQuery}」的景點或備註</p>
      </div>
    `;
    return;
  }

  container.innerHTML = intentCardsHtml + results.map(item => `
    <button type="button" onclick="closeModal('searchModal'); jumpToSpot(${item.dIdx}, '${item.wp.id}');" class="w-full text-left p-3 bg-slate-50 hover:bg-sky-50/80 border border-slate-200 hover:border-sky-300 rounded-2xl cursor-pointer transition flex items-center justify-between gap-2 group">
      <div class="min-w-0">
        <div class="flex items-center gap-1.5 mb-1">
          <span class="text-[10px] bg-sky-100 text-sky-800 font-bold px-2 py-0.5 rounded-full">Day ${item.day.day} (${item.day.weekday})</span>
          <span class="text-[10px] bg-slate-200 text-slate-700 font-medium px-1.5 py-0.5 rounded-md">${item.wp.category || '景點'}</span>
          <span class="text-[10px] text-slate-400 font-mono">${item.wp.time}</span>
        </div>
        <h5 class="text-xs sm:text-sm font-bold text-slate-900 group-hover:text-okinawa-ocean truncate">${item.wp.name}</h5>
        <p class="text-[11px] text-slate-500 truncate mt-0.5">${item.wp.desc || item.wp.tips || ''}</p>
      </div>
      <span class="text-xs text-sky-600 font-semibold shrink-0 group-hover:translate-x-0.5 transition">前往 →</span>
    </button>
  `).join('');
}

function fillSearchAndRun(term) {
  const input = document.getElementById('spotSearchInput');
  if (input) {
    input.value = term;
    handleSpotSearch(term);
  }
}

function renderActiveDay() {
  refreshGoogleMapsUrls();
  if (!tripData || !tripData.days || tripData.days.length === 0) {
    if (typeof OKINAWA_TRIP_DATA !== 'undefined' && OKINAWA_TRIP_DATA.days) {
      tripData = JSON.parse(JSON.stringify(OKINAWA_TRIP_DATA));
    } else {
      return;
    }
  }
  const day = tripData.days[currentDayIndex];
  if (!day) return;

  // Dynamic themeColor binding across UI
  const timelineDayLabel = document.getElementById('timelineDayLabel');
  if (timelineDayLabel) {
    timelineDayLabel.textContent = `Day ${day.day}`;
    timelineDayLabel.style.backgroundColor = day.themeColor;
    timelineDayLabel.style.color = '#ffffff';
    timelineDayLabel.style.boxShadow = `0 2px 8px ${day.themeColor}55`;
  }

  const timelineContainer = document.getElementById('timelineContainer');
  if (timelineContainer) {
    timelineContainer.style.borderColor = day.themeColor;
  }

  // Update Map Header
  document.getElementById('mapTitleText').textContent = `${day.title} • 路線地圖`;
  document.getElementById('mapDayBadge').textContent = `Day ${day.day} (${day.date})`;
  document.getElementById('mapDayBadge').style.backgroundColor = `${day.themeColor}22`;
  document.getElementById('mapDayBadge').style.color = day.themeColor;
  document.getElementById('mapSubTitleText').textContent = day.subtitle;
  document.getElementById('timelineDateLabel').textContent = `${day.date} (${day.weekday})`;
  document.getElementById('addStopDaySubtitle').textContent = `將加入至 Day ${day.day} (${day.date})`;

  // Render Strategic Highlight Banner
  renderHighlightBanner(day);

  // Render Map & Waypoint Chips
  renderMapForDay(day);
  renderWaypointChips(day);

  // Render Timeline Cards
  renderTimeline(day);

  // Render Right-side Featured Guide
  renderFeaturedGuide(day);
}

function renderHighlightBanner(day) {
  const banner = document.getElementById('dayNoticeBanner');
  const notice = day.highlightNotice;

  if (!notice) {
    banner.className = 'hidden';
    return;
  }

  let bgClasses = 'bg-gradient-to-r from-amber-50/95 via-rose-50/90 to-amber-50/95 border-amber-300 text-amber-950';
  let icon = '⚠️';
  if (notice.type === 'info') {
    bgClasses = 'bg-gradient-to-r from-emerald-50/95 via-teal-50/90 to-emerald-50/95 border-emerald-300 text-emerald-950';
    icon = '🚗';
  } else if (notice.type === 'tip') {
    bgClasses = 'bg-gradient-to-r from-sky-50/95 via-indigo-50/90 to-sky-50/95 border-sky-300 text-sky-950';
    icon = '💡';
  }

  banner.className = `rounded-3xl p-4 sm:p-5 border-2 shadow-sm transition-all duration-300 ${bgClasses}`;
  banner.innerHTML = `
    <div class="flex items-start gap-3.5">
      <div class="w-10 h-10 rounded-2xl bg-white/90 shadow-sm flex items-center justify-center text-xl shrink-0 border border-white">
        ${icon}
      </div>
      <div class="space-y-1 flex-grow">
        <h3 class="text-sm sm:text-base font-black text-slate-900">
          ${notice.title}
        </h3>
        <p class="text-xs sm:text-sm text-slate-700 leading-relaxed">
          ${notice.content}
        </p>
        ${day.transitSummary ? `
          <div class="mt-3 pt-2.5 border-t border-slate-900/10 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div class="flex flex-wrap items-center gap-1.5 sm:gap-2">
              <span class="px-2 py-0.5 rounded-lg bg-white/95 font-black text-slate-800 shadow-2xs border border-white/80 flex items-center gap-1">
                <span>🧭</span>
                <span>移動總覽</span>
              </span>
              <span class="font-bold text-slate-900">總移動時間：${day.transitSummary.totalDrivingTime}</span>
              <span class="text-slate-400">·</span>
              <span class="font-semibold text-slate-800">${day.transitSummary.totalDistance}</span>
              <span class="text-slate-400">·</span>
              <span class="px-2 py-0.5 rounded-md bg-sky-100/80 text-sky-800 font-bold text-[11px]">${day.transitSummary.mode}</span>
            </div>
            <div class="text-[11px] text-slate-600 font-medium">💡 ${day.transitSummary.tips}</div>
          </div>
        ` : ''}
      </div>
    </div>
  `;
}

function renderWaypointChips(day) {
  const container = document.getElementById('waypointChipsContainer');
  container.innerHTML = day.waypoints.map((wp, idx) => {
    return `
      <button onclick="focusWaypoint(${idx})" class="p-2 rounded-xl border border-slate-200 bg-slate-50 hover:bg-sky-50 hover:border-sky-300 text-left transition group">
        <div class="text-[10px] text-sky-600 font-bold truncate">站點 ${idx + 1} • ${wp.time.split('~')[0]}</div>
        <div class="font-semibold text-slate-800 truncate text-[11px] sm:text-xs flex items-center gap-1 mt-0.5">
          <span>${wp.icon || '📍'}</span>
          <span class="group-hover:text-okinawa-ocean">${wp.name}</span>
        </div>
      </button>
    `;
  }).join('');
}

function isValidPhoneNumber(phone) {
  return Boolean(phone && /^[0-9+\-() ]+$/.test(String(phone).trim()));
}

const getGoogleMapsPlaceQuery = TravelMaps.getPlaceQuery;
const getGoogleMapsTravelMode = TravelMaps.getTravelMode;
const buildGoogleMapsDirectionsUrl = TravelMaps.directions;
const buildGoogleMapsSearchUrl = TravelMaps.search;

function refreshGoogleMapsUrls() {
  if (!tripData || !Array.isArray(tripData.days)) return;
  tripData.days.forEach(day => {
    (day.waypoints || []).forEach(wp => {
      wp.navigationUrl = buildGoogleMapsDirectionsUrl(wp);
      (wp.backupOptions || []).forEach(backup => {
        if (backup && backup.name) {
          backup.navigationUrl = buildGoogleMapsDirectionsUrl(backup, {
            travelMode: backup.googleMapsTravelMode || wp.googleMapsTravelMode
          });
        }
      });
    });
  });
}

/* Common action buttons helper for timeline cards */
function renderActionButtons(wp) {
  const parkingSearchUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(wp.name + ' 停車場 駐車場 parking')}`;
  const hasPhone = isValidPhoneNumber(wp.phone);

  return `
    <div class="space-y-2 pt-1">
      <div class="flex flex-wrap items-center gap-2">
        <!-- Google Maps Link -->
        <a href="${wp.navigationUrl}" target="_blank" rel="noopener noreferrer" class="flex-1 min-w-[120px] px-3.5 py-2 bg-okinawa-ocean hover:bg-sky-700 text-white rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 shadow-xs active:scale-[0.99] transition">
          <span>🗺️</span>
          <span>導航</span>
        </a>

        <!-- 附近停車場快捷搜尋 -->
        <a href="${parkingSearchUrl}" target="_blank" rel="noopener noreferrer" class="flex-1 min-w-[120px] px-3 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 shadow-xs active:scale-[0.99] transition" title="在 Google Maps 快速搜尋 ${wp.name} 周邊收費停車場">
          <span>🅿️</span>
          <span>附近停車場</span>
        </a>

        <!-- MapCode Copy -->
        ${wp.mapCode ? `
          <button onclick="copyToClipboard('${wp.mapCode}', 'MapCode: ${wp.mapCode} 已複製！可直接在車機輸入')" class="flex-initial px-3 py-2 bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200/80 rounded-xl text-xs font-mono font-bold flex items-center justify-center gap-1.5 transition active:scale-[0.99]" title="點擊複製 MapCode">
            <span>🚗</span>
            <span>MC: ${wp.mapCode}</span>
            <span class="text-[10px] text-amber-700 bg-amber-200/70 px-1 py-0.2 rounded font-normal">複製</span>
          </button>
        ` : ''}

        <!-- ASHIBINAA 專櫃平面地圖快捷按鈕 -->
        ${wp.id === 'd1-2' ? `
          <button type="button" onclick="openAshibinaaFloorModal('1f')" class="flex-initial px-3.5 py-2 bg-gradient-to-r from-amber-500 via-rose-500 to-amber-600 hover:from-amber-600 hover:to-rose-600 text-white border border-amber-400/50 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition active:scale-[0.99] shadow-sm cursor-pointer" title="查看 5 大專櫃高解析平面位置圖">
            <span>🗺️</span>
            <span>專櫃平面圖 (1F/2F)</span>
          </button>
        ` : ''}

        <!-- 2026/11 日本退稅新制快捷鍵 (購物站點 ＆ 機場出境託運前) -->
        ${((wp.category === '購物' && wp.id !== 'd4-4') || wp.id === 'd4-8') ? `
          <button type="button" onclick="openModal('taxFreeModal')" class="flex-initial px-3 py-2 bg-amber-100 hover:bg-amber-200 text-amber-950 border border-amber-300 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition active:scale-[0.99] shadow-2xs cursor-pointer" title="查看 2026/11 日本退稅新制流程與主流 App 下載">
            <span>🧾</span>
            <span>退稅指南</span>
          </button>
        ` : ''}
      </div>

      <!-- Secondary Info: Phone, Parking, Delete Custom Stop -->
      ${(hasPhone || wp.parkingInfo || wp.isCustom) ? `
        <div class="flex flex-wrap items-center gap-2 text-xs pt-0.5">
          ${hasPhone ? `
            <a href="tel:${wp.phone}" aria-label="撥打電話 ${wp.phone}" class="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg font-mono transition flex items-center gap-1.5">
              <span aria-hidden="true">📞</span>
              <span>${wp.phone}</span>
            </a>
          ` : ''}

          ${wp.parkingInfo ? `
            <span class="text-[11px] bg-emerald-50 text-emerald-900 px-2.5 py-1 rounded-lg border border-emerald-200/80 flex items-center gap-1 max-w-full" title="${wp.parkingInfo}">
              <span>🅿️ 現場情報：</span>
              <span class="font-medium truncate max-w-[220px] sm:max-w-md">${wp.parkingInfo}</span>
            </span>
          ` : ''}

          ${wp.isCustom ? `
            <button onclick="deleteCustomStop('${wp.id}')" class="ml-auto text-rose-500 hover:text-rose-700 text-xs font-semibold py-1">
              🗑️ 刪除站點
            </button>
          ` : ''}
        </div>
      ` : ''}
    </div>
  `;
}

function renderTimeline(day) {
  const container = document.getElementById('timelineContainer');
  const showProgress = day.waypoints.length > 8;
  let lastPeriod = null;
  const cards = [];

  // If global collapsed mode is active, collapse all cards in this day
  if (isTimelineCollapsedMode) {
    day.waypoints.forEach(wp => collapsedCardIds.add(wp.id));
  }

  day.waypoints.forEach((wp, idx) => {
    const userNote = storage.getNote(wp.id);
    const userBooking = storage.getBooking(wp.id) || wp.bookingTime || '';
    const parkingSearchUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(wp.name + ' 停車場 駐車場 parking')}`;
    const progressBadge = showProgress
      ? `<span class="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-500 font-mono">第 ${idx + 1}／${day.waypoints.length} 站</span>`
      : '';
    const isCollapsed = collapsedCardIds.has(wp.id);

    // Toggle button on card header
    const toggleBtnHtml = `
      <button type="button" id="card-toggle-${wp.id}" onclick="toggleCard('${wp.id}')" aria-expanded="${!isCollapsed}" aria-label="${isCollapsed ? '展開完整詳情' : '收合卡片'}" class="px-2 sm:px-2.5 py-1 rounded-xl bg-slate-100 hover:bg-slate-200 active:scale-95 text-slate-700 text-xs font-bold transition flex items-center gap-1 shadow-2xs border border-slate-200/80 cursor-pointer shrink-0" title="${isCollapsed ? '展開完整攻略' : '收合卡片'}">
        <span class="text-[11px] font-medium text-slate-600">${isCollapsed ? '展開' : '收合'}</span>
        <span class="text-[10px] transform ${isCollapsed ? 'rotate-180' : ''} transition-transform duration-200">▲</span>
      </button>
    `;

    // Compact quick action strip shown when card is collapsed
    const summaryStripHtml = `
      <div id="card-summary-${wp.id}" class="${isCollapsed ? '' : 'hidden'} pt-1.5 space-y-2 border-t border-slate-100 mt-1.5">
        <p class="text-xs text-slate-600 line-clamp-1 leading-relaxed cursor-pointer" onclick="toggleCard('${wp.id}')" title="點擊展開完整攻略">${wp.desc || wp.tips || ''}</p>
        <div class="flex flex-wrap items-center gap-1.5 pt-0.5">
          <a href="${wp.navigationUrl}" target="_blank" rel="noopener noreferrer" class="px-2.5 py-1 bg-okinawa-ocean hover:bg-sky-700 text-white rounded-lg text-xs font-bold flex items-center gap-1 shadow-2xs active:scale-95 transition">
            <span>🗺️</span>
            <span>導航</span>
          </a>
          <a href="${parkingSearchUrl}" target="_blank" rel="noopener noreferrer" class="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold flex items-center gap-1 shadow-2xs active:scale-95 transition">
            <span>🅿️</span>
            <span>停車</span>
          </a>
          ${wp.mapCode ? `
            <button type="button" onclick="copyToClipboard('${wp.mapCode}', 'MapCode: ${wp.mapCode} 已複製！')" class="px-2.5 py-1 bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200/80 rounded-lg text-xs font-mono font-bold flex items-center gap-1 active:scale-95 transition">
              <span>🚗</span>
              <span>MC: ${wp.mapCode}</span>
            </button>
          ` : ''}
          ${isValidPhoneNumber(wp.phone) ? `
            <a href="tel:${wp.phone}" class="px-2 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg text-xs font-mono transition flex items-center gap-1">
              <span>📞</span>
              <span>電話</span>
            </a>
          ` : ''}
          ${wp.id === 'd1-2' ? `
            <button type="button" onclick="openAshibinaaFloorModal('1f')" class="px-2.5 py-1 bg-amber-500 hover:bg-amber-600 text-white rounded-lg text-xs font-bold flex items-center gap-1 shadow-2xs active:scale-95 transition">
              <span>🗺️</span>
              <span>專櫃地圖</span>
            </button>
          ` : ''}
          ${((wp.category === '購物' && wp.id !== 'd4-4') || wp.id === 'd4-8') ? `
            <button type="button" onclick="openModal('taxFreeModal')" class="px-2 py-1 bg-amber-100 hover:bg-amber-200 text-amber-900 rounded-lg text-xs font-bold transition flex items-center gap-1">
              <span>🧾</span>
              <span>退稅</span>
            </button>
          ` : ''}
          <button type="button" onclick="toggleCard('${wp.id}')" class="ml-auto text-[11px] text-sky-600 hover:text-sky-800 font-semibold px-2 py-1 rounded-md hover:bg-sky-50 transition flex items-center gap-0.5">
            <span>展開詳情</span>
            <span>▾</span>
          </button>
        </div>
      </div>
    `;

    // 站點間交通連接膠囊 (Between-Cards Transit Pill)
    if (idx > 0 && wp.transitFromPrev) {
      const t = wp.transitFromPrev;
      const prevWp = day.waypoints[idx - 1];
      const modeIcon = t.mode === 'car' ? '🚗' : t.mode === 'walk' ? '🚶' : t.mode === 'monorail' ? '🚝' : t.mode === 'taxi' ? '🚕' : '📍';
      const modeName = t.mode === 'car' ? '自駕車程' : t.mode === 'walk' ? '步行路程' : t.mode === 'monorail' ? '單軌電車' : t.mode === 'taxi' ? '計程車' : '交通移動';
      const navTravelMode = t.mode === 'walk' ? 'walking' : t.mode === 'monorail' ? 'transit' : 'driving';
      const liveRouteUrl = buildGoogleMapsDirectionsUrl(wp, { origin: prevWp, travelMode: navTravelMode });

      cards.push(`
        <div class="relative py-1.5 pl-2 sm:pl-3 my-0.5">
          <div class="inline-flex flex-wrap items-center gap-1.5 sm:gap-2 px-3 py-1.5 rounded-xl bg-slate-100/95 border border-slate-200/90 text-xs shadow-2xs hover:border-sky-300 transition">
            <span class="font-bold text-slate-800 flex items-center gap-1">
              <span>${modeIcon}</span>
              <span>${modeName} ${t.duration}</span>
            </span>
            <span class="text-slate-400">·</span>
            <span class="font-mono text-slate-600 font-semibold">${t.distance}</span>
            ${t.route ? `
              <span class="text-slate-400 hidden sm:inline">·</span>
              <span class="text-[11px] text-slate-600 hidden sm:inline truncate max-w-[200px]">${t.route}</span>
            ` : ''}
            ${t.toll && t.toll !== '無料' ? `
              <span class="px-1.5 py-0.5 rounded text-[10px] font-bold bg-amber-100 text-amber-900 border border-amber-200">${t.toll}</span>
            ` : ''}
            <a href="${liveRouteUrl}" target="_blank" rel="noopener noreferrer" class="ml-auto inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-sky-50 hover:bg-sky-100 text-sky-700 text-[11px] font-bold transition active:scale-95" title="在 Google Maps 查看兩站即時路況與行車規劃">
              <span>🚦</span>
              <span>即時路況</span>
              <span class="text-[9px]">↗</span>
            </a>
          </div>
        </div>
      `);
    }

    // Time-block divider: only appears when the data assigns a `period`
    if (wp.period && wp.period !== lastPeriod) {
      lastPeriod = wp.period;
      cards.push(`
        <div class="pt-1 pb-0.5">
          <div class="inline-flex items-center gap-2 bg-slate-900 text-white text-[11px] font-bold px-3 py-1.5 rounded-full shadow-md">
            <span aria-hidden="true">🧭</span>
            <span>${wp.period}</span>
          </div>
        </div>
      `);
    }

    // Category 1: 交通 / 住宿 (Transit & Lodging) -> Compact streamlined pill card
    if (wp.category === '交通' || wp.category === '住宿') {
      cards.push(`
        <div class="relative group spot-card-stagger" id="timeline-card-${wp.id}" style="--stagger-idx: ${idx};">
          <div class="absolute -left-[31px] sm:-left-[39px] top-3 w-7 h-7 rounded-full bg-white border-4 flex items-center justify-center shadow-xs z-10" style="border-color: ${wp.color || day.themeColor}">
            <span class="text-xs">${wp.icon || (wp.category === '交通' ? '🚗' : '🏨')}</span>
          </div>

          <div class="bg-white/95 backdrop-blur-sm rounded-2xl p-3.5 border border-slate-200/90 shadow-xs hover:shadow-md transition space-y-2 spot-card-lift">
            <div class="flex items-center justify-between gap-2">
              <div class="flex items-center space-x-2 flex-wrap gap-y-1">
                <span class="text-[11px] font-bold px-2 py-0.5 rounded-md text-white" style="background-color: ${wp.color || day.themeColor}">
                  ${wp.icon || '📍'} ${wp.category}
                </span>
                ${progressBadge}
                <span id="booking-badge-${wp.id}" class="text-[10px] font-bold px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200 font-mono ${userBooking ? '' : 'hidden'}">
                  🏷️ ${wp.category === '交通' ? '取車/還車' : '入住'}: ${userBooking}
                </span>
              </div>
              <div class="flex items-center gap-1.5 shrink-0">
                <span class="font-mono text-xs font-bold text-slate-500">${wp.time}</span>
                ${toggleBtnHtml}
              </div>
            </div>

            <div>
              <h4 class="font-bold text-slate-900 text-sm sm:text-base flex items-center gap-1.5 cursor-pointer" onclick="toggleCard('${wp.id}')">
                <span>${idx + 1}. ${wp.name}</span>
              </h4>
            </div>

            <!-- Collapsed Quick Summary Strip -->
            ${summaryStripHtml}

            <!-- Collapsible Details Container -->
            <div id="card-details-${wp.id}" class="${isCollapsed ? 'hidden' : ''} space-y-2 pt-1">
              ${wp.image ? `
                <div class="relative h-36 sm:h-44 w-full rounded-xl overflow-hidden shadow-2xs group/img mb-1.5">
                  <img loading="lazy" decoding="async" src="${wp.image}" class="w-full h-full object-cover group-hover/img:scale-105 transition duration-500" alt="${wp.name}">
                  <div class="absolute inset-0 bg-gradient-to-t from-slate-950/70 via-transparent to-transparent"></div>
                  <div class="absolute bottom-2 left-3 right-3 flex items-center justify-between text-white">
                    <span class="text-[11px] font-bold bg-black/50 backdrop-blur-md px-2 py-0.5 rounded-lg">${wp.name.split(' ')[0]}</span>
                    <span class="text-[10px] bg-black/50 backdrop-blur-md text-white font-bold px-2 py-0.5 rounded-full shadow-xs">
                      ${wp.category === '交通' ? '交通門戶' : '舒適住宿'}
                    </span>
                  </div>
                </div>
              ` : ''}

              <p class="text-xs text-slate-600 mt-0.5 leading-relaxed">${wp.desc || ''}</p>

              ${wp.tips ? `
                <div class="bg-slate-50 border border-slate-200 rounded-xl p-2.5 text-xs text-slate-700 flex items-start gap-1.5">
                  <span class="text-slate-400 shrink-0 text-sm" aria-hidden="true">💡</span>
                  <p class="leading-relaxed"><strong>小叮嚀：</strong>${wp.tips}</p>
                </div>
              ` : ''}

              <!-- Action Buttons -->
              ${renderActionButtons(wp)}

              <!-- Custom Booking / Schedule Input -->
              <div class="pt-2 border-t border-slate-100 flex items-center gap-2 text-xs">
                <label for="booking-input-${wp.id}" class="text-indigo-600 font-bold shrink-0">⏰ 時間自訂：</label>
                <input type="text" id="booking-input-${wp.id}" value="${userBooking}" placeholder="點擊備註預約/取車時間（如 09:30）..." onchange="saveStopBooking('${wp.id}', this.value)" class="flex-grow bg-indigo-50/30 hover:bg-white focus:bg-white border border-indigo-200 focus:border-indigo-400 rounded-lg px-2.5 py-1 text-slate-800 font-medium transition">
              </div>

              <!-- Personal Memo Note Input -->
              <div class="flex items-center gap-2 text-xs">
                <label for="note-input-${wp.id}" class="text-slate-400 shrink-0">📝 筆記：</label>
                <input type="text" id="note-input-${wp.id}" value="${userNote}" placeholder="點擊加註個人備忘..." onchange="saveStopNote('${wp.id}', this.value)" class="flex-grow bg-slate-50 hover:bg-white focus:bg-white border border-transparent focus:border-slate-300 rounded-lg px-2.5 py-1 text-slate-700 transition">
              </div>
            </div>

          </div>
        </div>
      `);
      return;
    }

    // Category 2: 美食 / 購物 (Gourmet & Shopping)
    if (wp.category === '美食' || wp.category === '購物') {
      const isFood = wp.category === '美食';
      const badgeColor = isFood ? '#f43f5e' : '#f59e0b';

      cards.push(`
        <div class="relative group" id="timeline-card-${wp.id}">
          <div class="absolute -left-[31px] sm:-left-[39px] top-2.5 w-7 h-7 rounded-full bg-white border-4 flex items-center justify-center shadow-sm z-10" style="border-color: ${wp.color || badgeColor}">
            <span class="w-2 h-2 rounded-full" style="background-color: ${wp.color || badgeColor}"></span>
          </div>

          <div class="bg-white/95 backdrop-blur-md rounded-3xl p-4 sm:p-5 border border-slate-200/90 shadow-card hover:shadow-lg transition-all duration-300 space-y-2.5">
            <!-- Header: Tags & Time & Toggle -->
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div class="flex items-center space-x-1.5 sm:space-x-2 flex-wrap gap-y-1">
                <span class="text-xs font-bold px-2.5 py-1 rounded-lg text-white shadow-xs" style="background-color: ${wp.color || badgeColor}">
                  ${wp.icon || (isFood ? '🍜' : '🛍️')} ${wp.category}
                </span>
                ${progressBadge}
                <span id="booking-badge-${wp.id}" class="text-[11px] font-bold px-2 py-0.5 rounded-md bg-rose-50 text-rose-600 border border-rose-200 font-mono ${userBooking ? '' : 'hidden'}">
                  🏷️ ${isFood ? '訂位' : '預約'}: ${userBooking}
                </span>
                ${(wp.tags || []).map(t => `<span class="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-slate-100 text-slate-600">${t}</span>`).join('')}
              </div>
              <div class="flex items-center gap-2">
                <div class="flex items-center space-x-1 text-xs sm:text-sm font-bold text-slate-800">
                  <svg class="w-3.5 h-3.5 text-slate-400" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z"/></svg>
                  <span class="font-mono">${wp.time}</span>
                </div>
                ${toggleBtnHtml}
              </div>
            </div>

            <!-- Title -->
            <div>
              <h4 class="text-lg sm:text-xl font-black text-slate-900 flex items-center gap-2 cursor-pointer" onclick="toggleCard('${wp.id}')">
                <span>${idx + 1}. ${wp.name}</span>
              </h4>
            </div>

            <!-- Collapsed Quick Summary Strip -->
            ${summaryStripHtml}

            <!-- Collapsible Details Container -->
            <div id="card-details-${wp.id}" class="${isCollapsed ? 'hidden' : ''} space-y-3 pt-1">
              <!-- Postcard Thumbnail if available -->
              ${wp.image ? `
                <div class="relative h-40 sm:h-48 w-full rounded-2xl overflow-hidden shadow-xs group/img">
                  <img loading="lazy" decoding="async" src="${wp.image}" class="w-full h-full object-cover group-hover/img:scale-105 transition duration-500" alt="${wp.name}">
                  <div class="absolute inset-0 bg-gradient-to-t from-slate-950/70 via-transparent to-transparent"></div>
                  <div class="absolute bottom-2.5 left-3 right-3 flex items-center justify-between text-white">
                    <span class="text-[11px] font-bold bg-black/50 backdrop-blur-md px-2 py-0.5 rounded-lg">${isFood ? '🍽️' : '🛍️'} ${wp.name.split(' ')[0]}</span>
                    <span class="text-[10px] bg-black/50 backdrop-blur-md text-white font-bold px-2 py-0.5 rounded-full shadow-xs">
                      ${isFood ? '在地必吃' : wp.id === 'd4-4' ? '千台扭蛋' : '免稅熱門'}
                    </span>
                  </div>
                </div>
              ` : ''}

              <!-- Desc -->
              <p class="text-xs sm:text-sm text-slate-700 leading-relaxed">
                ${wp.desc || ''}
              </p>

              <!-- ASHIBINAA 5 Major Stores Box -->
              ${wp.id === 'd1-2' ? `
                <div class="p-3.5 rounded-2xl bg-gradient-to-r from-amber-50 via-rose-50 to-amber-50 border-2 border-amber-300 space-y-2.5 shadow-xs">
                  <div class="flex items-center justify-between gap-2">
                    <span class="text-xs sm:text-sm font-black text-amber-950 flex items-center gap-1.5">
                      <span>🏬</span>
                      <span>鎖定 5 大核心專櫃 ＆ 櫃位編號</span>
                    </span>
                    <button type="button" onclick="openAshibinaaFloorModal('1f')" class="px-3 py-1.5 rounded-xl bg-gradient-to-r from-amber-500 to-rose-500 hover:from-amber-600 hover:to-rose-600 text-white text-xs font-bold shadow-xs active:scale-95 transition flex items-center gap-1 cursor-pointer">
                      <span>🗺️</span>
                      <span>查看專櫃平面圖</span>
                      <span class="text-[10px]">↗</span>
                    </button>
                  </div>
                  <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 text-xs">
                    <div class="bg-white/95 p-2.5 rounded-xl border border-amber-200/90 shadow-2xs flex items-center justify-between">
                      <span class="font-bold text-slate-800">👟 ABC-MART</span>
                      <span class="text-amber-900 font-mono font-extrabold px-2 py-0.5 rounded-md bg-amber-100 text-[11px]">1F #800</span>
                    </div>
                    <div class="bg-white/95 p-2.5 rounded-xl border border-amber-200/90 shadow-2xs flex items-center justify-between">
                      <span class="font-bold text-slate-800">🏃‍♂️ ASICS Outlet</span>
                      <span class="text-amber-900 font-mono font-extrabold px-2 py-0.5 rounded-md bg-amber-100 text-[11px]">1F #260</span>
                    </div>
                    <div class="bg-white/95 p-2.5 rounded-xl border border-amber-200/90 shadow-2xs flex items-center justify-between">
                      <span class="font-bold text-slate-800">👟 New Balance</span>
                      <span class="text-amber-900 font-mono font-extrabold px-2 py-0.5 rounded-md bg-amber-100 text-[11px]">1F #940 / #270</span>
                    </div>
                    <div class="bg-white/95 p-2.5 rounded-xl border border-amber-200/90 shadow-2xs flex items-center justify-between">
                      <span class="font-bold text-slate-800">🪐 Vivienne Westwood</span>
                      <span class="text-amber-900 font-mono font-extrabold px-2 py-0.5 rounded-md bg-amber-100 text-[11px]">1F #540</span>
                    </div>
                    <div class="bg-white/95 p-2.5 rounded-xl border border-amber-200/90 shadow-2xs flex items-center justify-between">
                      <span class="font-bold text-slate-800">👜 COACH / MENS</span>
                      <span class="text-amber-900 font-mono font-extrabold px-2 py-0.5 rounded-md bg-amber-100 text-[11px]">1F #330 / #340</span>
                    </div>
                    <div class="bg-amber-500/10 hover:bg-amber-500/20 p-2.5 rounded-xl border border-amber-300 flex items-center justify-center cursor-pointer transition active:scale-95" onclick="openAshibinaaFloorModal('1f')">
                      <span class="text-amber-950 font-black text-xs flex items-center gap-1">
                        <span>🔍</span>
                        <span>點擊縮放全螢幕平面圖 ➔</span>
                      </span>
                    </div>
                  </div>
                </div>
              ` : ''}

              <!-- Tips / Gourmet Warning -->
              ${wp.tips ? `
                <div class="bg-slate-50 border border-slate-200 rounded-2xl p-3 text-xs text-slate-700 flex items-start gap-2">
                  <span class="text-base shrink-0" aria-hidden="true">${isFood ? '🥢' : '🛍️'}</span>
                  <p class="leading-relaxed"><strong>${isFood ? '老饕指南：' : '採購攻略：'}</strong>${wp.tips}</p>
                </div>
              ` : ''}

              <!-- Reservation & Branch Guide -->
              ${(wp.reservationInfo || wp.branchTip) ? `
                <div class="bg-amber-50/80 border border-amber-200/90 rounded-2xl p-3 text-xs text-amber-950 space-y-1.5">
                  <div class="flex items-center gap-1.5 font-bold text-amber-900">
                    <span aria-hidden="true">📅</span>
                    <span>訂位規範 ＆ 分店免排隊避雷攻略：</span>
                  </div>
                  ${wp.reservationInfo ? `<p class="leading-relaxed"><strong class="text-amber-900">預約訂位：</strong>${wp.reservationInfo}</p>` : ''}
                  ${wp.branchTip ? `<p class="leading-relaxed"><strong class="text-amber-900">分店推薦：</strong>${wp.branchTip}</p>` : ''}
                </div>
              ` : ''}

              <!-- Backup Dining Options -->
              ${wp.backupOptions && wp.backupOptions.length > 0 ? `
                <div class="bg-indigo-50/80 border border-indigo-200/90 rounded-2xl p-3 text-xs text-indigo-950 space-y-1.5">
                  <div class="flex items-center justify-between font-bold text-indigo-900">
                    <span class="flex items-center gap-1">
                      <span aria-hidden="true">🔄</span>
                      <span>老饕備案推薦（排太長免驚）：</span>
                    </span>
                    <span class="text-[10px] bg-indigo-200/70 text-indigo-900 px-1.5 py-0.5 rounded font-bold">順路首選</span>
                  </div>
                  <div class="space-y-1.5 mt-1">
                    ${wp.backupOptions.map(b => `
                      <div class="text-[11px] text-slate-700 leading-relaxed border-t border-indigo-100/70 pt-1 first:border-none first:pt-0">
                        <strong class="text-indigo-900">• ${b.name}</strong>
                        ${b.tag ? `<span class="ml-1 text-[10px] bg-white px-1 py-0.2 rounded border border-indigo-200 text-indigo-700">${b.tag}</span>` : ''}：
                        <span>${b.desc}</span>
                        ${b.navigationUrl ? `<a href="${b.navigationUrl}" target="_blank" rel="noopener noreferrer" class="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-indigo-100 hover:bg-indigo-200 text-indigo-800 ml-1.5 font-bold transition text-[10px] active:scale-95"><span>🗺️</span><span>導航前往</span></a>` : ''}
                      </div>
                    `).join('')}
                  </div>
                </div>
              ` : ''}

              <!-- Action Buttons -->
              ${renderActionButtons(wp)}

              <!-- Personal Reservation Time Input -->
              <div class="pt-2 border-t border-slate-100 flex items-center gap-2 text-xs">
                <label for="booking-input-${wp.id}" class="text-rose-600 font-bold shrink-0">🍽️ 訂位時間：</label>
                <input type="text" id="booking-input-${wp.id}" value="${userBooking}" placeholder="填入您的預約時間（如 19:30 或 現場排隊）..." onchange="saveStopBooking('${wp.id}', this.value)" class="flex-grow bg-rose-50/40 hover:bg-white focus:bg-white border border-rose-200 focus:border-rose-400 rounded-lg px-2.5 py-1 text-slate-800 font-medium transition">
              </div>

              <!-- Personal Memo Note Input -->
              <div class="flex items-center gap-2 text-xs">
                <label for="note-input-${wp.id}" class="text-slate-400 shrink-0">📝 筆記：</label>
                <input type="text" id="note-input-${wp.id}" value="${userNote}" placeholder="點擊加註個人備忘（如預約號、必買菜單）..." onchange="saveStopNote('${wp.id}', this.value)" class="flex-grow bg-white border border-slate-200 focus:border-slate-400 rounded-lg px-2.5 py-1 text-slate-700 transition">
              </div>
            </div>

          </div>
        </div>
      `);
      return;
    }

    // Category 3: 景點 / 絕景 (Attractions) -> Full postcard style with rich image
    cards.push(`
      <div class="relative group" id="timeline-card-${wp.id}">
        <!-- Custom Pin Dot -->
        <div class="absolute -left-[31px] sm:-left-[39px] top-2.5 w-7 h-7 rounded-full bg-white border-4 flex items-center justify-center shadow-sm z-10" style="border-color: ${wp.color || day.themeColor}">
          <span class="w-2 h-2 rounded-full" style="background-color: ${wp.color || day.themeColor}"></span>
        </div>

        <div class="bg-white/95 backdrop-blur-md rounded-3xl p-4 sm:p-5 border border-slate-200/90 shadow-card hover:shadow-lg transition-all duration-300 space-y-2.5">
          <!-- Header: Tags & Time & Toggle -->
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="flex items-center space-x-1.5 sm:space-x-2 flex-wrap gap-y-1">
              <span class="text-xs font-bold px-2.5 py-1 rounded-lg text-white shadow-xs" style="background-color: ${wp.color || day.themeColor}">
                ${wp.icon || '🏖️'} ${wp.category}
              </span>
              ${progressBadge}
              <span id="booking-badge-${wp.id}" class="text-[11px] font-bold px-2 py-0.5 rounded-md bg-amber-50 text-amber-700 border border-amber-200 font-mono ${userBooking ? '' : 'hidden'}">
                🏷️ 預約: ${userBooking}
              </span>
              ${(wp.tags || []).map(t => `<span class="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-slate-100 text-slate-600 font-medium">${t}</span>`).join('')}
            </div>
            <div class="flex items-center gap-2">
              <div class="flex items-center space-x-1 text-xs sm:text-sm font-bold text-slate-800">
                <svg class="w-3.5 h-3.5 text-slate-400" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z"/></svg>
                <span class="font-mono">${wp.time}</span>
              </div>
              ${toggleBtnHtml}
            </div>
          </div>

          <!-- Title -->
          <div>
            <h4 class="text-base sm:text-lg font-black text-slate-900 flex items-center gap-2 cursor-pointer" onclick="toggleCard('${wp.id}')">
              <span>${idx + 1}. ${wp.name}</span>
            </h4>
          </div>

          <!-- Collapsed Quick Summary Strip -->
          ${summaryStripHtml}

          <!-- Collapsible Details Container -->
          <div id="card-details-${wp.id}" class="${isCollapsed ? 'hidden' : ''} space-y-3 pt-1">
            <!-- Postcard Thumbnail if available -->
            ${wp.image ? `
              <div class="relative h-40 sm:h-48 w-full rounded-2xl overflow-hidden shadow-xs group/img">
                <img loading="lazy" decoding="async" src="${wp.image}" class="w-full h-full object-cover group-hover/img:scale-105 transition duration-500" alt="${wp.name}">
                <div class="absolute inset-0 bg-gradient-to-t from-slate-950/70 via-transparent to-transparent"></div>
                <div class="absolute bottom-2.5 left-3 right-3 flex items-center justify-between text-white">
                  <span class="text-[11px] font-bold bg-black/50 backdrop-blur-md px-2 py-0.5 rounded-lg">📍 ${wp.name.split(' ')[0]}</span>
                  <span class="text-[10px] bg-accent-gold text-on-gold font-black px-2 py-0.5 rounded-full shadow-xs" style="background-color:#fbbf24; color:#451a03;">必訪景點</span>
                </div>
              </div>
            ` : ''}

            <!-- Desc -->
            <p class="text-xs sm:text-sm text-slate-600 leading-relaxed">
              ${wp.desc || ''}
            </p>

            <!-- Tips / Practical Warning -->
            ${wp.tips ? `
              <div class="bg-slate-50 border border-slate-200 rounded-2xl p-3 text-xs text-slate-700 flex items-start gap-2">
                <span class="text-slate-400 shrink-0 text-sm" aria-hidden="true">💡</span>
                <p class="leading-relaxed"><strong>攻略指南：</strong>${wp.tips}</p>
              </div>
            ` : ''}

            <!-- Navigation & Quick Action Bar -->
            ${renderActionButtons(wp)}

            <!-- Personal Memo Note Input -->
            <div class="pt-2 border-t border-slate-100 flex items-center gap-2 text-xs">
              <label for="note-input-${wp.id}" class="text-slate-400 shrink-0">📝 筆記：</label>
              <input type="text" id="note-input-${wp.id}" value="${userNote}" placeholder="點擊加註個人備忘（如預約號、必買菜單）..." onchange="saveStopNote('${wp.id}', this.value)" class="flex-grow bg-slate-50 hover:bg-white focus:bg-white border border-transparent focus:border-slate-300 rounded-lg px-2.5 py-1 text-slate-700 transition">
            </div>
          </div>

        </div>
      </div>
    `);
  });

  container.innerHTML = cards.join('');
}

/* =========================================================================
   CARD FOLDING & ACCORDION SYSTEM
   ========================================================================= */
function toggleCard(wpId) {
  if (collapsedCardIds.has(wpId)) {
    collapsedCardIds.delete(wpId);
  } else {
    collapsedCardIds.add(wpId);
  }
  applyCardState(wpId);
}

function expandCard(wpId) {
  if (collapsedCardIds.has(wpId)) {
    collapsedCardIds.delete(wpId);
    applyCardState(wpId);
  }
}

function toggleAllCards(expand) {
  const day = tripData.days[currentDayIndex];
  if (!day || !day.waypoints) return;

  isTimelineCollapsedMode = !expand;
  if (expand) {
    collapsedCardIds.clear();
  } else {
    day.waypoints.forEach(wp => collapsedCardIds.add(wp.id));
  }

  day.waypoints.forEach(wp => applyCardState(wp.id));
  showToast(expand ? '已展開所有景點完整照片與攻略' : '已收合為精簡時間軸清單', expand ? '📖' : '🗂️');
}

function applyCardState(wpId) {
  const isCollapsed = collapsedCardIds.has(wpId);
  const details = document.getElementById(`card-details-${wpId}`);
  const summary = document.getElementById(`card-summary-${wpId}`);
  const toggleBtn = document.getElementById(`card-toggle-${wpId}`);

  if (details) {
    if (isCollapsed) {
      details.classList.add('hidden');
    } else {
      details.classList.remove('hidden');
    }
  }
  if (summary) {
    if (isCollapsed) {
      summary.classList.remove('hidden');
    } else {
      summary.classList.add('hidden');
    }
  }
  if (toggleBtn) {
    toggleBtn.innerHTML = `
      <span class="text-[11px] font-medium text-slate-600">${isCollapsed ? '展開' : '收合'}</span>
      <span class="text-[10px] transform ${isCollapsed ? 'rotate-180' : ''} transition-transform duration-200">▲</span>
    `;
    toggleBtn.title = isCollapsed ? '展開完整攻略' : '收合卡片';
    toggleBtn.setAttribute('aria-expanded', !isCollapsed);
    toggleBtn.setAttribute('aria-label', isCollapsed ? '展開完整詳情' : '收合卡片');
  }
}

function renderFeaturedGuide(day) {
  const box = document.getElementById('dayFeaturedGuideBox');

  if (day.day === 1) {
    box.innerHTML = `
      <div class="flex items-center justify-between border-b border-slate-100 pb-3 gap-2">
        <div class="flex items-center space-x-2">
          <span class="text-xl">🛍️</span>
          <div>
            <h4 class="font-bold text-slate-900 text-sm sm:text-base">ASHIBINAA 必逛 5 大專櫃快攻</h4>
            <p class="text-xs text-slate-500">18:40~20:00 鎖定 1F 櫃位高效率採購</p>
          </div>
        </div>
        <button type="button" onclick="openAshibinaaFloorModal('1f')" class="text-[11px] bg-amber-500 hover:bg-amber-600 text-white font-bold px-2.5 py-1 rounded-full shrink-0 transition cursor-pointer shadow-2xs">🗺️ 1F平面圖</button>
      </div>

      <div class="space-y-2 text-xs">
        <div class="p-2.5 bg-rose-50 rounded-xl border border-rose-200">
          <div class="flex items-center justify-between font-bold text-rose-900">
            <span>🪐 Vivienne Westwood (1F #540)</span>
            <span class="text-[10px] bg-rose-600 text-white px-1.5 py-0.2 rounded">中央大道</span>
          </div>
          <p class="text-slate-600 text-[11px] mt-0.5">經典土星飾品、皮夾與服飾，近 550 區新秀麗。</p>
        </div>

        <div class="p-2.5 bg-amber-50 rounded-xl border border-amber-200">
          <div class="flex items-center justify-between font-bold text-amber-950">
            <span>👜 COACH / COACH MENS (1F #330 / #340)</span>
            <span class="text-[10px] text-amber-900 bg-amber-200/70 px-1.5 py-0.2 rounded font-bold">男女專櫃</span>
          </div>
          <p class="text-slate-600 text-[11px] mt-0.5">暢貨價搭旅人 Coupon 券享額外折扣。</p>
        </div>

        <div class="p-2.5 bg-slate-50 rounded-xl border border-slate-200">
          <div class="flex items-center justify-between font-bold text-slate-800">
            <span>👟 ABC-MART (#800) • ASICS (#260) • NB (#940)</span>
            <span class="text-[10px] text-sky-700 bg-sky-50 px-1.5 py-0.2 rounded font-bold">運動鞋款</span>
          </div>
          <p class="text-slate-600 text-[11px] mt-0.5">全集中於 1F，免爬樓梯沿東側與中央走廊一氣呵成！</p>
        </div>
      </div>
    `;
  } else if (day.day === 2) {
    box.innerHTML = `
      <div class="flex items-center justify-between border-b border-slate-100 pb-3">
        <div class="flex items-center space-x-2">
          <span class="text-xl">🐋</span>
          <div>
            <h4 class="font-bold text-slate-900 text-sm sm:text-base">美麗海水族館 ＆ 北部精華</h4>
            <p class="text-xs text-slate-500">餵食秀、古宇利蝦蝦飯與停車指南</p>
          </div>
        </div>
        <span class="text-[11px] bg-sky-50 text-sky-700 font-bold px-2 py-0.5 rounded-full">中北部亮點</span>
      </div>

      <div class="space-y-2 text-xs text-slate-700">
        <div class="p-2.5 bg-sky-50 rounded-xl border border-sky-200">
          <strong class="text-sky-900 block">🐋 鯨鯊餵食直立進食秀：</strong>
          <p class="text-[11px] text-slate-600 mt-0.5">下午 <strong>15:00</strong> 與 <strong>17:00</strong> 兩場，建議提早 15 分鐘至黑潮之海大水槽前階梯卡位！</p>
        </div>
        <div class="p-2.5 bg-amber-50 rounded-xl border border-amber-200">
          <strong class="text-amber-900 block">🍤 古宇利蝦蝦飯點餐秘訣：</strong>
          <p class="text-[11px] text-slate-600 mt-0.5">點選蒜香奶油原味或辣味，頂樓露台能飽覽整座古宇利大橋的蔚藍海景。</p>
        </div>
        <div class="p-2.5 bg-slate-50 rounded-xl border border-slate-200">
          <strong class="text-slate-800 block">🅿️ 水族館最佳停車位：</strong>
          <p class="text-[11px] text-slate-600 mt-0.5">直接導航 <strong>P7 (北停車場)</strong>，有立體遮陽且直通水族館入口電梯。</p>
        </div>
      </div>
    `;
  } else if (day.day === 3) {
    box.innerHTML = `
      <div class="flex items-center justify-between border-b border-slate-100 pb-3">
        <div class="flex items-center space-x-2">
          <span class="text-xl">🎆</span>
          <div>
            <h4 class="font-bold text-slate-900 text-sm sm:text-base">中部蔚藍跨海 ＆ 美國村落日煙火攻略</h4>
            <p class="text-xs text-slate-500">海中道路、達摩開運、落日沙灘與週六璀璨煙火</p>
          </div>
        </div>
        <span class="text-[11px] bg-indigo-50 text-indigo-700 font-bold px-2 py-0.5 rounded-full">跨海與花火</span>
      </div>

      <div class="space-y-2 text-xs text-slate-700">
        <div class="p-2.5 bg-indigo-50 rounded-xl border border-indigo-200">
          <strong class="text-indigo-900 block">🎆 美國村週六 20:00 海上煙火秘境：</strong>
          <p class="text-[11px] text-slate-600 mt-0.5">每週六 20:00 準時施放 3 分鐘海上煙火！最佳無遮蔽視角位於 <strong>Depot Island Boardwalk 臨海木棧道</strong> 或 <strong>Sunset Beach 堤防</strong>，建議 19:45 提前卡位。</p>
        </div>
        <div class="p-2.5 bg-sky-50 rounded-xl border border-sky-200">
          <strong class="text-sky-900 block">🌊 海中道路跨海公路 ＆ 濱比嘉島：</strong>
          <p class="text-[11px] text-slate-600 mt-0.5">全長 4.7 公里海上長虹，兩側太平洋碧藍絕景。中途於「海之驛 Ayahashi 館」2樓遠眺拍照，並可延伸過橋至神之島濱比嘉散策。</p>
        </div>
        <div class="p-2.5 bg-amber-50 rounded-xl border border-amber-200">
          <strong class="text-amber-900 block">🏯 首里達摩寺開運 ＆ 19:30 赤嶺還車提點：</strong>
          <p class="text-[11px] text-slate-600 mt-0.5">首里達摩寺可體驗日本開運不倒翁祈願；傍晚建議 <strong>17:50 前自美國村啟程南下</strong> 避開 58 號下班尖峰塞車，於 <strong>19:30 前</strong> 抵達 Heat Sports 赤嶺門市完成交車（還車前加滿油），再搭單軌前往久茂地享用頂級燒肉！</p>
        </div>
      </div>
    `;
  } else {
    box.innerHTML = `
      <div class="flex items-center justify-between border-b border-slate-100 pb-3">
        <div class="flex items-center space-x-2">
          <span class="text-xl">🎁</span>
          <div>
            <h4 class="font-bold text-slate-900 text-sm sm:text-base">那霸機場伴手禮必買清單</h4>
            <p class="text-xs text-slate-500">國內線 2F 伴手禮街精選推薦</p>
          </div>
        </div>
        <span class="text-[11px] bg-amber-50 text-amber-700 font-bold px-2 py-0.5 rounded-full">返程特選</span>
      </div>

      <div class="space-y-2 text-xs text-slate-700">
        <div class="p-2.5 bg-amber-50 rounded-xl border border-amber-200">
          <strong class="text-amber-900 block">1. Fukugiya 蜂蜜年輪蛋糕：</strong>
          <p class="text-[11px] text-slate-600 mt-0.5">沖繩產黑糖與蜂蜜烘焙，香氣濃郁外皮微脆。</p>
        </div>
        <div class="p-2.5 bg-slate-50 rounded-xl border border-slate-200">
          <strong class="text-slate-800 block">2. Royce' 石垣島黑糖生巧克力：</strong>
          <p class="text-[11px] text-slate-600 mt-0.5">沖繩限定版，可加購保冷袋托運。</p>
        </div>
        <div class="p-2.5 bg-sky-50 rounded-xl border border-sky-200">
          <strong class="text-sky-900 block">3. oHacorté 水果塔夾心餅：</strong>
          <p class="text-[11px] text-slate-600 mt-0.5">文青風包裝，精選沖繩檸檬與莓果夾心。</p>
        </div>
      </div>
    `;
  }
}

/* =========================================================================
   4. LEFT SECTION TABS & RESTAURANT RESERVATION GUIDE
   ========================================================================= */
let currentLeftTab = 'timeline';

function switchLeftTab(tabName) {
  currentLeftTab = tabName;
  const btnTimeline = document.getElementById('btnLeftTabTimeline');
  const btnDining = document.getElementById('btnLeftTabDining');
  const timelineContainer = document.getElementById('timelineContainer');
  const diningContainer = document.getElementById('diningGuideContainer');
  const timelineControls = document.getElementById('timelineControlButtons');

  if (tabName === 'timeline') {
    if (btnTimeline) btnTimeline.className = 'px-3 sm:px-3.5 py-1.5 rounded-xl text-xs font-black transition-all flex items-center gap-1.5 bg-white text-okinawa-ocean shadow-xs cursor-pointer';
    if (btnDining) btnDining.className = 'px-3 sm:px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 text-slate-600 hover:text-slate-900 cursor-pointer';
    if (timelineContainer) timelineContainer.classList.remove('hidden');
    if (diningContainer) diningContainer.classList.add('hidden');
    if (timelineControls) timelineControls.classList.remove('hidden');
  } else {
    if (btnDining) btnDining.className = 'px-3 sm:px-3.5 py-1.5 rounded-xl text-xs font-black transition-all flex items-center gap-1.5 bg-white text-rose-600 shadow-xs cursor-pointer';
    if (btnTimeline) btnTimeline.className = 'px-3 sm:px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 text-slate-600 hover:text-slate-900 cursor-pointer';
    if (timelineContainer) timelineContainer.classList.add('hidden');
    if (diningContainer) {
      diningContainer.classList.remove('hidden');
      renderDiningGuide();
    }
    if (timelineControls) timelineControls.classList.add('hidden');
  }
}

function jumpFromDiningToSpot(dayIndex, spotId) {
  switchLeftTab('timeline');
  jumpToSpot(dayIndex, spotId);
}

function jumpFromTaxFreeToSpot(dayIndex, spotId) {
  closeModal('taxFreeModal');
  jumpToSpot(dayIndex, spotId);
}

function switchTaxFreeTab(tabName) {
  const btnFlow = document.getElementById('btnTaxTabFlow');
  const btnApps = document.getElementById('btnTaxTabApps');
  const contentFlow = document.getElementById('taxFreeTabFlowContent');
  const contentApps = document.getElementById('taxFreeTabAppsContent');

  if (tabName === 'flow') {
    if (btnFlow) btnFlow.className = 'flex-1 py-2 rounded-lg font-bold transition bg-white text-okinawa-ocean shadow-xs cursor-pointer segmented-tab-btn';
    if (btnApps) btnApps.className = 'flex-1 py-2 rounded-lg font-bold transition text-slate-600 hover:text-slate-900 cursor-pointer';
    if (contentFlow) contentFlow.classList.remove('hidden');
    if (contentApps) contentApps.classList.add('hidden');
  } else {
    if (btnApps) btnApps.className = 'flex-1 py-2 rounded-lg font-bold transition bg-white text-okinawa-ocean shadow-xs cursor-pointer segmented-tab-btn';
    if (btnFlow) btnFlow.className = 'flex-1 py-2 rounded-lg font-bold transition text-slate-600 hover:text-slate-900 cursor-pointer';
    if (contentFlow) contentFlow.classList.add('hidden');
    if (contentApps) contentApps.classList.remove('hidden');
  }
}

function renderDiningGuide() {
  const container = document.getElementById('diningGuideContainer');
  if (!container) return;

  container.innerHTML = `
    <!-- Summary Header Banner -->
    <div class="bg-gradient-to-br from-rose-50 via-amber-50/60 to-orange-50 border-2 border-rose-200/90 rounded-3xl p-4 sm:p-5 shadow-card space-y-2.5">
      <div class="flex items-center justify-between gap-2 border-b border-rose-200/60 pb-2.5">
        <div class="flex items-center space-x-2">
          <span class="text-2xl">🍽️</span>
          <div>
            <h3 class="font-black text-slate-900 text-base sm:text-lg">沖繩 4 天 3 夜餐廳訂位 ＆ 避雷全攻略</h3>
            <p class="text-xs text-slate-500">依店家營運規範精準整理 • 提前線上訂位 • App外帶預約 • 現場抽號錯峰指南</p>
          </div>
        </div>
        <button onclick="switchLeftTab('timeline')" class="text-xs font-bold px-3 py-1.5 bg-white hover:bg-slate-50 text-slate-700 rounded-xl border border-slate-200 shadow-2xs transition">
          返回時間軸 ➔
        </button>
      </div>
      <div class="flex flex-wrap gap-1.5 text-[11px] font-bold">
        <span class="px-2.5 py-1 rounded-lg bg-rose-500 text-white shadow-2xs">🔥 2 家強烈建議提前訂位</span>
        <span class="px-2.5 py-1 rounded-lg bg-amber-100 text-amber-900 border border-amber-300">📞 2 家建議電話/App預訂</span>
        <span class="px-2.5 py-1 rounded-lg bg-sky-100 text-sky-900 border border-sky-300">🎫 4 家熱門現場抽號避雷</span>
      </div>
    </div>

    <!-- Section 1: 最關鍵・強烈建議提前訂位 -->
    <div class="space-y-3">
      <div class="flex items-center justify-between border-b border-slate-200/80 pb-1.5">
        <div class="flex items-center space-x-2">
          <span class="text-lg">🔥</span>
          <h4 class="font-black text-slate-900 text-sm sm:text-base">最關鍵・強烈建議提前訂位（2 家）</h4>
        </div>
        <span class="text-[10px] bg-rose-500 text-white font-bold px-2 py-0.5 rounded-full">避免大排長龍</span>
      </div>

      <!-- Card 1: 琉球的牛 -->
      <div class="bg-white/95 backdrop-blur-md rounded-3xl p-4 sm:p-5 border-2 border-rose-200 shadow-card space-y-3 hover:shadow-lg transition">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex items-center gap-2 flex-wrap">
            <span class="text-xs font-black px-2.5 py-1 rounded-lg bg-rose-600 text-white shadow-2xs">🥩 燒肉 琉球的牛 (那霸久茂地店)</span>
            <span class="text-[11px] font-bold px-2 py-0.5 rounded-md bg-rose-50 text-rose-700 border border-rose-200 font-mono">Day 3 晚餐 19:50</span>
            <span class="text-[10px] bg-red-100 text-red-900 font-bold px-1.5 py-0.5 rounded">極上黑毛和牛</span>
          </div>
          <span class="text-xs font-mono font-bold text-slate-500">TEL: 098-988-3409</span>
        </div>

        <div class="bg-rose-50/80 border border-rose-200 rounded-2xl p-3 text-xs text-rose-950 space-y-1">
          <div class="font-bold text-rose-900 flex items-center gap-1.5">
            <span>⚠️ 訂位攻略與關鍵理由：</span>
          </div>
          <p class="leading-relaxed"><strong>【強烈建議出發前 1~2 週線上預訂】</strong>！琉球的牛在沖繩有三家店，之所以首推【久茂地店】，是因為剛好在 19:30 赤嶺還車後搭單軌直達縣廳前站，<strong>【全員可暢飲 Orion 生啤與泡盛梅酒，完全無自駕酒駕顧慮】</strong>！若未預約現場候補需等 30~50 分鐘以上。</p>
        </div>

        <div class="text-xs text-slate-700 space-y-1">
          <p>• <strong>老饕點餐建議：</strong>雙人必點「頂級特選上等牛五花盛合套餐」，油花如大理石般細緻，炭火炙燒 5 秒入口即化；搭配炙燒和牛握壽司與石鍋拌飯極度滿足。</p>
          <p>• <strong>老饕備案：</strong>WAGYU SUKIYAKI 極~GOKU~（黑毛和牛壽喜燒/支援線上預約）、沖繩麵 EIBUN、Buchi 久茂地炭火內臟燒肉、通堂拉麵。</p>
        </div>

        <div class="pt-2 border-t border-slate-100 flex flex-wrap items-center gap-2">
          <a href="https://www.u-shi.net/" target="_blank" rel="noopener noreferrer" class="flex-1 min-w-[140px] px-3.5 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 shadow-sm active:scale-95 transition">
            <span>🔗</span>
            <span>TableCheck 官網中文線上訂位</span>
          </a>
          <a href="tel:098-988-3409" class="px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold font-mono flex items-center gap-1">
            <span>📞</span>
            <span>致電保留</span>
          </a>
          <button onclick="jumpFromDiningToSpot(2, 'd3-12')" class="px-3.5 py-2 bg-sky-50 hover:bg-sky-100 text-sky-800 rounded-xl text-xs font-bold flex items-center gap-1 transition">
            <span>📍</span>
            <span>查看 Day 3 行程卡片</span>
          </button>
        </div>
      </div>

      <!-- Card 2: テンダーロインステーキハウス (菲力牛排) -->
      <div class="bg-white/95 backdrop-blur-md rounded-3xl p-4 sm:p-5 border-2 border-amber-200 shadow-card space-y-3 hover:shadow-lg transition">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex items-center gap-2 flex-wrap">
            <span class="text-xs font-black px-2.5 py-1 rounded-lg bg-amber-600 text-white shadow-2xs">🥩 テンダーロインステーキハウス 那覇東町店</span>
            <span class="text-[11px] font-bold px-2 py-0.5 rounded-md bg-amber-50 text-amber-700 border border-amber-200 font-mono">Day 1 晚餐 20:50 (建議約 21:00)</span>
            <span class="text-[10px] bg-amber-100 text-amber-900 font-bold px-1.5 py-0.5 rounded">厚切菲力</span>
          </div>
          <span class="text-xs font-mono font-bold text-slate-500">TEL: 098-971-4528</span>
        </div>

        <div class="bg-amber-50/80 border border-amber-200 rounded-2xl p-3 text-xs text-amber-950 space-y-1">
          <div class="font-bold text-amber-900 flex items-center gap-1.5">
            <span>💡 訂位指引與省時秘訣：</span>
          </div>
          <p class="leading-relaxed"><strong>【可線上網路預約免排隊】</strong>：支援日本 Hotpepper / Tabelog 線上訂位，亦可電洽 098-971-4528。距離 Nest Hotel 步行僅 3 分鐘。比起鄰近的傑克牛排大排長龍 30~50 分鐘且無法預約，此店提前預約即可第一天下機出關直奔從容入座！</p>
        </div>

        <div class="text-xs text-slate-700 space-y-1">
          <p>• <strong>肉質亮點：</strong>2026年盛大開幕高評價專門店，主打少油花負擔、軟嫩多汁的頂級厚切菲力牛排，鐵板滋滋作響。</p>
          <p>• <strong>現場排隊備案：</strong>傑克牛排館（昭和美軍懷舊名店/現場抽號候位約 15~25 分鐘）、HANGERBAR CLAMP 美式漢堡、Miruku 阿古豬涮涮鍋。</p>
        </div>

        <div class="pt-2 border-t border-slate-100 flex flex-wrap items-center gap-2">
          <a href="${buildGoogleMapsDirectionsUrl({ googleMapsQuery: 'テンダーロインステーキハウス 那覇東町店', googleMapsTravelMode: 'walking' })}" target="_blank" rel="noopener noreferrer" class="flex-1 min-w-[120px] px-3.5 py-2 bg-okinawa-ocean hover:bg-sky-700 text-white rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 shadow-sm active:scale-95 transition">
            <span>🗺️</span>
            <span>步行導航前往</span>
          </a>
          <a href="tel:098-971-4528" class="px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold font-mono flex items-center gap-1">
            <span>📞</span>
            <span>電話預約</span>
          </a>
          <button onclick="jumpFromDiningToSpot(0, 'd1-4')" class="px-3.5 py-2 bg-amber-50 hover:bg-amber-100 text-amber-800 rounded-xl text-xs font-bold flex items-center gap-1 transition">
            <span>📍</span>
            <span>查看 Day 1 行程卡片</span>
          </button>
        </div>
      </div>
    </div>

    <!-- Section 2: 建議出發前電話預訂 / App 線上點單 -->
    <div class="space-y-3 pt-2">
      <div class="flex items-center justify-between border-b border-slate-200/80 pb-1.5">
        <div class="flex items-center space-x-2">
          <span class="text-lg">📞</span>
          <h4 class="font-black text-slate-900 text-sm sm:text-base">建議出發前電話預訂 / App 線上點單（2 家）</h4>
        </div>
        <span class="text-[10px] bg-amber-500 text-white font-bold px-2 py-0.5 rounded-full">提早安排零壓力</span>
      </div>

      <div class="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
        <!-- Card 3: 濱比嘉島 てぃーらぶい -->
        <div class="bg-white/95 backdrop-blur-md rounded-3xl p-4 border border-slate-200 shadow-card space-y-2.5">
          <div class="flex items-center justify-between gap-1">
            <span class="text-xs font-bold px-2 py-0.5 rounded-lg bg-emerald-600 text-white">🍱 てぃーらぶい (Tirabui)</span>
            <span class="text-[10px] text-slate-400 font-mono">Day 3 12:30</span>
          </div>
          <p class="text-xs text-slate-600 leading-relaxed">
            <strong>神之島百年古民家食堂</strong>：隱身在咕咾石矮牆間，品嚐島野菜天婦羅與鹽炊阿古豬。座位少，建議出發前 1~2 天致電 <strong>098-977-7688</strong> 預訂 12:30 席位。
          </p>
          <div class="text-[11px] text-slate-500">
            • <strong>客滿備案：</strong>海中道路中央「海之驛 2F 海景餐廳」(免排隊)、丸吉食品現炸小螃蟹天婦羅。
          </div>
          <div class="pt-1.5 flex items-center gap-1.5">
            <a href="tel:098-977-7688" class="flex-1 py-1.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 rounded-xl text-center text-xs font-bold">
              📞 致電預訂
            </a>
            <button onclick="jumpFromDiningToSpot(2, 'd3-5')" class="flex-1 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-center text-xs font-semibold">
              📍 查看卡片
            </button>
          </div>
        </div>

        <!-- Card 4: Potama 豬肉蛋飯糰 -->
        <div class="bg-white/95 backdrop-blur-md rounded-3xl p-4 border border-slate-200 shadow-card space-y-2.5">
          <div class="flex items-center justify-between gap-1">
            <span class="text-xs font-bold px-2 py-0.5 rounded-lg bg-orange-600 text-white">🍙 Potama 牧志本店</span>
            <span class="text-[10px] text-slate-400 font-mono">Day 4 09:05</span>
          </div>
          <p class="text-xs text-slate-600 leading-relaxed">
            <strong>免排隊密技</strong>：現場常排隊 40 分鐘。強烈建議手機下載官方<strong>「FastPick App」</strong>提早 30~60 分鐘線上點單付款，指定 09:15~09:25 取餐，直接到外帶窗口提領！
          </p>
          <div class="text-[11px] text-slate-500">
            • <strong>特色推薦：</strong>現炸海老明太子厚蛋飯糰、苦瓜天婦羅飯糰。
          </div>
          <div class="pt-1.5 flex items-center gap-1.5">
            <a href="${buildGoogleMapsDirectionsUrl({ googleMapsQuery: 'ポーたま 牧志市場店', googleMapsTravelMode: 'walking' })}" target="_blank" rel="noopener noreferrer" class="flex-1 py-1.5 bg-orange-50 hover:bg-orange-100 text-orange-800 rounded-xl text-center text-xs font-bold">
              🗺️ 步行前往
            </a>
            <button onclick="jumpFromDiningToSpot(3, 'd4-2')" class="flex-1 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-center text-xs font-semibold">
              📍 查看卡片
            </button>
          </div>
        </div>
      </div>
    </div>

    <!-- Section 3: 熱門現場抽號名店（避雷攻略） -->
    <div class="space-y-3 pt-2">
      <div class="flex items-center justify-between border-b border-slate-200/80 pb-1.5">
        <div class="flex items-center space-x-2">
          <span class="text-lg">🎫</span>
          <h4 class="font-black text-slate-900 text-sm sm:text-base">熱門現場抽號名店（避雷與錯峰攻略）</h4>
        </div>
        <span class="text-[10px] bg-sky-500 text-white font-bold px-2 py-0.5 rounded-full">現場抽號不開預約</span>
      </div>

      <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
        <div class="p-3 bg-slate-50/90 rounded-2xl border border-slate-200 space-y-1">
          <div class="flex items-center justify-between font-bold text-slate-900">
            <span>🥢 百年古家 大家 阿古豬 (名護)</span>
            <span class="text-[10px] text-amber-700 bg-amber-50 px-1.5 py-0.2 rounded">Day 2 14:05</span>
          </div>
          <p class="text-slate-600 text-[11px] leading-relaxed">
            午餐（11:00-16:00）不開預約僅現場抽號。行程特意安排在 <strong>14:05 抵達</strong>，完美錯過中午尖峰，免大排長龍！
          </p>
        </div>

        <div class="p-3 bg-slate-50/90 rounded-2xl border border-slate-200 space-y-1">
          <div class="flex items-center justify-between font-bold text-slate-900">
            <span>🍤 古宇利蝦蝦飯 (KOURI SHRIMP)</span>
            <span class="text-[10px] text-amber-700 bg-amber-50 px-1.5 py-0.2 rounded">Day 2 12:30</span>
          </div>
          <p class="text-slate-600 text-[11px] leading-relaxed">
            全店採現場觸控式螢幕點餐機（可刷卡/現金）。12:30 抵達搶先點單，在頂樓露台吹海風等叫號。
          </p>
        </div>

        <div class="p-3 bg-slate-50/90 rounded-2xl border border-slate-200 space-y-1">
          <div class="flex items-center justify-between font-bold text-slate-900">
            <span>🥞 Seaside Cafe Hanon (美國村)</span>
            <span class="text-[10px] text-indigo-700 bg-indigo-50 px-1.5 py-0.2 rounded">Day 3 16:35</span>
          </div>
          <p class="text-slate-600 text-[11px] leading-relaxed">
            不開放訂位，於門口平板電腦登記取號，支援手機掃 QR Code 查看即時叫號進度，等候時可在 Depot Island 商店街漫步。
          </p>
        </div>

        <div class="p-3 bg-slate-50/90 rounded-2xl border border-slate-200 space-y-1">
          <div class="flex items-center justify-between font-bold text-slate-900">
            <span>☕ TURNER COFFEE (波上宮旁外帶吧)</span>
            <span class="text-[10px] text-emerald-700 bg-emerald-50 px-1.5 py-0.2 rounded">Day 2 09:05</span>
          </div>
          <p class="text-slate-600 text-[11px] leading-relaxed">
            波上宮步行 3 分鐘外帶咖啡吧，推薦黑糖拿鐵與冰滴（⚠️表定 10:30 營業、不定休，依 IG @turner._2020 公告為主；若未開可於北上途經 07:00 開門的 .uki 冠軍咖啡補喝）。
          </p>
        </div>
      </div>
    </div>

    <!-- Section 4: 第一夜國際通行程 (雪塩霜淇淋 & 唐吉訶德) -->
    <div class="bg-gradient-to-r from-sky-50/90 via-cyan-50/60 to-purple-50/80 rounded-3xl p-4 border border-sky-200/90 shadow-sm space-y-2 text-xs">
      <div class="flex items-center justify-between font-bold text-slate-900">
        <span class="flex items-center gap-1.5">
          <span>🌙</span>
          <span>第一晚國際通夜遊亮點 (Day 1 晚間)</span>
        </span>
        <span class="text-[10px] bg-sky-200/80 text-sky-900 px-2 py-0.5 rounded font-black">21:40~23:30</span>
      </div>
      <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-[11px] text-slate-700 pt-1">
        <div class="p-2.5 bg-white/90 rounded-xl border border-sky-200/80 space-y-0.5">
          <strong class="text-sky-900 block font-bold">🍦 宮古島の雪塩 国際通り本店 ＆ 雪塩さんど本店 (21:40~22:15)：</strong>
          <p>必買招牌雪塩さんど夾心餅乾與現擠雪塩霜淇淋！自由撒上柚子、抹茶、可可等風味鹽調味，松尾分店亦可順路補貨。</p>
          <div class="pt-1">
            <button onclick="jumpFromDiningToSpot(0, 'd1-5')" class="text-[10px] text-sky-700 bg-sky-50 hover:bg-sky-100 px-2 py-0.5 rounded font-bold transition">📍 查看卡片</button>
          </div>
        </div>
        <div class="p-2.5 bg-white/90 rounded-xl border border-purple-200/80 space-y-0.5">
          <strong class="text-purple-900 block font-bold">🐧 唐吉訶德 國際通店 (22:30~23:30)：</strong>
          <p>全棟 24 小時不打烊！第一晚採購首夜啤酒宵夜與隨身藥妝，滿 ¥5,000 直接免稅，步行 10 分即可返回飯店。</p>
          <div class="pt-1">
            <button onclick="jumpFromDiningToSpot(0, 'd1-6')" class="text-[10px] text-purple-700 bg-purple-50 hover:bg-purple-100 px-2 py-0.5 rounded font-bold transition">📍 查看卡片</button>
          </div>
        </div>
      </div>
    </div>

    <!-- Section 5: 深夜食堂神級推薦 ＆ 寶可夢官方旗艦 -->
    <div class="bg-gradient-to-r from-rose-50/90 via-amber-50/60 to-yellow-50/80 rounded-3xl p-4 sm:p-5 border-2 border-amber-200/90 shadow-card space-y-3">
      <div class="flex items-center justify-between border-b border-amber-200/70 pb-2">
        <div class="flex items-center space-x-2">
          <span class="text-xl">🌟</span>
          <h4 class="font-black text-slate-900 text-sm sm:text-base">新增私藏亮點：深夜神級拉麵 ＆ 寶可夢官方旗艦</h4>
        </div>
        <span class="text-[10px] bg-amber-500 text-white font-bold px-2 py-0.5 rounded-full">新入精選</span>
      </div>

      <div class="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
        <!-- Maruko Card -->
        <div class="bg-white/95 rounded-2xl p-3.5 border border-amber-200 space-y-2 flex flex-col justify-between">
          <div class="space-y-1">
            <div class="flex items-center justify-between gap-1">
              <span class="font-bold text-slate-900 flex items-center gap-1">
                <span>🍜</span>
                <span>Ramen Paradise Maruko (丸幸)</span>
              </span>
              <span class="text-[10px] bg-rose-100 text-rose-800 font-bold px-1.5 py-0.5 rounded">Day 2 宵夜 22:30</span>
            </div>
            <div class="text-[11px] text-amber-800 font-medium">★ Google 評價 4.9 分神級隱藏版・那霸松尾巷弄</div>
            <p class="text-slate-600 text-[11px] leading-relaxed">
              專注單一品項濃厚豚骨醬油拉麵！湯頭濃醇甘甜、毫無腥臊味，叉燒厚切炙烤香氣逼人。推薦選細麵，吃完可加「替玉」！夜間 18:00 營業至深夜 24:00/01:00，長途自駕回飯店後的極致暖胃收尾。
            </p>
          </div>
          <div class="pt-2 border-t border-slate-100 flex items-center gap-1.5">
            <a href="${buildGoogleMapsDirectionsUrl({ googleMapsQuery: 'ラーメンパラダイス丸幸 沖縄 那覇', googleMapsTravelMode: 'walking' })}" target="_blank" rel="noopener noreferrer" class="flex-1 py-1.5 bg-rose-50 hover:bg-rose-100 text-rose-800 rounded-xl text-center text-xs font-bold transition">
              🗺️ 步行前往
            </a>
            <button onclick="jumpFromDiningToSpot(1, 'd2-18')" class="flex-1 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-center text-xs font-bold transition">
              📍 查看 Day 2 卡片
            </button>
          </div>
        </div>

        <!-- Pokemon Center Card -->
        <div class="bg-white/95 rounded-2xl p-3.5 border border-yellow-200 space-y-2 flex flex-col justify-between">
          <div class="space-y-1">
            <div class="flex items-center justify-between gap-1">
              <span class="font-bold text-slate-900 flex items-center gap-1">
                <span>⚡</span>
                <span>沖繩寶可夢中心 (Pokémon Center)</span>
              </span>
              <span class="text-[10px] bg-yellow-100 text-yellow-900 font-bold px-1.5 py-0.5 rounded">Day 3 下午 14:40</span>
            </div>
            <div class="text-[11px] text-amber-800 font-medium">永旺夢樂城沖繩來客夢 1F • 全沖繩唯一官方旗艦</div>
            <p class="text-slate-600 text-[11px] leading-relaxed">
              海中道路前往美國村的中途順路必訪！門口等身大「風速狗與衝浪皮卡丘」迎賓，直衝天花板阿羅拉椰蛋樹。必搶沖繩限定「花襯衫（Kariyushi）皮卡丘」與琉舞皮卡丘布偶！
            </p>
          </div>
          <div class="pt-2 border-t border-slate-100 flex items-center gap-1.5">
            <a href="${buildGoogleMapsDirectionsUrl({ googleMapsQuery: 'ポケモンセンターオキナワ', googleMapsTravelMode: 'driving' })}" target="_blank" rel="noopener noreferrer" class="flex-1 py-1.5 bg-yellow-50 hover:bg-yellow-100 text-yellow-900 rounded-xl text-center text-xs font-bold transition">
              🗺️ 駕車導航
            </a>
            <button onclick="jumpFromDiningToSpot(2, 'd3-7')" class="flex-1 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-center text-xs font-bold transition">
              📍 查看 Day 3 卡片
            </button>
          </div>
        </div>
      </div>
    </div>
  `;
}

/* =========================================================================
   5. CUSTOM STOP ADDITION & LOCAL PERSISTENCE
   ========================================================================= */
function openAddStopModal() {
  const day = tripData.days[currentDayIndex];
  document.getElementById('addStopDaySubtitle').textContent = `將加入至 Day ${day.day} (${day.date})`;
  document.getElementById('addStopForm').reset();
  openModal('addStopModal');
}

function handleSaveCustomStop(e) {
  e.preventDefault();
  const day = tripData.days[currentDayIndex];

  const name = document.getElementById('stopNameInput').value.trim();
  const time = document.getElementById('stopTimeInput').value.trim() || '彈性時段';
  const category = document.getElementById('stopCategoryInput').value;
  const rawLat = document.getElementById('stopLatInput').value.trim();
  const rawLng = document.getElementById('stopLngInput').value.trim();
  const hasCoords = rawLat !== '' && rawLng !== '' && !isNaN(parseFloat(rawLat)) && !isNaN(parseFloat(rawLng));
  const lat = hasCoords ? parseFloat(rawLat) : (day.waypoints[0] ? day.waypoints[0].coords[0] : 26.2124);
  const lng = hasCoords ? parseFloat(rawLng) : (day.waypoints[0] ? day.waypoints[0].coords[1] : 127.6809);
  const mapCode = document.getElementById('stopMapCodeInput').value.trim();
  const desc = document.getElementById('stopDescInput').value.trim();
  const newWaypoint = {
    id: `custom-${Date.now()}`,
    name: name,
    category: category,
    time: time,
    coords: [lat, lng],
    mapCode: mapCode,
    googleMapsQuery: `${name} 沖繩`,
    googleMapsTravelMode: 'driving',
    color: '#06b6d4',
    icon: category === '美食' ? '🍜' : category === '購物' ? '🛍️' : '📍',
    parkingInfo: '自訂地點',
    tags: ['自訂新增', category],
    desc: desc || '由使用者現場新增之彈性站點。',
    isCustom: true
  };
  newWaypoint.navigationUrl = buildGoogleMapsDirectionsUrl(newWaypoint);

  day.waypoints.push(newWaypoint);
  saveCustomDataToStorage();

  closeModal('addStopModal');
  renderActiveDay();
  showToast(`已成功新增站點：「${name}」！`, '✅');
}

function deleteCustomStop(id) {
  const day = tripData.days[currentDayIndex];
  day.waypoints = day.waypoints.filter(w => w.id !== id);
  saveCustomDataToStorage();
  renderActiveDay();
  showToast('已刪除該自訂站點', '🗑️');
}

function resetDayCustomStops() {
  if (confirm('確定要將當日行程還原至預設規劃嗎？')) {
    tripData.days[currentDayIndex] = JSON.parse(JSON.stringify(OKINAWA_TRIP_DATA.days[currentDayIndex]));
    saveCustomDataToStorage();
    renderActiveDay();
    showToast('已還原為預設行程', '🔄');
  }
}

function saveCustomDataToStorage() {
  storage.setJson('trip-data', tripData);
}

function saveStopNote(stopId, value) {
  storage.setNote(stopId, value);
  showToast('筆記已儲存', '📝');
}

function saveStopBooking(stopId, value) {
  storage.setBooking(stopId, value);
  const badge = document.getElementById(`booking-badge-${stopId}`);
  if (badge) {
    if (value && value.trim()) {
      let label = '預約';
      for (const d of tripData.days) {
        const found = d.waypoints.find(w => w.id === stopId);
        if (found) {
          if (found.category === '美食') label = '訂位';
          else if (found.category === '住宿') label = '入住';
          else if (found.category === '交通') label = '取車/還車';
          break;
        }
      }
      badge.textContent = `🏷️ ${label}: ${value.trim()}`;
      badge.classList.remove('hidden');
    } else {
      badge.classList.add('hidden');
    }
  }
  showToast('訂位／預約時間已更新！', '🍽️');
}

/* =========================================================================
   5. CHECKLIST & TO-BUY MANAGER
   ========================================================================= */
function initChecklist() {
  renderChecklistItems();
  updateChecklistProgress();
}

function switchChecklistTab(tabKey) {
  currentChecklistTab = tabKey;
  const btnEssentials = document.getElementById('btnTabEssentials');
  const btnShopping = document.getElementById('btnTabShopping');

  if (tabKey === 'essentials') {
    btnEssentials.className = 'flex-1 py-1.5 rounded-lg font-bold transition bg-white text-okinawa-ocean shadow-xs';
    btnShopping.className = 'flex-1 py-1.5 rounded-lg font-bold transition text-slate-600';
  } else {
    btnShopping.className = 'flex-1 py-1.5 rounded-lg font-bold transition bg-white text-okinawa-ocean shadow-xs';
    btnEssentials.className = 'flex-1 py-1.5 rounded-lg font-bold transition text-slate-600';
  }

  renderChecklistItems();
  updateChecklistProgress();
}

function escapeHtml(str) {
  return String(str || '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function getBuyAtBadgeClass(locText) {
  if (locText.includes('Day 1')) return 'bg-sky-50 text-sky-800 border-sky-200';
  if (locText.includes('Day 2')) return 'bg-emerald-50 text-emerald-800 border-emerald-200';
  if (locText.includes('Day 3')) return 'bg-violet-50 text-violet-800 border-violet-200';
  if (locText.includes('Day 4')) return 'bg-amber-50 text-amber-800 border-amber-200';
  return 'bg-slate-100 text-slate-700 border-slate-200';
}

let _lastShopThumbTap = { id: null, time: 0 };
function handleShopThumbTouchEnd(event, itemId) {
  const now = Date.now();
  if (_lastShopThumbTap.id === itemId && (now - _lastShopThumbTap.time) < 340) {
    event.preventDefault();
    _lastShopThumbTap = { id: null, time: 0 };
    openProductImageById(itemId);
  } else {
    _lastShopThumbTap = { id: itemId, time: now };
  }
}

let _isProductImgZoomed = false;
function toggleProductZoomScale() {
  const imgEl = document.getElementById('productZoomImg');
  const btnEl = document.getElementById('productZoomScaleBtn');
  if (!imgEl) return;
  _isProductImgZoomed = !_isProductImgZoomed;
  if (_isProductImgZoomed) {
    imgEl.classList.remove('max-h-[60vh]', 'w-auto', 'cursor-zoom-in');
    imgEl.classList.add('w-[175%]', 'max-w-none', 'cursor-zoom-out');
    if (btnEl) btnEl.textContent = '🔍 恢復適中比例 (1x)';
  } else {
    imgEl.classList.remove('w-[175%]', 'max-w-none', 'cursor-zoom-out');
    imgEl.classList.add('max-h-[60vh]', 'w-auto', 'cursor-zoom-in');
    if (btnEl) btnEl.textContent = '🔎 再放大細節 (1.75x)';
  }
}

function openProductImageById(itemId) {
  const items = (checklists && checklists.shopping) || [];
  const item = items.find(it => it.id === itemId);
  if (!item || !item.image) return;

  const box = document.getElementById('productZoomLightbox');
  const imgEl = document.getElementById('productZoomImg');
  const titleEl = document.getElementById('productZoomTitle');
  const buyAtEl = document.getElementById('productZoomBuyAt');
  const noteEl = document.getElementById('productZoomNote');
  const wrapEl = document.getElementById('productZoomScrollWrap');
  if (!box || !imgEl) return;

  _isProductImgZoomed = true;
  toggleProductZoomScale(); // reset cleanly to 1x fitted view

  imgEl.src = item.image;
  imgEl.alt = item.text || '商品高清圖片';
  if (titleEl) titleEl.textContent = item.text || '';
  if (buyAtEl) {
    const locs = Array.isArray(item.buyAt) ? item.buyAt : [];
    buyAtEl.innerHTML = locs.map(loc =>
      `<span class="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold border ${getBuyAtBadgeClass(loc)}">📍 ${escapeHtml(loc)}</span>`
    ).join('');
  }
  if (noteEl) {
    if (item.note) {
      noteEl.textContent = item.note;
      noteEl.classList.remove('hidden');
    } else {
      noteEl.classList.add('hidden');
    }
  }
  if (wrapEl) wrapEl.scrollTo({ top: 0, left: 0 });

  box.classList.remove('hidden');
  document.body.style.overflow = 'hidden';
}

function closeProductImageModal() {
  const box = document.getElementById('productZoomLightbox');
  if (box) {
    box.classList.add('hidden');
  }
  const checklistOpen = document.getElementById('checklistModal') && !document.getElementById('checklistModal').classList.contains('hidden');
  if (!checklistOpen) {
    document.body.style.overflow = '';
  }
}

function renderChecklistItems() {
  const container = document.getElementById('checklistItemsContainer');
  const items = checklists[currentChecklistTab] || [];

  if (items.length === 0) {
    container.innerHTML = '<div class="text-center py-8 text-slate-400 text-xs">目前清單內無項目，可於下方輸入新增！</div>';
    return;
  }

  const shoppingHintBanner = currentChecklistTab === 'shopping'
    ? `<div class="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-sky-50 border border-sky-200 text-[11px] text-sky-900 font-medium mb-1">
         <span>🔍 <strong>雙擊商品縮圖</strong>可高清放大看細節，方便現場找貨比對</span>
         <span class="shrink-0 text-[10px] font-bold bg-white/90 text-sky-700 px-2 py-0.5 rounded-full border border-sky-200">共 ${items.length} 項</span>
       </div>`
    : '';

  const itemsHtml = items.map((item) => {
    const hasRichCard = Boolean(item.image || (Array.isArray(item.buyAt) && item.buyAt.length) || item.note);
    if (!hasRichCard) {
      return `
        <div class="flex items-center justify-between p-2.5 rounded-xl border border-slate-200 hover:bg-slate-50 transition text-xs">
          <label class="flex items-center space-x-2.5 cursor-pointer flex-grow">
            <input type="checkbox" ${item.checked ? 'checked' : ''} onchange="toggleChecklistItem('${escapeHtml(item.id)}')" class="w-4 h-4 rounded text-okinawa-ocean focus:ring-sky-500 chk-bounce-input">
            <span class="chk-item-text ${item.checked ? 'is-checked' : 'text-slate-800 font-semibold'} transition">
              ${escapeHtml(item.text)}
            </span>
          </label>
          <button onclick="deleteChecklistItem('${escapeHtml(item.id)}')" class="text-slate-300 hover:text-rose-500 p-1 text-xs chip-bounce">✕</button>
        </div>
      `;
    }

    const safeId = escapeHtml(item.id);
    const inputDomId = `chk-input-${safeId}`;
    const locs = Array.isArray(item.buyAt) ? item.buyAt : [];
    const locBadges = locs.map(loc =>
      `<span class="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md text-[10px] font-bold border ${getBuyAtBadgeClass(loc)}">📍 ${escapeHtml(loc)}</span>`
    ).join('');
    const locHtml = locs.length > 0
      ? `<div class="flex flex-wrap gap-1 mt-1.5">${locBadges}</div>`
      : '';
    const noteHtml = item.note
      ? `<p class="text-[10.5px] text-slate-500 leading-snug mt-1">${escapeHtml(item.note)}</p>`
      : '';
    const thumbHtml = item.image
      ? `<div class="relative shrink-0 w-16 h-16 sm:w-[74px] sm:h-[74px] rounded-xl border border-slate-200 bg-white overflow-hidden shadow-2xs group select-none cursor-zoom-in"
              style="touch-action: manipulation;"
              title="雙擊放大檢視商品圖"
              ondblclick="openProductImageById('${safeId}')"
              ontouchend="handleShopThumbTouchEnd(event, '${safeId}')">
           <img loading="lazy" decoding="async" src="${escapeHtml(item.image)}" alt="${escapeHtml(item.text)}" class="w-full h-full object-contain p-0.5 group-hover:scale-105 transition duration-200 pointer-events-none">
           <span class="absolute bottom-0.5 right-0.5 bg-slate-900/75 text-white text-[8px] font-bold px-1 py-0.2 rounded backdrop-blur-xs pointer-events-none">雙擊放大</span>
         </div>`
      : '';

    return `
      <div class="flex items-start gap-2.5 sm:gap-3 p-2.5 sm:p-3 rounded-2xl border ${item.checked ? 'border-slate-200 bg-slate-50/70 opacity-75' : 'border-slate-200 bg-white hover:border-sky-300'} transition text-xs shadow-2xs">
        <div class="pt-1 shrink-0">
          <input id="${inputDomId}" type="checkbox" ${item.checked ? 'checked' : ''} onchange="toggleChecklistItem('${safeId}')" class="w-4 h-4 rounded text-okinawa-ocean focus:ring-sky-500 chk-bounce-input cursor-pointer">
        </div>
        ${thumbHtml}
        <div class="flex-1 min-w-0">
          <label for="${inputDomId}" class="block cursor-pointer">
            <span class="chk-item-text ${item.checked ? 'is-checked text-slate-400' : 'text-slate-900 font-bold'} text-xs sm:text-[13px] leading-snug transition">
              ${escapeHtml(item.text)}
            </span>
          </label>
          ${locHtml}
          ${noteHtml}
        </div>
        <button onclick="deleteChecklistItem('${safeId}')" aria-label="刪除此項目" class="text-slate-300 hover:text-rose-500 p-1 text-xs chip-bounce shrink-0">✕</button>
      </div>
    `;
  }).join('');

  container.innerHTML = shoppingHintBanner + itemsHtml;
}

function toggleChecklistItem(id) {
  const items = checklists[currentChecklistTab];
  const item = items.find(it => it.id === id);
  if (item) {
    item.checked = !item.checked;
    saveChecklists();
    renderChecklistItems();
    updateChecklistProgress();
  }
}

function addNewChecklistItem() {
  const input = document.getElementById('newChecklistInput');
  const text = input.value.trim();
  if (!text) return;

  if (!checklists[currentChecklistTab]) {
    checklists[currentChecklistTab] = [];
  }

  checklists[currentChecklistTab].push({
    id: `chk-custom-${Date.now()}`,
    text: text,
    checked: false
  });

  input.value = '';
  saveChecklists();
  renderChecklistItems();
  updateChecklistProgress();
  showToast(`已新增清單項目：「${text}」`, '🎒');
}

function deleteChecklistItem(id) {
  checklists[currentChecklistTab] = checklists[currentChecklistTab].filter(it => it.id !== id);
  saveChecklists();
  renderChecklistItems();
  updateChecklistProgress();
}

function updateChecklistProgress() {
  const allItems = [...(checklists.essentials || []), ...(checklists.shopping || [])];
  const completed = allItems.filter(it => it.checked).length;
  const total = allItems.length;
  const percentage = total > 0 ? Math.round((completed / total) * 100) : 0;

  const badge = document.getElementById('checklistBadge');
  if (badge) badge.textContent = `${completed}/${total}`;

  const progressText = document.getElementById('checklistProgressText');
  if (progressText) progressText.textContent = `${completed} / ${total} (${percentage}%)`;

  const progressBar = document.getElementById('checklistProgressBar');
  if (progressBar) progressBar.style.width = `${percentage}%`;
}

function resetChecklistDefaults() {
  if (confirm('確定重置回系統預設清單嗎？')) {
    checklists = JSON.parse(JSON.stringify(OKINAWA_TRIP_DATA.defaultChecklists));
    saveChecklists();
    renderChecklistItems();
    updateChecklistProgress();
    showToast('已重置為預設 Checklist', '🔄');
  }
}

function saveChecklists() {
  storage.setJson('checklists', checklists);
}

/* =========================================================================
   6. CURRENCY CONVERSION TOOLS
   ========================================================================= */
function calculateQuickExchange() {
  const input = document.getElementById('quickJpyInput');
  const output = document.getElementById('quickTwdOutput');
  const jpy = parseFloat(input.value);
  if (isNaN(jpy) || jpy <= 0) {
    output.value = '';
    return;
  }
  output.value = Math.round(jpy * currentExchangeRate).toLocaleString();
}

function setQuickJpy(amount) {
  document.getElementById('quickJpyInput').value = amount;
  calculateQuickExchange();
}

function modalCalcFromJpy() {
  const jpy = parseFloat(document.getElementById('modalJpyInput').value);
  const twdInput = document.getElementById('modalTwdInput');
  if (isNaN(jpy)) {
    twdInput.value = '';
    return;
  }
  twdInput.value = Math.round(jpy * currentExchangeRate);
}

function modalCalcFromTwd() {
  const twd = parseFloat(document.getElementById('modalTwdInput').value);
  const jpyInput = document.getElementById('modalJpyInput');
  if (isNaN(twd) || currentExchangeRate <= 0) {
    jpyInput.value = '';
    return;
  }
  jpyInput.value = Math.round(twd / currentExchangeRate);
}

function setModalJpy(amount) {
  document.getElementById('modalJpyInput').value = amount;
  modalCalcFromJpy();
}

function clearModalCurrency() {
  document.getElementById('modalJpyInput').value = '';
  document.getElementById('modalTwdInput').value = '';
}

function updateCustomRate() {
  const rate = parseFloat(document.getElementById('exchangeRateInput').value);
  if (rate > 0) {
    currentExchangeRate = rate;
    const sidebarLabel = document.getElementById('sidebarRateLabel');
    if (sidebarLabel) sidebarLabel.textContent = `目前匯率約 ${rate}`;
    modalCalcFromJpy();
    calculateQuickExchange();
    showToast(`匯率已更新為 1 JPY = ${rate} TWD`, '💴');
  }
}

function swapCurrencyFocus() {
  document.getElementById('modalTwdInput').focus();
}

/* =========================================================================
   7. DRIVING GUIDE & EMERGENCY MODAL HELPERS
   ========================================================================= */
function initEmergencyContacts() {
  const list = document.getElementById('emergencyContactsList');
  list.innerHTML = OKINAWA_TRIP_DATA.meta.emergencyContacts.map(c => `
    <div class="flex items-center justify-between p-2 rounded-xl bg-slate-50 border border-slate-200">
      <span class="font-semibold text-slate-800 text-xs">${c.label}</span>
      <a href="tel:${c.tel}" class="font-mono font-bold text-okinawa-ocean bg-white px-2 py-0.5 rounded-lg border border-sky-200 text-xs">
        ${c.tel}
      </a>
    </div>
  `).join('');
}

function switchDrivingTab(tabName) {
  const tabs = {
    rules: { btn: 'btnDrivingTabRules', panel: 'drivingTabRulesContent' },
    fuel: { btn: 'btnDrivingTabFuel', panel: 'drivingTabFuelContent' },
    mapcode: { btn: 'btnDrivingTabMapcode', panel: 'drivingTabMapcodeContent' }
  };
  const activeCls = 'flex-1 py-2 px-1.5 rounded-lg font-bold transition bg-white text-okinawa-ocean shadow-xs cursor-pointer segmented-tab-btn whitespace-nowrap';
  const inactiveCls = 'flex-1 py-2 px-1.5 rounded-lg font-bold transition text-slate-600 hover:text-slate-900 cursor-pointer whitespace-nowrap';

  Object.entries(tabs).forEach(([key, ids]) => {
    const isActive = key === tabName;
    const btn = document.getElementById(ids.btn);
    const panel = document.getElementById(ids.panel);
    if (btn) btn.className = isActive ? activeCls : inactiveCls;
    if (panel) panel.classList.toggle('hidden', !isActive);
  });
}

function initDrivingModal() {
  const list = document.getElementById('drivingMapCodeList');
  const allWaypoints = [];
  tripData.days.forEach(d => {
    d.waypoints.forEach(w => {
      if (w.mapCode) allWaypoints.push({ ...w, dayNum: d.day });
    });
  });

  list.innerHTML = allWaypoints.map(w => `
    <div class="flex items-center justify-between p-2 rounded-xl bg-slate-50 border border-slate-200 hover:bg-white transition">
      <div>
        <div class="font-bold text-slate-800 text-xs">Day ${w.dayNum} • ${w.name}</div>
        <div class="text-[10px] text-slate-500 font-mono">MapCode: <strong class="text-amber-700">${w.mapCode}</strong> ${w.phone ? `| TEL: ${w.phone}` : ''}</div>
      </div>
      <button onclick="copyToClipboard('${w.mapCode}', '已複製 ${w.name} MapCode！')" class="px-2 py-1 bg-amber-100 hover:bg-amber-200 text-amber-900 rounded-lg text-[10px] font-bold">
        複製 MC
      </button>
    </div>
  `).join('');
}

/* =========================================================================
   8. REAL-TIME OKINAWA WEATHER INTEGRATION (Open-Meteo API)
   ========================================================================= */
async function fetchLiveWeather() {
  const tempEl = document.getElementById('liveWeatherTemp');
  const descEl = document.getElementById('liveWeatherDesc');
  const iconEl = document.getElementById('weatherIconContainer');
  const cityEl = document.getElementById('weatherCityName');

  const isNago = activeWeatherCity === 'nago';
  const lat = isNago ? 26.5915 : 26.2124;
  const lon = isNago ? 127.9773 : 127.6809;
  if (!tempEl && !descEl && !cityEl) return;
  if (cityEl) cityEl.textContent = isNago ? '名護' : '那霸';

  try {
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,relative_humidity_2m,weather_code&timezone=Asia%2FTokyo`;
    const response = await fetch(url);
    if (!response.ok) throw new Error('Weather API error');

    const data = await response.json();
    const current = data.current;
    const temp = Math.round(current.temperature_2m);
    const wCode = current.weather_code;
    const weatherInfo = parseWmoCode(wCode);

    if (tempEl) tempEl.textContent = `${temp}°C`;
    if (descEl) descEl.textContent = `${weatherInfo.desc} • 濕度 ${current.relative_humidity_2m}%`;
    if (iconEl) iconEl.textContent = weatherInfo.icon;

  } catch (err) {
    console.warn('Weather fallback used:', err);
    if (tempEl) tempEl.textContent = '23°C';
    if (descEl) descEl.textContent = '舒適微風 (離線備用)';
    if (iconEl) iconEl.textContent = '⛅';
  }
}

function toggleWeatherCity() {
  activeWeatherCity = activeWeatherCity === 'naha' ? 'nago' : 'naha';
  fetchLiveWeather();
  showToast(`已切換氣象區域：${activeWeatherCity === 'naha' ? '那霸市區' : '名護市 (北部水族館周邊)'}`, '🌤️');
}

function parseWmoCode(code) {
  if (code === 0) return { desc: '晴朗無雲', icon: '☀️' };
  if (code === 1 || code === 2) return { desc: '多雲時晴', icon: '⛅' };
  if (code === 3) return { desc: '陰天舒適', icon: '☁️' };
  if (code >= 45 && code <= 48) return { desc: '海霧微風', icon: '🌫️' };
  if (code >= 51 && code <= 67) return { desc: '偶有小雨', icon: '🌦️' };
  if (code >= 80 && code <= 82) return { desc: '短暫陣雨', icon: '🌧️' };
  return { desc: '氣候宜人', icon: '🌺' };
}

/* =========================================================================
   9. MODAL & UTILITY HELPERS
   ========================================================================= */
function openModal(modalId) {
  const modal = document.getElementById(modalId);
  if (modal) {
    modal.classList.remove('hidden');
    document.body.style.overflow = 'hidden';
    if (modalId === 'searchModal') {
      setTimeout(() => {
        const searchInput = document.getElementById('spotSearchInput');
        if (searchInput) searchInput.focus();
      }, 80);
    }
  }
}

function closeModal(modalId) {
  const modal = document.getElementById(modalId);
  if (modal) {
    modal.classList.add('hidden');
    document.body.style.overflow = '';
  }
}

function copyToClipboard(text, successMsg = '已複製到剪貼簿！') {
  if (navigator.clipboard && window.isSecureContext) {
    navigator.clipboard.writeText(text).then(() => {
      showToast(successMsg, '📋');
    }).catch(() => fallbackCopy(text, successMsg));
  } else {
    fallbackCopy(text, successMsg);
  }
}

function fallbackCopy(text, successMsg) {
  const textArea = document.createElement('textarea');
  textArea.value = text;
  textArea.style.position = 'fixed';
  textArea.style.opacity = '0';
  document.body.appendChild(textArea);
  textArea.focus();
  textArea.select();
  try {
    document.execCommand('copy');
    showToast(successMsg, '📋');
  } catch (err) {
    showToast(`複製失敗，請手動複製: ${text}`, '⚠️');
  }
  document.body.removeChild(textArea);
}

function collectOfflineAssets() {
  const assets = new Set(['./hero-art.webp', './shisa-art.webp', './car-z4.png', './speed-camera-map-2026.webp']);
  const visit = (value, key = '') => {
    if (typeof value === 'string' && (key === 'image' || /\.(webp|png|svg)$/i.test(value))) {
      assets.add(value.startsWith('./') ? value : './' + value);
      return;
    }
    if (Array.isArray(value)) value.forEach(item => visit(item));
    else if (value && typeof value === 'object') Object.entries(value).forEach(([childKey, child]) => visit(child, childKey));
  };
  visit(OKINAWA_TRIP_DATA);
  return [...assets];
}

async function downloadOfflineTrip() {
  const button = document.getElementById('offlineDownloadButton');
  if (!('serviceWorker' in navigator)) {
    showToast('此瀏覽器不支援離線下載', '⚠️');
    return;
  }
  if (button) {
    button.disabled = true;
    button.textContent = '⏳ 正在下載離線圖片…';
  }
  try {
    const registration = await navigator.serviceWorker.ready;
    const worker = registration.active || registration.waiting;
    if (!worker) throw new Error('Service Worker 尚未就緒');
    worker.postMessage({ type: 'CACHE_TRIP_ASSETS', assets: collectOfflineAssets() });
  } catch (error) {
    if (button) {
      button.disabled = false;
      button.textContent = '📦 下載完整離線行程';
    }
    showToast(error.message || '離線下載啟動失敗', '⚠️');
  }
}

function exportTripBackup() {
  const payload = storage.exportState();
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = TRIP_ID + '-backup-' + new Date().toISOString().slice(0, 10) + '.json';
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
  showToast('旅程資料已匯出備份', '⬇️');
}

async function importTripBackup(event) {
  const input = event.target;
  const file = input.files && input.files[0];
  if (!file) return;
  try {
    const payload = JSON.parse(await file.text());
    storage.importState(payload);
    showToast('備份匯入完成，即將重新載入', '✅');
    setTimeout(() => window.location.reload(), 700);
  } catch (error) {
    console.error('Backup import failed:', error);
    showToast(error.message || '備份檔格式不正確', '⚠️');
  } finally {
    input.value = '';
  }
}

function showToast(message, icon = '🌺') {
  const toast = document.getElementById('toastNotification');
  const toastMsg = document.getElementById('toastMsg');
  const toastIcon = document.getElementById('toastIcon');

  toastMsg.textContent = message;
  toastIcon.textContent = icon;

  toast.classList.remove('translate-y-20', 'opacity-0');
  toast.classList.add('translate-y-0', 'opacity-100');

  setTimeout(() => {
    toast.classList.add('translate-y-20', 'opacity-0');
    toast.classList.remove('translate-y-0', 'opacity-100');
  }, 3000);
}

function scrollToTop() {
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

/* =========================================================================
   10. SERVICE WORKER REGISTRATION & PWA INSTALL (ANDROID CHROME)
   ========================================================================= */
let deferredPrompt = null;
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredPrompt = e;
  console.log('[PWA] Android Chrome beforeinstallprompt ready');
  document.querySelectorAll('.pwa-install-btn').forEach(btn => btn.classList.remove('hidden'));
});

function triggerPwaInstall() {
  if (deferredPrompt) {
    deferredPrompt.prompt();
    deferredPrompt.userChoice.then((choice) => {
      if (choice.outcome === 'accepted') {
        showToast('感謝安裝！已加入手機桌面，享受全螢幕原生體驗 📱', '🎉');
      }
      deferredPrompt = null;
      document.querySelectorAll('.pwa-install-btn').forEach(btn => btn.classList.add('hidden'));
    });
  } else {
    showToast('請點選 Android Chrome 右上角選單 (⋮) ➔ 選擇「安裝應用程式」或「加到主螢幕」即可全螢幕使用！', '📱');
  }
}

function updateOnlineStatus() {
  const indicator = document.getElementById('offlineIndicator');
  if (!indicator) return;
  if (!navigator.onLine) {
    indicator.classList.remove('hidden');
    showToast('目前處於離線快取模式，行程資料仍可正常瀏覽！', '📡');
  } else {
    indicator.classList.add('hidden');
  }
}
window.addEventListener('online', updateOnlineStatus);
window.addEventListener('offline', updateOnlineStatus);

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.addEventListener('message', (event) => {
    if (!event.data || event.data.type !== 'TRIP_ASSETS_CACHED') return;
    const button = document.getElementById('offlineDownloadButton');
    if (button) {
      button.disabled = false;
      button.textContent = '✅ 離線行程已下載';
    }
    showToast('離線圖片下載完成：' + event.data.cached + '/' + event.data.total, '📦');
  });
}

function registerServiceWorker() {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./service-worker.js', { updateViaCache: 'none' })
      .then((reg) => {
        console.log('[PWA] Service Worker registered successfully:', reg.scope);
        reg.update().catch(() => {});
        updateOnlineStatus();
      })
      .catch((err) => {
        console.warn('[PWA] Service Worker registration skipped:', err);
      });
  }
}