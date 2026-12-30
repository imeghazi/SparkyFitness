import { describe, expect, it } from 'vitest';
import {
  BUILT_IN_CYCLE_SYMPTOMS,
  cycleImportNote,
  HEALTHKIT_CYCLE_SYMPTOM_TYPES,
  parseHealthCycleRecords,
  type CycleHealthImportFormat,
  type CycleImportResult,
  type HealthCycleRecord,
} from '@workspace/shared';

const TODAY = '2026-12-29';
const dayOf = (
  result: CycleImportResult<CycleHealthImportFormat>,
  date: string
) => result.days.find((d) => d.date === date);
const apple = (records: HealthCycleRecord[]) =>
  parseHealthCycleRecords(records, 'apple_health', TODAY);
const android = (records: HealthCycleRecord[]) =>
  parseHealthCycleRecords(records, 'health_connect', TODAY);
const D = '2026-12-01';

describe('parseHealthCycleRecords: flow', () => {
  it.each([
    [1, 'medium'],
    [2, 'light'],
    [3, 'medium'],
    [4, 'heavy'],
  ])('reads Apple Health flow %s as %s', (value, flow) => {
    expect(
      dayOf(apple([{ type: 'menstruation_flow', date: D, value }]), D)?.flow
    ).toBe(flow);
  });

  it('leaves an Apple "no flow" day out', () => {
    expect(
      apple([{ type: 'menstruation_flow', date: D, value: 5 }]).days
    ).toEqual([]);
  });

  it.each([
    [0, 'medium'],
    [1, 'light'],
    [2, 'medium'],
    [3, 'heavy'],
  ])('reads Health Connect flow %s as %s', (value, flow) => {
    expect(
      dayOf(android([{ type: 'menstruation_flow', date: D, value }]), D)?.flow
    ).toBe(flow);
  });

  it('puts a flow record ahead of a period day', () => {
    const result = android([
      { type: 'menstruation_period', date: D, value: 1 },
      { type: 'menstruation_flow', date: D, value: 1 },
      { type: 'menstruation_period', date: '2026-12-02', value: 1 },
    ]);
    expect(dayOf(result, D)?.flow).toBe('light');
    expect(dayOf(result, '2026-12-02')?.flow).toBe('medium');
  });

  it.each([
    ['Apple Health', apple, 'light'],
    ['Health Connect', android, 'medium'],
  ])(
    'reads %s spotting as the Spotting symptom, never a flow level',
    (_platform, parse, flowOfTwo) => {
      const result = parse([
        { type: 'intermenstrual_bleeding', date: D, value: 1 },
        { type: 'intermenstrual_bleeding', date: D, value: 1 },
        { type: 'intermenstrual_bleeding', date: '2026-12-02', value: 1 },
        { type: 'menstruation_flow', date: '2026-12-02', value: 2 },
      ]);
      expect(dayOf(result, D)?.flow).toBeUndefined();
      expect(dayOf(result, D)?.symptoms).toEqual(['spotting']);
      // A flow logged the same day keeps its own level.
      expect(dayOf(result, '2026-12-02')?.flow).toBe(flowOfTwo);
      expect(dayOf(result, '2026-12-02')?.symptoms).toEqual(['spotting']);
    }
  );

  it('keeps the heavier of two flow records on one day', () => {
    const result = apple([
      { type: 'menstruation_flow', date: D, value: 4 },
      { type: 'menstruation_flow', date: D, value: 2 },
    ]);
    expect(dayOf(result, D)?.flow).toBe('heavy');
  });
});

describe('parseHealthCycleRecords: tests and mucus', () => {
  it.each([
    [1, 'negative'],
    [2, 'peak'],
    [4, 'high'],
  ])('reads an Apple ovulation test %s as %s', (value, opk) => {
    expect(
      dayOf(apple([{ type: 'ovulation_test', date: D, value }]), D)?.opk
    ).toBe(opk);
  });

  it.each([
    [1, 'peak'],
    [2, 'high'],
    [3, 'negative'],
  ])('reads a Health Connect ovulation test %s as %s', (value, opk) => {
    expect(
      dayOf(android([{ type: 'ovulation_test', date: D, value }]), D)?.opk
    ).toBe(opk);
  });

  it('keeps an inconclusive test as unmatched text, for the note', () => {
    const result = apple([{ type: 'ovulation_test', date: D, value: 3 }]);
    const day = dayOf(result, D)!;
    expect(day.opk).toBeUndefined();
    expect(cycleImportNote(day, 'apple_health', true)).toBe(
      'Apple Health: Ovulation test: Inconclusive'
    );
  });

  it.each([
    [1, 'dry'],
    [2, 'sticky'],
    [3, 'creamy'],
    [4, 'watery'],
    [5, 'egg-white'],
  ])('reads cervical mucus %s as %s on both platforms', (value, mucus) => {
    for (const parse of [apple, android]) {
      expect(
        dayOf(parse([{ type: 'cervical_mucus', date: D, value }]), D)
          ?.cervicalMucus
      ).toBe(mucus);
    }
  });
});

describe('parseHealthCycleRecords: Apple symptoms', () => {
  it('maps every Apple symptom type it lists', () => {
    const builtIns = new Set(BUILT_IN_CYCLE_SYMPTOMS.map((s) => s.name));
    for (const symptom of HEALTHKIT_CYCLE_SYMPTOM_TYPES) {
      const value = symptom === 'AppetiteChanges' ? 3 : 2;
      const day = dayOf(
        apple([{ type: 'cycle_symptom', date: D, value, symptom }]),
        D
      );
      expect(day, symptom).toBeDefined();
      for (const name of day!.symptoms) expect(builtIns.has(name)).toBe(true);
      expect(
        day!.symptoms.length + (day!.customSymptoms?.length ?? 0),
        symptom
      ).toBe(1);
    }
  });

  it('maps symptoms to the built-in cycle symptoms', () => {
    const result = apple([
      { type: 'cycle_symptom', date: D, value: 2, symptom: 'AbdominalCramps' },
      { type: 'cycle_symptom', date: D, value: 4, symptom: 'LowerBackPain' },
      { type: 'cycle_symptom', date: D, value: 0, symptom: 'MemoryLapse' },
      {
        type: 'cycle_symptom',
        date: D,
        value: 3,
        symptom: 'HKCategoryTypeIdentifierBreastPain',
      },
    ]);
    expect(dayOf(result, D)?.symptoms).toEqual([
      'cramps',
      'backache',
      'brain_fog',
      'tender_breasts',
    ]);
  });

  it('skips a symptom marked not present', () => {
    expect(
      apple([{ type: 'cycle_symptom', date: D, value: 1, symptom: 'Acne' }])
        .days
    ).toEqual([]);
  });

  it('reads appetite changes by direction', () => {
    const result = apple([
      { type: 'cycle_symptom', date: D, value: 2, symptom: 'AppetiteChanges' },
      {
        type: 'cycle_symptom',
        date: '2026-12-02',
        value: 3,
        symptom: 'AppetiteChanges',
      },
      {
        type: 'cycle_symptom',
        date: '2026-12-03',
        value: 1,
        symptom: 'AppetiteChanges',
      },
    ]);
    expect(dayOf(result, D)?.symptoms).toEqual(['decreased_appetite']);
    expect(dayOf(result, '2026-12-02')?.symptoms).toEqual([
      'increased_appetite',
    ]);
    expect(dayOf(result, '2026-12-03')).toBeUndefined();
  });

  it('names symptoms with no match as custom symptoms, once a day', () => {
    const result = apple([
      { type: 'cycle_symptom', date: D, value: 2, symptom: 'HairLoss' },
      { type: 'cycle_symptom', date: D, value: 3, symptom: 'HairLoss' },
      { type: 'cycle_symptom', date: D, value: 0, symptom: 'VaginalDryness' },
    ]);
    const day = dayOf(result, D)!;
    expect(day.symptoms).toEqual([]);
    expect(day.customSymptoms).toEqual(['Hair loss', 'Vaginal dryness']);
  });

  it('does not read symptoms from Health Connect', () => {
    const result = android([
      { type: 'cycle_symptom', date: D, value: 2, symptom: 'Acne' },
    ]);
    expect(result.days).toEqual([]);
    expect(result.skipped).toEqual([{ reason: 'no_category', count: 1 }]);
  });
});

describe('parseHealthCycleRecords: what it cannot read', () => {
  it('counts bad days, unknown types and symptoms, and future days', () => {
    const result = apple([
      { type: 'menstruation_flow', date: 'not a day', value: 2 },
      { type: 'sexual_activity', date: D, value: 1 },
      { type: 'cycle_symptom', date: D, value: 2, symptom: 'Sneezing' },
      { type: 'menstruation_flow', date: '2027-01-05', value: 2 },
    ]);
    expect(result.days).toEqual([]);
    expect(result.skipped).toEqual(
      expect.arrayContaining([
        { reason: 'bad_date', count: 1 },
        { reason: 'no_category', count: 2 },
        { reason: 'future_date', count: 1 },
      ])
    );
  });

  it('accepts values sent as text', () => {
    expect(
      dayOf(apple([{ type: 'menstruation_flow', date: D, value: '4' }]), D)
        ?.flow
    ).toBe('heavy');
  });
});
