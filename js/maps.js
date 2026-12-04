(function (global) {
  'use strict';

  const VALID_TRAVEL_MODES = new Set(['driving', 'walking', 'bicycling', 'transit', 'two-wheeler']);
  function getPlaceQuery(place) { return place ? String(place.googleMapsQuery || place.name || '').trim() : ''; }
  function getTravelMode(place, fallback = 'driving') {
    const mode = place && place.googleMapsTravelMode;
    return VALID_TRAVEL_MODES.has(mode) ? mode : fallback;
  }
  function directions(destination, options = {}) {
    const destinationQuery = getPlaceQuery(destination);
    if (!destinationQuery) return '';
    const params = new URLSearchParams({
      api: '1', destination: destinationQuery,
      travelmode: options.travelMode || getTravelMode(destination),
      dir_action: 'navigate'
    });
    if (destination.googleMapsPlaceId) params.set('destination_place_id', destination.googleMapsPlaceId);
    if (options.origin) {
      const originQuery = getPlaceQuery(options.origin);
      if (originQuery) params.set('origin', originQuery);
      if (options.origin.googleMapsPlaceId) params.set('origin_place_id', options.origin.googleMapsPlaceId);
    }
    return `https://www.google.com/maps/dir/?${params.toString()}`;
  }
  function search(place, suffix = '') {
    const query = [getPlaceQuery(place), suffix].filter(Boolean).join(' ');
    if (!query) return '';
    const params = new URLSearchParams({ api: '1', query });
    if (!suffix && place && place.googleMapsPlaceId) params.set('query_place_id', place.googleMapsPlaceId);
    return `https://www.google.com/maps/search/?${params.toString()}`;
  }
  global.TravelMaps = { directions, search, getPlaceQuery, getTravelMode, validTravelModes: VALID_TRAVEL_MODES };
})(window);