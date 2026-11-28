/* Field encryption for content users choose to share (AES-256-GCM).
 * DATA_ENCRYPTION_KEY is 32 random bytes, base64 (openssl rand -base64 32). Each row stores the key's ID,
 * so a new key can be introduced later while old rows stay readable with DATA_ENCRYPTION_KEY_OLD. */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { HttpError } from './http';

const keyFrom = (b64: string | undefined) => {
  if (!b64) return null;
  const key = Buffer.from(b64, 'base64');
  return key.length === 32 ? { key, id: createHash('sha256').update(key).digest('hex').slice(0, 12) } : null;
};
const current = () => keyFrom(process.env.DATA_ENCRYPTION_KEY);
export const encryptionReady = () => !!current();

export function encrypt(plain: string) {
  const k = current();
  if (!k) throw new HttpError(503, 'Sharing with support is not available right now.', 'sharing_unavailable');
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', k.key, iv);
  const ciphertext = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return { keyId: k.id, iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), ciphertext: ciphertext.toString('base64') };
}

export function decrypt(row: { keyId: string; iv: string; tag: string; ciphertext: string }) {
  const k = [current(), keyFrom(process.env.DATA_ENCRYPTION_KEY_OLD)].find((x) => x?.id === row.keyId);
  if (!k) throw new HttpError(503, 'The key for this content is not configured.', 'key_missing');
  const d = createDecipheriv('aes-256-gcm', k.key, Buffer.from(row.iv, 'base64'));
  d.setAuthTag(Buffer.from(row.tag, 'base64'));
  return Buffer.concat([d.update(Buffer.from(row.ciphertext, 'base64')), d.final()]).toString('utf8');
}
