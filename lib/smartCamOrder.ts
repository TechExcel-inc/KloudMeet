export interface SmartCamSeat {
  id: string;
  identity: string;
  joinedAt: number;
  speaking: boolean;
}

/**
 * orderSmartCam — SmartCam 折叠和展开共用的人物顺序
 *
 * 主持人、联席主持人，同一档里按入会时间。speaking 为真时排到主持人后面。
 * 主持人自己说话时仍留在第一位。停说后是否马上把 speaking 置回，由调用方决定。
 *
 * @param seats 参会者
 * @param host 主持人 identity
 * @param cohosts 联席主持人 identity
 * @returns 排好的同一批人
 */
export function orderSmartCam<T extends SmartCamSeat>(seats: T[], host: string, cohosts: readonly string[]): T[] {
  const rank = (identity: string) => (identity === host ? 0 : cohosts.includes(identity) ? 1 : 2);
  const base = seats
    .map((seat, i) => ({ seat, i }))
    .sort((a, b) => rank(a.seat.identity) - rank(b.seat.identity) || a.seat.joinedAt - b.seat.joinedAt || a.i - b.i)
    .map(({ seat }) => seat);
  const talkers = base.filter((seat) => seat.speaking && rank(seat.identity) !== 0);
  if (talkers.length === 0) return base;
  const ids = new Set(talkers.map((seat) => seat.id));
  const quiet = base.filter((seat) => !ids.has(seat.id));
  const at = quiet.findIndex((seat) => rank(seat.identity) === 0);
  const insert = at === -1 ? 0 : at + 1;
  return [...quiet.slice(0, insert), ...talkers, ...quiet.slice(insert)];
}
