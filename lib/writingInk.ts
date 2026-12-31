import { createHash } from 'node:crypto';

/** The row that holds what people drew on one revision of a write. */
export const writingInkId = (id: string, revision: string) =>
  'ink-' + createHash('sha256').update(JSON.stringify([id, revision, null])).digest('hex').slice(0, 32);
