import { execFile } from 'node:child_process';
import { access, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { GetObjectCommand } from '@aws-sdk/client-s3';
import { storeClient } from '@/lib/objectStore';
import { actionDetails, documentKind, screenLabel, sectionTime, writingWords, type WritingDocument } from '@/lib/writingDocument';
import type { StoredShot } from '@/lib/writingDocument.server';

const execute = promisify(execFile);
const escape = (text: string) => text.replace(/[&<>"']/g, ch => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[ch]!));

export async function chromiumPath() {
  if (process.env.LIVEDOC_PDF_CHROMIUM_PATH) return process.env.LIVEDOC_PDF_CHROMIUM_PATH;
  const paths = process.platform === 'win32'
    ? [process.env['ProgramFiles(x86)'], process.env.ProgramFiles].filter(Boolean).flatMap(root => [
        join(root!, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
        join(root!, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      ])
    : process.platform === 'darwin'
      ? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome']
      : ['/usr/bin/chromium', '/usr/bin/google-chrome'];
  for (const path of paths) {
    if (await access(path).then(() => true, () => false)) return path;
  }
  throw new Error('Chromium is unavailable for PDF generation');
}

/**
 * renderReplayWritingPdf — the write's document as a PDF
 *
 * Follows the same blocks as the Markdown file and the replay panel: each screenshot sits after
 * the sentence it belongs to, at the full width of the page.
 */
export async function renderReplayWritingPdf(doc: WritingDocument<StoredShot>) {
  const executable = await chromiumPath();
  const words = writingWords(doc.language);
  const store = storeClient();
  const directory = await mkdtemp(join(tmpdir(), 'ai-write-pdf-'));
  try {
    const content: string[] = [];
    for (const group of doc.groups) {
      if (group.part) content.push(`<h2>${escape(words.parts[group.part])}</h2>`);
      if (group.part && !group.sections.length) content.push(`<p class="empty">${escape(words.empty)}</p>`);
      for (const section of group.sections) {
        const time = sectionTime(section);
        const tag = group.part ? 'h3' : 'h2';
        const parts = [`<${tag}>${escape(section.title)}${time ? ` <span class="time">${time}</span>` : ''}</${tag}>`];
        let items: string[] = [];
        const flush = () => {
          if (items.length) parts.push(`<ul class="checks">${items.join('')}</ul>`);
          items = [];
        };
        for (const block of section.blocks) {
          if (block.kind === 'item') {
            items.push(`<li>${escape(block.text)}</li>`);
            continue;
          }
          flush();
          if (block.kind === 'text') {
            parts.push(`<p>${escape(block.text)}</p>`);
            continue;
          }
          const image = await store.send(new GetObjectCommand({ Bucket: process.env.S3_BUCKET, Key: block.shot.storageKey }), {
            abortSignal: AbortSignal.timeout(15000),
          });
          const bytes = await image.Body?.transformToByteArray();
          if (!bytes?.length) throw new Error('Could not read meeting screenshot');
          parts.push(`<figure><img alt="" src="data:image/jpeg;base64,${Buffer.from(bytes).toString('base64')}"><figcaption>${escape(screenLabel(doc.language, block.seconds))}</figcaption></figure>`);
        }
        flush();
        if (section.decisions?.length) parts.push(`<p class="outcome">${escape(words.decided)}</p><ul>${section.decisions.map(text => `<li>${escape(text)}</li>`).join('')}</ul>`);
        if (section.todos?.length) parts.push(`<p class="outcome">${escape(words.todo)}</p><ul class="checks">${section.todos.map(text => `<li>${escape(text)}</li>`).join('')}</ul>`);
        content.push(`<section>${parts.join('')}</section>`);
      }
    }
    const kind = documentKind(doc);
    const lead = `${kind ? `<p class="kind">${escape(kind)}</p>` : ''}${doc.description.trim() ? `<p class="lead">${escape(doc.description.trim())}</p>` : ''}`;
    const actions = doc.actions?.length ? `<section><h2>${escape(words.todo)} · ${doc.actions.length}</h2><ul class="checks">${doc.actions.map(action =>
      `<li>${escape(action.text)}${actionDetails(action) ? ` <span class="outcome">${escape(actionDetails(action))}</span>` : ''}</li>`).join('')}</ul></section>` : '';
    const review = doc.reviewTerms.length ? `<section><h2>${escape(words.review)}</h2><ul>${doc.reviewTerms.map(term => `<li>${escape(term)}</li>`).join('')}</ul></section>` : '';
    const html = `<!doctype html><html lang="${escape(doc.language)}"><meta charset="utf-8">
      <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">
      <title>${escape(doc.title)}</title><style>
      @page { margin: 18mm }
      body { color: #182230; font: 11pt/1.55 "Segoe UI", "Microsoft YaHei", "Noto Sans CJK SC", system-ui, sans-serif; overflow-wrap: anywhere }
      h1 { font-size: 24pt; line-height: 1.2; margin: 0 0 4mm; padding-bottom: 4mm; border-bottom: 1pt solid #ccd4df }
      h2 { font-size: 15pt; line-height: 1.3; margin: 6mm 0 2mm }
      h3 { font-size: 12pt; line-height: 1.3; margin: 0 0 2mm }
      h1, h2, h3 { break-after: avoid }
      .time { color: #667085; font-size: 9pt; font-weight: 400; margin-left: 2mm }
      .kind { color: #475467; font-size: 10pt; margin: 0 0 2mm }
      .lead { color: #344054; margin: 0 0 6mm }
      .empty { color: #667085; font-style: italic }
      .outcome { color: #475467; font-size: 9.5pt; font-weight: 700; margin: 0 0 1mm; break-after: avoid }
      section { margin-bottom: 5mm }
      p { white-space: pre-wrap; margin: 0 0 3mm; orphans: 3; widows: 3 }
      ul { margin: 0 0 3mm; padding-left: 6mm }
      ul.checks { list-style: none; padding-left: 0 }
      ul.checks li::before { content: "\\2610"; margin-right: 2mm }
      /* Full size: the width of the page, and never taller than one page. */
      figure { break-inside: avoid; margin: 3mm 0 5mm }
      img { display: block; width: 100%; height: auto; max-height: 235mm; object-fit: contain; border: 0.5pt solid #d0d5dd }
      figcaption { color: #475467; font-size: 9pt; margin-top: 1.5mm }
      </style><body><h1>${escape(doc.title)}</h1>${lead}${content.join('')}${actions}${review}</body></html>`;
    const input = join(directory, 'write.html');
    const output = join(directory, 'write.pdf');
    await writeFile(input, html, { mode: 0o600 });
    await execute(executable, [
      '--headless', '--disable-gpu', '--disable-background-networking', '--no-first-run',
      `--user-data-dir=${join(directory, 'profile')}`, '--no-pdf-header-footer',
      `--print-to-pdf=${output}`, pathToFileURL(input).href,
    ], { timeout: 60000, windowsHide: true });
    const bytes = await readFile(output);
    if (bytes.subarray(0, 5).toString() !== '%PDF-') throw new Error('Invalid PDF output');
    return bytes;
  } finally {
    store.destroy();
    await rm(directory, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }).catch(() => undefined);
  }
}
