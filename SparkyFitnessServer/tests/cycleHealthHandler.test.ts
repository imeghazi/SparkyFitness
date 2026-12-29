import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  HEALTH_TYPE_HANDLERS,
  resolveHandler,
  type HealthBatchContext,
  type PreparedHealthEntry,
} from '../services/healthDataHandlers.js';
import cycleImportRepository from '../models/cycleImportRepository.js';
import cycleRepository from '../models/cycleRepository.js';
import cycleService from '../services/cycleService.js';

vi.mock('../config/logging.js', () => ({ log: vi.fn() }));
vi.mock('../utils/timezoneLoader.js', () => ({
  loadUserTimezone: vi.fn().mockResolvedValue('Europe/Paris'),
}));
vi.mock('../models/cycleImportRepository.js', () => ({
  default: { importCycleDays: vi.fn() },
}));
vi.mock('../models/cycleRepository.js', () => ({
  default: { getSettings: vi.fn() },
}));
vi.mock('../services/cycleService.js', () => ({
  default: { recomputeCycles: vi.fn() },
}));

const OWNER = 'owner-id';
const saved = {
  flowDays: 1,
  symptoms: 0,
  moods: 0,
  tests: 0,
  intercourse: 0,
  bodySigns: 0,
  notes: 0,
  keptExisting: 0,
};

function ctx(actingUserId = OWNER): HealthBatchContext {
  return {
    userId: OWNER,
    actingUserId,
    getSleepContext: vi.fn(),
    processSleepEntry: vi.fn(),
    resolveCategory: vi.fn(),
  };
}

function prepared(
  entry: Record<string, unknown>,
  parsedDate = '2026-12-01'
): PreparedHealthEntry {
  return {
    entry,
    parsedDate,
    entryTimestamp: `${parsedDate}T12:00:00Z`,
    entryHour: 12,
  };
}

const handler = HEALTH_TYPE_HANDLERS.menstruation_flow!;

beforeEach(() => {
  vi.mocked(cycleImportRepository.importCycleDays).mockReset();
  vi.mocked(cycleImportRepository.importCycleDays).mockResolvedValue(saved);
  vi.mocked(cycleRepository.getSettings).mockResolvedValue({
    birth_control_method: 'none',
  } as Awaited<ReturnType<typeof cycleRepository.getSettings>>);
  vi.mocked(cycleService.recomputeCycles).mockReset();
});

describe('cycle records from health sync', () => {
  it.each([
    'menstruation_flow',
    'MenstruationFlow',
    'menstruation_period',
    'intermenstrual_bleeding',
    'ovulation_test',
    'OvulationTest',
    'cervical_mucus',
    'CervicalMucus',
    'cycle_symptom',
  ])('routes %s to the cycle handler, not custom measurements', (type) => {
    expect(resolveHandler(type)).toBe(handler);
  });

  it('saves Apple Health records into the Cycle hub and recomputes cycles once', async () => {
    const outcomes = await handler.handleBatch!(
      [
        prepared({ type: 'menstruation_flow', value: 4, source: 'HealthKit' }),
        prepared({
          type: 'cycle_symptom',
          value: 2,
          symptom: 'HairLoss',
          source: 'HealthKit',
        }),
        prepared({
          type: 'cycle_symptom',
          value: 3,
          symptom: 'AbdominalCramps',
          source: 'HealthKit',
        }),
      ],
      ctx()
    );

    expect(outcomes.map((o) => o.status)).toEqual([
      'success',
      'success',
      'success',
    ]);
    expect(cycleImportRepository.importCycleDays).toHaveBeenCalledTimes(1);
    expect(cycleImportRepository.importCycleDays).toHaveBeenCalledWith(
      OWNER,
      'Europe/Paris',
      {
        format: 'apple_health',
        keepUnmatchedAsNotes: true,
        days: [
          expect.objectContaining({
            date: '2026-12-01',
            flow: 'heavy',
            symptoms: ['cramps'],
            customSymptoms: ['Hair loss'],
          }),
        ],
      }
    );
    expect(cycleService.recomputeCycles).toHaveBeenCalledTimes(1);
    expect(cycleService.recomputeCycles).toHaveBeenCalledWith(OWNER, 'none');
  });

  it('reads Health Connect values with its own enums', async () => {
    await handler.handleBatch!(
      [
        prepared({
          type: 'MenstruationFlow',
          value: 1,
          source: 'Health Connect',
        }),
        prepared({ type: 'OvulationTest', value: 1, source: 'Health Connect' }),
      ],
      ctx()
    );
    expect(cycleImportRepository.importCycleDays).toHaveBeenCalledWith(
      OWNER,
      'Europe/Paris',
      expect.objectContaining({
        format: 'health_connect',
        days: [expect.objectContaining({ flow: 'light', opk: 'peak' })],
      })
    );
  });

  it('does not recompute cycles when no flow day was added', async () => {
    vi.mocked(cycleImportRepository.importCycleDays).mockResolvedValue({
      ...saved,
      flowDays: 0,
      keptExisting: 1,
    });
    await handler.handleBatch!(
      [prepared({ type: 'menstruation_flow', value: 3, source: 'HealthKit' })],
      ctx()
    );
    expect(cycleService.recomputeCycles).not.toHaveBeenCalled();
  });

  it('saves nothing when every record means nothing to the Cycle hub', async () => {
    const outcomes = await handler.handleBatch!(
      [prepared({ type: 'menstruation_flow', value: 5, source: 'HealthKit' })],
      ctx()
    );
    expect(outcomes[0]?.status).toBe('success');
    expect(cycleImportRepository.importCycleDays).not.toHaveBeenCalled();
  });

  it('refuses someone acting for the person', async () => {
    const outcomes = await handler.handleBatch!(
      [prepared({ type: 'menstruation_flow', value: 3, source: 'HealthKit' })],
      ctx('delegate-id')
    );
    expect(outcomes[0]).toMatchObject({ status: 'error' });
    expect(cycleImportRepository.importCycleDays).not.toHaveBeenCalled();
  });

  it('skips deletions, which never remove what the Cycle hub holds', async () => {
    const outcomes = await handler.handleBatch!(
      [
        prepared({
          type: 'menstruation_flow',
          deleted: true,
          source_id: 'abc',
          source: 'HealthKit',
        }),
      ],
      ctx()
    );
    expect(outcomes[0]?.status).toBe('skipped');
    expect(cycleImportRepository.importCycleDays).not.toHaveBeenCalled();
  });

  it('reports a failed save on every record of that save', async () => {
    vi.mocked(cycleImportRepository.importCycleDays).mockRejectedValue(
      new Error('boom')
    );
    const outcomes = await handler.handleBatch!(
      [
        prepared({ type: 'menstruation_flow', value: 3, source: 'HealthKit' }),
        prepared({ type: 'cervical_mucus', value: 5, source: 'HealthKit' }),
      ],
      ctx()
    );
    expect(outcomes).toEqual([
      { status: 'error', error: 'boom' },
      { status: 'error', error: 'boom' },
    ]);
  });
});
