// Calm Feed: shared runtime for site adapters (YouTube, X, ...).
// Owns settings, the matcher, the connection to the local AI (through the background worker),
// judging, and the veil UI. A site adapter only finds items in its page and decides where veils go.

(function (root) {
  'use strict';
  const { resolveSettings, isActive, aiActive, topicLabel, levelOf } = root.CalmDefaults;
  const { decide } = root.CalmMatcher;

  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text) n.textContent = text;
    return n;
  }

  function button(cls, text, onClick) {
    const b = el('button', cls, text);
    b.type = 'button';
    b.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      onClick();
    });
    return b;
  }

  // The card that replaces a filtered item, shaped like the page's own items:
  //   layout 'stack': placeholder thumbnail on top, text below (YouTube grid)
  //   layout 'row':   placeholder thumbnail on the left, text on the right (YouTube search and sidebar)
  //   layout 'cover': a Calm Feed card covering the item at its exact size (X posts, sites/x.css)
  // mode: 'title' | 'channel' | 'hide' (pending veils use 'hide' to show no details).
  // tone 'focus': focus mode's blue card for things that aren't music (not a warning). headText replaces
  // the label line; safeText renames the second button ("Not alarming" by default).
  function buildVeil({ layout, mode, pending, held, label, ai, info, subscribed, followWord, showHandle, avatar, onShow, onSafe, tone, headText, safeText }) {
    const veil = el('div', `calm-veil calm-veil--${layout || 'row'}` + (pending ? ' calm-veil--pending' : '') + (tone ? ` calm-veil--${tone}` : ''));

    const thumb = el('div', 'calm-veil__thumb');
    thumb.appendChild(el('div', 'calm-veil__icon', pending ? '' : tone === 'focus' ? '🎧' : '🌿'));
    veil.appendChild(thumb);

    const meta = el('div', 'calm-veil__meta');
    if (avatar && layout === 'cover') {
      // The cover card's round icon takes the author's avatar; the leaf comes back if it fails to load.
      const img = el('img', 'calm-veil__thumb-img');
      img.src = avatar;
      img.alt = '';
      img.addEventListener('error', () => img.replaceWith(el('div', 'calm-veil__icon', '🌿')), { once: true });
      thumb.replaceChildren(img);
    } else if (avatar) {
      const img = el('img', 'calm-veil__avatar');
      img.src = avatar;
      img.alt = '';
      img.style.visibility = 'hidden'; // no broken-image icon while loading or if it fails
      img.addEventListener('load', () => (img.style.visibility = ''), { once: true });
      img.addEventListener('error', () => img.remove(), { once: true });
      meta.appendChild(img);
    }
    const body = el('div', 'calm-veil__body');
    const head = el('div', 'calm-veil__label');
    head.textContent = headText ? headText : tone === 'ragebait' && mode !== 'title' ? 'Filtered · Likely rage bait' : held ? 'Checking this post…' : pending ? 'Potentially alarming · checking' : mode === 'title' ? `Filtered · ${label}` : `Filtered ${info.noun || 'video'}`;
    if (ai && !pending) head.appendChild(el('span', 'calm-veil__chip', 'AI'));
    // X shows name and @handle like its own posts do; YouTube shows just the channel name.
    const who = showHandle ? [info.channel, info.handle].filter(Boolean).join(' ') : info.channel || info.handle;
    const whoLine = mode !== 'hide' && who ? el('div', 'calm-veil__channel', `${who}${subscribed ? ` · ${followWord || 'subscribed'}` : ''}`) : null;
    // Same order as the page's own metadata: title, channel, then the line YouTube uses for views.
    if (mode === 'title' && info.title) body.appendChild(el('div', 'calm-veil__title', info.title));
    else body.appendChild(head);
    if (whoLine) body.appendChild(whoLine);
    if (mode === 'title' && info.title) body.appendChild(head);

    const actions = el('div', 'calm-veil__actions');
    actions.appendChild(button('calm-veil__show', 'Show', onShow));
    if (onSafe) actions.appendChild(button('calm-veil__safe', safeText || 'Not alarming', onSafe));
    body.appendChild(actions);
    meta.appendChild(body);
    veil.appendChild(meta);

    // Keep clicks on the veil from reaching the link or post underneath.
    veil.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
    });
    return veil;
  }

  /**
   * opts:
   *   site            'youtube' | 'x' | 'instagram'
   *   storageKeys     storage.local keys to load (always include 'settings')
   *   buildMatcher(settings, store) -> matcher
   *   onApply()       settings changed: re-check everything
   *   onVerdicts(ids) AI verdicts arrived for these ids: re-check those items
   *   ignoreChange(changes) -> true to skip re-applying for this storage change
   *   stats()         numbers for the popup
   */
  function create(opts) {
    const rt = {
      settings: resolveSettings(null),
      store: {},
      matcher: null,
      active: false,
      aiOn: false,
      el,
      button,
      buildVeil,
    };
    let pauseTimer = null;

    // ---------- AI verdicts (through the background worker) ----------

    // id -> { alarming, topic, music, ragebait, source } | { pending: true } | { error: timestamp, reason }
    const verdicts = new Map();
    const toSend = new Map();
    const refreshIds = new Set();
    let flushTimer = null;
    let port = null;
    let refreshScheduled = false;

    function scheduleRefresh() {
      if (refreshScheduled) return;
      refreshScheduled = true;
      requestAnimationFrame(() => {
        refreshScheduled = false;
        if (!refreshIds.size) return;
        const ids = new Set(refreshIds);
        refreshIds.clear();
        opts.onVerdicts(ids);
      });
    }

    function getPort() {
      if (port) return port;
      try {
        port = chrome.runtime.connect({ name: 'calm-ai' });
      } catch (_) {
        return null; // extension was reloaded; this page keeps working on keywords
      }
      port.onMessage.addListener(onPortMessage);
      port.onDisconnect.addListener(() => {
        port = null;
        void chrome.runtime.lastError;
        // The worker restarted: ask again for anything still waiting.
        for (const [id, v] of verdicts) {
          if (v.pending) {
            verdicts.delete(id);
            refreshIds.add(id);
          }
        }
        scheduleRefresh();
      });
      port.postMessage({ type: 'hello' });
      return port;
    }

    function requestVerdict(info) {
      if (verdicts.has(info.id)) return;
      verdicts.set(info.id, { pending: true });
      toSend.set(info.id, { id: info.id, title: info.aiText || info.title, channel: info.channel || info.handle, video_id: info.videoId || null });
      if (!flushTimer) flushTimer = setTimeout(flush, 60);
    }

    function flush() {
      flushTimer = null;
      const items = [...toSend.values()];
      toSend.clear();
      if (!items.length) return;
      const p = getPort();
      try {
        if (!p) throw new Error('no port');
        p.postMessage({ type: 'classify', items });
      } catch (_) {
        for (const it of items) {
          verdicts.set(it.id, { error: Date.now() });
          refreshIds.add(it.id);
        }
        scheduleRefresh();
      }
    }

    function onPortMessage(msg) {
      if (msg.type === 'verdicts') {
        for (const v of msg.verdicts) {
          verdicts.set(v.id, { alarming: v.alarming, topic: v.topic, music: v.music, ragebait: v.ragebait, source: v.source, expiresAt: v.expiresAt || 0 });
          refreshIds.add(v.id);
        }
      } else if (msg.type === 'errors') {
        for (const id of msg.ids) {
          verdicts.set(id, { error: Date.now(), reason: msg.error || '' });
          refreshIds.add(id);
        }
      } else if (msg.type === 'reset') {
        verdicts.clear();
        opts.onApply();
        return;
      }
      scheduleRefresh();
    }

    function correct(info, patch) {
      const prev = verdicts.get(info.id) || {};
      verdicts.set(info.id, Object.assign({ music: prev.music, ragebait: false }, patch, { source: 'user' }));
      refreshIds.add(info.id);
      scheduleRefresh();
      const p = getPort();
      if (p) p.postMessage(Object.assign({ type: 'override', title: info.aiText || info.title, channel: info.channel || info.handle }, patch));
    }

    // "Not alarming" (also clears a rage-bait flag) and focus mode's "It's music".
    rt.markSafe = (info) => correct(info, { alarming: false, topic: 'none', ragebait: false });
    rt.markMusic = (info) => correct(info, { alarming: false, topic: 'none', music: true });

    // ---------- judging ----------

    // Returns { state: 'pass' | 'filter' | 'pending', label?, ai?, why? }
    rt.judge = function (info, ctx) {
      const ev = rt.matcher.evaluate(info, ctx);
      if (ev.kind === 'safe') return { state: 'pass', why: 'safe' };
      if (ev.kind === 'channel') return { state: 'filter', label: ev.label, topic: 'channels' };
      // "Filter with the AI only": a keyword hit only means "look at this first"; it never filters by itself.
      // Without the AI there's nothing else to decide, so then keywords work as usual.
      const aiOnly = rt.aiOn && !!rt.settings.ai.only;
      const keyword = ev.kind === 'topic';
      const byKeyword = keyword && !aiOnly ? { state: 'filter', label: ev.label, topic: ev.category } : { state: 'pass', why: aiOnly && keyword ? 'AI unavailable' : '' };
      if (!rt.aiOn || !info.id) return byKeyword;

      let v = verdicts.get(info.id);
      if (v && v.expiresAt && v.expiresAt <= Date.now()) {
        verdicts.delete(info.id); // its lifetime is over: ask again
        v = undefined;
      }
      if (v && 'alarming' in v) {
        if (v.alarming) {
          if (levelOf(rt.settings, v.topic) === 'off') return { state: 'pass', why: 'AI topic turned off' };
          return { state: 'filter', label: topicLabel(v.topic), ai: v.source !== 'user', topic: v.topic };
        }
        if (v.ragebait && levelOf(rt.settings, 'ragebait') !== 'off') return { state: 'filter', label: topicLabel('ragebait'), ai: true, ragebait: true, topic: 'ragebait' };
        return { state: 'pass', why: v.source === 'user' ? 'you marked it fine' : 'AI: calm' };
      }
      if (v && v.error && Date.now() - v.error < 60000) return byKeyword; // service down: keywords decide (or nothing, AI-only)
      const hold = !!(ctx && ctx.hold);
      if (keyword || hold || aiOnly || rt.settings.ai.scope === 'all') requestVerdict(info);
      // Keyword hits wait under a "checking" veil. With `hold` (X), everything waits until the AI has looked;
      // otherwise items the keywords didn't flag stay visible while it looks.
      if (keyword) return { state: 'pending', topic: ev.category };
      if (hold) return { state: 'pending', held: true, why: 'held until checked' };
      return { state: 'pass', why: v && v.pending ? 'AI checking' : '' };
    };

    // Focus mode (YouTube): only music passes. null = it may show; otherwise { state: 'focus', pending? }.
    // Music by its look first (playlists, "- Topic" channels, "Official Video"...), then the AI's "music" answer.
    rt.focus = function (info, ctx) {
      if (!rt.active || !rt.settings.focusMode) return null;
      if ((ctx && (ctx.playlist || ctx.music)) || rt.matcher.looksLikeMusic(info)) return null;
      const v = info.id ? verdicts.get(info.id) : null;
      if (v && 'alarming' in v) return v.music ? null : { state: 'focus' };
      if (!rt.aiOn || !info.id || (v && v.error && Date.now() - v.error < 60000)) return { state: 'focus' };
      requestVerdict(info);
      return { state: 'focus', pending: true };
    };

    // The level that applies to a judgement (its subject's own, or the overall one), and what it shows.
    rt.levelFor = (j) => levelOf(rt.settings, j && j.topic);
    rt.mode = (subscribed, j) => decide(rt.levelFor(j), subscribed);

    rt.debugMark = function (node, state, info, extra) {
      if (!rt.settings.debug) return;
      node.dataset.calmDebug = state;
      node.dataset.calmWhy = `${state}${extra ? ' (' + extra + ')' : ''} · "${(info.title || '').slice(0, 60)}" · ${info.channel || '?'} ${info.handle || ''}`;
    };

    // ---------- settings ----------

    function apply(store) {
      rt.store = store;
      rt.settings = resolveSettings(store.settings);
      rt.matcher = opts.buildMatcher(rt.settings, store);
      rt.active = isActive(rt.settings) && rt.settings.sites[opts.site] !== false;
      rt.aiOn = rt.active && aiActive(rt.settings);
      clearTimeout(pauseTimer);
      if (rt.settings.enabled && rt.settings.pausedUntil > Date.now()) {
        pauseTimer = setTimeout(() => chrome.storage.local.get(opts.storageKeys, apply), rt.settings.pausedUntil - Date.now() + 50);
      }
      document.documentElement.classList.toggle('calm-debug', !!rt.settings.debug);
      opts.onApply();
    }

    rt.rebuildMatcher = function () {
      rt.matcher = opts.buildMatcher(rt.settings, rt.store);
    };

    rt.start = function (ready) {
      chrome.storage.onChanged.addListener((changes, area) => {
        if (area !== 'local') return;
        if (!opts.storageKeys.some((k) => changes[k])) return;
        if (opts.ignoreChange && opts.ignoreChange(changes)) return;
        chrome.storage.local.get(opts.storageKeys, apply);
      });
      chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
        if (msg && msg.type === 'calm-stats') reply(Object.assign({ site: opts.site, active: rt.active }, opts.stats()));
      });
      chrome.storage.local.get(opts.storageKeys, (r) => {
        apply(r);
        if (ready) ready();
      });
    };

    return rt;
  }

  root.CalmRuntime = { create, el, button, buildVeil };
})(globalThis);
