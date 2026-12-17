type Result = { id?: string; image?: string; finding?: string };
export async function walkthrough(
  request: (action: string, body: object) => Promise<Result>,
  scope: string,
  show: (shot: { id: string; image: string }) => void,
  update: (scope: string) => void,
) {
  // Leave two slots for additional views during review.
  let shot = await request('capture', { automatic: true });
  for (let i = 0; i < 4; i++) {
    if (!shot.image || !shot.id) break;
    show({ id: shot.id, image: shot.image });
    const next = await request('explore', {
      shot: shot.id,
      scope,
      automatic: true,
      observeOnly: i === 3,
    });
    if (next.finding) {
      scope = (scope + '\n' + next.finding).slice(0, 6000);
      update(scope);
    }
    shot = next;
  }
}
