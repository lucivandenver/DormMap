import { createHash } from 'node:crypto';
import { User } from '../models/userModel.js';
import { Payment, PaymentAuditLog } from '../models/paymentModels.js';
import { isReportDay } from './reportCalendar.js';

const fields = ['ownerName', 'tenantName', 'boardingHouseName', 'roomNumber', 'reference'];
const normalize = value => String(value ?? '').trim().replace(/\s+/g, ' ').toLowerCase();

export function paidPaymentCorrectionConfig(source = process.env.DORMMAP_PAID_PAYMENT_CORRECTION) {
  if (!source) return null;
  try {
    const config = JSON.parse(source);
    if (!config || !fields.every(key => typeof config[key] === 'string' && normalize(config[key])) ||
        !isReportDay(config.dueDate) || !isReportDay(config.paidDate) ||
        !Number.isSafeInteger(config.amountCents) || config.amountCents <= 0) return null;

    const target = Object.fromEntries(fields.map(key => [key, normalize(config[key])]));
    Object.assign(target, { dueDate: config.dueDate, paidDate: config.paidDate, amountCents: config.amountCents });
    const key = createHash('sha256').update(JSON.stringify(target)).digest('hex');
    return { ...target, ownerLookup: config.ownerName.trim(), auditAction: 'paid_record_correction_' + key };
  } catch {
    return null;
  }
}

export function matchesPaidPaymentCorrection(bill, config) {
  return bill.status === 'paid' && bill.method === 'GCash' && !bill.isAdvance &&
    bill.dueDate === config.dueDate && bill.paidDate === config.paidDate &&
    Math.round(bill.totalAmount * 100) === config.amountCents &&
    Math.round(bill.confirmedAmount * 100) === config.amountCents &&
    (bill.installments?.length ?? 0) <= 1 &&
    ['tenantName', 'boardingHouseName', 'roomNumber', 'reference'].every(key => normalize(bill[key]) === config[key]);
}

export async function paidCorrectionTarget(ownerId, listBills, transaction) {
  const config = paidPaymentCorrectionConfig();
  if (!config) return null;
  const owners = await User.findAll({
    where: { fullName: config.ownerLookup, accountType: 'boarding_house_owner' },
    attributes: ['id'], limit: 2, raw: true, transaction
  });
  if (owners.length !== 1 || owners[0].id !== ownerId) return null;

  const audit = await PaymentAuditLog.findOne({
    where: { userId: ownerId, action: config.auditAction }, attributes: ['id'], transaction
  });
  if (audit) return null;

  const bills = await listBills(ownerId, null, { status: 'paid', dueDate: config.dueDate, paidDate: config.paidDate }, transaction);
  const matches = bills.filter(bill => matchesPaidPaymentCorrection(bill, config));
  if (matches.length !== 1) return null;
  const [bill] = matches;
  const linkedPayment = await Payment.findOne({
    where: { tenantPaymentId: bill.id }, attributes: ['id'], transaction,
    ...(transaction ? { lock: transaction.LOCK.UPDATE } : {})
  });
  return linkedPayment ? null : { bill, config };
}
