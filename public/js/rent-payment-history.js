(() => {
  const currency = new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP' });

  window.renderRentInstallments = (list, installments = []) => {
    list.replaceChildren(...(installments || []).map(({ amount, method, paidDate, reference }) => {
      const row = document.createElement('li');
      row.className = 'flex flex-wrap justify-between gap-x-3 border-t border-slate-200 py-2';
      const summary = document.createElement('span');
      summary.textContent = [method === 'Cash' ? 'Cash on Hand' : method, paidDate].filter(Boolean).join(' · ');
      const received = document.createElement('strong');
      received.textContent = currency.format(amount);
      row.append(summary, received);
      if (reference) {
        const receipt = document.createElement('small');
        receipt.className = 'w-full break-words text-slate-600';
        receipt.textContent = `Reference ${reference}`;
        row.append(receipt);
      }
      return row;
    }));
  };
})();
