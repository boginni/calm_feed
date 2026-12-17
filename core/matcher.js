// Calm Feed: site-independent matching and tier decisions.
// A site adapter extracts { title, channel, handle, extra } from an item and asks the matcher about it.

(function (root) {
  function norm(s) {
    return (s || '')
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/\s+/g, ' ')
      .trim();
  }

  // "Mídia NINJA", "@midianinja" and "midia-ninja" all become "midianinja".
  function normChannel(s) {
    return norm(s).replace(/^@/, '').replace(/[^\p{L}\p{N}]/gu, '');
  }

  function escapeRe(s) {
    return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  // One regex per list. Whole-word match, with "word*" meaning prefix match.
  function compileTerms(terms) {
    const alts = [];
    const seen = new Set();
    for (const raw of terms || []) {
      let t = norm(raw);
      if (!t || seen.has(t)) continue;
      seen.add(t);
      const prefix = t.endsWith('*');
      if (prefix) t = t.slice(0, -1).trim();
      if (!t) continue;
      const body = escapeRe(t).replace(/ /g, '\\s+');
      alts.push({ len: t.length, src: prefix ? body : body + '(?![\\p{L}\\p{N}])' });
    }
    if (!alts.length) return null;
    alts.sort((a, b) => b.len - a.len);
    return new RegExp('(?<![\\p{L}\\p{N}])(?:' + alts.map((a) => a.src).join('|') + ')', 'u');
  }

  function compilePhrases(phrases) {
    const list = (phrases || []).map(norm).filter(Boolean).sort((a, b) => b.length - a.length);
    if (!list.length) return null;
    return new RegExp(list.map(escapeRe).join('|'), 'gu');
  }

  const MUSIC_TITLE = /official (music )?video|official audio|lyric video|\blyrics?\b|visualizer|\(audio\)|clipe oficial|videoclipe|video oficial|audio oficial|\bletra\b|\bft\.|\bfeat\.|\bremix\b|\bacoustic\b|\bao vivo em\b|\blive at\b/;

  function looksLikeMusic(info) {
    const ch = norm(info.channel);
    if (ch.endsWith(' - topic') || ch.endsWith('vevo') || ch.endsWith(' - tema')) return true;
    return MUSIC_TITLE.test(norm(info.title));
  }

  function create(settings, subscriptions) {
    const cats = [];
    for (const c of Object.values(settings.categories)) {
      if (!c.enabled) continue;
      const re = compileTerms(c.terms);
      if (re) cats.push({ id: c.id, label: c.label, re });
    }
    const lv = (id) => (root.CalmDefaults ? root.CalmDefaults.levelOf(settings, id) : 'medium');
    const customRe = lv('custom') === 'off' ? null : compileTerms(settings.customTerms);
    if (customRe) cats.push({ id: 'custom', label: 'Your words', re: customRe });

    const blocked = new Set(lv('channels') === 'off' ? [] : (settings.blockedChannels || []).map(normChannel).filter(Boolean));
    const trusted = new Set((settings.trustedChannels || []).map(normChannel).filter(Boolean));
    const subs = new Set((settings.manualSubs || []).map(normChannel).filter(Boolean));
    for (const s of subscriptions || []) {
      if (s.name) subs.add(normChannel(s.name));
      if (s.handle) subs.add(normChannel(s.handle));
    }
    const allowRe = compilePhrases(settings.allowPhrases);

    function inSet(set, info) {
      return (info.channel && set.has(normChannel(info.channel))) || (info.handle && set.has(normChannel(info.handle)));
    }

    return {
      // Deterministic first pass. Returns { kind, label?, category? } where kind is:
      //   'safe'    trusted channel, music or playlist: never filtered, never sent to the AI
      //   'channel' blocked channel: always filtered, no AI needed
      //   'topic'   a keyword matched
      //   'none'    nothing matched
      evaluate(info, ctx) {
        if (inSet(trusted, info)) return { kind: 'safe' };
        if (inSet(blocked, info)) return { kind: 'channel', label: 'Filtered channel', category: 'channels' };
        if (ctx && ctx.playlist && settings.playlistsSafe) return { kind: 'safe' };
        if (settings.musicSafe && ((ctx && ctx.music) || looksLikeMusic(info))) return { kind: 'safe' };
        let text = norm([info.title, info.extra].filter(Boolean).join(' • '));
        if (!text) return { kind: 'none' };
        if (allowRe) text = text.replace(allowRe, ' ');
        for (const c of cats) {
          if (c.re.test(text)) return { kind: 'topic', label: c.label, category: c.id };
        }
        return { kind: 'none' };
      },

      // Kept for simple callers: null when fine, otherwise the evaluation.
      match(info, ctx) {
        const e = this.evaluate(info, ctx);
        return e.kind === 'channel' || e.kind === 'topic' ? e : null;
      },

      isSubscribed(info) {
        return inSet(subs, info);
      },

      looksLikeMusic(info) {
        return looksLikeMusic(info);
      },
    };
  }

  // What to show for a matched item at a level ('low' | 'medium' | 'high'): 'title' | 'channel' | 'hide'.
  function decide(level, subscribed) {
    if (level === 'low') return 'title';
    if (level === 'high') return 'hide';
    return subscribed ? 'title' : 'channel';
  }

  root.CalmMatcher = { create, decide, norm, normChannel, compileTerms };
})(globalThis);
