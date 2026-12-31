'use client';

/**
 * The browser side of the portrait face check (board 28C). MediaPipe's short-range face detector
 * (about 0.2 MB, served from this site like the camera background model) runs on the device; the
 * photo is not sent anywhere. Nothing loads unless this site makes talking videos.
 */

import { useEffect, useState } from 'react';
import { authFetch } from './kloudSession';
import { cropRegion, judgeFaces, type FaceRegion, type FaceVerdict, type FoundFace } from './portraitFace';
import type { FaceDetector } from '@mediapipe/tasks-vision';

const ASSETS = { wasm: '/mediapipe/wasm', model: '/mediapipe/blaze_face_short_range.tflite' };

let available: Promise<boolean> | undefined;
/** Whether this site makes talking videos; asked once per page. */
export function lipSyncAvailable() {
  available ??= fetch('/api/lip-sync', { cache: 'no-store' })
    .then(async response => response.ok && (await response.json()).available === true)
    .catch(() => false);
  return available;
}

export function useLipSyncAvailable() {
  const [on, setOn] = useState(false);
  useEffect(() => {
    let live = true;
    void lipSyncAvailable().then(value => { if (live) setOn(value); });
    return () => { live = false; };
  }, []);
  return on;
}

let detector: Promise<FaceDetector> | undefined;
function loadDetector() {
  detector ??= import('@mediapipe/tasks-vision').then(async ({ FaceDetector, FilesetResolver }) => {
    const files = await FilesetResolver.forVisionTasks(ASSETS.wasm);
    return FaceDetector.createFromOptions(files, {
      baseOptions: { modelAssetPath: ASSETS.model },
      runningMode: 'IMAGE',
      minDetectionConfidence: 0.5,
    });
  });
  detector.catch(() => { detector = undefined; });
  return detector;
}

/** What the detector found in a photo, and the photo's own size (a small copy may be what was read). */
export type PhotoFaces = { faces: FoundFace[]; width: number; height: number };

// One detector, one photo at a time: checks queue rather than fight over it.
let queue: Promise<unknown> = Promise.resolve();
async function detect(blob: Blob, width?: number, height?: number): Promise<PhotoFaces> {
  const run = queue.then(async () => {
    const found = await loadDetector();
    const bitmap = await createImageBitmap(blob, { imageOrientation: 'from-image' });
    try {
      const result = found.detect(bitmap);
      const faces = result.detections.flatMap(detection => {
        const box = detection.boundingBox;
        if (!box) return [];
        return [{
          box: { left: box.originX / bitmap.width, top: box.originY / bitmap.height, width: box.width / bitmap.width, height: box.height / bitmap.height },
          keypoints: detection.keypoints.map(point => ({ x: point.x, y: point.y })),
        }];
      });
      return { faces, width: width || bitmap.width, height: height || bitmap.height };
    } finally {
      bitmap.close();
    }
  });
  queue = run.catch(() => undefined);
  return run;
}

const found = new Map<string, Promise<PhotoFaces | null>>();
const LIMIT = 60;

/**
 * The faces in a photo, read once per page for each `key`. `load` fetches it from this site
 * (a blob: address of a photo not saved yet, or a small copy of a saved one); null when the
 * check could not run, which shows no hint and blocks nothing.
 */
export function photoFaces(key: string, load: () => Promise<Response | Blob>) {
  let entry = found.get(key);
  if (!entry) {
    entry = (async () => {
      try {
        const source = await load();
        if (source instanceof Blob) return await detect(source);
        if (!source.ok) return null;
        const width = Number(source.headers.get('X-Portrait-Width')) || undefined;
        const height = Number(source.headers.get('X-Portrait-Height')) || undefined;
        return await detect(await source.blob(), width, height);
      } catch {
        return null;
      }
    })();
    found.set(key, entry);
    if (found.size > LIMIT) found.delete(found.keys().next().value!);
  }
  return entry;
}

/** A saved portrait of mine, read through this site so the bucket's cross-site rules don't matter. */
export function myPortraitFaces(id: string) {
  const company = /^c([1-9]\d*)-/.exec(id);
  if (company) return photoFaces('company:' + id, () => authFetch('/api/account/company/avatars?accountId=' + company[1] + '&face=' + encodeURIComponent(id)));
  return photoFaces('mine:' + id, () => authFetch('/api/account/portraits/face?id=' + encodeURIComponent(id)));
}

/** The whole photo of a saved avatar, which its frames are parts of. */
export function avatarPhotoFaces({ id, version = '' }: { id: string; version?: string }) {
  const company = /^c([1-9]\d*)-/.exec(id);
  if (!company) return myPortraitFaces(id);
  return photoFaces('photo:' + id + ':' + version, () => authFetch(
    '/api/account/company/avatars?accountId=' + company[1] + '&face=' + encodeURIComponent(id) + '&whole=1&v=' + encodeURIComponent(version)));
}

/** A photo on this device that is not saved yet. */
export function localPhotoFaces(url: string) {
  return photoFaces('local:' + url, () => fetch(url).then(response => response.blob()));
}

/** The portrait a write plays with. */
export function writingPortraitFaces(recordingKey: string, writingId: string, portraitRef: string) {
  return photoFaces(`write:${recordingKey}:${writingId}:${portraitRef}`, () => authFetch(
    `/api/recordings/${encodeURIComponent(recordingKey)}/writing/portrait?writing=${encodeURIComponent(writingId)}&face=1`,
  ));
}

/**
 * The verdict for a photo, once its faces are known. `crop` is in the photo's own pixels; left out,
 * the whole photo counts. Undefined while checking, when the check could not run, or when this
 * site makes no talking videos.
 */
export function usePortraitFace(read: (() => Promise<PhotoFaces | null>) | undefined, key: string | undefined, crop?: { left: number; top: number; width: number; height: number }) {
  const on = useLipSyncAvailable();
  const [photo, setPhoto] = useState<PhotoFaces | null>();
  useEffect(() => {
    setPhoto(undefined);
    if (!on || !read || !key) return;
    let live = true;
    void read().then(value => { if (live) setPhoto(value); });
    return () => { live = false; };
    // `read` is rebuilt each render; the key says which photo it reads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [on, key]);
  if (!photo) return undefined;
  const region: FaceRegion | undefined = cropRegion(crop, photo.width, photo.height);
  return judgeFaces(photo.faces, region);
}

export type { FaceVerdict };
