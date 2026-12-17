import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
const voices = new Map([
  ['zh', 'Tingting'],
  ['en', 'Samantha'],
  ['ko', 'Yuna'],
  ['ja', 'Kyoko'],
]);
export async function narrate(language, parts, signal) {
  const voice = voices.get(language);
  if (
    !voice ||
    !Array.isArray(parts) ||
    parts.length !== 3 ||
    parts.some((t) => typeof t !== 'string' || !t.trim() || t.length > 600)
  )
    throw Error('Invalid preview text.');
  if (process.platform !== 'darwin') return { clips: [] };
  const dir = await mkdtemp(join(tmpdir(), 'simeet-voice-'));
  const clips = [];
  try {
    for (const text of parts) {
      const file = join(dir, clips.length + '.wav');
      await new Promise((resolve, reject) => {
        const cmd = execFile(
          '/usr/bin/say',
          ['-v', voice, '-o', file, '--file-format=WAVE', '--data-format=LEI16@22050'],
          { timeout: 15000, signal },
          (err) => (err ? reject(Error('Voice unavailable.')) : resolve()),
        );
        cmd.stdin.on('error', reject);
        cmd.stdin.end(text.replace(/[\[\]]/g, ' '));
      });
      const audio = await readFile(file);
      if (audio.length <= 4096 || audio.length > 10000000)
        throw Error('Empty or oversized preview.');
      clips.push(audio.toString('base64'));
    }
    return { clips };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
