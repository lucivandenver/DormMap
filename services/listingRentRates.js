const money = String.raw`(?:₱\s*|PHP\s*)?(-?(?:\d+(?:,\d{3})*(?:\.\d{1,2})?|\.\d{1,2}))`;
const amountPattern = new RegExp(`^${money}$`, 'i');
const rangePattern = new RegExp(`^${money}\\s*(?:[-–—]|\\bto\\b)\\s*${money}$`, 'i');
const readAmount = amount => Number(amount.replace(/,/g, ''));
const valid = amount => Number.isFinite(amount) && amount >= 0 && amount <= 10000000;

export function listedRateBounds(label) {
  const value = String(label ?? '').trim();
  const match = value.match(rangePattern) || value.match(amountPattern);
  const amounts = match?.slice(1).map(readAmount) || [];
  return amounts.length && amounts.every(valid) ? amounts : [];
}

export function listingRentUpdates(fields) {
  const updates = {};
  for (const field of ['rentPerRoom', 'rentPerHead']) {
    if (fields[field] === undefined) continue;
    const raw = fields[field];
    const label = typeof raw === 'string' || typeof raw === 'number' ? String(raw).trim() : '';
    if ((raw != null && typeof raw !== 'number' && typeof raw !== 'string') || label.length > 120) {
      throw Object.assign(new Error('Enter monthly rent as an amount, range, or description of up to 120 characters.'), { status: 422 });
    }
    const amounts = listedRateBounds(label);
    if (!amounts.length && (amountPattern.test(label) || rangePattern.test(label) || (typeof raw === 'number' && !valid(raw)))) {
      throw Object.assign(new Error(`Enter a valid monthly rent per ${field === 'rentPerRoom' ? 'room' : 'head'}.`), { status: 422 });
    }
    // Only a single stated amount can be used as a default monetary charge.
    updates[field] = amounts.length === 1 ? amounts[0] : null;
    updates[field + 'Label'] = label && amounts.length !== 1 ? label : null;
  }
  return updates;
}
