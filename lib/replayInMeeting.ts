'use client';

import { useEffect, useState } from 'react';

/**
 * A replay opened inside a meeting tab (in a frame, such as LiveDoc's) tells the meeting page,
 * so the meeting's own prompts step aside instead of covering the replay's AI Write panel (board 1, A4).
 */
const MESSAGE = 'km-replay-open';

/** On the replay page: say it is open while it is, when it runs inside another page. */
export function useAnnounceReplayInMeeting() {
  useEffect(() => {
    if (typeof window === 'undefined' || window.top === window) return;
    const say = (open: boolean) => {
      try {
        window.top?.postMessage({ type: MESSAGE, open }, window.location.origin);
      } catch {
        /* A meeting on another site does not listen. */
      }
    };
    say(true);
    const closed = () => say(false);
    window.addEventListener('pagehide', closed);
    return () => {
      window.removeEventListener('pagehide', closed);
      closed();
    };
  }, []);
}

/** On the meeting page: whether a replay is open somewhere inside it. */
export function useReplayOpenInMeeting() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const frames = new Set<MessageEventSource>();
    const listen = (event: MessageEvent) => {
      if (event.origin !== window.location.origin || !event.source) return;
      const data = event.data as { type?: unknown; open?: unknown } | null;
      if (!data || data.type !== MESSAGE || typeof data.open !== 'boolean') return;
      if (data.open) frames.add(event.source);
      else frames.delete(event.source);
      setOpen(frames.size > 0);
    };
    window.addEventListener('message', listen);
    return () => window.removeEventListener('message', listen);
  }, []);
  return open;
}
