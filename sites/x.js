// Calm Feed: X (Twitter) adapter.
// Finds posts and hands them to the shared runtime (core/runtime.js), which judges them with keywords,
// accounts and the local AI. On X, "subscribed" means "accounts you follow": Calm Feed learns them from
// the Follow/Following buttons it sees (profiles, hover cards, your Following list).

(function () {
  'use strict';
  const { create, norm, normChannel } = globalThis.CalmMatcher;

  const RESERVED = new Set([
    'home', 'explore', 'notifications', 'messages', 'i', 'settings', 'search', 'compose', 'jobs', 'communities',
    'premium', 'verified-choose', 'logout', 'login', 'tos', 'privacy', 'bookmarks', 'lists', 'grok', 'hashtag',
  ]);
  const NEWS_BOX = /what.?s happening|o que esta acontecendo|trending|trends for you|assuntos do momento|em alta|today.?s news|noticias|\bnews\b|tendencias/;

  const ID_SEP = '\u241e'; // ids hold post text, spaces included
  const revealed = new Set(); // signatures the user chose to show this page
  const follows = new Set(); // compact handles ("jovempannews") of accounts you follow
  let ownHandle = '';

  const rt = globalThis.CalmRuntime.create({
    site: 'x',
    storageKeys: ['settings', 'xFollows'],
    buildMatcher: (settings) => {
      const x = settings.x;
      const s = Object.assign({}, settings, {
        blockedChannels: [...settings.blockedChannels, ...x.blockedAccounts],
        trustedChannels: [...settings.trustedChannels, ...x.trustedAccounts, ...(ownHandle ? [ownHandle] : [])],
        manualSubs: x.manualFollows,
        musicSafe: false,
      });
      return create(s, [...follows].map((h) => ({ handle: h })));
    },
    // Follows we learn ourselves are already in memory; re-checking every post for them would be wasteful.
    ignoreChange: (c) => !c.settings,
    onApply: () => {
      loadFollows(rt.store.xFollows);
      rt.rebuildMatcher();
      resetAll();
    },
    onVerdicts: (ids) => {
      document.querySelectorAll('article[data-calm-ids]').forEach((a) => {
        if (a.dataset.calmIds.split(ID_SEP).some((id) => ids.has(id))) delete a.dataset.calmSig;
      });
      // In page order, so a reply sees its parent's new verdict (its signature includes it).
      posts().forEach(processPost);
    },
    stats: () => ({
      veiled: document.querySelectorAll('article[data-calm-x="veiled"]').length,
      pending: document.querySelectorAll('article[data-calm-x="held"]').length,
      hidden: document.querySelectorAll('[data-calm-x-cell="hidden"]:has(article)').length,
      shelves: document.querySelectorAll('[data-calm-x-box="hidden"]').length,
      follows: follows.size,
    }),
  });

  // ---------- extraction ----------

  const clean = (t) => (t || '').replace(/\s+/g, ' ').trim();

  // ---------- X's page structure ----------
  // X has shipped two very different web apps: the older one labels everything with data-testid
  // ("tweet", "tweetText", "User-Name", ...); the newer one (Dec 2026) has almost no labels. Every
  // selector lives here, for both, leaning on what a redesign is least likely to drop: <article>,
  // lang="" on post text, profile links, the like/reply bar.

  // A post in a timeline: an <article> that isn't inside another one (a repost wraps the post in a second article).
  const POST_SEL = 'article:not(article article)';
  const posts = () => document.querySelectorAll(POST_SEL);
  // The post's row in the timeline list.
  const CELL_SEL = '[data-testid="cellInnerDiv"], li[data-index]';
  // Post text: the old label, or the text block X tags with the post's language.
  const TEXT_SEL = '[data-testid="tweetText"], div[lang][dir]';
  const AVATAR_SEL = '[data-testid="Tweet-User-Avatar"], [data-post-avatar]';
  const BAR_SEL = '[data-engagement-action], [role="group"]';
  const VIDEO_SEL = '[data-testid="videoPlayer"], [data-testid="videoComponent"], video, img[src*="video_thumb"]';
  const PHOTO_SEL = '[data-testid="tweetPhoto"], img[src*="pbs.twimg.com/media/"]';
  const LINKCARD_SEL = '[data-testid="card.wrapper"], a[href*="//t.co/"]:has(img)';

  // The post itself inside its timeline article: a repost wraps it in a second <article>, under the
  // "X reposted" line. It's the article holding the like/reply bar.
  function contentOf(unit) {
    const bar = unit.querySelector(BAR_SEL);
    const c = bar && bar.closest('article');
    return c && unit.contains(c) ? c : unit;
  }

  // A quoted post inside the post: a box linking to another post, or (new X) an article of its own.
  function quoteBoxOf(content) {
    for (const box of content.querySelectorAll('article, div[role="link"]')) {
      if (box.closest('.calm-veil') || box.querySelector(BAR_SEL)) continue;
      if (box.querySelector(TEXT_SEL) || box.querySelector('a[href^="/"]')) return box;
    }
    return null;
  }

  // Post text blocks in `scope`, leaving out the quoted post and blocks nested in other blocks.
  function textBlocks(scope, skip) {
    return [...scope.querySelectorAll(TEXT_SEL)].filter(
      (t) => !t.closest('.calm-veil') && !(skip && skip.contains(t)) && !(t.parentElement && t.parentElement.closest(TEXT_SEL))
    );
  }

  // Name and @handle of whoever wrote `scope`: its "/handle" links, outside the text (mentions), the quote and the bar.
  function authorOf(scope, skip) {
    let name = '';
    let handle = '';
    for (const a of scope.querySelectorAll('a[href^="/"]')) {
      if ((skip && skip.contains(a)) || a.closest(TEXT_SEL) || a.closest('.calm-veil') || a.closest(BAR_SEL)) continue;
      if (a.querySelector('[data-testid="socialContext"]')) continue; // "X reposted", not the author
      const seg = (a.getAttribute('href') || '').split('/');
      if (seg.length !== 2 || !/^[A-Za-z0-9_]{1,15}$/.test(seg[1])) continue;
      const t = clean(a.textContent);
      if (!handle && t.startsWith('@')) handle = t;
      else if (!name && t && !t.startsWith('@')) name = t;
      if (name && handle) break;
    }
    return { name, handle };
  }

  // Display name and @handle from a User-Name block, a UserCell or a hover card.
  function userOf(block) {
    if (!block) return { name: '', handle: '' };
    let handle = '';
    let name = '';
    for (const a of block.querySelectorAll('a[href^="/"]')) {
      const t = clean(a.textContent);
      if (!handle && t.startsWith('@')) handle = t;
      else if (!name && t && !t.startsWith('@') && !/^\d/.test(t)) name = t;
    }
    if (!handle) {
      const m = clean(block.textContent).match(/@([A-Za-z0-9_]{1,15})/);
      if (m) handle = '@' + m[1];
    }
    if (!name) name = clean(block.textContent.split('@')[0]);
    return { name, handle };
  }

  // A post and the post it quotes are judged separately: a harmless "look at this" quoting something
  // alarming is alarming, and small models judge that far more reliably as two items than as one.
  function extract(article, parentInfo) {
    const content = contentOf(article);
    const qbox = quoteBoxOf(content);
    // Old X labels the author line; new X only has the profile links.
    const nameBlock = [...content.querySelectorAll('[data-testid="User-Name"]')].find((b) => !(qbox && qbox.contains(b)));
    const author = nameBlock ? userOf(nameBlock) : authorOf(content, qbox);
    const main = textBlocks(content, qbox).map((t) => clean(t.textContent)).join(' ').trim();
    const quote = qbox ? textBlocks(qbox).map((t) => clean(t.textContent)).join(' ').trim() : '';
    const cardEl = content.querySelector(LINKCARD_SEL);
    const card = cardEl && !(qbox && qbox.contains(cardEl)) ? clean(cardEl.textContent).slice(0, 200) : '';

    const own = [main, card && `(link: ${card})`].filter(Boolean).join(' ').slice(0, 600);
    // A reply is judged with the post it answers, so "this is terrifying" under a news post counts as news.
    const to = parentInfo && parentInfo.text ? [] : replyingTo(article);
    const replyCtx = parentInfo && parentInfo.text
      ? ` (replying to ${parentInfo.handle || 'a post'}: ${parentInfo.text.slice(0, 300)})`
      : to.length ? ` (replying to ${to.join(' ')})` : '';
    const aiText = own + replyCtx;
    const post = {
      title: main || card,
      channel: author.name,
      handle: author.handle,
      extra: card,
      aiText,
      id: aiText ? 't:' + norm(aiText) : '',
      noun: 'post',
    };
    let quoted = null;
    if (qbox && (quote || authorOf(qbox).handle)) {
      const q = authorOf(qbox);
      quoted = { title: quote, channel: q.name, handle: q.handle, extra: '', aiText: quote.slice(0, 600), id: quote ? 't:' + norm(quote.slice(0, 600)) : '', noun: 'post' };
    }
    return { post, quoted, text: own };
  }

  // ---------- threads, replies and reposts ----------
  // A post can show up in a timeline because of another post: a reply under its parent, a reply that only
  // says "Replying to @x", a repost. Those carry the other post's verdict, or are judged with it as context.

  // "Replying to @a @b", shown when the parent post isn't on screen.
  const REPLYING = /^(replying to|em resposta a|respondendo a|en respuesta a|respondiendo a|en reponse a)\b/;
  function replyingTo(article) {
    for (const link of article.querySelectorAll('a[href^="/"]')) {
      if (!clean(link.textContent).startsWith('@') || link.closest('[data-testid="User-Name"], .calm-veil, div[role="link"]') || link.closest(TEXT_SEL)) continue;
      // The line holding the link: a few levels up, short, starting with "Replying to".
      let d = link.parentElement;
      for (let i = 0; d && d !== article && i < 4; i++, d = d.parentElement) {
        const t = norm(clean(d.textContent));
        if (t.length > 160) break;
        if (REPLYING.test(t)) {
          return [...d.querySelectorAll('a[href^="/"]')].map((x) => clean(x.textContent)).filter((h) => h.startsWith('@'));
        }
      }
    }
    return [];
  }

  // "@someone reposted": the account that put this post in your timeline.
  function repostLink(article) {
    const sc = article.querySelector('[data-testid="socialContext"]');
    if (sc) return sc.closest('a[href^="/"]');
    // New X: the post sits in an inner article; the line above it holds a repost icon and the reposter's link.
    const content = contentOf(article);
    if (content === article || !article.querySelector('svg[data-icon*="repost"]')) return null;
    for (const a of article.querySelectorAll('a[href^="/"]')) if (!content.contains(a)) return a;
    return null;
  }

  function repostedBy(article) {
    const a = repostLink(article);
    const seg = a ? (a.getAttribute('href') || '').split('/')[1] : '';
    return seg && /^[A-Za-z0-9_]{1,15}$/.test(seg) ? '@' + seg : '';
  }

  // X draws a thin vertical line under the avatar of a post that continues into the next one (a thread,
  // or a parent shown above its reply). Measured once while the post is laid out, then remembered,
  // because a hidden post (High) has no size left to measure.
  function connectsDown(article) {
    if (article.dataset.calmDown) return article.dataset.calmDown === '1';
    const av = contentOf(article).querySelector(AVATAR_SEL);
    const a = av && av.getBoundingClientRect();
    if (!a || !a.width) return false;
    const cx = a.left + a.width / 2;
    let down = false;
    for (const d of article.querySelectorAll('div:empty')) {
      const b = d.getBoundingClientRect();
      if (b.width > 0 && b.width <= 4 && b.height >= 6 && b.top >= a.bottom - 4 && Math.abs(b.left + b.width / 2 - cx) <= 3) {
        down = true;
        break;
      }
    }
    article.dataset.calmDown = down ? '1' : '0';
    return down;
  }

  const statusId = () => (location.pathname.match(/^\/[^/]+\/status\/(\d+)/) || [])[1] || '';

  function idOf(article) {
    // New X puts the post's address on the clickable box around it; old X on the timestamp link.
    const box = article.closest('[data-href*="/status/"]');
    const t = article.querySelector('a[href*="/status/"] time');
    const href = box ? box.getAttribute('data-href') : t ? t.closest('a').getAttribute('href') : '';
    const m = (href || '').match(/\/status\/(\d+)/);
    return m ? m[1] : '';
  }

  // On a post's own page: the post itself (X gives it tabindex -1).
  function focalPost() {
    const id = statusId();
    if (!id) return null;
    for (const a of posts()) if (idOf(a) === id || (a.matches('[data-testid="tweet"]') && a.getAttribute('tabindex') === '-1')) return a;
    return null;
  }

  function prevArticle(article) {
    const cell = cellOf(article);
    const prev = cell && cell.previousElementSibling;
    return prev ? prev.querySelector(POST_SEL) : null;
  }

  // The post this one answers, when it's on the page.
  function parentOf(article, focal) {
    const prev = prevArticle(article);
    if (prev && connectsDown(prev)) return prev;
    if (!focal || focal === article || !(focal.compareDocumentPosition(article) & Node.DOCUMENT_POSITION_FOLLOWING)) return null;
    // Replies under the post, up to the next section ("Discover more", "More posts"), which isn't the thread.
    let c = cellOf(focal);
    const mine = cellOf(article);
    for (let i = 0; c && c !== mine && i < 400; i++, c = c.nextElementSibling) {
      if (c !== cellOf(focal) && !c.querySelector('article') && c.querySelector('h2, [role="heading"]')) return null;
    }
    return c === mine ? focal : null;
  }

  // What a post inherits: filtered or still checking because of the post it answers or the account behind it.
  function inherited(article, parent, info) {
    if (parent) {
      const s = parent.dataset.calmState;
      if (s === 'filter') return { state: 'filter', label: 'Reply to a filtered post' };
      if (s === 'pending') return { state: 'pending', held: true };
    }
    for (const h of replyingTo(article)) {
      if (rt.matcher.evaluate({ handle: h }).kind === 'channel') return { state: 'filter', label: 'Reply to a filtered account', topic: 'channels' };
    }
    const by = repostedBy(article);
    if (by && by !== info.handle && rt.matcher.evaluate({ handle: by }).kind === 'channel') {
      return { state: 'filter', label: 'Reposted by a filtered account', topic: 'channels' };
    }
    return null;
  }

  // Worst of the parts: filtered beats checking beats fine.
  function judgeParts(parts) {
    const ctx = { hold: !!rt.settings.x.holdUntilChecked };
    const results = parts.map((p) => ({ part: p, j: rt.judge(p, ctx) }));
    return results.find((r) => r.j.state === 'filter') || results.find((r) => r.j.state === 'pending') || results[0];
  }

  function avatarOf(article) {
    const img = contentOf(article).querySelector('[data-testid="Tweet-User-Avatar"] img, [data-post-avatar] img, .x-avatar img');
    return img && img.src && !img.src.startsWith('data:') ? img.src : '';
  }

  // ---------- posts ----------

  const cellOf = (article) => article.closest(CELL_SEL);

  // X renders with React, which rewrites `class` whenever a post re-renders (hover, live counts).
  // Everything Calm Feed marks on X therefore uses data- attributes, which React leaves alone.
  function clearPost(article) {
    delete article.dataset.calmX;
    const v = article.querySelector(':scope > .calm-veil');
    if (v) v.remove();
    const cell = cellOf(article);
    if (cell) delete cell.dataset.calmXCell;
  }

  // React can also rebuild a post's insides and drop our bar; then it has to be put back.
  function intact(article) {
    if (article.dataset.calmX === 'veiled' || article.dataset.calmX === 'held') return !!article.querySelector(':scope > .calm-veil');
    return true;
  }

  function processPost(article) {
    connectsDown(article); // measure before anything can hide it
    const parent = parentOf(article, focalPost());
    let parentInfo = null;
    // Once you chose to see the original, its replies are judged on their own words only.
    if (parent && parent.dataset.calmState !== 'shown') {
      const p = extract(parent);
      parentInfo = { handle: p.post.handle, text: p.text || (p.quoted && p.quoted.aiText) || '' };
    }
    const { post: info, quoted } = extract(article, parentInfo);
    const sig =
      info.aiText + '\u241f' + info.handle + '\u241f' + (quoted ? quoted.aiText + quoted.handle : '') +
      '\u241f' + (parent ? parent.dataset.calmState || '?' : '') + repostedBy(article);
    if (article.dataset.calmSig === sig && intact(article)) return;
    clearPost(article);
    article.dataset.calmSig = sig;
    const parts = [info, quoted].filter((p) => p && (p.title || p.handle));
    const ids = parts.map((p) => p.id).filter(Boolean);
    if (ids.length) article.dataset.calmIds = ids.join(ID_SEP);
    else delete article.dataset.calmIds;
    delete article.dataset.calmDebug;
    article.dataset.calmState = 'pass';
    if (!rt.active) return;
    if (!parts.length) return rt.debugMark(article, 'empty', info);
    if (revealed.has(sig)) return (article.dataset.calmState = 'shown'), rt.debugMark(article, 'shown', info);

    // Its own verdict (this also asks the AI right away), then whatever it inherits; the worse one wins.
    let { part, j } = judgeParts(parts);
    const inh = inherited(article, parent, info);
    if (inh && (inh.state === 'filter' ? j.state !== 'filter' : j.state === 'pass')) {
      j = inh;
      part = info;
    }
    article.dataset.calmState = j.state;
    rt.debugMark(article, j.state, info, (j.label || j.why || '') + (part === quoted ? ' via quote' : ''));
    if (j.state === 'pass') return;

    const subscribed = rt.matcher.isSubscribed(info);
    let mode = rt.mode(subscribed, j);
    if (j.state === 'filter' && mode === 'hide') {
      const cell = cellOf(article);
      if (cell) cell.dataset.calmXCell = 'hidden';
      else article.dataset.calmX = 'collapsed'; // outside a timeline: at least collapse it
      return;
    }
    // Checking or filtered, the post keeps its exact size: a Calm Feed card covers it (sites/x.css).
    const pending = j.state === 'pending';
    if (pending && mode === 'title') mode = 'channel'; // not judged yet: never show its text
    article.dataset.calmX = pending ? 'held' : 'veiled';
    const veil = rt.buildVeil({
        layout: 'cover',
        mode,
        pending,
        held: j.held,
        label: j.label && part === quoted ? `${j.label} (quoted post)` : j.label,
        ai: j.ai,
        info,
        subscribed,
        followWord: 'following',
        showHandle: true,
        avatar: rt.levelFor(j) === 'low' && mode === 'title' ? avatarOf(article) : '',
        onShow: () => {
          revealed.add(sig);
          clearPost(article);
          article.dataset.calmState = 'shown'; // its replies on this page follow it
          schedule();
        },
        onSafe: j.ai && mode !== 'hide' ? () => rt.markSafe(part) : null,
        safeText: j.ragebait ? 'Not rage bait' : '',
        tone: j.ragebait ? 'ragebait' : '',
    });
    shapeCard(veil, article, { parent: parentInfo || (parent ? extract(parent).post : null), quoted });
    // The post's box is a link: a click on the card (buttons included) must not open the post.
    veil.addEventListener('click', (e) => {
      if (!e.target.closest('button')) e.preventDefault();
      e.stopPropagation();
    });
    article.prepend(veil);
  }

  // What's in a post besides its text: photos, video, a link card, a quoted post.
  function mediaOf(article) {
    if (article.querySelector(VIDEO_SEL)) return 'video';
    if (article.querySelector(PHOTO_SEL)) return 'photo';
    if (article.querySelector(LINKCARD_SEL)) return 'link';
    return '';
  }

  // Lays the card out for the post under it:
  // - a line saying where the post comes from (a reply, a repost, a quote), so it's clear in context;
  // - the buttons in the middle when the post is big (media, a quote, a link card), or at the
  //   bottom-left, under the text, for a plain text post (sites/x.css).
  function shapeCard(veil, article, { parent, quoted }) {
    const bits = [];
    const by = repostedBy(article);
    if (by) {
      const sc = repostLink(article);
      const name = sc ? clean(sc.textContent).replace(/\s*(reposted|repostou|retweeted|retuitou|reposteó)\s*$/i, '') : '';
      bits.push(`🔁 Reposted by ${name && name !== by ? name + ' ' : ''}${by}`);
    }
    const to = parent ? [parent.handle].filter(Boolean) : replyingTo(article);
    if (parent || to.length) bits.push(`↩ Reply to ${to.join(' ') || 'a post'}`);
    if (quoted) bits.push(`❝ Quotes ${quoted.handle || 'a post'}`);
    const media = mediaOf(article);
    if (media) bits.push({ photo: '🖼 With photo', video: '▶ With video', link: '🔗 With link' }[media]);
    const place = media || quoted ? 'center' : 'corner';
    veil.dataset.place = place;
    const body = veil.querySelector('.calm-veil__body');
    const actions = veil.querySelector('.calm-veil__actions');
    if (!body || !actions) return;
    const ctxText = bits.join('  ·  ');

    if (place === 'center') {
      // Big post: "where it comes from" gets its own line under the label; buttons in the middle.
      if (ctxText) {
        const ctx = rt.el('div', 'calm-veil__ctx', ctxText);
        const label = body.querySelector('.calm-veil__label');
        if (label) label.after(ctx);
        else body.prepend(ctx);
      }
      body.appendChild(actions);
      return;
    }
    // Plain text post: one bottom row: "Not alarming" on the left, who posted it (and where it comes
    // from) in the middle, "Show" on the right. Sharing the row keeps a one-line post's card from overflowing.
    const foot = rt.el('div', 'calm-veil__foot');
    const safe = actions.querySelector('.calm-veil__safe');
    const show = actions.querySelector('.calm-veil__show');
    let who = body.querySelector('.calm-veil__channel');
    if (who && ctxText) who.textContent += '  ·  ' + ctxText;
    if (!who) who = rt.el('div', 'calm-veil__channel', ctxText);
    foot.appendChild(safe || rt.el('span', 'calm-veil__foot-gap'));
    foot.appendChild(who);
    if (show) foot.appendChild(show);
    actions.remove();
    body.appendChild(foot);
  }

  // ---------- trends and news boxes ----------

  // Climb to the rounded box around a sidebar section, as long as it holds nothing else.
  function outerBox(node) {
    let n = node;
    while (n.parentElement && n.parentElement.children.length === 1 && !n.parentElement.matches('[data-testid="sidebarColumn"]')) {
      n = n.parentElement;
    }
    return n;
  }

  function processTrends() {
    const hide = rt.active && rt.settings.x.hideTrends;
    const mark = (node, on) => {
      if (on) node.dataset.calmXBox = 'hidden';
      else delete node.dataset.calmXBox;
    };
    document.querySelectorAll('[data-testid="trend"]').forEach((t) => mark(t, hide));
    document.querySelectorAll('[data-testid="sidebarColumn"] section, [data-testid="sidebarColumn"] aside').forEach((sec) => {
      const heading = norm(clean((sec.querySelector('h2, [role="heading"]') || {}).textContent));
      const isNews = !!sec.querySelector('[data-testid="trend"]') || (!!heading && NEWS_BOX.test(heading));
      mark(outerBox(sec), hide && isNews);
    });
    // Explore page: trend and news-story cells.
    document.querySelectorAll(CELL_SEL).forEach((c) => {
      if (c.querySelector('article')) return;
      const isNews = !!c.querySelector('[data-testid="trend"], a[href^="/i/trending/"], a[href^="/i/events/"]');
      mark(c, hide && isNews);
    });
  }

  // ---------- follows ----------

  function loadFollows(stored) {
    for (const h of (stored && stored.list) || []) follows.add(h);
  }

  let saveTimer = null;
  function saveFollows() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => chrome.storage.local.set({ xFollows: { list: [...follows], updatedAt: Date.now() } }), 1500);
  }

  function profileHandle() {
    const seg = location.pathname.split('/')[1] || '';
    return seg && !RESERVED.has(seg.toLowerCase()) && /^[A-Za-z0-9_]{1,15}$/.test(seg) ? '@' + seg : '';
  }

  function learn() {
    let changed = false;
    const own = document.querySelector('[data-testid="SideNav_AccountSwitcher_Button"]');
    const me = own ? userOf(own).handle : '';
    if (me && me !== ownHandle) {
      ownHandle = me;
      changed = true;
    }
    const profile = profileHandle();
    document.querySelectorAll('[data-testid$="-unfollow"], [data-testid$="-follow"]').forEach((btn) => {
      if (btn.closest('article')) return;
      const box = btn.closest('[data-testid="UserCell"], [data-testid="HoverCard"]');
      const handle = box ? userOf(box).handle : btn.closest('[data-testid="primaryColumn"]') ? profile : '';
      if (!handle) return;
      const key = normChannel(handle);
      const following = btn.dataset.testid.endsWith('-unfollow');
      if (following && !follows.has(key)) {
        follows.add(key);
        changed = true;
      } else if (!following && follows.has(key)) {
        follows.delete(key);
        changed = true;
      }
    });
    if (changed) {
      saveFollows();
      rt.rebuildMatcher();
      // Following someone changes how their posts are shown on Medium.
      document.querySelectorAll('article[data-calm-sig]').forEach((a) => delete a.dataset.calmSig);
    }
  }

  // ---------- theme ----------

  let lastTheme = 0;
  function detectTheme() {
    if (Date.now() - lastTheme < 1000 || !document.body) return;
    lastTheme = Date.now();
    const html = document.documentElement;
    let dark = null;
    const theme = (html.dataset.theme || '').toLowerCase();
    if (/light/.test(theme)) dark = false;
    else if (/dark|dim|lights/.test(theme)) dark = true;
    if (dark === null) {
      // The first opaque background from the body up.
      for (const el of [document.body, html]) {
        const m = getComputedStyle(el).backgroundColor.match(/[\d.]+/g);
        if (!m || (m.length > 3 && +m[3] === 0)) continue;
        dark = 0.299 * m[0] + 0.587 * m[1] + 0.114 * m[2] < 128; // Dim and Lights out
        break;
      }
    }
    if (dark === null) return;
    if (dark) html.dataset.calmDark = '';
    else delete html.dataset.calmDark;
  }

  // ---------- scanning ----------

  function scanAll() {
    if (!document.body) return;
    detectTheme();
    learn();
    posts().forEach(processPost);
    processTrends();
  }

  // Holding posts: keep new posts invisible until processPost has seen them, so nothing flashes.
  // Only while holding can actually work (filtering on, AI on), so a broken setup never blanks X.
  function updateHold() {
    const on = rt.aiOn && !!rt.settings.x.holdUntilChecked;
    if (on) document.documentElement.dataset.calmXHold = '';
    else delete document.documentElement.dataset.calmXHold;
  }

  function resetAll() {
    updateHold();
    document.querySelectorAll('article[data-calm-sig]').forEach((a) => {
      clearPost(a);
      delete a.dataset.calmSig;
      delete a.dataset.calmDebug;
    });
    document.querySelectorAll('[data-calm-x-box]').forEach((b) => delete b.dataset.calmXBox);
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
      if (!t || !t.closest || t.closest('.calm-veil')) continue;
      if (t.closest('[data-testid="videoPlayer"]')) continue; // playing videos mutate constantly
      schedule();
      return;
    }
  });

  // "Forget learned follows" in the settings page.
  chrome.storage.onChanged.addListener((changes, area) => {
    const v = area === 'local' && changes.xFollows && changes.xFollows.newValue;
    if (v && (!v.list || !v.list.length) && follows.size) {
      follows.clear();
      rt.rebuildMatcher();
      resetAll();
    }
  });

  rt.start(() => {
    const go = () => {
      observer.observe(document.body, { childList: true, subtree: true, characterData: true });
      schedule();
    };
    if (document.body) go();
    else document.addEventListener('DOMContentLoaded', go, { once: true });
  });
})();
