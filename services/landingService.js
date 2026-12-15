import { Op } from 'sequelize';
import { listTenantDorms, approvedOwnerWhere } from './dormListingService.js';
import { User } from '../models/userModel.js';
import { OwnerTenant, OwnerGallery, BoardingHouseReview } from '../models/ownerModels.js';
import { Barangay, EducationalInstitution, BploSystemSetting } from '../models/adminModels.js';
import { activeBarangayWhere } from './registrationPolicy.js';
import { broadcastEvent } from './websocketService.js';
import { pushPublicUpdate } from './liveEventService.js';
import { BoardingHouse, OwnerRoom } from '../models/ownerModels.js';

function parseList(value) {
  if (Array.isArray(value)) return value;
  if (!value) return [];
  try { const list = JSON.parse(value); return Array.isArray(list) ? list : [String(value)]; }
  catch { return [String(value)]; }
}

export async function publicDormListings() {
  const listings = await listTenantDorms(null, {}, { includeUnregistered: true });
  return listings.map(item => ({
    roomInventory: item.roomInventory, propertyType: item.propertyType, floorCount: item.floorCount, totalCapacity: item.totalCapacity, occupiedPeople: item.occupiedPeople, availableBeds: item.availableBeds, pricingLabel: item.pricingLabel,
    id: item.id, registrationStatus: item.registrationStatus, bhId: item.establishmentId, ownerId: item.ownerId,
    boardingHouseName: item.name, propertyName: item.propertyName, branchNumber: item.branchNumber, branchGalleries: item.branchGalleries, boardingHouseAddress: item.address, barangay: item.barangay,
    ownerProfilePicture: item.ownerProfilePicture, town: item.town,
    fullName: item.ownerName, contactNumber: item.ownerContact,
    boardingHousePicture: item.picture, latitude: item.latitude, longitude: item.longitude,
    roomsAvailable: item.roomsAvailable, availableSlots: item.availableSlots,
    rentalPriceMin: item.rentalPriceMin, rentalPriceMax: item.rentalPriceMax, rentPerRoom: item.rentPerRoom, rentPerHead: item.rentPerHead,
    rentPerRoomLabel: item.rentPerRoomLabel, rentPerHeadLabel: item.rentPerHeadLabel,
    roomTypes: item.roomTypes.length ? item.roomTypes : parseList(item.legacyRoomTypes),
    paymentMethods: parseList(item.paymentMethods), amenityAddOns: item.amenityAddOns, amenities: item.amenities, houseRules: item.houseRules,
    description: item.description, createdAt: item.createdAt,
    galleryImages: item.galleryImages, ratingAverage: item.ratingAverage, ratingCount: item.ratingCount,
  }));
}

export async function landingSnapshot() {
  const [listings, owners, institutions, officials, featuredSetting] = await Promise.all([
    publicDormListings(), User.findAll({ where: approvedOwnerWhere, attributes: ['id'] }),
    EducationalInstitution.count({ where: { isActive: true } }),
    User.findAll({ where: activeBarangayWhere, attributes: ['barangay'] }),
    BploSystemSetting.findByPk('featured_boarding_house_ids'),
  ]);
  let savedFeaturedIds = [];
  try { savedFeaturedIds = JSON.parse(featuredSetting?.value || '[]'); } catch { /* Fall back to current verified listings. */ }
  const registered = listings.filter(item => item.registrationStatus === 'registered');
  const validIds = new Set(registered.map(item => String(item.id)));
  const featuredListingIds = [...new Set((Array.isArray(savedFeaturedIds) ? savedFeaturedIds : [])
    .map(String).filter(id => validIds.has(id)))].slice(0, 3);
  for (const listing of [...registered].sort((a, b) => (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0))) {
    if (featuredListingIds.length === 3) break;
    if (!featuredListingIds.includes(String(listing.id))) featuredListingIds.push(String(listing.id));
  }
  const activeTenants = owners.length ? await OwnerTenant.sum('occupantCount', { where: { ownerId: { [Op.in]: owners.map(owner => owner.id) }, status: 'active' } }) : 0;
  const now = new Date();
  // Calendar month in the Philippines, including the last eight hours of the prior UTC day.
  const ph = new Date(now.getTime() + 8 * 3600000);
  const start = Date.UTC(ph.getUTCFullYear(), ph.getUTCMonth(), 1) - 8 * 3600000;
  return { listings, featuredListingIds, stats: {
    registeredHouses: registered.length,
    newHousesThisMonth: registered.filter(item => new Date(item.createdAt).getTime() >= start).length,
    availableRooms: registered.reduce((sum, item) => sum + Number(item.roomsAvailable || 0), 0),
    boardingTypes: new Set(registered.flatMap(item => [item.propertyType, ...item.roomTypes])
      .map(type => String(type || '').trim().toLowerCase()).filter(Boolean)).size,
    activeTenants: Number(activeTenants || 0), institutions,
    barangays: new Set(officials.map(user => user.barangay).filter(Boolean)).size,
  }, updatedAt: now.toISOString() };
}

export function installLandingUpdates() {
  for (const Model of [User, BoardingHouse, OwnerRoom, OwnerTenant, OwnerGallery, BoardingHouseReview, Barangay, EducationalInstitution]) {
    const hooks = ['afterCreate', 'afterUpdate', 'afterDestroy', 'afterBulkCreate', 'afterBulkUpdate', 'afterBulkDestroy'];
    if (Model === BoardingHouseReview) hooks.push('afterUpsert');
    for (const hook of hooks) {
      Model.addHook(hook, 'landing-public-refresh', (...args) => {
        const options = args.at(-1);
        const emit = () => {
          broadcastEvent('landing_updated', {});
          pushPublicUpdate({});
        };
        if (options?.transaction) options.transaction.afterCommit(emit);
        else emit();
      });
    }
  }
}
