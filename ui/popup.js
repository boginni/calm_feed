const { resolveSettings, TIERS, presetPatch } = globalThis.CalmDefaults;

let stored = {};

function render() {
  const s = resolveSettings(stored);
  document.getElementById('enabled').checked = s.enabled;
  document.body.classList.toggle('off', !s.enabled);
  document.querySelectorAll('[data-tier]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.tier === s.tier)));
  document.getElementById('summary').textContent = TIERS[s.tier].summary;
  document.getElementById('focus').checked = !!s.focusMode;
  const on = SITES.filter((x) => s.sites[x.id] !== false).map((x) => x.name);
  document.getElementById('sites-detail').textContent = on.length ? `Filtering ${on.join(', ')}` : 'No site selected';
}

function save(patch) {
  stored = Object.assign({}, stored, patch);
  chrome.storage.local.set({ settings: stored });
  render();
}

const SITES = [
  { id: 'youtube', name: 'YouTube', re: /^https:\/\/(www|m)\.youtube\.com\//, noun: 'video' },
  { id: 'x', name: 'X', re: /^https:\/\/(x|twitter)\.com\//, noun: 'post' },
  { id: 'instagram', name: 'Instagram', re: /^https:\/\/www\.instagram\.com\//, noun: 'post' },
];

async function loadStats() {
  const status = document.getElementById('status');
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const site = tab && SITES.find((x) => x.re.test(tab.url || ''));
  if (!site) {
    status.textContent = 'Open YouTube, X or Instagram to see what was filtered.';
    return;
  }
  try {
    const r = await chrome.tabs.sendMessage(tab.id, { type: 'calm-stats' });
    if (!r.active) {
      status.textContent = `Nothing is filtered on ${site.name} right now.`;
      return;
    }
    const total = r.veiled + r.hidden;
    const parts = [`${total} ${site.noun}${total === 1 ? '' : 's'} filtered on this page`];
    if (r.pending) parts.push(`${r.pending} being checked`);
    if (r.shelves) parts.push(site.id === 'x' ? `${r.shelves} news box${r.shelves === 1 ? '' : 'es'} hidden` : `${r.shelves} news shelf${r.shelves === 1 ? '' : 'ves'} hidden`);
    if (r.follows !== undefined) parts.push(`knows ${r.follows} accounts you follow`);
    if (r.focus) parts.push(`${r.focus} not music (focus mode)`);
    status.textContent = parts.join(' · ') + '.';
  } catch (_) {
    status.textContent = `Reload the ${site.name} tab to start filtering it.`;
  }
}

document.getElementById('focus').addEventListener('change', (e) => save({ focusMode: e.target.checked }));
document.getElementById('enabled').addEventListener('change', (e) => save({ enabled: e.target.checked, pausedUntil: 0 }));
document.querySelectorAll('[data-tier]').forEach((b) => b.addEventListener('click', () => save(presetPatch(resolveSettings(stored), b.dataset.tier, stored))));
document.getElementById('options').addEventListener('click', () => chrome.runtime.openOptionsPage());
document.getElementById('sites').addEventListener('click', () => chrome.tabs.create({ url: chrome.runtime.getURL('ui/options.html#general') }));
document.getElementById('ai').addEventListener('click', () => chrome.tabs.create({ url: chrome.runtime.getURL('ui/options.html#ai') }));

// ---------- local AI service ----------

async function loadAi() {
  const s = resolveSettings(stored);
  const dot = document.getElementById('ai-dot');
  const title = document.getElementById('ai-title');
  const detail = document.getElementById('ai-detail');
  const set = (cls, t, d) => {
    dot.className = 'dot ' + cls;
    title.textContent = t;
    detail.textContent = d;
  };
  if (!s.ai.enabled) return set('', 'AI off', 'Keywords and your lists only');
  const src = s.ai.sources;
  const on = ['local', 'cloud', 'own'].filter((k) => src[k === 'cloud' ? 'relay' : k]);
  if (!on.length) return set('err', 'No AI judge turned on', 'Settings → AI judge. Keywords decide for now');
  const st = (await chrome.storage.local.get('aiStatus')).aiStatus;
  const judges = (st && st.judges) || {};
  const NAMES = { local: 'the local AI model', cloud: 'the Calm Feed relay', own: 'your API key' };
  // Who answered last, in the same order the background asks.
  const ok = on.find((k) => judges[k] && judges[k].ok);
  const fallback = s.ai.only ? 'New posts show unchecked' : 'Keywords decide for new posts';
  if (ok) {
    const others = on.filter((k) => k !== ok);
    return set('on', `Audited by ${NAMES[ok]}`, others.length ? `Then ${others.map((k) => NAMES[k]).join(', then ')}` : 'The only judge turned on');
  }
  const failed = on.find((k) => judges[k] && !judges[k].ok);
  if (failed) return set('err', judges[failed].state === 'cloud-limit' ? 'Monthly AI limit reached' : 'No AI judge answering', `${judges[failed].error} ${fallback}`);
  set('on', 'AI judge ready', `Asks ${on.map((k) => NAMES[k]).join(', then ')}`);
}

chrome.storage.local.get('settings', (r) => {
  stored = r.settings || {};
  render();
  loadStats();
  loadAi();
});
