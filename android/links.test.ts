import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const read = (path: string): string => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const hosts = (text: string): string[] => [...text.matchAll(/["']((?:[a-z0-9-]+\.)+(?:online|ru))["']/g)].map((m) => m[1]!).sort();

it('the Android core opens exactly the hosts the sheet allows', () => {
  const web = hosts(read('src/web/urls.ts'));
  expect(web.length).toBeGreaterThan(0);
  expect(hosts(read('android/xhub-sdk/src/main/java/online/xhub/sdk/Links.java'))).toEqual(web);
});
