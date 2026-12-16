(() => {
  if (typeof window.gtag !== 'function') return;

  // Owner opt-out: open any page with ?noga to stop loading analytics on this
  // device (works on any network, unlike GA's IP filter); ?ga turns it back on.
  const params = new URLSearchParams(window.location.search);
  const toggled = params.has('noga') || params.has('ga');
  let optedOut = params.has('noga');
  let remembered = true;
  try {
    if (params.has('noga')) localStorage.setItem('luana-noga', '1');
    if (params.has('ga')) localStorage.removeItem('luana-noga');
    optedOut = localStorage.getItem('luana-noga') === '1';
  } catch (error) {
    remembered = false;
  }
  if (toggled) {
    params.delete('noga');
    params.delete('ga');
    const query = params.toString();
    history.replaceState(null, '', window.location.pathname + (query ? `?${query}` : '') + window.location.hash);
    if (!remembered) alert('Analytics setting could not be saved (browser storage is blocked).');
    else alert(optedOut ? 'Analytics is now OFF on this device.' : 'Analytics is now ON for this device.');
  }
  if (optedOut) return;

  // Start tracking promptly without waiting for interaction or slow page assets.
  const script = document.createElement('script');
  script.async = true;
  script.src = 'https://www.googletagmanager.com/gtag/js?id=G-YBX9T1NJEL';
  document.head.appendChild(script);
})();

// Time-limited offers: [data-offer-until="YYYY-MM-DD"] is removed once that day has
// passed in Japan, and any [data-offer-after] replacement text is shown instead.
// Runs before DOMContentLoaded so the banner height is measured without the offer.
(() => {
  const todayJst = new Date(Date.now() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
  document.querySelectorAll('[data-offer-until]').forEach(element => {
    if (todayJst > element.dataset.offerUntil) element.remove();
  });
  document.querySelectorAll('[data-offer-after]').forEach(element => {
    if (todayJst > element.dataset.offerAfter) element.hidden = false;
  });
})();

document.addEventListener('DOMContentLoaded', () => {
  document.querySelectorAll('[data-hero-carousel]').forEach(carousel => {
    const slides = Array.from(carousel.querySelectorAll('[data-hero-slide]'));
    const captions = Array.from(carousel.querySelectorAll('[data-hero-caption]'));
    const dots = Array.from(carousel.querySelectorAll('[data-hero-dot]'));
    const previous = carousel.querySelector('[data-hero-prev]');
    const next = carousel.querySelector('[data-hero-next]');
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let current = 0;
    let timer = null;
    let openingImageReady = false;

    const show = index => {
      current = (index + slides.length) % slides.length;
      slides.forEach((slide, slideIndex) => {
        const active = slideIndex === current;
        slide.classList.toggle('is-active', active);
        slide.setAttribute('aria-hidden', String(!active));
        if (active) slide.querySelector('img').loading = 'eager';
      });
      captions.forEach((caption, captionIndex) => caption.classList.toggle('is-active', captionIndex === current));
      dots.forEach((dot, dotIndex) => dot.setAttribute('aria-current', String(dotIndex === current)));
    };

    const stop = () => {
      if (timer) window.clearInterval(timer);
      timer = null;
    };
    const start = () => {
      stop();
      if (openingImageReady && !reduceMotion && !document.hidden &&
          !carousel.matches(':hover') && !carousel.contains(document.activeElement)) {
        timer = window.setInterval(() => show(current + 1), 4000);
      }
    };

    previous?.addEventListener('click', () => { show(current - 1); start(); });
    next?.addEventListener('click', () => { show(current + 1); start(); });
    dots.forEach((dot, index) => dot.addEventListener('click', () => { show(index); start(); }));
    carousel.addEventListener('mouseenter', stop);
    carousel.addEventListener('mouseleave', start);
    carousel.addEventListener('focusin', stop);
    carousel.addEventListener('focusout', event => {
      if (!carousel.contains(event.relatedTarget)) start();
    });
    document.addEventListener('visibilitychange', () => document.hidden ? stop() : start());

    // The head script picks the opening slide so it can preload that image;
    // honour it here. Absent or malformed, the markup's own is-active stands.
    const startIndex = Number(document.documentElement.dataset.heroStart);
    if (Number.isInteger(startIndex) && startIndex >= 0 && startIndex < slides.length) show(startIndex);

    // Give the opening photo a full viewing interval after it actually loads.
    const openingImage = slides[current].querySelector('img');
    const ready = () => { openingImageReady = true; start(); };
    if (openingImage.complete) ready();
    else {
      openingImage.addEventListener('load', ready, { once: true });
      openingImage.addEventListener('error', ready, { once: true });
    }
  });

  document.querySelectorAll('.nav-links a').forEach(link => {
    const target = new URL(link.href, window.location.href);
    if (target.pathname === window.location.pathname && !target.hash) {
      link.setAttribute('aria-current', 'page');
    }
  });

  document.querySelectorAll('a[target="_blank"]').forEach(link => {
    const rel = new Set((link.getAttribute('rel') || '').split(/\s+/).filter(Boolean));
    rel.add('noopener');
    rel.add('noreferrer');
    link.setAttribute('rel', Array.from(rel).join(' '));
  });

  document.querySelectorAll('[data-history-back]').forEach(link => {
    link.addEventListener('click', event => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;

      try {
        const previousPage = new URL(document.referrer);
        if (history.length <= 1 || previousPage.origin !== window.location.origin) return;
      } catch {
        return;
      }

      event.preventDefault();
      history.back();
    });
  });

  document.querySelectorAll('.hamburger').forEach((button, index) => {
    const menu = button.parentElement.querySelector('.nav-links') || document.querySelector('.nav-links');
    if (!menu) return;

    if (!menu.id) menu.id = `primary-navigation-${index + 1}`;
    button.setAttribute('aria-controls', menu.id);
    button.setAttribute('aria-expanded', menu.classList.contains('open') ? 'true' : 'false');
    if (button.getAttribute('aria-label') === 'Menu') button.setAttribute('aria-label', 'メニューを開く');

    const syncState = () => {
      const isOpen = menu.classList.contains('open');
      button.setAttribute('aria-expanded', String(isOpen));
      button.setAttribute('aria-label', isOpen ? 'メニューを閉じる' : 'メニューを開く');
    };

    button.addEventListener('click', () => requestAnimationFrame(syncState));
    menu.querySelectorAll('a').forEach(link => link.addEventListener('click', () => {
      menu.classList.remove('open');
      syncState();
    }));

    document.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || !menu.classList.contains('open')) return;
      menu.classList.remove('open');
      syncState();
      button.focus();
    });
  });
});

// Christmas overlay: snow drifts down, Santa's sleigh crosses the sky now and then, and
// twinkling trees with presents sit along the bottom through CHRISTMAS_UNTIL in Japan,
// then it stops on its own. Purely decorative: no pointer events, hidden from assistive
// tech, skipped with reduced motion. Starts on load or 2.5 s after the page appears,
// whichever is first, so it stays out of the first paint without waiting on a slow load
// event. Self-contained (styles included) so the whole block can be deleted after the
// season. (The Halloween version of this block is in git history.)
(() => {
let started = false;
const startChristmas = () => {
  if (started) return;
  started = true;
  const CHRISTMAS_UNTIL = '2026-12-25';
  const todayJst = new Date(Date.now() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
  if (todayJst > CHRISTMAS_UNTIL) return;
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

  const arm = 'M0 0V-10M0-6.5-3-9.5M0-6.5 3-9.5M0-3-2.2-5.2M0-3 2.2-5.2';
  const flake = `<svg viewBox="-12 -12 24 24">${[0, 60, 120, 180, 240, 300]
    .map(angle => `<path d="${arm}" transform="rotate(${angle})"/>`).join('')}</svg>`;
  const lights = [[27, 27, '#FF5A4E'], [38, 31, '#FFD95A'], [21, 45, '#5BC8F5'], [33, 47, '#FF7FB0'],
                  [44, 43, '#FF5A4E'], [14, 61, '#FFD95A'], [27, 63, '#FF5A4E'], [40, 62, '#5BC8F5'], [51, 59, '#FF7FB0']];
  const tree = '<svg viewBox="0 0 64 80"><rect x="27" y="66" width="10" height="11" rx="2" fill="#8B5E2A"/>'
    + '<path d="M32 9 14 33h8L9 51h8L3 69h58L47 51h8L42 33h8z" fill="#2E8B57"/>'
    + '<path d="M32 9 14 33h8L9 51h8L3 69h29z" fill="#3FA56A"/>'
    + lights.map(([cx, cy, colour]) => `<circle class="xm-light" cx="${cx}" cy="${cy}" r="2.6" fill="${colour}"/>`).join('')
    + '<path class="xm-star" d="M32 1l2.4 4.9 5.4.8-3.9 3.8.9 5.4-4.8-2.6-4.8 2.6.9-5.4-3.9-3.8 5.4-.8z" fill="#FFD95A"/></svg>';
  const present = (box, lid, ribbon) => `<svg viewBox="0 0 48 44"><rect x="5" y="15" width="38" height="28" rx="2" fill="${box}"/>`
    + `<rect x="3" y="10" width="42" height="8" rx="2" fill="${lid}"/><rect x="21" y="10" width="6" height="33" fill="${ribbon}"/>`
    + `<g fill="none" stroke="${ribbon}" stroke-width="3"><ellipse cx="18" cy="6.5" rx="6" ry="4" transform="rotate(-15 18 6.5)"/>`
    + `<ellipse cx="30" cy="6.5" rx="6" ry="4" transform="rotate(15 30 6.5)"/></g></svg>`;
  const reindeer = x => `<g transform="translate(${x} 0)"><ellipse cx="0" cy="30" rx="12" ry="5.5"/>`
    + '<path d="M8 28 14 17l4 1-4 12z"/><ellipse cx="17" cy="16" rx="5" ry="3.4"/>'
    + '<path d="M-8 33-11 42M-4 34-6 42M5 34 8 42M9 32 13 40" stroke="#9A6A3A" stroke-width="2.2" stroke-linecap="round"/>'
    + '<path d="M15 13 13 5M13 8 10 6M17 13 20 6M19.5 8 23 7" stroke="#7A4A22" stroke-width="1.6" fill="none" stroke-linecap="round"/></g>';
  const sleigh = '<svg viewBox="0 0 170 48"><path d="M50 23H82M82 23H120" stroke="#8B5E2A" stroke-width="1"/>'
    + `<g fill="#9A6A3A">${reindeer(88)}${reindeer(128)}</g><circle cx="149" cy="17" r="2.2" fill="#FF3B30"/>`
    + '<circle cx="14" cy="17" r="8" fill="#A0703A"/>'
    + '<path d="M4 42H46c4 0 7-2 8-6" stroke="#8B5E2A" stroke-width="2.5" fill="none" stroke-linecap="round"/>'
    + '<path d="M14 36v6M38 36v6" stroke="#8B5E2A" stroke-width="2"/>'
    + '<ellipse cx="29" cy="20" rx="7" ry="8" fill="#D8392B"/><circle cx="29" cy="11" r="4.5" fill="#FFD9B8"/>'
    + '<path d="M29 15c-4 0-5 3-3 6h6c2-3 1-6-3-6z" fill="#fff"/><path d="M24 9.5 29.5 2 34 9.5z" fill="#D8392B"/>'
    + '<circle cx="30" cy="2" r="1.8" fill="#fff"/>'
    + '<path d="M6 22H44c5 0 7 4 6 9l-1 5H14C8 36 5 30 6 22z" fill="#C62F24"/>'
    + '<path d="M8 25H47" stroke="#FFD95A" stroke-width="2"/></svg>';

  // [left %, fall seconds, start delay seconds, width px, sway px, colour]
  // Phones show only the first ten, so those are spread across the screen.
  const flakes = [[4, 14, -3, 30, 30, '#8FD0EE'], [15, 18, -11, 22, -24, '#A9C8F0'], [27, 12, -6, 35, 20, '#7FC4E8'],
                  [38, 16, -1, 19, -18, '#9CCFEA'], [49, 20, -14, 27, 26, '#8FD0EE'], [60, 13, -8, 24, -22, '#A9C8F0'],
                  [71, 17, -4, 32, 18, '#7FC4E8'], [82, 15, -12, 20, -26, '#9CCFEA'], [92, 19, -7, 28, 22, '#8FD0EE'],
                  [33, 22, -17, 16, 16, '#A9C8F0'], [9, 21, -18, 18, 20, '#9CCFEA'], [21, 15, -9, 26, -16, '#7FC4E8'],
                  [44, 13, -5, 23, 24, '#A9C8F0'], [55, 19, -2, 18, -20, '#9CCFEA'], [66, 23, -15, 22, 18, '#8FD0EE'],
                  [77, 14, -10, 26, -22, '#A9C8F0'], [87, 21, -6, 19, 26, '#7FC4E8'], [97, 17, -13, 24, -18, '#8FD0EE']];
  const overlay = document.createElement('div');
  overlay.className = 'xm-overlay';
  overlay.setAttribute('aria-hidden', 'true');
  overlay.innerHTML = flakes.map(([left, dur, delay, size, sway, colour]) =>
    `<div class="xm-flake" style="left:${left}%;width:${size}px;color:${colour};--xm-sway:${sway}px;animation-duration:${dur}s;animation-delay:${delay}s">`
    + `<div class="xm-spin" style="animation-duration:${dur / 2}s">${flake}</div></div>`).join('')
    + `<div class="xm-sleigh">${sleigh}</div>`
    + `<div class="xm-ground xm-left"><div class="xm-tree" style="width:96px">${tree}</div>`
    + `<div class="xm-gift" style="width:44px">${present('#FF7F6E', '#E8604F', '#FFD95A')}</div>`
    + `<div class="xm-gift xm-small" style="width:32px;animation-delay:.8s">${present('#5BC8F5', '#3FAEE0', '#FFFFFF')}</div></div>`
    + `<div class="xm-ground xm-right"><div class="xm-gift" style="width:38px;animation-delay:.4s">${present('#C9A7F0', '#B38BE6', '#FF7F6E')}</div>`
    + `<div class="xm-tree" style="width:80px;animation-delay:1.1s">${tree}</div></div>`;

  const style = document.createElement('style');
  style.textContent = `
    .xm-overlay { position:fixed; inset:0; z-index:90; pointer-events:none; overflow:hidden; }
    .xm-flake { position:absolute; top:0; animation:xm-fall linear infinite backwards; will-change:transform; }
    .xm-spin { animation:xm-spin linear infinite; }
    .xm-flake svg { display:block; width:100%; fill:none; stroke:currentColor; stroke-width:1.8; stroke-linecap:round;
      opacity:.9; filter:drop-shadow(0 0 1.5px rgba(255,255,255,.9)); }
    .xm-sleigh { position:absolute; top:27%; left:0; width:170px; animation:xm-ride 38s linear infinite; animation-delay:-30s; }
    .xm-sleigh svg { display:block; width:100%; animation:xm-bob 1.4s ease-in-out infinite alternate; }
    .xm-ground { position:absolute; bottom:calc(var(--xm-bar, 0px) - 4px); display:flex; align-items:flex-end; gap:2px; }
    .xm-left { left:1.5%; } .xm-right { right:2%; }
    .xm-ground::before { content:""; position:absolute; inset:-30% -20% -10%; border-radius:50%;
      background:radial-gradient(ellipse, rgba(255,215,110,.5), rgba(255,215,110,0) 65%); animation:xm-glow 2.2s ease-in-out infinite alternate; }
    .xm-tree, .xm-gift { position:relative; animation:xm-sway 3.4s ease-in-out infinite alternate; transform-origin:50% 100%; }
    .xm-tree svg, .xm-gift svg { display:block; width:100%; }
    .xm-light { animation:xm-twinkle 1.1s ease-in-out infinite alternate; }
    .xm-light:nth-of-type(2n) { animation-delay:.55s; } .xm-light:nth-of-type(3n) { animation-delay:.3s; animation-duration:1.5s; }
    .xm-star { transform-box:fill-box; transform-origin:center; animation:xm-shine 1.8s ease-in-out infinite alternate; }
    @keyframes xm-fall { from { transform:translate(0, -8vh); } 50% { transform:translate(var(--xm-sway), 50vh); } to { transform:translate(0, 108vh); } }
    @keyframes xm-spin { to { transform:rotate(360deg); } }
    @keyframes xm-ride { 0% { transform:translate(-200px, 30px); } 45% { transform:translate(calc(100vw + 20px), -10px); } 100% { transform:translate(calc(100vw + 20px), -10px); } }
    @keyframes xm-bob { from { transform:translateY(-4px) rotate(-2deg); } to { transform:translateY(4px) rotate(1deg); } }
    @keyframes xm-sway { from { transform:rotate(-2deg); } to { transform:rotate(2deg); } }
    @keyframes xm-glow { from { opacity:.4; } to { opacity:1; } }
    @keyframes xm-twinkle { from { opacity:.35; } to { opacity:1; } }
    @keyframes xm-shine { from { transform:scale(.85); } to { transform:scale(1.15); } }
    @media (max-width: 760px) {
      .xm-flake:nth-child(n+11), .xm-gift.xm-small { display:none; }
      .xm-ground { scale:.6; } .xm-left { transform-origin:0 100%; } .xm-right { transform-origin:100% 100%; }
      .xm-sleigh { width:110px; }
    }`;
  document.head.appendChild(style);
  document.body.appendChild(overlay);

  // On phones the trees sit on top of the fixed signup bar rather than behind it.
  const bar = document.querySelector('.mobile-signup-bar');
  const fitAboveBar = () => {
    const height = bar && getComputedStyle(bar).display !== 'none' ? bar.offsetHeight : 0;
    overlay.style.setProperty('--xm-bar', `${height}px`);
  };
  fitAboveBar();
  window.addEventListener('resize', fitAboveBar);
};
if (document.readyState === 'complete') startChristmas();
else window.addEventListener('load', startChristmas);
setTimeout(startChristmas, 2500);
})();

// Scroll reveal: cards fade up as they enter the viewport. Content only hides once
// this runs, so pages without JavaScript or with reduced motion stay fully visible.
document.addEventListener('DOMContentLoaded', () => {
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reduceMotion || !('IntersectionObserver' in window)) return;

  // Skip anything hidden at load (e.g. filtered gallery sections) so it is never stuck invisible.
  const targets = Array.from(document.querySelectorAll('.fee-card, .cta-box, .preschool-reason, .program-gallery'))
    .filter(element => !element.closest('[hidden]'));
  if (!targets.length) return;

  document.documentElement.classList.add('js-reveal');
  const observer = new IntersectionObserver(entries => {
    entries.forEach(entry => {
      if (!entry.isIntersecting) return;
      const element = entry.target;
      element.classList.add('is-visible');
      observer.unobserve(element);
      // Drop the reveal classes once the fade finishes so hover effects on the card work normally afterwards
      element.addEventListener('transitionend', () => element.classList.remove('reveal-pending', 'is-visible'), { once: true });
    });
  }, { rootMargin: '0px 0px -8% 0px', threshold: 0.08 });

  targets.forEach(element => {
    element.classList.add('reveal-pending');
    observer.observe(element);
  });
});
