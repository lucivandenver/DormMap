import { Op, col, fn, literal, Transaction } from 'sequelize';
import { sequelize } from '../models/db.js';
import { User } from '../models/userModel.js';
import { AdminAuditLog, BploDataRequest, BploDataSubmission, BploPermitRenewal, BusinessPermit,
  EducationalInstitution } from '../models/adminModels.js';
import { TenantApplication } from '../models/tenantModels.js';
import { registrationFilters, registrationSummary } from './adminRegistrationAnalytics.js';
import { auditBarangays } from './auditBarangays.js';
import { municipalInventory } from './inventorySummaryService.js';
import { nextPeriod, periodStart, reportDay, shiftReportDay } from './reportCalendar.js';
import { activeBarangayWhere, awaitingBploOwnerStatuses, submittedOwnerWhere } from './registrationPolicy.js';

const ownerOnRecord = { [Op.in]: literal("(SELECT id FROM Users WHERE accountType = 'boarding_house_owner' AND isArchived = FALSE)") };
const expiringStatuses = ['active', 'renewal_requested'];
const pendingSubmissionStatuses = ['submitted', 'under_review', 'revision_requested'];

export const currentAccountTotals = transaction => registrationSummary(registrationFilters({}), transaction);

export async function municipalPermitTotals({ now = new Date(), transaction } = {}) {
  const today = reportDay(now);
  const deadline = shiftReportDay(today, 30);
  const records = await BusinessPermit.findAll({
    where: { ownerId: ownerOnRecord },
    attributes: ['status', 'expirationDate', [fn('COUNT', col('id')), 'count']],
    group: ['status', 'expirationDate'], order: [['status', 'ASC']], raw: true, transaction
  });
  const totals = { permits: 0, expiredPermits: 0, expiringPermits: 0 };
  const byStatus = new Map();
  for (const { status, expirationDate, count } of records) {
    const amount = Number(count);
    totals.permits += amount;
    byStatus.set(status, (byStatus.get(status) ?? 0) + amount);
    if (status === 'expired' || (expirationDate && expiringStatuses.includes(status) && expirationDate < today)) {
      totals.expiredPermits += amount;
    } else if (expirationDate && expiringStatuses.includes(status) && expirationDate <= deadline) {
      totals.expiringPermits += amount;
    }
  }
  const permitStatus = [...byStatus].map(([status, count]) => ({ status, count }));
  return { ...totals, permitStatus };
}

export async function municipalSubmissionTotals(transaction) {
  const submissionStats = await BploDataSubmission.findAll({
    attributes: ['status', [fn('COUNT', col('id')), 'count']], group: ['status'], raw: true, transaction
  });
  const counts = new Map(submissionStats.map(row => [row.status, Number(row.count)]));
  const pendingSubmissions = pendingSubmissionStatuses.reduce((sum, status) => sum + (counts.get(status) ?? 0), 0);
  return { pendingSubmissions, approvedSubmissions: counts.get('approved') ?? 0, submissionStats };
}

export const municipalCardCounts = {
  async barangays({ transaction } = {}) {
    const officials = await User.findAll({ where: activeBarangayWhere, attributes: ['barangay'], raw: true, transaction });
    return new Set(officials.map(official => official.barangay?.trim().toLowerCase()).filter(Boolean)).size;
  },
  pendingOwners: ({ transaction } = {}) => User.count({
    where: { ...submittedOwnerWhere, isSuspended: false,
      applicationStatus: { [Op.in]: ['pending', 'pending_barangay', 'revision_requested', ...awaitingBploOwnerStatuses] } }, transaction
  }),
  activeRequests: ({ transaction } = {}) => BploDataRequest.count({ where: { status: 'active' }, transaction }),
  pendingRenewals: ({ transaction } = {}) => BploPermitRenewal.count({
    where: { ownerId: ownerOnRecord, status: { [Op.in]: ['pending_barangay', 'barangay_approved', 'forwarded_to_bplo'] } }, transaction
  }),
  approvedReservationsThisMonth: ({ now = new Date(), transaction } = {}) => TenantApplication.count({
    where: {
      reservationApprovedAt: { [Op.between]: [new Date(periodStart(reportDay(now), 'month') + 'T00:00:00+08:00'), now] },
      ownerId: ownerOnRecord,
      tenantId: { [Op.in]: literal("(SELECT id FROM Users WHERE accountType = 'tenant' AND isArchived = FALSE)") },
      [Op.or]: [{ boardingHouseId: null }, literal(
        'EXISTS (SELECT 1 FROM BoardingHouses AS house WHERE house.id = TenantApplication.boardingHouseId AND house.ownerId = TenantApplication.ownerId)'
      )]
    },
    transaction
  })
};

function recentRegistrationMonths(registrations, now) {
  const month = periodStart(reportDay(now), 'month');
  const start = new Date(month);
  start.setUTCMonth(start.getUTCMonth() - 5);
  const counts = new Map(registrations.trend.map(row => [row.period, row.count]));
  const monthly = [];
  for (let date = start.toISOString().slice(0, 10); date <= month; date = nextPeriod(date, 'month')) {
    const key = date.slice(0, 7);
    monthly.push({ month: key, count: counts.get(key) ?? 0 });
  }
  return monthly;
}

export async function loadAdminOverview() {
  const now = new Date();
  // Keep totals and chart series on the same committed view even during account or listing deletion.
  const { recentActivity, ...overview } = await sequelize.transaction({
    isolationLevel: Transaction.ISOLATION_LEVELS.REPEATABLE_READ
  }, async transaction => {
    const [inventory, registrations, permits, submissions, counts, institutions, recentActivity] = await Promise.all([
      municipalInventory(transaction),
      currentAccountTotals(transaction),
      municipalPermitTotals({ now, transaction }),
      municipalSubmissionTotals(transaction),
      Promise.all(Object.entries(municipalCardCounts).map(async ([key, read]) => [key, await read({ now, transaction })])),
      EducationalInstitution.count({ where: { isActive: true }, transaction }),
      AdminAuditLog.findAll({ order: [['createdAt', 'DESC']], limit: 10, transaction })
    ]);
    const { permitStatus, ...permitCards } = permits;
    const { submissionStats, ...submissionCards } = submissions;
    const { houses, activeHouses, registeredOwners, tenants, availableRooms, occupiedRooms, occupancy } = inventory;
    return {
      cards: { ...Object.fromEntries(counts), ...permitCards, ...submissionCards,
        houses, activeHouses, owners: registeredOwners, tenants, availableRooms, occupiedRooms, occupancy,
        institutions, clients: (registrations.byRole.tenant ?? 0) + (registrations.byRole.boarding_house_owner ?? 0) },
      charts: { monthly: recentRegistrationMonths(registrations, now), permitStatus, submissionStats },
      registrations, recentActivity
    };
  });
  return { ...overview, recentActivity: await auditBarangays(recentActivity) };
}
