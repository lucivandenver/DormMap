(() => {
  const speed = 28; // CSS pixels per second, measured from the reference recording.

  window.DormMapFeaturedCarousel = function (viewport, track) {
    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    const cardMarkup = new WeakMap();
    let rendered;
    let visible = false;
    let hovering = false;
    let offset = 0;
    let stride = 0;
    let cardWidth = 0;
    let viewportWidth = 0;
    let frame;
    let previousTime;
    let startTime;
    let started = false;

    function positionCards() {
      track.style.transform = offset ? `translate3d(${-offset}px, 0, 0)` : '';
      for (const [index, card] of Array.from(track.children).entries()) {
        const left = index * stride - offset;
        const hidden = !motion.matches && stride > 0 && (left >= viewportWidth || left + cardWidth <= 0);
        if (card.inert !== hidden) card.inert = hidden;
      }
    }

    function canMove() {
      return rendered && stride > 0 && viewportWidth > 0 &&
        (track.children.length - 1) * stride + cardWidth > viewportWidth + 0.5 &&
        visible && !motion.matches && !document.hidden && !hovering &&
        !viewport.matches(':focus-within') && !document.querySelector('dialog[open]');
    }

    function tick(now) {
      frame = undefined;
      if (!started) {
        startTime ??= now + 700;
        started = now >= startTime;
      }
      if (started && previousTime !== undefined) {
        offset += Math.min(now - previousTime, 100) * speed / 1000;
        // Reuse the first real card once it has fully exited, including its gap.
        while (offset >= stride) {
          track.append(track.firstElementChild);
          offset -= stride;
        }
        positionCards();
      }
      previousTime = now;
      frame = requestAnimationFrame(tick);
    }

    function updateAnimation() {
      if (canMove()) {
        frame ??= requestAnimationFrame(tick);
      } else {
        cancelAnimationFrame(frame);
        frame = previousTime = startTime = undefined;
      }
    }

    function measure() {
      const [first, second] = track.children;
      viewportWidth = viewport.clientWidth;
      cardWidth = first?.getBoundingClientRect().width || 0;
      const newStride = second ? second.getBoundingClientRect().left - first.getBoundingClientRect().left : 0;
      // Keep the same fraction of the card in view when the layout changes.
      offset = stride ? offset / stride * newStride : 0;
      stride = newStride;
      if (motion.matches || (track.children.length - 1) * stride + cardWidth <= viewportWidth + 0.5) offset = 0;
      positionCards();
      updateAnimation();
    }

    viewport.addEventListener('pointerenter', event => {
      if (event.pointerType !== 'mouse') return;
      hovering = true;
      updateAnimation();
    });
    viewport.addEventListener('pointerleave', () => {
      hovering = false;
      updateAnimation();
    });
    viewport.addEventListener('focusin', event => {
      if (!motion.matches && event.target.matches(':focus-visible')) {
        const card = event.target.closest('[data-featured-id]');
        if (card) {
          const left = card.getBoundingClientRect().left - viewport.getBoundingClientRect().left;
          if (left < 0) offset = Math.max(0, offset + left);
          else if (left + cardWidth > viewportWidth) offset = Math.min(stride, offset + left + cardWidth - viewportWidth);
          positionCards();
        }
      }
      updateAnimation();
    });
    viewport.addEventListener('focusout', () => queueMicrotask(updateAnimation));
    document.addEventListener('visibilitychange', updateAnimation);
    motion.addEventListener('change', measure);
    new ResizeObserver(measure).observe(viewport);
    new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      updateAnimation();
    }).observe(viewport);
    new MutationObserver(updateAnimation).observe(document.body, {
      subtree: true, attributes: true, attributeFilter: ['open']
    });

    return {
      render(markup) {
        if (markup === rendered?.markup) return false;
        const focusedCard = document.activeElement.closest('[data-featured-id]');
        const template = document.createElement('template');
        template.innerHTML = markup;
        const incoming = [...template.content.children];
        const signature = incoming.map(card => card.dataset.featuredId).join(',');
        let cards = incoming;
        if (rendered?.signature === signature) {
          const replacements = new Map(incoming.map(card => [card.dataset.featuredId, card]));
          cards = Array.from(track.children, card => {
            const replacement = replacements.get(card.dataset.featuredId);
            return cardMarkup.get(card) === replacement.outerHTML ? card : replacement;
          });
        } else {
          offset = 0;
          startTime = undefined;
          started = false;
          viewport.scrollLeft = 0;
        }
        for (const card of incoming) cardMarkup.set(card, card.outerHTML);
        track.replaceChildren(...cards);
        rendered = { signature, markup };
        measure();
        if (focusedCard) {
          const card = cards.find(item => item.dataset.featuredId === focusedCard.dataset.featuredId);
          card?.querySelector('[data-featured-details]')?.focus({ preventScroll: true });
        }
        return true;
      }
    };
  };
})();
