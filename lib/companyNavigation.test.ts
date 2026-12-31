import { afterEach, expect, it, vi } from 'vitest';
import { companyReturnPath, companySettingsPath } from './companyNavigation';

afterEach(() => {
  vi.unstubAllGlobals();
});

it.each(['/', '/recordings/abc?view=pdf#notes', '/rooms/demo?lang=zh'])(
  'remembers the source %s without putting it in the settings link',
  path => {
    const location = new URL(path, 'https://meet.example');
    vi.stubGlobal('window', { location });
    const storage = new Map<string, string>();
    vi.stubGlobal('sessionStorage', {
      getItem: storage.get.bind(storage),
      setItem: storage.set.bind(storage),
    });
    const settings = new URL(companySettingsPath(), location);
    expect(settings.pathname).toBe('/account/company');
    expect(settings.search).toMatch(/^\?entry=[a-z0-9]+$/);
    expect(companyReturnPath(settings.searchParams.get('entry'))).toBe(path);
    expect(companyReturnPath(null)).toBeNull();
    expect(companyReturnPath('stale')).toBeNull();
  },
);

it('rejects an external return address', () => {
  vi.stubGlobal('window', { location: new URL('https://meet.example') });
  vi.stubGlobal('sessionStorage', {
    getItem: () => JSON.stringify({ id: 'a', path: '//other.example' }),
  });
  expect(companyReturnPath('a')).toBeNull();
});
