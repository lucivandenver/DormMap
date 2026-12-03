import { isRequestTargeted } from './dataRequestTargets.js';
import { Op } from 'sequelize';
import { User } from '../models/userModel.js';
import { BploDataRequest, BploDataSubmission, BploPermitRenewal } from '../models/adminModels.js';
import { BoardingHouse, OwnerInquiry, OwnerPayment, OwnerRoom, OwnerTenant } from '../models/ownerModels.js';
import { TenantApplication } from '../models/tenantModels.js';
import { barangayInventoryOwners, currentOwnerRoomWhere, currentOwnerTenancyWhere,
  inventorySummary, municipalInventory, ownerRoomCounts } from './inventorySummaryService.js';
import { currentAccountTotals, municipalCardCounts, municipalPermitTotals, municipalSubmissionTotals } from './adminOverviewService.js';
import { groupIncome, incomeEntries } from './incomeReport.js';
import { approvedReservations, ownerPaymentCounts } from './ownerIncomeRecords.js';
import { periodStart, reportDay, shiftReportDay } from './reportCalendar.js';

const integer = new Intl.NumberFormat('en-PH');
const peso = new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP' });

const ownerRooms = async ({ userId }) => ownerRoomCounts(await OwnerRoom.findAll({
  where: currentOwnerRoomWhere(userId), attributes: ['status', 'availableSlots'], raw: true
}));
const barangayInventory = async ({ barangay }) => inventorySummary(await barangayInventoryOwners(barangay), { barangay });

function inventoryMetrics(load, tenants) {
  return {
    totalRooms: { label: 'Total rooms', read: async scope => (await load(scope)).totalRooms },
    availableRooms: { label: 'Available rooms', read: async scope => (await load(scope)).availableRooms },
    occupiedRooms: { label: 'Occupied rooms', read: async scope => (await load(scope)).occupiedRooms },
    tenants: { label: 'Active tenants', read: tenants }
  };
}

function ownerCollections(previousMonth) {
  return async ({ userId }) => {
    const [payments, reservations] = await Promise.all([
      OwnerPayment.findAll({ where: { ownerId: userId }, raw: true }),
      approvedReservations(userId)
    ]);
    const today = reportDay();
    const month = (previousMonth ? shiftReportDay(periodStart(today, 'month'), -1) : today).slice(0, 7);
    return groupIncome(incomeEntries(payments, reservations)).get(month) ?? 0;
  };
}

const ownerPayments = async userId => ownerPaymentCounts(await OwnerPayment.findAll({ where: { ownerId: userId }, raw: true }));

const owner = {
  ...inventoryMetrics(ownerRooms, ({ userId }) => OwnerTenant.count({ where: currentOwnerTenancyWhere(userId) })),
  houses: { label: 'Recorded properties and branches', read: ({ userId }) => BoardingHouse.count({ where: { ownerId: userId } }) },
  inquiries: { label: 'Pending inquiries', read: ({ userId }) => OwnerInquiry.count({
    where: { ownerId: userId, status: 'new', isArchived: false }
  }) },
  pendingApplications: { label: 'Pending rental applications', read: ({ userId }) => TenantApplication.count({
    where: { ownerId: userId, status: 'pending_owner' }
  }) },
  pendingPayments: { label: 'Pending rent payments', read: async ({ userId }) => (await ownerPayments(userId)).pendingPayments },
  overduePayments: { label: 'Overdue rent payments', read: async ({ userId }) => (await ownerPayments(userId)).overduePayments },
  monthlyCollections: { label: 'Confirmed rent and reservation collections this month', read: ownerCollections(false), format: peso },
  previousMonthlyCollections: { label: 'Confirmed rent and reservation collections last month', read: ownerCollections(true), format: peso }
};

const barangay = {
  ...inventoryMetrics(barangayInventory, async scope => (await barangayInventory(scope)).tenants),
  houses: { label: 'Boarding houses and branches recorded in your barangay', read: async scope => (await barangayInventory(scope)).houses },
  pendingRenewals: { label: 'Permit renewals awaiting barangay review or revision', read: ({ barangay }) => BploPermitRenewal.count({
    where: { barangay, status: { [Op.in]: ['pending_barangay', 'revision_required'] } }
  }) },
  pendingDataRequests: { label: 'Active BPLO data requests awaiting a barangay submission', read: async ({ barangay }) => {
    const [requests, submissions] = await Promise.all([
      BploDataRequest.findAll({ where: { status: 'active' } }),
      BploDataSubmission.findAll({ where: { barangay }, attributes: ['requestId'], raw: true })
    ]);
    const submitted = new Set(submissions.map(row => row.requestId));
    return requests.filter(request => isRequestTargeted(request, barangay) && !submitted.has(request.id)).length;
  } },
  pendingApplications: { label: 'Owner applications pending barangay review or revision', read: ({ barangay }) => User.count({
    where: { accountType: 'boarding_house_owner', barangay, isArchived: false, applicationStatus: { [Op.in]: ['pending', 'revision_requested'] } }
  }) }
};

const bploInventory = scope => scope?.barangay ? barangayInventory(scope) : municipalInventory();
const accountRoleCount = role => async () => (await currentAccountTotals()).byRole[role] ?? 0;

const bplo = {
  ...Object.fromEntries(Object.entries(inventoryMetrics(bploInventory, async scope => (await bploInventory(scope)).tenants))
    .map(([key, metric]) => [key, { ...metric, byBarangay: true }])),
  houses: { label: 'Recorded boarding houses and branches', byBarangay: true, read: async scope => (await bploInventory(scope)).houses },
  activeHouses: { label: 'Active boarding houses and branches', read: async () => (await municipalInventory()).activeHouses },
  owners: { label: 'Registered owners', read: async () => (await municipalInventory()).registeredOwners },
  accountTotal: { label: 'Registered accounts', read: async () => (await currentAccountTotals()).total },
  tenantAccounts: { label: 'Tenant accounts', read: accountRoleCount('tenant') },
  ownerAccounts: { label: 'Boarding house owner accounts', read: accountRoleCount('boarding_house_owner') },
  officialAccounts: { label: 'Barangay official accounts', read: accountRoleCount('barangay') },
  superAdmins: { label: 'Super admin accounts', read: accountRoleCount('super_admin') },
  bploAdmins: { label: 'BPLO admin accounts', read: accountRoleCount('bplo_admin') },
  clients: { label: 'Tenant and owner accounts on record', read: async () => {
    const { byRole } = await currentAccountTotals();
    return (byRole.tenant ?? 0) + (byRole.boarding_house_owner ?? 0);
  } },
  barangays: { label: 'Barangays with an approved active official', read: () => municipalCardCounts.barangays() },
  pendingApplications: { label: 'Pending owner applications', read: () => municipalCardCounts.pendingOwners() },
  permits: { label: 'Business permits', read: async () => (await municipalPermitTotals()).permits },
  expiredPermits: { label: 'Expired business permits', read: async () => (await municipalPermitTotals()).expiredPermits },
  expiringPermits: { label: 'Business permits expiring in 30 days', read: async () => (await municipalPermitTotals()).expiringPermits },
  pendingRenewals: { label: 'Permit renewal requests pending review', read: () => municipalCardCounts.pendingRenewals() },
  activeRequests: { label: 'Active BPLO data requests', read: () => municipalCardCounts.activeRequests() },
  pendingSubmissions: { label: 'Pending barangay submissions', read: async () => (await municipalSubmissionTotals()).pendingSubmissions },
  approvedSubmissions: { label: 'Approved reports', read: async () => (await municipalSubmissionTotals()).approvedSubmissions },
  approvedReservationsThisMonth: { label: 'Approved reservations this month', read: () => municipalCardCounts.approvedReservationsThisMonth() }
};

const metrics = new Map([['owner', owner], ['barangay', barangay], ['bplo', bplo]]);

export function dormigoMetrics(scope) {
  return metrics.get(scope);
}

export async function answerDormigoMetric(metric, scope, location) {
  const value = await metric.read(scope);
  return `**${metric.label}${location ? ` in Barangay ${location}` : ''}**: ${(metric.format ?? integer).format(value)}.`;
}
