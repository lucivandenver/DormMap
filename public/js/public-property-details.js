(() => {
  const modal = document.getElementById('propertyDetailModal');
  const inquireButton = document.getElementById('detailInquireBtn');
  const directionsButton = document.getElementById('detailDirectionsBtn');
  const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, char =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));

  let detailCarouselSlides = [];
  let detailCarouselCurrentIndex = 0;

  function initDetailCarousel(images) {
    detailCarouselSlides = Array.isArray(images) && images.length > 0 ? images.filter(Boolean) : [];
    detailCarouselCurrentIndex = 0;

    const track = document.getElementById('detailCarouselTrack');
    const prevBtn = document.getElementById('carouselPrevBtn');
    const nextBtn = document.getElementById('carouselNextBtn');
    const counter = document.getElementById('detailCarouselCounter');

    if (!track) return;

    if (detailCarouselSlides.length === 0) {
      // Fallback placeholder slide
      track.innerHTML = `
        <div class="w-full h-full flex-shrink-0 flex flex-col items-center justify-center bg-slate-900 text-slate-400 gap-2 p-4 text-center">
          <svg class="w-12 h-12 text-slate-600" fill="none" stroke="currentColor" viewBox="0 0 24 24"><rect width="18" height="18" x="3" y="3" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/></svg>
          <span class="text-xs font-semibold text-slate-400">No photos uploaded for this boarding house yet</span>
        </div>
      `;
      if (prevBtn) prevBtn.style.display = 'none';
      if (nextBtn) nextBtn.style.display = 'none';
      if (counter) counter.style.display = 'none';
      track.style.transform = 'translateX(0%)';
      return;
    }

    track.innerHTML = detailCarouselSlides.map(({ url, caption }) => `
      <div class="w-full h-full flex-shrink-0 relative bg-slate-950 flex items-center justify-center overflow-hidden">
        <span class="absolute text-sm text-slate-400">Photo unavailable</span>
        <img src="${escapeHtml(url)}" alt="${escapeHtml(caption)}" class="relative w-full h-full object-cover select-none" loading="lazy" onerror="this.hidden = true">
        <div class="absolute top-4 left-16 z-20 px-2.5 py-0.5 rounded-full bg-slate-950/75 text-white text-[10px] font-bold">
          ${escapeHtml(caption)}
        </div>
      </div>
    `).join('');

    const hasMorePhotos = detailCarouselSlides.length > 1;
    if (prevBtn) prevBtn.style.display = hasMorePhotos ? 'flex' : 'none';
    if (nextBtn) nextBtn.style.display = hasMorePhotos ? 'flex' : 'none';
    if (counter) {
      counter.style.display = 'block';
      counter.textContent = `1 / ${detailCarouselSlides.length}`;
    }

    track.style.transform = 'translateX(0%)';
  }

  function moveDetailCarousel(direction) {
    if (detailCarouselSlides.length <= 1) return;
    let newIndex = detailCarouselCurrentIndex + direction;
    if (newIndex < 0) newIndex = detailCarouselSlides.length - 1;
    if (newIndex >= detailCarouselSlides.length) newIndex = 0;
    goToDetailSlide(newIndex);
  }

  function goToDetailSlide(index) {
    if (index < 0 || index >= detailCarouselSlides.length) return;
    detailCarouselCurrentIndex = index;
    const track = document.getElementById('detailCarouselTrack');
    if (track) {
      track.style.transform = `translateX(-${index * 100}%)`;
    }

    // Update counter
    const counter = document.getElementById('detailCarouselCounter');
    if (counter) {
      counter.textContent = `${index + 1} / ${detailCarouselSlides.length}`;
    }
  }

  function show(house, { onInquire, onDirections } = {}) {
    const unregistered = house.registrationStatus === 'unregistered';
    const badge = document.getElementById('detailBadge');
    badge.textContent = unregistered ? 'Unregistered' : 'Registered';
    badge.classList.toggle('bg-red-700', unregistered);
    badge.classList.toggle('bg-emerald-600', !unregistered);
    inquireButton.hidden = !onInquire;
    inquireButton.onclick = onInquire || null;
    directionsButton.hidden = !onDirections;
    directionsButton.onclick = onDirections || null;
    inquireButton.disabled = unregistered;
    inquireButton.querySelector('span').textContent = unregistered ? 'Registration pending' : 'Inquire Now';
    inquireButton.classList.toggle('opacity-50', unregistered);
    const warning = document.getElementById('detailRegistrationStatus');
    warning.hidden = !unregistered;
    warning.textContent = unregistered ? 'UNREGISTERED — Published by the barangay for public information. Applications are unavailable until registration is approved.' : '';

    document.getElementById('detailTitle').textContent = window.dormMapListingTitle(house);
    document.getElementById('detailAddress').textContent = window.dormMapListingLocation(house);
    window.DormPropertyReviews.mount(document.getElementById('detailRating'), house);
    document.getElementById('detailRooms').textContent = (house.roomsAvailable ?? 0) + ' vacant rooms';
    document.getElementById('detailOwner').textContent = house.fullName || 'Registered Owner';
    document.getElementById('detailContact').textContent = house.contactNumber || house.email || 'Not provided';
    document.getElementById('detailPrice').textContent = (() => {
      const declaredRates = dormMapListedRates(house);
      if (declaredRates) return declaredRates + ' / month';
      const min = Number(house.rentalPriceMin);
      const max = Number(house.rentalPriceMax);
      if (min > 0 && max > 0 && min !== max) return `₱${min.toLocaleString()} – ₱${max.toLocaleString()}/mo`;
      if (min > 0) return `₱${min.toLocaleString()}/mo`;
      if (max > 0) return `₱${max.toLocaleString()}/mo`;
      return 'Contact for price';
    })();

    const slides = window.DormBranchGallery.slidesFor(house);
    const photos = [...new Set([house.boardingHousePicture, ...(house.galleryImages || [])].filter(Boolean))];
    initDetailCarousel(slides.length ? slides : photos.map(url => ({
      url, caption: `Branch ${house.branchNumber || 1}`
    })));

    document.getElementById('detailRoomInventory').innerHTML = window.DormRoomDetails.render(house.roomInventory || []);
    const typesArr = Array.isArray(house.roomTypes) && house.roomTypes.length ? house.roomTypes : ['Not specified'];
    document.getElementById('detailRoomTypes').innerHTML = typesArr.map(t => `<span class="bg-emerald-50 text-emerald-800 text-[11px] font-bold px-2.5 py-1 rounded-lg border border-emerald-200/60">${escapeHtml(t)}</span>`).join('');

    const payArr = Array.isArray(house.paymentMethods) && house.paymentMethods.length ? house.paymentMethods : ['Not specified'];
    document.getElementById('detailPayments').innerHTML = payArr.map(p => `<span class="bg-slate-100 text-slate-700 text-[11px] font-bold px-2.5 py-1 rounded-lg border border-slate-200">${escapeHtml(p)}</span>`).join('');

    const callBtn = document.getElementById('detailCallBtn');
    const callText = document.getElementById('detailCallBtnText');
    if (house.contactNumber) {
      callBtn.href = `tel:${house.contactNumber}`;
      if (callText) callText.textContent = `Call ${house.contactNumber}`;
    } else if (house.email) {
      callBtn.href = `mailto:${house.email}`;
      if (callText) callText.textContent = `Email`;
    } else {
      callBtn.href = '#';
      if (callText) callText.textContent = `Contact`;
    }

    const distance = dormMapCampusDistanceLabel(house);
    document.getElementById('detailDistanceBadge').classList.toggle('hidden', !distance);
    document.getElementById('detailDistanceText').textContent = distance;

    window.dormMapRenderListingFeatures(modal, house);
    if (!modal.open) modal.showModal();
    modal.scrollTop = 0;
    document.getElementById('detailBody').scrollTop = 0;
  }

  document.getElementById('carouselPrevBtn').onclick = () => moveDetailCarousel(-1);
  document.getElementById('carouselNextBtn').onclick = () => moveDetailCarousel(1);
  modal.querySelectorAll('[data-close-property-details]').forEach(button => {
    button.onclick = () => modal.close();
  });
  window.DormMapPublicPropertyDetails = { show, close: () => modal.close() };
})();
