'use client';

import { displayTopic, sentenceCase } from './replayTypography';

import { Bug, CalendarDays, ChartColumn, Cloud, Code2, Database, FileText, Globe, KeyRound,
  Link2, ListChecks, MessageSquare, MonitorPlay, Paperclip, Play, Rocket, Server, Settings,
  ShieldCheck, Users, type LucideIcon } from 'lucide-react';
import type { CSSProperties } from 'react';
import { presentationLabel, useI18n } from './i18n';
import { clock } from './writingDocument';
import type { TopicPage } from './topicPage';
import type { TopicLook } from './playMotionSettings';
import s from '@/styles/TopicIllustration.module.css';

const subjects: [RegExp, LucideIcon][] = [
  [/病毒|白名单|安全|防护|security|allowlist|malware|virus|firewall/i, ShieldCheck],
  [/登录|认证|账号|login|sign.in|authentication/i, KeyRound],
  [/附件|attachment/i, Paperclip],
  [/故障|问题|缺陷|报错|修复|bug|error|fix|issue/i, Bug],
  [/数据库|存储|备份|database|storage|backup|\brds\b/i, Database],
  [/域名|站点|证书|domain|site|dns|certificate/i, Globe],
  [/云|cloud/i, Cloud],
  [/服务器|机器|server|nginx/i, Server],
  [/接口|连接|集成|api|integration|connection/i, Link2],
  [/录制|回放|视频|record|playback|video/i, MonitorPlay],
  [/部署|发布|上线|deploy|release|launch/i, Rocket],
  [/测试|验证|检查|test|verify|check/i, ListChecks],
  [/开发|代码|code|develop/i, Code2],
  [/日程|时间|安排|计划|schedule|\bdate\b|plan/i, CalendarDays],
  [/配置|设置|调整|菜单|config|settings|menu/i, Settings],
  [/文档|模板|总结|document|template|summary/i, FileText],
  [/团队|客户|培训|team|customer|training/i, Users],
  [/数据|报告|销量|增长|revenue|report|analysis/i, ChartColumn],
];

function symbolFor(text: string, fallback: LucideIcon) {
  return subjects.find(([pattern]) => pattern.test(text))?.[1] ?? fallback;
}

const pad = (n: number) => String(n).padStart(2, '0');
const rollable = (value: string) => /^\d{1,5}$/.test(value) ? Number(value) : undefined;

/** A topic page told from the section's own data, in one of four layouts (lib/topicPage.ts)
 * and one of five looks. Every word on it comes from the write: the narration, its decisions,
 * or a transcript line quoted as said. The playback clock controls emphasis, even after seeking. */
export function TopicIllustration({ page: source, language, active, stage, enter, look = 'business' }: {
  page: TopicPage; language: string; active?: number; stage?: boolean;
  /** Set on the replay stage when playback reaches this topic: the page builds itself up once. */
  enter?: '';
  look?: TopicLook;
}) {
  const page = displayTopic(source, language);
  const label = (key: string) => presentationLabel(language, key);
  const Main = symbolFor(page.title, symbolFor(page.points.join(' '), MessageSquare));
  const theme = [Cloud, Database, Server, Globe, Link2].includes(Main) ? 'teal'
    : [Bug, Paperclip, KeyRound, ShieldCheck].includes(Main) ? 'amber' : 'violet';
  const { layout, figure, contrast, quote, decision } = page;
  const headline = layout === 'quote' ? decision ?? page.title : undefined;
  const said = layout === 'figure' && figure ? [figure.value + figure.unit, figure.label]
    : layout === 'contrast' && contrast ? [label('replay.topic.before'), contrast.before, label('replay.topic.after'), contrast.after]
    : layout === 'quote' ? [decision ? label('replay.topic.decision') + ' ' + decision : '', quote ? quote.speaker + ': ' + quote.text : '']
    : page.points;
  const roll = figure && rollable(figure.value);
  const editorial = look === 'editorial';
  // Editorial has two extra arrangements: the whole topic in tiles, and points along a route.
  const bento = editorial && layout === 'quote' && !!decision && !!quote && !!page.todo;
  const route = editorial && layout === 'list' && !!page.times && page.points.length >= 2;
  // Business deals half its point lists as a stack of cards (board 20 D): one card a point, the one
  // being read in front, the read one tucked behind. Which half follows the title, so it stays put.
  const stack = look === 'business' && layout === 'list' && page.points.length >= 2 && page.points.length <= 5
    && Array.from(page.title).reduce((sum, char) => sum + char.codePointAt(0)!, 0) % 2 === 1;
  const now = Math.max(0, Math.min(active ?? 0, page.points.length - 1));
  const activeText = page.points[now] ?? page.title;
  const activeSize = language === 'en' ? Math.min(8, Math.max(3.9, 28 / Math.sqrt(activeText.length))) : undefined;
  const stops = page.points.length === 2 ? [0, 2] : [0, 1, 2];
  const dots = roll && roll <= 100 ? roll : 0;
  return <span role="img" lang={language} className={stage ? s.stage : s.picture} data-look={look} data-layout={layout}
    data-arrange={bento ? 'bento' : route ? 'route' : stack ? 'stack' : undefined}
    data-theme={theme} data-enter={enter}
    aria-label={[label('replay.write.topicImage'), page.title, ...said].filter(Boolean).join(' · ')}>
    <span className={s.backdrop} aria-hidden="true" />
    {layout === 'contrast' && <span className={s.reveal} aria-hidden="true" />}
    <span className={s.sheet}>
      {(layout !== 'quote' || decision) && <span className={s.head}>
        <span className={s.topic} data-wrap={language === 'en' && page.title.length > 34 || undefined}>{page.title}</span>
      </span>}
      {layout === 'figure' && figure && <span className={s.figure}>
        <span className={s.dial}>
          <svg className={s.ring} viewBox="0 0 120 120" aria-hidden="true">
            <circle className={s.track} cx="60" cy="60" r="52" pathLength={1} />
            <circle className={s.arc} cx="60" cy="60" r="52" pathLength={1} />
          </svg>
          <span className={s.amount}>
            <b className={s.value} data-roll={roll ? '' : undefined} style={roll ? { '--to': roll } as CSSProperties : undefined}>
              <span>{figure.value}</span>
            </b>
            <span className={s.unit}>{figure.unit}</span>
          </span>
        </span>
        <span className={s.figureLabel}>{figure.label}</span>
        {dots > 0 && <span className={s.dots} aria-hidden="true">
          {Array.from({ length: dots }, (_, i) => <i key={i} style={{ '--i': i } as CSSProperties} />)}
        </span>}
      </span>}
      {bento && <span className={s.bento}>
        <span className={s.tile} data-tile="decision"><span className={s.decisionTag}>{label('replay.topic.decision')}</span>
          <span className={s.tileMain}>{decision}</span></span>
        <span className={s.tile} data-tile="quote"><span className={s.quoteText}>{quote!.text}</span>
          <span className={s.who}>{quote!.speaker} · {clock(quote!.sec)}</span></span>
        {page.points[0] && <span className={s.tile} data-tile="point"><span className={s.tileMain}>{page.points[0]}</span></span>}
        <span className={s.tile} data-tile="todo"><span className={s.tag}>{label('replay.topic.todo')}</span>
          <span className={s.tileMain}>{page.todo}</span></span>
      </span>}
      {layout === 'quote' && !bento && <span className={s.quoteBody}>
        {editorial && <span className={s.spine} aria-hidden="true" data-long={page.title.length > 8 || undefined}>{page.title}</span>}
        {decision && <span className={s.decisionTag}>{label('replay.topic.decision')}</span>}
        <span className={s.headline}>{headline}</span>
        <span className={s.rule} />
        {quote && <span className={s.quote}>
          <span className={s.quoteText}>{quote.text}</span>
          <span className={s.who}>{quote.speaker} · {clock(quote.sec)}</span>
        </span>}
      </span>}
      {layout === 'contrast' && contrast && <span className={s.contrast}>
        <span className={s.before}>
          {editorial && <span className={s.watermark} aria-hidden="true">{label('replay.topic.before')}</span>}
          <span className={s.tag}>{label('replay.topic.before')}</span>
          <span className={s.cText}>{contrast.before}
            <svg className={s.strike} viewBox="0 0 100 10" preserveAspectRatio="none" aria-hidden="true">
              <path d="M2 7 C30 2 62 9 98 3" pathLength={1} />
            </svg>
          </span>
        </span>
        <svg className={s.arrow} viewBox="0 0 48 24" aria-hidden="true">
          <path d="M3 12 H43 M35 4 L44 12 L35 20" pathLength={1} />
        </svg>
        <span className={s.after}>
          {editorial && <span className={s.watermark} aria-hidden="true">{label('replay.topic.after')}</span>}
          <span className={s.tag}>{label('replay.topic.after')}</span>
          <span className={s.cText}>{contrast.after}</span>
        </span>
      </span>}
      {route && <span className={s.route}>
        <svg className={s.road} viewBox="0 0 640 260" preserveAspectRatio="none" aria-hidden="true">
          <path d="M20 220 C120 220 110 150 150 150 S300 210 330 190 S480 70 520 70 S600 50 620 40" pathLength={1} />
          <path className={s.roadDash} d="M20 220 C120 220 110 150 150 150 S300 210 330 190 S480 70 520 70 S600 50 620 40" pathLength={1} />
        </svg>
        {page.points.slice(0, 3).map((point, i) => (
          <span key={point} className={s.stop} data-at={stops[i]} style={{ '--i': i } as CSSProperties}
            data-state={active === undefined ? undefined : i < now ? 'done' : i === now ? 'now' : 'next'}>
            <i aria-hidden="true" />
            <span className={s.itemText}>{point}</span>
            {page.times![i] && <small>{page.times![i]}</small>}
          </span>
        ))}
        <span className={s.traveller} data-at={stops[Math.min(now, 2)]} aria-hidden="true" />
      </span>}
      {layout === 'list' && editorial && !route && <span className={s.kinetic}>
        <span className={s.marquee} aria-hidden="true"><span>{page.points.join(' · ')} · </span><span>{page.points.join(' · ')} · </span></span>
        <span className={s.nowLabel}>{pad(now + 1)} / {pad(page.points.length || 1)}</span>
        <span key={now} className={s.nowText} style={activeSize ? {
          fontSize: `calc(var(--u) * ${activeSize})`, WebkitLineClamp: 3, overflowWrap: 'anywhere',
        } : undefined}>{activeText}</span>
      </span>}
      {stack && <span className={s.stackCount}>{pad(now + 1)} / {pad(page.points.length)}</span>}
      {layout === 'list' && !route && <span className={s.list} data-single={page.points.length < 2 || undefined}
        style={{ '--count': Math.max(1, page.points.length) } as CSSProperties}>
        {(page.points.length ? page.points : [page.title]).map((point, i) => (
          <span key={point} className={s.item} style={{ '--i': i, '--rank': active === undefined ? i : i - active } as CSSProperties}
            data-state={active === undefined ? undefined : i < active ? 'done' : i === active ? 'now' : 'next'}
            data-card={stack ? (i === now ? 'front' : i === now - 1 ? 'behind' : i === now + 1 ? 'next' : 'away') : undefined}>
            <span className={s.mark} aria-hidden="true" />
            {stack && <b className={s.cardNo}>{pad(i + 1)}</b>}
            <span className={s.itemText}>{point}</span>
          </span>
        ))}
      </span>}
    </span>
  </span>;
}

export function TopicPreview({ page, language, onPlay, onNavigate, onSeek, active, full, look }: {
  page?: TopicPage; language: string; active?: number; full?: boolean; look?: TopicLook;
  onPlay?: () => void; onNavigate?: () => void; onSeek?: (seconds: number) => void;
}) {
  const { t } = useI18n();
  if (!page) return null;
  const image = <TopicIllustration page={page} language={language} active={active} look={look}/>;
  return <>
    {page.pages.map(({ page: n, sec, phrase }) => {
      const title = 'LiveDoc · ' + n + (phrase ? ' · ' + sentenceCase(phrase, language) : '') + ' · ' + clock(sec);
      return onSeek ? <button key={sec} type="button" className={s.pageLink} onClick={() => onSeek(sec)}
        title={t('replay.present.jump', { time: clock(sec) })}><FileText size={15} />{title}</button>
        : <span key={sec} className={s.pageLink}><FileText size={15}/>{title}</span>;
    })}
    <div className={s.alternative} data-full={full || undefined}>
      {onNavigate || onPlay ? <button type="button" className={s.preview} onClick={onNavigate ?? onPlay}
        title={t(onNavigate ? 'replay.jumpHere' : 'replay.write.playSection')}>{image}{!onNavigate && <Play aria-hidden="true" className={s.play} />}</button> : image}
    </div>
  </>;
}
