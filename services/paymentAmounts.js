export function positivePaymentAmount(value) {
  const input = typeof value === 'number' || typeof value === 'string' ? String(value).trim() : '';
  const amount = Number(input);
  if (!/^(?:\d+(?:\.\d{1,2})?|\.\d{1,2})$/.test(input) || amount <= 0 || amount > 99999999.99) {
    throw Object.assign(new Error('Enter an amount paid greater than ₱0, with up to eight whole digits and two decimal places.'), { status: 422 });
  }
  return amount;
}

export function rentBillTotal(bill) {
  return (Math.round(Number(bill.amount) * 100) + Math.round(Number(bill.penalty || 0) * 100)) / 100;
}

export function confirmedRentAmount(bill) {
  return bill.amountPaid == null ? rentBillTotal(bill) : Number(bill.amountPaid);
}

export function rentBillPaid(bill) {
  return bill.status === 'paid' ? confirmedRentAmount(bill) : Number(bill.amountPaid || 0);
}

export function rentBillRemaining(bill) {
  return bill.status !== 'pending' ? 0 : Math.max(0, Math.round((rentBillTotal(bill) - rentBillPaid(bill)) * 100) / 100);
}

export function rentBillOutstanding(bill) {
  return bill.isAdvance && rentBillPaid(bill) === 0 ? 0 : rentBillRemaining(bill);
}

export function capsRentPaymentAtBalance(bill) {
  return bill.isAdvance || rentBillPaid(bill) > 0;
}

export function rentInstallment(bill, receipt) {
  const amountPaid = Math.round((rentBillPaid(bill) + receipt.amount) * 100) / 100;
  return {
    amountPaid,
    status: amountPaid >= rentBillTotal(bill) ? 'paid' : 'pending',
    installments: [...(bill.installments || []), receipt]
  };
}
