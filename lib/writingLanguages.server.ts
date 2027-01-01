import { randomUUID } from 'node:crypto';
import { queueLipSync, stopLipSync } from './lipSync.server';
import { after } from 'next/server';
import type { Prisma, Recording, RecordingWriting } from '@prisma/client';
import { withoutAvatars, type WritingAvatar } from './avatarMoments';
import { prisma } from './db';
import { checkAiSummaryQuota } from './billing/limits';
import { generateReplayWriting, loadWritingTranscript, writingState } from './replayWriting.server';
import {
  isWritingLanguage,
  writingDurationMetadata,
  type WritingLanguage,
  type WritingVoice,
} from './replayWriting';
import { needsTranslation } from './localizedReplay';
import { editionLanguage, writingFamily } from './writingEditions';

const sameJson = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export async function editLanguages(
  recording: Recording,
  memberId: number,
  row: RecordingWriting,
  details: { name: string; description: string },
  voice: WritingVoice,
  requested: unknown,
  portraitRef?: string | null,
  portraitOwner?: number | null,
  rebuildTranslation = false,
  avatars?: WritingAvatar[],
  animatePresenter?: boolean,
) {
  if (
    !Array.isArray(requested) ||
    !requested.length ||
    requested.length > 4 ||
    requested.some((l) => !isWritingLanguage(l) || l === 'auto') ||
    new Set(requested).size !== requested.length
  )
    return new Response(null, { status: 400 });
  const languages: WritingLanguage[] = requested;
  const source = writingState(row);
  if (!source?.presentation) return new Response(null, { status: 409 });
  const portrait = portraitRef === undefined ? source.portraitRef : portraitRef;
  const owner = portraitRef === undefined ? source.portraitOwner : portraitOwner ?? undefined;
  // Choosing other people drops the old plan, so AI picks the moments again.
  const people = avatars ?? source.avatars;
  const peopleChanged = avatars !== undefined && !sameJson(avatars, source.avatars ?? []);
  const chosenAvatar = (content: object) => ({ ...(peopleChanged ? withoutAvatars(content) : content),
    ...(peopleChanged && avatars?.length ? { avatars } : {}),
    ...(portraitRef !== undefined ? { portraitRef, portraitOwner: owner ?? null } : {}) });
  const presentation = source.presentation;
  const recordingId = recording.id;
  const editionOf = source.editionOf ?? row.id;
  const read = async () =>
    prisma.recordingWriting.findMany({
      where: {
        recordingId,
        minutes: { gt: 0 },
        status: { in: ['READY', 'LANGUAGE_OFF', 'GENERATING', 'FAILED'] },
      },
      orderBy: [{ startedAt: 'desc' }, { id: 'desc' }],
    });
  function family(rows: RecordingWriting[]) {
    return rows.flatMap((r) => {
      const item = writingState(r.status === 'LANGUAGE_OFF' ? { ...r, status: 'READY' } : r);
      return item && writingFamily(item) === writingFamily(source!)
        ? [{ row: r, item, lang: editionLanguage(item) }]
        : [];
    });
  }
  const prior = family(await read());
  if (prior.some((x) => x.item.status === 'GENERATING')) return new Response(null, { status: 409 });
  const refresh = rebuildTranslation && source.editionOf ? editionLanguage(source) : null;
  const usable = prior.filter(({item, lang}) =>
    !item.editionOf || (!refresh || lang !== refresh) && (!item.presentation || !needsTranslation(item.presentation)));
  const original = prior.find(x => x.row.id === editionOf)?.item.presentation ?? presentation;
  const chosen = languages.map(
    (lang) =>
      usable.find((x) => x.lang === lang && x.row.status === 'READY') ??
      usable.find((x) => x.lang === lang && x.row.status === 'LANGUAGE_OFF' && x.item.presentation),
  );
  const enabled = chosen.flatMap((x) => (x ? [x.row.id] : []));
  const disabled = prior
    .filter((x) => x.row.status === 'READY' && !enabled.includes(x.row.id))
    .map((x) => x.row.id);
  const jobs = languages.flatMap((language, i) =>
    chosen[i] ? [] : [{ language, id: randomUUID(), startedAt: new Date() }],
  );
  const lines = jobs.length ? await loadWritingTranscript(recording, memberId) : [];
  if (jobs.length) {
    if (!lines.length) return new Response(null, { status: 409 });
    const quota = await checkAiSummaryQuota(memberId);
    if (quota) return quota;
  }
  const snapshot = (items: typeof prior) =>
    JSON.stringify(items.map((x) => [x.row.id, x.row.status, x.row.startedAt]));
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM Recording WHERE id = ${recordingId} FOR UPDATE`;
    const now = await tx.recordingWriting.findMany({
      where: {
        recordingId,
        minutes: { gt: 0 },
        status: { in: ['READY', 'LANGUAGE_OFF', 'GENERATING', 'FAILED'] },
      },
      orderBy: [{ startedAt: 'desc' }, { id: 'desc' }],
    });
    if (snapshot(family(now)) !== snapshot(prior)) throw Error('Language selection changed');
    const changed = await tx.recordingWriting.updateMany({
      where: { recordingId, id: row.id, status: 'READY', content: { equals: row.content! } },
      data: { ...details, voice, content: { ...chosenAvatar(row.content as object), title: details.name,
        ...(animatePresenter !== undefined ? { lipSyncOff: !animatePresenter } : {}) } as Prisma.InputJsonObject },
    });
    if (!changed.count) throw Error('AI Write changed');
    if (portraitRef !== undefined || peopleChanged) {
      for (const { row: sibling } of prior) {
        if (sibling.id === row.id || !enabled.includes(sibling.id)) continue;
        const own = writingState({ ...sibling, status: 'READY' });
        if ((portraitRef === undefined || (own?.portraitRef ?? null) === portraitRef)
          && (!peopleChanged || sameJson(own?.avatars ?? [], avatars ?? []))) continue;
        const updated = await tx.recordingWriting.updateMany({
          where: { recordingId, id: sibling.id, content: { equals: sibling.content! } },
          data: { content: chosenAvatar(sibling.content as object) as Prisma.InputJsonObject },
        });
        if (!updated.count) throw Error('AI Write changed');
      }
    }
    const setStatus = (ids: string[], status: string) =>
      tx.recordingWriting.updateMany({
        where: { recordingId, id: { in: ids } },
        data: { status },
      });
    if (enabled.length) {
      await setStatus(enabled, 'READY');
      await setStatus(disabled.filter(id => !prior.some(x => x.row.id === id && jobs.some(j => j.language === x.lang))), 'LANGUAGE_OFF');
    }
    const retries = prior
      .filter((x) => x.item.status === 'FAILED' && jobs.some((j) => j.language === x.lang))
      .map((x) => x.row.id);
    if (retries.length) await setStatus(retries, 'SUPERSEDED');
    for (const { language, id, startedAt } of jobs)
      await tx.recordingWriting.create({
        data: {
          recordingId,
          id,
          startedAt,
          ...details,
          voice,
          minutes: Math.ceil(source.minutes),
          status: 'GENERATING',
          content: {
            editionOf,
            ...(portrait ? { portraitRef: portrait, ...(owner ? { portraitOwner: owner } : {}) } : {}),
            ...(people?.length ? { avatars: people } : {}),
            languagePreference: language,
            ...writingDurationMetadata(source.minutes),
            ...(source.type ? { writingType: source.type } : {}),
            ...(source.product ? { writingProduct: source.product } : {}),
          },
        },
      });
  });
  if (portrait || source.portraitRef || people?.length || source.avatars?.length) {
    for (const id of disabled) stopLipSync(recordingId, id);
    const active = enabled.filter(id => id !== row.id || (animatePresenter ?? !source.lipSyncOff));
    if (portrait || people?.length) {
      if (active.length) after(() => Promise.all(active.map(id => queueLipSync(recordingId, id))).then(() => undefined));
      if (active.length !== enabled.length) stopLipSync(recordingId, row.id);
    } else for (const id of enabled) stopLipSync(recordingId, id);
  }
  if (jobs.length)
    after(async () => {
      await Promise.all(
        jobs.map(({ id, language, startedAt }) =>
          generateReplayWriting(
            recording,
            { id, ...details, voice, minutes: source.minutes },
            startedAt,
            memberId,
            lines,
            {
              editionOf,
              portraitRef: portrait ?? undefined,
              portraitOwner: owner,
              avatars: people,
              disableAfterSuccess: enabled.length ? prior.filter(x => x.lang === language && disabled.includes(x.row.id)).map(x => x.row.id) : disabled,
              auto: false,
              fromPrompt: false,
              language,
              type: source.type,
              product: source.product,
              suggestedTopic: source.suggestedTopic,
              edit: {
                presentation: original,
                description: details.description,
                originalPrompt: source.prompt,
              },
            },
          ),
        ),
      );
    });
  return {
    selectedId: enabled.includes(row.id) || !enabled.length ? row.id : enabled[0],
    pending: !!jobs.length,
  };
}
