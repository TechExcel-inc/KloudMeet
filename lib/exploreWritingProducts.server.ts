import type { NextRequest } from 'next/server';
import { openEadPilotAccount, readProducts } from './eadPilotProducts.server';
import type { WritingProduct } from './replayWriting';

function normalize(text: string) {
  return text.normalize('NFKC').toLowerCase().replace(/[\s_-]+/g, '');
}

export function matchWritingProducts(products: WritingProduct[], request: string, transcript: string, selected?: number) {
  if (selected !== undefined) {
    const product = products.find(p => p.id === selected);
    if (!product) throw Error('Product unavailable');
    return [product];
  }
  const focus = normalize(request);
  const meeting = normalize(transcript);
  const matches = (text: string) => products.filter(p => {
    const name = normalize(p.name.replace(/\s+v?\d+(?:\.\d+)+$/i, ''));
    return name.length >= 3 && text.includes(name);
  });
  const requested = matches(focus);
  return (requested.length ? requested : matches(meeting)).slice(0, 4);
}

// Use only the recording manager's own EAD session. Keep credentials and raw map data on the server.
export async function exploreWritingProducts(req: NextRequest, request: string, transcript: string, selected?: number) {
  const account = await openEadPilotAccount(req);
  if (!account) throw Error('Connect Kloud Pilot');
  const products = await readProducts(await account.get('/api/products'));
  const relevant = matchWritingProducts(products, request, transcript, selected);
  const maps = await Promise.all(relevant.map(async product => {
    const response = await account.get('/api/pfm-maps/product/' + product.id + '/active');
    if (!response.ok && response.status !== 404) throw Error('Cannot read product map');
    const map = response.ok ? await response.json() : null;
    if (map?.productId != null && map.productId !== product.id) throw Error('Unexpected product');
    const features: string[] = [];
    function visit(node: { isActive?: boolean; nodeName?: string; title?: string; children?: unknown[] }, depth = 0) {
      if (!node || node.isActive === false || depth > 40 || features.length >= 80) return;
      const title = node.nodeName ?? node.title;
      if (typeof title === 'string') features.push(title.slice(0, 100));
      if (Array.isArray(node.children)) for (const child of node.children) visit(child as typeof node, depth + 1);
    }
    for (const node of map?.rootNodes ?? map?.nodes ?? (map?.rootNode ? [map.rootNode] : [])) visit(node);
    return { id: product.id, name: product.name, features };
  }));
  return { products: products.slice(0, 200).concat(relevant.filter(p => products.indexOf(p) >= 200)), maps };
}
