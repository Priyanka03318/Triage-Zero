import { fail, mask } from './inputs.mjs';

export function geminiProvider(env = process.env, transport = fetch) {
  const key = env.GEMINI_API_KEY?.trim();
  const model = env.GEMINI_MODEL?.trim();
  const ready = Boolean(key && model && /^[a-z0-9][a-z0-9._-]+$/i.test(model));
  return {
    name: 'gemini', model: model || null, ready,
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
            contents: [{ role: 'user', parts: [{ text: JSON.stringify(input) }] }],
            generationConfig: { responseMimeType: 'application/json', responseJsonSchema: schema, maxOutputTokens: 4096 },
          }),
        });
      } catch {
        throw fail('MODEL_TRANSPORT', 'Gemini did not respond before the request deadline.', 503);
      }
      if (!response.ok) {
        const error = fail(response.status === 429 ? 'MODEL_QUOTA' : 'MODEL_UNAVAILABLE',
          response.status === 429 ? 'Gemini quota or rate limit was reached.' : 'Gemini rejected the request.', 503);
        error.retryable = response.status >= 500;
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
