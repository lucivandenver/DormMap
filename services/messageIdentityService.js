import { Op } from 'sequelize';
import { User } from '../models/userModel.js';

export async function namedMessages(rows, currentUserId) {
  const ids = [...new Set(rows.flatMap(row => [row.senderId, row.recipientId]))];
  const users = ids.length ? await User.findAll({
    where: { id: { [Op.in]: ids } }, attributes: ['id', 'fullName', 'boardingHouseName', 'accountType', 'barangay']
  }) : [];
  const byId = new Map(users.map(user => [Number(user.id), user]));
  return rows.map(row => {
    const peerId = Number(row.senderId) === Number(currentUserId) ? row.recipientId : row.senderId;
    const peer = byId.get(Number(peerId));
    return {
      ...row.toJSON(), peerId, peerName: peer?.fullName || 'Former user',
      senderName: byId.get(Number(row.senderId))?.fullName || 'Former user',
      recipientName: byId.get(Number(row.recipientId))?.fullName || 'Former user',
      peerProperty: peer?.boardingHouseName, peerBarangay: peer?.barangay, peerRole: peer?.accountType
    };
  });
}
