// A 22-character prefix of a 32-byte base64url key carries 132 random bits.
const fullKey = /^[A-Za-z0-9_-]{43}$/;
export const shortRecordingKey = /^[A-Za-z0-9_-]{22}$/;

export function recordingListKey(key: string): string {
  return fullKey.test(key) ? key.slice(0, 22) : key;
}
