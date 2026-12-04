const assert = require('assert');
const path = require('path');

class MemoryStorage {
  constructor() { this.values = new Map(); }
  get length() { return this.values.size; }
  key(index) { return [...this.values.keys()][index] ?? null; }
  getItem(key) { return this.values.has(key) ? this.values.get(key) : null; }
  setItem(key, value) { this.values.set(String(key), String(value)); }
  removeItem(key) { this.values.delete(key); }
  clear() { this.values.clear(); }
}

global.window = global;
global.localStorage = new MemoryStorage();
require(path.resolve(__dirname, '../js/maps.js'));
require(path.resolve(__dirname, '../js/storage.js'));

const place = {
  name: '測試景點',
  googleMapsQuery: '沖縄美ら海水族館',
  googleMapsTravelMode: 'driving',
  googleMapsPlaceId: 'ChIJ-test-place-id'
};
const directions = TravelMaps.directions(place);
assert(directions.includes('destination=' + encodeURIComponent(place.googleMapsQuery)));
assert(directions.includes('destination_place_id=' + encodeURIComponent(place.googleMapsPlaceId)));
assert(!directions.includes('26.'));

localStorage.setItem('okinawa_trip_data_version', 'legacy-version');
localStorage.setItem('user_note_d1-1', 'legacy note');
const storage = TravelStorage.create('okinawa-2026');
storage.migrateLegacyKeys();
assert.strictEqual(storage.get('data-version'), 'legacy-version');
assert.strictEqual(storage.getNote('d1-1'), 'legacy note');
storage.setBooking('d1-2', '18:30');
const backup = storage.exportState();
assert.strictEqual(backup.tripId, 'okinawa-2026');
assert(backup.values['booking:d1-2']);

const anotherTrip = TravelStorage.create('tokyo-2027');
anotherTrip.set('data-version', 'tokyo');
assert.strictEqual(storage.get('data-version'), 'legacy-version');
assert.strictEqual(anotherTrip.get('data-version'), 'tokyo');

console.log('Smoke tests passed: Maps URL, legacy migration, backup export, and trip namespace isolation.');
