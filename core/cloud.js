// Calm Feed: client for the Calm Feed relay (relay-server/src/server.py), for phones and any browser away from a PC
// running the service.
//
// You sign in with a Calm Feed account (Firebase Authentication). The relay's address is read from Firestore
// (config/relay), and titles go to the relay, which judges them with a PC lending its GPU or an LLM API, and
// answers. Titles are always sealed (core/seal.js): for the relay when the account allows AI providers or friends'
// PCs (users/{uid}.consents), otherwise end to end for the user's own PC, which the relay can't read. Nothing is stored online: verdicts are kept on this device only (background.js). Firestore holds
// counts and settings, shown in the dashboard (calm_feed_dashboard).

(function (root) {
  // The project's public web config: it identifies the project, it grants nothing (the rules and the relay decide).
  const PROJECT = { apiKey: 'AIzaSyAkzUvpeGIsZ-BUlPZ_5W5UOQ4cKE_3_9k', projectId: 'calm-feed-6ddf9' };
  const AUTH = 'https://identitytoolkit.googleapis.com';
  const TOKENS = 'https://securetoken.googleapis.com';
  const FIRESTORE = 'https://firestore.googleapis.com';
  const RELAY_FRESH = 10 * 60 * 1000;

  async function json(res) {
    let data = null;
    try {
      data = await res.json();
    } catch (_) {}
    if (!res.ok) {
      const msg = (data && data.error && (data.error.message || data.error)) || `HTTP ${res.status}`;
      const err = new Error(typeof msg === 'string' ? msg : JSON.stringify(msg));
      err.status = res.status;
      throw err;
    }
    return data;
  }

  const readable = (msg) =>
    ({
      INVALID_LOGIN_CREDENTIALS: 'Wrong email or password.',
      INVALID_PASSWORD: 'Wrong email or password.',
      EMAIL_NOT_FOUND: 'No Calm Feed account with this email.',
      USER_DISABLED: 'This account is disabled.',
      TOO_MANY_ATTEMPTS_TRY_LATER: 'Too many attempts. Try again in a few minutes.',
    })[msg] || msg;

  function offline(what) {
    const err = new Error(`${what} is not reachable.`);
    err.offline = true;
    return err;
  }

  // Firestore REST values -> plain values (only what the extension reads).
  function plain(v) {
    if (!v) return null;
    if ('stringValue' in v) return v.stringValue;
    if ('integerValue' in v) return Number(v.integerValue);
    if ('doubleValue' in v) return v.doubleValue;
    if ('booleanValue' in v) return v.booleanValue;
    if ('arrayValue' in v) return (v.arrayValue.values || []).map(plain);
    if ('mapValue' in v) return Object.fromEntries(Object.entries(v.mapValue.fields || {}).map(([k, x]) => [k, plain(x)]));
    return null;
  }

  function encode(v) {
    if (v === null || v === undefined) return { nullValue: null };
    if (typeof v === 'boolean') return { booleanValue: v };
    if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
    if (typeof v === 'string') return { stringValue: v };
    if (Array.isArray(v)) return { arrayValue: { values: v.map(encode) } };
    return { mapValue: { fields: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, encode(x)])) } };
  }

  /** This browser, as the dashboard lists it. The id is made once and kept. */
  async function device(cfg) {
    const r = await chrome.storage.local.get('deviceId');
    let id = r.deviceId;
    if (!id) {
      id = crypto.randomUUID();
      await chrome.storage.local.set({ deviceId: id });
    }
    const ua = (root.navigator && navigator.userAgent) || '';
    const browser = /Firefox\//.test(ua) ? 'Firefox' : /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Chrome\//.test(ua) ? 'Chrome' : 'Browser';
    const platform = /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Windows/.test(ua) ? 'Windows' : /Mac OS/.test(ua) ? 'macOS' : /CrOS/.test(ua) ? 'ChromeOS' : /Linux/.test(ua) ? 'Linux' : '';
    const version = (chrome.runtime.getManifest && chrome.runtime.getManifest().version) || '';
    return { id, name: (cfg && cfg.deviceName) || [browser, platform].filter(Boolean).join(' on '), browser, platform, version };
  }

  /** cfg: settings.cloud ({ email, deviceName, ...overrides for tests}); the session lives in storage "cloudAuth". */
  function client(cfg) {
    cfg = cfg || {};
    const apiKey = cfg.apiKey || PROJECT.apiKey;
    const projectId = cfg.projectId || PROJECT.projectId;
    const authBase = cfg.authUrl || AUTH;
    const tokenBase = cfg.tokenUrl || TOKENS;
    const docs = `${cfg.firestoreUrl || FIRESTORE}/v1/projects/${projectId}/databases/(default)/documents`;
    let mem = null; // { idToken, exp }

    async function stored() {
      const r = await chrome.storage.local.get('cloudAuth');
      return r.cloudAuth || null;
    }

    async function signIn(email, password) {
      let out;
      try {
        out = await json(
          await fetch(`${authBase}/v1/accounts:signInWithPassword?key=${encodeURIComponent(apiKey)}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email, password, returnSecureToken: true }),
          })
        );
      } catch (e) {
        throw new Error(readable(e.message));
      }
      // The password is not kept: only the refresh token, revoked by signing out everywhere in the dashboard.
      await chrome.storage.local.set({ cloudAuth: { refreshToken: out.refreshToken, uid: out.localId, email: out.email || email } });
      mem = { idToken: out.idToken, exp: Date.now() + Number(out.expiresIn || 3600) * 1000 };
      return { uid: out.localId, email: out.email || email };
    }

    async function signOut() {
      mem = null;
      await chrome.storage.local.remove(['cloudAuth', 'relayInfo']);
    }

    async function token() {
      if (mem && Date.now() < mem.exp - 60000) return mem.idToken;
      const auth = await stored();
      if (!auth || !auth.refreshToken) {
        const err = new Error('Not signed in to Calm Feed.');
        err.signedOut = true;
        throw err;
      }
      let res;
      try {
        res = await fetch(`${tokenBase}/v1/token?key=${encodeURIComponent(apiKey)}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: auth.refreshToken }),
        });
      } catch (_) {
        throw offline('Calm Feed sign-in');
      }
      let out;
      try {
        out = await json(res);
      } catch (e) {
        if (e.status === 400) {
          await signOut(); // revoked, or the account was removed
          e.signedOut = true;
        }
        throw e;
      }
      mem = { idToken: out.id_token, exp: Date.now() + Number(out.expires_in || 3600) * 1000 };
      if (out.refresh_token && out.refresh_token !== auth.refreshToken) {
        await chrome.storage.local.set({ cloudAuth: Object.assign({}, auth, { refreshToken: out.refresh_token }) });
      }
      return mem.idToken;
    }

    async function firestore(method, path, body, query) {
      let res;
      try {
        res = await fetch(`${docs}/${path}${query ? '?' + query : ''}`, {
          method,
          headers: Object.assign({ Authorization: `Bearer ${await token()}` }, body ? { 'Content-Type': 'application/json' } : {}),
          body: body ? JSON.stringify(body) : undefined,
          signal: AbortSignal.timeout(15000),
        });
      } catch (e) {
        if (e.signedOut) throw e;
        throw offline('Firestore');
      }
      if (res.status === 401) mem = null;
      return json(res);
    }

    /** Where the relay is: config/relay in Firestore, kept for a while; settings can point elsewhere (tests). */
    /** The AI providers on offer, read from Firestore (providers/*), signed in or not. Throws when it can't be read. */
    async function providers() {
      const headers = (await stored()) ? { Authorization: `Bearer ${await token()}` } : {};
      let res;
      try {
        res = await fetch(`${docs}/providers?pageSize=100`, { headers, signal: AbortSignal.timeout(15000) });
      } catch (_) {
        throw offline('Firestore');
      }
      const out = await json(res);
      return (out.documents || [])
        .map((d) => {
          const f = Object.fromEntries(Object.entries(d.fields || {}).map(([k, v]) => [k, plain(v)]));
          return {
            name: d.name.split('/').pop(), tier: f.tier || 'paid', model: f.model || '', enabled: f.enabled !== false, test: !!f.fake,
            order: f.order || 0, policyVersion: f.policyVersion || 1, privacy: { company: f.company || '', privacyUrl: f.privacyUrl || '', trainsOnData: f.trainsOnData, retention: f.retention || '', region: f.region || '' },
          };
        })
        .filter((p) => p.enabled)
        .sort((x, y) => (x.tier === y.tier ? x.order - y.order : x.tier === 'free' ? -1 : 1));
    }

    async function relay(force) {
      if (cfg.relayUrl) return { url: cfg.relayUrl.replace(/\/+$/, '') };
      const r = await chrome.storage.local.get('relayInfo');
      if (!force && r.relayInfo && Date.now() - r.relayInfo.at < RELAY_FRESH) return r.relayInfo;
      const doc = await firestore('GET', 'config/relay');
      const fields = Object.fromEntries(Object.entries(doc.fields || {}).map(([k, v]) => [k, plain(v)]));
      if (!fields.relayUrl) throw new Error('The relay has no address yet (config/relay in Firestore).');
      const info = { url: String(fields.relayUrl).replace(/\/+$/, ''), version: fields.version || '', at: Date.now() };
      await chrome.storage.local.set({ relayInfo: info });
      return info;
    }

    async function runQuery(structuredQuery) {
      let res;
      try {
        res = await fetch(`${docs}:runQuery`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${await token()}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ structuredQuery }),
          signal: AbortSignal.timeout(15000),
        });
      } catch (e) {
        if (e.signedOut) throw e;
        throw offline('Firestore');
      }
      return (await json(res)).filter((r) => r.document).map((r) => ({
        id: r.document.name.split('/').pop(),
        fields: Object.fromEntries(Object.entries(r.document.fields || {}).map(([k, v]) => [k, plain(v)])),
      }));
    }

    const fresh = (keys) => (keys || []).filter((k) => k && k.kid && k.publicKey && k.expiresAt > Date.now() + 60000);

    /** The relay's public keys (config/relayKeys), newest last; force: read again (the relay said key-expired). */
    async function relayKeys(force) {
      const r = await chrome.storage.local.get('relayKeys');
      if (!force && r.relayKeys && Date.now() - r.relayKeys.at < 3600000 && fresh(r.relayKeys.keys).length) return fresh(r.relayKeys.keys);
      let keys = [];
      try {
        const doc = await firestore('GET', 'config/relayKeys');
        keys = fresh(plain({ mapValue: { fields: doc.fields || {} } }).keys);
      } catch (e) {
        if (e.signedOut) throw e;
      }
      if (!keys.length) {
        // Before Firestore has them (or can't be read), the relay serves the same list.
        const { url } = await relay();
        keys = fresh((await json(await fetch(`${url}/v1/keys`, { signal: AbortSignal.timeout(10000) }))).keys);
      }
      if (!keys.length) throw new Error('The relay has no encryption key published yet.');
      await chrome.storage.local.set({ relayKeys: { keys, at: Date.now() } });
      return keys;
    }

    /** Your own AI hosts and their public keys (hosts/{id}.keys, published by the relay): [{id, name, online, keys}]. */
    async function ownHosts() {
      const auth = await stored();
      if (!auth) return [];
      const rows = await runQuery({
        from: [{ collectionId: 'hosts' }],
        where: { fieldFilter: { field: { fieldPath: 'owner' }, op: 'EQUAL', value: { stringValue: auth.uid } } },
      });
      return rows
        .map((r) => ({ id: r.id, name: r.fields.name || r.id, online: !!r.fields.online, lastSeen: r.fields.lastSeen || 0, enabled: r.fields.enabled !== false, keys: fresh(r.fields.keys) }))
        .filter((h) => h.enabled && h.keys.length)
        .sort((a, b) => b.online - a.online || b.lastSeen - a.lastSeen);
    }

    /** POST to the relay, signed in. */
    async function call(path, payload, timeout) {
      const { url } = await relay();
      const body = JSON.stringify(payload);
      let res;
      try {
        res = await fetch(`${url}${path}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await token()}` },
          body,
          signal: AbortSignal.timeout(timeout),
        });
      } catch (e) {
        if (e.signedOut) throw e;
        await chrome.storage.local.remove('relayInfo'); // it may have moved
        throw offline('The Calm Feed relay');
      }
      if (res.status === 401) mem = null;
      return json(res);
    }

    /**
     * items: [{id, title, channel}]; use: this device's choice of sources ({hosts, apis, providers}).
     * sites: titles per social network ({youtube: n, x: n, instagram: n, other: n}), counted by the relay.
     * -> { verdicts: [{id, alarming, topic, music, ragebait, via}], errors: [ids], reason }
     */
    async function classify(items, use, target, sites) {
      const dev = await device(cfg);
      const sealedCall = async (key) => {
        const box = await CalmSeal.seal(key.publicKey, { items }, key.kid, dev.id, items.length);
        // sites: {youtube: n, x: n, ...}, beside the sealed titles so the relay can count them even end to end.
        const body = { v: CalmSeal.VERSION, keyId: key.kid, count: items.length, device: dev, use: use || undefined, sites: sites || undefined, sealed: box.sealed };
        if (target && target.hostId) body.hostId = target.hostId;
        const out = await call('/v1/classify', body, 45000);
        if (out.error) return out;
        const inner = out.sealed ? await box.open(out.sealed) : { verdicts: [], errors: items.map((it) => it.id) };
        return { verdicts: inner.verdicts || [], errors: inner.errors || [], reason: out.reason };
      };
      // target: { hostId, keys } seals end to end for your PC; otherwise for the relay.
      if (target && target.hostId) {
        const out = await sealedCall(target.keys[target.keys.length - 1]);
        if (out.error) throw new Error(out.error === 'key-expired' ? 'Your AI host changed its key: it is picked up again shortly.' : `The relay refused the request (${out.error}).`);
        return out;
      }
      let keys = await relayKeys(false);
      let out = await sealedCall(keys[keys.length - 1]);
      if (out.error === 'key-expired') {
        keys = await relayKeys(true);
        out = await sealedCall(keys[keys.length - 1]);
      }
      if (out.error) throw new Error(`The relay refused the request (${out.error}).`);
      return out;
    }

    /** Agrees to send titles to a provider (name, with its policyVersion) or to Calm Feed GPU hosts ('sharedHosts'); null withdraws. */
    async function setConsent(name, policyVersion) {
      const auth = await stored();
      if (!auth) throw new Error('Sign in first.');
      const path = `consents.\`${name.replace(/[`\\]/g, '')}\``;
      const value = policyVersion === null ? null : { at: Date.now(), policyVersion: policyVersion || 1 };
      const fields = value ? { consents: encode({ [name]: value }) } : {};
      await firestore('PATCH', `users/${auth.uid}`, { fields }, `updateMask.fieldPaths=${encodeURIComponent(path)}&currentDocument.exists=true`);
    }

    /** What titles may go to: { sources, hosts: {own, shared}, providers: [{name, tier, model, available}] }. */
    async function sources() {
      return call('/v1/sources', {}, 15000);
    }

    /** The account as the relay sees it: { allowedSources, chosenSources, monthlyLimit }, or null before first use. */
    async function account() {
      const auth = await stored();
      if (!auth) return null;
      try {
        const doc = await firestore('GET', `users/${auth.uid}`);
        const f = Object.fromEntries(Object.entries(doc.fields || {}).map(([k, v]) => [k, plain(v)]));
        return {
          allowedSources: f.allowedSources || [],
          chosenSources: (f.audit && f.audit.sources) || ['host', 'free', 'paid'],
          monthlyLimit: f.monthlyLimit ?? null,
          consents: f.consents && typeof f.consents === 'object' ? f.consents : {},
        };
      } catch (e) {
        if (e.status === 404) return null;
        throw e;
      }
    }

    /** Puts a summary of this device's settings on the account, for the dashboard. Before first use there is nothing to update. */
    async function uploadSettings(summary) {
      const auth = await stored();
      if (!auth) return;
      try {
        await firestore('PATCH', `users/${auth.uid}`, { fields: { extension: encode(summary) } }, 'updateMask.fieldPaths=extension&currentDocument.exists=true');
      } catch (e) {
        if (e.status !== 404 && e.status !== 400) throw e;
      }
    }

    /**
     * Registers the AI host found on this computer under the signed-in account (relay: hosts/{id}, not in the
     * infrastructure). hostId: the one it already has, to get a new key instead of a second host.
     * -> { hostId, token, relayUrl }: the key is shown only this once, for the AI host.
     */
    async function registerHost(name, hostId) {
      const out = await call('/v1/hosts/register', { name, hostId: hostId || undefined }, 20000);
      if (out.error) throw new Error(out.error === 'too-many-hosts' ? 'This account already has the most AI hosts it may register.' : out.error);
      return out;
    }

    return { stored, signIn, signOut, token, relay, relayKeys, providers, ownHosts, classify, sources, setConsent, account, uploadSettings, registerHost };
  }

  root.CalmCloud = { client, device, PROJECT };
})(globalThis);
