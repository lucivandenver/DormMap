import { User } from '../models/userModel.js';
import { BoardingHouse, OwnerRoom, OwnerTenant } from '../models/ownerModels.js';
import { findActiveRental } from './rentalIdentityService.js';
import { rentBillPaid, rentBillRemaining } from './paymentAmounts.js';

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
  const escape = value => String(value ?? '').replace(/[&<>"']/g, char =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
  const peso = new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP' });
  const title = bill.status === 'paid' ? 'Rental Payment Receipt' : 'Partial Payment Receipt';
  const entries = Array.isArray(bill.installments) && bill.installments.length ? bill.installments : [{
    method: bill.method, paidDate: bill.paidDate, reference: bill.reference, amount: rentBillPaid(bill)
  }];
  return `<!doctype html>
<html lang="en">
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} · DormMap</title>
<style>
  body{margin:0;padding:24px;background:#f1f5f9;color:#0f172a;font:15px/1.5 system-ui,sans-serif}
  main{max-width:650px;margin:auto;background:white;padding:clamp(16px,5vw,36px);border:1px solid #dbe3ec;border-radius:16px}
  header{border-bottom:2px solid #047857;padding-bottom:12px} h1{margin:2px 0;font-size:clamp(21px,4vw,28px)}
  .brand{color:#047857;font-weight:700} dl{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px}
  dt,.reference{color:#475569;font-size:.87em} dd{margin:0;font-weight:650;overflow-wrap:anywhere}
  .total{padding:14px;background:#ecfdf5;border-radius:10px} table{width:100%;border-collapse:collapse;table-layout:fixed}
  th,td{padding:8px 0;text-align:left;border-bottom:1px solid #e2e8f0;overflow-wrap:anywhere}
  th:last-child,td:last-child{text-align:right;width:30%} .reference{display:block}
  @media print{body{background:white;padding:0}main{border:0;padding:0}}
</style>
<main>
  <header><div class="brand">DormMap</div><h1>${title}</h1><span>Payment record #${Number(bill.id)}</span></header>
  <dl>
    <div><dt>Boarding house</dt><dd>${escape(property.boardingHouseName || 'Unavailable')}</dd></div>
    <div><dt>Property owner</dt><dd>${escape(property.ownerName || 'Unavailable')}</dd></div>
    <div><dt>Tenant</dt><dd>${escape(tenant.fullName)}</dd></div>
    <div><dt>Billing period</dt><dd>${escape(bill.month || '—')}</dd></div>
  </dl>
  <dl class="total">
    <div><dt>Total confirmed</dt><dd>${peso.format(rentBillPaid(bill))}</dd></div>
    <div><dt>Remaining balance</dt><dd>${peso.format(rentBillRemaining(bill))}</dd></div>
  </dl>
  <table>
    <thead><tr><th>Confirmed payment</th><th>Amount</th></tr></thead>
    <tbody>${entries.map(entry => `<tr>
      <td>${escape([entry.method === 'Cash' ? 'Cash on Hand' : entry.method, entry.paidDate].filter(Boolean).join(' · ') || 'Payment')}
        ${entry.reference ? `<span class="reference">Reference ${escape(entry.reference)}</span>` : ''}</td>
      <td>${peso.format(Number(entry.amount))}</td>
    </tr>`).join('')}</tbody>
  </table>
</main>
</html>`;
}
