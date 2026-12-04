(function (global) {
  'use strict';

  const SCHEMA_VERSION = 1;

  function create(tripId) {
    if (!tripId || !/^[a-z0-9][a-z0-9-]*$/i.test(tripId)) {
      throw new Error('TravelStorage requires a stable alphanumeric tripId.');
    }

    const prefix = `travel:${tripId}:`;
    const key = (name) => `${prefix}${name}`;
    const noteKey = (stopId) => key(`note:${stopId}`);
    const bookingKey = (stopId) => key(`booking:${stopId}`);

    function get(name, fallback = null) {
      const value = localStorage.getItem(key(name));
      return value === null ? fallback : value;
    }
    function set(name, value) { localStorage.setItem(key(name), value); }
    function getJson(name, fallback = null) {
      const raw = get(name);
      if (raw === null) return fallback;
      try { return JSON.parse(raw); } catch (error) {
        console.warn(`[TravelStorage] Invalid JSON for ${name}:`, error);
        return fallback;
      }
    }
    function setJson(name, value) { set(name, JSON.stringify(value)); }

    function migrateLegacyKeys() {
      if (get('legacy-migrated') === 'true') return;
      const directKeys = {
        okinawa_trip_custom_data: 'trip-data',
        okinawa_trip_data_version: 'data-version',
        okinawa_checklists: 'checklists'
      };
      Object.entries(directKeys).forEach(([legacyKey, nextKey]) => {
        if (get(nextKey) === null) {
          const legacyValue = localStorage.getItem(legacyKey);
          if (legacyValue !== null) set(nextKey, legacyValue);
        }
      });
      const keys = Array.from({ length: localStorage.length }, (_, index) => localStorage.key(index)).filter(Boolean);
      keys.forEach((legacyKey) => {
        if (legacyKey.startsWith('user_note_')) {
          const stopId = legacyKey.slice('user_note_'.length);
          if (localStorage.getItem(noteKey(stopId)) === null) localStorage.setItem(noteKey(stopId), localStorage.getItem(legacyKey));
        }
        if (legacyKey.startsWith('user_booking_')) {
          const stopId = legacyKey.slice('user_booking_'.length);
          if (localStorage.getItem(bookingKey(stopId)) === null) localStorage.setItem(bookingKey(stopId), localStorage.getItem(legacyKey));
        }
      });
      set('legacy-migrated', 'true');
    }

    function exportState() {
      const values = {};
      for (let index = 0; index < localStorage.length; index += 1) {
        const storageKey = localStorage.key(index);
        if (storageKey && storageKey.startsWith(prefix)) values[storageKey.slice(prefix.length)] = localStorage.getItem(storageKey);
      }
      return { schemaVersion: SCHEMA_VERSION, tripId, exportedAt: new Date().toISOString(), values };
    }

    function importState(payload) {
      if (!payload || payload.schemaVersion !== SCHEMA_VERSION || payload.tripId !== tripId || !payload.values) {
        throw new Error('備份檔不屬於此旅程，或版本不受支援。');
      }
      Object.entries(payload.values).forEach(([name, value]) => {
        if (typeof name === 'string' && typeof value === 'string') set(name, value);
      });
    }

    return {
      tripId, prefix, key, get, set, getJson, setJson,
      getNote: (stopId) => localStorage.getItem(noteKey(stopId)) || '',
      setNote: (stopId, value) => localStorage.setItem(noteKey(stopId), value),
      getBooking: (stopId) => localStorage.getItem(bookingKey(stopId)) || '',
      setBooking: (stopId, value) => localStorage.setItem(bookingKey(stopId), value),
      migrateLegacyKeys, exportState, importState
    };
  }

  global.TravelStorage = { create, schemaVersion: SCHEMA_VERSION };
})(window);