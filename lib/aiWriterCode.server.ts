import { createCipheriv, createDecipheriv, hkdfSync } from 'node:crypto';

/**
 * The code in an AI Write's short address, /AIWriter/<code>: 22 characters.
 *
 * It is the recording number and the start of the write's id, encrypted, so nothing has to be stored
 * and nobody can read or guess one. It only names the write: who may open it is still decided by the
 * recording's access rules. The key must stay the same, or addresses already shared stop working.
 *
 * Block: version (1) · recording (4) · kind (1) · id start (5) · zeros (5, the check)
 */

const VERSION = 1;
const CODE = /^[A-Za-z0-9_-]{22}$/;
const ID_BYTES = 5;

function key(): Buffer | null {
  const secret = process.env.AI_WRITER_LINK_SECRET || process.env.LIVEKIT_API_SECRET;
  return secret ? Buffer.from(hkdfSync('sha256', secret, '', 'kloudmeet:ai-writer-link:v1', 16)) : null;
}

/** undefined when this server has no key: callers then use the long address. */
export function aiWriterCode(recordingId: number, writingId: string): string | undefined {
  const secret = key();
  if (!secret || !Number.isInteger(recordingId) || recordingId < 1 || recordingId > 0xffffffff) return undefined;
  const block = Buffer.alloc(16);
  block[0] = VERSION;
  block.writeUInt32BE(recordingId, 1);
  const legacy = /^legacy-(\d{1,2})$/i.exec(writingId);
  if (legacy) {
    block[5] = 1;
    block[6] = Number(legacy[1]);
  } else {
    const hex = writingId.replace(/-/g, '');
    if (!/^[0-9a-f]{32}$/i.test(hex)) return undefined;
    block.write(hex.slice(0, ID_BYTES * 2), 6, 'hex');
  }
  // One block under a secret key: the same write always has the same address.
  const cipher = createCipheriv('aes-128-ecb', secret, null).setAutoPadding(false);
  return Buffer.concat([cipher.update(block), cipher.final()]).toString('base64url');
}

/** The recording, and what the write's id starts with (a legacy id is given whole). */
export function readAiWriterCode(code: string): { recordingId: number; idStart: string } | null {
  const secret = key();
  if (!secret || !CODE.test(code)) return null;
  const sealed = Buffer.from(code, 'base64url');
  if (sealed.length !== 16 || sealed.toString('base64url') !== code) return null;
  const decipher = createDecipheriv('aes-128-ecb', secret, null).setAutoPadding(false);
  const block = Buffer.concat([decipher.update(sealed), decipher.final()]);
  if (block[0] !== VERSION || block[5] > 1 || !block.subarray(6 + ID_BYTES).every(byte => byte === 0)) return null;
  const recordingId = block.readUInt32BE(1);
  if (!recordingId) return null;
  if (block[5] === 1) return block.subarray(7).every(byte => byte === 0) ? { recordingId, idStart: `legacy-${block[6]}` } : null;
  const hex = block.toString('hex', 6, 6 + ID_BYTES);
  return { recordingId, idStart: `${hex.slice(0, 8)}-${hex.slice(8)}` };
}
