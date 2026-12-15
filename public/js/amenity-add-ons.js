(() => {
  const currency = new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP' });
  const items = value => Array.isArray(value) ? value : [];
  const nameKey = item => item.name.toLowerCase();

  function render(section, offered, selected = []) {
    const selectedByName = new Map(items(selected).map(item => [nameKey(item), item]));
    const choices = new Map(items(offered).map(item => [nameKey(item), item]));
    for (const [name, item] of selectedByName) choices.set(name, item);
    section.hidden = !choices.size;
    section.querySelector('[data-amenity-choices]').replaceChildren(...Array.from(choices.values(), item => {
      const label = document.createElement('label');
      label.className = 'flex items-center gap-2 py-1 text-sm';
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.dataset.amenityChoice = JSON.stringify(item);
      input.checked = selectedByName.has(nameKey(item));
      label.append(input, document.createTextNode(`${item.name} · ${currency.format(item.monthlyPrice)} / month`));
      return label;
    }));
  }

  function selected(section) {
    return [...section.querySelectorAll('[data-amenity-choice]:checked')].map(input => JSON.parse(input.dataset.amenityChoice));
  }

  window.DormMapAmenityAddOns = { render, selected };
})();
