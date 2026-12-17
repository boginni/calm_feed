// Calm Feed background worker: relays titles from the page tabs to whoever judges them.
// Content scripts can't reach 127.0.0.1 (the page's origin applies to them); the extension can.
//
// Three judges, asked in this order when on (settings.ai.sources), each only for what the one before couldn't answer:
//   local  the Calm Feed service on this computer (ai-host/src/server.py): nothing leaves the computer
//   cloud  the Calm Feed relay, with your Calm Feed account (core/cloud.js): a PC lending its GPU or an LLM API
//   own    your own API key, called from this browser (core/own_api.js)
// What the judge can't answer falls back to keywords in the tab. Every verdict is kept on this device, with its title:
// it is the only copy (titles are never stored online), and the settings page lists it.

if (typeof importScripts === 'function') {
  // Chrome's service worker. Firefox loads these through manifest "background.scripts" instead.
  importScripts('core/defaults.js', 'core/matcher.js', 'core/prompt.js', 'core/own_api.js', 'core/seal.js', 'core/cloud.js');
}

const CHUNK = 10; // titles per request to the service
const MAX_INFLIGHT = 3; // the service batches across requests, so a few in parallel keeps the GPU fed
const CACHE_MAX = 5000;
const KEPT_MAX = 20000; // verdicts kept on this device between restarts (about 3 MB)

const ports = new Set();
const cache = new Map(); // id -> verdict; most recently used last
const waiting = new Map(); // id -> { item, ports: Set }
const queue = [];
let inflight = 0;
let lastStatus = '';
let keptTimer = null;
const kept = new Map(); // id -> verdict plus title, channel, at: the only copy, listed in the settings

async function getSettings() {
  const r = await chrome.storage.local.get('settings');
  return CalmDefaults.resolveSettings(r.settings);
}


// Verdicts from your API or the relay are stored nowhere else, so this device keeps them (the PC service keeps its own).
// meta: { title, channel } of the item judged, so the settings page can list and correct it.
function keep(v, meta) {
  const old = kept.get(v.id);
  kept.delete(v.id);
  kept.set(v.id, Object.assign({}, v, {
    pv: v.source === 'user' ? undefined : CalmPrompt.VERSION,
    title: (meta && meta.title) || (old && old.title) || '',
    channel: (meta && meta.channel) || (old && old.channel) || '',
    at: Date.now(),
  }));
  if (kept.size > KEPT_MAX) kept.delete(kept.keys().next().value);
  clearTimeout(keptTimer);
  keptTimer = setTimeout(() => chrome.storage.local.set({ keptVerdicts: [...kept.values()] }), 3000);
}

const keptLoaded = chrome.storage.local.get('keptVerdicts').then((r) => {
  for (const v of r.keptVerdicts || []) {
    // The AI's instructions changed since this "calm" verdict (new topics): judge it again when it comes back.
    if (v.source !== 'user' && !v.alarming && (v.pv || 3) < CalmPrompt.VERSION) continue;
    if (expired(v)) continue;
    kept.set(v.id, v);
    if (!cache.has(v.id)) remember(shape(v.id, v));
  }
});

function remember(v) {
  cache.delete(v.id);
  cache.set(v.id, v);
  if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
}

function post(port, msg) {
  try {
    port.postMessage(msg);
  } catch (_) {
    ports.delete(port);
  }
}

// What the settings page shows: who answered last, and each judge's last problem.
const judgeStatus = {}; // backend -> { ok, error, at }
// A reload, an update or a new browser session starts clean: a problem from before must not linger as if it were current.
// (Not on every service-worker wake-up, which would wipe a status that is still true.)
const clearStatus = () => chrome.storage.local.remove('aiStatus');
chrome.runtime.onInstalled.addListener(clearStatus);
chrome.runtime.onStartup.addListener(clearStatus);
async function setStatus(state, error, backend) {
  judgeStatus[backend] = { ok: state === 'ok', state, error: error || '', at: Date.now() };
  const key = JSON.stringify(judgeStatus).replace(/"at":\d+/g, '');
  if (key === lastStatus) return;
  lastStatus = key;
  await chrome.storage.local.set({ aiStatus: { state, error: error || '', backend: backend || '', judges: judgeStatus, at: Date.now() } });
}

// What a tab gets: the same shape from either backend.
// expiresAt (ms): a verdict that must be asked again after that time (for now only test providers' answers).
// test: answered by a test provider, with random results.
const shape = (id, v) =>
  Object.assign(
    {
      id,
      alarming: !!v.alarming,
      topic: v.topic || 'none',
      music: v.music === undefined ? null : v.music,
      ragebait: v.ragebait === undefined ? null : v.ragebait,
      source: v.source || 'ai',
    },
    v.expiresAt ? { expiresAt: v.expiresAt } : {},
    v.test ? { test: true } : {}
  );

const expired = (v) => !!(v && v.expiresAt && v.expiresAt <= Date.now());

// Forgets a verdict whose lifetime is over, here and in what this device keeps.
function dropExpired(id) {
  cache.delete(id);
  if (kept.delete(id)) {
    clearTimeout(keptTimer);
    keptTimer = setTimeout(() => chrome.storage.local.set({ keptVerdicts: [...kept.values()] }), 3000);
  }
}

// The social network a tab is on, for the relay's daily counts (sites.{site}): the name only, never the page.
function siteOf(port) {
  let host = '';
  try {
    host = new URL((port.sender && (port.sender.url || (port.sender.tab && port.sender.tab.url))) || '').hostname;
  } catch (_) {}
  if (/(^|\.)youtube\.com$/.test(host)) return 'youtube';
  if (/(^|\.)(x|twitter)\.com$/.test(host)) return 'x';
  if (/(^|\.)instagram\.com$/.test(host)) return 'instagram';
  return 'other';
}

async function onClassify(port, items) {
  await keptLoaded;
  const hits = [];
  for (const it of items) {
    if (!it || !it.id || !it.title) continue;
    let v = cache.get(it.id);
    if (expired(v)) {
      dropExpired(it.id);
      v = null;
    }
    if (v) {
      remember(v);
      hits.push(v);
      continue;
    }
    let w = waiting.get(it.id);
    if (!w) {
      w = { item: it, ports: new Set(), site: siteOf(port) };
      waiting.set(it.id, w);
      queue.push(it.id);
    }
    w.ports.add(port);
  }
  if (hits.length) post(port, { type: 'verdicts', verdicts: hits });
  pump();
}

function pump() {
  while (inflight < MAX_INFLIGHT && queue.length) {
    const ids = [];
    while (queue.length && ids.length < CHUNK) {
      const id = queue.shift();
      const w = waiting.get(id);
      if (w && w.ports.size) ids.push(id);
      else waiting.delete(id); // every tab that asked has gone away
    }
    if (!ids.length) continue;
    inflight++;
    run(ids).finally(() => {
      inflight--;
      pump();
    });
  }
}

function deliver(id, msg) {
  const w = waiting.get(id);
  waiting.delete(id);
  if (w) for (const p of w.ports) post(p, msg);
}

function giveVerdict(v) {
  remember(v);
  deliver(v.id, { type: 'verdicts', verdicts: [v] });
  return v;
}

async function run(ids) {
  let items = ids.map((id) => waiting.get(id).item);
  const s = await getSettings();
  const order = await backendsFor(s);
  let failure = null;
  for (const backend of order) {
    items = items.filter((it) => waiting.has(it.id)); // tabs that left don't need an answer
    if (!items.length) return;
    try {
      items = await JUDGES[backend](s, items);
      if (!items.length) return setStatus('ok', '', backend);
      failure = failure || { backend, message: 'No answer' };
    } catch (e) {
      failure = { backend, message: e.message, state: e.state || (e.signedOut ? 'cloud-signed-out' : e.offline ? 'offline' : 'error') };
      if (backend === 'local') localDownUntil = Date.now() + 30000; // don't knock on a closed door for every batch
      setStatus(failure.state, failure.message, backend);
    }
  }
  // Nobody could answer these: the tabs fall back to keywords.
  for (const it of items) deliver(it.id, { type: 'errors', ids: [it.id], error: failure ? failure.message : 'No AI available' });
  if (failure) await setStatus(failure.state || 'error', failure.message, failure.backend);
}

// Who judges, in order: this computer, the relay, your own API key; each only if it's on (and set up).
let localDownUntil = 0;
async function backendsFor(s) {
  const src = s.ai.sources;
  const own = s.ai.own;
  return [
    src.local && s.ai.localUrl && Date.now() >= localDownUntil ? 'local' : null,
    src.relay ? 'cloud' : null,
    src.own && own.baseUrl && own.apiKey && own.model ? 'own' : null,
  ].filter(Boolean);
}

// base: a detected AI host's address; by default the local AI model chosen in the settings (none until one is chosen).
async function local(path, payload, timeout, base) {
  base = base || (await getSettings()).ai.localUrl;
  if (!base) {
    const err = new Error('No local AI model chosen: pick one from the AI hosts found in Settings → AI judge.');
    err.state = 'local-offline';
    throw err;
  }
  let res;
  try {
    res = await fetch(base + path, {
      method: payload ? 'POST' : 'GET',
      headers: payload ? { 'Content-Type': 'application/json' } : {},
      body: payload ? JSON.stringify(payload) : undefined,
      signal: AbortSignal.timeout(timeout || 60000),
    });
  } catch (_) {
    const err = new Error(`The Calm Feed service isn't answering at ${base}.`);
    err.state = 'local-offline';
    throw err;
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

// Each judge gives the verdicts it can and returns the items it couldn't answer.
const JUDGES = {
  async local(s, items) {
    const out = await local('/classify', { items: items.map((it) => ({ id: it.id, title: it.title, channel: it.channel || '', video_id: it.video_id || null })) });
    const byId = new Map(items.map((it) => [it.id, it]));
    for (const v of out.verdicts || []) keep(giveVerdict(shape(v.id, v)), byId.get(v.id));
    const left = items.filter((it) => waiting.has(it.id));
    if (left.length && out.error) throw new Error(out.error);
    return left;
  },

  async own(s, items) {
    const verdicts = await CalmOwnApi.classify(s.ai.own, items, s.customTerms);
    const byId = new Map(items.map((it) => [it.id, it]));
    for (const v of verdicts) keep(giveVerdict(shape(v.id, v)), byId.get(v.id));
    return items.filter((it) => waiting.has(it.id));
  },

  async cloud(s, items) {
    const r = s.ai.relay;
    const use = { hosts: r.hosts !== false, apis: r.apis !== false, providers: Array.isArray(r.providers) ? r.providers : null };
    const client = CalmCloud.client(s.cloud);
    const target = await cloudTarget(client);
    const sites = {};
    for (const it of items) {
      const site = (waiting.get(it.id) || {}).site || 'other';
      sites[site] = (sites[site] || 0) + 1;
    }
    const out = await client.classify(items.map((it) => ({ id: it.id, title: it.title, channel: it.channel || '' })), use, target, sites);
    const byId = new Map(items.map((it) => [it.id, it]));
    for (const v of out.verdicts || []) keep(giveVerdict(shape(v.id, v)), byId.get(v.id));
    shareSettings(s);
    const left = items.filter((it) => waiting.has(it.id));
    if (left.length && out.reason) {
      const err = new Error(RELAY_REASONS[out.reason] || RELAY_REASONS.unavailable);
      err.state = out.reason === 'monthly-limit' ? 'cloud-limit' : 'cloud-offline';
      throw err;
    }
    return left;
  },
};

// Where titles may go. With consent to any AI provider or to friends' PCs, they're sealed for the relay (which may
// also ask your PC). Without, they're sealed end to end for your own PC: the relay can't read them. Kept 5 minutes;
// the settings page clears it when consent changes.
let targetCache = null;
async function cloudTarget(client) {
  if (targetCache && Date.now() - targetCache.at < 300000) return targetCache.target;
  const account = await client.account().catch((e) => {
    if (e.signedOut) throw e;
    return null;
  });
  const consents = (account && account.consents) || {};
  let target = null;
  if (!Object.keys(consents).length) {
    // "Your PCs, through the relay" turned off in the dashboard (audit.sources without "host"): nothing else is allowed either.
    const usesOwnPcs = !account || account.chosenSources.includes('host');
    const hosts = usesOwnPcs ? await client.ownHosts().catch(() => []) : [];
    if (!hosts.length) {
      const err = new Error('No audit allowed yet: allow one in the dashboard, or register your AI host under Local AI model.');
      err.state = 'cloud-no-sources';
      throw err;
    }
    target = { hostId: hosts[0].id, keys: hosts[0].keys, name: hosts[0].name };
  }
  targetCache = { target, at: Date.now() };
  return target;
}

// The dashboard shows how each device is set up: a summary, never lists, keys or titles. At most once an hour.
let settingsSharedAt = 0;
function shareSettings(s) {
  if (Date.now() - settingsSharedAt < 3600000) return;
  settingsSharedAt = Date.now();
  const summary = {
    tier: s.tier,
    sites: Object.keys(s.sites).filter((k) => s.sites[k]),
    ai: { enabled: !!s.ai.enabled, only: !!s.ai.only, ragebait: !!s.ai.ragebait, scope: s.ai.scope, sources: s.ai.sources },
    focusMode: !!s.focusMode,
    updatedAt: Date.now(),
  };
  CalmCloud.client(s.cloud).uploadSettings(summary).catch(() => (settingsSharedAt = 0));
}

const RELAY_REASONS = {
  'monthly-limit': 'Monthly AI limit reached: keywords decide until next month.',
  'no-sources': 'No audit allowed for this account: allow one in the dashboard, under Who may audit your titles.',
  'host-offline': 'No AI host is online, and nothing else is allowed: keywords decide until one is back.',
  unavailable: 'Audit service offline: only posts checked before are filtered by the AI.',
  'providers-failing': 'Audit service offline: only posts checked before are filtered by the AI.',
};

// A correction from a card or from the settings page: kept on this device (titles are never stored online), never
// overridden by the AI, then sent to every tab.
async function override({ title, channel, alarming, topic, music, ragebait }) {
  const v = shape('t:' + CalmMatcher.norm(title), {
    alarming,
    topic: topic || (alarming ? 'custom' : 'none'),
    music: music === undefined ? null : music,
    ragebait: ragebait === undefined ? (alarming ? null : false) : ragebait,
    source: 'user',
  });
  remember(v);
  keep(v, { title, channel });
  for (const p of ports) post(p, { type: 'verdicts', verdicts: [v] });
  // The computer's own service keeps its verdicts too: teach it the correction (best effort).
  const s = await getSettings();
  if (s.ai.sources.local) local('/verdicts/override', { title, channel, alarming, topic, music, ragebait }, 5000).catch(() => {});
}

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== 'calm-ai') return;
  ports.add(port);
  port.onDisconnect.addListener(() => {
    ports.delete(port);
    for (const w of waiting.values()) w.ports.delete(port);
  });
  port.onMessage.addListener((msg) => {
    if (msg.type === 'classify') onClassify(port, msg.items || []);
    else if (msg.type === 'override') override(msg).catch((e) => post(port, { type: 'notice', error: e.message }));
  });
});

chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  if (msg.type === 'override') {
    override(msg).then(() => reply({ ok: true }), (e) => reply({ error: e.message }));
    return true;
  }
  if (msg.type === 'cache-clear') {
    // keepCorrections: forget only the AI's verdicts.
    for (const [id, v] of [...kept]) if (!msg.keepCorrections || v.source !== 'user') kept.delete(id);
    cache.clear();
    for (const v of kept.values()) remember(shape(v.id, v));
    chrome.storage.local.set({ keptVerdicts: [...kept.values()] });
    for (const p of ports) post(p, { type: 'reset' });
    reply({ ok: true });
  }
  if (msg.type === 'verdicts-list') {
    keptLoaded.then(() => reply(listVerdicts(msg)));
    return true;
  }
  if (msg.type === 'local-status') {
    local('/status', null, 3000).then((st) => reply({ ok: true, status: st }), (e) => reply({ error: e.message }));
    return true;
  }
  if (msg.type === 'local-detect') {
    syncLocalHostAddress().catch(() => {});
    detectLocalHosts().then((hosts) => reply({ hosts }), (e) => reply({ error: e.message }));
    return true;
  }
  if (msg.type === 'ai-host-unregister') {
    unregisterLocalHosts(msg.url).then(() => reply({ ok: true }), (e) => reply({ error: e.message }));
    return true;
  }
  if (msg.type === 'ai-test') {
    // The same order as real titles, never from memory: who answered each sample, or why nobody could.
    targetCache = null;
    localDownUntil = 0;
    getSettings()
      .then(async (s) => {
        let left = msg.items;
        const verdicts = [];
        const problems = [];
        for (const backend of await backendsFor(s)) {
          if (!left.length) break;
          try {
            let got = [];
            if (backend === 'local') got = (await local('/classify', { items: left })).verdicts || [];
            if (backend === 'cloud') {
              const client = CalmCloud.client(s.cloud);
              got = (await client.classify(left, null, await cloudTarget(client))).verdicts || [];
            }
            if (backend === 'own') got = await CalmOwnApi.classify(s.ai.own, left, s.customTerms);
            for (const v of got) verdicts.push(Object.assign({ by: backend }, v));
            const done = new Set(got.map((v) => v.id));
            left = left.filter((it) => !done.has(it.id));
          } catch (e) {
            problems.push({ backend, error: e.message });
          }
        }
        return { verdicts, problems };
      })
      .then(reply, (e) => reply({ error: e.message }));
    return true;
  }
  if (msg.type === 'ai-host-register') {
    registerLocalHost(msg.url).then(reply, (e) => reply({ error: e.message }));
    return true;
  }
  if (msg.type === 'relay-providers') {
    getSettings()
      .then((s) => CalmCloud.client(s.cloud).providers())
      .then((providers) => reply({ providers }), (e) => reply({ error: e.message }));
    return true;
  }
  if (msg.type === 'relay-sources') {
    getSettings()
      .then((s) => CalmCloud.client(s.cloud).sources())
      .then((r) => reply(r), (e) => reply({ error: e.message, signedOut: !!e.signedOut }));
    return true;
  }
  // Relay debug in the settings: the relay's address, read fresh; with ping, also how /v1/health answers.
  if (msg.type === 'relay-debug') {
    getSettings()
      .then(async (s) => {
        const info = await CalmCloud.client(s.cloud).relay(true);
        if (!msg.ping) return { url: info.url };
        const started = performance.now();
        let res;
        try {
          res = await fetch(`${info.url}/v1/health`, { cache: 'no-store', signal: AbortSignal.timeout(10000) });
        } catch (e) {
          return { url: info.url, error: e.name === 'TimeoutError' ? 'no answer in 10 s' : e.message };
        }
        const ms = Math.round(performance.now() - started);
        const body = await res.json().catch(() => ({}));
        return { url: info.url, ok: res.ok && body.ok === true, status: res.status, ms, version: body.version || '' };
      })
      .then(reply, (e) => reply({ error: e.message }));
    return true;
  }
  if (msg.type === 'backend-changed') {
    lastStatus = '';
    targetCache = null;
    localDownUntil = 0;
    reply({ ok: true });
  }
});

// The AI host on this computer, registered under the signed-in account: the relay makes it a key, and the AI host
// gets that key with the relay's address (the one this extension reaches it at), then connects to the relay itself.
// Where AI hosts are looked for: the installer's address, plus the local AI model chosen in the settings.
const AI_HOST_ADDRESSES = ['http://127.0.0.1:8790'];

// Every AI host that answers, with its status. Looking changes nothing: no setting, no registration.
async function detectLocalHosts() {
  const s = await getSettings();
  const urls = [...new Set([...AI_HOST_ADDRESSES, s.ai.localUrl].filter(Boolean).map((u) => u.replace(/\/+$/, '')))];
  return Promise.all(
    urls.map((url) =>
      local('/status', null, 3000, url).then(
        (status) => ({ url, ok: true, status }),
        (e) => ({ url, ok: false, error: e.message })
      )
    )
  );
}

// Only when asked (the settings page's button): registers the AI host at url under the signed-in account. The relay
// makes it a key; the AI host gets the key and the relay's address, then connects to the relay itself.
async function registerLocalHost(url) {
  const s = await getSettings();
  const client = CalmCloud.client(s.cloud);
  const st = await local('/status', null, 3000, url);
  const reg = await client.registerHost(st.name || '', (st.relay || {}).hostId || '');
  const { url: relayUrl } = await client.relay();
  const relay = await local('/relay/register', { relay_url: relayUrl, relay_host_token: reg.token, relay_host_id: reg.hostId }, 5000, url);
  return { ok: true, hostId: reg.hostId, relay };
}

// The AI hosts on this computer forget their relay key and disconnect: all of them when signing out, or the one at
// url when its Unregister button is pressed.
async function unregisterLocalHosts(url) {
  for (const host of await detectLocalHosts()) {
    if (url && host.url !== url) continue;
    if (host.ok && host.status.relay && host.status.relay.configured) await local('/relay/unregister', {}, 5000, host.url).catch(() => {});
  }
}

// The relay moved (config/relay in Firestore): an AI host already registered here gets the new address (the user
// asked for it to follow the relay); nothing else is changed.
async function syncLocalHostAddress() {
  const s = await getSettings();
  const client = CalmCloud.client(s.cloud);
  if (!(await client.stored())) return;
  const { url } = await client.relay();
  for (const host of await detectLocalHosts()) {
    const r = (host.ok && host.status.relay) || {};
    if (r.configured && url && url !== String(r.url || '').replace(/\/+$/, '')) await local('/relay/address', { relay_url: url }, 5000, host.url);
  }
}
chrome.runtime.onStartup.addListener(() => syncLocalHostAddress().catch(() => {}));

// The settings page's "What the AI remembered": newest first, by kind, searched in titles and channels.
const VERDICT_FILTERS = {
  alarming: (v) => v.alarming,
  calm: (v) => !v.alarming,
  user: (v) => v.source === 'user',
  ragebait: (v) => v.ragebait === true,
  music: (v) => v.music === true,
};

function listVerdicts({ filter, search, offset = 0, limit = 50 }) {
  for (const [id, v] of [...kept]) if (expired(v)) dropExpired(id);
  const all = [...kept.values()].reverse();
  const q = CalmMatcher.norm(search || '');
  const keepIt = VERDICT_FILTERS[filter] || (() => true);
  const hits = all.filter((v) => keepIt(v) && (!q || CalmMatcher.norm(`${v.title} ${v.channel}`).includes(q)));
  return {
    verdicts: hits.slice(offset, offset + limit),
    stats: { total: all.length, alarming: all.filter((v) => v.alarming).length, user: all.filter((v) => v.source === 'user').length },
  };
}
