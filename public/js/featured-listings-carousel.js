(() => {
  window.DormMapFeaturedCarousel = function (viewport, track, controls) {
    const pause = controls.querySelector('[data-carousel-pause]');
    const next = controls.querySelector('[data-carousel-next]');
    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    let paused = motion.matches;
    let visible = false;
    let timer;
    let animation;
    let rendered;
    const cardMarkup = new WeakMap();

    const visibleSlots = () => Number(getComputedStyle(track).getPropertyValue('--featured-slots'));
    const canRotate = () => Boolean(rendered) && track.children.length > visibleSlots();

    function syncCards() {
      const slots = visibleSlots();
      Array.from(track.children).forEach((card, index) => { card.inert = index >= slots; });
      controls.hidden = !canRotate();
      pause.textContent = paused ? 'Play' : 'Pause';
    }

    function schedule() {
      clearTimeout(timer);
      if (!paused && visible && !document.hidden && canRotate() &&
          !viewport.matches(':hover, :focus-within')) {
        timer = setTimeout(() => {
          if (!document.querySelector('dialog[open]')) advance();
          schedule();
        }, 700);
      }
    }

    function advance() {
      if (!canRotate() || animation) return;
      const [first, second] = track.children;
      const distance = second.getBoundingClientRect().left - first.getBoundingClientRect().left;
      if (motion.matches || !track.animate) {
        track.append(first);
        syncCards();
        return;
      }
      animation = track.animate([
        { transform: 'translateX(0)' },
        { transform: `translateX(${-distance}px)` }
      ], { duration: 280, easing: 'ease-in-out' });
      animation.onfinish = () => {
        track.append(first);
        animation = null;
        syncCards();
      };
    }

    function stopAnimation() {
      animation?.cancel();
      animation = null;
    }

    pause.onclick = () => {
      paused = !paused;
      if (paused) stopAnimation();
      syncCards();
      schedule();
    };
    next.onclick = () => {
      paused = true;
      advance();
      syncCards();
      schedule();
    };
    viewport.addEventListener('focusin', stopAnimation);
    for (const event of ['pointerenter', 'pointerleave', 'focusin', 'focusout']) {
      viewport.addEventListener(event, () => requestAnimationFrame(schedule));
    }
    document.addEventListener('visibilitychange', schedule);
    motion.addEventListener('change', () => {
      if (motion.matches) paused = true;
      syncCards();
      schedule();
    });
    new ResizeObserver(() => { syncCards(); schedule(); }).observe(viewport);
    new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      schedule();
    }).observe(viewport);

    return {
      render(markup) {
        if (markup === rendered?.markup) return false;
        const current = track.firstElementChild?.dataset.featuredId;
        const focused = track.contains(document.activeElement) ? document.activeElement : null;
        const template = document.createElement('template');
        template.innerHTML = markup;
        const incoming = [...template.content.children];
        const signature = incoming.map(card => card.dataset.featuredId).join(',');
        let cards = incoming;
        if (rendered?.signature === signature) {
          const byId = new Map([...track.children].map(card => [card.dataset.featuredId, card]));
          cards = incoming.map(card => {
            const existing = byId.get(card.dataset.featuredId);
            if (existing && cardMarkup.get(existing) === card.outerHTML) return existing;
            return card;
          });
          const position = cards.findIndex(card => card.dataset.featuredId === current);
          if (position > 0) cards = [...cards.slice(position), ...cards.slice(0, position)];
        }
        for (const card of incoming) {
          cardMarkup.set(card, card.outerHTML);
        }
        stopAnimation();
        track.replaceChildren(...cards);
        rendered = { signature, markup };
        if (focused?.isConnected) focused.focus({ preventScroll: true });
        syncCards();
        schedule();
        return true;
      }
    };
  };
})();
