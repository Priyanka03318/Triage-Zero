import { fail, mask, scrub } from './inputs.mjs';

export function geminiProvider(env = process.env, transport = fetch) {
  const key = env.GEMINI_API_KEY?.trim();
  const model = env.GEMINI_MODEL?.trim();
  const seed = Number.isInteger(Number(env.GEMINI_SEED || 42)) ? Number(env.GEMINI_SEED || 42) : 42;
  const ready = Boolean(key && model && /^[a-z0-9][a-z0-9._-]+$/i.test(model));
  return {
    name: 'gemini', model: model || null, ready,
    // Google advises leaving temperature at the model default for Gemini 3, so only the seed is fixed.
    settings: { seed, temperature: 'model default' },
    async complete({ instruction, input, schema, signal }) {
      if (!ready) throw fail('MODEL_UNAVAILABLE', 'Set GEMINI_API_KEY and GEMINI_MODEL.', 503);
      const endpoint = 'https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent';
      let response;
      try {
        response = await transport(endpoint, {
          method: 'POST', redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(35_000)]),
          headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: instruction }] },
            contents: [{ role: 'user', parts: [{ text: JSON.stringify(scrub(input)) }] }],
            generationConfig: { responseMimeType: 'application/json', responseJsonSchema: schema,
              maxOutputTokens: 8192, seed },
          }),
        });
      } catch (cause) {
        const timedOut = cause?.name === 'TimeoutError';
        throw Object.assign(fail('MODEL_TRANSPORT', timedOut ? 'Gemini did not respond before the request deadline.' :
          'Could not connect to Gemini. Check the backend’s network connection and try again.', 503),
        { retryable: !signal.aborted });
      }
      if (!response.ok) {
        const status = response.status;
        const messages = {
          400: 'Gemini could not accept the investigation request (HTTP 400). Check the model configuration.',
          401: 'Gemini could not authenticate the backend (HTTP 401). Check the API key.',
          403: 'Gemini denied access (HTTP 403). Check the API key and project permissions.',
          404: 'Gemini could not find the configured model (HTTP 404). Check GEMINI_MODEL.',
          429: 'Gemini quota or rate limit was reached (HTTP 429). Check the project quota before retrying.',
        };
        const temporary = status >= 500;
        const error = fail(status === 429 ? 'MODEL_QUOTA' : 'MODEL_UNAVAILABLE', messages[status] ?? (temporary ?
          `Gemini returned a server error (HTTP ${status}). Retry the investigation.` :
          `Gemini rejected the investigation request (HTTP ${status}).`), 503);
        error.retryable = temporary || status === 429;
        if (status === 429) {
          const header = response.headers.get('retry-after')?.trim();
          const wait = /^\d+$/.test(header ?? '') ? Number(header) * 1000 : Date.parse(header) - Date.now();
          if (Number.isFinite(wait)) error.retryAfterMs = Math.max(0, wait);
        }
        throw error;
      }
      const data = await response.json().catch(() => ({}));
      const candidate = data.candidates?.[0];
      const text = candidate?.content?.parts?.filter(part => !part.thought).map(part => part.text ?? '').join('');
      const counts = data.usageMetadata ?? {};
      const usage = { inputTokens: counts.promptTokenCount ?? null, cachedInputTokens: counts.cachedContentTokenCount ?? null,
        outputTokens: counts.candidatesTokenCount ?? null, totalTokens: counts.totalTokenCount ?? null };
      try {
        return { value: JSON.parse(text), usage, version: data.modelVersion ?? null };
      } catch {
        throw Object.assign(fail('MODEL_OUTPUT', 'Gemini returned no valid structured result.', 502), { usage });
      }
    },
  };
}

export function sonarConnector(env = process.env, transport = fetch) {
  const token = env.TRIAGE_SONAR_TOKEN?.trim();
  const project = env.TRIAGE_SONAR_PROJECT?.trim();
  const branch = env.TRIAGE_SONAR_BRANCH?.trim();
  return {
    ready: Boolean(token && project),
    async read(query, signal) {
      if (!token || !project) return { status: 'unavailable', observations: [] };
      try {
        const url = new URL('https://sonarcloud.io/api/issues/search');
        url.searchParams.set('componentKeys', project);
        url.searchParams.set('ps', '20');
        if (branch) url.searchParams.set('branch', branch);
        const response = await transport(url, { method: 'GET', redirect: 'error',
          headers: { authorization: 'Bearer ' + token },
          signal: AbortSignal.any([signal, AbortSignal.timeout(7000)]) });
        if (!response.ok) return { status: 'unavailable', observations: [] };
        const payload = await response.json();
        if (!Array.isArray(payload.issues)) return { status: 'unavailable', observations: [] };
        const normalized = query.toLowerCase().trim();
        const observations = payload.issues.filter(issue =>
          !normalized || (String(issue.component) + ' ' + String(issue.message)).toLowerCase().includes(normalized))
          .slice(0, 20).map(issue => ({
            kind: 'sonar', source: 'SonarQube Cloud', locator: mask(issue.key),
            resource: mask(issue.component), at: null, revision: null,
            excerpt: mask(`Issue ${issue.rule} in ${issue.component}: ${issue.message} (revision unverified)`).slice(0, 420),
          }));
        return { status: observations.length ? 'ok' : 'empty', observations };
      } catch {
        return { status: 'unavailable', observations: [] };
      }
    },
  };
}
