import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { PortraitLibrary } from './PortraitLibrary';

vi.mock('./i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }));

it('allows choosing local photos while waiting for company details', () => {
  const html = renderToStaticMarkup(
    <PortraitLibrary embedded token="test" accountId={42} onClose={() => {}} />
  );
  expect(html).toContain('portraits.add');
  expect(html).not.toContain('disabled=""');
});

it('renders the selected company and upload controls before any avatars arrive', () => {
  const html = renderToStaticMarkup(
    <PortraitLibrary embedded token="test" accountId={42}
      companies={[{ id: 42, name: 'Example' }]} onClose={() => {}} />
  );
  expect(html).toContain('Example');
  expect(html).toContain('type="file"');
  expect(html).toContain('portraits.add');
  expect(html).toContain('portraits.drop');
  expect(html).not.toContain('portraits.noCompany');
  expect(html).not.toContain('disabled=""');
});
