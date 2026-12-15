import { Op } from 'sequelize';
import { User } from '../models/userModel.js';
import { BusinessPermit, BploDataRequest, BploDataSubmission, BploPermitRenewal } from '../models/adminModels.js';
import { OwnerPayment } from '../models/ownerModels.js';
import { MaintenanceRequest, TenantApplication } from '../models/tenantModels.js';
import { rentBillOutstanding } from './paymentAmounts.js';
import { reportDay, shiftReportDay } from './reportCalendar.js';
import { awaitingBploOwnerStatuses, submittedOwnerWhere } from './registrationPolicy.js';

const limit = 5;
const money = new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP' });
const status = value => String(value).replaceAll('_', ' ');
const latest = [['createdAt', 'DESC'], ['id', 'DESC']];
const invoiceAmountFields = ['amount', 'penalty', 'amountPaid', 'isAdvance', 'dueDate', 'amenityAddOns', 'dailyPenaltyRate'];

function list(title, empty, rows, describe) {
  if (!rows.length) return empty;
  return [`**${title}** (up to ${limit} records)`, ...rows.map(row => `- ${describe(row)}`)].join('\n');
}

const owner = {
  ownerInvoiceStatus: {
    label: 'Status and remaining balance of one of my invoices by invoice number',
    match: /^(?:status (?:of )?|balance (?:of )?|how much is due on |magkano ang balance ng |what is the (?:status|balance) of |ano ang (?:status|balance) ng )?(?:my )?invoice\s*#?(\d{1,10})$/i,
    async read({ userId }, [id]) {
      const invoice = await OwnerPayment.findOne({
        where: { id: Number(id), ownerId: userId },
        attributes: ['id', 'status', 'month', 'reviewStatus', ...invoiceAmountFields], raw: true
      });
      if (!invoice) return 'Walang invoice na may ganyang number sa owner account mo.';
      const review = invoice.status === 'pending' && invoice.reviewStatus === 'submitted' ? ' · Awaiting your review' : '';
      const remaining = invoice.isAdvance && invoice.status === 'pending' && !Number(invoice.amountPaid)
        ? 'Advance rent recorded for this month. Owner confirmation is required before it affects the tenant balance.'
        : `Remaining balance: ${money.format(rentBillOutstanding(invoice))}.`;
      return `**Invoice #${invoice.id}** · ${invoice.month || 'No billing month'} · ${status(invoice.status)}${review}. ${remaining}`;
    }
  },
  ownerPermitStatus: {
    label: 'Current business permit status and expiry date for my account',
    phrases: ['when does my permit expire', 'what is my permit status', 'kailan mag expire ang permit ko', 'kailan mag eexpire permit ko'],
    async read({ userId }) {
      const permit = await BusinessPermit.findOne({
        where: { ownerId: userId }, attributes: ['status', 'expirationDate'], order: latest, raw: true
      });
      if (!permit) return 'Wala pang business permit na nakatala para sa account mo.';
      const current = permit.status === 'active' && permit.expirationDate < reportDay() ? 'expired' : status(permit.status);
      return `**Business permit:** ${current}. Expiration date: ${permit.expirationDate}. For renewal, use Business Permit in the Owner portal.`;
    }
  },
  ownerRenewalStatus: {
    label: 'Status of my most recent permit renewal request',
    phrases: ['what is the status of my permit renewal', 'status ng permit renewal ko', 'naapprove na ba ang permit renewal ko'],
    async read({ userId }) {
      const renewal = await BploPermitRenewal.findOne({
        where: { ownerId: userId }, attributes: ['status', 'requestedRenewalDate'], order: latest, raw: true
      });
      return renewal ? `**Latest permit renewal:** ${status(renewal.status)}.${renewal.requestedRenewalDate ? ` Requested renewal date: ${renewal.requestedRenewalDate}.` : ''}`
        : 'Wala pang permit renewal request na nakatala para sa account mo.';
    }
  },
  ownerPaymentQueue: {
    label: 'Which rent or advance payment submissions are waiting for my review',
    phrases: ['which payments need my review', 'which payments are awaiting review', 'anong payments ang kailangan kong ireview', 'may payment ba akong dapat ireview'],
    async read({ userId }) {
      const rows = await OwnerPayment.findAll({
        where: { ownerId: userId, status: 'pending', reviewStatus: 'submitted', submittedMethod: { [Op.ne]: null } },
        attributes: ['id', 'month', 'submittedAmount', 'submittedMethod', 'isAdvance'],
        order: [['updatedAt', 'ASC'], ['id', 'ASC']], limit, raw: true
      });
      return list('Payments awaiting your review', 'Walang rent o advance payment submission na naghihintay ng review mo.', rows,
        row => `#${row.id} · ${row.isAdvance ? 'Advance rent' : 'Rent'} ${row.month || ''} · ${row.submittedMethod}${row.submittedAmount == null ? '' : ` · Reported ${money.format(row.submittedAmount)}`}`);
    }
  },
  ownerOutstandingBills: {
    label: 'Which of my rent invoices are overdue and their remaining balances',
    phrases: ['which invoices are overdue', 'show my overdue invoices', 'ano ang overdue na invoice ko', 'alin ang overdue na invoices ko'],
    async read({ userId }) {
      const rows = await OwnerPayment.findAll({
        where: { ownerId: userId, status: 'pending', dueDate: { [Op.lt]: reportDay() },
          [Op.or]: [{ isAdvance: false }, { amountPaid: { [Op.gt]: 0 } }] },
        attributes: ['id', 'status', 'month', ...invoiceAmountFields],
        order: [['dueDate', 'ASC'], ['id', 'ASC']], limit, raw: true
      });
      return list('Overdue invoices', 'Walang overdue invoice na may balance para sa properties mo.', rows,
        row => `#${row.id} · Due ${row.dueDate} · Remaining ${money.format(rentBillOutstanding(row))}`);
    }
  },
  ownerReservations: {
    label: 'Which reservation requests still need the owner to review the payment',
    phrases: ['which reservations are waiting for review', 'may reservation ba akong dapat ireview', 'show reservations awaiting payment review'],
    async read({ userId }) {
      const rows = await TenantApplication.findAll({
        where: { ownerId: userId, status: 'pending_owner', reservationRoomId: { [Op.ne]: null }, reservationApprovedAt: null },
        attributes: ['id', 'boardingHouseName', 'reservationFee'], order: latest, limit, raw: true
      });
      return list('Reservations awaiting payment review', 'Walang reservation payment na naghihintay ng review mo.', rows,
        row => `#${row.id} · ${row.boardingHouseName} · Fee ${money.format(row.reservationFee)}`);
    }
  },
  ownerMaintenance: {
    label: 'Which maintenance requests are pending or in progress on my properties',
    phrases: ['show my open maintenance requests', 'what maintenance requests are open', 'ano ang pending na maintenance requests ko'],
    async read({ userId }) {
      const rows = await MaintenanceRequest.findAll({
        where: { ownerId: userId, status: { [Op.in]: ['pending', 'in_progress'] } },
        attributes: ['id', 'category', 'status'], order: latest, limit, raw: true
      });
      return list('Open maintenance requests', 'Walang maintenance request na pending o in progress sa properties mo.', rows,
        row => `#${row.id} · ${status(row.category)} · ${status(row.status)}`);
    }
  }
};

const bplo = {
  bploRequestStatus: {
    label: 'Status, deadline, and priority of a BPLO data request by request number',
    match: /^(?:status (?:of )?|what is the status of |ano ang status ng )?(?:bplo )?data request\s*#?(\d{1,10})$/i,
    async read(_scope, [id]) {
      const request = await BploDataRequest.findByPk(Number(id), {
        attributes: ['id', 'title', 'status', 'submissionDeadline', 'priority'], raw: true
      });
      return request ? `**Data request #${request.id}: ${request.title}** · ${status(request.status)} · Deadline ${request.submissionDeadline} · ${request.priority} priority.`
        : 'Walang BPLO data request na may ganyang number.';
    }
  },
  bploExpiringPermits: {
    label: 'Which business permits expire within the next 30 days in Bongabong',
    phrases: ['which business permits are expiring soon', 'what permits expire in the next 30 days', 'anong permits ang malapit nang mag expire'],
    async read() {
      const today = reportDay();
      const rows = await BusinessPermit.findAll({
        where: { expirationDate: { [Op.between]: [today, shiftReportDay(today, 30)] } },
        attributes: ['permitNumber', 'expirationDate', 'status'], order: [['expirationDate', 'ASC'], ['id', 'ASC']], limit, raw: true
      });
      return list('Business permits expiring in the next 30 days', 'Walang business permit na mag-e-expire sa susunod na 30 araw.', rows,
        row => `${row.permitNumber} · ${row.expirationDate} · ${status(row.status)}`);
    }
  },
  bploRequestDeadlines: {
    label: 'Upcoming deadlines of active BPLO data requests in the municipality',
    phrases: ['what are the upcoming data request deadlines', 'which data requests are due next', 'ano ang susunod na deadline ng data request'],
    async read() {
      const rows = await BploDataRequest.findAll({
        where: { status: 'active', submissionDeadline: { [Op.gte]: reportDay() } },
        attributes: ['id', 'title', 'submissionDeadline', 'priority'], order: [['submissionDeadline', 'ASC'], ['id', 'ASC']], limit, raw: true
      });
      return list('Upcoming BPLO data request deadlines', 'Walang active BPLO data request na may paparating na deadline.', rows,
        row => `#${row.id} · ${row.title} · Due ${row.submissionDeadline} · ${row.priority} priority`);
    }
  },
  bploOwnerQueue: {
    label: 'Which owner applications have cleared Barangay review and are awaiting BPLO',
    phrases: ['which owner applications need bplo review', 'show owner applications awaiting bplo', 'anong owner applications ang kailangan ng bplo review'],
    async read() {
      const rows = await User.findAll({
        where: { ...submittedOwnerWhere, applicationStatus: { [Op.in]: awaitingBploOwnerStatuses } },
        attributes: ['boardingHouseName', 'barangay', 'applicationStatus'], order: latest, limit, raw: true
      });
      return list('Owner applications awaiting BPLO review', 'Walang owner application na naghihintay ng BPLO review.', rows,
        row => `${row.boardingHouseName} · ${row.barangay} · ${status(row.applicationStatus)}`);
    }
  },
  bploRenewalQueue: {
    label: 'Which permit renewals endorsed by a barangay are awaiting BPLO review',
    phrases: ['which permit renewals are awaiting bplo review', 'anong permit renewals ang kailangan ng bplo review'],
    async read() {
      const rows = await BploPermitRenewal.findAll({
        where: { status: { [Op.in]: ['barangay_approved', 'forwarded_to_bplo'] } },
        attributes: ['id', 'barangay', 'permitNumber', 'status'], order: latest, limit, raw: true
      });
      return list('Permit renewals awaiting BPLO review', 'Walang endorsed permit renewal na naghihintay ng BPLO review.', rows,
        row => `#${row.id} · ${row.barangay}${row.permitNumber ? ` · Permit ${row.permitNumber}` : ''} · ${status(row.status)}`);
    }
  },
  bploSubmissionQueue: {
    label: 'Which barangay reports are submitted or under BPLO review',
    phrases: ['which barangay submissions need review', 'anong barangay reports ang kailangan ireview', 'show barangay submissions awaiting review'],
    async read() {
      const rows = await BploDataSubmission.findAll({
        where: { status: { [Op.in]: ['submitted', 'under_review'] } },
        attributes: ['id', 'barangay', 'status'], order: latest, limit, raw: true
      });
      return list('Barangay submissions for BPLO review', 'Walang barangay report na submitted o under review.', rows,
        row => `#${row.id} · ${row.barangay} · ${status(row.status)}`);
    }
  }
};

export function dormigoPortalRecords(scope) {
  return scope === 'owner' ? owner : scope === 'bplo' ? bplo : {};
}
