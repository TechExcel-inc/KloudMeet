import { useState } from 'react';
import type { MeetingPresentation } from './meetingPresentation';
import type { PlayAvatar } from './avatarMoments';
import type { PlayMoment } from './ReplayAvatar';
import { replayCoverText } from './replayWriting';
import { OpeningIllustration } from './OpeningIllustration';
import s from '@/styles/Replay.module.css';

// Use only portraits already authorized for this playback. Two presenters may
// share one company avatar. In that case keep both names and show it once.
export function closingCredits(slides: MeetingPresentation['slides'], moments: PlayMoment[] = [],
  pictures: Record<string, PlayAvatar> = {}) {
  const closing = moments.filter(m => slides[m.index]?.avatarSegment === 'closing');
  const entries = closing.length ? closing : moments;
  const credits = new Map<string, { url: string; names: string[] }>();
  for (const { index, ref } of entries) {
    const slide = slides[index];
    const url = pictures[ref]?.url;
    if (!url || !slide) continue;
    if (!credits.has(ref) && credits.size >= 2) continue;
    const credit = credits.get(ref) ?? { url, names: [] as string[] };
    const name = slide.attribution?.name || slide.speaker;
    if (name && !credit.names.includes(name) && credit.names.length < 2) credit.names.push(name);
    credits.set(ref, credit);
  }
  return [...credits.values()];
}

export function ClosingPoster({ presentation, title, brand, credits }: {
  presentation: MeetingPresentation; title: string; brand: string; credits: ReturnType<typeof closingCredits>;
}) {
  const [failed, setFailed] = useState<string[]>([]);
  const photos = credits.filter(item => !failed.includes(item.url));
  const slides = presentation.slides;
  const last = slides[slides.length - 1];
  const line = last?.avatarSegment === 'closing' ? last.narration : '';
  const cover = replayCoverText(title, slides.find(slide => !slide.avatarSegment)?.title ?? '');
  return <div className={s.openingPoster + ' ' + s.closingPoster}>
    <div className={s.posterText} data-size={cover.size}>
      <small>{brand}</small>
      <strong>{cover.headline}</strong>
      {line && line !== cover.headline && <span>{line}</span>}
    </div>
    {photos.length ? <div className={s.closingPeople}>
      {photos.map(({url, names}) => <figure key={url}>
        <img src={url} alt="" onError={() => setFailed(previous => [...previous, url])} />
        {names.length > 0 && <figcaption>{names.join(' · ')}</figcaption>}
      </figure>)}
    </div> : <div className={s.posterArt} aria-hidden="true">
      <OpeningIllustration presentation={presentation} onFailed={() => {}} />
    </div>}
  </div>;
}
