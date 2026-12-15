const failure = (message, status = 422) => Object.assign(new Error(message), { status });
const nameKey = name => name.toLowerCase();

export function amenityPrices(value) {
  if (!Array.isArray(value) || value.length > 30) throw failure('Enter up to 30 amenity add-ons.');
  const seen = new Set();
  return value.map(item => {
    const name = typeof item?.name === 'string' && item.name.trim();
    const input = typeof item?.monthlyPrice === 'number' || typeof item?.monthlyPrice === 'string'
      ? String(item.monthlyPrice).trim() : '';
    if (!name || name.length > 100 || seen.has(nameKey(name))) throw failure('Enter distinct amenity names up to 100 characters.');
    if (!/^\d{1,6}(?:\.\d{1,2})?$/.test(input)) throw failure(`Enter a monthly price for ${name}. Use ₱0 for a free option.`);
    seen.add(nameKey(name));
    return { name, monthlyPrice: Number(input) };
  });
}

export function selectedAmenities(value, available, previous = []) {
  if (value == null || value === '') return [];
  if (typeof value === 'string') {
    try { value = JSON.parse(value); }
    catch { throw failure('Choose amenities from the selected boarding house.'); }
  }
  const offered = new Map((available || []).map(item => [nameKey(item.name), item]));
  const agreed = new Map((previous || []).map(item => [nameKey(item.name), item]));
  return amenityPrices(value).map(item => {
    const key = nameKey(item.name);
    const option = agreed.get(key) || offered.get(key);
    if (!option || Number(option.monthlyPrice) !== item.monthlyPrice) {
      throw failure('The amenity options or prices changed. Refresh and review them before continuing.', 409);
    }
    return option;
  });
}

export function amenityTotal(items) {
  return Array.isArray(items) ? items.reduce((sum, item) => sum + Math.round(Number(item.monthlyPrice) * 100), 0) / 100 : 0;
}
