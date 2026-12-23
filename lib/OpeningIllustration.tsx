import { useId } from 'react';
import { Video, CalendarDays, PenLine, Code2, ListChecks, ChartColumn, Users, Database, ShieldCheck,
  MessagesSquare, Rocket, Palette, CreditCard, Smartphone, Settings, Search } from 'lucide-react';
import { inferSubjects, subjects, type Subject } from './openingFrame';
import type { MeetingPresentation } from './meetingPresentation';

const art = { recording:Video, calendar:CalendarDays, writing:PenLine, code:Code2, testing:ListChecks,
  analytics:ChartColumn, people:Users, storage:Database, security:ShieldCheck, message:MessagesSquare,
  launch:Rocket, design:Palette, payment:CreditCard, mobile:Smartphone, settings:Settings, search:Search };

// A wordless vector composition. The writer chooses the three objects, never markup or URLs.
export function OpeningIllustration({ presentation:p }: {presentation: MeetingPresentation}) {
  const id = useId().replace(/:/g,'');
  const first = p.slides[0];
  const scene: Subject[] = [...(p.openingFrame?.illustration ?? []), ...inferSubjects(first.title+' '+first.narration),
    'people','message','writing'];
  const [Main, Left, Right] = [...new Set(scene.filter(v=>subjects.includes(v)))].map(v=>art[v]);
  return <svg viewBox="0 0 960 540" role="img" aria-label={first.title} style={{position:'absolute',inset:0,width:'100%',height:'100%'}}>
    <defs>
      <radialGradient id={id+'sky'} cx=".45" cy=".35" r=".8"><stop stopColor="#434398"/><stop offset="1" stopColor="#11142e"/></radialGradient>
      <linearGradient id={id+'tile'} x2=".8" y2="1"><stop stopColor="#b49bff"/><stop offset="1" stopColor="#5f50d9"/></linearGradient>
      <pattern id={id+'dots'} width="26" height="26" patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r="1.1" fill="#c9d4ff" opacity=".2"/></pattern>
    </defs>
    <rect width="960" height="540" fill={'url(#'+id+'sky)'}/>
    <rect width="960" height="540" fill={'url(#'+id+'dots)'}/>
    <g transform="translate(480 248) rotate(-12)" stroke="#c5ceff" fill="none">
      <ellipse rx="328" ry="120" opacity=".4"/><ellipse rx="379" ry="158" opacity=".18"/>
      <circle cx="-246" cy="-80" r="6" fill="#ffd59c"/><circle cx="250" cy="78" r="7" fill="#7ef1da"/>
    </g>
    <g transform="translate(365 122) rotate(-6 115 115)">
      <rect y="15" width="230" height="230" rx="62" fill="#393480"/>
      <rect width="230" height="230" rx="62" fill={'url(#'+id+'tile)'} stroke="#c0b9ff" strokeWidth="2"/>
      <Main x="47" y="47" width="136" height="136" stroke="white" strokeWidth="1.5"/>
    </g>
    <g transform="translate(166 236) rotate(9 61 61)"><rect width="122" height="122" rx="35" fill="#96eddd"/>
      <Left x="26" y="26" width="70" height="70" stroke="#174655" strokeWidth="1.6"/></g>
    <g transform="translate(670 111) rotate(12 60 60)"><rect width="120" height="120" rx="35" fill="#ffda9e"/>
      <Right x="25" y="25" width="70" height="70" stroke="#693f40" strokeWidth="1.6"/></g>
  </svg>;
}
