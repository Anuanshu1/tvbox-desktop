(function () {
  if (window.__tvboxTvNavInstalled) return;
  window.__tvboxTvNavInstalled = true;

  const FOCUS_SELECTOR = [
    'a[href]',
    'button:not([disabled])',
    'input:not([disabled]):not([type="hidden"])',
    'select:not([disabled])',
    'textarea:not([disabled])',
    '.topbar-pill-item',
    '.cinema-cat-pill',
    '.ep-year-tab',
    '.ep-grid-cell',
    '.ep-timeline-row',
    '.ep-collapse-toggle',
    '.v14-sub-item',
    '.dl-card button',
    '.ep-row-card',
    '.ep-jump-btn',
    '.ep-sort-btn',
    '.player-source-trigger',
    '.player-tool-chip',
    '.detail-stage-back',
    '.player-stage-back',
    '.player-ep-card',
    '.side-match-row',
    '.local-folder-card',
    '.local-file-card',
    '.tvbox-ep-btn:not(.is-disabled)',
    '.live-channel-item',
    '.channel-item',
    '.source-item',
    '.spotlight-dot',
    '[data-tv-focus]'
  ].join(',');

  let currentEl = null;
  let textEditing = false;
  let osdEl = null;
  let osdTimer = null;
  let lastAutoFsRoute = '';
  let tvRouteFocusTimer = null;

  function isTvEnv() {
    try {
      if (window.AndroidHost && typeof window.AndroidHost.isTv === 'function' && window.AndroidHost.isTv()) {
        return true;
      }
      if (window.api && window.api.isTv) return true;
    } catch (_) {}
    const ua = navigator.userAgent || '';
    return /\b(SmartTV|GoogleTV|Android TV|AFT[A-Z]|MIBOX|TCL|HbbTV|Leanback)\b/i.test(ua);
  }

  function applyTvClass() {
    if (!document.body) return;
    if (isTvEnv()) {
      document.body.classList.add('tv-mode', 'tv-focus-active');
    }
  }

  function setTextEdit(active) {
    textEditing = Boolean(active);
    try {
      if (window.AndroidHost && typeof window.AndroidHost.setTextInputMode === 'function') {
        window.AndroidHost.setTextInputMode(textEditing);
      }
    } catch (_) {}
  }

  function formatSec(sec) {
    const s = Math.max(0, Math.floor(Number(sec) || 0));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const r = s % 60;
    const mm = String(m).padStart(2, '0');
    const ss = String(r).padStart(2, '0');
    return h > 0 ? `${h}:${mm}:${ss}` : `${m}:${ss}`;
  }

  function showOsd(text, durationMs = 2000) {
    if (!document.body) return;
    if (!osdEl) {
      osdEl = document.createElement('div');
      osdEl.className = 'tvbox-tv-osd';
      document.body.appendChild(osdEl);
    }
    osdEl.textContent = text;
    osdEl.classList.add('show');
    clearTimeout(osdTimer);
    osdTimer = setTimeout(() => {
      osdEl?.classList.remove('show');
    }, durationMs);
  }

  function isVisibleFocusable(el) {
    if (!el || !el.isConnected) return false;
    if (el.disabled) return false;
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || style.pointerEvents === 'none') return false;
    if (parseFloat(style.opacity || '1') === 0) return false;
    const rect = el.getBoundingClientRect();
    if (rect.width < 8 || rect.height < 8) return false;
    // Ignore elements inside fullscreen video when not in fullscreen
    const fsActive = document.body.classList.contains('tvbox-fs');
    if (fsActive && !el.closest('.art-video-player')) return false;
    return true;
  }

  function getFocusableList() {
    const nodes = document.querySelectorAll(FOCUS_SELECTOR);
    const out = [];
    for (let i = 0; i < nodes.length; i++) {
      const el = nodes[i];
      if (!isVisibleFocusable(el)) continue;
      if (el.tagName === 'DIV' || el.tagName === 'SPAN') {
        if (!el.hasAttribute('tabindex')) el.setAttribute('tabindex', '0');
      }
      out.push(el);
    }
    return out;
  }

  function clearTvFocusClass() {
    if (currentEl && currentEl.classList) {
      currentEl.classList.remove('tv-focused');
    }
  }

  function setFocused(el, scroll = true) {
    if (!el || !isVisibleFocusable(el)) return false;
    document.body?.classList.add('tv-focus-active');
    clearTvFocusClass();
    currentEl = el;
    el.classList.add('tv-focused');
    try {
      el.focus({ preventScroll: true });
    } catch (_) {
      try { el.focus(); } catch (__) {}
    }
    if (scroll) {
      try {
        const rect = el.getBoundingClientRect();
        const vh = window.innerHeight || document.documentElement.clientHeight || 720;
        if (rect.top < 72 || rect.bottom > vh - 48) {
          el.scrollIntoView({ behavior: 'auto', block: 'center', inline: 'nearest' });
        } else {
          el.scrollIntoView({ behavior: 'auto', block: 'nearest', inline: 'nearest' });
        }
      } catch (_) {}
    }
    return true;
  }

  function pickInitialFocus() {
    const preferred = [
      '.detail-actions a.btn-cinema-primary',
      '.detail-actions a.btn-primary',
      '.player-primary-row button.btn-cinema-primary',
      '.player-bar button.btn-primary',
      '.cinema-hero a.btn-cinema-primary',
      '.bili-spotlight a.btn-primary',
      '.cinema-continue-row a.continue-card',
      '.bili-grid a.vod-card',
      '.ep-grid-cell.active',
      '.ep-grid-cell',
      '.local-file-card',
      '.local-folder-card',
      '.topbar-pill-item.active',
      '.bili-tab.active',
      '.sidebar-nav .nav-item.active',
      '.sidebar-nav .nav-item'
    ];
    for (const sel of preferred) {
      const hit = document.querySelector(sel);
      if (hit && isVisibleFocusable(hit)) return hit;
    }
    const all = getFocusableList();
    return all[0] || null;
  }

  function findNextFocusable(cur, dir) {
    const list = getFocusableList();
    if (!list.length) return null;
    if (!cur || !isVisibleFocusable(cur)) return pickInitialFocus();

    const cr = cur.getBoundingClientRect();
    const cx = cr.left + cr.width / 2;
    const cy = cr.top + cr.height / 2;
    const inSidebar = Boolean(cur.closest('.sidebar'));

    let best = null;
    let bestScore = Infinity;

    for (const cand of list) {
      if (cand === cur) continue;
      const r = cand.getBoundingClientRect();
      const tx = r.left + r.width / 2;
      const ty = r.top + r.height / 2;

      let primary = 0;
      let perp = 0;
      let overlap = false;

      if (dir === 'right') {
        if (tx <= cx + 4 || r.right <= cr.right - 2) continue;
        primary = Math.max(0, r.left - cr.right);
        perp = Math.abs(ty - cy);
        overlap = r.bottom > cr.top + 4 && r.top < cr.bottom - 4;
        if (inSidebar && cand.closest('.app-main') && overlap) primary *= 0.65;
      } else if (dir === 'left') {
        if (tx >= cx - 4 || r.left >= cr.left + 2) continue;
        primary = Math.max(0, cr.left - r.right);
        perp = Math.abs(ty - cy);
        overlap = r.bottom > cr.top + 4 && r.top < cr.bottom - 4;
      } else if (dir === 'down') {
        if (ty <= cy + 4 || r.bottom <= cr.bottom - 2) continue;
        primary = Math.max(0, r.top - cr.bottom);
        perp = Math.abs(tx - cx);
        overlap = r.right > cr.left + 4 && r.left < cr.right - 4;
      } else if (dir === 'up') {
        if (ty >= cy - 4 || r.top >= cr.top + 2) continue;
        primary = Math.max(0, cr.top - r.bottom);
        perp = Math.abs(tx - cx);
        overlap = r.right > cr.left + 4 && r.left < cr.right - 4;
      } else {
        continue;
      }

      const perpWeight = overlap ? 0.55 : 2.8;
      const score = primary + perp * perpWeight + (overlap ? 0 : 140);
      if (score < bestScore) {
        bestScore = score;
        best = cand;
      }
    }

    // Friendly sidebar jump fallback when pressing Left from leftmost content card
    if (!best && dir === 'left' && !inSidebar) {
      const sbActive = document.querySelector('.sidebar-nav .nav-item.active') || document.querySelector('.sidebar-nav .nav-item');
      if (sbActive && isVisibleFocusable(sbActive)) return sbActive;
    }
    return best;
  }

  function activeVideo() {
    const art = window.__tvboxActiveArt;
    const v = art?.video || document.querySelector('.art-video-player video');
    return { art, video: v };
  }

  function showArtControls() {
    const { art } = activeVideo();
    if (!art) return;
    try {
      if (art.controls) art.controls.show = true;
      if (art.template && art.template.$player) {
        art.template.$player.classList.add('art-hover');
      }
    } catch (_) {}
  }

  function clickEpBtn(kind) {
    const btns = document.querySelectorAll('.art-video-player .tvbox-ep-btn');
    const target = kind === 'prev' ? btns[0] : btns[1];
    if (target && !target.classList.contains('is-disabled')) {
      target.click();
      showOsd(kind === 'prev' ? '上一集' : '下一集', 1400);
      return true;
    }
    showOsd(kind === 'prev' ? '已经是第一集' : '已经是最后一集', 1400);
    return false;
  }

  function handlePlaybackKey(action) {
    const { art, video } = activeVideo();
    if (!video) return false;

    if (action === 'playpause' || action === 'ok') {
      if (video.paused) {
        void video.play().catch(() => {});
        showOsd('继续播放', 1200);
      } else {
        video.pause();
        showOsd('已暂停 · 按确认键继续', 1600);
      }
      showArtControls();
      return true;
    }
    if (action === 'play') {
      void video.play().catch(() => {});
      showOsd('继续播放', 1200);
      return true;
    }
    if (action === 'pause') {
      video.pause();
      showOsd('已暂停', 1400);
      return true;
    }
    if (action === 'left' || action === 'rw') {
      const target = Math.max(0, (video.currentTime || 0) - 10);
      if (art) art.currentTime = target;
      else video.currentTime = target;
      showArtControls();
      const dur = Number.isFinite(video.duration) && video.duration > 0 ? ` / ${formatSec(video.duration)}` : '';
      showOsd(`快退 10 秒 · ${formatSec(target)}${dur}`, 1500);
      return true;
    }
    if (action === 'right' || action === 'ff') {
      const durVal = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
      const target = durVal > 0 ? Math.min(durVal, (video.currentTime || 0) + 10) : (video.currentTime || 0) + 10;
      if (art) art.currentTime = target;
      else video.currentTime = target;
      showArtControls();
      const dur = durVal > 0 ? ` / ${formatSec(durVal)}` : '';
      showOsd(`快进 10 秒 · ${formatSec(target)}${dur}`, 1500);
      return true;
    }
    if (action === 'prev') return clickEpBtn('prev');
    if (action === 'next') return clickEpBtn('next');
    if (action === 'up' || action === 'down' || action === 'menu') {
      showArtControls();
      showOsd('确认: 暂停/继续 · 左右: 快退/快进 · 返回: 退出全屏', 2400);
      return true;
    }
    return false;
  }

  function handleRemoteKey(action) {
    applyTvClass();
    document.body?.classList.add('tv-focus-active');

    // Fullscreen video mode: remote directly drives playback!
    if (document.body?.classList.contains('tvbox-fs')) {
      if (handlePlaybackKey(action)) return true;
    }

    // Media keys always control active video even outside fullscreen
    if (action === 'playpause' || action === 'play' || action === 'pause' || action === 'ff' || action === 'rw' || action === 'prev' || action === 'next') {
      if (handlePlaybackKey(action)) return true;
    }

    if (action === 'up' || action === 'down' || action === 'left' || action === 'right') {
      if (!currentEl || !isVisibleFocusable(currentEl)) {
        return setFocused(pickInitialFocus());
      }
      const next = findNextFocusable(currentEl, action);
      if (next) return setFocused(next);
      return false;
    }

    if (action === 'ok') {
      if (!currentEl || !isVisibleFocusable(currentEl)) {
        return setFocused(pickInitialFocus());
      }
      if (currentEl.tagName === 'INPUT' || currentEl.tagName === 'TEXTAREA') {
        setTextEdit(true);
        currentEl.focus();
        currentEl.click?.();
        return true;
      }
      if (currentEl.tagName === 'SELECT') {
        setTextEdit(true);
        currentEl.focus();
        return true;
      }
      currentEl.click?.();
      return true;
    }

    if (action === 'menu') {
      if (document.body?.classList.contains('page-player') || window.location.hash.startsWith('#/play/')) {
        const art = window.__tvboxActiveArt;
        if (art && typeof art._tvboxToggleFs === 'function') {
          art._tvboxToggleFs();
          return true;
        }
        const fsBtn = [...document.querySelectorAll('.player-primary-row button, .player-bar button')].find(b => b.textContent.includes('全屏'));
        if (fsBtn) { fsBtn.click(); return true; }
      }
      return false;
    }
    return false;
  }

  window.__tvboxRemoteKey = handleRemoteKey;
  window.__tvboxExitTextEdit = function () {
    setTextEdit(false);
    try {
      if (document.activeElement && (document.activeElement.tagName === 'INPUT' || document.activeElement.tagName === 'TEXTAREA' || document.activeElement.tagName === 'SELECT')) {
        document.activeElement.blur();
      }
    } catch (_) {}
    if (currentEl) setFocused(currentEl, false);
  };

  function onHashRouteChange() {
    clearTimeout(tvRouteFocusTimer);
    const hash = window.location.hash || '#/';
    if (!hash.startsWith('#/play/')) {
      lastAutoFsRoute = '';
    }
    tvRouteFocusTimer = setTimeout(() => {
      if (!isTvEnv() && !document.body?.classList.contains('tv-focus-active')) return;
      if (isTvEnv() && hash.startsWith('#/play/') && lastAutoFsRoute !== hash) {
        const tryAutoFs = (attempt) => {
          const art = window.__tvboxActiveArt;
          if (art && typeof art._tvboxToggleFs === 'function') {
            if (!document.body.classList.contains('tvbox-fs')) {
              lastAutoFsRoute = hash;
              art._tvboxToggleFs();
              showOsd('已进入全屏 · 确认暂停/左右快进退 · 返回退全屏', 2600);
            }
            return;
          }
          if (attempt < 14) setTimeout(() => tryAutoFs(attempt + 1), 350);
        };
        tryAutoFs(0);
      } else {
        setFocused(pickInitialFocus(), false);
      }
    }, 260);
  }

  // Fallback keydown listener for desktop/emulator browser testing
  document.addEventListener('keydown', (e) => {
    const tag = e.target?.tagName;
    if ((tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') && e.key !== 'Escape') {
      return;
    }
    let action = null;
    if (e.key === 'ArrowUp') action = 'up';
    else if (e.key === 'ArrowDown') action = 'down';
    else if (e.key === 'ArrowLeft') action = 'left';
    else if (e.key === 'ArrowRight') action = 'right';
    else if (e.key === 'Enter' && document.body?.classList.contains('tv-focus-active')) action = 'ok';
    else if (e.key === 'MediaPlayPause') action = 'playpause';
    else if (e.key === 'MediaFastForward') action = 'ff';
    else if (e.key === 'MediaRewind') action = 'rw';
    else if (e.key === 'MediaTrackNext') action = 'next';
    else if (e.key === 'MediaTrackPrevious') action = 'prev';
    else if (e.key === 'Escape' && textEditing) {
      window.__tvboxExitTextEdit();
      return;
    }
    if (action) {
      // Skip if AndroidHost native bridge already forwarded this key
      if (window.AndroidHost && typeof window.AndroidHost.isTv === 'function') return;
      const handled = handleRemoteKey(action);
      if (handled) e.preventDefault();
    }
  });

  // Hide TV focus outline when using mouse/touch on phone or PC
  document.addEventListener('pointerdown', (e) => {
    if (!isTvEnv() && (e.pointerType === 'touch' || e.pointerType === 'mouse')) {
      document.body?.classList.remove('tv-focus-active');
      clearTvFocusClass();
    }
  }, true);

  document.addEventListener('focusout', (e) => {
    if (textEditing && (e.target?.tagName === 'INPUT' || e.target?.tagName === 'TEXTAREA' || e.target?.tagName === 'SELECT')) {
      setTextEdit(false);
    }
  }, true);

  window.addEventListener('hashchange', onHashRouteChange);

  const boot = () => {
    applyTvClass();
    if (isTvEnv()) {
      setTimeout(() => setFocused(pickInitialFocus(), false), 600);
    }
  };
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
