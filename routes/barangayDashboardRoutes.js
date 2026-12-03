import { messageImageUpload } from '../middleware/messageImageUpload.js';
import express from 'express';
import multer from 'multer';
import { extname } from 'node:path';
import { requireBarangayOfficial } from '../middleware/barangayAuth.js';
import * as controller from '../controllers/barangayDashboardController.js';

const router = express.Router();

// Setup Multer for document & report submissions

const documentExtensions = new Set(['.pdf', '.xlsx', '.xls', '.csv', '.doc', '.docx', '.zip', '.png', '.jpg', '.jpeg', '.webp']);
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 20 * 1024 * 1024, files: 1, fields: 12 },
  fileFilter(req, file, callback) {
    if (documentExtensions.has(extname(file.originalname).toLowerCase())) return callback(null, true);
    callback(Object.assign(new Error('Choose a PDF, spreadsheet, Word document, ZIP, or image file.'), { status: 422 }));
  }
});

function uploadDocument(field) {
  const parse = upload.single(field);
  return (req, res, next) => parse(req, res, error => {
    if (!error && req.file && !req.file.size) return res.status(422).json({ error: 'The file is empty. Choose another file.' });
    if (error instanceof multer.MulterError) {
      return error.code === 'LIMIT_FILE_SIZE'
        ? res.status(413).json({ error: 'Upload a file up to 20 MB.' })
        : res.status(422).json({ error: 'Check the form and attach one file.' });
    }
    next(error);
  });
}

router.use(requireBarangayOfficial);

// Dashboard Page & Overview
router.get('/', controller.barangayDashboardPage);
router.get('/api/overview', controller.overview);

// Data Requests & Submissions Module
router.get('/api/data-requests', controller.getBarangayDataRequests);
router.get('/api/submissions', controller.getBarangaySubmissions);
router.post('/api/submissions', uploadDocument('submissionFile'), controller.submitBarangayData);
router.get('/api/masterlist-export', controller.generateMasterlistExport);
router.get('/api/submissions/:id/export-excel', controller.exportSubmissionExcel);

// Permit Renewals & Expiration Monitoring
router.get('/api/permit-renewals', controller.getPermitRenewals);
router.post('/api/permit-renewals', uploadDocument('renewalDocument'), controller.submitPermitRenewal);
router.patch('/api/permit-renewals/:id', controller.updatePermitRenewalStatus);

router.get('/api/branches', controller.listBranches);
router.patch('/api/branches/:id/review', controller.reviewBranchApplication);

// Owner Applications & Boarding Houses
router.get('/api/applications', controller.applications);
router.get('/api/applications/:id/details', controller.applicationDetails);
router.patch('/api/applications/:id/review', controller.reviewApplication);
router.patch('/api/houses/:id/map-status', controller.updatePublicMapStatus);
router.get('/api/houses', controller.houses);
router.delete('/api/houses/:id/suspended-owner', controller.removeSuspendedOwner);
router.get('/api/permits', controller.permits);
router.patch('/api/permits/:id', controller.updatePermit);
router.get('/api/permit-alerts', controller.expiringNotifications);
router.get('/api/map-houses', controller.mapHouses);

// Communication, Tenants, Reports & Profile
router.get('/api/messages', controller.messages);
router.post('/api/messages', messageImageUpload, controller.sendMessage);
router.get('/api/notifications', controller.notifications);
router.get('/api/audit-logs', controller.auditLogs);
router.post('/api/announcements', controller.publishAnnouncement);
router.get('/api/tenants', controller.tenants);
router.get('/api/reports', controller.getReportsData);
router.get('/api/profile', controller.getProfile);
router.patch('/api/profile', controller.updateProfile);

export default router;
