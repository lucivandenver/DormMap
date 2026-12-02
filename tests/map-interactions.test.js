import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { ownerPaymentConfig, validatePaymentMethods } from '../services/ownerPaymentConfig.js';

class Element {
  constructor(tag = 'div') {
    this.tagName = tag;
    this.children = [];
    this.dataset = {};
    this.style = {};
    this.attributes = {};
    this.events = {};
    this.selectors = new Map();
    this.classList = { toggle() {} };
    this.isConnected = true;
  }
  append(...nodes) {
    for (const node of nodes) {
      if (node.parent) node.remove();
      this.children.push(node);
      node.parent = this;
    }
  }
  before(node) {
    const index = this.parent.children.indexOf(this);
    this.parent.children.splice(index, 0, node);
    node.parent = this.parent;
  }
  replaceWith(node) {
    const parent = this.parent;
    const index = parent.children.indexOf(this);
    node.remove();
    parent.children[index] = node;
    node.parent = parent;
    this.parent = null;
  }
  remove() {
    if (this.parent) this.parent.children = this.parent.children.filter(node => node !== this);
    this.parent = null;
  }
  replaceChildren() { this.children = []; }
  querySelector(selector) {
    if (!this.selectors.has(selector)) this.selectors.set(selector, new Element());
    return this.selectors.get(selector);
  }
  setAttribute(key, value) { this.attributes[key] = value; }
  addEventListener(name, callback) { this.events[name] = callback; }
  showModal() { this.open = true; }
  close() { this.open = false; this.events.close?.(); }
  focus() {}
}

function fixture(cartoKey = '', mapTilerKey = '') {
  const body = new Element('body');
  const original = new Element();
  const container = new Element();
  body.append(original);
  original.append(container);
  const layers = new Set();
  const events = new Map();
  let wheel = false;
  let zoom = 13;
  let zoomPosition = 'topleft';
  const map = {
    getContainer: () => container,
    getZoom: () => zoom,
    setView(point, level) { this.center = point; zoom = level; },
    scrollWheelZoom: {
      enabled: () => wheel, enable: () => { wheel = true; }, disable: () => { wheel = false; }
    },
    zoomControl: { getPosition: () => zoomPosition, setPosition: value => { zoomPosition = value; } },
    addLayer(layer) { layers.add(layer); layer.map = this; },
    removeLayer(layer) { layers.delete(layer); },
    invalidateSize() {},
    on(name, callback) { events.set(name, callback); },
    off(name) { events.delete(name); },
    fire(name, event) { events.get(name)?.(event); }
  };
  const tiles = [];
  const leaflet = {
    tileLayer(url, options) {
      const layer = {
        url, options,
        on(value) { this.events = value; }, off() {},
        addTo(target) { target.addLayer(this); return this; },
        remove() { this.map?.removeLayer(this); }
      };
      tiles.push(layer);
      return layer;
    },
    control() { return { addTo() {}, remove() {} }; },
    circleMarker(point) {
      return {
        point, setLatLng(value) { this.point = value; },
        addTo(target) { target.addLayer(this); return this; },
        bindPopup(text) { this.text = text; return this; },
        openPopup() {}
      };
    },
    DomUtil: { create: () => new Element() },
    DomEvent: { disableClickPropagation() {} },
    divIcon: options => options,
    latLng: (lat, lng) => ({ lat, lng, distanceTo: () => 2750 })
  };
  const context = {
    window: { location: { href: 'https://dormmap.example/' }, addEventListener() {}, removeEventListener() {} },
    document: { body, querySelector: selector => ({ content: selector.includes('dormmap-carto-basemap-key') ? cartoKey : mapTilerKey }), createElement: tag => new Element(tag), createComment: () => new Element() },
    navigator: { geolocation: { getCurrentPosition: resolve => resolve({ coords: { latitude: 12.72, longitude: 121.47 } }) } },
    URL, Date, Promise, WeakMap, Map, Number, String,
    requestAnimationFrame: callback => callback(),
    ResizeObserver: class { observe() {} disconnect() {} }
  };
  vm.createContext(context);
  for (const name of ['property-pin', 'full-map', 'branch-gallery']) {
    vm.runInContext(fs.readFileSync(new URL('../public/js/' + name + '.js', import.meta.url), 'utf8'), context);
  }
  return { context, map, leaflet, body, original, container, layers, tiles };
}

test('full map and satellite switches keep listing markers and restore the preview container', () => {
  const { context, map, leaflet, body, original, container, layers, tiles } = fixture('', 'dummy-maptiler-key');
  const street = leaflet.tileLayer('street').addTo(map);
  const marker = { id: 'boarding-house-marker' };
  map.addLayer(marker);
  const open = context.window.dormMapFullMap(leaflet, map, street);
  open(new Element('button'));
  const dialog = body.children.find(node => node.tagName === 'dialog');
  assert.equal(dialog.open, true);
  assert.doesNotMatch(dialog.innerHTML, /dormmap-map-sidebar/);
  assert.equal(map.scrollWheelZoom.enabled(), true);
  assert.equal(map.zoomControl.getPosition(), 'topright');
  assert.notEqual(container.parent, original);
  assert.equal(context.window.dormMapMapStatus(map, 'Finding a driving route…'), true);
  assert.equal(dialog.querySelector('.dormmap-map-status').textContent, 'Finding a driving route…');
  assert.equal(dialog.open, true);

  dialog.querySelector('[data-satellite]').onclick();
  const satellite = tiles.find(layer => layer.url.includes('satellite-v4'));
  assert.ok(layers.has(satellite));
  assert.match(satellite.url, /key=dummy-maptiler-key/);
  assert.equal(satellite.options.maxZoom, 21);
  assert.equal(satellite.options.tileSize, 512);
  assert.equal(satellite.options.zoomOffset, -1);
  assert.ok(!tiles.some(layer => layer.url.includes('cartocdn.com')));
  assert.ok(layers.has(marker));
  dialog.querySelector('[data-street]').onclick();
  assert.ok(layers.has(street));
  assert.ok(layers.has(marker));

  dialog.querySelector('[data-satellite]').onclick();
  satellite.events.tileerror();
  satellite.events.load({ target: satellite });
  const backup = tiles.find(layer => layer.url.includes('World_Imagery'));
  assert.ok(layers.has(backup));
  assert.ok(!layers.has(satellite));
  assert.ok(!tiles.some(layer => layer.url.includes('s2cloudless')));
  backup.events.tileerror();
  backup.events.load({ target: backup });
  assert.ok(layers.has(street));
  assert.match(dialog.querySelector('[role="status"]').textContent, /Satellite imagery could not load/);

  dialog.close();
  assert.equal(context.window.dormMapMapStatus(map, 'Done'), false);
  assert.equal(container.parent, original);
  assert.equal(map.scrollWheelZoom.enabled(), false);
  assert.equal(map.zoomControl.getPosition(), 'topleft');
  assert.ok(layers.has(street));
  assert.ok(layers.has(marker));
});

test('location focuses the map and reuses one location marker', async () => {
  const { context, map, leaflet, layers } = fixture();
  await context.window.dormMapLocate(leaflet, map);
  assert.equal(map.getZoom(), 16);
  assert.equal(map.center.join(','), '12.72,121.47');
  const [pin] = layers;
  assert.equal(pin.text, 'Your current location');
  context.navigator.geolocation.getCurrentPosition = resolve => resolve({ coords: { latitude: 12.73, longitude: 121.48 } });
  await context.window.dormMapLocate(leaflet, map);
  assert.equal(layers.size, 1);
  assert.equal(pin.point.join(','), '12.73,121.48');
});

test('satellite is selectable without a MapTiler key', () => {
  const { context, map, leaflet, layers, body, tiles } = fixture();
  const street = leaflet.tileLayer('street').addTo(map);
  context.window.dormMapFullMap(leaflet, map, street)(new Element('button'));
  const dialog = body.children.find(node => node.tagName === 'dialog');
  dialog.querySelector('[data-satellite]').onclick();
  assert.ok(layers.has(tiles.find(layer => layer.url.includes('World_Imagery'))));
  assert.ok(!tiles.some(layer => layer.url.includes('api.maptiler.com')));
});

test('configured Voyager preserves pins, switches layers and falls back to Street on tile failure', () => {
  const { context, map, leaflet, body, layers, tiles } = fixture('dummy&carto+key', 'dummy-maptiler-key');
  const street = leaflet.tileLayer('street').addTo(map);
  const marker = { id: 'boarding-house-marker' };
  map.addLayer(marker);
  context.window.dormMapFullMap(leaflet, map, street)(new Element('button'));
  const dialog = body.children.find(node => node.tagName === 'dialog');
  const voyager = tiles.find(layer => layer.url.includes('/voyager/'));
  assert.equal(voyager.url, 'https://basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}.png?key=dummy%26carto%2Bkey');
  assert.match(voyager.options.attribution, /OpenStreetMap contributors.*CARTO/);

  const voyagerButton = dialog.querySelector('[data-voyager]');
  const satelliteButton = dialog.querySelector('[data-satellite]');
  voyagerButton.onclick();
  assert.ok(layers.has(voyager));
  assert.ok(layers.has(marker));
  assert.equal(voyagerButton.attributes['aria-pressed'], 'true');
  assert.equal(satelliteButton.attributes['aria-pressed'], 'false');
  satelliteButton.onclick();
  assert.ok(!layers.has(voyager));
  assert.equal(satelliteButton.attributes['aria-pressed'], 'true');
  voyagerButton.onclick();
  voyager.events.tileerror();
  voyager.events.load({ target: voyager });
  assert.ok(layers.has(street));
  assert.ok(layers.has(marker));
  assert.match(dialog.querySelector('[role="status"]').textContent, /Showing Street view/);
  voyagerButton.onclick();
  dialog.close();
  assert.ok(layers.has(street));
  assert.ok(!layers.has(voyager));
});

test('listing pins use owner photos and popups show campus distance and declared rents without GPS', () => {
  const { context, leaflet } = fixture();
  const house = {
    ownerId: 15, propertyName: 'Sample House', branchNumber: 2, fullName: 'Sample Owner',
    ownerProfilePicture: 'https://lh3.googleusercontent.com/owner',
    barangay: 'Labasan', town: 'Bongabong', latitude: 12.774, longitude: 121.47, rentPerRoomLabel: '2500-4800'
  };
  const pin = context.window.dormMapPropertyPin(leaflet, false, house);
  const avatar = pin.html.children[0];
  const image = avatar.children[0];
  assert.equal(image.src, house.ownerProfilePicture);
  assert.equal(image.hidden, true);
  assert.equal(avatar.textContent, 'S');
  image.events.load();
  assert.equal(image.hidden, false);
  image.events.error();
  assert.equal(avatar.children.length, 0);
  const sameOwner = context.window.dormMapPropertyPin(leaflet, false, { ...house, branchNumber: 3 });
  const otherOwner = context.window.dormMapPropertyPin(leaflet, false, { ...house, ownerId: 16 });
  assert.equal(sameOwner.html.children[0].style.backgroundColor, avatar.style.backgroundColor);
  assert.notEqual(otherOwner.html.children[0].style.backgroundColor, avatar.style.backgroundColor);
  assert.equal(context.window.dormMapListingTitle(house), 'Sample House · Branch 2');
  assert.equal(context.window.dormMapListingLocation(house), 'Labasan, Bongabong');
  assert.equal(context.window.dormMapListingLocation({ ...house, address: 'Purok 2, Main Street' }), 'Purok 2, Main Street, Labasan, Bongabong');
  const unregistered = context.window.dormMapPropertyPin(leaflet, true, house);
  assert.match(unregistered.html.className, /is-unregistered/);
  const popup = context.window.dormMapListingPopup({
    ...house, amenities: '["Wi-Fi", "Shared kitchen", " Wi-Fi "]', houseRules: '{"curfew":"10 PM"}'
  }, { onDetails() {} });
  const [directions, details] = popup.children.at(-1).children;
  assert.equal(new URL(directions.href).searchParams.get('destination'), '12.774,121.47');
  assert.equal(directions.target, '_blank');
  assert.equal(details.textContent, 'View Details');
  assert.equal(context.window.dormMapGoogleDirectionsUrl({ latitude: '', longitude: 121.47 }), null);
  assert.equal(popup.children.find(node => 'mapListingDistance' in node.dataset).textContent, '📍 0.63 km from MinSU Bongabong');
  const amenities = popup.children.find(node => node.className === 'dormmap-listing-amenities');
  assert.deepEqual(amenities.children.map(item => item.textContent), ['Wi-Fi', 'Shared kitchen']);
  assert.ok(!popup.children.some(node => node.textContent?.includes('10 PM')));
  assert.equal(context.window.dormMapCampusDistance({ latitude: null, longitude: 121.47 }), '');
  assert.equal(context.window.dormMapListedRates(house), '₱2500-4800 / room');
});

test('listing details display structured and legacy owner house rules', () => {
  const { context } = fixture();
  const rules = context.window.dormMapListingRules;
  assert.deepEqual(Array.from(rules({ houseRules: '{"curfew":"10 PM","visitors":"  ","cooking":"Common kitchen only"}' })),
    ['Curfew hours: 10 PM', 'Cooking policy: Common kitchen only']);
  assert.deepEqual(Array.from(rules({ houseRules: 'No smoking, including vaping.\r\nQuiet after 10 PM.' })),
    ['No smoking, including vaping.', 'Quiet after 10 PM.']);
  assert.deepEqual(Array.from(rules({ houseRules: '["No smoking", "No smoking"]' })), ['No smoking']);
  assert.deepEqual(Array.from(rules({ houseRules: null })), []);
});

test('public photo captions show the branch while stored category labels stay available', () => {
  const { context } = fixture();
  const listing = { branchNumber: 1, branchGalleries: [{
    branchNumber: 1, photos: [{ url: '/uploads/photo.jpg', label: 'Bathroom' }]
  }] };
  const slides = context.window.DormBranchGallery.slidesFor(listing);
  assert.equal(slides[0].caption, 'Branch 1');
  assert.equal(listing.branchGalleries[0].photos[0].label, 'Bathroom');
});

test('deferred registration keeps selected methods while dashboard setup still requires a GCash QR', () => {
  assert.deepEqual(validatePaymentMethods(['Cash', 'GCash'], false, { requireQr: false }), ['Cash', 'GCash']);
  assert.throws(() => validatePaymentMethods(['Cash', 'GCash'], false), /Upload your GCash QR/);
  const config = ownerPaymentConfig({ paymentMethods: '["Cash","GCash"]' });
  assert.deepEqual(config.selectedMethods, ['Cash', 'GCash']);
  assert.deepEqual(config.methods, ['Cash']);
});
