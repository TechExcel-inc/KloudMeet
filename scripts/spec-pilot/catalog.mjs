import { pilotRequire } from './astra.mjs';

// Use only the configured EAD account. Never use an origin or credentials supplied by the page.
async function read(path, signal) {
  const { config, hydrateConfig } = pilotRequire('../mcp-eadpfm/dist/utils/config.js');
  hydrateConfig();
  const url = new URL(config.apiBaseUrl);
  if (!config.apiToken || (url.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(url.hostname))) return null;
  const response = await fetch(new URL(path, url), {
    headers: { Authorization: 'Bearer ' + config.apiToken, 'X-EAD-Client': 'eadpilot' },
    signal: AbortSignal.any([signal, AbortSignal.timeout(6000)]), redirect: 'error',
  });
  return response.ok ? response.json() : null;
}

export async function localCatalog(signal) {
  const rows = await read('/api/products', signal).catch(() => null);
  if (!Array.isArray(rows)) return [];
  return rows.flatMap(p => Number.isSafeInteger(p?.productId) && p.productId > 0 &&
    typeof p.name === 'string' && p.name.trim() && p.status !== 0
    ? [{ id: p.productId, name: p.name.trim().slice(0, 140), coding: true, testing: true }] : []).slice(0, 200);
}

export async function productFunctions(product, signal) {
  if (!product) return [];
  const catalog = await localCatalog(signal);
  const match = catalog.find(p => p.name === product);
  if (!match) return [];
  const map = await read('/api/pfm-maps/product/' + match.id + '/active', signal).catch(() => null);
  if (!map || (map.productId != null && map.productId !== match.id)) return [];
  const titles = [];
  function visit(node) {
    if (!node || node.isActive === false || titles.length >= 100) return;
    const label = node.title ?? node.nodeName;
    if (typeof label === 'string') titles.push(label.slice(0, 120));
    if (Array.isArray(node.children)) node.children.forEach(visit);
  }
  for (const node of map.rootNodes ?? map.nodes ?? (map.rootNode ? [map.rootNode] : [])) visit(node);
  return titles;
}
