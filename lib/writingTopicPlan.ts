import { isSummaryLevel, WRITING_DESCRIPTION_LIMIT, WRITING_NAME_LIMIT, type ReplayWriting, type WritingProduct, type WritingType } from './replayWriting';

export type TopicPlan = { type: 'recap' | 'coding'; name: string; prompt: string; productId?: number };
const key = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');
const spec = (type?: WritingType) => type === 'coding' || type === 'testing';

export function originalFor(writes: ReplayWriting[], item: { type?: WritingType; name: string; productId?: number }) {
  return writes.find(w => {
    if (w.status !== 'READY' || !w.presentation || w.editionOf || w.sourceId) return false;
    if (isSummaryLevel(item.type)) return isSummaryLevel(w.type);
    if (spec(item.type)) {
      if (!spec(w.type)) return false;
      if (item.productId || w.product) return item.productId === w.product?.id;
    } else if ((w.type ?? 'recap') !== 'recap') return false;
    return key(item.name) === key(w.name);
  });
}

export function readTopicPlan(raw: unknown, mode: 'recap' | 'coding' | 'auto', products: readonly WritingProduct[], productId?: number) {
  const rows = (raw as { plans?: unknown })?.plans;
  if (!Array.isArray(rows) || rows.length > 8) throw new Error('Invalid topic plan');
  const result: TopicPlan[] = [];
  for (const row of rows) {
    const type = row?.type;
    if ((type !== 'recap' && type !== 'coding') || (mode !== 'auto' && mode !== type) ||
        typeof row.name !== 'string' || !row.name.trim() || row.name.length > WRITING_NAME_LIMIT ||
        typeof row.prompt !== 'string' || !row.prompt.trim() || row.prompt.length > WRITING_DESCRIPTION_LIMIT)
      throw new Error('Invalid topic prompt');
    const id = type === 'coding' ? productId ?? row.productId ?? undefined : undefined;
    if (id !== undefined && !products.some(p => p.id === id && p.coding)) throw new Error('Unknown product');
    const name = row.name.trim();
    if (result.some(p => p.type === type && (id ? id === p.productId : key(p.name) === key(name))))
      throw new Error('Duplicate topic');
    result.push({ type, name, prompt: row.prompt.trim(), productId: id });
  }
  return result;
}
