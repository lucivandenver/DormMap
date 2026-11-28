import { Op } from 'sequelize';
import { OwnerPayment } from '../models/ownerModels.js';

async function hasRecordedRentReceipt(ownerId, matches, transaction) {
  const bills = await OwnerPayment.findAll({
    where: { ownerId, installments: { [Op.ne]: null } }, attributes: ['installments'], transaction
  });
  return bills.some(bill => bill.installments?.some(matches));
}

export function hasRecordedRentProof(ownerId, url) {
  return hasRecordedRentReceipt(ownerId, receipt => receipt.proofUrl === url);
}

export function hasRecordedRentReference(ownerId, method, reference, transaction) {
  return hasRecordedRentReceipt(ownerId, receipt =>
    receipt.method === method && receipt.reference?.toLowerCase() === reference.toLowerCase(), transaction);
}
