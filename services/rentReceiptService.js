import { paymentReceiptPdf, receiptMoney } from './paymentReceiptPdf.js';
import { User } from '../models/userModel.js';
import { BoardingHouse, OwnerRoom, OwnerTenant } from '../models/ownerModels.js';
import { findActiveRental } from './rentalIdentityService.js';
import { rentBillPaid, rentBillRemaining, rentLatePenalty } from './paymentAmounts.js';

export async function tenantReceiptStays(user) {
  const [current, linked] = await Promise.all([
    findActiveRental(user), OwnerTenant.findAll({ where: { tenantUserId: user.id }, attributes: ['id', 'ownerId'] })
  ]);
  return { current, stayIds: [...new Set([...linked.map(stay => stay.id), ...(current ? [current.id] : [])])] };
}

export async function receiptPropertyNames(bills) {
  const ids = (records, property) => [...new Set(records.map(row => row[property]).filter(Boolean))];
  const [owners, rooms] = await Promise.all([
    User.findAll({ where: { id: ids(bills, 'ownerId') }, attributes: ['id', 'fullName', 'boardingHouseName'], raw: true }),
    OwnerRoom.findAll({ where: { id: ids(bills, 'roomId') }, attributes: ['id', 'ownerId', 'boardingHouseId'], raw: true })
  ]);
  const byId = rows => new Map(rows.map(row => [row.id, row]));
  const roomById = byId(rooms);
  const ownerById = byId(owners);
  const branchIds = new Set(ids(bills, 'boardingHouseId').concat(ids(rooms, 'boardingHouseId')));
  const houses = byId(await BoardingHouse.findAll({
    where: { id: [...branchIds] }, attributes: ['id', 'ownerId', 'name'], raw: true
  }));
  return new Map(bills.map(bill => {
    const owner = ownerById.get(bill.ownerId);
    const room = roomById.get(bill.roomId);
    const branch = houses.get(bill.boardingHouseId || (room?.ownerId === bill.ownerId ? room.boardingHouseId : null));
    return [bill.id, {
      boardingHouseName: (branch?.ownerId === bill.ownerId && branch.name) || owner?.boardingHouseName || null,
      ownerName: owner?.fullName || null
    }];
  }));
}

export function renderTenantReceipt(bill, tenant, property) {
  const entries = Array.isArray(bill.installments) && bill.installments.length ? bill.installments : [{
    method: bill.method, paidDate: bill.paidDate, reference: bill.reference, amount: rentBillPaid(bill)
  }];
  const addOns = (bill.amenityAddOns || []).map(item => `${item.name} (${receiptMoney(item.monthlyPrice)})`);
  const latePenalty = rentLatePenalty(bill);
  return paymentReceiptPdf({
    title: bill.status === 'paid' ? 'Rental Payment Receipt' : 'Partial Payment Receipt',
    reference: `Payment record #${bill.id}`,
    fields: [
      ['Boarding house', property.boardingHouseName || 'Unavailable'],
      ['Property owner', property.ownerName || 'Unavailable'],
      ['Tenant', tenant.fullName],
      ['Billing period', bill.month],
      ['Monthly amenity add-ons', addOns.join(', ')],
      ['Invoice penalty', Number(bill.penalty) ? receiptMoney(bill.penalty) : null],
      ['Daily late penalty', latePenalty ? receiptMoney(latePenalty) : null]
    ],
    entries: entries.map(entry => ({
      amount: entry.amount, reference: entry.reference,
      description: [entry.method === 'Cash' ? 'Cash on Hand' : entry.method || 'Payment', entry.paidDate].filter(Boolean).join(' - ')
    })),
    total: rentBillPaid(bill),
    balance: rentBillRemaining(bill)
  });
}
