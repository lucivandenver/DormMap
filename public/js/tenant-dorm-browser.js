(function () {
  'use strict';
  let listings = [];
  const selected = new Set();
  const saving = new Set();
  let map = null;
  let markerLayer = null;
  let currentMapListings = [];
  const markers = new Map();
  const el = id => document.getElementById(id);
  const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = value => value === null || value === undefined ? 'Ask owner' : `₱${Number(value).toLocaleString('en-PH')}`;
  const rate = item => item.rentalPriceMin === null ? 'Ask owner for price' : `${money(item.rentalPriceMin)}${item.rentalPriceMax !== null && item.rentalPriceMax !== item.rentalPriceMin ? ` – ${money(item.rentalPriceMax)}` : ''} / month`;
  const safeImage = value => {
    if (typeof value !== 'string') return '';
    if (value.startsWith('/uploads/') || value.startsWith('/images/')) return value;
    try { return new URL(value).protocol === 'https:' ? value : ''; } catch { return ''; }
  };
  const title = item => [item.propertyName || item.name, item.branchNumber ? `Branch ${item.branchNumber}` : ''].filter(Boolean).join(' · ');
  const hasLocation = item => item.latitude !== null && item.longitude !== null && Number.isFinite(Number(item.latitude)) && Number.isFinite(Number(item.longitude));
  const activeApplication = item => item.application && ['pending_owner', 'accepted_by_owner', 'confirmed'].includes(item.application.status);
  const searchForm = el('browseSearchForm');
  const searchInput = el('browseSearchInput');
  const suggestionList = el('browseSearchSuggestions');
  const normalize = value => String(value || '').trim().toLowerCase();
  const listingNames = item => [item.name, title(item)].map(normalize);
  let searchQuery = '';
  let searchListingId = '';
  let suggestions = [];
  let highlighted = -1;

  function status(message, error = false) {
    el('browseStatus').textContent = message;
    el('browseStatus').style.color = error ? '#be123c' : '#475569';
  }

  async function loadBrowseBoardingHouses() {
    status('Loading current dorm listings…');
    try {
      // Load the full visible catalog so changing a filter never loses saved cards.
      const response = await fetch('/tenant-dashboard/api/browse-boarding-houses', { cache: 'no-store' });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Unable to load boarding houses.');
      listings = data.boardingHouses || [];
      for (const key of selected) if (!listings.some(item => item.id === key)) selected.delete(key);
      filterBrowseListings();
      if (document.activeElement === searchInput) showSuggestions();
    } catch (error) {
      status(error.message || 'Connection failed. Please try Refresh Dorms.', true);
    }
  }

  function eligibleListings() {
    const barangay = el('browseBarangayFilter').value;
    const rawBudget = el('browseMaxBudget').value;
    const budget = rawBudget === '' ? null : Number(rawBudget);
    if (budget !== null && (!Number.isFinite(budget) || budget < 0)) return null;
    return listings.filter(item =>
      (barangay === 'all' || item.barangay === barangay) &&
      (!el('browseSavedOnly').checked || item.isSaved) &&
      (!el('browseAvailableOnly').checked || item.roomsAvailable > 0) &&
      (budget === null || (item.rentalPriceMin !== null && item.rentalPriceMin <= budget))
    );
  }

  function filterBrowseListings() {
    const eligible = eligibleListings();
    if (!eligible) {
      status('Enter a valid maximum monthly budget.', true);
      return false;
    }
    const filtered = eligible.filter(item => {
      if (searchListingId) return item.id === searchListingId;
      return [item.name, title(item), item.ownerName, item.address, item.barangay]
        .some(value => normalize(value).includes(searchQuery));
    });
    filtered.sort(el('browseSort').value === 'price_asc'
      ? (a, b) => (a.rentalPriceMin ?? Infinity) - (b.rentalPriceMin ?? Infinity) || a.name.localeCompare(b.name)
      : (a, b) => a.name.localeCompare(b.name));
    renderGrid(filtered);
    renderMap(filtered);
    updateComparison();
    const savedCount = listings.filter(item => item.isSaved).length;
    el('browseSavedCount').textContent = savedCount;
    status(`${filtered.length} dorm${filtered.length === 1 ? '' : 's'} found. ${savedCount} saved to your account.`);
    return true;
  }

  function highlightSuggestion(index) {
    highlighted = index;
    for (const [position, option] of Array.from(suggestionList.children).entries()) {
      option.setAttribute('aria-selected', String(position === index));
    }
    const active = suggestionList.children[index];
    if (active) {
      searchInput.setAttribute('aria-activedescendant', active.id);
      active.scrollIntoView({ block: 'nearest' });
    } else searchInput.removeAttribute('aria-activedescendant');
  }

  function closeSuggestions() {
    suggestionList.hidden = true;
    searchInput.setAttribute('aria-expanded', 'false');
    highlightSuggestion(-1);
  }

  function showSuggestions() {
    const query = normalize(searchInput.value);
    if (!query) return closeSuggestions();
    const startsWithQuery = item => listingNames(item).some(name => name.startsWith(query));
    suggestions = (eligibleListings() || [])
      .filter(item => listingNames(item).some(name => name.includes(query)))
      .sort((a, b) => Number(startsWithQuery(b)) - Number(startsWithQuery(a)) || title(a).localeCompare(title(b)))
      .slice(0, 8);
    suggestionList.replaceChildren(...suggestions.map((item, index) => {
      const option = document.createElement('li');
      option.id = `browseSuggestion-${index}`;
      option.dataset.index = index;
      option.setAttribute('role', 'option');
      option.className = 'cursor-pointer rounded-lg px-3 py-2 text-sm hover:bg-emerald-50 aria-selected:bg-emerald-50';
      const label = document.createElement('strong');
      label.textContent = title(item);
      const location = document.createElement('span');
      location.className = 'block text-xs text-slate-600';
      location.textContent = item.barangay || item.address || '';
      option.append(label, location);
      return option;
    }));
    highlightSuggestion(-1);
    suggestionList.hidden = !suggestions.length;
    searchInput.setAttribute('aria-expanded', String(!suggestionList.hidden));
  }

  function applySearch(item) {
    if (item) searchInput.value = title(item);
    searchQuery = normalize(searchInput.value);
    searchListingId = item?.id || '';
    closeSuggestions();
    if (!filterBrowseListings()) return;
    const target = (item && el('browseDormsGrid').querySelector('[data-dorm]')) || el('browseDormsHeading');
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: 'start' });
  }

  function renderGrid(items) {
    const grid = el('browseDormsGrid');
    grid.innerHTML = items.length ? items.map(item => {
      const key = escapeHtml(item.id);
      const picture = safeImage(item.picture);
      const application = activeApplication(item);
      return `<article tabindex="-1" class="scroll-mt-24 bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-sm" data-dorm="${key}">
        <div class="relative h-36 bg-emerald-50 flex items-center justify-center overflow-hidden">
          ${picture ? `<img src="${escapeHtml(picture)}" alt="${escapeHtml(title(item))}" loading="lazy" class="w-full h-full object-cover">` : '<span class="text-emerald-800 font-bold text-sm">DormMap</span>'}
          <span class="absolute top-2 right-2 bg-white rounded-full px-2 py-1 text-xs font-bold">${Number(item.roomsAvailable)} ${Number(item.roomsAvailable) === 1 ? 'room' : 'rooms'} available</span>
        </div>
        <div class="p-4 space-y-3">
          <div><h4 class="font-bold text-slate-900">${escapeHtml(title(item))}</h4><p class="text-xs text-slate-500">${escapeHtml(item.address || item.barangay || 'Address not provided')}</p></div>
          <p class="text-emerald-800 font-bold text-xs">${escapeHtml(rate(item))}<br><span class="font-normal">${escapeHtml(item.pricingLabel || 'Confirm price basis')}</span></p>
          <p class="text-xs text-emerald-800">${window.dormMapCampusDistanceLabel(item) || 'Distance to MinSU unavailable'}</p>
          ${item.rentPerRoomLabel || item.rentPerHeadLabel ? `<p class="text-xs text-slate-700">${escapeHtml(window.dormMapListedRates(item))} / month</p>` : ''}
          <p class="text-xs text-slate-500">${escapeHtml(item.ownerName)} · ${escapeHtml(item.barangay)}</p>
          <p class="text-xs text-slate-600">${escapeHtml(item.propertyType)} · ${item.floorCount || 'Unspecified'} floors · ${Number(item.availableBeds || 0)} bedspaces available</p>
          ${window.dormMapListingAmenityChips(item)?.outerHTML || ''}
          ${window.DormRoomDetails?.render(item.roomInventory) || ''}
          ${application ? `<p class="text-xs font-semibold text-emerald-800">Application: ${escapeHtml(item.application.status.replace(/_/g, ' '))}</p>` : ''}
          <div class="flex gap-2 flex-wrap">
            <button type="button" data-action="save" aria-pressed="${item.isSaved}" ${saving.has(item.id) ? 'disabled' : ''} class="px-3 py-2 rounded-xl border border-emerald-800 text-emerald-900 text-xs font-bold">${saving.has(item.id) ? 'Saving…' : item.isSaved ? '♥ Saved' : '♡ Save dorm'}</button>
            <label class="flex items-center gap-2 text-xs text-slate-700"><input type="checkbox" data-action="compare" ${selected.has(item.id) ? 'checked' : ''}> Compare<span class="sr-only"> ${escapeHtml(title(item))}</span></label>
          </div>
          <div class="flex gap-2 flex-wrap">
            <button type="button" data-action="details" class="px-3 py-2 bg-slate-100 rounded-xl text-xs font-bold">View details</button>
            <button type="button" data-action="map" ${hasLocation(item) && typeof window.L !== 'undefined' ? '' : 'disabled'} class="px-3 py-2 bg-slate-100 rounded-xl text-xs font-bold">${!hasLocation(item) ? 'No map pin' : typeof window.L === 'undefined' ? 'Map unavailable' : 'Map'}</button>
            <button type="button" data-action="inquire" class="flex-1 px-3 py-2 bg-emerald-950 text-white rounded-xl text-xs font-bold">Inquire</button>
            ${application && item.application.status === 'pending_owner' && !item.application.hasReservation && item.establishmentId && item.availableRooms?.length ? '<button type="button" data-action="reserve" class="px-3 py-2 rounded-xl border border-emerald-700 text-xs font-bold text-emerald-800">Request reservation</button>' : ''}
          </div>
        </div>
      </article>`;
    }).join('') : '<p class="col-span-full text-sm text-slate-500 py-8 text-center">No dorms match these filters. Try clearing a filter or saving a dorm first.</p>';
  }

  function showBranchDetails(item) {
    const slides = window.DormBranchGallery.slidesFor(item).filter(slide => safeImage(slide.url));
    const dialog = el('tenantBranchGallery');
    const photo = el('tenantBranchGalleryPhoto');
    const unavailable = el('tenantBranchGalleryUnavailable');
    let index = 0;
    function render() {
      const slide = slides[index];
      photo.hidden = false;
      unavailable.hidden = true;
      photo.src = slide.url;
      photo.alt = slide.caption;
      el('tenantBranchGalleryCaption').textContent = slide.caption;
      el('tenantBranchGalleryCount').textContent = `${index + 1} / ${slides.length}`;
      el('tenantBranchGalleryPrev').disabled = index === 0;
      el('tenantBranchGalleryNext').disabled = index === slides.length - 1;
    }
    photo.onerror = () => { photo.hidden = true; unavailable.hidden = false; };
    el('tenantBranchGalleryTitle').textContent = title(item);
    el('tenantBranchGalleryAddress').textContent = [window.dormMapListingLocation(item), window.dormMapCampusDistanceLabel(item)].filter(Boolean).join(' · ');
    el('tenantBranchRates').textContent = window.dormMapListedRates(item) || rate(item);
    window.DormPropertyReviews.mount(el('tenantBranchGalleryRating'), item);
    el('tenantBranchRooms').innerHTML = window.DormRoomDetails.render(item.roomInventory);
    window.dormMapRenderListingFeatures(dialog, item);
    const preference = el('tenantBranchRoomPreference');
    window.DormRoomDetails.fillPreference(preference, item.roomInventory);
    el('tenantBranchInquire').onclick = () => window.openInquiryModal(item, false, preference.value);
    el('tenantBranchGalleryPrev').onclick = () => { index--; render(); };
    el('tenantBranchGalleryNext').onclick = () => { index++; render(); };
    if (slides.length) render();
    else {
      photo.hidden = true;
      photo.removeAttribute('src');
      unavailable.hidden = false;
      el('tenantBranchGalleryCaption').textContent = '';
      el('tenantBranchGalleryCount').textContent = '';
      el('tenantBranchGalleryPrev').disabled = true;
      el('tenantBranchGalleryNext').disabled = true;
    }
    dialog.showModal();
  }

  function inquire(item) { window.openInquiryModal(item); }

  function renderMap(items) {
    const located = items.filter(hasLocation);
    currentMapListings = located;
    el('browseMapCount').textContent = `${located.length} map pins · ${items.length - located.length} without a pin`;
    if (typeof window.L === 'undefined') {
      el('browseMapCount').textContent = 'Map could not load. You can still browse the cards.';
      return;
    }
    if (!map) {
      map = window.L.map('tenantBrowseMap').setView([12.7192, 121.4719], 13);
      dormMapFullMap(window.L, map, window.L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { attribution: '© OpenStreetMap contributors' }).addTo(map), null, {
        getListings: () => currentMapListings,
        onSelect: item => {
          map.setView([item.latitude, item.longitude], 17);
          markers.get(item.id)?.openPopup();
        },
        onDetails: showBranchDetails,
        onInquire: inquire,
        onDirections: item => {
          window.open(`https://www.openstreetmap.org/directions?to=${Number(item.latitude)},${Number(item.longitude)}`, '_blank', 'noopener');
        }
      });
      markerLayer = window.L.layerGroup().addTo(map);
      map.on('dormmap:expanded', () => {
        if (!currentMapListings.length) return;
        const desktop = map.getContainer().clientWidth > 700;
        map.fitBounds(currentMapListings.map(item => [item.latitude, item.longitude]), {
          paddingTopLeft: desktop ? [380, 40] : [25, 40],
          paddingBottomRight: desktop ? [40, 40] : [25, map.getContainer().clientHeight * .32],
          maxZoom: 16, animate: false
        });
      });
    }
    markerLayer.clearLayers();
    markers.clear();
    located.forEach(item => {
      const popup = window.dormMapListingPopup(item, {
        onDetails: () => showBranchDetails(item),
        onInquire: () => inquire(item)
      });
      const marker = window.L.marker([item.latitude, item.longitude], {
        icon: window.dormMapPropertyPin(window.L, item.registrationStatus === 'unregistered', item),
        title: title(item)
      }).addTo(markerLayer).bindPopup(popup, { className: 'dormmap-listing-pin-popup' });
      marker.on('popupopen', () => {
        map.fire('dormmap:listing-selected', { id: item.id });
      });
      markers.set(item.id, marker);
    });
    map.fire('dormmap:listings-updated');
    map.invalidateSize();
    if (located.length) map.fitBounds(located.map(item => [item.latitude, item.longitude]), { padding: [25, 25], maxZoom: 15 });
  }

  async function toggleSave(item) {
    if (saving.has(item.id)) return;
    saving.add(item.id);
    filterBrowseListings();
    try {
      const response = await fetch(`/tenant-dashboard/api/saved-dorms/${encodeURIComponent(item.id)}`, { method: item.isSaved ? 'DELETE' : 'PUT', headers: { Accept: 'application/json' } });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Unable to save this dorm.');
      item.isSaved = data.isSaved;
      saving.delete(item.id);
      filterBrowseListings();
    } catch (error) {
      saving.delete(item.id);
      filterBrowseListings();
      status(error.message || 'Connection failed. Your saved dorms were not changed.', true);
    }
  }

  function updateComparison() {
    el('browseCompareButton').textContent = `Compare (${selected.size}/3)`;
    el('browseCompareButton').disabled = selected.size < 2;
    el('browseComparisonHint').textContent = selected.size
      ? `Selected: ${listings.filter(item => selected.has(item.id)).map(item => item.name).join(', ')}`
      : 'Select two or three dorms to compare rent, rooms, amenities, and house rules.';
  }

  function plainList(value) {
    try { const parsed = JSON.parse(value); return Array.isArray(parsed) ? parsed.join(', ') : String(value || 'Not provided'); }
    catch { return String(value || 'Not provided'); }
  }

  function showComparison() {
    const items = listings.filter(item => selected.has(item.id));
    if (items.length < 2) return;
    const rows = [
      ['Monthly rent', item => rate(item)], ['Barangay', item => item.barangay || 'Not provided'],
      ['Address', item => item.address || 'Not provided'], ['Available rooms', item => item.roomsAvailable],
      ['Available slots', item => item.availableSlots], ['Amenities', item => plainList(item.amenities)],
      ['House rules', item => plainList(item.houseRules)], ['Owner', item => item.ownerName],
      ['Contact', item => item.ownerContact || 'Not provided'],
    ];
    el('dormCompareTable').innerHTML = `<thead><tr><th scope="col">Details</th>${items.map(item => `<th scope="col">${escapeHtml(title(item))}</th>`).join('')}</tr></thead><tbody>${rows.map(([label, value]) => `<tr><th scope="row">${label}</th>${items.map(item => `<td>${escapeHtml(value(item))}</td>`).join('')}</tr>`).join('')}</tbody>`;
    el('dormCompareDialog').showModal();
  }

  el('browseDormsGrid').addEventListener('click', event => {
    const control = event.target.closest('[data-action]');
    if (!control || control.dataset.action === 'compare') return;
    const item = listings.find(dorm => dorm.id === control.closest('[data-dorm]').dataset.dorm);
    if (!item) return;
    if (control.dataset.action === 'details') showBranchDetails(item);
    if (control.dataset.action === 'save') toggleSave(item);
    if (control.dataset.action === 'inquire') inquire(item);
    if (control.dataset.action === 'reserve') window.openInquiryModal(item, true);
    if (control.dataset.action === 'map') {
      const marker = markers.get(item.id);
      if (marker && map) {
        map.setView(marker.getLatLng(), 16);
        marker.openPopup();
        el('tenantBrowseMap').scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }
  });
  el('browseDormsGrid').addEventListener('change', event => {
    const control = event.target;
    if (control.dataset.action !== 'compare') return;
    const key = control.closest('[data-dorm]').dataset.dorm;
    if (control.checked && selected.size >= 3) {
      control.checked = false;
      status('You can compare up to three dorms. Uncheck one to choose another.', true);
      return;
    }
    if (control.checked) selected.add(key); else selected.delete(key);
    updateComparison();
  });
  el('browseCompareButton').addEventListener('click', showComparison);
  el('browseClearComparison').addEventListener('click', () => { selected.clear(); filterBrowseListings(); });
  searchInput.addEventListener('focus', showSuggestions);
  searchInput.addEventListener('input', () => {
    if (!normalize(searchInput.value) && (searchQuery || searchListingId)) {
      searchQuery = searchListingId = '';
      filterBrowseListings();
    }
    showSuggestions();
  });
  searchInput.addEventListener('keydown', event => {
    if (event.isComposing) return;
    if (event.key === 'Escape' && !suggestionList.hidden) {
      event.preventDefault();
      closeSuggestions();
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (suggestionList.hidden) showSuggestions();
      if (suggestionList.hidden) return;
      event.preventDefault();
      const next = event.key === 'ArrowDown' ? highlighted + 1 : highlighted < 0 ? suggestions.length - 1 : highlighted - 1;
      highlightSuggestion(Math.max(0, Math.min(next, suggestions.length - 1)));
    } else if (event.key === 'Enter' && !suggestionList.hidden && highlighted >= 0) {
      event.preventDefault();
      applySearch(suggestions[highlighted]);
    }
  });
  searchForm.addEventListener('submit', event => { event.preventDefault(); applySearch(); });
  searchForm.addEventListener('focusout', event => { if (!searchForm.contains(event.relatedTarget)) closeSuggestions(); });
  suggestionList.addEventListener('pointerdown', event => { if (event.target.closest('[role="option"]')) event.preventDefault(); });
  suggestionList.addEventListener('click', event => {
    const option = event.target.closest('[role="option"]');
    if (option) applySearch(suggestions[Number(option.dataset.index)]);
  });
  el('browseResetFilters').addEventListener('click', () => {
    searchInput.value = searchQuery = searchListingId = '';
    closeSuggestions();
    el('browseBarangayFilter').value = 'all';
    el('browseMaxBudget').value = '';
    el('browseSort').value = 'name';
    el('browseSavedOnly').checked = false;
    el('browseAvailableOnly').checked = false;
    filterBrowseListings();
  });
  window.loadBrowseBoardingHouses = loadBrowseBoardingHouses;
  window.filterBrowseListings = filterBrowseListings;
})();
