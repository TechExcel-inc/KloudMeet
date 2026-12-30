// Share 96 random bits from the full base64url key. Keep older 22-character links valid.
const fullKey = /^[A-Za-z0-9_-]{43}$/;
export const shortRecordingKey = /^[A-Za-z0-9_-]{16}(?:[A-Za-z0-9_-]{6})?$/;

export function recordingListKey(key: string): string {
  return fullKey.test(key) || shortRecordingKey.test(key) ? key.slice(0, 16) : key;
}
