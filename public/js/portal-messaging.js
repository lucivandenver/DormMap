(() => {
  const escape = value => String(value ?? '').replace(/[&<>"']/g, char =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
  const emojis = [['😀','Smile'], ['😊','Happy'], ['👍','Thumbs up'], ['🙏','Thank you'], ['👋','Wave'],
    ['❤️','Heart'], ['✅','Check mark'], ['📍','Pin'], ['🏠','House'], ['🎉','Celebrate'], ['📷','Camera'], ['💬','Chat']];
  const fileTypes = ['image/jpeg', 'image/png', 'image/webp'];
  const fail = message => window.DormMapFeedback.show(message, 'error');

  function composer(form, input) {
    const file = form.querySelector('[data-chat-image]');
    const picker = form.querySelector('[data-chat-emojis]');
    const options = form.querySelector('[data-chat-emoji-options]');
    const status = form.querySelector('[data-chat-file-status]');
    const filename = form.querySelector('[data-chat-file-name]');
    const update = () => {
      filename.textContent = file.files[0]?.name || '';
      status.hidden = !file.files.length;
    };
    form.querySelector('[data-chat-attach]').onclick = () => file.click();
    form.querySelector('[data-chat-remove]').onclick = () => { file.value = ''; update(); };
    file.onchange = () => {
      const image = file.files[0];
      if (image && (!fileTypes.includes(image.type) || image.size > 3 * 1024 * 1024)) {
        file.value = '';
        fail('Choose a JPG, PNG, or WebP image up to 3 MB.');
      }
      update();
    };
    for (const [emoji, label] of emojis) {
      const button = document.createElement('button');
      button.type = 'button';
      button.setAttribute('aria-label', label);
      button.className = 'flex h-7 w-7 items-center justify-center rounded hover:bg-emerald-50';
      button.textContent = emoji;
      button.onclick = () => {
        const start = input.selectionStart ?? input.value.length;
        const end = input.selectionEnd ?? start;
        if (input.value.length - (end - start) + emoji.length <= input.maxLength) {
          input.setRangeText(emoji, start, end, 'end');
        }
        picker.open = false;
        input.focus();
      };
      options.append(button);
    }
    picker.addEventListener('keydown', event => {
      if (event.key === 'Escape') {
        picker.open = false;
        picker.querySelector('summary').focus();
      }
    });
    return {
      payload(fields) {
        const message = input.value.trim();
        const image = file.files[0];
        if (!message && !image) return null;
        const data = new FormData();
        for (const [key, value] of Object.entries({ ...fields, message })) if (value != null) data.append(key, value);
        if (image) data.append('image', image);
        return data;
      },
      reset() {
        input.value = '';
        file.value = '';
        picker.open = false;
        update();
      }
    };
  }

  function imageMarkup(url) {
    if (!/^\/documents\/[a-f0-9-]{36}\/message\.(jpg|png|webp)$/i.test(url || '')) return '';
    return `<a class="block" href="${url}" target="_blank" rel="noopener" aria-label="Open attached image"><img src="${url}" alt="Message attachment" loading="lazy" class="max-h-60 max-w-full rounded-lg object-contain"></a>`;
  }

  function inbox(root, endpoint) {
    const get = name => root.querySelector('[data-inbox-' + name + ']');
    const list = get('list');
    const search = get('search');
    const chat = get('messages');
    const form = get('composer');
    const input = get('text');
    const attachments = composer(form, input);
    const base = new Map();
    let messages = [];
    let active = null;
    let loading;
    let sending = false;
    const smallScreen = matchMedia('(max-width: 639px)');
    const roleLabels = { tenant: 'Tenant', boarding_house_owner: 'Property owner', barangay: 'Barangay official',
      bplo_admin: 'BPLO', super_admin: 'BPLO' };
    const description = peer => peer.property || [roleLabels[peer.role], peer.barangay].filter(Boolean).join(' · ');

    function renderList() {
      const query = search.value.trim().toLowerCase();
      const peers = [...base.values()].filter(peer => [peer.name, description(peer)].some(value => value?.toLowerCase().includes(query)));
      list.innerHTML = peers.map(peer => `
        <button type="button" data-peer="${Number(peer.id)}" aria-current="${active === peer.id ? 'true' : 'false'}"
          class="block w-full px-3.5 py-3 text-left hover:bg-slate-100 ${active === peer.id ? 'border-l-2 border-emerald-600 bg-emerald-50' : ''}">
          <span class="block truncate text-sm font-bold text-slate-900">${escape(peer.name)}</span>
          <span class="block truncate text-xs text-emerald-800">${escape(description(peer))}</span>
          <span class="block truncate text-xs text-slate-500">${escape(peer.latest?.message || (peer.latest?.attachmentUrl ? 'Photo' : ''))}</span>
        </button>`).join('') || `<p class="p-4 text-sm text-slate-500">${query ? 'No matching chats.' : 'No contacts yet.'}</p>`;
    }

    function renderChat() {
      const peer = base.get(active);
      if (!peer) return;
      get('peer').textContent = peer.name;
      get('property').textContent = description(peer);
      const conversation = messages.filter(message => Number(message.peerId) === active).reverse();
      const atBottom = chat.scrollHeight - chat.clientHeight - chat.scrollTop < 45;
      chat.innerHTML = conversation.map(message => {
        const incoming = Number(message.senderId) === active;
        const image = imageMarkup(message.attachmentUrl);
        return `<article class="flex flex-col ${incoming ? 'items-start' : 'items-end'}">
          <div class="max-w-[82%] space-y-1 rounded-2xl px-3 py-2 text-sm ${incoming ? 'bg-slate-100 text-slate-900' : 'bg-emerald-950 text-white'}">
            ${message.subject ? `<p class="break-words font-bold">${escape(message.subject)}</p>` : ''}
            ${message.message ? `<p class="whitespace-pre-wrap break-words">${escape(message.message)}</p>` : ''}
            ${image}
          </div>
          <time datetime="${escape(message.createdAt)}" class="mt-0.5 text-[10px] text-slate-500">${new Date(message.createdAt).toLocaleString('en-PH', { dateStyle:'short', timeStyle:'short' })}</time>
        </article>`;
      }).join('') || '<p class="p-3 text-sm text-slate-500">No messages in this chat yet.</p>';
      if (atBottom) chat.scrollTop = chat.scrollHeight;
    }

    async function request(options) {
      const response = await fetch(endpoint, options);
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Unable to load messages.');
      return data;
    }

    async function load() {
      if (loading) return loading;
      loading = request().then(({ data, contacts }) => {
        messages = data;
        base.clear();
        for (const message of messages) {
          const id = Number(message.peerId);
          if (!base.has(id)) base.set(id, { id, name: message.peerName, property: message.peerProperty,
            role: message.peerRole, barangay: message.peerBarangay, latest: message });
        }
        for (const peer of contacts || []) {
          const id = Number(peer.id);
          if (!base.has(id)) base.set(id, { id, name: peer.fullName, property: peer.boardingHouseName,
            role: peer.accountType, barangay: peer.barangay });
        }
        renderList();
        renderChat();
      }).catch(error => fail(error.message)).finally(() => { loading = null; });
      return loading;
    }

    search.oninput = () => {
      window.DormMapPagination?.reset(list);
      renderList();
    };
    list.onclick = event => {
      const button = event.target.closest('[data-peer]');
      if (!button || sending) return;
      const id = Number(button.dataset.peer);
      if (active !== id) {
        form.reset();
        attachments.reset();
      }
      active = id;
      if (smallScreen.matches) {
        get('list-pane').classList.add('hidden');
        get('chat-pane').classList.add('flex');
        get('chat-pane').classList.remove('hidden');
      }
      form.hidden = false;
      window.DormMapPagination?.reset(chat);
      renderList();
      renderChat();
      chat.scrollTop = chat.scrollHeight;
    };
    get('back').onclick = () => {
      if (sending) return;
      get('list-pane').classList.remove('hidden');
      get('chat-pane').classList.add('hidden');
      get('chat-pane').classList.remove('flex');
      search.focus();
    };
    smallScreen.addEventListener('change', event => {
      if (event.matches && active === null) return;
      get('list-pane').classList.remove('hidden');
      get('chat-pane').classList.add('hidden');
      get('chat-pane').classList.remove('flex');
    });
    form.onsubmit = async event => {
      event.preventDefault();
      if (sending || !active) return;
      const payload = attachments.payload({ recipientId: active, subject: get('subject')?.value });
      if (!payload) return;
      const button = form.querySelector('[type=submit]');
      sending = button.disabled = true;
      try {
        await request({ method: 'POST', body: payload });
        form.reset();
        attachments.reset();
        if (loading) await loading;
        await load();
        chat.scrollTop = chat.scrollHeight;
      } catch (error) { fail(error.message); }
      finally { sending = button.disabled = false; }
    };
    return { load };
  }

  window.DormMapMessages = { composer, imageMarkup, inbox };
})();
