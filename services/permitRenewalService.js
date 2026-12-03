import { Op } from 'sequelize';
import { sequelize } from '../models/db.js';
import { User } from '../models/userModel.js';
import { BusinessPermit, BploPermitRenewal, BarangayNotification } from '../models/adminModels.js';
import { isReportDay, reportDay } from './reportCalendar.js';
import { storeReviewFile } from './reviewFileService.js';

export const openRenewalStatuses = ['pending_barangay', 'barangay_approved', 'forwarded_to_bplo'];

const fail = (message, status = 422) => { throw Object.assign(new Error(message), { status }); };

export function renewalText(value, name, maxLength) {
  if (value == null) return null;
  if (typeof value !== 'string' || value.trim().length > maxLength) {
    fail(`${name} must be text up to ${maxLength} characters.`);
  }
  return value.trim() || null;
}

function renewalDate(value, name) {
  if (value == null || value === '') return null;
  if (!isReportDay(value)) fail(`Enter a valid ${name}.`);
  return value;
}

async function permitWithNumber(ownerId, number, transaction) {
  if (number) {
    const matching = await BusinessPermit.findOne({ where: { permitNumber: number }, transaction });
    if (matching && matching.ownerId !== ownerId) fail('This permit number belongs to another establishment.', 409);
    return matching;
  }
  return null;
}

async function existingPermit(ownerId, number, transaction) {
  const matching = await permitWithNumber(ownerId, number, transaction);
  if (matching) return matching;
  return BusinessPermit.findOne({ where: { ownerId }, order: [['createdAt', 'DESC'], ['id', 'DESC']], transaction });
}

export async function notifyBplo(title, body, type) {
  try {
    const admins = await User.findAll({
      where: { accountType: { [Op.in]: ['super_admin', 'bplo_admin'] }, isArchived: false, isSuspended: false },
      attributes: ['id']
    });
    if (admins.length) await BarangayNotification.bulkCreate(admins.map(admin => ({ userId: admin.id, title, body, type })));
  } catch (error) {
    console.error('BPLO notification failed:', error.message);
  }
}

export async function forwardPermitRenewal({ ownerId, barangay, actorId, fields, document, existingId, audit }) {
  const permitNumber = renewalText(fields.permitNumber, 'Permit number', 255);
  const requestedRenewalDate = renewalDate(fields.requestedRenewalDate, 'requested renewal date');
  const currentExpirationDate = renewalDate(fields.currentExpirationDate, 'current expiration date');
  const notes = renewalText(barangay ? fields.barangayNotes : fields.notes, 'Notes', 3000);
  return sequelize.transaction(async transaction => {
    const owner = await User.findOne({
      where: { id: ownerId, accountType: 'boarding_house_owner', isArchived: false, isSuspended: false },
      attributes: ['id', 'barangay', 'fullName'],
      transaction, lock: transaction.LOCK.UPDATE
    });
    if (barangay && owner?.barangay !== barangay) fail('Select an owner from your assigned barangay.', 403);
    if (!owner) fail('Owner not found.', 404);

    const pending = await BploPermitRenewal.findOne({
      where: { ownerId, status: { [Op.in]: openRenewalStatuses } },
      order: [['createdAt', 'DESC'], ['id', 'DESC']], transaction, lock: transaction.LOCK.UPDATE
    });
    if (existingId && pending?.id !== existingId) fail('This renewal is no longer awaiting barangay review.', 409);
    if (pending && (!barangay || pending.status === 'forwarded_to_bplo')) {
      fail('A permit renewal request is already pending BPLO review.', 409);
    }
    if (pending && pending.barangay !== barangay) fail('This renewal belongs to a different barangay.', 403);

    const permit = await existingPermit(owner.id, permitNumber || pending?.permitNumber, transaction);
    const documents = document ? {
      ...pending?.documents,
      uploadedDocument: await storeReviewFile(document, actorId, 'barangay-renewal', transaction)
    } : pending?.documents || null;
    const values = {
      ownerId: owner.id, barangay: owner.barangay,
      permitNumber: permitNumber || pending?.permitNumber || permit?.permitNumber || null,
      currentExpirationDate: permit?.expirationDate || currentExpirationDate || pending?.currentExpirationDate || null,
      requestedRenewalDate: requestedRenewalDate || pending?.requestedRenewalDate || null,
      status: 'forwarded_to_bplo', documents,
      barangayNotes: notes || pending?.barangayNotes || null,
      ...(barangay ? { reviewedByBarangay: actorId, reviewedAt: new Date() } : { bploNotes: 'Submitted via Owner Portal' })
    };
    const renewal = pending ? await pending.update(values, { transaction }) : await BploPermitRenewal.create(values, { transaction });
    await audit?.(renewal, transaction);
    return { renewal, ownerName: owner.fullName };
  });
}

export async function decidePermitRenewal(id, fields, actorId, audit) {
  const statuses = new Map([['approve', 'bplo_approved'], ['reject', 'rejected'], ['revision', 'revision_required']]);
  const status = statuses.get(fields.action);
  if (!status) fail('Invalid review action.');
  const bploNotes = renewalText(fields.bploNotes, 'Remarks', 3000);
  const newNumber = renewalText(fields.newPermitNumber, 'Permit number', 255);
  const newExpiry = renewalDate(fields.newExpirationDate, 'permit expiration date');
  const request = await BploPermitRenewal.findByPk(id, { attributes: ['ownerId'] });
  if (!request) fail('Permit renewal record not found.', 404);
  try {
    return await sequelize.transaction(async transaction => {
      const owner = await User.findByPk(request.ownerId, {
        attributes: ['id', 'accountType', 'isArchived'], transaction, lock: transaction.LOCK.UPDATE
      });
      const renewal = await BploPermitRenewal.findByPk(id, { transaction, lock: transaction.LOCK.UPDATE });
      if (!renewal || owner?.accountType !== 'boarding_house_owner' || owner.isArchived) fail('Permit renewal record not found.', 404);
      if (!['barangay_approved', 'forwarded_to_bplo'].includes(renewal.status)) fail('This renewal is no longer awaiting BPLO review.', 409);

      let number = renewal.permitNumber;
      if (status === 'bplo_approved') {
        const today = reportDay();
        const permit = await existingPermit(owner.id, number, transaction);
        const collision = await permitWithNumber(owner.id, newNumber, transaction);
        if (collision && collision.id !== permit?.id) fail('This number is already assigned to another permit for this owner.', 409);
        number = newNumber || number || permit?.permitNumber;
        if (!number) {
          const defaultNumber = `BP-${today.slice(0, 4)}-${String(owner.id).padStart(3, '0')}`;
          const used = await BusinessPermit.count({ where: { permitNumber: defaultNumber }, transaction });
          number = used ? `${defaultNumber}-${renewal.id}` : defaultNumber;
        }
        const nextYear = new Date(today);
        nextYear.setUTCFullYear(nextYear.getUTCFullYear() + 1);
        const values = {
          ownerId: owner.id, permitNumber: number, status: 'active', issueDate: today,
          expirationDate: newExpiry || renewal.requestedRenewalDate || nextYear.toISOString().slice(0, 10),
          notes: bploNotes || permit?.notes || null
        };
        if (permit) await permit.update(values, { transaction });
        else await BusinessPermit.create(values, { transaction });
      } else {
        const permit = await existingPermit(owner.id, null, transaction);
        // Older submissions changed the permit status before BPLO reviewed the request.
        if (permit?.status === 'renewal_requested') {
          const permitStatus = permit.issueDate ? (permit.expirationDate < reportDay() ? 'expired' : 'active') : 'pending';
          await permit.update({ status: permitStatus }, { transaction });
        }
      }
      await renewal.update({ status, permitNumber: number, bploNotes, reviewedByBplo: actorId, reviewedAt: new Date() }, { transaction });
      await audit(renewal, transaction);
      return renewal;
    });
  } catch (error) {
    if (error.name === 'SequelizeUniqueConstraintError') fail('This permit number belongs to another establishment.', 409);
    throw error;
  }
}
