// Calm Feed: YouTube adapter.
// Finds video cards and hands them to the shared runtime (core/runtime.js), which judges them with
// keywords, channels and the local AI. YouTube recycles card elements when it swaps content, so each
// card is re-checked whenever its title or channel changes (tracked through data-calm-sig).

(function () {
  'use strict';
  const { create, norm } = globalThis.CalmMatcher;

  const CARD_SEL = [
    'ytd-rich-item-renderer',
    'ytd-video-renderer',
    'ytd-compact-video-renderer',
    'ytd-grid-video-renderer',
    'ytd-playlist-video-renderer',
    'ytd-reel-item-renderer',
    'ytd-playlist-renderer',
    'ytd-compact-playlist-renderer',
    'ytd-radio-renderer',
    'ytd-compact-radio-renderer',
    'ytd-movie-renderer',
    'ytd-compact-movie-renderer',
    'ytd-channel-renderer',
    'ytd-backstage-post-thread-renderer',
    'ytd-notification-renderer',
    'yt-lockup-view-model',
    'ytm-shorts-lockup-view-model',
    'ytm-shorts-lockup-view-model-v2',
    // m.youtube.com (phones)
    'ytm-rich-item-renderer',
    'ytm-video-with-context-renderer',
    'ytm-compact-video-renderer',
    'ytm-media-item',
    'ytm-playlist-renderer',
    'ytm-compact-playlist-renderer',
    'ytm-radio-renderer',
    'ytm-compact-radio-renderer',
    '.ytp-videowall-still', // end-of-video suggestions inside the player
    '.ytp-modern-videowall-still',
  ].join(',');

  const PLAYLIST_TAGS = new Set([
    'YTD-PLAYLIST-RENDERER', 'YTD-COMPACT-PLAYLIST-RENDERER', 'YTD-RADIO-RENDERER', 'YTD-COMPACT-RADIO-RENDERER',
    'YTM-PLAYLIST-RENDERER', 'YTM-COMPACT-PLAYLIST-RENDERER', 'YTM-RADIO-RENDERER', 'YTM-COMPACT-RADIO-RENDERER',
  ]);
  const SHELF_SEL = 'ytd-rich-section-renderer, ytd-rich-shelf-renderer, ytd-shelf-renderer, ytd-horizontal-card-list-renderer';
  const NEWS_SHELF = /\b(breaking news|top news|latest news|news|noticias|ultimas noticias|noticias principais|plantao)\b/;

  const TITLE_SEL = [
    '#video-title',
    '#video-title-link',
    '.yt-lockup-metadata-view-model__title',
    '.yt-lockup-metadata-view-model-wiz__title',
    '.shortsLockupViewModelHostMetadataTitle',
    '.shortsLockupViewModelHostOutsideMetadataTitle',
    '[class*="videowall-still-info-title"]',
    '.media-item-headline', // m.youtube.com
    '.compact-media-item-headline',
    '#channel-title #text',
    '#content-text',
    '.message',
    'h3 a',
    'h3',
  ];
  const CHANNEL_SEL = [
    'ytd-channel-name #text',
    '#channel-name #text',
    '#author-text',
    '[class*="videowall-still-info-author"]',
    '.yt-content-metadata-view-model__metadata-text',
    '.yt-content-metadata-view-model-wiz__metadata-text',
    '.media-item-byline', // m.youtube.com
    '.compact-media-item-byline',
    'ytm-badge-and-byline-renderer .yt-core-attributed-string',
    '#channel-name',
  ];
  const CHANNEL_LINK = 'a[href^="/@"], a[href^="/channel/"], a[href^="/c/"], a[href^="/user/"]';
  const AVATAR_SEL = '#avatar img, #avatar-link img, yt-avatar-shape img, yt-decorated-avatar-view-model img, .yt-spec-avatar-shape__image, #channel-thumbnail img';
  const EXTRA_SEL = ['#description-text', '.metadata-snippet-text', '#description'];

  const revealed = new Set(); // signatures the user chose to show this session
  const revealedVideos = new Set(); // video ids allowed through the watch-page screen

  const rt = globalThis.CalmRuntime.create({
    site: 'youtube',
    storageKeys: ['settings', 'subs'],
    buildMatcher: (settings, store) => create(settings, (store.subs && store.subs.list) || []),
    // A sync that has only just started changes nothing yet.
    ignoreChange: (c) => !c.settings && c.subs && c.subs.newValue && c.subs.newValue.status === 'syncing',
    onApply: resetAll,
    onVerdicts: (ids) => {
      document.querySelectorAll('[data-calm-id]').forEach((c) => {
        if (ids.has(c.dataset.calmId)) {
          delete c.dataset.calmSig;
          processCard(c);
        }
      });
      if (watchId && ids.has(watchId)) checkWatchPage();
    },
    stats: () => ({
      focus: document.querySelectorAll('.calm-veiled:has(> .calm-veil--focus)').length,
      veiled: document.querySelectorAll('.calm-veiled:not(:has(> .calm-veil--pending)):not(:has(> .calm-veil--focus))').length,
      pending: document.querySelectorAll('.calm-veil--pending').length,
      hidden: document.querySelectorAll('.calm-hidden').length,
      shelves: document.querySelectorAll('.calm-hidden-shelf').length,
      screen: !!screen,
    }),
  });
  const { el, button } = rt;

  // ---------- extraction ----------

  function firstText(scope, sels) {
    for (const sel of sels) {
      for (const n of scope.querySelectorAll(sel)) {
        if (n.closest('.calm-veil')) continue;
        const t = (n.textContent || n.getAttribute('title') || '').replace(/\s+/g, ' ').trim();
        if (t) return t;
      }
    }
    return '';
  }

  // "Mídia NINJA • 120K views" -> "Mídia NINJA"
  const cleanChannel = (t) => (t || '').split(/\s+[•·]\s+/)[0].trim();

  function channelOf(scope) {
    // A link to the channel with visible text is the most reliable source; the avatar link has none.
    for (const a of scope.querySelectorAll(CHANNEL_LINK)) {
      if (a.closest('.calm-veil, #description-text, .metadata-snippet-text')) continue;
      const t = a.textContent.replace(/\s+/g, ' ').trim();
      if (t) return cleanChannel(t);
    }
    return cleanChannel(firstText(scope, CHANNEL_SEL));
  }

  function handleOf(scope) {
    for (const a of scope.querySelectorAll('a[href^="/@"]')) {
      const m = (a.getAttribute('href') || '').match(/^\/(@[^/?#]+)/);
      if (m) return decodeURIComponent(m[1]);
    }
    return '';
  }

  function videoIdOf(card) {
    const a = card.matches('a[href]') ? card : card.querySelector('a[href*="watch?v="], a[href^="/shorts/"]');
    const h = (a && a.getAttribute('href')) || '';
    const m = h.match(/[?&]v=([\w-]{6,})/) || h.match(/\/shorts\/([\w-]{6,})/);
    return m ? m[1] : '';
  }

  function avatarOf(card) {
    const img = card.querySelector(AVATAR_SEL);
    const src = img && (img.currentSrc || img.src);
    return src && !src.startsWith('data:') ? src : '';
  }

  function isPlaylist(card) {
    if (PLAYLIST_TAGS.has(card.tagName)) return true;
    return !!card.querySelector('yt-collection-thumbnail-view-model, yt-collections-stack, ytd-playlist-thumbnail, a[href^="/playlist?list="]');
  }

  // YouTube's own music tag: a ♪ icon before the length on the thumbnail ("♪ 2:38"). A plain length
  // badge has only the text. The icon must be the note itself (its drawing starts the same way every time)
  // and sit on a length badge, so other icons (LIVE, playlists, anything YouTube adds later) don't count.
  const MUSIC_ICON_SEL = '.ytBadgeShapeIcon, [class*="badge-shape__icon"], [class*="BadgeShapeIcon"]';
  const NOTE_PATH = 'M5.5 1.383V6.88';
  const LENGTH_RE = /^\d{1,2}(:\d{2}){1,2}$/;
  function hasMusicBadge(card) {
    for (const icon of card.querySelectorAll(MUSIC_ICON_SEL)) {
      if (icon.closest('.calm-veil')) continue;
      const badge = icon.closest('badge-shape, [class*="badge-shape"], [class*="BadgeShapeHost"]') || icon.parentElement;
      if (!badge || !LENGTH_RE.test((badge.textContent || '').trim())) continue;
      for (const path of icon.querySelectorAll('svg path')) {
        if ((path.getAttribute('d') || '').startsWith(NOTE_PATH)) return true;
      }
    }
    return false;
  }

  // Grid cards are tall (thumbnail on top); search and sidebar cards are wide (thumbnail on the left).
  function layoutOf(card) {
    const r = card.getBoundingClientRect();
    if (!r.width || !r.height) return /RICH-ITEM|GRID-VIDEO|REEL-ITEM|SHORTS/.test(card.tagName) ? 'stack' : 'row';
    return r.height > r.width * 0.6 ? 'stack' : 'row';
  }

  function extract(card) {
    const title = firstText(card, TITLE_SEL);
    return {
      title,
      channel: channelOf(card),
      handle: handleOf(card),
      extra: firstText(card, EXTRA_SEL),
      videoId: videoIdOf(card),
      music: hasMusicBadge(card),
      id: title ? 't:' + norm(title) : '',
    };
  }

  // ---------- cards ----------

  function clearCard(card) {
    card.classList.remove('calm-veiled', 'calm-hidden');
    const v = card.querySelector(':scope > .calm-veil');
    if (v) v.remove();
  }

  function processCard(card) {
    if (card.parentElement && card.parentElement.closest(CARD_SEL)) return; // only the outermost card
    const info = extract(card);
    const sig = info.title + '␟' + (info.channel || info.handle) + (info.music ? '␟♪' : '');
    if (card.dataset.calmSig === sig) return;
    clearCard(card);
    card.dataset.calmSig = sig;
    if (info.id) card.dataset.calmId = info.id;
    else delete card.dataset.calmId;
    delete card.dataset.calmDebug;
    if (!rt.active) return;
    if (!info.title && !info.channel) return rt.debugMark(card, 'empty', info);
    if (revealed.has(sig)) return rt.debugMark(card, 'shown', info);

    const ctx = { playlist: isPlaylist(card), music: info.music };
    let j = rt.judge(info, ctx);
    // Focus mode: whatever passed the filter still has to be music.
    if (j.state === 'pass') j = rt.focus(info, ctx) || j;
    rt.debugMark(card, j.state, info, j.label || j.why || (j.state === 'focus' ? (j.pending ? 'focus: checking' : 'focus: not music') : ''));
    if (j.state === 'pass') return;
    if (j.state === 'focus') return focusCard(card, sig, info, j);

    const subscribed = rt.matcher.isSubscribed(info);
    const mode = rt.mode(subscribed, j);
    if (j.state === 'filter' && mode === 'hide') {
      card.classList.add('calm-hidden');
      return;
    }
    const layout = layoutOf(card); // measure before the content is hidden
    card.classList.add('calm-veiled');
    card.appendChild(
      rt.buildVeil({
        layout,
        mode,
        pending: j.state === 'pending',
        label: j.label,
        ai: j.ai,
        info,
        subscribed,
        avatar: rt.levelFor(j) === 'low' && mode === 'title' ? avatarOf(card) : '',
        onShow: () => {
          revealed.add(sig);
          clearCard(card);
        },
        onSafe: j.ai && mode !== 'hide' ? () => rt.markSafe(info) : null,
        safeText: j.ragebait ? 'Not rage bait' : '',
        tone: j.ragebait ? 'ragebait' : '',
      })
    );
  }

  // Focus mode's card: the same card in blue. Not a warning, just "this isn't music". Never vanishes.
  function focusCard(card, sig, info, j) {
    const layout = layoutOf(card);
    card.classList.add('calm-veiled');
    card.appendChild(
      rt.buildVeil({
        layout,
        mode: rt.settings.tier === 'low' ? 'title' : 'channel',
        pending: !!j.pending,
        tone: 'focus',
        headText: j.pending ? 'Focus mode · checking' : 'Focus mode · not music',
        info,
        subscribed: rt.matcher.isSubscribed(info),
        onShow: () => {
          revealed.add(sig);
          clearCard(card);
        },
        onSafe: j.pending || !rt.aiOn ? null : () => rt.markMusic(info),
        safeText: "It's music",
      })
    );
  }

  function processShelf(shelf) {
    if (!rt.settings.hideNewsShelves || !rt.active) {
      shelf.classList.remove('calm-hidden-shelf');
      return;
    }
    const title = norm(firstText(shelf, ['#title', 'h2 #title', 'h2']));
    shelf.classList.toggle('calm-hidden-shelf', !!title && NEWS_SHELF.test(title));
  }

  // ---------- watch page ----------

  let screen = null;
  let screenKey = null;
  let watchId = null;

  document.addEventListener(
    'play',
    (e) => {
      if (screen && e.target instanceof HTMLMediaElement) e.target.pause();
    },
    true
  );

  function removeScreen() {
    if (screen) screen.remove();
    screen = null;
    screenKey = null;
  }

  function showScreen(videoId, j, mode, info) {
    const key = `${videoId}|${j.state}|${mode}|${j.label || ''}`;
    if (screen && screenKey === key) return;
    removeScreen();
    screenKey = key;
    screen = el('div', 'calm-screen');
    const box = el('div', 'calm-screen__box');
    box.appendChild(el('div', 'calm-screen__icon' + (j.state === 'pending' ? ' calm-screen__icon--pending' : ''), j.state === 'pending' ? '' : '🌿'));
    box.appendChild(el('h2', 'calm-screen__heading', j.state === 'pending' ? 'Checking this video…' : 'This video was filtered'));
    if (mode === 'title') {
      box.appendChild(el('p', 'calm-screen__title', info.title));
      box.appendChild(el('p', 'calm-screen__meta', [info.channel, j.label].filter(Boolean).join(' · ')));
    } else if (mode === 'channel' && info.channel) {
      box.appendChild(el('p', 'calm-screen__meta', `from ${info.channel}`));
    }
    if (j.state === 'pending') {
      box.appendChild(el('p', 'calm-screen__meta', 'It might be about news or politics. The local AI is taking a quick look.'));
    } else if (mode === 'hide') {
      box.appendChild(el('p', 'calm-screen__meta', 'Take a breath. Nothing here needs you right now.'));
    }
    const actions = el('div', 'calm-screen__actions');
    actions.appendChild(
      button('calm-screen__primary', 'Go back', () => {
        if (history.length > 1) history.back();
        else location.href = '/';
      })
    );
    actions.appendChild(button('calm-screen__secondary', 'YouTube home', () => (location.href = '/')));
    const links = el('div', 'calm-screen__links');
    links.appendChild(
      button('calm-screen__link', 'Watch anyway', () => {
        revealedVideos.add(videoId);
        removeScreen();
      })
    );
    if (j.ai) {
      links.appendChild(
        button('calm-screen__link', "It's fine, don't filter it again", () => {
          revealedVideos.add(videoId);
          rt.markSafe(info);
          removeScreen();
        })
      );
    }
    actions.appendChild(links);
    box.appendChild(actions);
    screen.appendChild(box);
    document.documentElement.appendChild(screen);
    document.querySelectorAll('video').forEach((v) => v.pause());
  }

  // Shorts opened from a link (a message, another site): blocked when Shorts are off.
  function showShortsBlock() {
    if (screen && screenKey === 'shorts') return;
    removeScreen();
    screenKey = 'shorts';
    screen = el('div', 'calm-screen');
    const box = el('div', 'calm-screen__box');
    box.appendChild(el('div', 'calm-screen__icon', '🌿'));
    box.appendChild(el('h2', 'calm-screen__heading', 'Shorts are off'));
    box.appendChild(el('p', 'calm-screen__meta', 'You turned Shorts off in Calm Feed.'));
    const actions = el('div', 'calm-screen__actions');
    actions.appendChild(
      button('calm-screen__primary', 'Go back', () => {
        if (history.length > 1) history.back();
        else location.href = '/';
      })
    );
    actions.appendChild(button('calm-screen__secondary', 'YouTube home', () => (location.href = '/')));
    box.appendChild(actions);
    screen.appendChild(box);
    document.documentElement.appendChild(screen);
    document.querySelectorAll('video').forEach((v) => v.pause());
  }

  const shortsOff = () => rt.active && (rt.settings.hideShorts || rt.settings.focusMode);

  function checkWatchPage() {
    watchId = null;
    if (location.pathname.startsWith('/shorts') && shortsOff()) return showShortsBlock();
    if (screenKey === 'shorts') removeScreen();
    if (location.pathname !== '/watch' || !rt.active || !rt.settings.filterWatchPage) return removeScreen();
    const videoId = new URLSearchParams(location.search).get('v') || '';
    if (revealedVideos.has(videoId)) return removeScreen();
    const meta = document.querySelector('ytd-watch-metadata');
    if (!meta) return;
    const owner = meta.querySelector('#owner') || meta;
    const title = firstText(meta, ['h1 yt-formatted-string', 'h1']);
    if (!title) return;
    const info = {
      title,
      channel: cleanChannel(firstText(owner, ['ytd-channel-name #text', '#channel-name', 'ytd-channel-name'])),
      handle: handleOf(owner),
      extra: '',
      videoId,
      id: 't:' + norm(title),
    };
    watchId = info.id;
    const j = rt.judge(info, {});
    if (j.state === 'pass') return removeScreen();
    const subBtn = meta.querySelector('#owner ytd-subscribe-button-renderer');
    const subscribed = rt.matcher.isSubscribed(info) || !!(subBtn && subBtn.hasAttribute('subscribed'));
    showScreen(videoId, j, rt.mode(subscribed, j), info);
  }

  // ---------- scanning ----------

  function scanAll() {
    if (!document.body) return;
    document.querySelectorAll(CARD_SEL).forEach(processCard);
    document.querySelectorAll(SHELF_SEL).forEach(processShelf);
    checkWatchPage();
  }

  function resetAll() {
    document.querySelectorAll('[data-calm-sig]').forEach((c) => {
      clearCard(c);
      delete c.dataset.calmSig;
      delete c.dataset.calmDebug;
    });
    document.querySelectorAll('.calm-hidden-shelf').forEach((s) => s.classList.remove('calm-hidden-shelf'));
    removeScreen();
    // Focus mode turns both off: neither is music.
    document.documentElement.classList.toggle('calm-hide-shorts', shortsOff());
    document.documentElement.classList.toggle('calm-hide-community', rt.active && (rt.settings.hideCommunityPosts || rt.settings.focusMode));
    scanAll();
  }

  let scheduled = false;
  function schedule() {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => {
      scheduled = false;
      scanAll();
    });
  }

  const observer = new MutationObserver((mutations) => {
    for (const m of mutations) {
      const t = m.target.nodeType === 1 ? m.target : m.target.parentElement;
      if (!t || !t.closest) continue;
      if (t.closest('.calm-veil, .calm-screen')) continue;
      // The player mutates constantly while a video plays; only its end screen matters.
      if (t.closest('#movie_player') && !t.closest('.ytp-endscreen-content, .ytp-fullscreen-grid, [class*="videowall"]')) continue;
      schedule();
      return;
    }
  });

  function startObserving() {
    observer.observe(document.documentElement, { childList: true, subtree: true, characterData: true });
    window.addEventListener('yt-navigate-finish', schedule);
    window.addEventListener('popstate', schedule);
    schedule();
  }

  // ---------- subscription sync ----------
  // Reads the "All subscriptions" page with the user's own session (same origin, nothing leaves YouTube).

  const SYNC_EVERY = 12 * 60 * 60 * 1000;
  let syncing = false;

  function sliceJson(src, from) {
    const start = src.indexOf('{', from);
    if (start < 0) return null;
    let depth = 0;
    let inStr = false;
    for (let i = start; i < src.length; i++) {
      const ch = src[i];
      if (inStr) {
        if (ch === '\\') i++;
        else if (ch === '"') inStr = false;
      } else if (ch === '"') inStr = true;
      else if (ch === '{') depth++;
      else if (ch === '}' && --depth === 0) {
        try {
          return JSON.parse(src.slice(start, i + 1));
        } catch (_) {
          return null;
        }
      }
    }
    return null;
  }

  function jsonAfter(src, marker) {
    const i = src.indexOf(marker);
    return i < 0 ? null : sliceJson(src, i + marker.length);
  }

  function textOf(t) {
    if (!t) return '';
    if (t.simpleText) return t.simpleText;
    if (Array.isArray(t.runs)) return t.runs.map((r) => r.text).join('');
    return '';
  }

  function collect(node, out, tokens) {
    if (Array.isArray(node)) {
      for (const x of node) collect(x, out, tokens);
      return;
    }
    if (!node || typeof node !== 'object') return;
    const cr = node.channelRenderer || node.gridChannelRenderer;
    if (cr) {
      const name = textOf(cr.title);
      const base = (cr.navigationEndpoint && cr.navigationEndpoint.browseEndpoint && cr.navigationEndpoint.browseEndpoint.canonicalBaseUrl) || '';
      let handle = base.startsWith('/@') ? decodeURIComponent(base.slice(1)) : '';
      const sub = textOf(cr.subscriberCountText);
      if (!handle && sub.startsWith('@')) handle = sub;
      if (name) out.set(cr.channelId || name, { name, handle, id: cr.channelId || '' });
    }
    if (node.continuationCommand && node.continuationCommand.token) tokens.push(node.continuationCommand.token);
    for (const k in node) if (k !== 'channelRenderer' && k !== 'gridChannelRenderer') collect(node[k], out, tokens);
  }

  async function sapisidHash() {
    const m = document.cookie.match(/(?:^|;\s*)(?:SAPISID|__Secure-3PAPISID)=([^;]+)/);
    if (!m) return null;
    const ts = Math.floor(Date.now() / 1000);
    const data = new TextEncoder().encode(`${ts} ${m[1]} ${location.origin}`);
    const digest = await crypto.subtle.digest('SHA-1', data);
    const hex = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
    return `SAPISIDHASH ${ts}_${hex}`;
  }

  async function syncSubscriptions(force) {
    if (syncing) return;
    const { subs } = await chrome.storage.local.get('subs');
    if (!force && (!rt.settings.autoSyncSubs || (subs && Date.now() - (subs.syncedAt || 0) < SYNC_EVERY))) return;
    syncing = true;
    await chrome.storage.local.set({ subs: Object.assign({}, subs, { status: 'syncing' }) });
    try {
      const html = await (await fetch('/feed/channels', { credentials: 'same-origin' })).text();
      const data = jsonAfter(html, 'var ytInitialData =') || jsonAfter(html, 'window["ytInitialData"] =');
      if (!data) throw new Error('Could not read the subscriptions page.');
      const out = new Map();
      const queue = [];
      collect(data, out, queue);

      const context = jsonAfter(html, '"INNERTUBE_CONTEXT":');
      const seen = new Set();
      let pages = 0;
      while (context && queue.length && pages < 60) {
        const token = queue.shift();
        if (seen.has(token)) continue;
        seen.add(token);
        pages++;
        const auth = await sapisidHash();
        const headers = { 'Content-Type': 'application/json', 'X-Origin': location.origin, 'X-Goog-AuthUser': '0' };
        if (auth) headers.Authorization = auth;
        const res = await fetch('/youtubei/v1/browse?prettyPrint=false', {
          method: 'POST',
          credentials: 'same-origin',
          headers,
          body: JSON.stringify({ context, continuation: token }),
        });
        if (!res.ok) break;
        collect(await res.json(), out, queue);
      }

      const list = [...out.values()];
      const loggedIn = /(?:^|;\s*)(?:SAPISID|__Secure-3PAPISID)=/.test(document.cookie) || list.length > 0;
      await chrome.storage.local.set({
        subs: { list, syncedAt: Date.now(), status: loggedIn ? 'ok' : 'signed-out', error: '' },
      });
    } catch (err) {
      await chrome.storage.local.set({
        subs: Object.assign({}, subs, { status: 'error', error: String((err && err.message) || err), syncedAt: Date.now() }),
      });
    } finally {
      syncing = false;
    }
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.subsSyncRequest) syncSubscriptions(true);
  });

  // ---------- boot ----------

  rt.start(() => {
    if (document.body) startObserving();
    else document.addEventListener('DOMContentLoaded', startObserving, { once: true });
    setTimeout(() => syncSubscriptions(false), 4000);
  });
})();
