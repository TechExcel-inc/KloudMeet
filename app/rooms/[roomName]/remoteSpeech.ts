import {
  ConnectionState,
  RoomEvent,
  Track,
  VideoQuality,
  type RemoteTrack,
  type RemoteTrackPublication,
  type Room,
} from 'livekit-client';

const INTERVAL_MS = 2500;
const BUFFER_MS = 80;
const MAX_RECEIVERS = 6;

type Sample = RTCInboundRtpStreamStats;
const delta = (next?: number, prev?: number) =>
  next == null || prev == null ? 0 : Math.max(0, next - prev);

// RTP counters are cumulative. Avoid treating a new SSRC, a suspended tab, or DTX silence as loss.
function speechWindow(prev: Sample | undefined, next: Sample) {
  if (
    !prev ||
    next.ssrc !== prev.ssrc ||
    next.id !== prev.id ||
    next.timestamp <= prev.timestamp ||
    next.timestamp - prev.timestamp > INTERVAL_MS * 2 ||
    (next.packetsReceived ?? 0) < (prev.packetsReceived ?? 0)
  )
    return;
  const received = delta(next.packetsReceived, prev.packetsReceived);
  const lost = delta(next.packetsLost, prev.packetsLost);
  const packets = received + lost;
  if (packets < 20) return;
  // Silence normally advances neither counter. Only treat a completely missing
  // window as loss when the receiver explicitly counted the missing packets.
  if (!received && lost >= 20) {
    return { poor: true, severe: true, needsBuffer: false, bufferMs: undefined };
  }
  const samples = delta(next.totalSamplesReceived, prev.totalSamplesReceived);
  const concealed =
    delta(next.concealedSamples, prev.concealedSamples) -
    delta(next.silentConcealedSamples, prev.silentConcealedSamples);
  const gaps = samples > 0 && concealed / samples >= 0.02;
  const late = delta(next.packetsDiscarded, prev.packetsDiscarded) / packets >= 0.02;
  const jitter = next.jitter ?? 0;
  const emitted = delta(next.jitterBufferEmittedCount, prev.jitterBufferEmittedCount);
  const bufferMs =
    emitted && next.jitterBufferDelay != null && prev.jitterBufferDelay != null
      ? (1000 * delta(next.jitterBufferDelay, prev.jitterBufferDelay)) / emitted
      : undefined;
  // An open mic can transmit silent packets. A high jitter reading alone on such a
  // stream shouldn't reduce everyone's video, nor should silence count as recovery.
  const silent = next.totalAudioEnergy != null && next.totalAudioEnergy === prev.totalAudioEnergy;
  if (silent && !gaps && lost / packets < 0.12) return;
  return {
    poor: gaps || late || lost / packets >= 0.05 || jitter >= 0.06,
    severe: (samples > 0 && concealed / samples >= 0.08) || lost / packets >= 0.12,
    // More delay won't repair permanently lost packets. Only buffer late or jittery speech.
    needsBuffer: late || (gaps && jitter >= 0.025),
    bufferMs,
  };
}

async function readSpeech(track: RemoteTrack) {
  let timer: number | undefined;
  try {
    const report = await Promise.race([
      track.getRTCStatsReport(),
      new Promise<undefined>((resolve) => {
        timer = window.setTimeout(() => resolve(undefined), 1000);
      }),
    ]);
    let sample: Sample | undefined;
    report?.forEach((entry: Sample) => {
      if (entry.type === 'inbound-rtp' && entry.kind === 'audio' && entry.ssrc != null)
        sample = entry;
    });
    return sample;
  } catch {
    // An unsubscribed receiver may disappear while getStats is in flight.
    return undefined;
  } finally {
    window.clearTimeout(timer);
  }
}

/** Limit only remote cameras. Never detach speech, change the share, or override a CPU limit. */
export function protectRemoteSpeech(room: Room, cpuLimited: () => boolean) {
  let previous = new WeakMap<RemoteTrack, { sample: Sample; late: boolean }>();
  const buffered = new Map<RemoteTrack, { receiver: RTCRtpReceiver; last: number }>();
  const original = new Map<RemoteTrackPublication, VideoQuality>();
  let generation = 0;
  let busy = false;
  let bad = 0;
  let good = 0;
  let cap = VideoQuality.HIGH;
  let lastSample = 0;
  let joined = room.state === ConnectionState.Connected;
  let mediaInterrupted = false;
  let lastRecovery: number | undefined;

  function releaseBuffer(track: RemoteTrack) {
    const entry = buffered.get(track);
    if (!entry) return;
    const { receiver } = entry;
    buffered.delete(track);
    try {
      if (receiver.jitterBufferTarget === BUFFER_MS) receiver.jitterBufferTarget = null;
    } catch {
      /* Receiver already closed. */
    }
  }

  function applyCap() {
    const cameras = new Set<RemoteTrackPublication>();
    for (const participant of room.remoteParticipants.values()) {
      const pub = participant.getTrackPublication(Track.Source.Camera);
      if (!pub) continue;
      cameras.add(pub);
      if (cpuLimited() || !pub.isSubscribed) continue;
      const current = pub.videoQuality ?? VideoQuality.HIGH;
      if (cap < current && !original.has(pub)) original.set(pub, current);
      const saved = original.get(pub);
      if (saved === undefined) continue;
      const quality = Math.min(saved, cap);
      if (current !== quality) pub.setVideoQuality(quality);
      if (quality === saved) original.delete(pub);
    }
    for (const pub of original.keys()) {
      if (!cameras.has(pub)) original.delete(pub);
    }
  }

  const tick = async () => {
    if (busy || room.state !== ConnectionState.Connected) return;
    const id = generation;
    busy = true;
    try {
      // Bound getStats work in large rooms; sample speakers before idle microphones.
      const speakers: RemoteTrackPublication[] = [];
      const others: RemoteTrackPublication[] = [];
      for (const participant of room.remoteParticipants.values()) {
        const mic = participant.getTrackPublication(Track.Source.Microphone);
        if (!mic?.isSubscribed || mic.isMuted || !mic.track?.receiver) continue;
        const list = participant.isSpeaking ? speakers : others;
        if (list.length < MAX_RECEIVERS) list.push(mic);
        if (speakers.length === MAX_RECEIVERS) break;
      }
      const selected = speakers
        .concat(others)
        .slice(0, MAX_RECEIVERS)
        .map((pub) => {
          const track = pub.track!;
          return { pub, track, receiver: track.receiver! };
        });
      const readings = await Promise.all(selected.map(({ track }) => readSpeech(track)));
      if (id !== generation || room.state !== ConnectionState.Connected) return;
      const now = Date.now();
      let measured = false;
      let poor = false;
      let severe = false;
      for (const [index, sample] of readings.entries()) {
        const { pub, track, receiver } = selected[index];
        if (
          !sample ||
          pub.track !== track ||
          !pub.isSubscribed ||
          pub.isMuted ||
          track.isMuted ||
          track.receiver !== receiver ||
          receiver.track.readyState === 'ended'
        ) {
          previous.delete(track);
          continue;
        }
        const prev = previous.get(track);
        const signal = speechWindow(prev?.sample, sample);
        previous.set(track, { sample, late: signal?.needsBuffer ?? false });
        if (!signal) continue;
        measured = true;
        poor ||= signal.poor;
        severe ||= signal.severe;
        if (signal.needsBuffer && 'jitterBufferTarget' in receiver) {
          try {
            const existing = buffered.get(track);
            if (existing) existing.last = now;
            else if (
              prev?.late &&
              signal.bufferMs != null &&
              signal.bufferMs < BUFFER_MS &&
              receiver.jitterBufferTarget === null
            ) {
              receiver.jitterBufferTarget = BUFFER_MS;
              buffered.set(track, { receiver, last: now });
            }
          } catch {
            /* Browser does not support adjusting this receiver. */
          }
        }
      }
      for (const [track, { receiver, last }] of buffered) {
        if (
          now - last >= 15000 ||
          track.receiver !== receiver ||
          receiver.track.readyState === 'ended'
        )
          releaseBuffer(track);
      }
      if (measured) lastSample = now;
      bad = poor ? bad + 1 : 0;
      good = measured && !poor ? good + 1 : 0;
      const before = cap;
      // Two poor windows lower the cap one step. Stay low until sustained recovery.
      if (bad >= 2 && (severe || bad >= 3)) cap = VideoQuality.LOW;
      else if (bad >= 2 && cap === VideoQuality.HIGH) cap = VideoQuality.MEDIUM;
      if (cap !== VideoQuality.HIGH && (good >= 5 || now - lastSample >= 30000)) {
        cap = cap === VideoQuality.LOW ? VideoQuality.MEDIUM : VideoQuality.HIGH;
        good = 0;
        lastSample = now;
      }
      if (before !== cap) {
        console.info('[KloudMeet] Remote camera limit', VideoQuality[cap], {
          bad,
          severe,
          measured,
        });
      }
      if (cap !== VideoQuality.HIGH || original.size) applyCap();
    } finally {
      busy = false;
    }
  };

  const onConnection = (state: ConnectionState) => {
    generation++;
    previous = new WeakMap();
    bad = good = 0;
    // A signaling-only resume leaves the actual media receivers intact.
    if (state === ConnectionState.SignalReconnecting) return;
    if (state === ConnectionState.Connected) {
      joined = true;
      if (mediaInterrupted) {
        // Avoid requesting every high layer at once on the newly recovered path.
        const now = Date.now();
        const repeated = lastRecovery != null && now - lastRecovery < 30000;
        cap = repeated ? VideoQuality.LOW : Math.min(cap, VideoQuality.MEDIUM);
        lastSample = lastRecovery = now;
        mediaInterrupted = false;
      }
      if (cap !== VideoQuality.HIGH || original.size) applyCap();
      return;
    }
    if (!joined) return;
    mediaInterrupted = true;
    for (const track of buffered.keys()) releaseBuffer(track);
  };
  const onSubscribed = (_track: RemoteTrack, pub: RemoteTrackPublication) => {
    if (
      room.state === ConnectionState.Connected &&
      pub.source === Track.Source.Camera &&
      (cap !== VideoQuality.HIGH || original.has(pub))
    )
      applyCap();
  };
  const onUnsubscribed = (track: RemoteTrack) => {
    previous.delete(track);
    releaseBuffer(track);
  };
  room.on(RoomEvent.TrackUnsubscribed, onUnsubscribed);
  room.on(RoomEvent.TrackSubscribed, onSubscribed);
  room.on(RoomEvent.ConnectionStateChanged, onConnection);
  const timer = window.setInterval(() => void tick().catch(console.warn), INTERVAL_MS);
  return () => {
    window.clearInterval(timer);
    room.off(RoomEvent.TrackUnsubscribed, onUnsubscribed);
    room.off(RoomEvent.TrackSubscribed, onSubscribed);
    room.off(RoomEvent.ConnectionStateChanged, onConnection);
    generation++;
    for (const track of buffered.keys()) releaseBuffer(track);
    cap = VideoQuality.HIGH;
    if (room.state === ConnectionState.Connected && original.size) applyCap();
  };
}
