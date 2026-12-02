import { BoardingHouse, OwnerGallery } from '../models/ownerModels.js';
import { administrativeProperties } from './administrativeProperties.js';

export const ownerReviewAttributes = [
  'id', 'fullName', 'email', 'profilePicture', 'publicMapUnregistered', 'isSuspended', 'contactNumber',
  'boardingHouseName', 'boardingHouseAddress', 'boardingHousePicture', 'barangay', 'mapPin', 'galleryImages',
  'boardingHouseLatitude', 'boardingHouseLongitude', 'rentPerRoom', 'rentPerHead', 'rentPerRoomLabel', 'rentPerHeadLabel',
  'validIdPicture', 'businessPermit', 'barangayClearance', 'proofOfOwnership', 'rentalPermit',
  'supportingDocuments', 'applicationStatus', 'applicationReviewNote', 'createdAt'
];

export async function applicationPreviewRecords(owners, includeOtherBranches = false) {
  if (!owners.length) return [];
  const houses = await BoardingHouse.findAll({
    where: { ownerId: owners.map(owner => owner.id) },
    attributes: ['id', 'ownerId', 'name', 'isPrimary', 'address', 'barangay', 'registrationSubmission', 'declaredRooms', 'floorCount'],
    order: [['id', 'ASC']]
  });
  const photos = await OwnerGallery.findAll({
    where: { boardingHouseId: houses.map(house => house.id) },
    attributes: ['boardingHouseId', 'sortOrder', 'imageUrl']
  });
  const galleryByHouse = new Map();
  for (const photo of photos) {
    if (photo.sortOrder < 1 || photo.sortOrder > 10) continue;
    if (!galleryByHouse.has(photo.boardingHouseId)) galleryByHouse.set(photo.boardingHouseId, Array(10).fill(null));
    galleryByHouse.get(photo.boardingHouseId)[photo.sortOrder - 1] = photo.imageUrl;
  }
  return owners.map(owner => {
    const { id, applicationStatus, applicationReviewNote, createdAt, ...legacy } = owner.get({ plain: true });
    const ownerHouses = houses.filter(property => property.ownerId === id);
    const house = ownerHouses.find(property => property.isPrimary);
    const submission = house?.registrationSubmission || {
      ...legacy,
      branches: house?.declaredRooms ? [{ floors: house.floorCount, rooms: house.declaredRooms }] : []
    };
    const mainLocation = {
      id: house?.id ?? null, barangay: submission.barangay, address: house?.address || legacy.boardingHouseAddress, latitude: legacy.boardingHouseLatitude, longitude: legacy.boardingHouseLongitude,
      galleryImages: galleryByHouse.get(house?.id) || legacy.galleryImages || submission.galleryImages
    };
    const branches = (submission.branches || []).map((branch, index) => {
      if (!index) return { ...branch, ...mainLocation };
      const property = ownerHouses.find(item => item.id === branch.boardingHouseId) ||
        ownerHouses.find(item => item.registrationSubmission?.submittedWithOwner &&
          item.name.endsWith(` — Branch ${index + 1}`) && item.barangay === branch.barangay);
      return { ...branch, id: property?.id ?? null, address: property?.address || branch.address, galleryImages: galleryByHouse.get(property?.id) || branch.galleryImages };
    }).filter((branch, index) => index === 0 || branch.barangay);
    if (!branches.length) branches.push(mainLocation);
    if (includeOtherBranches) {
      const submittedIds = new Set(branches.map(branch => branch.id));
      for (const property of ownerHouses) {
        if (!submittedIds.has(property.id)) {
          branches.push({ id: property.id, galleryImages: galleryByHouse.get(property.id) });
        }
      }
    }
    return { ...submission, branches, id, applicationStatus, applicationReviewNote, createdAt,
      profilePicture: legacy.profilePicture, publicMapUnregistered: legacy.publicMapUnregistered,
      contactNumber: legacy.contactNumber || submission.contactNumber, isSuspended: legacy.isSuspended,
      validIdPicture: legacy.validIdPicture || submission.validIdPicture,
      businessPermit: legacy.businessPermit || submission.businessPermit,
      barangayClearance: legacy.barangayClearance || submission.barangayClearance,
      proofOfOwnership: legacy.proofOfOwnership,
      rentalPermit: legacy.rentalPermit,
      supportingDocuments: legacy.supportingDocuments };
  });
}

export async function ownerReviewDetails(owner) {
  const [[app], properties] = await Promise.all([
    applicationPreviewRecords([owner], true), administrativeProperties([owner], true)
  ]);
  const branches = properties.get(owner.id);
  const submitted = new Map(app.branches.filter(branch => branch.id != null).map(branch => [branch.id, branch]));
  const knownIds = new Set(branches.map(branch => branch.id));
  return { ...app, branches: [
    ...branches.map(branch => {
      const original = submitted.get(branch.id) || (branch.id == null ? app.branches[0] : null);
      const gallery = original?.galleryImages;
      return {
        ...branch,
        address: branch.address || original?.address,
        barangay: branch.barangay || original?.barangay,
        latitude: branch.latitude ?? original?.latitude,
        longitude: branch.longitude ?? original?.longitude,
        floorCount: branch.floorCount ?? original?.floors,
        declaredRooms: branch.declaredRooms ?? original?.rooms,
        galleryImages: gallery ?? (branch.picture ? [branch.picture] : [])
      };
    }),
    ...app.branches.filter(branch => !knownIds.has(branch.id)).map(branch => ({
      ...branch, declaredRooms: branch.rooms, floorCount: branch.floors, rooms: [],
      totalRooms: branch.rooms || 0
    }))
  ] };
}
