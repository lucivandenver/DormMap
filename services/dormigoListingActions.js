const normalize = value => String(value || '').trim().toLowerCase();
const money = new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP', maximumFractionDigits: 2 });

const mapLink = params => '/boarding-houses?' + new URLSearchParams({ apply: '1', ...params }) + '#listingMapSection';
const mapCard = (label, params) => ({ label, link: mapLink({ ...params, view: 'map' }), icon: 'map' });
const listingCard = house => ({ label: house.name, link: mapLink({ listing: house.id }), icon: 'house' });
const validId = value => /^(?:bh|owner)-[1-9]\d*$/.test(value || '');

function mentioned(text, value) {
  const candidate = normalize(value);
  return candidate && text.includes(candidate);
}

function priceIntent(message) {
  const text = normalize(message);
  if (/\b(qr\s*ph|gcash|cash on hand|how (?:do|can|to) (?:i )?pay|balance|invoice)\b/.test(text)) return null;
  const query = /\b(affordable|cheap(?:est)?|budget|mura|murang|pinakamura|presyo|magkano|rent|rates?|prices?|monthly|buwan)\b/.test(text);
  const number = String.raw`(?:₱\s*|(?:php|p)\s*)?(\d+(?:,\d{3})*(?:\.\d+)?\s*k?)(?!\d|[.,]\d)`;
  const parse = value => {
    const digits = value.replace(/[\s,]/g, '');
    return digits.endsWith('k') ? Number(digits.slice(0, -1)) * 1000 : Number(digits);
  };
  const range = text.match(new RegExp(String.raw`\b(?:between|from|range|budget|rent|presyo)\s+(?:ay\s+|na\s+)?${number}\s*(?:to|and|hanggang|[–-])\s*${number}`)) ||
    ((query || text.includes('₱')) && text.match(new RegExp(String.raw`${number}\s*(?:to|hanggang|[–-])\s*${number}`)));
  if (range) return { min: Math.min(parse(range[1]), parse(range[2])), max: Math.max(parse(range[1]), parse(range[2])) };
  const cap = text.match(new RegExp(String.raw`\b(?:under|below|up to|at most|less than|budget(?:\s+(?:of|is|ko|na|ay))*|max(?:imum)?|hanggang)\s+${number}`)) ||
    text.match(new RegExp(String.raw`${number}\s*(?:or less|pababa|lang|budget)\b`));
  if (cap && (query || /^(under|below|up to|max(?:imum)?)\s|₱|\bp(?:hp)?\s*\d|\d\s*(pesos|per month|k\b)/.test(text))) return { max: parse(cap[1]) };
  const floor = text.match(new RegExp(String.raw`\b(?:at least|over|above|from|more than|min(?:imum)?)\s+${number}`)) ||
    text.match(new RegExp(String.raw`${number}\s*(?:and up|pataas)\b`));
  if (floor && (query || /₱|\bp(?:hp)?\s*\d|\d\s*(pesos|per month|k\b)/.test(text))) return { min: parse(floor[1]) };
  const amount = text.match(new RegExp(String.raw`(?:₱\s*|\b(?:php|p)\s*)(\d+(?:,\d{3})*(?:\.\d+)?\s*k?)`)) ||
    (query && text.match(new RegExp(String.raw`\b(?:around|for|about|nasa)\s+${number}`)));
  if (amount) return { max: parse(amount[1]) };
  return query && !/\b(how (?:do|can|to)|polic(?:y|ies)|rules|advance|payment)\b/.test(text) ? {} : null;
}

export function dormigoPriceResults(message, context) {
  const bounds = priceIntent(message);
  if (!bounds || !context || !Object.values(bounds).every(Number.isFinite)) return null;
  const query = normalize(message);
  const school = context.schools.find(item => mentioned(query, item.name));
  const barangay = context.barangays.find(item => mentioned(query, item));
  const named = context.houses.filter(house => mentioned(query, house.name));
  const properties = context.houses.filter(house => mentioned(query, house.propertyName));
  const matches = (named.length ? named : properties.length ? properties : context.houses).flatMap(house => {
    if (!validId(house.id) || (barangay && normalize(house.barangay) !== normalize(barangay)) ||
      (school && !house.nearbySchools?.some(place => place.name === school.name))) return [];
    const eligible = house.rooms.filter(room => room.slots > 0 && room.monthlyPrice != null &&
      room.monthlyPrice >= (bounds.min ?? 0) && room.monthlyPrice <= (bounds.max ?? Infinity));
    if (eligible.length) return [{ house, room: eligible.reduce((best, room) => room.monthlyPrice < best.monthlyPrice ? room : best) }];
    if (house.rooms.length || house.roomsCount < 1 || house.listedRate == null ||
      house.listedRate < (bounds.min ?? 0) || house.listedRate > (bounds.max ?? Infinity)) return [];
    return [{ house, room: { monthlyPrice: house.listedRate, rentalBasis: house.listedBasis } }];
  }).sort((a, b) => a.room.monthlyPrice - b.room.monthlyPrice || a.house.name.localeCompare(b.house.name));
  const shown = matches.slice(0, 5);
  const basis = { bed: 'per bed', person: 'per person', room: 'per room' };
  const summary = shown.map(({ house, room }) => `- **${house.name}** · ${money.format(room.monthlyPrice)} / month${basis[room.rentalBasis] ? ' ' + basis[room.rentalBasis] : ''}`);
  const mappable = matches.filter(({ house }) => house.hasPin);
  const actionCards = [...shown.map(({ house }) => listingCard(house))];
  if (mappable.length > 0) {
    actionCards.unshift(mapCard('Show matching prices on the map', {
      ...bounds, matches: mappable.map(({ house }) => house.id).join(','), rates: 'available'
    }));
  }
  const scope = [barangay, school && `within 3 km of ${school.name}`].filter(Boolean).join(' · ');
  return {
    reply: matches.length
      ? `I found **${matches.length}** registered ${matches.length === 1 ? 'listing' : 'listings'} with available rooms and published monthly rates${scope ? ' · ' + scope : ''}. Here are the lowest matching rates:\n\n${summary.join('\n')}`
      : `I did not find a registered listing with an available room and published rate matching that search${scope ? ' · ' + scope : ''}.`,
    actionCards
  };
}

export function dormigoCatalogActions(reply, listingIds, context) {
  if (!context) return [];
  const replyText = normalize(reply);
  const ids = new Set(Array.isArray(listingIds) ? listingIds.filter(validId) : []);
  const exact = context.houses.filter(house => validId(house.id) &&
    (ids.has(house.id) || mentioned(replyText, house.name)));
  const houses = exact.length ? exact : context.houses.filter(house => validId(house.id) && mentioned(replyText, house.propertyName));
  if (houses.length) return houses.slice(0, 8).map(listingCard);

  const school = context.schools.find(item => mentioned(replyText, item.name));
  if (school) return [mapCard(`Explore boarding houses near ${school.name}`, { place: school.name })];
  const barangay = context.barangays.find(item => mentioned(replyText, item));
  return barangay ? [mapCard(`Explore boarding houses in ${barangay}`, { barangay })] : [];
}

export const publicCatalogMap = { title: 'Interactive Map', link: '/#map', label: 'View Map', icon: 'map' };
