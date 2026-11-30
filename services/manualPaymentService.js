import { hasRecordedRentReference } from './rentPaymentRecords.js';
import { randomUUID } from 'node:crypto';
import { capsRentPaymentAtBalance, positivePaymentAmount, rentBillRemaining } from './paymentAmounts.js';
import { User } from '../models/userModel.js';
import { BarangayNotification } from '../models/adminModels.js';
import { ownerPaymentConfig, usesPaymentQr } from './ownerPaymentConfig.js';
import { Op } from 'sequelize';
import { sequelize } from '../models/db.js';
import { BoardingHouse, OwnerNotification, OwnerPayment, OwnerRoom } from '../models/ownerModels.js';
import { Payment } from '../models/paymentModels.js';
import { fail, ownerLock } from './occupancyService.js';
import { findActiveRental } from './rentalIdentityService.js';
import { storeReviewFile } from './reviewFileService.js';
import { assertReservationReferenceAvailable } from './tenantReservationService.js';

export function manilaToday() {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Manila' }).format(new Date());
}

export function validatePaidDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
    !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value ||
    value < '1000-01-01' || value > manilaToday()) fail('Enter a valid payment date on or before today.');
  return value;
}

export function paymentReference(value, method = 'GCash') {
  const reference = typeof value === 'string' ? value.trim() : '';
  if (!reference || reference.length > 100 || /[\u0000-\u001f\u007f]/.test(reference)) fail(`Enter a valid ${method} reference number (up to 100 characters).`);
  return reference;
}

export async function assertReferenceAvailable(bill, method, reference, transaction) {
  await assertReservationReferenceAvailable(bill.ownerId, method, reference, transaction);
  const conflict = await OwnerPayment.findOne({
    where: { ownerId: bill.ownerId, id: { [Op.ne]: bill.id }, [Op.or]: [
      { method, reference },
      { status: 'pending', submittedMethod: method, submittedReference: reference,
        [Op.or]: [{ reviewStatus: { [Op.ne]: 'declined' } }, { reviewStatus: null }] }
    ] },
    attributes: ['id'], transaction
  });
  if (conflict || await hasRecordedRentReference(bill.ownerId, method, reference, transaction)) {
    fail(`This ${method} reference is already attached to a rent payment.`, 409);
  }
}

export async function assertNoOnlineCheckout(bill, transaction) {
  const active = await Payment.count({
    where: { tenantPaymentId: bill.id, status: { [Op.in]: ['PENDING', 'PROCESSING'] } },
    transaction
  });
  if (active) fail('A previous online checkout is still open for this bill. The owner must reconcile it before accepting another payment.', 409);
}

async function advanceRentBill(rental, tenantUserId, month, transaction) {
  const dueDate = typeof month === 'string' ? month + '-01' : '';
  if (!/^\d{4}-(0[1-9]|1[0-2])-01$/.test(dueDate) || month <= manilaToday().slice(0, 7)) {
    fail('Choose a future billing month.');
  }
  if (rental.contractEnd && dueDate > rental.contractEnd) fail('Choose a month within your current rental agreement.');

  const existing = await OwnerPayment.findOne({
    where: { ownerId: rental.ownerId, tenantId: rental.id, month, status: { [Op.ne]: 'cancelled' } },
    transaction, lock: transaction.LOCK.UPDATE
  });
  if (existing) {
    if (!existing.isAdvance) fail('An invoice already exists for that month. Open Payment History and pay the invoice.', 409);
    return existing;
  }
  if (await Payment.count({
    where: { ownerId: rental.ownerId, tenantId: tenantUserId, billingMonth: month,
      status: { [Op.in]: ['PENDING', 'PROCESSING', 'SUCCEEDED'] } }, transaction
  })) fail('An online rent payment already exists for that month. Ask your owner to review it.', 409);
  if (!(Number(rental.monthlyRent) > 0)) fail('Ask your owner to set your monthly rent before submitting an advance payment.');

  const room = rental.roomId ? await OwnerRoom.findOne({
    where: { id: rental.roomId, ownerId: rental.ownerId }, transaction
  }) : null;
  if (rental.roomId && !room) fail('Ask your owner to correct your room assignment.', 409);
  const primary = !room?.boardingHouseId && await BoardingHouse.findOne({
    where: { ownerId: rental.ownerId, isPrimary: true }, transaction
  });
  return OwnerPayment.create({
    isAdvance: true, ownerId: rental.ownerId, tenantId: rental.id, roomId: rental.roomId,
    boardingHouseId: room?.boardingHouseId || primary?.id || null, month, dueDate, amount: rental.monthlyRent
  }, { transaction });
}

export function submitAdvanceRent(user, fields, proof) {
  return submitRentPayment(user, null, fields, proof);
}

export async function submitRentPayment(user, id, fields, proof) {
  const activeRental = await findActiveRental(user);
  if (!activeRental) fail('No active tenancy found.', 404);
  return sequelize.transaction(async transaction => {
    const owner = await ownerLock(activeRental.ownerId, transaction);
    const rental = await findActiveRental(user, { transaction, lock: transaction.LOCK.UPDATE });
    if (rental?.id !== activeRental.id) fail('Your rental assignment changed. Refresh and try again.', 409);
    if (owner.isArchived || owner.isSuspended) fail('Payments are unavailable for this owner account.', 403);
    const bill = id === null ? await advanceRentBill(rental, user.id, fields.month, transaction) : await OwnerPayment.findOne({
      where: { id, tenantId: rental.id, ownerId: owner.id }, transaction, lock: transaction.LOCK.UPDATE
    });
    if (!bill) fail('Bill not found.', 404);
    if (bill.status !== 'pending') fail('Rent for this billing month is already settled or the bill is closed.', 409);
    if (bill.submittedMethod && bill.reviewStatus !== 'declined') fail('This payment was already submitted for owner review.', 409);

    const method = fields.method;
    if (!ownerPaymentConfig(owner).methods.includes(method)) fail('Select a payment method accepted by your owner.');
    const date = validatePaidDate(fields.paidDate);
    const submittedAmount = fields.amountPaid === undefined ? rentBillRemaining(bill) : positivePaymentAmount(fields.amountPaid);
    if (capsRentPaymentAtBalance(bill) && submittedAmount > rentBillRemaining(bill)) fail('The reported amount cannot exceed rent remaining for this month.');
    const qrPayment = usesPaymentQr(method);
    if (method === 'GCash' && (typeof fields.reference !== 'string' || !/^[0-9]{13}$/.test(fields.reference.trim()))) {
      fail('Enter the 13-digit GCash reference number.');
    }
    const reference = qrPayment ? paymentReference(fields.reference, method) : null;
    if (qrPayment && !proof) fail(`Upload your ${method} proof of payment.`);
    if (qrPayment) await assertReferenceAvailable(bill, method, reference, transaction);
    const paymentProofUrl = qrPayment ? await storeReviewFile(proof, user.id, 'payment-proof', transaction) : null;
    const submissionNotes = paymentNotes(fields.notes);
    await bill.update({
      submissionId: randomUUID(), submissionNotes, reviewStatus: 'submitted', reviewDate: null, reviewNotes: null,
      submittedMethod: method, submittedPaidDate: date, submittedReference: reference, submittedAmount, paymentProofUrl
    }, { transaction });
    await OwnerNotification.create({
      ownerId: owner.id, title: bill.isAdvance ? 'Advance rent payment submitted' : 'Rent payment submitted',
      body: `${user.fullName} submitted a ${method === 'Cash' ? 'Cash on Hand' : method} payment for ${bill.month || bill.dueDate}. Open Payments to review the details.`,
      type: 'payment_submitted', link: '#payments'
    }, { transaction });
    return bill;
  });
}

export function paymentNotes(value, required = false) {
  const notes = typeof value === 'string' ? value.trim() : '';
  if (notes.length > 2000) fail('Keep payment notes within 2,000 characters.');
  if (required && !notes) fail('Enter a reason so the tenant knows why the payment was declined.');
  return notes || null;
}

export function assertCurrentSubmission(bill, fields) {
  if (Object.hasOwn(fields, 'submissionId') && (fields.submissionId || null) !== (bill.submissionId || null)) {
    fail('The payment submission changed. Close this review and open it again.', 409);
  }
}

export async function notifyPaymentReview(bill, tenant, decision, transaction) {
  let tenantId = tenant.tenantUserId;
  if (!tenantId && tenant.email) {
    const account = await User.findOne({
      where: { accountType: 'tenant', email: tenant.email.trim().toLowerCase() }, transaction
    });
    if (account && (await findActiveRental(account, { transaction }))?.id === tenant.id) tenantId = account.id;
  }
  if (!tenantId) return;
  const confirmed = decision === 'confirmed';
  const partial = confirmed && bill.status === 'pending';
  await BarangayNotification.create({
    userId: tenantId,
    title: bill.isAdvance ? (confirmed ? 'Advance rent payment confirmed' : 'Advance rent payment declined')
      : partial ? 'Partial rent payment confirmed' : confirmed ? 'Rent payment confirmed' : 'Rent payment declined',
    body: `Your payment for ${bill.month || bill.dueDate} was ${decision} on ${bill.reviewDate}.${partial ? ` Remaining balance: ₱${rentBillRemaining(bill).toFixed(2)}.` : ''}${bill.reviewNotes ? ' Owner notes: ' + bill.reviewNotes : ''}${confirmed ? '' : ' Review the notes and submit your payment details again.'}`,
    type: confirmed ? 'payment_confirmed' : 'payment_declined', link: '#payments'
  }, { transaction });
}

// Tenant submissions can be received while an older checkout is open.
// Settlement still requires the old checkout to be closed by the provider.
export async function prepareManualConfirmation(ownerId, id, fields) {
  const bill = await OwnerPayment.findOne({ where: { id, ownerId } });
  if (!bill) fail('Bill not found.', 404);
  assertCurrentSubmission(bill, fields);
  if (bill.status === 'paid') return;
  if (bill.status !== 'pending') fail('This payment is closed.', 409);
  if (fields.amountPaid !== undefined) positivePaymentAmount(fields.amountPaid);
  if (bill.reviewStatus === 'declined') fail('Wait for the tenant to submit updated payment details.', 409);
  if (bill.reviewStatus === 'confirmed' && !bill.submittedMethod) fail('Wait for a new tenant payment submission.', 409);
  const checkouts = await Payment.findAll({
    where: { tenantPaymentId: bill.id, ownerId, status: { [Op.in]: ['PENDING', 'PROCESSING'] } }
  });
  if (!checkouts.length) return;
  const { expireUnpaidPaymongoCheckout } = await import('./paymongoService.js');
  const { handlePaymongoWebhookPayload } = await import('./paymentService.js');
  for (const checkout of checkouts) {
    if (!checkout.paymongoCheckoutId) fail('Review the previous online checkout before confirming this payment.', 409);
    try {
      await expireUnpaidPaymongoCheckout(checkout.paymongoCheckoutId);
    } catch {
      fail('Payment details are saved. Sync the previous checkout under Previous online checkouts, then review this payment again.', 409);
    }
    await handlePaymongoWebhookPayload({ data: { attributes: {
      type: 'checkout_session.expired', data: { id: checkout.paymongoCheckoutId }
    } } });
  }
}
