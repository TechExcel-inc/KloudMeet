/**
 * Whether a portrait can lip sync (board 28C): one person, facing the camera, face big enough.
 * MediaPipe's face detector finds the faces in the browser (lib/portraitFace.client.ts); these
 * rules turn what it found into a verdict. The rules only hint: a photo that fails still works
 * as a still portrait, and a manager can make its lip sync anyway.
 */

export const faceVerdicts = ['ok', 'noFace', 'many', 'small', 'side'] as const;
export type FaceVerdict = (typeof faceVerdicts)[number];

export function isFaceVerdict(value: unknown): value is FaceVerdict {
  return typeof value === 'string' && (faceVerdicts as readonly string[]).includes(value);
}

type Point = { x: number; y: number };
/** A face as the detector found it, in 0–1 parts of the photo's width and height. */
export type FoundFace = {
  box: { left: number; top: number; width: number; height: number };
  /** MediaPipe's order: right eye, left eye, nose tip, mouth, right ear, left ear */
  keypoints: Point[];
};
/** The part of the photo kept, in the same 0–1 units; the whole photo when left out. */
export type FaceRegion = { left: number; top: number; width: number; height: number };

/** A second face at least this tall, next to the largest, means more than one person. */
export const SECOND_FACE = 0.4;
/** The face must be at least this part of the kept photo's height. */
export const MIN_FACE_HEIGHT = 0.15;
/** How far the nose tip may sit from the middle of the eyes, in eye distances, and still face front. */
export const MAX_NOSE_OFFSET = 0.35;

export function judgeFaces(faces: readonly FoundFace[], region: FaceRegion = { left: 0, top: 0, width: 1, height: 1 }): FaceVerdict {
  const inside = faces.filter(face => {
    const x = face.box.left + face.box.width / 2;
    const y = face.box.top + face.box.height / 2;
    return x >= region.left && x <= region.left + region.width && y >= region.top && y <= region.top + region.height;
  }).sort((a, b) => b.box.height - a.box.height);
  const [main, second] = inside;
  if (!main) return 'noFace';
  if (second && second.box.height >= main.box.height * SECOND_FACE) return 'many';
  if (main.box.height < region.height * MIN_FACE_HEIGHT) return 'small';
  const [right, left, nose] = main.keypoints;
  if (right && left && nose) {
    const eyes = Math.abs(left.x - right.x);
    if (!eyes || Math.abs(nose.x - (left.x + right.x) / 2) > eyes * MAX_NOSE_OFFSET) return 'side';
  }
  return 'ok';
}

/** A crop in a photo's pixels, as 0–1 parts of it. */
export function cropRegion(crop: { left: number; top: number; width: number; height: number } | undefined, width: number, height: number): FaceRegion | undefined {
  if (!crop || !width || !height) return undefined;
  return { left: crop.left / width, top: crop.top / height, width: crop.width / width, height: crop.height / height };
}
