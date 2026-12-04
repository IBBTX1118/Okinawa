const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.resolve(__dirname, '..');
const errors = [];
const warnings = [];
const fail = (message) => errors.push(message);
const warn = (message) => warnings.push(message);

function read(relativePath) {
  return fs.readFileSync(path.join(root, relativePath), 'utf8');
}

const context = {};
vm.createContext(context);
vm.runInContext(read('itinerary-data.js') + '\nglobalThis.__TRIP__ = OKINAWA_TRIP_DATA;', context);
const trip = context.__TRIP__;

if (!trip || !trip.meta || !Array.isArray(trip.days)) fail('資料根節點必須包含 meta 與 days。');
if (!/^[a-z0-9][a-z0-9-]*$/i.test(trip.meta.tripId || '')) fail('meta.tripId 必須是穩定的英數與連字號識別碼。');
if (!trip.meta.version) fail('meta.version 不可空白。');

const validModes = new Set(['driving', 'walking', 'bicycling', 'transit', 'two-wheeler']);
const ids = new Set();
const weekdayNames = ['週日', '週一', '週二', '週三', '週四', '週五', '週六'];
let waypointCount = 0;
let placeIdCount = 0;

for (const day of trip.days || []) {
  if (!Array.isArray(day.waypoints) || day.waypoints.length === 0) fail(`Day ${day.day} 沒有 waypoints。`);
  const match = /^(\d{4})\/(\d{2})\/(\d{2})$/.exec(day.date || '');
  if (!match) {
    fail(`Day ${day.day} 日期格式必須為 YYYY/MM/DD。`);
  } else {
    const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
    const expectedWeekday = weekdayNames[date.getUTCDay()];
    if (day.weekday !== expectedWeekday) fail(`Day ${day.day} 的星期應為 ${expectedWeekday}，目前為 ${day.weekday}。`);
  }

  for (const waypoint of day.waypoints || []) {
    waypointCount += 1;
    const label = `Day ${day.day} / ${waypoint.id || waypoint.name || '未命名'}`;
    if (!waypoint.id) fail(`${label} 缺少 id。`);
    if (ids.has(waypoint.id)) fail(`重複 waypoint id：${waypoint.id}`);
    ids.add(waypoint.id);
    if (!waypoint.name) fail(`${label} 缺少 name。`);
    if (!Array.isArray(waypoint.coords) || waypoint.coords.length !== 2 ||
        !Number.isFinite(waypoint.coords[0]) || !Number.isFinite(waypoint.coords[1]) ||
        waypoint.coords[0] < -90 || waypoint.coords[0] > 90 ||
        waypoint.coords[1] < -180 || waypoint.coords[1] > 180) {
      fail(`${label} 的 coords 無效。`);
    }
    if (!waypoint.googleMapsQuery) fail(`${label} 缺少 googleMapsQuery。`);
    if (!validModes.has(waypoint.googleMapsTravelMode)) fail(`${label} 的 googleMapsTravelMode 無效。`);
    if (Object.prototype.hasOwnProperty.call(waypoint, 'googleMapsUrl')) fail(`${label} 仍含舊 googleMapsUrl。`);
    if (waypoint.googleMapsPlaceId) placeIdCount += 1;
    if (waypoint.image && !fs.existsSync(path.join(root, waypoint.image))) fail(`${label} 圖片不存在：${waypoint.image}`);

    for (const backup of waypoint.backupOptions || []) {
      if (!backup.name) fail(`${label} 有未命名的備案。`);
      if (Object.prototype.hasOwnProperty.call(backup, 'googleMapsUrl')) fail(`${label} 備案仍含舊 googleMapsUrl。`);
    }
  }
}

function scanImages(value, trail = 'root') {
  if (Array.isArray(value)) return value.forEach((item, index) => scanImages(item, `${trail}[${index}]`));
  if (!value || typeof value !== 'object') return;
  for (const [key, child] of Object.entries(value)) {
    if (key === 'image' && typeof child === 'string' && !fs.existsSync(path.join(root, child))) {
      fail(`${trail}.image 不存在：${child}`);
    } else {
      scanImages(child, `${trail}.${key}`);
    }
  }
}
scanImages(trip);

const indexHtml = read('index.html');
const worker = read('service-worker.js');
if (indexHtml.includes('cdn.tailwindcss.com')) fail('index.html 不可使用 Tailwind Play CDN。');
if (!indexHtml.includes(`itinerary-data.js?v=${trip.meta.version}`)) fail('index.html 的 itinerary-data.js 版本與 meta.version 不一致。');
if (!worker.includes(`const TRIP_ID = '${trip.meta.tripId}'`)) fail('Service Worker TRIP_ID 與資料不一致。');
if (!fs.existsSync(path.join(root, 'css/app.css')) || fs.statSync(path.join(root, 'css/app.css')).size < 1000) fail('css/app.css 尚未正確編譯。');

if (placeIdCount === 0) {
  warn('尚未填入 Google Place ID；目前使用精確日文名稱搜尋。取得正式 Places ID 後可逐站補入。');
}

warnings.forEach((message) => console.warn(`WARN: ${message}`));
errors.forEach((message) => console.error(`ERROR: ${message}`));

if (errors.length) {
  console.error(`\n驗證失敗：${errors.length} 個錯誤，${warnings.length} 個提醒。`);
  process.exit(1);
}

console.log(`驗證通過：${trip.days.length} 天、${waypointCount} 個站點、${placeIdCount} 個 Place ID、${warnings.length} 個提醒。`);
