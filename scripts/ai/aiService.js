/**
 * QA's Daily Helper - provider-independent AI service
 *
 *   B.ai.testConnection(aiSettings, apiKey)  -> { ok, message, sample }
 *   B.ai.generateJson({ system, user, images, maxTokens, label }) -> parsed JSON
 *
 * generateJson refuses to run unless Settings > Connection has a successfully tested
 * configuration (B.getAiStatus). Retries: rate limits, 5xx and network errors are
 * retried with back-off (generation is read-only, so retrying is safe); a malformed
 * (non-JSON) answer is retried once with a stricter instruction.
 */
(function () {
  'use strict';
  const B = (self.BSFH = self.BSFH || {});
  const AppError = B.AppError;

  const HINTS = {
    AI_AUTH: 'Check the API key in Settings > Connection (copy it again from the provider console), Save, and Test Primary Model.',
    AI_MODEL: 'Check the Model field in Settings > Connection. Use the exact model id from the provider documentation.',
    AI_RATE_LIMIT: 'Wait a minute and try again, or check the usage limits / billing on the provider account.',
    AI_UNAVAILABLE: 'The provider is having problems. Try again in a few minutes.',
    AI_IMAGES: 'Your screenshots are kept. Choose a vision-capable model in Settings > Connection (for example gpt-4o or gpt-4.1 on OpenAI, any Claude model, or qwen/qwen3.8-27b on Groq), Save and Test Primary Model, then Generate again. Or remove the screenshots to generate from text only.',
    AI_PROVIDER: 'Check the provider status and your settings, then try again.',
    AI_TIMEOUT: 'Try again. If it keeps happening, reduce the requested count or the amount of input text.',
    AI_TRUNCATED: 'The answer was cut off because it was too long. Reduce the count or the amount of input and try again.',
    AI_BAD_RESPONSE: 'Try again. If it keeps happening, try a more capable model.',
    NETWORK: 'Check your internet connection (and VPN/proxy), then try again.',
    PERMISSION: 'Open Settings > Connection and click Test Primary Model to grant access to the provider URL.'
  };

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function providerFor(ai) {
    const p = B.AI_PROVIDERS[ai.provider];
    if (!p) throw new AppError('CONFIG', `Unknown AI provider "${ai.provider}".`, null, 'Choose a provider in Settings > Connection.');
    return p;
  }

  /** Origin pattern the browser must allow for this provider (custom URLs need an optional permission). */
  B.aiOriginPattern = (ai) => {
    const p = providerFor(ai);
    const url = new URL(ai.baseUrl || p.defaultBaseUrl);
    return url.origin + '/*';
  };

  async function ensureHostPermission(ai) {
    if (ai.provider !== 'custom') return;
    const origins = [B.aiOriginPattern(ai)];
    const ok = await chrome.permissions.contains({ origins });
    if (!ok) throw new AppError('PERMISSION', 'The extension does not have permission to contact ' + origins[0].replace('/*', '') + '.', null, HINTS.PERMISSION);
  }

  /** One HTTP round-trip to the provider. Throws AppError with a classified code. */
  async function callOnce(ai, apiKey, req, timeoutMs) {
    const p = providerFor(ai);
    const { url, init } = p.buildRequest({ apiKey, model: ai.model, baseUrl: ai.baseUrl, system: req.system, user: req.user, images: req.images, maxTokens: req.maxTokens });
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    let resp;
    try {
      resp = await fetch(url, Object.assign({}, init, { signal: ctrl.signal }));
    } catch (e) {
      if (e && e.name === 'AbortError') throw new AppError('AI_TIMEOUT', `${p.label} did not answer within ${Math.round(timeoutMs / 1000)} seconds.`, null, HINTS.AI_TIMEOUT);
      throw new AppError('NETWORK', `Could not reach ${p.label} (${url.split('/').slice(0, 3).join('/')}).`, null, HINTS.NETWORK);
    } finally {
      clearTimeout(timer);
    }
    const raw = await resp.text();
    let json = null;
    try { json = JSON.parse(raw); } catch (e) { json = null; }
    if (!resp.ok) {
      const pe = p.parseError(resp.status, json || raw);
      const err = new AppError(pe.code, pe.message, { status: resp.status }, HINTS[pe.code] || '');
      const ra = parseFloat(resp.headers.get('retry-after'));
      if (!Number.isNaN(ra)) err.retryAfterMs = ra * 1000;
      throw err;
    }
    const parsed = json ? p.parseResponse(json) : null;
    if (!parsed) throw new AppError('AI_BAD_RESPONSE', `${p.label} returned a response in an unexpected format.`, null, HINTS.AI_BAD_RESPONSE);
    return parsed;
  }

  const RETRYABLE = new Set(['AI_RATE_LIMIT', 'AI_UNAVAILABLE', 'NETWORK', 'AI_TIMEOUT']);

  async function callWithRetry(ai, apiKey, req, timeoutMs, onStatus, quick) {
    let lastErr;
    // With a tested fallback waiting, fail over sooner: one retry for outages, none for timeouts.
    const maxAttempts = quick ? 2 : 3;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      try {
        return await callOnce(ai, apiKey, req, timeoutMs);
      } catch (e) {
        lastErr = e;
        if (!RETRYABLE.has(e.code) || attempt === maxAttempts - 1) throw e;
        // Timeouts on huge generations rarely succeed on an immediate retry; allow only one (none in quick mode).
        if (e.code === 'AI_TIMEOUT' && (quick || attempt >= 1)) throw e;
        const wait = Math.min(e.retryAfterMs || 2000 * Math.pow(2, attempt), 20000);
        B.log.warn('ai', `Retrying after ${e.code}`, { attempt: attempt + 1, waitMs: wait });
        if (onStatus) onStatus(`${e.message} Retrying in ${Math.round(wait / 1000)}s…`);
        await sleep(wait);
      }
    }
    throw lastErr;
  }

  /** Extracts the first JSON object/array from model text (handles ```json fences and chatter). */
  B.extractJson = (text) => {
    let t = String(text || '').trim();
    const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(t);
    if (fence) t = fence[1].trim();
    try { return JSON.parse(t); } catch (e) { /* fall through */ }
    const starts = [t.indexOf('{'), t.indexOf('[')].filter((i) => i >= 0);
    if (!starts.length) return undefined;
    const start = Math.min(...starts);
    const open = t[start];
    const close = open === '{' ? '}' : ']';
    // Scan for the matching bracket, respecting strings.
    let depth = 0, inStr = false, esc = false;
    for (let i = start; i < t.length; i++) {
      const c = t[i];
      if (inStr) {
        if (esc) esc = false;
        else if (c === '\\') esc = true;
        else if (c === '"') inStr = false;
        continue;
      }
      if (c === '"') inStr = true;
      else if (c === open) depth++;
      else if (c === close && --depth === 0) {
        try { return JSON.parse(t.slice(start, i + 1)); } catch (e) { return undefined; }
      }
    }
    return undefined;
  };

  /** A tiny 64x24 image with the text "QA" (built at runtime, no binary in the source). */
  function probeImage() {
    try {
      const c = document.createElement('canvas');
      // 256 x 96: above every provider's minimum (Qwen VL needs at least 28 px per side; 24 px used to be rejected).
      c.width = 256; c.height = 96;
      const g = c.getContext('2d');
      g.fillStyle = '#fff'; g.fillRect(0, 0, 256, 96);
      g.fillStyle = '#000'; g.font = 'bold 56px sans-serif'; g.fillText('QA', 88, 68);
      return { dataUrl: c.toDataURL('image/png'), name: 'probe' };
    } catch (e) { return null; }
  }

  /** { vision: true | false | null, reason } — true = accepted an image, false = rejected images, null = could not tell. */
  async function probeVision(ai, apiKey) {
    const img = probeImage();
    if (!img) return { vision: null, reason: '' };
    try {
      await callOnce(ai, apiKey, { system: 'Answer with one word.', user: 'What text is in the image?', images: [img], maxTokens: 512 }, 30000);
      return { vision: true, reason: '' };
    } catch (e) {
      // Only a real "no image input" answer means unsupported; a size/format complaint is inconclusive.
      const reason = String(e.message || '').replace(/^.*?Details:\s*/, '').slice(0, 200);
      if (e.code === 'AI_IMAGES' && !B.isImageSizeError(e.message)) return { vision: false, reason };
      B.log.warn('ai', 'Vision probe inconclusive', { code: e.code });
      return { vision: null, reason };
    }
  }

  B.ai = {
    /** Sends a tiny request with the given (unsaved) settings. Never throws; returns a result. */
    async testConnection(ai, apiKey) {
      try {
        if (!apiKey) return { ok: false, code: 'CONFIG', message: 'Enter the API key.' };
        if (!ai.model) return { ok: false, code: 'CONFIG', message: 'Enter the model id.' };
        const bu = B.validateBaseUrl(ai.provider, ai.baseUrl);
        if (bu) return { ok: false, code: 'CONFIG', message: bu };
        await ensureHostPermission(ai);
        const res = await callOnce(ai, apiKey, {
          system: 'You are a connectivity check. Answer with the single word OK.',
          user: 'Reply with OK.',
          images: [],
          maxTokens: 512
        }, 30000);
        const probe = await probeVision(ai, apiKey);
        const vision = probe.vision;
        const why = probe.reason ? ` (${providerFor(ai).label} said: ${probe.reason})` : '';
        return {
          ok: true,
          vision,
          message: `Connected to ${providerFor(ai).label} with model "${ai.model}".` +
            (vision === true ? ' Screenshots: supported (vision model).' : vision === false ? ' Screenshots: NOT supported by this model; generation works from text only.' + why : ' Screenshot support could not be checked' + why + '; generation with a screenshot will still be tried.'),
          sample: String(res.text || '').slice(0, 40)
        };
      } catch (e) {
        return { ok: false, code: e.code || 'AI_PROVIDER', message: e.message, hint: e.hint || HINTS[e.code] || '' };
      }
    },

    /**
     * Runs a generation that must return JSON.
     * opts: { system, user, images, maxTokens, timeoutMs, onStatus }
     */
    /**
     * Runs a generation that must return JSON. Uses the PRIMARY model; if it fails for ANY reason
     * and a tested fallback model is configured, the same request is sent once to the FALLBACK model.
     * opts: { system, user, images, maxTokens, timeoutMs, onStatus, onModel(meta) }
     * meta: { model, role: 'primary'|'fallback', primaryError? } (also kept in B.ai.lastRun)
     */
    async generateJson(opts) {
      const st = await B.getAiStatus();
      if (!st.ready) throw new AppError('AI_NOT_READY', st.message, null, st.hint);
      await ensureHostPermission(st.ai);
      const images = opts.images || [];
      if (images.length) {
        const bytes = images.reduce((n, i) => n + String(i.dataUrl || '').length, 0);
        if (bytes > 18 * 1024 * 1024) throw new AppError('AI_IMAGES', 'The screenshots are too large to send together.', null, 'Remove some screenshots and try again. Your screenshots are kept.');
        if (images.some((i) => !/^data:image\/(png|jpeg|webp|gif);base64,/.test(i.dataUrl || ''))) {
          throw new AppError('IMAGE_INVALID', 'One of the screenshots is in an unsupported format.', null, 'Remove it and upload it again (PNG, JPG, WEBP, GIF or BMP).');
        }
      }
      const req = { system: opts.system, user: opts.user, images, maxTokens: opts.maxTokens || 4096 };
      const timeoutMs = opts.timeoutMs || 120000;
      const fb = st.fallback || { configured: false, ready: false };
      const started = Date.now();
      const done = (model, role, primaryError) => {
        const meta = { model, role, primaryError: primaryError || null };
        B.ai.lastRun = meta;
        if (opts.onModel) opts.onModel(meta);
        B.log.info('ai', 'Generation finished', { provider: st.ai.provider, model, role, ms: Date.now() - started });
      };

      let primaryError;
      try {
        const data = await runModel(st.ai, st.key, st.ai.model, st.ai.lastTest && st.ai.lastTest.vision, req, timeoutMs, opts.onStatus, fb.ready);
        done(st.ai.model, 'primary');
        return data;
      } catch (e) {
        primaryError = e;
        if (!fb.ready) {
          if (fb.configured && fb.reason) e.hint = [e.hint, 'Fallback not used: ' + fb.reason].filter(Boolean).join('\n');
          throw labelError(e, 'Primary model', st.ai.model, fb.configured);
        }
      }
      B.log.warn('ai', 'Primary model failed, switching to the fallback model', { code: primaryError.code, fallback: fb.model });
      if (opts.onStatus) opts.onStatus(`Primary model "${st.ai.model}" failed (${primaryError.message}). Trying the fallback model "${fb.model}"…`);
      try {
        const data = await runModel(st.ai, st.key, fb.model, fb.vision, req, timeoutMs, opts.onStatus, false);
        done(fb.model, 'fallback', primaryError.message);
        return data;
      } catch (e2) {
        throw new AppError('AI_BOTH_FAILED',
          `Primary model "${st.ai.model}": ${primaryError.message}\nFallback model "${fb.model}": ${e2.message}`, { primary: primaryError.code, fallback: e2.code },
          e2.hint || primaryError.hint || HINTS.AI_PROVIDER);
      }
    },

    /**
     * Lists the provider's models for the given (unsaved) settings and key.
     * Returns { ok, models:[ids], message }. Never throws.
     */
    async listModels(ai, apiKey) {
      try {
        if (!apiKey) return { ok: false, models: [], message: 'Enter the API key first.' };
        const bu = B.validateBaseUrl(ai.provider, ai.baseUrl);
        if (bu) return { ok: false, models: [], message: bu };
        await ensureHostPermission(ai);
        const p = providerFor(ai);
        const root = (ai.baseUrl || p.defaultBaseUrl).replace(/\/+$/, '');
        const headers = ai.provider === 'anthropic'
          ? { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' }
          : { Authorization: 'Bearer ' + apiKey };
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 20000);
        let resp;
        try {
          resp = await fetch(root + '/models' + (ai.provider === 'anthropic' ? '?limit=1000' : ''), { headers, signal: ctrl.signal });
        } finally { clearTimeout(timer); }
        const raw = await resp.text();
        let json = null;
        try { json = JSON.parse(raw); } catch (e) { json = null; }
        if (!resp.ok) { const pe = p.parseError(resp.status, json || raw); return { ok: false, models: [], message: pe.message, code: pe.code }; }
        const list = json && Array.isArray(json.data) ? json.data : json && Array.isArray(json.models) ? json.models : [];
        // Keep chat/text models; drop embeddings, audio, image and moderation models.
        const skip = /embed|whisper|tts|dall-e|moderation|davinci|babbage|transcri|audio|realtime|image|search|guard|speech|computer-use|rerank/i;
        const models = [...new Set(list.map((m) => String((m && (m.id || m.name)) || '').replace(/^models\//, '')).filter((id) => id && !skip.test(id)))].sort();
        return models.length ? { ok: true, models, message: `${models.length} model(s) available.` } : { ok: false, models: [], message: 'The provider returned no chat models for this key. Type the model id manually.' };
      } catch (e) {
        return { ok: false, models: [], message: e.name === 'AbortError' ? 'Loading the model list timed out. Type the model id manually.' : 'Could not load the model list (' + (e.message || e) + '). Type the model id manually.' };
      }
    }
  };

  /** Prefixes an error with the model it came from (only when a fallback exists, so messages stay short otherwise). */
  function labelError(e, role, model, show) {
    if (show && e && e.message && !e.message.startsWith(role)) e.message = `${role} "${model}": ${e.message}`;
    return e;
  }

  /** One model, including the JSON re-ask. quick=true shortens retries when a fallback is waiting. */
  async function runModel(aiBase, key, model, vision, req, timeoutMs, onStatus, quick) {
    const ai = Object.assign({}, aiBase, { model });
    if (req.images.length && vision === false) {
      throw new AppError('AI_IMAGES', `The model "${model}" does not accept images (found by the model test), so the screenshot cannot be analysed.`, null, HINTS.AI_IMAGES);
    }
    let res = await callWithRetry(ai, key, req, timeoutMs, onStatus, quick);
    let data = B.extractJson(res.text);
    if (data === undefined) {
      if (res.finishReason === 'length') throw new AppError('AI_TRUNCATED', 'The AI answer was too long and was cut off.', null, HINTS.AI_TRUNCATED);
      B.log.warn('ai', 'Non-JSON answer, retrying once with a stricter instruction', { model });
      if (onStatus) onStatus('The AI answer was not valid JSON. Asking again…');
      res = await callWithRetry(ai, key, Object.assign({}, req, {
        user: req.user + '\n\nIMPORTANT: Your previous answer was not valid JSON. Return ONLY the JSON object described above, with no markdown fences and no commentary.'
      }), timeoutMs, onStatus, quick);
      data = B.extractJson(res.text);
      if (data === undefined) {
        throw new AppError(res.finishReason === 'length' ? 'AI_TRUNCATED' : 'AI_BAD_RESPONSE',
          res.finishReason === 'length' ? 'The AI answer was too long and was cut off.' : 'The AI did not return valid JSON.', null,
          HINTS[res.finishReason === 'length' ? 'AI_TRUNCATED' : 'AI_BAD_RESPONSE']);
      }
    }
    return data;
  }

  /** Short note shown under results: which model produced them. */
  B.modelNote = (meta) => (!meta ? '' : meta.role === 'fallback'
    ? `Generated with the FALLBACK model "${meta.model}" because the primary model failed (${meta.primaryError}).`
    : `Generated with the primary model "${meta.model}".`);
})();
