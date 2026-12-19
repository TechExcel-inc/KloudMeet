'use client';

import React from 'react';
import { RoomEvent, type Participant, type Room } from 'livekit-client';
import { ANNOTATION_TOPIC, AnnotationModel, parseAnnotationMsg } from '@/lib/annotationModel';
import { INK_BATCH_MAX, INK_EVENT, INK_SEND_MS, thinPoints, type InkStroke } from '@/lib/shareInk';

const decoder = new TextDecoder();

/** What the drawing layer sends with INK_EVENT when the local presenter finishes a stroke. */
export type InkEventDetail = { color: string; width: number; pts: number[] };

/**
 * useShareInk — AI Notes Only: keep the pen strokes drawn on this computer's shared screen
 *
 * Runs on the sharer's computer only (same switch as useShareShots). Strokes from others arrive on
 * the annotation data channel; the sharer's own come from the drawing layer as a window event.
 * Finished strokes are sent every few seconds with how long ago each was finished. A failed send
 * keeps them for the next try; a refused one (no AI Notes recording) drops them.
 */
export function useShareInk(room: Room, enabled: boolean, token: string, roomName: string): void {
  React.useEffect(() => {
    if (!enabled || !token || !roomName) return;
    const model = new AnnotationModel();
    let pending: Array<InkStroke & { at: number }> = [];
    let sending = false;

    const keep = (stroke: InkStroke) => {
      if (stroke.p.length < 2) return;
      pending.push({ ...stroke, p: thinPoints(stroke.p), at: Date.now() });
      if (pending.length > INK_BATCH_MAX * 2) pending = pending.slice(-INK_BATCH_MAX * 2);
    };

    const onData = (
      payload: Uint8Array,
      participant?: Participant,
      _kind?: unknown,
      topic?: string,
    ) => {
      if (topic !== ANNOTATION_TOPIC || !participant) return;
      let raw: unknown;
      try {
        raw = JSON.parse(decoder.decode(payload));
      } catch {
        return;
      }
      const msg = parseAnnotationMsg(raw);
      if (msg?.t === 'clear') model.clear();
      if (msg?.t !== 'seg') return;
      model.applySeg(participant.identity, msg);
      if (!msg.e) return;
      const stroke = model
        .list()
        .find((item) => item.from === participant.identity && item.id === msg.id);
      if (stroke && stroke.base === 0) keep({ author: participant.name, c: stroke.color, w: stroke.width, p: stroke.pts });
      // The model only serves to join batches into strokes; start over now and then.
      if (model.size > 400) model.clear();
    };

    const onLocal = (event: Event) => {
      const detail = (event as CustomEvent<InkEventDetail>).detail;
      if (detail && typeof detail.color === 'string')
        keep({ author: room.localParticipant.name, c: detail.color, w: detail.width, p: detail.pts });
    };

    const send = async (keepalive = false) => {
      if (sending || !pending.length) return;
      sending = true;
      const batch = pending.slice(0, INK_BATCH_MAX);
      const now = Date.now();
      try {
        const res = await fetch(`/api/meetings/${encodeURIComponent(roomName)}/ink`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            strokes: batch.map(({ at, ...stroke }) => ({ ...stroke, ago: Math.max(0, now - at) })),
          }),
          keepalive,
        }).catch(() => null);
        // Network or server trouble: try the same strokes again. Refused: let them go.
        if (res && res.status < 500) pending = pending.filter((stroke) => !batch.includes(stroke));
      } finally {
        sending = false;
      }
    };

    room.on(RoomEvent.DataReceived, onData);
    window.addEventListener(INK_EVENT, onLocal);
    const timer = window.setInterval(() => void send(), INK_SEND_MS);
    return () => {
      room.off(RoomEvent.DataReceived, onData);
      window.removeEventListener(INK_EVENT, onLocal);
      window.clearInterval(timer);
      void send(true);
    };
  }, [room, enabled, token, roomName]);
}
