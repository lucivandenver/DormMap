(() => {
  const escape = value => String(value ?? '').replace(/[&<>"']/g, char =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
  const currency = new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP' });
  const price = amount => Number(amount) > 0 ? currency.format(amount) : '—';
  const photoLabels = ['Outdoor Spaces', 'Living Area', 'Bedroom', 'Dining or Kitchenette', 'Bathroom',
    ...Array.from({ length: 5 }, (_, index) => `Extra Photo ${index + 1}`)];

  window.DormMapOwnerReview = ({ load, canReview = () => false, onDecision, onError, onReturnToApplications }) => {
    const modal = document.getElementById('ownerApplicationReview');
    const element = id => modal.querySelector('#' + id);
    const branchSelect = element('reviewBranchSelect');
    const mapTarget = element('reviewBranchMap');
    const status = element('reviewStatus');
    const content = element('reviewContent');
    const action = element('reviewActionSelect');
    const note = element('reviewNoteInput');
    const submit = element('submitOwnerDecision');
    const applications = element('reviewApplicationsLink');
    let requestVersion = 0;
    let app;
    let map, pin;

    function uploads(id, files) {
      element(id).innerHTML = files.map(([label, url]) => `
        <div class="rounded-xl border border-slate-200 bg-slate-50 p-3">
          <h4 class="text-sm font-semibold">${escape(label)}</h4>
          ${DormMapPreview.render(url, label)}
        </div>`).join('');
    }

    function showBranch(branch) {
      let photos = branch.galleryImages;
      if (typeof photos === 'string') {
        try { photos = JSON.parse(photos); } catch { photos = []; }
      }
      uploads('reviewBranchPhotos', photoLabels.map((label, index) => [label, Array.isArray(photos) ? photos[index] : null])
        .filter(([, url], index) => index < 5 || url));
      const hasPin = branch.latitude != null && branch.longitude != null &&
        Number.isFinite(Number(branch.latitude)) && Number.isFinite(Number(branch.longitude));
      mapTarget.hidden = !hasPin;
      element('reviewBranchLocation').textContent = [
        ...new Set([branch.address, branch.barangay].filter(Boolean)), hasPin ? '' : 'Map pin unavailable'
      ].filter(Boolean).join(' · ');
      element('reviewRoomInventory').innerHTML = `
        <h4 class="font-bold">Room inventory</h4>
        ${Number(branch.rentPerRoom) > 0 || Number(branch.rentPerHead) > 0
          ? `<p>Listed monthly rates · ${price(branch.rentPerRoom)} per room · ${price(branch.rentPerHead)} per person</p>` : ''}
        ${branch.rooms.length ? `<div class="overflow-x-auto rounded-xl border border-slate-200" tabindex="0">
          <table class="w-full text-left" aria-label="Rooms in selected branch">
            <thead class="bg-slate-50"><tr>${['Room', 'Floor', 'Type', 'Capacity', 'Availability', 'Monthly rent'].map(label => `<th scope="col" class="whitespace-nowrap p-2">${label}</th>`).join('')}</tr></thead>
            <tbody>${branch.rooms.map(room => {
              const basis = { bed: 'bedspace', person: 'person', room: 'room' }[room.rentalBasis] || 'room';
              const availability = room.status === 'available' ? (room.availableSlots > 0 ? `${Number(room.availableSlots)} available` : 'Full') : room.status;
              const rent = Number(room.rentalPrice) > 0 ? `${price(room.rentalPrice)} / ${basis}` : '—';
              return `<tr class="border-t">${[room.roomNumber, room.floor || '—', room.roomType || '—', room.capacity, availability, rent].map(value => `<td class="whitespace-nowrap p-2">${escape(value)}</td>`).join('')}</tr>`;
            }).join('')}</tbody>
          </table>
        </div>` : '<p class="text-slate-600">No individual room records are on file for this branch.</p>'}`;
      if (!hasPin || !window.L) return;
      if (!map) {
        map = L.map(mapTarget, { scrollWheelZoom: false });
        L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap contributors' }).addTo(map);
      }
      const point = [Number(branch.latitude), Number(branch.longitude)];
      const icon = dormMapPropertyPin(L, app.publicMapUnregistered, app);
      if (pin) pin.setLatLng(point).setIcon(icon);
      else pin = L.marker(point, { icon }).addTo(map);
      requestAnimationFrame(() => {
        if (!modal.open || mapTarget.hidden) return;
        map.invalidateSize();
        map.setView(pin.getLatLng(), 17);
      });
    }

    function showDetails(selectedBranch) {
      const branchLabel = (branch, index) => index === 0 ? 'Main property' : `Branch ${branch.number || index + 1}`;
      const summary = [app.fullName, app.email, app.contactNumber, app.boardingHouseName, app.barangay,
        ...app.branches.map((branch, index) => `${branchLabel(branch, index)} · ${branch.floorCount ?? '—'} floors · ${branch.totalRooms} rooms`)];
      element('registrationSummary').replaceChildren(...summary.filter(Boolean).map(value => {
        const row = document.createElement('p');
        row.textContent = value;
        return row;
      }));
      const attachment = name => DormMapPreview.attachment(app.supportingDocuments, name);
      uploads('modalDocGrid', [
        ['Government ID', app.validIdPicture || attachment('governmentId')],
        ['Business Permit', app.businessPermit],
        ['Barangay Clearance', app.barangayClearance],
        ['Proof of Ownership', app.proofOfOwnership || attachment('proofOfOwnership')],
        ['Rental Permit', app.rentalPermit],
        ['Sanitation Permit', attachment('sanitationPermit')],
        ['Fire Safety Permit', attachment('fireSafetyPermit')]
      ]);
      branchSelect.replaceChildren(...app.branches.map((branch, index) => new Option(
        [`Branch ${branch.number || index + 1}`, index === 0 ? 'Main property' : '', branch.barangay].filter(Boolean).join(' · '), index
      )));
      const selectedIndex = app.branches.findIndex(branch => branch.id != null && Number(branch.id) === Number(selectedBranch));
      branchSelect.selectedIndex = Math.max(0, selectedIndex);
      showBranch(app.branches[branchSelect.selectedIndex]);
    }

    branchSelect.onchange = () => showBranch(app.branches[Number(branchSelect.value)]);
    element('reviewClose').onclick = () => modal.close();
    applications.onclick = () => {
      modal.close();
      onReturnToApplications?.();
    };
    element('reviewDecisionForm').onsubmit = async event => {
      event.preventDefault();
      if (submit.hidden || submit.disabled || !app) return;
      submit.disabled = true;
      try { await onDecision(app.id, action.value, note.value); }
      catch (error) { onError?.(error); }
      finally { submit.disabled = false; }
    };

    return {
      close: () => modal.close(),
      async open(id, { selectedBranch, fromMap = false } = {}) {
        const version = ++requestVersion;
        content.hidden = true;
        status.hidden = false;
        status.textContent = 'Loading owner details…';
        if (!modal.open) modal.showModal();
        modal.scrollTop = 0;
        try {
          const { data } = await load(id);
          if (version !== requestVersion || !modal.open) return;
          app = data;
          const editable = canReview(app);
          element('reviewDecisionControls').hidden = !editable;
          submit.hidden = !editable;
          note.readOnly = !editable;
          note.value = app.applicationReviewNote || '';
          note.placeholder = editable ? 'Add official inspection notes, required document revisions, or feedback for the owner...' : 'No remarks recorded';
          action.value = 'approve';
          applications.hidden = !fromMap;
          content.hidden = false;
          showDetails(selectedBranch);
          status.hidden = true;
        } catch (error) {
          if (version !== requestVersion || !modal.open) return;
          content.hidden = true;
          status.textContent = error.message;
        }
      }
    };
  };
})();
