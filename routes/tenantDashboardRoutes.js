import { messageImageUpload } from '../middleware/messageImageUpload.js';
import { uploadDir } from '../config/storage.js';
import express from 'express';
import multer from 'multer';
import { paymentProof } from '../middleware/paymentUploads.js';
import path from 'path';
import fs from 'fs';
import { requireTenantUser } from '../middleware/tenantAuth.js';
import { saveDorm, removeSavedDorm } from '../controllers/savedDormController.js';
import {
  tenantDashboardPage,
  overview,
  getMyRoom,
  updateTenantAmenities,
  getStayHistory,
  submitMoveOut,
  getPaymentHistory,
  downloadTenantReceipt,
  submitPayment,
  submitAdvancePayment,
  getRentalInformation,
  getMaintenanceRequests,
  createMaintenanceRequest,
  getMessages,
  sendMessage,
  getConversations,
  getApplications,
  applyBoardingHouse,
  confirmApplication,
  cancelApplication,
  browseBoardingHouses,
  getDocuments,
  uploadDocument,
  getNotifications,
  getAnnouncements,
  getProfile,
  updateProfile,
  changePassword,
  submitBoardingHouseRating,
} from '../controllers/tenantDashboardController.js';

const router = express.Router();


const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    fs.mkdirSync(uploadDir, { recursive: true });
    cb(null, uploadDir);
  },
  filename: (req, file, cb) => {
    const safeName = file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_');
    cb(null, `tenant-${Date.now()}-${safeName}`);
  },
});
const upload = multer({
  storage,
  limits: { fileSize: 10 * 1024 * 1024 }, // 10MB limit
});

const documentUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });

// Protect all tenant routes with requireTenantUser middleware
router.use(requireTenantUser);

// Dashboard View
router.get('/', tenantDashboardPage);

// API Endpoints
router.get('/api/overview', overview);
router.get('/api/my-room', getMyRoom);
router.patch('/api/my-room/amenity-add-ons', updateTenantAmenities);
router.post('/api/boarding-house-rating', submitBoardingHouseRating);
router.get('/api/stays', getStayHistory);
router.post('/api/stays/move-out', submitMoveOut);
router.get('/api/payments', getPaymentHistory);
router.get('/api/payments/:id/receipt', downloadTenantReceipt);
router.post('/api/payments/advance', paymentProof('proof'), submitAdvancePayment);
router.post('/api/payments/:id/submit', paymentProof('proof'), submitPayment);
router.get('/api/rental-info', getRentalInformation);

// Browse Boarding Houses & Location Map
router.get('/api/browse-boarding-houses', browseBoardingHouses);
router.put('/api/saved-dorms/:listingKey', saveDorm);
router.delete('/api/saved-dorms/:listingKey', removeSavedDorm);

// Applications & Inquiries
router.get('/api/applications', getApplications);
router.post('/api/applications', paymentProof('reservationProof'), applyBoardingHouse);
router.post('/api/applications/:id/confirm', confirmApplication);
router.post('/api/applications/:id/cancel', cancelApplication);

// Maintenance Requests
router.get('/api/maintenance', getMaintenanceRequests);
router.post('/api/maintenance', upload.single('photo'), createMaintenanceRequest);

// Messaging & Messenger Conversations
router.get('/api/conversations', getConversations);
router.get('/api/messages', getMessages);
router.post('/api/messages', messageImageUpload, sendMessage);

// Documents
router.get('/api/documents', getDocuments);
router.post('/api/documents', documentUpload.single('document'), uploadDocument);

// Notifications & Announcements
router.get('/api/notifications', getNotifications);
router.get('/api/announcements', getAnnouncements);

// Profile & Settings
router.get('/api/profile', getProfile);
router.post('/api/profile', upload.single('profilePicture'), updateProfile);
router.post('/api/change-password', changePassword);

export default router;
