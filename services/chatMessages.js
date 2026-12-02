import { Op } from 'sequelize';
import { sequelize } from '../models/db.js';
import { User } from '../models/userModel.js';
import { storeReviewFile } from './reviewFileService.js';

export function chatContent(body, image) {
  const message = typeof body?.message === 'string' ? body.message.trim() : '';
  if ((!message && !image) || message.length > 5000) {
    throw Object.assign(new Error('Attach an image or enter a message up to 5,000 characters.'), { status: 422 });
  }
  const subject = typeof body?.subject === 'string' ? body.subject.trim().slice(0, 255) : '';
  return { message, subject: subject || null };
}

export async function createChatMessage(model, values, image) {
  if (!image) return model.create(values);
  return sequelize.transaction(async transaction => {
    const attachmentUrl = await storeReviewFile(image, values.senderId, 'chat-image', transaction);
    return model.create({ ...values, attachmentUrl }, { transaction });
  });
}

export function conversationPair(userId, peerId) {
  return { [Op.or]: [
    { senderId: userId, recipientId: peerId }, { senderId: peerId, recipientId: userId }
  ] };
}

export async function chatContacts(where) {
  return User.findAll({
    where: { ...where, isArchived: false, isSuspended: false },
    attributes: ['id', 'fullName', 'boardingHouseName', 'accountType', 'barangay'],
    order: [['fullName', 'ASC']]
  });
}
