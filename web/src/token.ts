/** The token in a link (returned raw: tokens are base64url, and decoding a malformed % would throw): the text after `#` when present, otherwise the path segment after `/s/` or `/probe/p/`. */
export function readToken(loc: Location = window.location): string | null {
  const fromHash = loc.hash.replace(/^#/, '');
  if (fromHash) return fromHash;
  const m = /^\/(?:s|probe\/p)\/([^/]+)/.exec(loc.pathname);
  return m?.[1] ? m[1] : null;
}

/** True for a token of the shape the server issues (32 random bytes, base64url); anything else is never sent. */
export function wellFormedToken(raw: string | null): raw is string {
  return raw !== null && /^[A-Za-z0-9_-]{43}$/.test(raw);
}
