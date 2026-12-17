// Calm Feed: Instagram adapter.
// Judges posts by their words: the caption, plus the description Instagram writes for photos
// ("May be an image of 1 person and text that says '...'"), which often includes the text in the picture.
// It can't see inside a video; one with no caption passes. "Subscribed" means accounts you follow.

(function () {
  'use strict';
  const { create, norm, normChannel } = globalThis.CalmMatcher;

  const follows = new Set(); // compact handles, learned from "Following" buttons
  const revealed = new Set(); // post ids (or signatures) the user chose to show
  const passed = new Set(); // post ids already shown as fine: never held again if their text grows
  const paused = new WeakSet(); // videos stopped because a card covers them
  let ownHandle = '';

  const rt = globalThis.CalmRuntime.create({
    site: 'instagram',
    storageKeys: ['settings', 'igFollows'],
    buildMatcher: (settings) => {
      const ig = settings.instagram;
      return create(
        Object.assign({}, settings, {
          blockedChannels: [...settings.blockedChannels, ...settings.x.blockedAccounts, ...ig.blockedAccounts],
          trustedChannels: [...settings.trustedChannels, ...ig.trustedAccounts, ...(ownHandle ? [ownHandle] : [])],
          manualSubs: ig.manualFollows,
          musicSafe: false,
        }),
        [...follows].map((h) => ({ handle: h }))
      );
    },
    ignoreChange: (c) => !c.settings,
    onApply: () => {
      for (const h of (rt.store.igFollows && rt.store.igFollows.list) || []) follows.add(h);
      rt.rebuildMatcher();
      resetAll();
    },
    onVerdicts: (ids) => {
      document.querySelectorAll('[data-calm-id]').forEach((n) => {
        if (ids.has(n.dataset.calmId)) delete n.dataset.calmSig;
      });
      scanAll();
    },
    stats: () => ({
      veiled: document.querySelectorAll('[data-calm-ig="veiled"]').length,
      pending: document.querySelectorAll('[data-calm-ig="held"]').length,
      hidden: document.querySelectorAll('[data-calm-ig="hidden"]').length,
      follows: follows.size,
    }),
  });

  const clean = (t) => (t || '').replace(/\s+/g, ' ').trim();

  // ---------- Instagram's page structure ----------
  // Class names are random and change often, so nothing here uses them: only <article>, profile and post
  // links, image descriptions, dir="auto" on text people wrote, and button words (English, Portuguese, Spanish).

  const POST_LINK = 'a[href*="/p/"], a[href*="/reel/"]';
  const SHORTCODE = /\/(?:p|reel|reels|tv)\/([\w-]{5,})/;
  const RESERVED = new Set(['explore', 'reels', 'reel', 'direct', 'stories', 'accounts', 'p', 'tv', 'about', 'legal', 'audio', 'web', 'your_activity']);
  const FOLLOW = /^(follow|follow back|seguir|seguir de volta|seguir tambien)$/;
  const FOLLOWING = /^(following|requested|seguindo|solicitado|siguiendo)$/;
  const SPONSORED = /^(sponsored|patrocinado|publicidad|publicidade)$/;
  // Lines that aren't anyone's words: likes, comment counts, "suggested for you"...
  const UI_TEXT = /^(liked by|curtid[oa] por|les gusta a|le gusta a|view all|view \d|ver tod[oa]s|ver os|see translation|ver traducao|ver tradu|suggested for you|sugest|sugerid|original audio|audio original|add a comment|adicione um comentario|[\d.,\s]+(k|m|mil|mi)?\s*(likes?|curtidas?|me gusta|comments?|comentarios?|views?|visualizacoes)?$)/;
  const MORE = /\s*(?:…|\.\.\.)\s*(?:more|mais|más)?\s*$/i;
  const AUTO_ALT = /\b(may be|pode ser|puede ser)\b/i;
  const BARE_ALT = /^(photo|video|reel|foto|v[ií]deo|carousel)\b.{0,12}\b(by|de|por|compartilhad[oa]|shared)\b|^(no photo description|nenhuma descri)/i;
  const PROFILE_PIC = /profile picture|foto d[eo] perfil/i;

  const postIdOf = (href) => ((href || '').match(SHORTCODE) || [])[1] || '';

  function handleIn(href) {
    const m = (href || '').replace(/^https:\/\/www\.instagram\.com/, '').match(/^\/([A-Za-z0-9._]{1,30})\/?(?:\?.*)?$/);
    return m && !RESERVED.has(m[1].toLowerCase()) ? '@' + m[1] : '';
  }

  // What a photo's alt text really says: Instagram's description, or the author's own; '' when it only names them.
  function describe(alt) {
    const t = clean(alt);
    if (!t || PROFILE_PIC.test(t)) return '';
    const auto = t.search(AUTO_ALT);
    if (auto >= 0) return t.slice(auto);
    return BARE_ALT.test(t) ? '' : t;
  }

  function imagesOf(scope) {
    return [...scope.querySelectorAll('img[alt]')].filter((i) => !i.closest('.calm-veil') && !PROFILE_PIC.test(i.alt));
  }

  // The first profile link with words in it is the post's author.
  function authorOf(article) {
    for (const a of article.querySelectorAll('a[href]')) {
      if (a.closest('.calm-veil')) continue;
      const h = handleIn(a.getAttribute('href'));
      if (h && clean(a.textContent)) return h;
    }
    return '';
  }

  // Who wrote a text block: the first profile link inside it when it opens with that name, or the nearest one around it.
  function writerOf(block, article) {
    const own = [...block.querySelectorAll('a[href]')].find((a) => handleIn(a.getAttribute('href')));
    if (own && norm(block.textContent).startsWith(norm(own.textContent)) && !clean(own.textContent).startsWith('@')) return handleIn(own.getAttribute('href'));
    for (let n = block.parentElement, i = 0; n && n !== article && i < 5; n = n.parentElement, i++) {
      for (const a of n.querySelectorAll('a[href]')) {
        if (!block.contains(a) && handleIn(a.getAttribute('href'))) return handleIn(a.getAttribute('href'));
      }
    }
    return '';
  }

  // The caption: the first text block written by the author. Comments belong to other people, or come later.
  function captionOf(article, author) {
    let fallback = '';
    for (const b of article.querySelectorAll('h1[dir="auto"], span[dir="auto"], div[dir="auto"]')) {
      if (b.closest('.calm-veil, a, button, [role="button"], time, form, header')) continue;
      if (b.parentElement.closest('h1[dir="auto"], span[dir="auto"]') || b.querySelector('video, time, form')) continue;
      let t = clean(b.textContent);
      const name = author.slice(1);
      if (name && t.toLowerCase().startsWith(name.toLowerCase())) t = t.slice(name.length).trim();
      t = t.replace(MORE, '');
      if (!t || UI_TEXT.test(norm(t))) continue;
      const who = writerOf(b, article);
      if (b.tagName === 'H1' || (who && who === author)) return t;
      if (!who && t.length > fallback.length) fallback = t;
    }
    return fallback;
  }

  // ---------- following ----------

  const buttonsIn = (scope) => [...scope.querySelectorAll('button, [role="button"]')].filter((b) => !b.closest('.calm-veil'));

  // true / false from a Follow or Following button, null when there is none.
  function followButton(scope) {
    for (const b of buttonsIn(scope)) {
      const t = norm(b.textContent);
      if (FOLLOW.test(t)) return false;
      if (FOLLOWING.test(t)) return true;
    }
    return null;
  }

  function followed(article, info) {
    const b = followButton(article);
    if (b !== null) return b;
    if (rt.matcher.isSubscribed(info)) return true;
    // In the home feed, Instagram puts a Follow button on everything you don't follow, except ads.
    if (location.pathname !== '/') return false;
    return ![...article.querySelectorAll('span, a')].some((n) => !n.children.length && SPONSORED.test(norm(n.textContent)));
  }

  function learn() {
    let changed = false;
    const set = (handle, on) => {
      const key = normChannel(handle);
      if (!key || follows.has(key) === on) return;
      if (on) follows.add(key);
      else follows.delete(key);
      changed = true;
    };
    document.querySelectorAll('article').forEach((a) => {
      const b = followButton(a);
      const h = b === null ? '' : authorOf(a);
      if (h) set(h, b);
    });
    const header = document.querySelector('main header');
    const profile = handleIn(location.pathname);
    const b = header && profile ? followButton(header) : null;
    if (b !== null) set(profile, b);
    // Your own profile: the menu entry labelled "Profile".
    for (const a of ownHandle ? [] : document.querySelectorAll('a[href]')) {
      const h = /^(profile|perfil)$/.test(norm(a.textContent)) ? handleIn(a.getAttribute('href')) : '';
      if (!h) continue;
      ownHandle = h;
      rt.rebuildMatcher();
      document.querySelectorAll('[data-calm-sig]').forEach((n) => delete n.dataset.calmSig);
      break;
    }
    if (!changed) return;
    rt.rebuildMatcher();
    chrome.storage.local.set({ igFollows: { list: [...follows], updatedAt: Date.now() } });
  }

  // ---------- extraction ----------

  function makeInfo(handle, caption, desc) {
    const aiText = [caption.slice(0, 450), desc && `(image: ${desc.slice(0, 250)})`].filter(Boolean).join(' ');
    return { title: caption || desc, channel: '', handle, extra: desc, aiText, id: aiText ? 't:' + norm(aiText) : '', noun: 'post' };
  }

  function readPost(article) {
    const handle = authorOf(article);
    const caption = captionOf(article, handle);
    const imgs = imagesOf(article);
    const desc = [...new Set(imgs.map((i) => describe(i.alt)))].filter((d) => d && d !== caption).join(' · ');
    const link = [...article.querySelectorAll(POST_LINK)].find((a) => !a.closest('.calm-veil'));
    const postId = (link && postIdOf(link.getAttribute('href'))) || postIdOf(location.pathname);
    const info = makeInfo(handle, caption, desc);
    return { info, postId, subscribed: followed(article, info), media: article.querySelector('video') ? 'video' : imgs.length ? 'photo' : '' };
  }

  // A photo in a grid (Explore, profiles, "More posts"): its alt text is the caption or Instagram's description.
  function readTile(a) {
    const href = a.getAttribute('href');
    const alt = clean((imagesOf(a)[0] || {}).alt);
    const seg = href.replace(/^https:\/\/www\.instagram\.com/, '').split('/');
    const handle = SHORTCODE.test('/' + seg.slice(2).join('/')) && !RESERVED.has(seg[1]) ? '@' + seg[1] : handleIn(location.pathname);
    const info = makeInfo(handle, AUTO_ALT.test(alt) ? '' : describe(alt), AUTO_ALT.test(alt) ? describe(alt) : '');
    return { info, postId: postIdOf(href), subscribed: rt.matcher.isSubscribed(info), media: '' };
  }

  // ---------- cards ----------

  const veilOf = (node) => node.querySelector(':scope > .calm-veil');

  function clearItem(node) {
    delete node.dataset.calmIg;
    const v = veilOf(node);
    if (v) v.remove();
  }

  function processItem(node, tile) {
    const { info, postId, subscribed, media } = tile ? readTile(node) : readPost(node);
    const sig = [postId, info.handle, info.aiText, subscribed ? 1 : 0].join('␟');
    const covered = node.dataset.calmIg === 'veiled' || node.dataset.calmIg === 'held';
    if (node.dataset.calmSig === sig && (!covered || veilOf(node))) return;
    clearItem(node);
    node.dataset.calmSig = sig;
    if (info.id) node.dataset.calmId = info.id;
    else delete node.dataset.calmId;
    delete node.dataset.calmDebug;
    if (!rt.active) return;
    const key = postId || sig;
    if (!info.title && !info.handle) return rt.debugMark(node, 'empty', info);
    if (revealed.has(key)) return resume(node), rt.debugMark(node, 'shown', info);

    let j = rt.judge(info, { hold: rt.settings.instagram.holdUntilChecked && !passed.has(key) });
    // Opening a caption or sliding to the next photo adds words; don't cover what you're already reading to check them.
    if (j.state === 'pending' && passed.has(key)) j = { state: 'pass', why: 'rechecking' };
    rt.debugMark(node, j.state, info, j.label || j.why);
    if (j.state === 'pass') {
      // Only a post with words has been judged: a caption that loads late must still be held.
      if (info.id) passed.add(key);
      return resume(node);
    }
    passed.delete(key);

    const pending = j.state === 'pending';
    let mode = rt.mode(subscribed, j);
    if (!pending && mode === 'hide') {
      // A post you opened can't vanish, or the page would be blank: it gets a card without details instead.
      if (tile || !(node.closest('[role="dialog"]') || SHORTCODE.test(location.pathname))) {
        node.dataset.calmIg = 'hidden';
        return stopVideos(node);
      }
    }
    if (pending && mode === 'title') mode = 'channel'; // not judged yet: never show its text
    node.dataset.calmIg = pending ? 'held' : 'veiled';
    const veil = rt.buildVeil({
      layout: 'cover',
      mode,
      pending,
      held: j.held,
      label: j.label,
      ai: j.ai,
      info,
      subscribed,
      followWord: 'following',
      showHandle: true,
      onShow: () => {
        revealed.add(key);
        delete node.dataset.calmSig;
        processItem(node, tile);
      },
      onSafe: j.ai && mode !== 'hide' ? () => rt.markSafe(info) : null,
      safeText: j.ragebait ? 'Not rage bait' : '',
      tone: j.ragebait ? 'ragebait' : '',
    });
    veil.dataset.place = 'center';
    const body = veil.querySelector('.calm-veil__body');
    const label = body.querySelector('.calm-veil__label');
    if (media) label.after(rt.el('div', 'calm-veil__ctx', media === 'video' ? '▶ With video' : '🖼 With photo'));
    node.prepend(veil);
    stopVideos(node);
  }

  // ---------- video ----------

  const isCovered = (n) => !!n.closest('[data-calm-ig="veiled"], [data-calm-ig="held"], [data-calm-ig="hidden"]');

  function stopVideos(node) {
    node.querySelectorAll('video').forEach((v) => {
      if (v.paused) return;
      paused.add(v);
      v.pause();
    });
  }

  function resume(node) {
    node.querySelectorAll('video').forEach((v) => {
      if (!paused.has(v)) return;
      paused.delete(v);
      v.play().catch(() => {});
    });
  }

  // Instagram starts videos as they scroll into view; a covered one must not play, or be heard.
  document.addEventListener(
    'play',
    (e) => {
      if (!(e.target instanceof HTMLMediaElement) || !isCovered(e.target)) return;
      paused.add(e.target);
      e.target.pause();
    },
    true
  );

  // ---------- scanning ----------

  let lastTheme = 0;
  function detectTheme() {
    if (Date.now() - lastTheme < 1000) return;
    lastTheme = Date.now();
    const html = document.documentElement;
    let dark = html.classList.contains('__fb-dark-mode');
    for (const n of [document.body, html]) {
      const m = getComputedStyle(n).backgroundColor.match(/[\d.]+/g);
      if (!m || (m.length > 3 && +m[3] === 0)) continue;
      dark = 0.299 * m[0] + 0.587 * m[1] + 0.114 * m[2] < 128;
      break;
    }
    if (dark) html.dataset.calmDark = '';
    else delete html.dataset.calmDark;
  }

  function scanAll() {
    if (!document.body) return;
    detectTheme();
    learn();
    document.querySelectorAll('article').forEach((a) => {
      if (a.parentElement.closest('article')) return;
      // Some pages wrap a whole photo grid in an <article>: its photos are judged one by one instead.
      if (isGrid(a)) a.dataset.calmSig = 'grid';
      else processItem(a, false);
    });
    document.querySelectorAll(POST_LINK).forEach((a) => {
      const post = a.closest('article');
      if ((post && !isGrid(post)) || a.closest('.calm-veil') || !imagesOf(a).length) return;
      processItem(a, true);
    });
  }

  function isGrid(article) {
    const ids = new Set();
    for (const a of article.querySelectorAll(POST_LINK)) if (a.querySelector('img')) ids.add(postIdOf(a.getAttribute('href')));
    return ids.size > 1;
  }

  function resetAll() {
    const html = document.documentElement;
    if (rt.aiOn && rt.settings.instagram.holdUntilChecked) html.dataset.calmIgHold = '';
    else delete html.dataset.calmIgHold;
    passed.clear();
    document.querySelectorAll('[data-calm-sig]').forEach((n) => {
      clearItem(n);
      delete n.dataset.calmSig;
      delete n.dataset.calmDebug;
    });
    scanAll();
    document.querySelectorAll('article').forEach((a) => isCovered(a) || resume(a));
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
    if (mutations.some((m) => !(m.target.nodeType === 1 ? m.target : m.target.parentElement || document.body).closest('.calm-veil'))) schedule();
  });

  // "Forget learned follows" in the settings page.
  chrome.storage.onChanged.addListener((changes, area) => {
    const v = area === 'local' && changes.igFollows && changes.igFollows.newValue;
    if (v && (!v.list || !v.list.length) && follows.size) {
      follows.clear();
      rt.store.igFollows = v;
      rt.rebuildMatcher();
      resetAll();
    }
  });

  rt.start(() => {
    const go = () => {
      // Grid photos and recycled posts change through attributes (alt, href), not only new nodes.
      observer.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['alt', 'href'] });
      schedule();
    };
    if (document.body) go();
    else document.addEventListener('DOMContentLoaded', go, { once: true });
  });
})();
