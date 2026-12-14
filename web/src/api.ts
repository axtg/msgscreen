// The three send routes. The token travels only in the Authorization header.
import { timeoutSignal } from './compat';

export interface BoardKey {
  id: string;
  emoji: string;
}
export interface BoardGroup {
  id: string;
  icon: string;
  keys: BoardKey[];
}
export interface Published {
  emoji: string;
  text: string;
  state: 'on_its_way' | 'picked_up';
}
export interface SendState {
  sender: { name: string; icon: string; input: string };
  screen: { name: string; lang: 'nl' | 'en' };
  board: { id: string; groups: BoardGroup[] };
  sendsLeft: null;
  current: Published | null;
}

export class ApiError extends Error {
  constructor(readonly status: number) {
    super(`request failed: ${status}`);
  }
}

// The server's worst case for one propose is two model calls of 10 s each; the other calls are quick.
const REQUEST_TIMEOUT_MS = 15_000;
const PROPOSE_TIMEOUT_MS = 25_000;

async function call<T>(token: string, path: string, body?: unknown, timeoutMs = REQUEST_TIMEOUT_MS): Promise<T> {
  const res = await fetch(`/api/send/${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: 'no-store',
    // A hung request must end: a timed-out load shows the offline picture, a timed-out send shakes.
    signal: timeoutSignal(timeoutMs),
  });
  if (!res.ok) throw new ApiError(res.status);
  return (await res.json()) as T;
}

export const getState = (token: string) => call<SendState>(token, 'state');

/** The sentence and the id of the proposal it is held under, or text null when no sentence can be had. */
export type Proposal = { text: string; proposalId: string } | { text: null };

export const propose = (token: string, keys: string[]) => call<Proposal>(token, 'propose', { keys }, PROPOSE_TIMEOUT_MS);

/** `heard` is the proposal id of a sentence spoken to the end; without it the pictures go alone. */
export const publish = (token: string, clientId: string, keys: string[], heard?: string) =>
  call<Published>(token, 'publish', heard === undefined ? { clientId, keys } : { clientId, keys, heard });
