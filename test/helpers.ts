import type { Llm } from '../src/llm.js';

/** A scripted stand-in for the language model: queue answers, count calls. */
export function fakeLlm() {
  const answers: string[] = [];
  let failNext = false;
  const f = {
    calls: 0,
    lastPrompt: '',
    queue: (...a: string[]) => void answers.push(...a),
    fail: () => void (failNext = true),
    llm: {
      async complete(system: string, user: string) {
        f.calls++;
        f.lastPrompt = `${system}\n${user}`;
        if (failNext) { failNext = false; throw new Error('boom'); }
        const a = answers.shift();
        if (a === undefined) throw new Error('no answer queued');
        return a;
      },
    } satisfies Llm,
  };
  return f;
}
