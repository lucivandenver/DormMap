import { Op } from 'sequelize';
import { sequelize } from '../models/db.js';
import { User } from '../models/userModel.js';
import { BusinessPermit, BploPermitRenewal, BploSystemSetting, AdminAuditLog, BarangayMessage, BarangayNotification } from '../models/adminModels.js';
import { BoardingHouse, BoardingHouseReview, OwnerActivityLog, OwnerGallery, OwnerInquiry, OwnerMessage, OwnerNotification, OwnerPayment, OwnerRoom, OwnerTenant } from '../models/ownerModels.js';
import { Payment, PaymentAuditLog, PaymentReceipt, PaymentWebhook } from '../models/paymentModels.js';
import { SavedDorm } from '../models/savedDormModel.js';
import { MaintenanceRequest, TenantApplication, TenantDocument } from '../models/tenantModels.js';
import { PropertyPhoto } from './propertyPhotoService.js';
import { ReviewFile } from './reviewFileService.js';

export const suspendedOwnerConfirmation = 'Leomar Alido';
const normalize = value => String(value || '').trim().toLowerCase();

export function mayDeleteSuspendedOwner(owner) {
  return Boolean(owner && (owner.isSuspended || owner.applicationStatus === 'suspended') &&
    normalize(owner.fullName) === normalize(suspendedOwnerConfirmation) &&
    normalize(owner.boardingHouseName) === 'a and d boarding house' &&
    /\blikuan\b/i.test([owner.barangay, owner.boardingHouseAddress].join(' ')));
}

const failure = (message, status) => Object.assign(new Error(message), { status });

export async function deleteSuspendedOwner(id, barangay, confirmation, actorId) {
  if (confirmation !== suspendedOwnerConfirmation) throw failure('Enter the exact owner name to confirm permanent deletion.', 422);
  return sequelize.transaction(async transaction => {
    const owner = await User.findOne({ where: { id, barangay, accountType: 'boarding_house_owner', isArchived: false },
      transaction, lock: transaction.LOCK.UPDATE });
    if (!mayDeleteSuspendedOwner(owner)) throw failure('This owner record is no longer eligible for deletion.', 404);

    const owned = { ownerId: owner.id };
    const remove = (Model, criteria) => Model.destroy({ where: criteria, transaction });
    const houses = await BoardingHouse.findAll({ where: owned, attributes: ['id', 'name'], raw: true, transaction });
    const houseIds = houses.map(house => house.id);
    const listingKeys = [`owner-${owner.id}`, ...houseIds.map(id => `bh-${id}`)];
    const messages = { [Op.or]: [{ senderId: owner.id }, { recipientId: owner.id }] };
    const payments = await Payment.findAll({ where: owned, attributes: ['id', 'paymongoPaymentId', 'status'], raw: true, transaction });
    if (payments.some(payment => ['PENDING', 'PROCESSING'].includes(payment.status))) {
      throw failure('Resolve this owner’s open online payments before deleting the account.', 409);
    }
    if (await User.count({ where: { walkInOwnerId: owner.id, emailVerified: false }, transaction })) {
      throw failure('This owner has unverified walk-in tenants. Verify their accounts before deleting the owner.', 409);
    }

    const paymentIds = payments.map(payment => payment.id);
    await remove(PaymentWebhook, { [Op.or]: [{ paymentId: paymentIds }, { paymongoPaymentId: payments.map(row => row.paymongoPaymentId).filter(Boolean) }] });
    await remove(PaymentAuditLog, { [Op.or]: [{ paymentId: paymentIds }, { userId: owner.id }] });
    await remove(PaymentReceipt, owned);
    await remove(Payment, owned);

    const recordIds = async (Model, criteria) => (await Model.findAll({ where: criteria, attributes: ['id'], raw: true, transaction })).map(row => row.id);
    await remove(AdminAuditLog, { [Op.or]: [
      { entityType: 'User', entityId: owner.id },
      { entityType: 'BoardingHouse', entityId: houseIds },
      { entityType: 'BusinessPermit', entityId: await recordIds(BusinessPermit, owned) },
      { entityType: 'BploPermitRenewal', entityId: await recordIds(BploPermitRenewal, owned) },
      { entityType: 'BarangayMessage', entityId: await recordIds(BarangayMessage, messages) }
    ] });
    for (const Model of [BoardingHouseReview, MaintenanceRequest, TenantDocument, TenantApplication, OwnerActivityLog,
      OwnerMessage, OwnerInquiry, OwnerNotification, OwnerPayment, OwnerTenant, OwnerGallery, OwnerRoom, BusinessPermit, BploPermitRenewal, PropertyPhoto]) {
      await remove(Model, owned);
    }
    await remove(SavedDorm, { listingKey: listingKeys });
    await remove(BarangayMessage, messages);
    await remove(BarangayNotification, { userId: owner.id });
    await remove(ReviewFile, { userId: owner.id });
    await User.update({ walkInOwnerId: null }, { where: { walkInOwnerId: owner.id }, transaction });
    const legacyNames = [...new Set([owner.boardingHouseName, ...houses.map(house => house.name)].filter(Boolean))];
    for (const name of legacyNames) {
      const sharedHouse = await BoardingHouse.count({ where: { name, ownerId: { [Op.ne]: owner.id } }, transaction });
      const sharedName = await User.count({ where: { accountType: 'boarding_house_owner', boardingHouseName: name,
        id: { [Op.ne]: owner.id } }, transaction });
      if (!sharedHouse && !sharedName) listingKeys.push(name);
    }
    await User.update({ selectedBoardingHouse: null }, {
      where: { accountType: 'tenant', selectedBoardingHouse: listingKeys }, transaction
    });
    const featured = await BploSystemSetting.findByPk('featured_boarding_house_ids', { transaction, lock: transaction.LOCK.UPDATE });
    if (featured) {
      let ids;
      try { ids = JSON.parse(featured.value); } catch { /* Invalid legacy settings use the default listings. */ }
      if (Array.isArray(ids)) {
        const remaining = ids.filter(key => !listingKeys.includes(String(key)));
        if (remaining.length !== ids.length) await featured.update({ value: JSON.stringify(remaining) }, { transaction });
      }
    }
    await remove(BoardingHouse, owned);
    await sequelize.query("DELETE FROM Sessions WHERE JSON_UNQUOTE(JSON_EXTRACT(data, '$.userId')) = ?", {
      replacements: [String(owner.id)], transaction
    });
    await owner.destroy({ transaction });
    await AdminAuditLog.create({ actorId, action: 'delete_suspended_owner', entityType: 'User', details: { barangay } }, { transaction });
  });
}
