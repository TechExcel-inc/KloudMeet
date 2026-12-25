import s from '@/styles/Replay.module.css';

export function VoiceScene({ title, speaker }: { title: string; speaker?: string }) {
  return (
    <div className={s.voiceScene}>
      <svg viewBox="0 0 400 64" aria-hidden="true">
        {Array.from({ length: 80 }, (_, i) => {
          const h =
            3 +
            52 *
              Math.sin((Math.PI * i) / 80) ** 2 *
              Math.abs(Math.cos(i * 0.24) * Math.sin(i * 1.32));
          return (
            <rect
              key={i}
              x={i * 5}
              y={32 - h / 2}
              width="3"
              height={h}
              rx="1.5"
              fill={i < 40 ? '#87eadb' : '#b5adff'}
            />
          );
        })}
      </svg>
      <strong>{title}</strong>
      {speaker && <span>{speaker}</span>}
    </div>
  );
}
