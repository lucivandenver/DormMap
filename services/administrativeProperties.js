import { Op } from 'sequelize';
import { BoardingHouse, OwnerRoom } from '../models/ownerModels.js';
import { boardingHouseCoordinates } from './dormListingService.js';
import { ownerRoomCounts } from './inventorySummaryService.js';
import { branchNumbers, orderBranches } from './propertyBranchesService.js';

export async function administrativeProperties(owners, includeRooms = false) {
  const where = { ownerId: { [Op.in]: owners.map(owner => owner.id) } };
  const [houses, rooms] = await Promise.all([
    BoardingHouse.findAll({ where, attributes: ['id', 'ownerId', 'name', 'address', 'barangay', 'isPrimary', 'approvalStatus',
      'picture', 'latitude', 'longitude', 'mapPin', 'rentPerRoom', 'rentPerHead', 'rentPerRoomLabel', 'rentPerHeadLabel', 'floorCount', 'declaredRooms'], raw: true }),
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
          rentPerHead: house?.rentPerHead ?? (main ? owner.rentPerHead : null),
          rentPerRoomLabel: house?.rentPerRoomLabel ?? (main ? owner.rentPerRoomLabel : null),
          rentPerHeadLabel: house?.rentPerHeadLabel ?? (main ? owner.rentPerHeadLabel : null) })
      };
    })];
  }));
}
