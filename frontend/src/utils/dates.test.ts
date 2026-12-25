import {expect, it} from 'vitest';
import {todayIso} from './dates';

it('uses the same India business day as the backend across the UTC date boundary', () => {
  expect(todayIso(new Date('2026-12-25T19:00:00Z'))).toBe('2026-12-26');
  expect(todayIso(new Date('2026-12-25T00:00:00Z'))).toBe('2026-12-25');
});
