import { expect, it, vi } from 'vitest';
import { exploreWritingProducts, matchWritingProducts } from '../exploreWritingProducts.server';
import { openEadPilotAccount } from '../eadPilotProducts.server';
import type { NextRequest } from 'next/server';

const products = ['Demo App 1.5', 'Reports'].map((name,i) => ({id:i+1,name,coding:true,testing:true}));
vi.mock('../eadPilotProducts.server', () => ({openEadPilotAccount: vi.fn(), readProducts: async () => products}));

it('prefers explicit selection, then request matches, then transcript matches', () => {
  expect(matchWritingProducts(products,'DemoApp','Reports',2)).toEqual([products[1]]);
  expect(matchWritingProducts(products,'DemoApp','Reports')).toEqual([products[0]]);
  expect(matchWritingProducts(products,'Discuss','Demo App and Reports')).toEqual(products);
  expect(matchWritingProducts(products,'Discuss','Other')).toEqual([]);
  expect(() => matchWritingProducts(products,'','',3)).toThrow();
});
it('reads active feature names and rejects failed lookups', async () => {
  const get = vi.fn().mockResolvedValueOnce(Response.json([])).mockResolvedValueOnce(Response.json({
    productId:1,rootNode:{nodeName:'Reports',children:[{title:'Export'},{title:'Old',isActive:false}]}
  }));
  vi.mocked(openEadPilotAccount).mockResolvedValue({get});
  const result = await exploreWritingProducts({} as NextRequest,'DemoApp','');
  expect(result.maps[0].features).toEqual(['Reports','Export']);
  expect(get).toHaveBeenCalledWith('/api/pfm-maps/product/1/active');
  get.mockResolvedValue(Response.json({}, {status:503}));
  await expect(exploreWritingProducts({} as NextRequest,'DemoApp','')).rejects.toThrow();
});
