// Calm Feed sealed requests, the browser's half (ai-host/src/seal.py is the other and documents the format).
// The titles of a request are encrypted for one recipient, the relay or the user's own PC, with a one-time key;
// the answer comes back encrypted with that same request's keys, so only this browser can read it.

(function (root) {
  const VERSION = 1;
  const enc = new TextEncoder();
  const dec = new TextDecoder();

  function b64u(bytes) {
    let s = '';
    for (const b of bytes) s += String.fromCharCode(b);
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function unb64u(text) {
    const s = atob(String(text).replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (text.length % 4)) % 4));
    return Uint8Array.from(s, (c) => c.charCodeAt(0));
  }

  const aad = (keyId, deviceId, count, answer) => enc.encode(`${VERSION}|${keyId}|${deviceId || ''}|${count | 0}${answer ? '|answer' : ''}`);

  function concat(...parts) {
    const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let i = 0;
    for (const p of parts) {
      out.set(p, i);
      i += p.length;
    }
    return out;
  }

  async function derive(shared, salt, info) {
    const ikm = await crypto.subtle.importKey('raw', shared, 'HKDF', false, ['deriveKey']);
    return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt, info: enc.encode(info) }, ikm, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }

  /**
   * Seals obj for a recipient's public key (base64url, 65-byte point).
   * -> { sealed, open(answerBlob) -> object }
   */
  async function seal(publicKey, obj, keyId, deviceId, count) {
    const recipientRaw = unb64u(publicKey);
    const recipient = await crypto.subtle.importKey('raw', recipientRaw, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
    const eph = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']);
    const ephRaw = new Uint8Array(await crypto.subtle.exportKey('raw', eph.publicKey));
    const shared = await crypto.subtle.deriveBits({ name: 'ECDH', public: recipient }, eph.privateKey, 256);
    const salt = concat(ephRaw, recipientRaw);
    const [reqKey, ansKey] = await Promise.all([derive(shared, salt, 'calm-feed request v1'), derive(shared, salt, 'calm-feed answer v1')]);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aad(keyId, deviceId, count) }, reqKey, enc.encode(JSON.stringify(obj))));
    return {
      sealed: b64u(concat(new Uint8Array([VERSION]), ephRaw, iv, ct)),
      async open(blob) {
        const raw = unb64u(blob);
        if (raw[0] !== VERSION) throw new Error('Unknown answer format');
        const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: raw.slice(1, 13), additionalData: aad(keyId, deviceId, count, true) }, ansKey, raw.slice(13));
        return JSON.parse(dec.decode(plain));
      },
    };
  }

  root.CalmSeal = { seal, VERSION };
})(globalThis);
