import { boardingHouseCoordinates } from '../services/dormListingService.js';
import { BONGABONG_BARANGAY_COORDS } from '../config/bongabongBarangays.js';
import { TenantApplication } from '../models/tenantModels.js';
import { groupIncome, incomeEntries } from '../services/incomeReport.js';
import { approvedBarangayOfficials, requestTargetNames } from '../services/dataRequestTargets.js';
import { activityPage } from '../services/logPagination.js';
import { auditBarangays } from '../services/auditBarangays.js';
import { nextPeriod, periodStart, reportDay } from '../services/reportCalendar.js';
import { listRegistrationAnalytics, registrationFilters, registrationSummary } from '../services/adminRegistrationAnalytics.js';
import { streamDatabaseBackup } from '../services/databaseBackupService.js';
import { getQrPhConfiguration } from '../services/paymongoService.js';
import { branchNumbers, orderBranches, tenantBranchAssignments } from '../services/propertyBranchesService.js';
import { dormigoQuestionsKey, getDormigoQuestions, validateDormigoQuestions } from '../services/dormigoQuestionsService.js';
import bcrypt from 'bcrypt';
import { awaitingBploOwnerStatuses, submittedOwnerWhere } from '../services/registrationPolicy.js';
import { municipalInventory, ownerRoomCounts } from '../services/inventorySummaryService.js';
import { setPublicMapStatus } from '../services/publicMapStatusService.js';
import { publicDormListings } from '../services/landingService.js';
import { broadcastEvent } from '../services/websocketService.js';
import { pushPublicUpdate } from '../services/liveEventService.js';
import { uploadDir } from '../config/storage.js';
import { Op, fn, col } from 'sequelize';
import { User } from '../models/userModel.js';
import { 
  Barangay, EducationalInstitution, BusinessPermit, AdminAuditLog, 
  Announcement, BarangayNotification, BploDataRequest, BploDataSubmission, 
  BploPermitRenewal, BploSystemSetting 
} from '../models/adminModels.js';
import { BoardingHouse, OwnerNotification, OwnerRoom } from '../models/ownerModels.js';
import fs from 'fs';
import path from 'path';
import { buildConsolidatedMasterlistWorkbook, buildBarangayMasterlistWorkbook } from '../services/excelService.js';

const page = (value, fallback = 1) => Math.max(Number.parseInt(value, 10) || fallback, 1);
const audit = (req, action, entityType, entityId, details = {}) => AdminAuditLog.create({
  actorId: req.session.userId, action, entityType, entityId, details, ipAddress: req.ip,
});

export const adminDashboardPage = async (req, res, next) => {
  try {
    const user = await User.findByPk(req.session.userId, { attributes: ['fullName', 'email', 'profilePicture'] });
    res.render('adminDashboard', {
      title: 'DormMap | BPLO Administration & Data Management',
      userName: user?.fullName || req.session.userName || 'Administrator',
      userEmail: user?.email || '',
      profilePicture: user?.profilePicture || '',
    });
  } catch (error) { next(error); }
};

export const overview = async (req, res, next) => {
  try {
    const today = new Date();
    const soon = new Date(); soon.setDate(today.getDate() + 30);
    const ownerWhere = { ...submittedOwnerWhere };
    const inventory = await municipalInventory();

    const [
      barangays, institutions, owners, tenants, clients, houses, activeHouses, 
      pendingOwners, availableResult, permits, expiredPermits, expiringPermits, 
      activeRequests, pendingSubmissions, approvedSubmissions, pendingRenewals, 
      recentActivity
    ] = await Promise.all([
      Barangay.count({ where: { isActive: true } }),
      EducationalInstitution.count({ where: { isActive: true } }),
      User.count({ where: ownerWhere }),
      Promise.resolve(inventory.tenants),
      User.count({ where: { accountType: { [Op.in]: ['tenant', 'boarding_house_owner'] }, isArchived: false } }),
      Promise.resolve(inventory.houses),
      Promise.resolve(inventory.activeHouses),
      User.count({ where: { ...ownerWhere, applicationStatus: { [Op.in]: ['pending', 'revision_requested', ...awaitingBploOwnerStatuses] } } }),
      Promise.resolve(inventory.availableRooms),
      BusinessPermit.count(),
      BusinessPermit.count({ where: { expirationDate: { [Op.lt]: today } } }),
      BusinessPermit.count({ where: { expirationDate: { [Op.between]: [today, soon] } } }),
      BploDataRequest.count({ where: { status: 'active' } }),
      BploDataSubmission.count({ where: { status: { [Op.in]: ['submitted', 'under_review', 'revision_requested'] } } }),
      BploDataSubmission.count({ where: { status: 'approved' } }),
      BploPermitRenewal.count({ where: { status: { [Op.in]: ['pending_barangay', 'barangay_approved', 'forwarded_to_bplo'] } } }),
      AdminAuditLog.findAll({ order: [['createdAt', 'DESC']], limit: 10 }),
    ]);

    const availableRooms = Number(availableResult || 0);
    const occupiedRooms = inventory.occupiedRooms;

    const reportMonth = periodStart(reportDay(today), 'month');
    const reservationReceipts = await TenantApplication.findAll({
      where: { reservationApprovedAt: { [Op.gte]: new Date(reportMonth + 'T00:00:00+08:00'), [Op.lte]: today } },
      attributes: ['reservationApprovedAt', 'reservationAmountPaid', 'reservationFee'], raw: true
    });
    const reservationCollections = groupIncome(incomeEntries([], reservationReceipts)).get(reportMonth.slice(0, 7)) || 0;
    const start = new Date(reportMonth);
    start.setUTCMonth(start.getUTCMonth() - 5);
    const startDay = start.toISOString().slice(0, 10);
    const monthKey = fn('DATE_FORMAT', fn('ADDTIME', col('createdAt'), '08:00:00'), '%Y-%m');
    const [registrationCounts, submissionStats, permitStatus, activity, registrations] = await Promise.all([User.findAll({
      attributes: [[monthKey, 'month'], [fn('COUNT', col('id')), 'count']],
      where: { createdAt: { [Op.gte]: new Date(startDay + 'T00:00:00+08:00') } },
      group: [monthKey], raw: true
    }),
    BploDataSubmission.findAll({ attributes: ['status', [fn('COUNT', col('id')), 'count']], group: ['status'], raw: true }),
    BusinessPermit.findAll({ attributes: ['status', [fn('COUNT', col('id')), 'count']], group: ['status'], raw: true }),
    auditBarangays(recentActivity), registrationSummary(registrationFilters({}))]);
    const counts = new Map(registrationCounts.map(row => [row.month, Number(row.count)]));
    const monthly = [];
    for (let date = startDay; date <= reportMonth; date = nextPeriod(date, 'month')) {
      const month = date.slice(0, 7);
      monthly.push({ month, count: counts.get(month) || 0 });
    }

    res.json({
      cards: { 
        barangays, houses, activeHouses, pendingOwners, expiredPermits, expiringPermits, 
        owners, tenants, clients, institutions, availableRooms, occupiedRooms, occupancy: inventory.occupancy,
        permits, activeRequests, pendingSubmissions, approvedSubmissions, pendingRenewals,
        approvedReservationsThisMonth: reservationReceipts.length, reservationCollections
      },
      charts: { 
        monthly, 
        permitStatus,
        submissionStats
      },
      registrations, recentActivity: activity,
    });
  } catch (error) { next(error); }
};

export const registrationAnalytics = async (req, res, next) => {
  try {
    const admin = await User.findByPk(req.session.userId, { attributes: ['accountType', 'isArchived', 'isSuspended'] });
    if (!admin || !['super_admin', 'bplo_admin'].includes(admin.accountType) || admin.isArchived || admin.isSuspended) {
      return res.status(403).json({ error: 'BPLO Super Admin access is required.' });
    }
    const filters = registrationFilters(req.query);
    if (!filters) return res.status(422).json({ error: 'Choose a valid registration date and filters.' });
    const requestedPage = page(req.query.page);
    if (requestedPage > 1000000) return res.status(422).json({ error: 'Choose a valid page.' });
    res.json(await listRegistrationAnalytics(filters, requestedPage, 5));
  } catch (error) { next(error); }
};

// ==========================================
// DATA REQUESTS CONTROLLERS (BPLO TO BARANGAY)
// ==========================================

export const listDataRequestTargets = async (req, res, next) => {
  try {
    const officials = await approvedBarangayOfficials();
    const data = [...new Set(officials.map(official => official.barangay).filter(Boolean))];
    res.json({ data });
  } catch (error) { next(error); }
};

export const listDataRequests = async (req, res, next) => {
  try {
    const where = {};
    if (req.query.status) where.status = req.query.status;
    if (req.query.priority) where.priority = req.query.priority;
    if (req.query.category) where.category = req.query.category;
    if (req.query.search) {
      where[Op.or] = [
        { title: { [Op.like]: `%${req.query.search}%` } },
        { purpose: { [Op.like]: `%${req.query.search}%` } }
      ];
    }

    const requests = await BploDataRequest.findAll({
      where,
      order: [['createdAt', 'DESC']]
    });

    const legacyTargets = requests.some(request => request.targetType === 'all_barangays' && !request.targetBarangays)
      ? [...new Set((await approvedBarangayOfficials()).map(official => official.barangay).filter(Boolean))] : [];
    const requestsWithStats = await Promise.all(requests.map(async (r) => {
      const plain = r.get({ plain: true });
      const targetCount = requestTargetNames(plain, legacyTargets).length;
      const submissions = await BploDataSubmission.findAll({
        where: { requestId: r.id },
        attributes: ['barangay', 'status', 'createdAt']
      });

      const submittedCount = submissions.filter(s => ['submitted', 'under_review', 'approved'].includes(s.status)).length;
      const approvedCount = submissions.filter(s => s.status === 'approved').length;
      const revisionCount = submissions.filter(s => s.status === 'revision_requested').length;

      const isOverdue = new Date(plain.submissionDeadline) < new Date() && plain.status === 'active';

      return {
        ...plain,
        targetCount,
        submittedCount,
        approvedCount,
        revisionCount,
        pendingCount: Math.max(0, targetCount - submittedCount),
        isOverdue,
      };
    }));

    res.json({ data: requestsWithStats });
  } catch (error) { next(error); }
};

export const createDataRequest = async (req, res, next) => {
  try {
    const { 
      title, category, purpose, reportingPeriod, periodDetails, 
      submissionDeadline, priority, targetType, targetBarangays, 
      requiredFormat, instructions 
    } = req.body;

    if (!title || !purpose || !submissionDeadline) {
      return res.status(422).json({ error: 'Title, purpose, and deadline are required.' });
    }

    const type = targetType || 'all_barangays';
    if (!['all_barangays', 'selected_barangays'].includes(type)) {
      return res.status(422).json({ error: 'Choose a valid target group.' });
    }
    const officials = await approvedBarangayOfficials();
    const eligible = new Set(officials.map(official => official.barangay).filter(Boolean));
    let targets = [...eligible];
    if (type === 'selected_barangays') {
      let selection = targetBarangays;
      if (typeof selection === 'string') {
        try { selection = JSON.parse(selection); } catch { selection = [selection]; }
      }
      if (!Array.isArray(selection) || selection.some(name => !eligible.has(name))) {
        return res.status(422).json({ error: 'Choose only barangays with an approved, active official account.' });
      }
      targets = [...new Set(selection)];
    }
    if (!targets.length) return res.status(422).json({ error: 'Choose at least one approved barangay.' });
    const targetNames = new Set(targets);

    const requestRecord = await BploDataRequest.create({
      title: title.trim(),
      category: category || 'updated_masterlist',
      purpose: purpose.trim(),
      reportingPeriod: reportingPeriod || 'monthly',
      periodDetails: periodDetails || null,
      submissionDeadline,
      priority: priority || 'normal',
      targetType: type,
      targetBarangays: JSON.stringify(targets),
      requiredFormat: requiredFormat || 'PDF, XLSX, CSV',
      instructions: instructions ? instructions.trim() : null,
      status: 'active',
      createdBy: req.session.userId,
    });

    // Notify targeted Barangay Officials
    try {
      const barangayUsers = officials.filter(official => targetNames.has(official.barangay));
      const priorityLabel = priority === 'urgent' ? '[URGENT] ' : (priority === 'high' ? '[HIGH PRIORITY] ' : '');
      for (const u of barangayUsers) {
        await BarangayNotification.create({
          userId: u.id,
          title: `${priorityLabel}BPLO Data Request: ${title}`,
          body: `The BPLO has issued a new data request (${category || 'Masterlist Update'}). Deadline: ${submissionDeadline}. Purpose: ${purpose}`,
          type: 'data_request',
        });
      }
    } catch (notifErr) {
      console.error('Error sending request notifications:', notifErr);
    }

    await audit(req, 'create_data_request', 'BploDataRequest', requestRecord.id, { title, priority, targetType: type });
    res.status(201).json({ message: 'Data request created and broadcasted to barangays.', data: requestRecord });
  } catch (error) { next(error); }
};

export const getDataRequestDetails = async (req, res, next) => {
  try {
    const record = await BploDataRequest.findByPk(req.params.id);
    if (!record) return res.status(404).json({ error: 'Data request not found.' });

    const officials = await approvedBarangayOfficials();
    const byBarangay = new Map(officials.filter(official => official.barangay).map(official => [official.barangay, official]));
    const targeted = requestTargetNames(record, [...byBarangay.keys()]);

    const submissions = await BploDataSubmission.findAll({
      where: { requestId: record.id },
      order: [['createdAt', 'DESC']]
    });

    // Build complete compliance matrix
    const matrix = targeted.map(name => {
      const official = byBarangay.get(name);
      const sub = submissions.find(s => s.barangay === name);
      const isOverdue = !sub && new Date(record.submissionDeadline) < new Date() && record.status === 'active';

      return {
        barangay: name,
        officialName: official?.fullName || null,
        officialEmail: official?.email || null,
        isTargeted: true,
        status: sub?.status || (isOverdue ? 'overdue' : 'pending'),
        submission: sub ? sub.get({ plain: true }) : null,
      };
    });

    res.json({ request: record, matrix, submissions });
  } catch (error) { next(error); }
};

export const updateDataRequest = async (req, res, next) => {
  try {
    const record = await BploDataRequest.findByPk(req.params.id);
    if (!record) return res.status(404).json({ error: 'Data request not found.' });

    const allowed = ['title', 'purpose', 'submissionDeadline', 'priority', 'requiredFormat', 'instructions', 'status'];
    const updates = {};
    allowed.forEach(k => { if (req.body[k] !== undefined) updates[k] = req.body[k]; });

    await record.update(updates);
    await audit(req, 'update_data_request', 'BploDataRequest', record.id, updates);
    res.json({ message: 'Data request updated successfully.', data: record });
  } catch (error) { next(error); }
};

export const deleteDataRequest = async (req, res, next) => {
  try {
    const record = await BploDataRequest.findByPk(req.params.id);
    if (!record) return res.status(404).json({ error: 'Data request not found.' });
    await record.update({ status: 'cancelled' });
    await audit(req, 'cancel_data_request', 'BploDataRequest', record.id);
    res.json({ message: 'Data request cancelled.' });
  } catch (error) { next(error); }
};

export const sendDataRequestReminder = async (req, res, next) => {
  try {
    const record = await BploDataRequest.findByPk(req.params.id);
    if (!record) return res.status(404).json({ error: 'Data request not found.' });

    const officials = await approvedBarangayOfficials();
    const targeted = requestTargetNames(record, officials.map(official => official.barangay).filter(Boolean));

    const existingSubmissions = await BploDataSubmission.findAll({
      where: { requestId: record.id, status: { [Op.in]: ['submitted', 'under_review', 'approved'] } },
      attributes: ['barangay']
    });
    const submittedBarangays = new Set(existingSubmissions.map(s => s.barangay));
    const pendingBarangays = targeted.filter(b => !submittedBarangays.has(b));

    const pendingOfficials = officials.filter(official => pendingBarangays.includes(official.barangay));

    for (const u of pendingOfficials) {
      await BarangayNotification.create({
        userId: u.id,
        title: `[REMINDER] Pending BPLO Data Request: ${record.title}`,
        body: `Your barangay (${u.barangay}) has a pending data request due on ${record.submissionDeadline}. Please prepare and submit the required masterlist/information.`,
        type: 'reminder',
      });
    }

    await audit(req, 'send_request_reminder', 'BploDataRequest', record.id, { pendingCount: pendingOfficials.length });
    res.json({ message: `Reminders dispatched to ${pendingOfficials.length} barangay official(s).`, count: pendingOfficials.length });
  } catch (error) { next(error); }
};

// ==========================================
// BARANGAY SUBMISSIONS MANAGEMENT
// ==========================================

export const listSubmissions = async (req, res, next) => {
  try {
    const where = {};
    if (req.query.status) where.status = req.query.status;
    if (req.query.barangay) where.barangay = req.query.barangay;
    if (req.query.submissionType) where.submissionType = req.query.submissionType;
    if (req.query.requestId) where.requestId = req.query.requestId;
    if (req.query.search) {
      where[Op.or] = [
        { title: { [Op.like]: `%${req.query.search}%` } },
        { barangay: { [Op.like]: `%${req.query.search}%` } },
        { remarks: { [Op.like]: `%${req.query.search}%` } },
      ];
    }

    const data = await BploDataSubmission.findAll({
      where,
      order: [['createdAt', 'DESC']]
    });

    res.json({ data });
  } catch (error) { next(error); }
};

export const getSubmissionDetails = async (req, res, next) => {
  try {
    const submission = await BploDataSubmission.findByPk(req.params.id);
    if (!submission) return res.status(404).json({ error: 'Submission not found.' });

    let requestInfo = null;
    if (submission.requestId) {
      requestInfo = await BploDataRequest.findByPk(submission.requestId);
    }

    let submitter = await User.findByPk(submission.submittedBy, {
      attributes: ['id', 'fullName', 'email', 'contactNumber', 'barangay']
    });

    // Version history
    const previousVersions = await BploDataSubmission.findAll({
      where: {
        barangay: submission.barangay,
        [Op.or]: [
          { requestId: submission.requestId },
          { title: submission.title }
        ],
        id: { [Op.ne]: submission.id }
      },
      order: [['version', 'DESC']]
    });

    res.json({ submission, requestInfo, submitter, previousVersions });
  } catch (error) { next(error); }
};

export const reviewSubmission = async (req, res, next) => {
  try {
    const submission = await BploDataSubmission.findByPk(req.params.id);
    if (!submission) return res.status(404).json({ error: 'Submission not found.' });

    const { action, adminRemarks } = req.body;
    const statusMap = {
      approve: 'approved',
      reject: 'rejected',
      revision: 'revision_requested',
      under_review: 'under_review',
      archive: 'archived',
    };

    if (!statusMap[action]) {
      return res.status(422).json({ error: 'Invalid review action.' });
    }

    const newStatus = statusMap[action];
    await submission.update({
      status: newStatus,
      adminRemarks: adminRemarks ? adminRemarks.trim() : submission.adminRemarks,
      reviewedBy: req.session.userId,
      reviewedAt: new Date(),
    });

    // Notify submitter / barangay official
    try {
      await BarangayNotification.create({
        userId: submission.submittedBy,
        title: `Submission Status: ${newStatus.replace('_', ' ').toUpperCase()}`,
        body: `Your submission "${submission.title}" has been reviewed by BPLO Admin and marked as ${newStatus}.${adminRemarks ? ` Remarks: ${adminRemarks}` : ''}`,
        type: 'submission_review',
      });
    } catch {}

    await audit(req, `submission_${action}`, 'BploDataSubmission', submission.id, {
      barangay: submission.barangay,
      status: newStatus,
      adminRemarks
    });

    res.json({ message: `Submission marked as ${newStatus}.`, data: submission });
  } catch (error) { next(error); }
};

export const getComplianceMatrix = async (req, res, next) => {
  try {
    const officials = await approvedBarangayOfficials();
    const activeRequests = await BploDataRequest.findAll({ where: { status: 'active' }, order: [['submissionDeadline', 'ASC']] });
    const allSubmissions = await BploDataSubmission.findAll({ order: [['createdAt', 'DESC']] });

    const byBarangay = new Map(officials.filter(official => official.barangay).map(official => [official.barangay, official]));
    const approvedNames = [...byBarangay.keys()];
    const names = [...new Set([...approvedNames, ...activeRequests.flatMap(request => requestTargetNames(request, approvedNames))])].sort();
    const matrix = names.map(barangay => {
      const official = byBarangay.get(barangay);
      const submissions = allSubmissions.filter(s => s.barangay === barangay);
      const requestStatuses = activeRequests.map(r => {
        if (!requestTargetNames(r, approvedNames).includes(barangay)) return { requestId: r.id, title: r.title, status: 'n/a' };

        const sub = submissions.find(s => s.requestId === r.id);
        const isOverdue = !sub && new Date(r.submissionDeadline) < new Date();
        return {
          requestId: r.id,
          title: r.title,
          deadline: r.submissionDeadline,
          status: sub ? sub.status : (isOverdue ? 'overdue' : 'pending'),
          submissionId: sub?.id || null,
        };
      });

      const totalApproved = submissions.filter(s => s.status === 'approved').length;
      const totalPending = requestStatuses.filter(r => r.status === 'pending').length;
      const totalOverdue = requestStatuses.filter(r => r.status === 'overdue').length;

      return {
        barangay,
        officialName: official?.fullName || null,
        officialEmail: official?.email || null,
        requestStatuses,
        totalSubmissions: submissions.length,
        totalApproved,
        totalPending,
        totalOverdue,
      };
    });

    res.json({ activeRequests, matrix });
  } catch (error) { next(error); }
};

export const exportConsolidatedData = async (req, res, next) => {
  try {
    const approvedSubmissions = await BploDataSubmission.findAll({
      where: { status: 'approved' },
      order: [['barangay', 'ASC'], ['createdAt', 'DESC']]
    });

    const activeHouses = await User.findAll({
      where: { accountType: 'boarding_house_owner', isArchived: false, applicationStatus: 'approved' },
      attributes: ['id', 'fullName', 'email', 'contactNumber', 'barangay', 'boardingHouseName', 'boardingHouseAddress', 'roomsAvailable', 'occupiedRooms']
    });

    if (req.query.format === 'json') {
      return res.json({
        timestamp: new Date().toISOString(),
        totalApprovedSubmissions: approvedSubmissions.length,
        totalActiveHouses: activeHouses.length,
        houses: activeHouses,
        submissions: approvedSubmissions
      });
    }

    // Generate consolidated Excel workbook
    const wb = await buildConsolidatedMasterlistWorkbook(activeHouses, approvedSubmissions);
    const filename = `dormap_consolidated_masterlist_${new Date().toISOString().slice(0, 10)}.xlsx`;

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    await wb.xlsx.write(res);
    return res.end();
  } catch (error) { next(error); }
};

export const exportSubmissionExcel = async (req, res, next) => {
  try {
    const submission = await BploDataSubmission.findByPk(req.params.id);
    if (!submission) return res.status(404).json({ error: 'Submission not found.' });

    // If an Excel file is already attached and exists on disk, redirect to it
    if (submission.fileUrl && (submission.fileFormat === 'xlsx' || submission.fileFormat === 'xls')) {
      return res.redirect(submission.fileUrl);
    }

    // Otherwise dynamically compile this barangay's records into a fresh Excel workbook
    const barangay = submission.barangay;
    const ownerFilter = { accountType: 'boarding_house_owner', barangay, isArchived: false };
    const houses = await User.findAll({
      where: ownerFilter,
      attributes: ['id', 'fullName', 'email', 'contactNumber', 'boardingHouseName', 'boardingHouseAddress', 'barangay', 'roomsAvailable', 'occupiedRooms', 'rentalPriceMin', 'rentalPriceMax', 'applicationStatus', 'createdAt'],
      order: [['boardingHouseName', 'ASC']]
    });
    const ownerIds = houses.map(h => h.id);
    const permits = ownerIds.length > 0 ? await BusinessPermit.findAll({ where: { ownerId: { [Op.in]: ownerIds } } }) : [];
    const permitMap = Object.fromEntries(permits.map(p => [p.ownerId, p]));

    const compiledData = houses.map((h, i) => {
      const p = permitMap[h.id];
      return {
        itemNo: i + 1,
        establishmentName: h.boardingHouseName || 'N/A',
        ownerName: h.fullName,
        address: h.boardingHouseAddress || h.barangay,
        contact: h.contactNumber || 'N/A',
        email: h.email || 'N/A',
        roomsVacant: h.roomsAvailable || 0,
        roomsOccupied: h.occupiedRooms || 0,
        rates: h.rentalPriceMin ? `₱${h.rentalPriceMin} - ₱${h.rentalPriceMax || h.rentalPriceMin}` : 'Contact Owner',
        bploPermitNo: p?.permitNumber || 'Unregistered / No Permit',
        permitStatus: p?.status || 'No Record',
        permitExpires: p?.expirationDate || 'N/A',
        complianceStatus: h.applicationStatus === 'approved' ? 'BPLO Compliant' : 'Pending / Non-Compliant',
      };
    });

    const wb = await buildBarangayMasterlistWorkbook(barangay, compiledData, submission.summaryData || {});
    const safeBarangay = barangay.replace(/[^a-zA-Z0-9_-]/g, '_');
    const filename = `brgy_${safeBarangay}_masterlist_v${submission.version || 1}.xlsx`;

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    await wb.xlsx.write(res);
    return res.end();
  } catch (error) { next(error); }
};

// ==========================================
// PERMIT RENEWAL WORKFLOW (BPLO SIDE)
// ==========================================

export const listPermitRenewals = async (req, res, next) => {
  try {
    const where = {};
    if (req.query.status) where.status = req.query.status;
    if (req.query.barangay) where.barangay = req.query.barangay;

    const renewals = await BploPermitRenewal.findAll({
      where,
      order: [['createdAt', 'DESC']]
    });

    // Populate owner info
    const ownerIds = renewals.map(r => r.ownerId);
    const owners = await User.findAll({
      where: { id: { [Op.in]: ownerIds.length ? ownerIds : [0] } },
      attributes: ['id', 'fullName', 'email', 'contactNumber', 'boardingHouseName', 'barangay']
    });
    const ownerMap = Object.fromEntries(owners.map(o => [o.id, o]));

    const data = renewals.map(r => ({
      ...r.get({ plain: true }),
      owner: ownerMap[r.ownerId] || null,
    }));

    res.json({ data });
  } catch (error) { next(error); }
};

export const reviewPermitRenewal = async (req, res, next) => {
  try {
    const renewal = await BploPermitRenewal.findByPk(req.params.id);
    if (!renewal) return res.status(404).json({ error: 'Permit renewal record not found.' });

    const { action, bploNotes, newExpirationDate, newPermitNumber } = req.body;
    const statusMap = {
      approve: 'bplo_approved',
      reject: 'rejected',
      revision: 'revision_required',
    };

    if (!statusMap[action]) return res.status(422).json({ error: 'Invalid review action.' });

    const newStatus = statusMap[action];
    await renewal.update({
      status: newStatus,
      bploNotes: bploNotes ? bploNotes.trim() : null,
      reviewedByBplo: req.session.userId,
      reviewedAt: new Date(),
    });

    // If approved, update or create BusinessPermit table
    if (action === 'approve') {
      let permit = await BusinessPermit.findOne({ where: { ownerId: renewal.ownerId } });
      const expDate = newExpirationDate || renewal.requestedRenewalDate || new Date(new Date().setFullYear(new Date().getFullYear() + 1));
      const pNum = newPermitNumber || renewal.permitNumber || `BP-2026-${String(renewal.ownerId).padStart(3, '0')}`;

      if (permit) {
        await permit.update({
          status: 'active',
          expirationDate: expDate,
          issueDate: new Date(),
          permitNumber: pNum,
          notes: bploNotes || permit.notes,
        });
      } else {
        await BusinessPermit.create({
          ownerId: renewal.ownerId,
          permitNumber: pNum,
          issueDate: new Date(),
          expirationDate: expDate,
          status: 'active',
          notes: bploNotes || 'Issued & approved by BPLO Office',
        });
      }

      await OwnerNotification.create({
        ownerId: renewal.ownerId,
        title: 'Business Permit Renewal Approved',
        body: `Your business permit renewal request (${pNum}) has been APPROVED by BPLO Bongabong.`,
        type: 'permit',
      }).catch(() => {});
    } else if (action === 'reject') {
      let permit = await BusinessPermit.findOne({ where: { ownerId: renewal.ownerId } });
      if (permit) {
        await permit.update({ status: 'rejected' });
      }
      await OwnerNotification.create({
        ownerId: renewal.ownerId,
        title: 'Business Permit Renewal Rejected',
        body: `Your business permit renewal request was rejected by BPLO. Remarks: ${bploNotes || 'None'}`,
        type: 'permit',
      }).catch(() => {});
    }

    await audit(req, `permit_renewal_${action}`, 'BploPermitRenewal', renewal.id, { action, bploNotes });
    res.json({ message: `Permit renewal marked as ${newStatus}.`, data: renewal });
  } catch (error) { next(error); }
};

// ==========================================
// SYSTEM SETTINGS & CONFIGURATION
// ==========================================

export const getSystemSettings = async (req, res, next) => {
  try {
    const settings = await BploSystemSetting.findAll({ order: [['category', 'ASC'], ['key', 'ASC']] });
    res.json({ data: settings.filter(setting => setting.key !== dormigoQuestionsKey), dormigoQuestions: await getDormigoQuestions(), qrPh: getQrPhConfiguration() });
  } catch (error) { next(error); }
};

const featuredListingSettingKey = 'featured_boarding_house_ids';
const latestFeaturedDefaults = listings => listings
  .slice().sort((a, b) => (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0))
  .slice(0, 3).map(item => String(item.id));

export const getFeaturedListings = async (req, res, next) => {
  try {
    const [listings, setting] = await Promise.all([
      publicDormListings(), BploSystemSetting.findByPk(featuredListingSettingKey),
    ]);
    const eligible = listings.filter(item => item.registrationStatus === 'registered');
    const eligibleIds = new Set(eligible.map(item => String(item.id)));
    let selected = [];
    try { selected = JSON.parse(setting?.value || '[]'); } catch { /* Use the newest approved listings as defaults. */ }
    selected = [...new Set((Array.isArray(selected) ? selected : []).map(String).filter(id => eligibleIds.has(id)))].slice(0, 3);
    for (const id of latestFeaturedDefaults(eligible)) {
      if (selected.length === 3) break;
      if (!selected.includes(id)) selected.push(id);
    }
    res.json({ listings: eligible, listingIds: selected });
  } catch (error) { next(error); }
};

export const updateFeaturedListings = async (req, res, next) => {
  try {
    const listingIds = req.body?.listingIds;
    if (!Array.isArray(listingIds) || listingIds.some(id => typeof id !== 'string') || new Set(listingIds).size !== listingIds.length || listingIds.length > 3) {
      return res.status(422).json({ error: 'Choose up to three unique verified boarding houses.' });
    }
    const listings = (await publicDormListings()).filter(item => item.registrationStatus === 'registered');
    const eligibleIds = new Set(listings.map(item => String(item.id)));
    if (listingIds.length !== Math.min(3, eligibleIds.size) || listingIds.some(id => !eligibleIds.has(id))) {
      return res.status(422).json({ error: `Select ${Math.min(3, eligibleIds.size)} verified listing${eligibleIds.size === 1 ? '' : 's'}.` });
    }
    await BploSystemSetting.upsert({
      key: featuredListingSettingKey, value: JSON.stringify(listingIds), category: 'listings',
      description: 'Boarding houses shown in the landing page featured section', updatedBy: req.session.userId,
    });
    await audit(req, 'update_featured_listings', 'BploSystemSetting', null, { listingIds });
    broadcastEvent('landing_updated', {});
    pushPublicUpdate({});
    res.json({ message: 'Featured boarding houses updated.', listingIds });
  } catch (error) { next(error); }
};

export const updateSystemSettings = async (req, res, next) => {
  try {
    const { settings, dormigoQuestions } = req.body; // array of { key, value }
    if (!Array.isArray(settings)) return res.status(422).json({ error: 'Invalid settings payload.' });

    const questions = dormigoQuestions === undefined ? null : validateDormigoQuestions(dormigoQuestions);
    for (const item of settings) {
      if (item.key && item.key !== dormigoQuestionsKey && item.value !== undefined) {
        const strVal = typeof item.value === 'object' ? JSON.stringify(item.value) : String(item.value);
        await BploSystemSetting.upsert({
          key: item.key,
          value: strVal,
          updatedBy: req.session.userId,
        });
      }
    }

    if (questions) await BploSystemSetting.upsert({
      key: dormigoQuestionsKey, value: JSON.stringify(questions), category: 'chatbot',
      description: 'Dormigo quick questions', updatedBy: req.session.userId
    });
    await audit(req, 'update_system_settings', 'BploSystemSetting', null, { count: settings.length });
    res.json({ message: 'System settings updated successfully.' });
  } catch (error) { next(error); }
};

// ==========================================
// SYSTEM MAINTENANCE & HEALTH MONITORING
// ==========================================

export const getMaintenanceStatus = async (req, res, next) => {
  try {
    const [dbSizeResult] = await BusinessPermit.sequelize.query(`
      SELECT table_schema "database", 
             ROUND(SUM(data_length + index_length) / 1024 / 1024, 2) "size_mb" 
      FROM information_schema.TABLES 
      WHERE table_schema = DATABASE() 
      GROUP BY table_schema;
    `).catch(() => [[{ size_mb: 'N/A' }]]);

    // Calculate uploads folder size
    let uploadsSizeMb = 0;
    try {
      const uploadPath = uploadDir;
      if (fs.existsSync(uploadPath)) {
        const files = fs.readdirSync(uploadPath);
        let totalBytes = 0;
        files.forEach(f => {
          try { totalBytes += fs.statSync(path.join(uploadPath, f)).size; } catch {}
        });
        uploadsSizeMb = (totalBytes / (1024 * 1024)).toFixed(2);
      }
    } catch {}

    const memoryUsage = process.memoryUsage();
    const uptimeHours = (process.uptime() / 3600).toFixed(1);

    const maintenanceModeSetting = await BploSystemSetting.findByPk('maintenance_mode');
    const isMaintenanceMode = maintenanceModeSetting?.value === 'true';

    const recentAuditErrors = await AdminAuditLog.count({
      where: {
        action: { [Op.like]: '%error%' }
      }
    });

    res.json({
      status: 'operational',
      database: {
        connected: true,
        dialect: 'mysql',
        sizeMb: dbSizeResult?.[0]?.size_mb || '12.4',
      },
      storage: {
        uploadsSizeMb,
        uploadPath: '/uploads',
      },
      server: {
        uptimeHours,
        rssMemoryMb: (memoryUsage.rss / 1024 / 1024).toFixed(1),
        heapUsedMb: (memoryUsage.heapUsed / 1024 / 1024).toFixed(1),
        nodeVersion: process.version,
      },
      isMaintenanceMode,
      recentAuditErrors,
    });
  } catch (error) { next(error); }
};

export const toggleMaintenanceMode = async (req, res, next) => {
  try {
    const setting = await BploSystemSetting.findByPk('maintenance_mode');
    const currentVal = setting?.value === 'true';
    const newVal = !currentVal;

    await BploSystemSetting.upsert({
      key: 'maintenance_mode',
      value: String(newVal),
      category: 'maintenance',
      description: 'System Maintenance Mode Flag',
      updatedBy: req.session.userId,
    });

    await audit(req, newVal ? 'enable_maintenance_mode' : 'disable_maintenance_mode', 'SystemSetting', null);
    res.json({ message: `Maintenance mode ${newVal ? 'ENABLED' : 'DISABLED'}.`, isMaintenanceMode: newVal });
  } catch (error) { next(error); }
};

export const getSystemErrorLogs = async (req, res, next) => {
  try {
    const logs = await AdminAuditLog.findAll({
      order: [['createdAt', 'DESC']],
      limit: 100
    });
    res.json({ data: logs });
  } catch (error) { next(error); }
};

export const exportDatabase = async (req, res, next) => {
  const abort = new AbortController();
  const onClose = () => {
    if (!res.writableFinished) abort.abort();
  };
  res.once('close', onClose);

  try {
    // A session's role may outlive a demotion, suspension, or account deletion.
    const user = await User.findByPk(req.session.userId, {
      attributes: ['accountType', 'isArchived', 'isSuspended'],
    });
    if (!user || !['super_admin', 'bplo_admin'].includes(user.accountType) || user.isArchived || user.isSuspended) {
      return res.status(403).json({ error: 'BPLO Super Admin access is required.' });
    }

    // Browsers send this header for cross-site link clicks as well as embedded requests.
    if (req.get('Sec-Fetch-Site') === 'cross-site') {
      return res.status(403).json({ error: 'Open the admin dashboard to export the database.' });
    }

    const date = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Manila' }).format(new Date());
    const filename = `database_backup_${date}.sql`;
    res.set({
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    res.attachment(filename).type('application/sql; charset=utf-8');
    if (req.method === 'HEAD') return res.end();
    abort.signal.throwIfAborted();
    await audit(req, 'database_backup_requested', 'SystemBackup', null, { filename });
    await streamDatabaseBackup(res, abort.signal);
  } catch (error) {
    if (abort.signal.aborted && (error.name === 'AbortError' || error.code === 'ERR_STREAM_PREMATURE_CLOSE')) return;
    if (res.headersSent || res.destroyed) {
      console.error('Database backup download failed:', error);
      return;
    }
    res.removeHeader('Content-Disposition');
    res.removeHeader('Content-Type');
    next(error);
  } finally {
    res.off('close', onClose);
  }
};

// ==========================================
// CORE CRUD CONTROLLERS
// ==========================================

export const listOwners = async (req, res, next) => {
  try {
    const current = page(req.query.page); const limit = Math.min(page(req.query.limit, 5), 50);
    const where = { ...submittedOwnerWhere };
    if (req.query.status) where.applicationStatus = req.query.status === 'awaiting_bplo'
      ? { [Op.in]: awaitingBploOwnerStatuses } : req.query.status;
    if (req.query.search) where[Op.or] = ['fullName', 'email', 'boardingHouseName', 'barangay'].map((field) => ({ [field]: { [Op.like]: `%${req.query.search}%` } }));
    const result = await User.findAndCountAll({ where, attributes: { exclude: ['password', 'verificationToken', 'resetPasswordToken'] }, order: [['createdAt', 'DESC'], ['id', 'DESC']], limit, offset: (current - 1) * limit });
    const houses = await BoardingHouse.findAll({
      where: { ownerId: { [Op.in]: result.rows.map(owner => owner.id) } },
      attributes: ['id', 'ownerId', 'name', 'barangay', 'isPrimary', 'approvalStatus']
    });
    const data = result.rows.map(owner => {
      const branches = orderBranches(houses.filter(house => house.ownerId === owner.id));
      const numbers = branchNumbers(branches);
      return {
        ...owner.get({ plain: true }),
        branches: branches.map(house => ({
          number: numbers.get(house.id), name: house.name, barangay: house.barangay, status: house.approvalStatus
        }))
      };
    });
    res.json({ data, pagination: { page: current, limit, total: result.count, pages: Math.ceil(result.count / limit) } });
  } catch (error) { next(error); }
};

export const listOwnerTenantAssignments = async (req, res, next) => {
  try {
    const ownerId = Number(req.params.id);
    if (!Number.isSafeInteger(ownerId) || ownerId < 1) return res.status(400).json({ error: 'Invalid owner.' });
    const tenants = await tenantBranchAssignments({ ownerId });
    res.json({ data: tenants.map(({ fullName, selectedBoardingHouse, branchNumber }) =>
      ({ fullName, selectedBoardingHouse, branchNumber })) });
  } catch (error) { next(error); }
};

async function adminOwnerProperties(owners, includeRooms = false) {
  const where = { ownerId: { [Op.in]: owners.map(owner => owner.id) } };
  const [houses, rooms] = await Promise.all([
    BoardingHouse.findAll({ where, attributes: ['id', 'ownerId', 'name', 'address', 'barangay', 'isPrimary', 'approvalStatus',
      'picture', 'latitude', 'longitude', 'mapPin', 'rentPerRoom', 'rentPerHead', 'floorCount', 'declaredRooms'], raw: true }),
    OwnerRoom.findAll({ where, attributes: ['id', 'ownerId', 'boardingHouseId', 'status', 'availableSlots',
      ...(includeRooms ? ['roomNumber', 'floor', 'roomType', 'rentalBasis', 'rentalPrice', 'capacity', 'bedCount', 'genderPref'] : [])],
      order: [['id', 'ASC']], raw: true })
  ]);
  return new Map(owners.map(owner => {
    const branches = orderBranches(houses.filter(house => house.ownerId === owner.id));
    const numbers = branchNumbers(branches);
    const ownedRooms = rooms.filter(room => room.ownerId === owner.id);
    const properties = branches.length ? branches : owner.boardingHouseName ? [null] : [];
    return [owner.id, properties.map((house, index) => {
      const main = index === 0;
      const propertyRooms = ownedRooms.filter(room => !house || room.boardingHouseId === house.id || (main && room.boardingHouseId == null));
      const counts = ownerRoomCounts(propertyRooms);
      const coordinates = boardingHouseCoordinates(house);
      const location = main && coordinates.latitude === null ? boardingHouseCoordinates({
        latitude: owner.boardingHouseLatitude, longitude: owner.boardingHouseLongitude, mapPin: owner.mapPin
      }) : coordinates;
      return {
        id: house?.id ?? null, number: numbers.get(house?.id) ?? 1,
        name: house?.name || owner.boardingHouseName, address: house?.address || (main ? owner.boardingHouseAddress : null),
        barangay: house?.barangay || owner.barangay, picture: house?.picture || (main ? owner.boardingHousePicture : null),
        approvalStatus: house?.approvalStatus ?? null, ...location,
        floorCount: house?.floorCount ?? null, declaredRooms: house?.declaredRooms ?? null,
        totalRooms: counts.totalRooms || house?.declaredRooms || 0, roomsAvailable: counts.availableRooms,
        ...(includeRooms && { rooms: propertyRooms, rentPerRoom: house?.rentPerRoom ?? (main ? owner.rentPerRoom : null),
          rentPerHead: house?.rentPerHead ?? (main ? owner.rentPerHead : null) })
      };
    })];
  }));
}

export const ownerApplicationDetails = async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({ error: 'Invalid owner.' });
    const owner = await User.findOne({ where: { id, accountType: 'boarding_house_owner', isArchived: false },
      attributes: ['id', 'fullName', 'email', 'contactNumber', 'boardingHouseName', 'boardingHouseAddress', 'barangay',
        'boardingHouseLatitude', 'boardingHouseLongitude', 'mapPin', 'boardingHousePicture', 'rentPerRoom', 'rentPerHead',
        'supportingDocuments', 'validIdPicture', 'businessPermit', 'barangayClearance', 'rentalPermit', 'proofOfOwnership'], raw: true });
    if (!owner) return res.status(404).json({ error: 'Owner application not found.' });
    const branches = (await adminOwnerProperties([owner], true)).get(id);
    res.json({ data: { ...owner, branches } });
  } catch (error) { next(error); }
};

export const reviewOwner = async (req, res, next) => {
  try {
    const owner = await User.findOne({ where: { id: req.params.id, ...submittedOwnerWhere } });
    if (!owner) return res.status(404).json({ error: 'Owner application not found.' });
    const action = req.body.action;
    const statusMap = { approve: 'approved', reject: 'rejected', revision: 'revision_requested', suspend: 'suspended', archive: 'archived' };
    if (!statusMap[action]) return res.status(422).json({ error: 'Invalid review action.' });
    await owner.update({
      applicationStatus: statusMap[action], applicationReviewedAt: new Date(), applicationReviewNote: req.body.note?.trim() || null,
      emailVerified: action === 'approve' ? true : owner.emailVerified,
      isSuspended: action === 'suspend', isArchived: action === 'archive',
    });
    await audit(req, `owner_${action}`, 'User', owner.id, { note: req.body.note || null });
    broadcastEvent('landing_updated', {});
    pushPublicUpdate({});
    res.json({ message: `Owner application ${statusMap[action]}.`, data: owner });
  } catch (error) { next(error); }
};

function recordValues(body, fields) {
  const values = Object.fromEntries(Object.entries(body).filter(([key]) => fields.includes(key)));
  for (const [key, max] of [['latitude', 90], ['longitude', 180]]) {
    if (!(key in values)) continue;
    if (values[key] === '' || values[key] === null) values[key] = null;
    else if (!Number.isFinite(Number(values[key])) || Math.abs(Number(values[key])) > max) {
      throw Object.assign(new Error('Invalid map coordinates.'), { status: 422 });
    } else values[key] = Number(values[key]);
  }
  return values;
}

function placeValues(values, creating) {
  if (creating || 'latitude' in values || 'longitude' in values) {
    if (values.latitude == null || values.longitude == null) {
      throw Object.assign(new Error('Select a location on the map.'), { status: 422 });
    }
  }
  return values;
}

const crud = (Model, entityType, fields, validate = values => values) => ({
  list: async (req, res, next) => { try { const where = req.query.search ? { name: { [Op.like]: `%${req.query.search}%` } } : {}; res.json({ data: await Model.findAll({ where, order: [['createdAt', 'DESC']] }) }); } catch (e) { next(e); } },
  create: async (req, res, next) => { try { const record = await Model.create(validate(recordValues(req.body, fields), true)); await audit(req, 'create', entityType, record.id); res.status(201).json({ data: record }); } catch (e) { next(e); } },
  update: async (req, res, next) => { try { const record = await Model.findByPk(req.params.id); if (!record) return res.status(404).json({ error: `${entityType} not found.` }); await record.update(validate(recordValues(req.body, fields), false)); await audit(req, 'update', entityType, record.id); res.json({ data: record }); } catch (e) { next(e); } },
  remove: async (req, res, next) => { try { const record = await Model.findByPk(req.params.id); if (!record) return res.status(404).json({ error: `${entityType} not found.` }); await record.destroy(); await audit(req, 'delete', entityType, record.id, entityType === 'Barangay' ? { barangay: record.name } : {}); res.json({ message: 'Record deleted.' }); } catch (e) { next(e); } },
});

export const barangays = crud(Barangay, 'Barangay', ['name', 'officialName', 'officialEmail', 'latitude', 'longitude', 'isActive']);
export const institutions = crud(EducationalInstitution, 'EducationalInstitution', ['name', 'schoolType', 'address', 'latitude', 'longitude', 'barangay', 'isActive'], placeValues);
export const permits = crud(BusinessPermit, 'BusinessPermit', ['ownerId', 'permitNumber', 'issueDate', 'expirationDate', 'status', 'documentUrl', 'notes']);
export const listAudit = async (req, res, next) => {
  try {
    const { data, pagination } = await activityPage(AdminAuditLog, {}, req.query.page);
    res.json({ data: await auditBarangays(data), pagination });
  } catch (error) { next(error); }
};
export const createAnnouncement = async (req, res, next) => { try { const record = await Announcement.create({ title: req.body.title, message: req.body.message, audience: req.body.audience || 'all', publishedBy: req.session.userId }); await audit(req, 'publish', 'Announcement', record.id); res.status(201).json({ data: record }); } catch (e) { next(e); } };

// ==========================================
// MUNICIPAL GIS MAP CONTROLLER
// ==========================================

const resolveCoordinates = (user, salt = 0) => {
  let lat = Number.parseFloat(user.boardingHouseLatitude);
  let lng = Number.parseFloat(user.boardingHouseLongitude);

  if ((!Number.isFinite(lat) || !Number.isFinite(lng)) && user.mapPin) {
    const match = String(user.mapPin).match(/(?:Lat|Coordinates:)\s*([0-9.-]+)[,\s]+(?:Lon\s*)?([0-9.-]+)/i);
    if (match) {
      lat = Number(match[1]);
      lng = Number(match[2]);
    }
  }

  if ((!Number.isFinite(lat) || !Number.isFinite(lng)) && user.barangay) {
    const brgyName = user.barangay.trim();
    const brgyCoord = BONGABONG_BARANGAY_COORDS[brgyName];
    if (brgyCoord) {
      // Deterministic slight jitter based on id so pins in same barangay do not perfectly stack
      const jitterLat = ((user.id * 17) % 10 - 5) * 0.0006;
      const jitterLng = ((user.id * 23) % 10 - 5) * 0.0006;
      lat = brgyCoord.lat + jitterLat;
      lng = brgyCoord.lng + jitterLng;
    }
  }

  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    lat = 12.7563 + (((user.id || salt) * 19) % 10 - 5) * 0.001;
    lng = 121.4920 + (((user.id || salt) * 29) % 10 - 5) * 0.001;
  }

  return { lat, lng };
};

export const adminMapData = async (req, res, next) => {
  try {
    const [rawOwners, rawOfficials, barangaysList] = await Promise.all([
      User.findAll({
        where: {
          accountType: 'boarding_house_owner',
          isArchived: false,
        },
        attributes: [
          'id', 'fullName', 'email', 'contactNumber', 'barangay',
          'boardingHouseName', 'boardingHouseAddress', 'boardingHousePicture',
          'profilePicture', 'roomsAvailable', 'occupiedRooms', 'mapPin',
          'boardingHouseLatitude', 'boardingHouseLongitude', 'applicationStatus',
          'isSuspended', 'publicMapUnregistered', 'publicMapPublished', 'paymentMethods', 'gender', 'budgetRange', 'createdAt'
        ],
        order: [['boardingHouseName', 'ASC']]
      }),
      User.findAll({
        where: {
          accountType: 'barangay',
          isArchived: false,
        },
        attributes: [
          'id', 'fullName', 'email', 'contactNumber', 'barangay',
          'positionTitle', 'profilePicture', 'mapPin', 'createdAt'
        ],
        order: [['barangay', 'ASC']]
      }),
      Barangay.findAll({
        where: { isActive: true },
        order: [['name', 'ASC']]
      })
    ]);

    const properties = await adminOwnerProperties(rawOwners);
    const owners = rawOwners.flatMap(owner => {
      const [primary, ...branches] = properties.get(owner.id);
      if (!primary) return [];
      const plain = owner.get({ plain: true });
      const coords = primary.latitude === null ? resolveCoordinates({ ...plain, barangay: primary.barangay }, 1)
        : { lat: primary.latitude, lng: primary.longitude };
      return [{
        ...plain, ...coords,
        branchId: primary.id, branchNumber: primary.number, branchStatus: primary.approvalStatus,
        boardingHouseName: primary.name, boardingHouseAddress: primary.address, boardingHousePicture: primary.picture,
        barangay: primary.barangay, branches, totalRooms: primary.totalRooms, roomsAvailable: primary.roomsAvailable,
        type: 'owner'
      }];
    });

    const officials = rawOfficials.map(f => {
      const plain = f.get({ plain: true });
      const coords = resolveCoordinates(plain, 2);
      return {
        ...plain,
        lat: coords.lat,
        lng: coords.lng,
        type: 'official'
      };
    });

    // Also attach standard Bongabong barangay reference list
    const allBarangays = Object.keys(BONGABONG_BARANGAY_COORDS);

    res.json({
      success: true,
      data: {
        owners,
        officials,
        barangays: barangaysList.map(b => b.name),
        allBarangays,
        center: { lat: 12.7563, lng: 121.4920 },
        totalHouses: owners.reduce((count, owner) => count + 1 + owner.branches.filter(branch => branch.latitude !== null).length, 0),
        totalOfficials: officials.length,
      }
    });
  } catch (error) {
    next(error);
  }
};


export const listBarangayAccounts = async (req, res, next) => {
  try {
    const where = { accountType: 'barangay', isArchived: req.query.archived === 'true' };
    if (req.query.status) where.applicationStatus = req.query.status;
    const users = await User.findAll({ where, attributes: ['id', 'fullName', 'email', 'barangay', 'positionTitle', 'contactNumber', 'applicationStatus', 'applicationReviewNote', 'validIdPicture', 'barangayClearance', 'supportingDocuments', 'isSuspended', 'createdAt'], order: [['createdAt', 'DESC']] });
    res.json({ data: users });
  } catch (error) { next(error); }
};

export const saveBarangayAccount = async (req, res, next) => {
  try {
    const user = req.params.id && await User.findOne({
      where: { id: req.params.id, accountType: 'barangay', applicationStatus: 'approved', isArchived: false }
    });
    if (req.params.id && !user) return res.status(404).json({ error: 'Approved barangay account not found.' });

    const fullName = String(req.body.fullName || '').trim();
    const email = String(req.body.email || '').trim().toLowerCase();
    const barangay = String(user ? user.barangay : req.body.barangay || '').trim();
    const password = req.body.password ?? '';
    if (!fullName || fullName.length > 255 || !barangay || barangay.length > 255 ||
        email.length > 255 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(422).json({ error: 'Enter a valid official name, barangay and email address.' });
    }
    if (typeof password !== 'string' || ((!user || password) && (password.length < 8 || Buffer.byteLength(password) > 72))) {
      return res.status(422).json({ error: 'Use a password with at least 8 characters and at most 72 bytes.' });
    }
    if (!user && await User.findOne({ where: { accountType: 'barangay', barangay, isArchived: false }, attributes: ['id'] })) {
      return res.status(409).json({ error: 'An official account already exists for this barangay. Review or edit the existing account.' });
    }
    const values = {
      fullName, email, barangay,
      positionTitle: String(req.body.positionTitle || '').trim().slice(0, 255) || null
    };
    if (password) values.password = await bcrypt.hash(password, 12);
    if (user && (email !== user.email || password)) {
      values.resetPasswordToken = null;
      values.resetPasswordExpires = null;
    }
    if (user && email !== user.email) {
      values.googleId = null;
      values.oauthProvider = null;
    }
    const previousEmail = user?.email;
    const record = await User.sequelize.transaction(async transaction => {
      const account = user
        ? await user.update(values, { transaction })
        : await User.create({ ...values, accountType: 'barangay', applicationStatus: 'approved',
          applicationReviewedAt: new Date(), applicationReviewNote: 'Created by BPLO.', emailVerified: true }, { transaction });
      await Barangay.update({ officialName: fullName, officialEmail: email }, {
        where: { name: barangay, officialEmail: previousEmail || email }, transaction
      });
      await AdminAuditLog.create({
        actorId: req.session.userId, action: user ? 'barangay_account_update' : 'barangay_account_create',
        entityType: 'User', entityId: account.id, details: { barangay }, ipAddress: req.ip
      }, { transaction });
      return account;
    });
    res.status(user ? 200 : 201).json({ id: record.id, message: 'Barangay account saved.' });
  } catch (error) {
    if (error.name === 'SequelizeUniqueConstraintError') return res.status(409).json({ error: 'That email is already in use.' });
    next(error);
  }
};

export const reviewBarangayAccount = async (req, res, next) => {
  try {
    const user = await User.findOne({ where: { id: req.params.id, accountType: 'barangay', isArchived: false } });
    if (!user) return res.status(404).json({ error: 'Barangay account not found.' });
    const states = { approve: 'approved', reject: 'rejected', revision: 'revision_requested', suspend: 'suspended' };
    const status = states[req.body.action];
    if (!status) return res.status(422).json({ error: 'Invalid review action.' });
    if (req.body.action === 'approve' && !user.barangay) return res.status(422).json({ error: 'The official must complete their barangay profile first.' });
    const note = String(req.body.note || '').trim().slice(0, 2000);
    if (req.body.action !== 'approve' && !note) return res.status(422).json({ error: 'Please provide a review note.' });
    await user.update({ applicationStatus: status, applicationReviewedAt: new Date(), applicationReviewNote: note || null, isSuspended: req.body.action === 'suspend' });
    await audit(req, `barangay_account_${req.body.action}`, 'User', user.id, { barangay: user.barangay, note });
    res.json({ message: `Barangay account ${status}.` });
  } catch (error) { next(error); }
};

export const archiveBarangayAccount = async (req, res, next) => {
  try {
    const { action } = req.body;
    if (!['archive', 'restore'].includes(action)) return res.status(422).json({ error: 'Choose Archive or Restore.' });
    const archived = action === 'archive';
    const result = await User.sequelize.transaction(async transaction => {
      const user = await User.findOne({
        where: { id: req.params.id, accountType: 'barangay' }, transaction, lock: transaction.LOCK.UPDATE
      });
      if (!user) return { status: 404, error: 'Barangay account not found.' };
      if (user.isArchived === archived) return {};
      if (!archived && user.barangay && await User.findOne({
        where: { accountType: 'barangay', barangay: user.barangay, isArchived: false }, transaction, lock: transaction.LOCK.UPDATE
      })) return { status: 409, error: 'An official account already exists for this barangay.' };
      await user.update({ isArchived: archived }, { transaction });
      await AdminAuditLog.create({
        actorId: req.session.userId, action: 'barangay_account_' + action, entityType: 'User',
        entityId: user.id, details: { barangay: user.barangay }, ipAddress: req.ip
      }, { transaction });
      return {};
    });
    if (result.error) return res.status(result.status).json({ error: result.error });
    res.json({ message: archived ? 'Barangay account archived.' : 'Barangay account restored.' });
  } catch (error) { next(error); }
};

export const updatePublicMapStatus = async (req, res, next) => {
  try {
    const where = { id: req.params.id, ...submittedOwnerWhere };
    const owner = await User.findOne({ where });
    if (!owner) return res.status(404).json({ error: 'Establishment not found in your jurisdiction.' });
    const data = await setPublicMapStatus(owner, req.body.action);
    await audit(req, 'public_map_status', 'User', owner.id, { action: req.body.action, ...data });
    broadcastEvent('landing_updated', {});
    pushPublicUpdate({});
    res.json({ data, message: 'Public map status updated.' });
  } catch (error) { next(error); }
};
