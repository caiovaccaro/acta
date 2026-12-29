import { describe, expect, it } from '@jest/globals';
import { tavilyCoverageNotice } from '../../tavily/coverage';

describe('weekly Tavily coverage notice', () => {
  it('distinguishes a recovered limit from an active limit', () => {
    expect(tavilyCoverageNotice([
      { searches: 1, degraded: 'quota' },
      { searches: 5, degraded: null },
      { reused: true },
    ])).toMatch(/A later search batch completed/);
  });

  it('preserves an unresolved limit across reused or failed batches', () => {
    expect(tavilyCoverageNotice([
      { searches: 5, degraded: null },
      { searches: 0, degraded: 'weekly_cap' },
      { reused: true },
      { searches: 1, degraded: 'network' },
    ])).toBe('Acta reached its weekly Tavily limit of 250 basic searches. RSS processing continued.');
  });

  it('labels provider rate limiting separately from the weekly cap', () => {
    expect(tavilyCoverageNotice([{ searches: 1, degraded: 'rate_limited' }])).toMatch(/rate-limited/);
    expect(tavilyCoverageNotice([{ searches: 5, degraded: null }, { reused: true }])).toBeNull();
  });
});
