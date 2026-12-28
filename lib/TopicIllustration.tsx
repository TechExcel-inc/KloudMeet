'use client';

import { Bug, CalendarDays, ChartColumn, Cloud, Code2, Database, FileText, Globe, KeyRound,
  Link2, ListChecks, MessageSquare, MonitorPlay, Paperclip, Play, Rocket, Server, Settings,
  ShieldCheck, Users, type LucideIcon } from 'lucide-react';
import { presentationLabel, useI18n } from './i18n';
import { clock } from './writingDocument';
import type { TopicPage } from './topicPage';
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

/** A topic map, not a reconstruction of the shared screen. Labels come from
 * the spoken copy. The playback clock controls emphasis even after seeking. */
export function TopicIllustration({ page, language, active, stage, number, total }: {
  page: TopicPage; language: string; active?: number; stage?: boolean; number: number; total?: number;
}) {
  const label = presentationLabel(language, 'replay.write.topicImage');
  const Main = symbolFor(page.title, symbolFor(page.points.join(' '), MessageSquare));
  const count = page.points.length;
  const theme = [Cloud, Database, Server, Globe, Link2].includes(Main) ? 'teal'
    : [Bug, Paperclip, KeyRound, ShieldCheck].includes(Main) ? 'amber' : 'violet';
  return <span role="img" className={stage ? s.stage : s.picture} data-theme={theme}
    aria-label={[label, page.title, ...page.points].join(' · ')}>
    <span className={s.sheet}>
      <span className={s.heading}>
        <span className={s.meta}>{label} <span>{page.speaker}</span>
          <span>{String(number).padStart(2,'0')}{total ? ' / ' + String(total).padStart(2,'0') : ''}</span>
        </span>
        <span className={s.title}>{page.title}</span>
      </span>
      <span className={s.map} data-single={!count || undefined}>
        <svg className={s.hub} viewBox="0 0 200 180" aria-hidden="true">
          <ellipse cx="88" cy="144" rx="69" ry="15" fill="currentColor" opacity=".1"/>
          <circle cx="88" cy="90" r="75" stroke="currentColor" fill="none" opacity=".4" strokeDasharray="2 6"/>
          <circle cx="88" cy="90" r="61" fill="currentColor" opacity=".1"/>
          <rect x="38" y="44" width="100" height="100" rx="28" fill="currentColor" opacity=".2"/>
          <rect x="38" y="38" width="100" height="100" rx="28" fill="currentColor"/>
          <Main x="58" y="58" width="60" height="60" strokeWidth={1.65} color="#fff"/>
          <circle cx="25" cy="49" r="6" fill="#faac61"/>
          <circle cx="145" cy="139" r="5" fill="#21b7ac"/>
          {page.points.map((point, i) => {
            const y = 180 * (i + .5) / count;
            return <path key={point} d={`M138 88 C174 88 165 ${y} 200 ${y}`} fill="none" stroke="currentColor"
              strokeWidth={i === active ? 4 : 2} opacity={i === active ? 1 : .4}/>;
          })}
        </svg>
        {count > 0 && <span className={s.points}>
          {page.points.map((point, i) => {
            const Icon = symbolFor(point, [FileText, MessageSquare, ListChecks][i]);
            return <span key={point} className={s.point} data-lit={i === active || undefined}>
              <Icon aria-hidden="true" /><span>{point}</span>
            </span>;
          })}
        </span>}
      </span>
    </span>
  </span>;
}

export function TopicPreview({ page, language, index, onPlay, onSeek, active, full }: {
  page?: TopicPage; language: string; index: number; active?: number; full?: boolean;
  onPlay?: () => void; onSeek?: (seconds: number) => void;
}) {
  const { t } = useI18n();
  if (!page) return null;
  const image = <TopicIllustration page={page} language={language} number={index+1} active={active}/>;
  return <>
    {page.pages.map(({ page: n, sec, phrase }) => {
      const title = 'LiveDoc · ' + n + (phrase ? ' · ' + phrase : '') + ' · ' + clock(sec);
      return onSeek ? <button key={sec} type="button" className={s.pageLink} onClick={() => onSeek(sec)}
        title={t('replay.present.jump', { time: clock(sec) })}><FileText size={15} />{title}</button>
        : <span key={sec} className={s.pageLink}><FileText size={15}/>{title}</span>;
    })}
    <div className={s.alternative} data-full={full || undefined}>
      {onPlay ? <button type="button" className={s.preview} onClick={onPlay}
        title={t('replay.write.playSection')}>{image}<Play aria-hidden="true" className={s.play} /></button> : image}
    </div>
  </>;
}
