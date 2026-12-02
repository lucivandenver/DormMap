(() => {
  const byId = id => document.getElementById(id);
  const results = byId('allBoardingHouseListings');
  const status = byId('listingResultsStatus');
  const tools = byId('listingMapTools');
  const form = byId('listingFilters');
  const nameInput = byId('listingSearch');
  const suggestions = byId('listingSuggestions');
  const cardsButton = byId('showListingCards');
  const fields = { q: nameInput, barangay: byId('listingBarangay'), type: byId('listingType'),
    min: byId('listingMinPrice'), max: byId('listingMaxPrice'), place: byId('listingPlace') };
  const params = new URLSearchParams(location.search);
  const validId = value => /^(?:bh|owner)-[1-9]\d*$/.test(value || '');
  let selectedListing = validId(params.get('listing')) ? params.get('listing') : '';
  const readFilters = () => Object.fromEntries(Object.entries(fields).map(([key, input]) => [key, input.value.trim()]));
  for (const [key, input] of Object.entries(fields)) {
    const value = params.get(key);
    if (!value) continue;
    if (input.tagName === 'SELECT') input.add(new Option(value, value));
    input.value = value;
  }

  let applied = params.get('apply') === '1' || selectedListing ? {
    ...readFilters(), listing: selectedListing,
    matches: (params.get('matches') || '').split(',').filter(validId),
    availableRates: params.get('rates') === 'available',
    mapOnly: params.get('view') === 'map'
  } : null;
  let houses = [];
  let placeOptions = [];
  let loaded = false;
  let drawVersion = 0;
  let showCards = !applied?.mapOnly;
  let map, pins, popupTopPadding;
  const center = [12.7563, 121.492];
  const placeLookup = new Map();
  const phone = matchMedia('(max-width: 640px)');
  const title = house => [house.propertyName || house.boardingHouseName || 'Boarding House',
    house.branchNumber ? `Branch ${house.branchNumber}` : ''].filter(Boolean).join(' · ');
  const escape = value => String(value ?? '').replace(/[&<>"']/g, char =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));

  tools.open = !phone.matches;
  if (window.L) {
    map = L.map('listingMap', { zoomControl: false }).setView(center, 13);
    L.control.zoom({ position: 'bottomleft' }).addTo(map);
    pins = L.featureGroup().addTo(map);
    dormMapFullMap(L, map, L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19, attribution: '© OpenStreetMap contributors'
    }).addTo(map));
    L.DomEvent.disableClickPropagation(tools);
    L.DomEvent.disableScrollPropagation(tools);
    popupTopPadding = L.point(25, tools.offsetHeight + 25);
    new ResizeObserver(() => {
      popupTopPadding.y = tools.offsetHeight + 25;
    }).observe(tools);
    map.on('popupopen', ({ popup }) => {
      if (!phone.matches || !tools.open) return;
      tools.open = false;
      popupTopPadding.y = tools.offsetHeight + 25;
      popup.update();
    });
  }

  function nearbyPlace(name) {
    if (!placeLookup.has(name)) {
      placeLookup.set(name, fetch('/api/map-place?' + new URLSearchParams({ name, kind: 'institution' })).then(async response => {
        const data = await response.json();
        if (!response.ok || !DormMapSearch.hasCoordinates(data)) throw new Error(data.error || 'Nearby place location unavailable.');
        return data;
      }).catch(error => { placeLookup.delete(name); throw error; }));
    }
    return placeLookup.get(name);
  }

  function closeSuggestions() {
    suggestions.hidden = true;
    nameInput.setAttribute('aria-expanded', 'false');
  }

  function suggestNames() {
    const query = nameInput.value.trim().toLowerCase();
    if (!query || selectedListing) return closeSuggestions();
    const matches = houses.filter(house => title(house).toLowerCase().includes(query) ||
      String(house.boardingHouseName || '').toLowerCase().includes(query));
    suggestions.replaceChildren(...matches.slice(0, 6).map(house => {
      const row = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'block w-full border-b border-slate-100 px-3 py-2 text-left text-sm text-slate-800 hover:bg-emerald-50 focus:bg-emerald-50';
      button.textContent = [title(house), house.barangay].filter(Boolean).join(' · ');
      button.onclick = () => {
        selectedListing = house.id;
        nameInput.value = title(house);
        closeSuggestions();
        nameInput.focus();
      };
      row.append(button);
      return row;
    }));
    suggestions.hidden = !matches.length;
    nameInput.setAttribute('aria-expanded', String(matches.length > 0));
  }

  nameInput.addEventListener('input', () => { selectedListing = ''; suggestNames(); });
  nameInput.addEventListener('focus', suggestNames);
  nameInput.addEventListener('keydown', event => {
    if (event.key === 'ArrowDown' && !suggestions.hidden) {
      event.preventDefault();
      suggestions.querySelector('button')?.focus();
    }
  });
  form.addEventListener('focusout', event => {
    if (event.relatedTarget !== nameInput && !suggestions.contains(event.relatedTarget)) closeSuggestions();
  });
  form.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !suggestions.hidden) {
      event.preventDefault();
      closeSuggestions();
      nameInput.focus();
      closeSuggestions();
    }
  });
  document.addEventListener('pointerdown', event => {
    if (event.target !== nameInput && !suggestions.contains(event.target)) closeSuggestions();
  });

  function updateUrl() {
    const query = new URLSearchParams();
    if (applied) {
      query.set('apply', '1');
      for (const key of Object.keys(fields)) if (applied[key]) query.set(key, applied[key]);
      if (applied.listing) query.set('listing', applied.listing);
    }
    history.replaceState(null, '', location.pathname + (query.size ? '?' + query : '') + location.hash);
  }

  function showDetails(house) {
    const directions = dormMapGoogleDirectionsUrl(house);
    DormMapPublicPropertyDetails.show(house, {
      onDirections: directions ? () => window.open(directions, '_blank', 'noopener,noreferrer') : undefined,
      onInquire: () => location.assign('/register?' + new URLSearchParams({ accountType: 'tenant', listing: house.id }))
    });
  }

  function drawPins(matches, place, focusId, fit) {
    if (!map) return;
    pins.clearLayers();
    let focusedPin;
    for (const house of matches.filter(DormMapSearch.hasCoordinates)) {
      const popup = dormMapListingPopup(house, { onDetails: () => showDetails(house) });
      const marker = L.marker([Number(house.latitude), Number(house.longitude)], {
        icon: dormMapPropertyPin(L, false, house), title: title(house)
      }).addTo(pins).bindPopup(popup, {
        className: 'dormmap-listing-pin-popup', maxWidth: 300,
        autoPanPadding: [25, 25], autoPanPaddingTopLeft: popupTopPadding
      });
      if (house.id === focusId) focusedPin = marker;
    }
    if (place) {
      const label = document.createElement('strong');
      label.textContent = place.name;
      L.marker([Number(place.latitude), Number(place.longitude)]).addTo(pins).bindPopup(label);
    }
    if (!fit) return;
    const bounds = pins.getBounds();
    if (!bounds.isValid()) return void map.setView(center, 13);
    map.fitBounds(bounds, {
      paddingTopLeft: [28, Math.min(tools.offsetHeight + 30, map.getSize().y * .54)],
      paddingBottomRight: [28, 85], maxZoom: 16, animate: false
    });
    focusedPin?.openPopup();
  }

  function renderCard(house) {
    const cover = house.boardingHousePicture || house.galleryImages?.find(Boolean);
    const types = [...new Set([house.propertyType, ...(house.roomTypes || [])].filter(Boolean))];
    const min = Number(house.rentalPriceMin || house.rentPerHead || house.rentPerRoom || 0);
    const max = Number(house.rentalPriceMax || 0);
    const rate = min > 0 ? `₱${min.toLocaleString()}${max > min ? '–₱' + max.toLocaleString() : ''} / month` : 'Contact for price';
    const image = cover ? `<img src="${escape(cover)}" alt="${escape(title(house))}" loading="lazy" class="h-48 w-full object-cover" onerror="this.remove()">` :
      '<div class="flex h-48 items-center justify-center bg-slate-100 text-sm font-semibold text-slate-500">No property photo</div>';
    return `<article id="listing-${escape(house.id)}" tabindex="-1" class="scroll-mt-24 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
      <div class="relative">${image}<span class="absolute left-3 top-3 rounded-full bg-white px-3 py-1 text-xs font-bold text-emerald-900 shadow-sm">✓ Verified</span></div>
      <div class="space-y-3 p-4">
        <div><h2 class="text-lg font-bold text-slate-950">${escape(title(house))}</h2><p class="mt-1 text-sm text-slate-600">${escape(house.barangay || house.boardingHouseAddress || 'Bongabong')}</p></div>
        <p class="text-xs font-medium text-emerald-800">${dormMapCampusDistanceLabel(house) || 'Distance to MinSU unavailable'}</p>
        ${house.rentPerRoomLabel || house.rentPerHeadLabel ? `<p class="text-sm text-slate-700">${escape(dormMapListedRates(house))} / month</p>` : ''}
        <div class="flex flex-wrap gap-2 text-xs"><span class="rounded-full bg-slate-100 px-3 py-1.5 font-semibold text-slate-700">${Number(house.roomsAvailable || 0)} available rooms</span>${types.map(type => `<span class="rounded-full bg-emerald-50 px-3 py-1.5 font-semibold text-emerald-800">${escape(type)}</span>`).join('')}</div>
        ${dormMapListingAmenityChips(house)?.outerHTML || ''}
        <div class="flex items-center justify-between gap-3 border-t border-slate-100 pt-3"><span class="font-bold text-emerald-950">${rate}</span><button type="button" data-listing-details="${escape(house.id)}" class="shrink-0 rounded-full bg-emerald-950 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-800">View details</button></div>
      </div>
    </article>`;
  }

  function updateCardVisibility() {
    results.classList.toggle('hidden', !showCards);
    cardsButton.hidden = !applied?.mapOnly || showCards || !results.querySelector('article');
  }
  cardsButton.onclick = () => {
    showCards = true;
    updateCardVisibility();
    results.scrollIntoView({ block: 'start' });
  };

  async function draw(fit) {
    const version = ++drawVersion;
    if (!loaded) {
      status.textContent = 'Loading listings…';
      return;
    }
    if (!applied) {
      drawPins(houses, null, null, fit);
      const count = houses.length;
      status.textContent = `${count} verified boarding house${count === 1 ? '' : 's'} found.`;
      renderResults(houses);
      return;
    }
    const { q, barangay, type, min, max, place: placeName, listing, matches, availableRates } = applied;
    const minimum = min === '' ? null : Number(min);
    const maximum = max === '' ? null : Number(max);
    let place, error;
    if (minimum < 0 || maximum < 0 || (minimum !== null && maximum !== null && minimum > maximum)) {
      error = 'Enter a valid price range.';
    } else if (placeName) {
      status.textContent = 'Finding the selected nearby place…';
      try { place = await nearbyPlace(placeName); }
      catch (failure) { error = failure.message; }
    }
    if (version !== drawVersion) return;
    let pool = houses;
    if (listing) pool = houses.filter(house => house.id === listing);
    else if (matches.length) {
      const allowed = new Set(matches);
      pool = houses.filter(house => allowed.has(house.id));
    }
    if (availableRates) {
      const inRange = rate => rate > 0 && rate >= (minimum ?? 0) && rate <= (maximum ?? Infinity);
      pool = pool.filter(house => house.roomInventory?.length
        ? house.roomInventory.some(room => room.availableSlots > 0 && inRange(Number(room.rentalPrice)))
        : house.roomsAvailable > 0 && inRange(Number(house.rentPerHead || house.rentPerRoom || house.rentalPriceMin)));
    }
    const filtered = error ? [] : DormMapSearch.filter(pool, { query: listing ? '' : q, barangay, type, minimum, maximum, place });
    drawPins(filtered, place, listing, fit);
    status.textContent = error || `${filtered.length} verified boarding house${filtered.length === 1 ? '' : 's'} found.`;
    renderResults(filtered, !error && !applied.mapOnly ? 'No verified boarding houses match those filters.' : '');
  }

  function renderResults(listings, emptyMessage = 'No verified boarding houses are listed yet.') {
    results.innerHTML = listings.map(renderCard).join('') || (emptyMessage
      ? `<p class="col-span-full rounded-2xl border border-slate-200 bg-white p-6 text-center text-sm text-slate-600">${emptyMessage}</p>` : '');
    updateCardVisibility();
  }

  results.addEventListener('click', event => {
    const button = event.target.closest('[data-listing-details]');
    if (!button) return;
    const house = houses.find(item => item.id === button.dataset.listingDetails);
    if (house) showDetails(house);
  });

  form.addEventListener('submit', event => {
    event.preventDefault();
    closeSuggestions();
    if (phone.matches) tools.open = false;
    applied = { ...readFilters(), listing: selectedListing, matches: [], mapOnly: false };
    showCards = true;
    updateUrl();
    window.DormMapPagination?.reset(results);
    if (loaded) draw(true);
    else refresh(true);
  });
  byId('resetListingFilters').onclick = () => {
    for (const control of Object.values(fields)) control.value = '';
    selectedListing = '';
    applied = null;
    showCards = true;
    closeSuggestions();
    updateUrl();
    window.DormMapPagination?.reset(results);
    if (loaded) draw(true);
    else refresh(true);
  };

  function setOptions(input, options) {
    const value = input.value;
    input.replaceChildren(input.options[0], ...options.map(item => new Option(item, item)));
    if (value && !options.includes(value)) input.add(new Option(value, value));
    input.value = value;
  }
  const distinct = values => [...new Set(values.filter(Boolean))].sort();
  let loading = false;
  let pendingFit = false;
  async function refresh(fit = false) {
    pendingFit ||= fit;
    if (loading) return;
    loading = true;
    try {
      const [catalog, institutions] = await Promise.all([
        fetch('/api/boarding-houses', { cache: 'no-store' }),
        fetch('/api/institutions', { cache: 'no-store' }).catch(() => null)
      ]);
      if (!catalog.ok) throw new Error('Unable to load listings. Please try again in a moment.');
      const data = await catalog.json();
      houses = data.filter(house => house.registrationStatus === 'registered');
      if (institutions?.ok) {
        const data = await institutions.json().catch(() => []);
        placeOptions = distinct(data.map(item => item.name));
      }
      setOptions(fields.barangay, distinct(houses.map(house => house.barangay)));
      setOptions(fields.type, distinct(houses.flatMap(house => [house.propertyType, ...(house.roomTypes || [])])));
      setOptions(fields.place, placeOptions);
      if (selectedListing && !nameInput.value) {
        const selected = houses.find(house => house.id === selectedListing);
        if (selected) nameInput.value = title(selected);
      }
      if (document.activeElement === nameInput) suggestNames();
      const shouldFit = !loaded || pendingFit;
      loaded = true;
      pendingFit = false;
      await draw(shouldFit);
    } catch (error) {
      pendingFit = false;
      status.textContent = error.message;
    } finally {
      loading = false;
    }
  }
  refresh(true);
  const events = new EventSource('/api/landing/events');
  let refreshTimer;
  function scheduleRefresh() {
    if (document.hidden || refreshTimer) return;
    refreshTimer = setTimeout(() => { refreshTimer = null; refresh(); }, 300);
  }
  events.addEventListener('landing-update', () => { if (loaded) scheduleRefresh(); });
  document.addEventListener('visibilitychange', scheduleRefresh);
  setInterval(() => { if (events.readyState !== EventSource.OPEN || !loaded) scheduleRefresh(); }, 30000);
})();
