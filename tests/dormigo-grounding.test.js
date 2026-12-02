import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDormigoContext } from '../services/dormigoAiService.js';
import { dormigoPriceResults, dormigoCatalogActions } from '../services/dormigoListingActions.js';

test('Dormigo counts verified branches and their real rooms and slots without private payment details', () => {
  const room = { roomType: 'Bedspace', availableSlots: 3, rentalPrice: 1200, rentalBasis: 'bed' };
  const branch = {
    name: 'Bongabong Dorm', registrationStatus: 'registered', barangay: 'Labasan',
    roomsAvailable: 1, availableSlots: 3, roomInventory: [room], gcashNumber: 'private',
    latitude: 12.75, longitude: 121.49
  };
  const snapshot = buildDormigoContext([
    branch,
    { ...branch, name: 'Branch 2', roomsAvailable: 0, availableSlots: 0, roomInventory: [] },
    { ...branch, registrationStatus: 'unregistered' }
  ], [{ name: 'Labasan' }], [
    { name: 'MinSU', latitude: '12.751', longitude: '121.49' },
    { name: 'Far school', latitude: '13', longitude: '121.49' }
  ]);
  assert.equal(snapshot.totalHouses, 2);
  assert.equal(snapshot.totalRoomsAvailable, 1);
  assert.equal(snapshot.totalAvailableSlots, 3);
  assert.equal(snapshot.houses[1].roomsCount, 0);
  assert.equal(snapshot.houses[0].rooms[0].monthlyPrice, 1200);
  assert.equal(snapshot.houses[0].rooms[0].rentalBasis, 'bed');
  assert.deepEqual(snapshot.houses[0].nearbySchools, [{ name: 'MinSU', straightLineKm: 0.11 }]);
  assert.doesNotMatch(JSON.stringify(snapshot), /gcashNumber|private/);
});

test('Dormigo links exact verified listings and groups all matching available prices on the map', () => {
  const house = (id, name, price, slots = 1) => ({
    id, name, barangay: 'Labasan', hasPin: true, rooms: [{ monthlyPrice: price, slots, rentalBasis: 'bed' }]
  });
  const context = { barangays: ['Labasan'], schools: [], houses: [
    house('bh-1', 'Riverside Dorm', 900), house('bh-2', 'Hillside Dorm', 1500),
    house('bh-3', 'Central Dorm', 3000), house('bh-4', 'Full Dorm', 600, 0)
  ] };
  const response = dormigoPriceResults('Affordable boarding houses in Labasan under ₱2,000', context);
  assert.match(response.reply, /2.*registered listings/);
  assert.match(response.reply, /Riverside Dorm.*₱900.*per bed/);
  const [map, first, second] = response.actionCards.map(card => new URL(card.link, 'https://example.test'));
  assert.equal(map.searchParams.get('view'), 'map');
  assert.equal(map.searchParams.get('matches'), 'bh-1,bh-2');
  assert.equal(first.searchParams.get('listing'), 'bh-1');
  assert.equal(second.searchParams.get('listing'), 'bh-2');
  const overBudget = dormigoPriceResults('Show boarding houses above ₱2,000.', context);
  assert.match(overBudget.reply, /Central Dorm/);
  assert.doesNotMatch(overBudget.reply, /Hillside Dorm/);
  assert.equal(dormigoPriceResults('How do I pay with GCash?', context), null);
  assert.equal(dormigoCatalogActions('Try Hillside Dorm.', ['bh-0', 'bh-999'], context).length, 1);
  assert.equal(dormigoCatalogActions('Try Hillside Dorm.', [], context)[0].label, 'Hillside Dorm');
});
