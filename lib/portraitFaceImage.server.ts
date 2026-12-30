/** The response for a portrait's face check copy (board 28C): a small JPEG and the photo's own size. */
export function faceImageResponse(image: { body: Buffer; width: number; height: number }) {
  return new Response(new Uint8Array(image.body), {
    headers: {
      'Content-Type': 'image/jpeg',
      'Cache-Control': 'private, max-age=600',
      'X-Portrait-Width': String(image.width),
      'X-Portrait-Height': String(image.height),
    },
  });
}
