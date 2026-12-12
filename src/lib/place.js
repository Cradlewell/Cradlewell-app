// Turns OpenStreetMap's reverse lookup (Nominatim, format=jsonv2) into the address form's fields.
// Used by the server (/api/app/geocode) and by the app when it has no server, so both fill the form the same way.
// The flat number is never known from a position: building (house number and building or place name, when the map
// has one) goes in "Flat / house, building" for the family to complete.
export function placeParts(data) {
  const a = data?.address ?? {};
  const area = a.suburb || a.neighbourhood || a.quarter || a.city_district || a.village || a.town || '';
  const road = a.road || a.pedestrian || a.footway || a.residential || a.path || '';
  const place = data?.name && data.name !== road && data.name !== area ? data.name : (a.building || a.amenity || a.shop || a.office || '');
  const landmark = [a.neighbourhood, a.quarter].find((x) => x && x !== area && x !== road) || '';
  return {
    building: [a.house_number, place].filter(Boolean).join(', '),
    street: [road, landmark].filter(Boolean).join(', '),
    area,
    city: a.city || a.town || a.state_district || '',
    pincode: /^\d{6}$/.test(a.postcode ?? '') ? a.postcode : '',
    text: data?.display_name ?? '',
  };
}

// The same fields from Google's reverse geocoding (results of /maps/api/geocode/json?latlng=...): more exact for Indian
// homes (building and street names) when the server has GOOGLE_GEOCODE_KEY. The most exact result comes first;
// fields it lacks are taken from the next ones. Plus codes (e.g. "WJ7F+2Q") are skipped.
export function googleParts(results) {
  const list = (results ?? []).filter((r) => !r.types?.includes('plus_code'));
  // The first type in the list wins (e.g. sublocality_level_1 before any sublocality), then the most exact result.
  const get = (...types) => {
    for (const t of types) for (const r of list) for (const c of r.address_components ?? []) if (c.types.includes(t)) return c.long_name;
    return '';
  };
  const first = list[0];
  const own = (...types) => (first?.address_components ?? []).filter((c) => types.some((t) => c.types.includes(t))).map((c) => c.long_name);
  const area = get('sublocality_level_1', 'sublocality', 'neighborhood');
  const landmark = own('sublocality_level_3', 'sublocality_level_2', 'neighborhood').find((x) => x !== area) || '';
  return {
    building: own('subpremise', 'premise', 'street_number', 'establishment', 'point_of_interest').join(', '),
    street: [own('route')[0], landmark].filter(Boolean).join(', '),
    area,
    city: get('locality'),
    pincode: (/^\d{6}$/.test(get('postal_code')) && get('postal_code')) || '',
    text: first?.formatted_address ?? '',
  };
}
