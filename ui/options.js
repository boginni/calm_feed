const { resolveSettings, CATEGORIES, DEFAULT_SETTINGS, EXTRA_SUBJECTS, LEVELS, levelOf, presetPatch, levelPatch } = globalThis.CalmDefaults;

let stored = {};

const lines = (text) =>
  text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

let savedTimer = null;
function save(patch) {
  stored = Object.assign({}, stored, patch);
  chrome.storage.local.set({ settings: stored });
  renderProtection();
  const badge = document.getElementById('saved');
  badge.classList.add('show');
  clearTimeout(savedTimer);
  savedTimer = setTimeout(() => badge.classList.remove('show'), 1200);
}

function debounce(fn, ms) {
  let t;
  return (...a) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...a), ms);
  };
}

function saveCategory(id, patch) {
  const cats = Object.assign({}, stored.categories);
  cats[id] = Object.assign({}, cats[id], patch);
  save({ categories: cats });
}

// ---------- protection: a preset, or a level per subject ----------

const LEVEL_NAMES = { off: 'Off', low: 'Low', medium: 'Medium', high: 'High' };
const SUBJECT_NOTES = { violence: 'Fights, assaults, graphic videos', aidoom: 'Fear about AI and jobs', ragebait: 'AI only · experimental', channels: 'Your channel and account lists' };

function renderProtection() {
  const s = resolveSettings(stored);
  document.querySelectorAll('[data-tier]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.tier === s.tier)));
  document.getElementById('custom-note').hidden = s.tier !== 'custom';
  const body = document.getElementById('subjects');
  body.textContent = '';
  const subjects = CATEGORIES.map((c) => ({ id: c.id, label: c.label })).concat(EXTRA_SUBJECTS);
  for (const sub of subjects) {
    const tr = document.createElement('tr');
    const name = document.createElement('td');
    name.textContent = sub.label;
    if (SUBJECT_NOTES[sub.id]) {
      const small = document.createElement('small');
      small.textContent = SUBJECT_NOTES[sub.id];
      name.appendChild(small);
    }
    const cell = document.createElement('td');
    const seg = document.createElement('div');
    seg.className = 'seg';
    seg.setAttribute('role', 'group');
    seg.setAttribute('aria-label', `${sub.label} level`);
    const current = levelOf(s, sub.id);
    for (const lv of LEVELS) {
      const b = document.createElement('button');
      b.type = 'button';
      b.dataset.level = lv;
      b.textContent = LEVEL_NAMES[lv];
      b.setAttribute('aria-pressed', String(lv === current));
      b.addEventListener('click', () => {
        const now = resolveSettings(stored);
        save(levelPatch(now, sub.id, lv, stored));
        renderCategories(resolveSettings(stored));
        renderAiSettings();
      });
      seg.appendChild(b);
    }
    cell.appendChild(seg);
    tr.append(name, cell);
    body.appendChild(tr);
  }
}

function renderCategories(s) {
  const root = document.getElementById('categories');
  root.textContent = '';
  for (const def of CATEGORIES) {
    const c = s.categories[def.id];
    const details = document.createElement('details');
    const summary = document.createElement('summary');

    const sw = document.createElement('label');
    sw.className = 'switch';
    sw.addEventListener('click', (e) => e.stopPropagation()); // don't open/close the section
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.checked = c.enabled;
    box.addEventListener('change', () => saveCategory(def.id, { enabled: box.checked }));
    sw.append(box, document.createElement('span'));

    const name = document.createElement('span');
    name.className = 'name';
    name.textContent = c.label;
    const count = document.createElement('span');
    count.className = 'count muted';
    count.textContent = `${c.terms.length} terms · edit`;
    summary.append(sw, name, count);

    const area = document.createElement('textarea');
    area.value = c.terms.join('\n');
    area.addEventListener(
      'input',
      debounce(() => {
        const terms = lines(area.value);
        count.textContent = `${terms.length} terms · edit`;
        saveCategory(def.id, { terms });
      }, 500)
    );

    const actions = document.createElement('div');
    actions.className = 'list-actions';
    const reset = document.createElement('button');
    reset.className = 'btn';
    reset.textContent = 'Restore default terms';
    reset.addEventListener('click', () => {
      area.value = def.terms.join('\n');
      count.textContent = `${def.terms.length} terms · edit`;
      saveCategory(def.id, { terms: undefined });
    });
    actions.appendChild(reset);

    details.append(summary, area, actions);
    root.appendChild(details);
  }
}

function renderSubs(subs) {
  const el = document.getElementById('sub-status');
  const n = (subs && subs.list && subs.list.length) || 0;
  const when = subs && subs.syncedAt ? new Date(subs.syncedAt).toLocaleString() : null;
  const status = subs && subs.status;
  if (status === 'syncing') el.textContent = 'Syncing…';
  else if (status === 'error') el.textContent = `Last sync failed: ${subs.error}. ${n} channels kept from before.`;
  else if (status === 'signed-out') el.textContent = 'You seem to be signed out of YouTube, so no subscriptions were found.';
  else if (when) el.textContent = `${n} subscribed channels, last synced ${when}.`;
  else el.textContent = 'Not synced yet. Open YouTube while signed in, or press Sync now with a YouTube tab open.';
}

function render() {
  const s = resolveSettings(stored);
  renderProtection();
  renderCategories(s);
  for (const key of ['customTerms', 'blockedChannels', 'trustedChannels', 'allowPhrases', 'manualSubs']) {
    document.getElementById(key).value = (s[key] || []).join('\n');
  }
  document.querySelectorAll('[data-bool]').forEach((box) => (box.checked = !!s[box.dataset.bool]));
  renderRelayDebug(s);
}

// Relay debug (About → Troubleshooting tools): the relay's address, read fresh from Firestore, and a ping to its
// /v1/health. Only when the switch is on.
async function renderRelayDebug(s) {
  const box = document.getElementById('relay-debug');
  box.hidden = !s.relayDebug;
  if (!s.relayDebug) return;
  const urlLine = document.getElementById('relay-debug-url');
  urlLine.textContent = 'Checking…';
  const r = await chrome.runtime.sendMessage({ type: 'relay-debug' }).catch((e) => ({ error: e.message }));
  urlLine.textContent = r && r.url ? r.url : `Unknown: ${(r && r.error) || 'no answer'}`;
}

document.getElementById('relay-ping').addEventListener('click', async () => {
  const result = document.getElementById('relay-ping-result');
  result.textContent = 'Pinging…';
  const r = await chrome.runtime.sendMessage({ type: 'relay-debug', ping: true }).catch((e) => ({ error: e.message }));
  if (r && r.url) document.getElementById('relay-debug-url').textContent = r.url;
  if (!r || r.error) result.textContent = `No answer: ${(r && r.error) || 'unknown error'}`;
  else if (r.ok) result.textContent = `Working · answered in ${r.ms} ms${r.version ? ` · version ${r.version}` : ''}`;
  else result.textContent = `Answered in ${r.ms} ms, but not OK (HTTP ${r.status})`;
});

// ---------- wiring ----------

document.querySelectorAll('[data-tier]').forEach((b) =>
  b.addEventListener('click', () => {
    save(presetPatch(resolveSettings(stored), b.dataset.tier, stored));
    renderCategories(resolveSettings(stored));
  })
);

for (const key of ['customTerms', 'blockedChannels', 'trustedChannels', 'allowPhrases', 'manualSubs']) {
  const area = document.getElementById(key);
  area.addEventListener('input', debounce(() => save({ [key]: lines(area.value) }), 500));
}

document.querySelectorAll('[data-reset]').forEach((b) =>
  b.addEventListener('click', () => {
    const key = b.dataset.reset;
    document.getElementById(key).value = DEFAULT_SETTINGS[key].join('\n');
    save({ [key]: undefined });
  })
);

document.querySelectorAll('[data-bool]').forEach((box) =>
  box.addEventListener('change', () => {
    save({ [box.dataset.bool]: box.checked });
    if (box.dataset.bool === 'relayDebug') renderRelayDebug(resolveSettings(stored));
  })
);

document.getElementById('sync').addEventListener('click', async () => {
  const tabs = await chrome.tabs.query({ url: 'https://www.youtube.com/*' });
  if (!tabs.length) {
    document.getElementById('sub-status').textContent = 'Open a YouTube tab first, then press Sync now again.';
    return;
  }
  chrome.storage.local.set({ subsSyncRequest: Date.now() });
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.subs) renderSubs(changes.subs.newValue);
});

chrome.storage.local.get(['settings', 'subs'], (r) => {
  stored = r.settings || {};
  render();
  renderSubs(r.subs);
});

// ---------- AI ----------

function saveAi(patch) {
  save({ ai: Object.assign({}, resolveSettings(stored).ai, patch) });
}

// Everything stays where it is: what doesn't apply right now is greyed out, never hidden.
function renderAiSettings() {
  const ai = resolveSettings(stored).ai;
  document.querySelectorAll('[data-ai]').forEach((box) => (box.checked = !!ai[box.dataset.ai]));
  document.querySelectorAll('input[name="scope"]').forEach((r) => (r.checked = r.value === ai.scope));
  const ownReady = !!(ai.own.baseUrl && ai.own.apiKey && ai.own.model);
  // Every switch can always be flipped; what's missing is said next to it, never by disabling it.
  document.querySelectorAll('[data-src]').forEach((box) => (box.checked = !!ai.sources[box.dataset.src]));
  const ownLine = document.getElementById('own-line');
  ownLine.textContent = ownReady
    ? `${ai.own.model} at ${new URL(ai.own.baseUrl).hostname}, called from this browser. No account needed.`
    : ai.sources.own
      ? 'On, but no key added yet: add one with Add key.'
      : 'Any OpenAI-compatible API, called from this browser. No key added yet. No account needed.';
  ownLine.classList.toggle('warn-line', !ownReady && !!ai.sources.own);
  document.getElementById('own-open').textContent = ownReady ? 'Edit key' : 'Add key';
}

document.querySelectorAll('[data-ai]').forEach((box) =>
  box.addEventListener('change', () => {
    saveAi({ [box.dataset.ai]: box.checked });
    renderAiSettings();
    refreshAi();
  })
);
document.querySelectorAll('input[name="scope"]').forEach((r) => r.addEventListener('change', () => saveAi({ scope: r.value })));
document.querySelectorAll('[data-src]').forEach((box) =>
  box.addEventListener('change', () => {
    const ai = resolveSettings(stored).ai;
    saveAi({ sources: Object.assign({}, ai.sources, { [box.dataset.src]: box.checked }) });
    chrome.runtime.sendMessage({ type: 'backend-changed' }).catch(() => {});
    renderAiSettings();
    refreshAi();
  })
);

// Each judge's line: whether it can answer now (core/cloud.js, the service's /status, the last problem seen).
async function refreshAi() {
  const s = resolveSettings(stored);
  const st = (await chrome.storage.local.get('aiStatus')).aiStatus;
  const judges = (st && st.judges) || {};
  refreshLocal();
  const relayLine = document.getElementById('relay-line');
  const auth = await CalmCloud.client(s.cloud).stored();
  const rj = judges.cloud;
  relayLine.classList.toggle('warn-line', !auth || !!(rj && !rj.ok));
  if (!auth) relayLine.textContent = "⚠️ You're not signed in: the relay needs your Calm Feed account. Sign in on the Calm Feed account page.";
  else if (rj && !rj.ok) relayLine.textContent = rj.state === 'cloud-limit' ? rj.error : `Problem: ${rj.error}`;
  else relayLine.textContent = `Signed in as ${auth.email}. Asked when the local AI model can't answer. Empty address: the one Calm Feed points users to.`;
  const oj = judges.own;
  if (oj && !oj.ok && s.ai.sources.own) document.getElementById('own-line').textContent = `Problem: ${oj.error}`;
}

chrome.storage.onChanged.addListener((changes) => {
  if (changes.aiStatus) refreshAi();
});

const SAMPLES = [
  ['O Capitalismo Está com os Dias Contados nos Estados Unidos?', "Carol 'Brocoli' Zoccoli"],
  ['Elon just cancelled the future', 'Chris Norlund'],
  ['OS CARROS CHINESES ESTÃO DESTRUINDO A INDÚSTRIA BRASILEIRA!', 'Felipe Durante'],
  ['God of War Ragnarök - Gameplay Parte 1', 'Gamer BR'],
  ['Lofi hip hop radio 📚 beats to relax/study to', 'Lofi Girl'],
  ['Receita de bolo de cenoura fofinho', 'Ana Maria Brogui'],
];

const JUDGE_NAMES = { local: 'the local AI model', cloud: 'the relay', own: 'your API key' };

// The same order as real titles, never from memory; the results open in a dialog.
document.getElementById('ai-test').addEventListener('click', async (e) => {
  const out = document.getElementById('test-out');
  out.textContent = '';
  const add = (text, cls) => {
    const li = document.createElement('li');
    li.textContent = text;
    if (cls) li.className = cls;
    out.appendChild(li);
  };
  add('Asking…', 'muted');
  document.getElementById('test-dialog').showModal();
  e.target.disabled = true;
  const t0 = performance.now();
  const items = SAMPLES.map(([title, channel], i) => ({ id: String(i), title, channel }));
  const r = await chrome.runtime.sendMessage({ type: 'ai-test', items }).catch((err) => ({ error: err.message }));
  out.textContent = '';
  if (r.error) add(r.error);
  else {
    const byId = new Map(r.verdicts.map((v) => [v.id, v]));
    SAMPLES.forEach(([title, channel], i) => {
      const v = byId.get(String(i));
      add(v ? `${v.alarming ? '🔴 alarming' : '🟢 fine'} (${v.topic}) by ${JUDGE_NAMES[v.by] || v.by}${v.test ? ', test answer' : ''}: ${title} / ${channel}` : `⚠️ no answer: ${title}`);
    });
    for (const p of r.problems) add(`${JUDGE_NAMES[p.backend] || p.backend}: ${p.error}`, 'muted');
    add(`${Math.round(performance.now() - t0)} ms`, 'muted');
  }
  e.target.disabled = false;
});

// ---------- what the AI remembered (on this device) ----------

let vfilter = 'alarming';
let voffset = 0;
const VPAGE = 50;

async function loadVerdicts(reset) {
  if (reset) voffset = 0;
  const rows = document.getElementById('vrows');
  const stats = document.getElementById('vstats');
  const more = document.getElementById('vmore');
  const data = await chrome.runtime.sendMessage({
    type: 'verdicts-list',
    filter: vfilter,
    search: document.getElementById('vsearch').value.trim(),
    offset: voffset,
    limit: VPAGE,
  });
  const st = data.stats;
  stats.textContent = `${st.total} titles remembered · ${st.alarming} flagged · ${st.user} corrected by you`;
  if (reset) rows.textContent = '';
  for (const v of data.verdicts) {
    const tr = document.createElement('tr');
    const t = document.createElement('td');
    t.className = 't';
    t.textContent = v.title || '(title not kept)';
    const meta = document.createElement('small');
    const left = v.expiresAt ? Math.max(0, Math.round((v.expiresAt - Date.now()) / 60000)) : null;
    meta.textContent = [
      v.channel,
      v.at && new Date(v.at).toLocaleString(),
      v.source === 'user' ? 'your correction' : '',
      v.test ? 'test answer (random)' : '',
      left !== null ? `asked again in ${left} min` : '',
    ]
      .filter(Boolean)
      .join(' · ');
    t.appendChild(meta);
    const topic = document.createElement('td');
    const pill = document.createElement('span');
    pill.className = 'pill';
    pill.textContent = v.alarming ? CalmDefaults.topicLabel(v.topic) : v.ragebait ? 'Rage bait' : v.music ? 'Music' : 'Fine';
    topic.appendChild(pill);
    const act = document.createElement('td');
    if (v.title) {
      const flip = document.createElement('button');
      flip.className = 'btn';
      flip.textContent = v.alarming ? 'Not alarming' : 'Filter this';
      flip.addEventListener('click', async () => {
        flip.disabled = true;
        const res = await chrome.runtime.sendMessage({ type: 'override', title: v.title, channel: v.channel, alarming: !v.alarming });
        if (res && res.error) alert(res.error);
        loadVerdicts(true);
      });
      act.appendChild(flip);
    }
    tr.append(t, topic, act);
    rows.appendChild(tr);
  }
  if (!data.verdicts.length && reset) {
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    td.className = 'muted';
    td.textContent = 'Nothing here yet.';
    tr.appendChild(td);
    rows.appendChild(tr);
  }
  more.hidden = data.verdicts.length < VPAGE;
  voffset += data.verdicts.length;
}

document.querySelectorAll('[data-vfilter]').forEach((b) =>
  b.addEventListener('click', () => {
    vfilter = b.dataset.vfilter;
    document.querySelectorAll('[data-vfilter]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    loadVerdicts(true);
  })
);
document.getElementById('vsearch').addEventListener('input', debounce(() => loadVerdicts(true), 300));
document.getElementById('vmore').addEventListener('click', () => loadVerdicts(false));
document.getElementById('vclear').addEventListener('click', async () => {
  if (!confirm('Forget every AI verdict on this device? Your own corrections are kept.')) return;
  await chrome.runtime.sendMessage({ type: 'cache-clear', keepCorrections: true });
  loadVerdicts(true);
});

chrome.storage.local.get('settings', (r) => {
  stored = r.settings || stored;
  renderAiSettings();
  refreshAi();
  loadVerdicts(true);
});

// ---------- sites and X ----------

const X_LISTS = { xBlocked: 'blockedAccounts', xTrusted: 'trustedAccounts', xManualFollows: 'manualFollows' };

function saveX(patch) {
  save({ x: Object.assign({}, resolveSettings(stored).x, patch) });
}

function renderSitesAndX() {
  const s = resolveSettings(stored);
  document.querySelectorAll('[data-site]').forEach((box) => (box.checked = s.sites[box.dataset.site] !== false));
  document.querySelectorAll('[data-xbool]').forEach((box) => (box.checked = !!s.x[box.dataset.xbool]));
  for (const [id, key] of Object.entries(X_LISTS)) document.getElementById(id).value = (s.x[key] || []).join('\n');
}

function renderFollows(xFollows) {
  const n = (xFollows && xFollows.list && xFollows.list.length) || 0;
  document.getElementById('xFollowsStatus').textContent = n
    ? `Calm Feed knows ${n} account${n === 1 ? '' : 's'} you follow.`
    : "Calm Feed doesn't know who you follow yet.";
}

document.querySelectorAll('[data-site]').forEach((box) =>
  box.addEventListener('change', () => save({ sites: Object.assign({}, resolveSettings(stored).sites, { [box.dataset.site]: box.checked }) }))
);
document.querySelectorAll('[data-xbool]').forEach((box) => box.addEventListener('change', () => saveX({ [box.dataset.xbool]: box.checked })));
for (const [id, key] of Object.entries(X_LISTS)) {
  const area = document.getElementById(id);
  area.addEventListener('input', debounce(() => saveX({ [key]: lines(area.value) }), 500));
}
document.getElementById('xBlockedReset').addEventListener('click', () => {
  document.getElementById('xBlocked').value = CalmDefaults.BLOCKED_X_ACCOUNTS.join('\n');
  saveX({ blockedAccounts: CalmDefaults.BLOCKED_X_ACCOUNTS });
});
document.getElementById('xFollowsForget').addEventListener('click', async () => {
  if (!confirm('Forget every account Calm Feed learned you follow on X?')) return;
  await chrome.storage.local.set({ xFollows: { list: [], updatedAt: Date.now() } });
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.xFollows) renderFollows(changes.xFollows.newValue);
});

chrome.storage.local.get(['settings', 'xFollows'], (r) => {
  stored = r.settings || stored;
  renderSitesAndX();
  renderFollows(r.xFollows);
});

// ---------- Calm Feed account (the relay) ----------

function saveCloud(patch) {
  save({ cloud: Object.assign({}, resolveSettings(stored).cloud, patch) });
}

function renderCloudSettings() {
  const s = resolveSettings(stored);
  document.getElementById('cloud-email').value = s.cloud.email || '';
  document.getElementById('cloud-device').value = s.cloud.deviceName || '';
  document.getElementById('local-url').value = s.ai.localUrl || '';
  document.getElementById('relay-url').value = s.cloud.relayUrl || '';
  document.getElementById('own-url').value = s.ai.own.baseUrl || '';
  document.getElementById('own-key').value = s.ai.own.apiKey || '';
  document.getElementById('own-model').value = s.ai.own.model || '';
}

document.getElementById('cloud-device').addEventListener('change', (e) => saveCloud({ deviceName: e.target.value.trim().slice(0, 60) }));

document.getElementById('cloud-signin').addEventListener('click', async (e) => {
  const pw = document.getElementById('cloud-password');
  const s = resolveSettings(stored);
  const email = document.getElementById('cloud-email').value.trim();
  if (email !== s.cloud.email) saveCloud({ email });
  e.target.disabled = true;
  try {
    await CalmCloud.client(s.cloud).signIn(email, pw.value);
    pw.value = '';
    chrome.runtime.sendMessage({ type: 'backend-changed' }).catch(() => {});
  } catch (err) {
    document.getElementById('cloud-detail').textContent = err.message;
    e.target.disabled = false;
    return;
  }
  e.target.disabled = false;
  refreshCloud();
  refreshAi();
});

// Signing out removes what was set up locally for the account: the AI hosts here forget its relay key, and this
// browser forgets its local AI model's address. Switches stay as they are; with no address, the local model is skipped.
document.getElementById('cloud-signout').addEventListener('click', async () => {
  await chrome.runtime.sendMessage({ type: 'ai-host-unregister' }).catch(() => {});
  saveAi({ localUrl: '' });
  document.getElementById('local-url').value = '';
  await CalmCloud.client(resolveSettings(stored).cloud).signOut();
  chrome.runtime.sendMessage({ type: 'backend-changed' }).catch(() => {});
  refreshCloud();
  refreshAi();
});

function ago(ms) {
  const s = Math.round((Date.now() - ms) / 1000);
  if (s < 90) return 'just now';
  if (s < 5400) return `${Math.round(s / 60)} min ago`;
  return `${Math.round(s / 3600)} h ago`;
}

const SOURCE_NAMES = { host: 'Calm Feed GPU Hosts', free: 'free APIs', paid: 'a paid API' };

async function refreshCloud() {
  const s = resolveSettings(stored);
  const state = document.getElementById('cloud-state');
  const detail = document.getElementById('cloud-detail');
  const cloud = CalmCloud.client(s.cloud);
  const auth = await cloud.stored();
  // Always in place: only enabled or not.
  document.getElementById('cloud-signout').disabled = !auth;
  document.getElementById('cloud-signin').disabled = !!auth;
  document.getElementById('cloud-email').disabled = !!auth;
  document.getElementById('cloud-password').disabled = !!auth;
  if (!auth) {
    state.textContent = 'Not signed in';
    detail.textContent = 'Sign in with your Calm Feed account, or create one in the dashboard.';
    return;
  }
  state.textContent = `Signed in as ${auth.email}`;
  document.getElementById('cloud-email').value = auth.email;
  try {
    const [relay, account] = await Promise.all([cloud.relay(true), cloud.account()]);
    const bits = [`Relay: ${relay.url.replace(/^https?:\/\//, '')}`];
    if (!account) bits.push('the dashboard fills in once this device checks its first posts');
    else if (account.monthlyLimit != null) bits.push(`up to ${account.monthlyLimit.toLocaleString()} posts a month`);
    detail.textContent = bits.join(' · ') + '.';
  } catch (err) {
    detail.textContent = err.message;
  }
}

// ---------- your own API key ----------

document.getElementById('own-save').addEventListener('click', async (e) => {
  const status = document.getElementById('own-status');
  const own = {
    baseUrl: document.getElementById('own-url').value.trim().replace(/\/+$/, '').replace(/\/chat\/completions$/, ''),
    apiKey: document.getElementById('own-key').value.trim(),
    model: document.getElementById('own-model').value.trim(),
  };
  if (!own.baseUrl || !own.apiKey || !own.model) {
    status.textContent = 'Fill in the address, key and model.';
    return;
  }
  e.target.disabled = true;
  try {
    // The browser only lets the extension call an API it was allowed to reach.
    const origin = new URL(own.baseUrl).origin + '/*';
    if (!(await chrome.permissions.request({ origins: [origin] }))) throw new Error('Calm Feed needs permission to reach that address.');
    saveAi({ own });
    status.textContent = 'Testing…';
    const out = await CalmOwnApi.classify(own, [
      { id: 'a', title: 'Bolsa despenca e dólar dispara após anúncio do governo', channel: 'Jornal' },
      { id: 'b', title: 'Receita de bolo de cenoura fofinho', channel: 'Cozinha' },
    ]);
    const a = out.find((v) => v.id === 'a');
    const b = out.find((v) => v.id === 'b');
    status.textContent = a && b ? `Works: the market headline is ${a.alarming ? 'filtered' : 'shown'}, the cake recipe is ${b.alarming ? 'filtered' : 'shown'}.` : 'It answered, but not in the expected format: try another model.';
    renderAiSettings();
    chrome.runtime.sendMessage({ type: 'backend-changed' }).catch(() => {});
  } catch (err) {
    status.textContent = err.message;
  }
  e.target.disabled = false;
});

document.getElementById('own-clear').addEventListener('click', () => {
  saveAi({ own: { baseUrl: '', apiKey: '', model: '' } });
  for (const id of ['own-url', 'own-key', 'own-model']) document.getElementById(id).value = '';
  document.getElementById('own-status').textContent = 'Removed.';
  renderAiSettings();
  chrome.runtime.sendMessage({ type: 'backend-changed' }).catch(() => {});
});

chrome.storage.local.get('settings', (r) => {
  stored = r.settings || stored;
  renderCloudSettings();
  refreshCloud();
});

// ---------- Instagram ----------

const IG_LISTS = { igBlocked: 'blockedAccounts', igTrusted: 'trustedAccounts', igManualFollows: 'manualFollows' };

function saveIg(patch) {
  save({ instagram: Object.assign({}, resolveSettings(stored).instagram, patch) });
}

function renderIgFollows(igFollows) {
  const n = (igFollows && igFollows.list && igFollows.list.length) || 0;
  document.getElementById('igFollowsStatus').textContent = n
    ? `Calm Feed knows ${n} account${n === 1 ? '' : 's'} you follow.`
    : 'Calm Feed learns who you follow from the Follow buttons it sees.';
}

for (const [id, key] of Object.entries(IG_LISTS)) {
  const area = document.getElementById(id);
  area.addEventListener('input', debounce(() => saveIg({ [key]: lines(area.value) }), 500));
}
document.getElementById('igHold').addEventListener('change', (e) => saveIg({ holdUntilChecked: e.target.checked }));
document.getElementById('igBlockedReset').addEventListener('click', () => {
  document.getElementById('igBlocked').value = CalmDefaults.BLOCKED_IG_ACCOUNTS.join('\n');
  saveIg({ blockedAccounts: CalmDefaults.BLOCKED_IG_ACCOUNTS });
});
document.getElementById('igFollowsForget').addEventListener('click', async () => {
  if (!confirm('Forget every account Calm Feed learned you follow on Instagram?')) return;
  await chrome.storage.local.set({ igFollows: { list: [], updatedAt: Date.now() } });
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.igFollows) renderIgFollows(changes.igFollows.newValue);
});
chrome.storage.local.get(['settings', 'igFollows'], (r) => {
  stored = r.settings || stored;
  const ig = resolveSettings(stored).instagram;
  for (const [id, key] of Object.entries(IG_LISTS)) document.getElementById(id).value = (ig[key] || []).join('\n');
  document.getElementById('igHold').checked = !!ig.holdUntilChecked;
  renderIgFollows(r.igFollows);
});

// ---------- pages (sidebar) ----------
function showPage(id) {
  const pages = [...document.querySelectorAll('[data-page]')];
  const page = pages.find((p) => p.dataset.page === id) || pages[0];
  pages.forEach((p) => (p.hidden = p !== page));
  document.querySelectorAll('[data-nav]').forEach((a) => {
    if (a.dataset.nav === page.dataset.page) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
  document.querySelector('main').scrollTop = 0;
}
window.addEventListener('hashchange', () => showPage(location.hash.slice(1)));
showPage(location.hash.slice(1));

// ---------- this computer (the Calm Feed service) ----------


async function testLocal(items) {
  let res;
  try {
    res = await fetch(`${resolveSettings(stored).ai.localUrl}/classify`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ items }) });
  } catch (_) {
    throw new Error(`The Calm Feed service isn't answering at ${resolveSettings(stored).ai.localUrl}.`);
  }
  const out = await res.json();
  if (!res.ok) throw new Error(out.error || `HTTP ${res.status}`);
  return out.verdicts || [];
}

// The AI hosts found on this computer, each with its status. Nothing here changes on its own: a host becomes the
// local AI model, or is registered with the relay, only when its button is pressed.
async function refreshLocal() {
  const s = resolveSettings(stored);
  const line = document.getElementById('local-line');
  const found = document.getElementById('local-found');
  const r = await chrome.runtime.sendMessage({ type: 'local-detect' }).catch((e) => ({ error: e.message }));
  const hosts = (r && r.hosts) || [];
  const signedIn = !!(await CalmCloud.client(s.cloud).stored());
  const chosen = s.ai.localUrl.replace(/\/+$/, '');
  const chosenHost = hosts.find((h) => h.url === chosen);
  if (!chosen) line.textContent = 'No address yet: type one, or use an AI host from Local AI hosts.';
  else if (chosenHost && chosenHost.ok) {
    const st = chosenHost.status || {};
    const load = (st.load && st.load.state) || '';
    line.textContent = `Running · ${st.model || 'no model chosen'}${load === 'loaded' ? ', model loaded' : load ? `, model ${load}` : ''}. Nothing leaves it.`;
  } else line.textContent = `Not answering at ${chosen}. Install the Calm Feed service (ai-host/bin/install.sh) or start it from its tray icon.`;
  found.replaceChildren(...hosts.map((host) => foundHostRow(host, signedIn)));
}

function foundHostRow(host, signedIn) {
  const row = document.createElement('span');
  row.className = 'found-host';
  const text = document.createElement('small');
  row.append(text);
  if (!host.ok) {
    text.textContent = `${host.url}: no AI host answering. Install one (ai-host/bin/install.sh) or start it from its tray icon.`;
    return row;
  }
  const st = host.status || {};
  const load = (st.load && st.load.state) || '';
  const model = `${st.model || 'no model chosen'}${load === 'loaded' ? ', model loaded' : load ? `, model ${load}` : ''}`;
  text.textContent = `${st.name || 'AI host'} at ${host.url} · ${model}. ${relayStateLine(st.relay || {}, signedIn)}`;
  const actions = document.createElement('span');
  actions.className = 'judge-inline';
  actions.append(button('Use as local AI model', () => useAsLocal(host.url))); // always there, chosen or not
  const relay = st.relay || {};
  if (signedIn && relay.state !== 'unavailable') {
    actions.append(button(relay.state === 'not-configured' ? 'Register with the relay' : 'Register again', () => registerHost(host.url, text)));
  }
  // Undoing a registration is local and needs no account: the AI host forgets its key and stops answering the relay.
  if (relay.state && relay.state !== 'unavailable' && relay.state !== 'not-configured') {
    actions.append(button('Unregister from the relay', () => unregisterHost(host.url, text)));
  }
  row.append(actions);
  return row;
}

function button(label, onClick) {
  const b = document.createElement('button');
  b.className = 'btn';
  b.textContent = label;
  b.addEventListener('click', onClick);
  return b;
}

// Only fills in the Local AI model's address (AI judge), as if typed and saved there; its switch is left as it is.
function useAsLocal(url) {
  saveAi({ localUrl: url });
  document.getElementById('local-url').value = url;
  chrome.runtime.sendMessage({ type: 'backend-changed' }).catch(() => {});
  refreshLocal();
  refreshAi();
}

async function registerHost(url, text) {
  text.textContent = 'Registering…';
  const r = await chrome.runtime.sendMessage({ type: 'ai-host-register', url }).catch((e) => ({ error: e.message }));
  if (r && r.error) {
    text.textContent = `Couldn't register: ${r.error}`;
    return;
  }
  refreshLocal();
  setTimeout(refreshLocal, 2000); // its first connection to the relay takes a moment
}

async function unregisterHost(url, text) {
  text.textContent = 'Unregistering…';
  const r = await chrome.runtime.sendMessage({ type: 'ai-host-unregister', url }).catch((e) => ({ error: e.message }));
  if (r && r.error) {
    text.textContent = `Couldn't unregister: ${r.error}`;
    return;
  }
  refreshLocal();
}

function relayStateLine(relay, signedIn) {
  if (relay.state === 'unavailable') return '';
  if (relay.state === 'not-configured') return signedIn ? 'Not registered with the relay.' : 'Not registered with the relay: sign in to register it.';
  const id = relay.hostId ? ` as ${relay.hostId}` : '';
  if (!relay.enabled) return `Registered${id}. Relay closed in its tray icon.`;
  if (relay.state === 'online') return `Connected to the relay${id}.`;
  if (relay.state === 'error') return `Registered${id}, can't reach the relay: ${relay.error || 'unknown problem'}.`;
  return `Registered${id}, connecting to the relay…`;
}

for (const id of ['local-refresh', 'local-check']) {
  document.getElementById(id).addEventListener('click', () => {
    chrome.runtime.sendMessage({ type: 'backend-changed' }).catch(() => {});
    refreshAi();
  });
}

// ---------- about ----------

const DASHBOARD = 'https://calm-feed-dashboard.web.app';
document.getElementById('about-version').textContent = `v${chrome.runtime.getManifest().version}`;
document.getElementById('link-dashboard').href = DASHBOARD;
document.getElementById('link-privacy').href = `${DASHBOARD}/#/legal?document=privacy-policy`;
document.getElementById('link-terms').href = `${DASHBOARD}/#/legal?document=terms-of-service`;

// This device's name: left empty, the browser and system ("Chrome on Linux").
CalmCloud.device({})
  .then((d) => (document.getElementById('cloud-device').placeholder = d.name))
  .catch(() => {});

chrome.storage.local.get('settings', (r) => {
  stored = r.settings || stored;
  refreshLocal();
});

// ---------- addresses: the relay, and the Calm Feed service ----------

// The browser only lets the extension reach an address it was allowed to; 127.0.0.1 and localhost always are.
async function allowAddress(url) {
  const u = new URL(url);
  if (['127.0.0.1', 'localhost'].includes(u.hostname)) return true;
  return chrome.permissions.request({ origins: [`${u.protocol}//${u.hostname}/*`] });
}

async function saveAddress(inputId, statusId, apply, scheme) {
  const input = document.getElementById(inputId);
  const status = document.getElementById(statusId);
  let url = '';
  try {
    url = CalmDefaults.normalizeUrl(input.value, scheme);
  } catch (_) {
    status.textContent = "That isn't an address.";
    return;
  }
  if (url && !(await allowAddress(url))) {
    status.textContent = 'Calm Feed needs permission to reach that address.';
    return;
  }
  input.value = url;
  apply(url);
  chrome.runtime.sendMessage({ type: 'backend-changed' }).catch(() => {});
  status.textContent = 'Saved.';
  setTimeout(() => (status.textContent = ''), 2000);
}

// This browser's own relay: before the account's (set in the dashboard) and the one Calm Feed publishes.
document.getElementById('relay-url-save').addEventListener('click', () =>
  saveAddress('relay-url', 'relay-url-status', async (url) => {
    saveCloud({ relayUrl: url });
    await chrome.storage.local.remove(['relayInfo', 'relayKeys']); // the next request finds the new relay and its keys
    refreshCloud();
  }, 'https')
);

document.getElementById('local-url-save').addEventListener('click', () =>
  saveAddress('local-url', 'local-url-status', (url) => {
    saveAi({ localUrl: url || '' });
    document.getElementById('local-url').value = resolveSettings(stored).ai.localUrl;
    refreshLocal();
    refreshAi();
  }, 'http')
);

function openOwnDialog() {
  document.getElementById('own-status').innerHTML = '&nbsp;';
  document.getElementById('own-dialog').showModal();
}
document.getElementById('own-open').addEventListener('click', openOwnDialog);

// Who may audit titles through the relay, and what that means for privacy, is chosen in the dashboard.
document.getElementById('open-privacy').addEventListener('click', () => chrome.tabs.create({ url: `${DASHBOARD}/#/privacy` }));
