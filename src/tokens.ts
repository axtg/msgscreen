import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes, randomUUID } from 'node:crypto';
import type { Database, TokenKind } from './db.js';

const SHAPE = /^[A-Za-z0-9_-]{43}$/;
const NONCE = 12;
const TAG = 16;

const sha256 = (raw: string) => createHash('sha256').update(raw).digest('hex');

/**
 * Tokens are the only credentials. Lookup is by hash, so the table alone does not give a token away. Read and send
 * tokens are also kept encrypted so the owner can be shown them again; hub tokens are not.
 */
export class Tokens {
  private readonly key: Buffer;

  constructor(
    private readonly settings: Database,
    appSecret: string,
  ) {
    this.key = Buffer.from(hkdfSync('sha256', appSecret, '', 'msgscreen token encryption v1', 32));
  }

  issue(kind: TokenKind, targetId: string): string {
    const raw = randomBytes(32).toString('base64url');
    this.settings
      .prepare('insert into tokens (id, kind, target_id, hash, enc, created_at) values (?, ?, ?, ?, ?, ?)')
      .run(randomUUID(), kind, targetId, sha256(raw), kind === 'hub' ? null : this.encrypt(raw), new Date().toISOString());
    return raw;
  }

  resolve(raw: string): { kind: TokenKind; targetId: string } | null {
    // Cheap shape check first: nothing odd ever reaches the database.
    if (typeof raw !== 'string' || !SHAPE.test(raw)) return null;
    const row = this.settings.prepare('select kind, target_id from tokens where hash = ?').get(sha256(raw)) as
      | { kind: TokenKind; target_id: string }
      | undefined;
    return row ? { kind: row.kind, targetId: row.target_id } : null;
  }

  reveal(kind: 'read' | 'send', targetId: string): string | null {
    const row = this.settings
      .prepare('select enc from tokens where kind = ? and target_id = ? and enc is not null order by rowid desc limit 1')
      .get(kind, targetId) as { enc: string } | undefined;
    return row ? this.decrypt(row.enc) : null;
  }

  private encrypt(raw: string): string {
    const nonce = randomBytes(NONCE);
    const cipher = createCipheriv('aes-256-gcm', this.key, nonce);
    const ct = Buffer.concat([cipher.update(raw, 'utf8'), cipher.final()]);
    return Buffer.concat([nonce, ct, cipher.getAuthTag()]).toString('base64');
  }

  private decrypt(enc: string): string | null {
    try {
      const buf = Buffer.from(enc, 'base64');
      // A fixed tag length: a shortened tag is refused, never checked on fewer bytes.
      const decipher = createDecipheriv('aes-256-gcm', this.key, buf.subarray(0, NONCE), { authTagLength: TAG });
      decipher.setAuthTag(buf.subarray(buf.length - TAG));
      return Buffer.concat([decipher.update(buf.subarray(NONCE, buf.length - TAG)), decipher.final()]).toString('utf8');
    } catch {
      return null;
    }
  }
}
