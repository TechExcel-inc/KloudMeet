import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** A place to jump to about every half second, at 25 pictures a second. */
const JUMP = 12;

/**
 * The same clip, quick to jump in. A generated clip often has one full picture, at its start, so a jump to second 18
 * has to draw everything before it first. The original comes back when ffmpeg is missing or fails: the clip is paid for.
 */
export async function seekableClip(video: Buffer): Promise<Buffer> {
  let folder: string | undefined;
  try {
    folder = await mkdtemp(join(tmpdir(), 'km-clip-'));
    const [from, to] = [join(folder, 'in.mp4'), join(folder, 'out.mp4')];
    await writeFile(from, video);
    await new Promise<void>((resolve, reject) => {
      const child = spawn(process.env.FFMPEG_PATH || 'ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-i', from,
        '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '19', '-g', String(JUMP), '-bf', '0', '-pix_fmt', 'yuv420p', '-threads', '2',
        '-c:a', 'copy', '-movflags', '+faststart', to], { stdio: 'ignore' });
      const timer = setTimeout(() => child.kill('SIGKILL'), 120_000);
      child.on('error', error => { clearTimeout(timer); reject(error); });
      child.on('close', code => { clearTimeout(timer); if (code === 0) resolve(); else reject(new Error('ffmpeg ' + code)); });
    });
    const out = await readFile(to);
    return out.length > 1000 ? out : video;
  } catch (error) {
    console.warn('[lip sync] keeping the clip as it came:', error instanceof Error ? error.message.slice(0, 80) : 'unknown');
    return video;
  } finally {
    if (folder) await rm(folder, { recursive: true, force: true }).catch(() => undefined);
  }
}
