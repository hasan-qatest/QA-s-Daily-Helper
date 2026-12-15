/**
 * QA's Daily Helper - AI provider adapters
 *
 * Every provider implements the same contract:
 *   buildRequest({ apiKey, model, baseUrl, system, user, images, maxTokens }) -> { url, init }
 *   parseResponse(json) -> { text, finishReason }
 *   parseError(status, json) -> { code, message }
 *
 * Tabs never talk to a provider directly; they call B.ai.generate*() in aiService.js.
 * To add a provider: add an entry to B.AI_PROVIDERS (and its host to manifest.json
 * host_permissions, or use "OpenAI-compatible" with a base URL).
 */
(function () {
  'use strict';
  const B = (self.BSFH = self.BSFH || {});

  /**
   * Recognises "this model cannot take images" answers from the different providers, e.g.
   *  Groq (text model):  "'messages.1' : ... 'messages.1.content' : value must be a string"
   *  OpenAI:             "Invalid content type. image_url is only supported by certain models."
   *  Others:             "... does not support image input", "vision is not supported", "multimodal"
   */
  /** An image rejected for its size/format (not because the model lacks vision): e.g. Qwen VL needs >= 28 px per side. */
  B.isImageSizeError = (raw) => /too (small|large|big)|dimension|at least \d+|minimum|min(imum)? size|pixels?\b|\bpx\b|resolution|aspect ratio|factor|smaller than|larger than|exceeds|decode|invalid (image|base64)|unsupported (image )?format/i.test(String(raw || ''));
  B.isImageRejection = (raw) => /image|vision|multimodal|multi-modal|content.{0,40}must be a string|must be a string.{0,40}content/i.test(String(raw || ''));

  /* ---------- OpenAI Chat Completions format (OpenAI, Groq, compatible APIs) ---------- */
  function openAiCompatible(opts) {
    return {
      id: opts.id,
      label: opts.label,
      defaultBaseUrl: opts.baseUrl,
      keyHint: opts.keyHint,
      modelHint: opts.modelHint,
      supportsImages: true,
      buildRequest({ apiKey, model, baseUrl, system, user, images, maxTokens }) {
        const root = (baseUrl || opts.baseUrl).replace(/\/+$/, '');
        // Images are sent as base64 data URLs (image_url parts), each preceded by a short label so the
        // model can refer to "Screenshot 2". OpenAI gets detail:"high" for readable text (OCR).
        const content = images && images.length
          ? [{ type: 'text', text: user }].concat(...images.map((img, i) => [
            { type: 'text', text: `Screenshot ${i + 1}${img.name ? ' (' + img.name + ')' : ''}:` },
            { type: 'image_url', image_url: opts.id === 'openai' ? { url: img.dataUrl, detail: 'high' } : { url: img.dataUrl } }
          ]))
          : user;
        const body = {
          model,
          messages: [{ role: 'system', content: system }, { role: 'user', content }]
        };
        // OpenAI's newer models require max_completion_tokens; other compatible APIs use max_tokens.
        if (opts.id === 'openai') body.max_completion_tokens = maxTokens;
        else body.max_tokens = maxTokens;
        return {
          url: root + '/chat/completions',
          init: {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + apiKey },
            body: JSON.stringify(body)
          }
        };
      },
      parseResponse(json) {
        const choice = json && Array.isArray(json.choices) ? json.choices[0] : null;
        const msg = choice && choice.message;
        let text = msg && msg.content;
        if (Array.isArray(text)) text = text.map((p) => (p && p.text) || '').join('');
        if (typeof text !== 'string') return null;
        return { text, finishReason: choice.finish_reason === 'length' ? 'length' : 'stop' };
      },
      parseError(status, json) {
        const e = (json && json.error) || {};
        const raw = String(e.message || (typeof json === 'string' ? json : '') || '').slice(0, 300);
        const code = String(e.code || e.type || '');
        if (status === 401 || code === 'invalid_api_key') return { code: 'AI_AUTH', message: 'The API key was rejected by ' + opts.label + '.' };
        if (status === 403) return { code: 'AI_AUTH', message: opts.label + ' refused access (403). The key may lack permission for this model or the account may be restricted.' + (raw ? ' Details: ' + raw : '') };
        if (status === 429) return { code: 'AI_RATE_LIMIT', message: opts.label + ' rate limit or quota reached.' + (raw ? ' Details: ' + raw : '') };
        // Image rejections are checked BEFORE model errors: OpenAI's "image_url is only supported by
        // certain models" contains "model" + "invalid" and used to be misreported as "model not found".
        if ((status === 400 || status === 422) && B.isImageRejection(raw)) return { code: 'AI_IMAGES', message: 'The selected model does not accept screenshots/images.' + (raw ? ' Details: ' + raw : '') };
        if (status === 413) return { code: 'AI_IMAGES', message: 'The request is too large for ' + opts.label + ' (usually because of the screenshots).' };
        if (status === 404 || code === 'model_not_found' || /model/i.test(raw) && /not exist|not found|does not exist|decommissioned/i.test(raw)) {
          return { code: 'AI_MODEL', message: 'The model was not found or is not available for this key.' + (raw ? ' Details: ' + raw : '') };
        }
        if (status >= 500) return { code: 'AI_UNAVAILABLE', message: opts.label + ' is temporarily unavailable (HTTP ' + status + ').' };
        return { code: 'AI_PROVIDER', message: opts.label + ' returned an error (HTTP ' + status + ').' + (raw ? ' Details: ' + raw : '') };
      }
    };
  }

  /* ---------- Anthropic Messages API ---------- */
  const anthropic = {
    id: 'anthropic',
    label: 'Anthropic Claude',
    defaultBaseUrl: 'https://api.anthropic.com/v1',
    keyHint: 'sk-ant-...',
    modelHint: 'e.g. claude-sonnet-5-5',
    supportsImages: true,
    buildRequest({ apiKey, model, baseUrl, system, user, images, maxTokens }) {
      const root = (baseUrl || this.defaultBaseUrl).replace(/\/+$/, '');
      const content = [];
      (images || []).forEach((img, i) => {
        const m = /^data:(image\/[a-z+.-]+);base64,(.*)$/i.exec(img.dataUrl);
        content.push({ type: 'text', text: `Screenshot ${i + 1}${img.name ? ' (' + img.name + ')' : ''}:` });
        content.push({ type: 'image', source: { type: 'base64', media_type: m ? m[1] : 'image/png', data: m ? m[2] : '' } });
      });
      content.push({ type: 'text', text: user });
      return {
        url: root + '/messages',
        init: {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-api-key': apiKey,
            'anthropic-version': '2023-06-01',
            'anthropic-dangerous-direct-browser-access': 'true'
          },
          body: JSON.stringify({ model, max_tokens: maxTokens, system, messages: [{ role: 'user', content }] })
        }
      };
    },
    parseResponse(json) {
      if (!json || !Array.isArray(json.content)) return null;
      const text = json.content.filter((c) => c && c.type === 'text').map((c) => c.text).join('');
      return { text, finishReason: json.stop_reason === 'max_tokens' ? 'length' : 'stop' };
    },
    parseError(status, json) {
      const e = (json && json.error) || {};
      const raw = String(e.message || '').slice(0, 300);
      if (status === 401 || e.type === 'authentication_error') return { code: 'AI_AUTH', message: 'The API key was rejected by Anthropic.' };
      if (status === 403 || e.type === 'permission_error') return { code: 'AI_AUTH', message: 'Anthropic refused access (403).' + (raw ? ' Details: ' + raw : '') };
      if (status === 404 || e.type === 'not_found_error') return { code: 'AI_MODEL', message: 'The model was not found or is not available for this key.' + (raw ? ' Details: ' + raw : '') };
      if (status === 429 || e.type === 'rate_limit_error') return { code: 'AI_RATE_LIMIT', message: 'Anthropic rate limit reached.' + (raw ? ' Details: ' + raw : '') };
      if (status === 529 || e.type === 'overloaded_error' || status >= 500) return { code: 'AI_UNAVAILABLE', message: 'Anthropic is temporarily unavailable or overloaded (HTTP ' + status + ').' };
      if (status === 400 && B.isImageRejection(raw)) return { code: 'AI_IMAGES', message: 'The selected model does not accept screenshots/images. Details: ' + raw };
      if (status === 413) return { code: 'AI_IMAGES', message: 'The request is too large for Anthropic (usually because of the screenshots).' };
      return { code: 'AI_PROVIDER', message: 'Anthropic returned an error (HTTP ' + status + ').' + (raw ? ' Details: ' + raw : '') };
    }
  };

  B.AI_PROVIDERS = {
    openai: openAiCompatible({ id: 'openai', label: 'OpenAI (ChatGPT)', baseUrl: 'https://api.openai.com/v1', keyHint: 'sk-...', modelHint: 'e.g. gpt-5.1 or gpt-4o' }),
    anthropic,
    groq: openAiCompatible({ id: 'groq', label: 'Groq', baseUrl: 'https://api.groq.com/openai/v1', keyHint: 'gsk_...', modelHint: 'e.g. llama-3.3-70b-versatile' }),
    custom: openAiCompatible({ id: 'custom', label: 'OpenAI-compatible (custom URL)', baseUrl: '', keyHint: 'provider key', modelHint: 'model id required by the provider' })
  };

  /** Validates the base URL for the custom provider. Returns '' or an error. */
  B.validateBaseUrl = (provider, url) => {
    if (provider !== 'custom') return '';
    const u = String(url || '').trim();
    if (!u) return 'Enter the API base URL for the OpenAI-compatible provider (for example https://api.example.com/v1).';
    let parsed;
    try { parsed = new URL(u); } catch (e) { return 'The base URL is not a valid URL.'; }
    if (parsed.protocol !== 'https:' && !/^(localhost|127\.0\.0\.1)$/.test(parsed.hostname)) return 'The base URL must use https:// (http is allowed only for localhost).';
    return '';
  };
})();
