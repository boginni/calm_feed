// Calm Feed: the user's own API key. Any OpenAI-compatible chat API (Groq, OpenRouter, DeepInfra, Alibaba,
// OpenAI…), called straight from this browser: the key stays on this device and nothing passes through the relay.
// Same instructions as the PC service (core/prompt.js).

(function (root) {
  const BATCH = 10;

  function parse(content) {
    const text = String(content || '').replace(/<think>[\s\S]*?<\/think>/g, '');
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    if (start < 0 || end < start) throw new Error('The API gave an unreadable answer.');
    return JSON.parse(text.slice(start, end + 1));
  }

  /** cfg: settings.ai.own ({ baseUrl, apiKey, model }); items: [{id, title, channel}] -> [{id, alarming, topic, music, ragebait}] */
  async function classify(cfg, items, customTerms) {
    const base = (cfg.baseUrl || '').replace(/\/+$/, '');
    if (!base || !cfg.apiKey || !cfg.model) throw new Error('Fill in the API address, key and model first.');
    const custom = customTerms && customTerms.length ? `- custom: anything about ${customTerms.join(', ')}\n` : '';
    const system = CalmPrompt.SYSTEM.replace('{custom}', custom);
    const out = [];
    for (let i = 0; i < items.length; i += BATCH) {
      const batch = items.slice(i, i + BATCH);
      const lines = batch.map((it, n) => `${n + 1}. "${it.title}" / ${it.channel || 'unknown'}`);
      let res;
      try {
        res = await fetch(`${base}/chat/completions`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cfg.apiKey}` },
          body: JSON.stringify({
            model: cfg.model,
            messages: [
              { role: 'system', content: system },
              { role: 'user', content: lines.join('\n') },
            ],
            temperature: 0,
            max_tokens: 60 * batch.length + 100,
            response_format: { type: 'json_object' },
          }),
          signal: AbortSignal.timeout(40000),
        });
      } catch (_) {
        const err = new Error('Your API is not reachable.');
        err.offline = true;
        throw err;
      }
      if (!res.ok) {
        const err = new Error(res.status === 401 ? 'Your API key was refused.' : res.status === 429 ? 'Your API is rate limiting: slow down or wait.' : `Your API answered HTTP ${res.status}.`);
        err.status = res.status;
        throw err;
      }
      const data = await res.json();
      const parsed = parse(data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content);
      for (const r of parsed.r || []) {
        const it = Number.isInteger(r.i) && batch[r.i - 1];
        if (!it) continue;
        const topic = CalmPrompt.TOPICS.includes(r.topic) ? r.topic : 'none';
        out.push({ id: it.id, alarming: !!r.alarming && topic !== 'none', topic, music: !!r.music, ragebait: !!r.ragebait });
      }
    }
    return out;
  }

  root.CalmOwnApi = { classify };
})(globalThis);
