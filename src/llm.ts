export interface Llm {
  complete(system: string, user: string): Promise<string>;
}

export function openAiCompatible(cfg: { baseUrl: string; apiKey: string; model: string; timeoutMs?: number }): Llm {
  const url = `${cfg.baseUrl.replace(/\/+$/, '')}/chat/completions`;
  return {
    async complete(system, user) {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${cfg.apiKey}` },
        body: JSON.stringify({
          model: cfg.model,
          messages: [
            { role: 'system', content: system },
            { role: 'user', content: user },
          ],
          max_tokens: 80,
          temperature: 0.7,
        }),
        signal: AbortSignal.timeout(cfg.timeoutMs ?? 10_000),
      });
      // Errors carry only the status: bodies and prompts must never reach a log.
      if (!res.ok) throw new Error(`model request failed: ${res.status}`);
      const data = (await res.json()) as { choices?: { message?: { content?: unknown } }[] };
      const content = data.choices?.[0]?.message?.content;
      if (typeof content !== 'string') throw new Error('model answer has no content');
      return content;
    },
  };
}
