import { describe, expect, it } from 'vitest';
import { isIcon } from '../../src/web/views.js';

const MB = 1024 * 1024;
const data = (bytes: number): string => `data:image/png;base64,${Buffer.alloc(bytes).toString('base64')}`;

describe('isIcon', () => {
  it('only https and png jpeg webp data up to 1 MB are accepted', () => {
    const inputs: unknown[] = [
      'https://x/y.png',
      'data:image/webp;base64,AAAA',
      'data:image/svg+xml;base64,PHN2Zz4=',
      'http://x',
      'javascript:1',
      data(MB),
      data(MB + 1),
      42,
    ];
    expect(inputs.map((icon) => isIcon(icon))).toEqual([true, true, false, false, false, true, false, false]);
  });
});
