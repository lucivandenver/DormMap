import { BONGABONG_BARANGAY_COORDS } from '../config/bongabongBarangays.js';
import { Barangay } from '../models/adminModels.js';

export async function resolveDormigoBarangay(input) {
  const key = input.trim().toLowerCase();
  const known = Object.keys(BONGABONG_BARANGAY_COORDS).find(name => name.toLowerCase() === key);
  if (known) return known;

  const records = await Barangay.findAll({ where: { isActive: true }, attributes: ['name'], raw: true });
  return records.find(row => row.name.trim().toLowerCase() === key)?.name;
}
