import { expect, it } from 'vitest';
import { uuidV4 } from '../../src/web/uuid.js';

it('makes a new version 4 uuid every time', () => {
  const made = Array.from({ length: 200 }, uuidV4);
  for (const id of made) expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  expect(new Set(made).size).toBe(made.length);
});
