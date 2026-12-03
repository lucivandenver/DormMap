import { Op } from 'sequelize';
import { TenantApplication } from '../models/tenantModels.js';
import { rentBillOutstanding } from './paymentAmounts.js';
import { reportDay } from './reportCalendar.js';

export function ownerPaymentCounts(payments, today = reportDay()) {
  return {
    pendingPayments: payments.filter(payment => payment.status === 'pending').length,
    overduePayments: payments.filter(payment => payment.dueDate && payment.dueDate < today && rentBillOutstanding(payment) > 0).length
  };
}

export function approvedReservations(ownerId) {
  return TenantApplication.findAll({
    where: { ownerId, reservationApprovedAt: { [Op.ne]: null } },
    attributes: ['boardingHouseId', 'reservationRoomId', 'reservationApprovedAt', 'reservationFee', 'reservationAmountPaid'],
  });
}
