import { paymentReceiptPdf } from './paymentReceiptPdf.js';
import { PaymentReceipt } from '../models/paymentModels.js';
import { generateReceiptNumber } from '../utils/paymentReference.js';

export const createPaymentReceipt = async ({
  payment,
  tenant,
  owner,
  room,
  transaction
}) => {
  const existingReceipt = await PaymentReceipt.findOne({ where: { paymentId: payment.id }, transaction });
  if (existingReceipt) return existingReceipt;

  const receiptNumber = generateReceiptNumber(payment.billingMonth);
  const receiptFileUrl = `/api/payments/${payment.id}/receipt/download`;

  const receipt = await PaymentReceipt.create({
    paymentId: payment.id,
    receiptNumber,
    tenantId: payment.tenantId,
    ownerId: payment.ownerId,
    amount: payment.amount,
    paymentMethod: payment.paymentMethod === 'QRPH' ? 'QR Ph' : 'GCash Online',
    billingPeriod: payment.billingMonth,
    paidAt: payment.paidAt || new Date(),
    receiptFile: receiptFileUrl
  }, { transaction });

  return receipt;
};

export function generateReceiptPdf({ receipt, payment, tenant, owner, room, boardingHouse }) {
  return paymentReceiptPdf({
    title: 'Rental Payment Receipt',
    reference: `Receipt ${receipt.receiptNumber}`,
    fields: [
      ['Boarding house', boardingHouse?.name || owner?.boardingHouseName || 'Unavailable'],
      ['Property owner', owner?.fullName || 'Unavailable'],
      ['Tenant', tenant?.fullName],
      ['Room', room?.roomNumber],
      ['Billing period', payment.billingMonth],
      ['Received', receipt.paidAt && new Date(receipt.paidAt).toLocaleDateString('en-PH', { timeZone: 'Asia/Manila' })]
    ],
    entries: [
      { description: `Monthly rent - ${receipt.paymentMethod || payment.paymentMethod}`, amount: payment.baseAmount, reference: payment.internalReference },
      ...(payment.amenityAddOns || []).map(item => ({ description: `Amenity add-on: ${item.name}`, amount: item.monthlyPrice })),
      ...(Number(payment.penaltyAmount) > 0 ? [{ description: 'Invoice penalties', amount: payment.penaltyAmount }] : [])
    ],
    total: payment.amount
  });
}
