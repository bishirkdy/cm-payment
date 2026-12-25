import {describe, expect, it} from 'vitest';
import {buildBoxHistoryRows, type BoxHoldingInput, type BoxMoveInput} from './boxes.js';

const P = 'PRF_1';
const moves: BoxMoveInput[] = [
  {legacyId: 'M1', date: '2026-12-10', action: 'Purchase', changes: [{type: 'LARGE', condition: 'Fresh', count: 100}]},
  {legacyId: 'M2', date: '2026-12-11', profileLegacyId: P, action: 'Issue', changes: [{type: 'LARGE', condition: 'Fresh', count: 50}]},
  {legacyId: 'M3', date: '2026-12-12', profileLegacyId: P, action: 'Return', changes: [
    {type: 'LARGE', condition: 'Used', count: 1, from: {Fresh: 1, Used: 0, Damaged: 0}},
    {type: 'LARGE', condition: 'Damaged', count: 1, from: {Fresh: 1, Used: 0, Damaged: 0}},
  ]},
  {legacyId: 'M4', date: '2026-12-13', profileLegacyId: P, customerLegacyId: 'C1', customerName: 'Customer One', action: 'Issue',
    changes: [{type: 'LARGE', condition: 'Fresh', count: 1}]},
  {legacyId: 'M5', date: '2026-12-14', profileLegacyId: P, customerLegacyId: 'C1', customerName: 'Customer One', action: 'Return',
    changes: [{type: 'LARGE', condition: 'Used', count: 1, from: {Fresh: 1, Used: 0, Damaged: 0}}]},
];
const holdings: BoxHoldingInput[] = [{type: 'LARGE', condition: 'Fresh', count: 47}, {type: 'LARGE', condition: 'Used', count: 1}];

describe('Part 02 Box History', () => {
  it('replays profile and customer moves from current holdings without inventing a balance', () => {
    const rows = buildBoxHistoryRows(P, moves, holdings);
    expect(rows.map(row => row.date)).toEqual(['2026-12-14', '2026-12-13', '2026-12-12', '2026-12-11']);
    expect(rows.find(row => row.date === '2026-12-11')).toMatchObject({boxIssued: 'No Serial (50) - LARGE Fresh x50', balanceCount: 50});
    expect(rows.find(row => row.date === '2026-12-12')).toMatchObject({returned: 'No Serial (2) - LARGE Used x1 | LARGE Damaged x1', balanceCount: 48});
    expect(rows.find(row => row.date === '2026-12-13')).toMatchObject({customerIssued: 'Customer One: No Serial (1) - LARGE Fresh x1', balanceCount: 47});
    expect(rows.find(row => row.date === '2026-12-14')).toMatchObject({customerReturned: 'No Serial (1) - LARGE Used x1', balanceCount: 48,
      balance: '48 (LARGE Fresh 47 | LARGE Used 1)'});
  });
  it('describes serialized unit changes and excludes other profiles', () => {
    const serialized: BoxMoveInput[] = [{legacyId: 'M6', profileLegacyId: P, date: '2026-12-15', action: 'Issue', hasUnitChanges: true,
      changes: [{type: 'SMALL', condition: 'Fresh', count: 2}], rawJson: JSON.stringify({unitChanges: [{after: {serial: 'A1', type: 'SMALL'}}, {after: {serial: 'A2'}}]})}];
    const rows = buildBoxHistoryRows(P, [...serialized, {...moves[1], profileLegacyId: 'OTHER'}], [{type: 'SMALL', condition: 'Fresh', count: 0}]);
    expect(rows).toHaveLength(1);
    expect(rows[0].boxIssued).toContain('A1 (SMALL), A2');
    expect(rows[0].boxIssued).not.toContain('No Serial');
  });
});
