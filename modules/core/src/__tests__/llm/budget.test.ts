import { describe, expect, it } from '@jest/globals';
import {
  APPLICATION_LLM_MONTHLY_CEILING_USD,
  canReserve,
  remainingBudgetUsd,
  reservationEstimateForOperation,
  resolveMonthlyCeilingUsd,
  utcMonthKey,
} from '../../llm/budget';

describe('LLM budget reservations', () => {
  it('uses conservative per-operation estimates', () => {
    expect(reservationEstimateForOperation('classifyStance')).toBe('0.050000');
    expect(reservationEstimateForOperation('validateQuestion')).toBe('0.040000');
    expect(reservationEstimateForOperation('discoverTopicsFromArticles')).toBe('0.150000');
    expect(reservationEstimateForOperation('discoverQuestionsFromArticles')).toBe('0.150000');
    expect(reservationEstimateForOperation('generateOverviewBullets')).toBe('0.200000');
    expect(reservationEstimateForOperation('unknownOp')).toBe('0.100000');
  });

  it('defaults to USD 50 and clamps larger ceiling overrides', () => {
    expect(APPLICATION_LLM_MONTHLY_CEILING_USD).toBe('50.000000');
    expect(resolveMonthlyCeilingUsd(undefined)).toBe('50.000000');
    expect(resolveMonthlyCeilingUsd('75')).toBe('50.000000');
    expect(resolveMonthlyCeilingUsd('30')).toBe('30.000000');
    expect(resolveMonthlyCeilingUsd('0.050000')).toBe('0.050000');
    expect(() => resolveMonthlyCeilingUsd('0')).toThrow(/positive/);
  });

  it('keeps available budget conservative across precision and month boundaries', () => {
    expect(canReserve({
      ceilingUsd: '50.000000',
      settledUsd: '49.950000',
      reservedUsd: '0.040000',
      requestedUsd: '0.050000',
    })).toBe(false);
    expect(canReserve({
      ceilingUsd: '50.000000',
      settledUsd: '49.950000',
      reservedUsd: '0.000000',
      requestedUsd: '0.050000',
    })).toBe(true);
    expect(remainingBudgetUsd({
      ceilingUsd: '50.000000',
      settledUsd: '10.000000',
      reservedUsd: '0.150000',
    })).toBe('39.850000');
    expect(utcMonthKey(new Date('2026-01-31T23:59:59.000Z'))).toBe('2026-01');
    expect(utcMonthKey(new Date('2026-02-01T00:00:00.000Z'))).toBe('2026-02');
  });
});
