(() => {
  const avatarColors = ['#1d4ed8', '#6d28d9', '#be185d', '#92400e', '#0f766e', '#9f1239', '#334155', '#0369a1', '#713f12', '#166534'];

  function profileImage(house) {
    const value = house?.ownerProfilePicture || house?.profilePicture;
    if (typeof value !== 'string' || !value.trim()) return null;
    try {
      const url = new URL(value, window.location.href);
      return ['https:', 'http:'].includes(url.protocol) ? url.href : null;
    } catch { return null; }
  }

  function avatar(house, className) {
    const circle = document.createElement('span');
    circle.className = className;
    const name = [house.fullName, house.ownerName, house.propertyName, house.name]
      .map(value => String(value || '').trim()).find(Boolean) || 'DormMap';
    const identity = String(house.ownerId ?? name.toLowerCase());
    let hue = 0;
    for (const char of identity) hue = (hue * 31 + char.codePointAt(0)) >>> 0;
    circle.textContent = Array.from(name)[0].toUpperCase();
    circle.style.backgroundColor = avatarColors[hue % avatarColors.length];
    const source = profileImage(house);
    if (source) {
      const image = document.createElement('img');
      image.alt = '';
      image.hidden = true;
      image.referrerPolicy = 'no-referrer';
      image.addEventListener('load', () => { image.hidden = false; }, { once: true });
      image.addEventListener('error', () => image.remove(), { once: true });
      circle.append(image);
      image.src = source;
    }
    return circle;
  }

  window.dormMapAdministrativeStatus = property => {
    if (property.isSuspended || property.applicationStatus === 'suspended' || property.branchStatus === 'suspended') return 'suspended';
    if (property.publicMapUnregistered) return 'unregistered';
    if (property.applicationStatus === 'rejected' || property.branchStatus === 'rejected') return 'rejected';
    return ['approved', 'approved_barangay'].includes(property.applicationStatus) &&
      (!property.branchStatus || property.branchStatus === 'approved') ? 'approved' : 'pending';
  };

  window.dormMapPropertyPin = (leaflet, unregistered = false, house) => {
    if (house) {
      const pin = document.createElement('span');
      pin.className = 'dormmap-avatar-pin' + (unregistered ? ' is-unregistered' : '');
      pin.append(avatar(house, 'dormmap-pin-photo'));
      return leaflet.divIcon({
        className: 'dormmap-property-pin', html: pin,
        iconSize: [48, 62], iconAnchor: [24, 61], popupAnchor: [0, -55]
      });
    }
    return leaflet.divIcon({
      className: 'dormmap-property-pin',
      html: `<svg width="32" height="42" viewBox="0 0 32 42" aria-hidden="true"><path d="M16 40C13 35 1 23 1 16a15 15 0 1 1 30 0c0 7-12 19-15 24Z" fill="${unregistered ? '#b91c1c' : '#047857'}" stroke="white" stroke-width="2"/><circle cx="16" cy="15" r="5" fill="white"/></svg>`,
      iconSize: [32, 42], iconAnchor: [16, 40], popupAnchor: [0, -37]
    });
  };

  window.dormMapListingTitle = house => house.propertyName && house.branchNumber
    ? `${house.propertyName} · Branch ${house.branchNumber}`
    : house.boardingHouseName || house.name || 'Boarding house';
  window.dormMapListingLocation = house => {
    const street = String(house.address || house.boardingHouseAddress || '').trim();
    const barangay = String(house.barangay || '').trim();
    const town = house.town || 'Bongabong';
    return [...new Set([street, barangay, town].filter(Boolean))].join(', ');
  };

  // EDCOM II satellite campuses dataset, MinSU Bongabong in Labasan.
  const campus = [12.77191937, 121.4754119];
  window.dormMapCampusDistance = ({ latitude, longitude }) => {
    const coordinates = [latitude, longitude];
    if (!coordinates.every((value, index) => value != null && String(value).trim() &&
      Number.isFinite(Number(value)) && Math.abs(Number(value)) <= (index === 0 ? 90 : 180))) return '';
    const rad = value => Number(value) * Math.PI / 180;
    const [startLat, startLng] = campus.map(rad);
    const [lat, lng] = coordinates.map(rad);
    const a = Math.sin((lat - startLat) / 2) ** 2 +
      Math.cos(startLat) * Math.cos(lat) * Math.sin((lng - startLng) / 2) ** 2;
    return `${(12742 * Math.asin(Math.min(1, Math.sqrt(a)))).toFixed(2)} km from MinSU Bongabong`;
  };

  window.dormMapCampusDistanceLabel = house => {
    const distance = window.dormMapCampusDistance(house);
    return distance ? `📍 ${distance}` : '';
  };

  function parseListingField(value) {
    if (typeof value !== 'string') return value;
    try { return JSON.parse(value); }
    catch { return value; }
  }

  function listingItems(value, delimiter) {
    const items = typeof value === 'string' ? value.split(delimiter) : value;
    if (!Array.isArray(items)) return [];
    return [...new Set(items.filter(item => typeof item === 'string').map(item => item.trim()).filter(Boolean))];
  }

  const amenityCurrency = new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP' });
  window.dormMapListingAmenityChips = house => {
    const amenities = listingItems(parseListingField(house.amenities), /[,;\r\n]+/);
    for (const { name, monthlyPrice } of house.amenityAddOns || []) {
      amenities.push(`${name} · ${amenityCurrency.format(monthlyPrice)}/month add-on`);
    }
    if (!amenities.length) return null;
    const list = document.createElement('ul');
    list.className = 'dormmap-listing-amenities';
    list.setAttribute('aria-label', 'Amenities');
    for (const amenity of amenities) {
      const item = document.createElement('li');
      item.textContent = amenity;
      list.append(item);
    }
    return list;
  };

  const ruleLabels = { curfew: 'Curfew hours', visitors: 'Visitor policy',
    cooking: 'Cooking policy', smoking: 'Smoking & alcohol' };
  window.dormMapListingRules = house => {
    const rules = parseListingField(house.houseRules);
    if (rules && typeof rules === 'object' && !Array.isArray(rules)) {
      return Object.entries(rules).flatMap(([key, value]) => {
        if (typeof value !== 'string' || !value.trim()) return [];
        const label = Object.hasOwn(ruleLabels, key) ? ruleLabels[key] : '';
        return [label ? `${label}: ${value.trim()}` : value.trim()];
      });
    }
    return listingItems(rules, /[\r\n]+/);
  };

  window.dormMapRenderListingFeatures = (container, house) => {
    const amenitiesSection = container.querySelector('[data-listing-amenities]');
    const amenities = window.dormMapListingAmenityChips(house);
    amenitiesSection.querySelector('ul')?.remove();
    if (amenities) amenitiesSection.append(amenities);
    amenitiesSection.hidden = !amenities;

    const rulesSection = container.querySelector('[data-listing-rules]');
    const rules = window.dormMapListingRules(house);
    rulesSection.querySelector('ul').replaceChildren(...rules.map(rule => {
      const item = document.createElement('li');
      item.textContent = rule;
      return item;
    }));
    rulesSection.hidden = !rules.length;
  };

  window.dormMapListedRent = (house, basis) => {
    const field = basis === 'room' ? 'rentPerRoom' : 'rentPerHead';
    const label = house[field + 'Label'];
    if (label) return /^\d/.test(label) ? '₱' + label : label;
    return Number(house[field]) > 0 ? '₱' + Number(house[field]).toLocaleString('en-PH') : '';
  };

  window.dormMapListedRates = house => ['room', 'head'].flatMap(basis => {
    const rate = window.dormMapListedRent(house, basis);
    return rate ? [`${rate} / ${basis}`] : [];
  }).join(' · ');

  window.dormMapGoogleDirectionsUrl = house => {
    const coordinates = [house.latitude, house.longitude];
    if (!coordinates.every((value, index) => value != null && String(value).trim() &&
      Number.isFinite(Number(value)) && Math.abs(Number(value)) <= (index === 0 ? 90 : 180))) return null;
    const url = new URL('https://www.google.com/maps/dir/');
    url.searchParams.set('api', '1');
    url.searchParams.set('destination', coordinates.map(Number).join(','));
    return url.href;
  };

  window.dormMapGoogleDirectionsLink = house => {
    const url = window.dormMapGoogleDirectionsUrl(house);
    if (!url) return null;
    const link = document.createElement('a');
    link.className = 'dormmap-google-directions';
    link.href = url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.title = 'Directions in Google Maps';
    link.setAttribute('aria-label', 'Directions in Google Maps (opens in a new tab)');
    link.innerHTML = '<span aria-hidden="true"></span>';
    return link;
  };

  window.dormMapListingPopup = (house, { onDetails, onDirections, onInquire } = {}) => {
    const popup = document.createElement('article');
    popup.className = 'dormmap-listing-popup';
    const heading = document.createElement('div');
    heading.className = 'dormmap-listing-heading';
    const title = document.createElement('strong');
    title.textContent = window.dormMapListingTitle(house);
    heading.append(avatar(house, 'dormmap-listing-avatar'), title);
    const location = document.createElement('p');
    location.textContent = window.dormMapListingLocation(house);
    const distance = document.createElement('p');
    distance.dataset.mapListingDistance = '';
    distance.className = 'dormmap-listing-distance';
    distance.textContent = window.dormMapCampusDistanceLabel(house) || 'Distance to MinSU Bongabong unavailable';
    distance.title = 'Straight-line distance from MinSU Bongabong';
    const rooms = document.createElement('p');
    rooms.className = 'dormmap-listing-rooms';
    rooms.textContent = `${house.roomsAvailable ?? 0} available rooms`;
    popup.append(heading, location, distance, rooms);
    const rates = window.dormMapListedRates(house);
    if (rates) {
      const rent = document.createElement('p');
      rent.className = 'dormmap-listing-distance';
      rent.textContent = rates + ' / month';
      popup.append(rent);
    }
    const amenities = window.dormMapListingAmenityChips(house);
    if (amenities) popup.append(amenities);
    const actions = document.createElement('div');
    actions.className = 'dormmap-listing-actions';
    const googleDirections = window.dormMapGoogleDirectionsLink(house);
    if (googleDirections) actions.append(googleDirections);
    for (const [label, callback] of [['View Details', onDetails], ['Get Directions', onDirections], ['Inquire', onInquire]]) {
      if (!callback) continue;
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = label;
      if (callback === onDetails) button.className = 'dormmap-listing-details';
      button.addEventListener('click', callback);
      actions.append(button);
    }
    popup.append(actions);
    return popup;
  };
})();
