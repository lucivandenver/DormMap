import { amenityTotal } from './amenityAddOns.js';
import { isReportDay, reportDay } from './reportCalendar.js';

export function positivePaymentAmount(value) {
  const input = typeof value === 'number' || typeof value === 'string' ? String(value).trim() : '';
  const amount = Number(input);
  if (!/^(?:\d+(?:\.\d{1,2})?|\.\d{1,2})$/.test(input) || amount <= 0 || amount > 99999999.99) {
    throw Object.assign(new Error('Enter an amount paid greater than ₱0, with up to eight whole digits and two decimal places.'), { status: 422 });
  }
  return amount;
}

const cents = value => Math.round(Number(value || 0) * 100);

export function rentBillBase(bill) {
  return (cents(bill.amount) + cents(amenityTotal(bill.amenityAddOns)) + cents(bill.penalty)) / 100;
}

export function rentLatePenalty(bill, day = reportDay()) {
  if (bill.status === 'paid') return Number(bill.settledLatePenalty || 0);
  if (bill.status !== 'pending' || bill.isAdvance || !Number(bill.dailyPenaltyRate) ||
      !isReportDay(bill.dueDate) || !isReportDay(day) || day < bill.dueDate) return 0;
  const days = (Date.parse(day) - Date.parse(bill.dueDate)) / 86400000 + 1;
  return Math.min(cents(bill.dailyPenaltyRate) * days, Math.max(0, 9999999999 - cents(rentBillBase(bill)))) / 100;
}

export function rentBillTotal(bill, day) {
  return (cents(rentBillBase(bill)) + cents(rentLatePenalty(bill, day))) / 100;
}

export function confirmedRentAmount(bill) {
  return bill.amountPaid == null ? rentBillTotal(bill) : Number(bill.amountPaid);
}

export function rentBillPaid(bill) {
  return bill.status === 'paid' ? confirmedRentAmount(bill) : Number(bill.amountPaid || 0);
}

export function rentBillRemaining(bill, day) {
  return bill.status !== 'pending' ? 0 : Math.max(0, cents(rentBillTotal(bill, day)) - cents(rentBillPaid(bill))) / 100;
}

export function rentBillOutstanding(bill) {
  return bill.isAdvance && rentBillPaid(bill) === 0 ? 0 : rentBillRemaining(bill);
}

// Stored balances track posted amounts. Daily fees are projected on read.
export function storedRentOutstanding(bill) {
  if (bill.status !== 'pending' || (bill.isAdvance && !rentBillPaid(bill))) return 0;
  return Math.max(0, cents(rentBillBase(bill)) - cents(rentBillPaid(bill))) / 100;
}

export function capsRentPaymentAtBalance(bill) {
  return bill.isAdvance || rentBillPaid(bill) > 0;
}

export function rentInstallment(bill, receipt) {
  const amountPaid = Math.round((rentBillPaid(bill) + receipt.amount) * 100) / 100;
  return {
    amountPaid,
    ...(amountPaid >= rentBillTotal(bill, receipt.paidDate)
      ? { status: 'paid', settledLatePenalty: rentLatePenalty(bill, receipt.paidDate) } : { status: 'pending' }),
    installments: [...(bill.installments || []), receipt]
  };
}
