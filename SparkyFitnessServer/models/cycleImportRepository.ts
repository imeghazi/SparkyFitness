import { getClient } from '../db/poolManager.js';
import {
  BUILT_IN_CYCLE_SYMPTOMS,
  cycleImportNote,
  type CycleHealthImportFormat,
  type CycleImportDayInput,
  type CycleImportRequest,
  type CycleImportResponse,
} from '@workspace/shared';

/**
 * What `importCycleDays` saves: a file import's request, or the days health
 * sync read (`parseHealthCycleRecords`), which may also carry symptoms with
 * no built-in match, saved as the person's own cycle symptoms.
 */
export interface CycleImportSaveRequest {
  format: CycleImportRequest['format'] | CycleHealthImportFormat;
  keepUnmatchedAsNotes: boolean;
  days: (CycleImportDayInput & { customSymptoms?: string[] })[];
}

const SYMPTOM_DISPLAY_NAME = new Map(
  BUILT_IN_CYCLE_SYMPTOMS.map((s) => [s.name, s.displayName])
);

interface ExistingLog {
  entry_date: string | Date;
  flow_level: string | null;
  intercourse: boolean | null;
  notes: string | null;
  cervical_mucus: string | null;
  unusual_discharge: string[] | null;
  libido: number | null;
}

/** `YYYY-MM-DD` of a DATE column, whatever the driver returned. */
function dayOf(value: string | Date): string {
  if (value instanceof Date) {
    const y = value.getFullYear();
    const m = String(value.getMonth() + 1).padStart(2, '0');
    const d = String(value.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  return String(value).slice(0, 10);
}

/**
 * Saves an import (#1819) in one transaction, never overwriting what the
 * person already logged: a day's flow, intercourse and note are only filled
 * where empty, and a symptom, mood check-in or test already there for that
 * day is not added again. Importing the same file twice therefore changes
 * nothing the second time.
 *
 * Imported rows are timed at noon in the person's timezone, as the source
 * gives days, not times.
 */
async function importCycleDays(
  userId: string,
  timezone: string,
  request: CycleImportSaveRequest
): Promise<CycleImportResponse> {
  const counts: CycleImportResponse = {
    flowDays: 0,
    symptoms: 0,
    moods: 0,
    tests: 0,
    intercourse: 0,
    bodySigns: 0,
    notes: 0,
    keptExisting: 0,
  };
  // The last entry wins when a file lists a day twice.
  const days = [...new Map(request.days.map((d) => [d.date, d])).values()];
  const dates = days.map((d) => d.date);

  const client = await getClient(userId);
  try {
    await client.query('BEGIN');
    // One import at a time for a person: symptoms and tests have no unique
    // key, so two at once would both pass the "not there yet" checks.
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
      `cycle_import:${userId}`,
    ]);

    // --- Daily logs: flow, intercourse, note ------------------------------
    // A day with no row cannot be locked, and could be saved by hand between
    // the read and the write. So the rows are made first, for the days that
    // have something for the log, then read under their locks: what is read is
    // what gets filled, and the counts are exact.
    const loggedDates = days
      .filter(
        (day) =>
          day.flow ||
          day.intercourse ||
          day.cervicalMucus ||
          day.discharge?.length ||
          day.libido ||
          cycleImportNote(day, request.format, request.keepUnmatchedAsNotes)
      )
      .map((day) => day.date);
    if (loggedDates.length > 0) {
      await client.query(
        `INSERT INTO cycle_daily_entries (user_id, entry_date, product_usage)
         SELECT $1, d, '{}'::jsonb FROM unnest($2::date[]) AS t(d)
         ON CONFLICT (user_id, entry_date) DO NOTHING`,
        [userId, loggedDates]
      );
    }
    const existingRows = await client.query(
      `SELECT entry_date, flow_level, intercourse, notes, cervical_mucus,
              unusual_discharge, libido
         FROM cycle_daily_entries
        WHERE user_id = $1 AND entry_date = ANY($2::date[])
        FOR UPDATE`,
      [userId, dates]
    );
    const existing = new Map<string, ExistingLog>(
      (existingRows.rows as ExistingLog[]).map((row) => [
        dayOf(row.entry_date),
        row,
      ])
    );

    const logDates: string[] = [];
    const logFlow: (string | null)[] = [];
    const logIntercourse: (boolean | null)[] = [];
    const logProtected: (boolean | null)[] = [];
    const logNotes: (string | null)[] = [];
    const logMucus: (string | null)[] = [];
    // Arrays of differing lengths cannot be one SQL array, so comma-joined.
    const logDischarge: string[] = [];
    const logLibido: (number | null)[] = [];
    for (const day of days) {
      const current = existing.get(day.date);
      const note = cycleImportNote(
        day,
        request.format,
        request.keepUnmatchedAsNotes
      );
      let flow = current?.flow_level ?? null;
      let intercourse = current?.intercourse ?? null;
      let notes = current?.notes ?? null;
      let mucus = current?.cervical_mucus ?? null;
      let discharge = current?.unusual_discharge ?? [];
      let libido = current?.libido ?? null;
      let changed = false;
      let isProtected: boolean | null = null;

      if (day.flow) {
        if (flow === null) {
          flow = day.flow;
          counts.flowDays += 1;
          changed = true;
        } else {
          counts.keptExisting += 1;
        }
      }
      if (day.intercourse) {
        if (intercourse === null) {
          intercourse = true;
          isProtected = day.intercourse.protected;
          counts.intercourse += 1;
          changed = true;
        } else {
          counts.keptExisting += 1;
        }
      }
      if (note) {
        if (notes === null || notes.trim() === '') {
          notes = note;
          counts.notes += 1;
          changed = true;
        } else {
          counts.keptExisting += 1;
        }
      }
      if (day.cervicalMucus) {
        if (mucus === null) {
          mucus = day.cervicalMucus;
          counts.bodySigns += 1;
          changed = true;
        } else {
          counts.keptExisting += 1;
        }
      }
      if (day.discharge && day.discharge.length > 0) {
        if (discharge.length === 0) {
          discharge = day.discharge;
          counts.bodySigns += 1;
          changed = true;
        } else {
          counts.keptExisting += 1;
        }
      }
      if (day.libido) {
        if (libido === null) {
          libido = day.libido;
          counts.bodySigns += 1;
          changed = true;
        } else {
          counts.keptExisting += 1;
        }
      }
      if (!changed) continue;
      logDates.push(day.date);
      logFlow.push(flow);
      logIntercourse.push(intercourse);
      logProtected.push(isProtected);
      logNotes.push(notes);
      logMucus.push(mucus);
      logDischarge.push(discharge.join(','));
      logLibido.push(libido);
    }
    if (logDates.length > 0) {
      // Every row here was locked before it was read, so what was merged
      // above is what is written: what is "empty" is decided in one place.
      await client.query(
        `INSERT INTO cycle_daily_entries
           (user_id, entry_date, flow_level, intercourse, intercourse_protected,
            notes, cervical_mucus, unusual_discharge, libido, product_usage)
         SELECT $1, d, f, i, p, n, m, COALESCE(string_to_array(NULLIF(u, ''), ','), '{}'::text[]),
                l, '{}'::jsonb
           FROM unnest($2::date[], $3::text[], $4::boolean[], $5::boolean[], $6::text[],
                       $7::text[], $8::text[], $9::smallint[])
             AS t(d, f, i, p, n, m, u, l)
         ON CONFLICT (user_id, entry_date) DO UPDATE SET
           flow_level = EXCLUDED.flow_level,
           intercourse = EXCLUDED.intercourse,
           intercourse_protected = CASE
             WHEN cycle_daily_entries.intercourse IS NULL
               THEN EXCLUDED.intercourse_protected
             ELSE cycle_daily_entries.intercourse_protected
           END,
           notes = EXCLUDED.notes,
           cervical_mucus = EXCLUDED.cervical_mucus,
           unusual_discharge = EXCLUDED.unusual_discharge,
           libido = EXCLUDED.libido,
           updated_at = NOW()`,
        [
          userId,
          logDates,
          logFlow,
          logIntercourse,
          logProtected,
          logNotes,
          logMucus,
          logDischarge,
          logLibido,
        ]
      );
    }

    // --- Symptoms (symptom_entries, source 'cycle', like the cycle log) ---
    const symptomDates: string[] = [];
    const symptomNames: string[] = [];
    for (const day of days) {
      // A name listed twice for a day is one symptom.
      for (const name of new Set(day.symptoms)) {
        symptomDates.push(day.date);
        symptomNames.push(SYMPTOM_DISPLAY_NAME.get(name) ?? name);
      }
    }
    const customNames = new Map<string, string>();
    for (const day of days) {
      for (const display of new Set(day.customSymptoms ?? [])) {
        const trimmed = display.trim();
        if (!trimmed) continue;
        symptomDates.push(day.date);
        symptomNames.push(trimmed);
        customNames.set(trimmed.toLowerCase(), trimmed);
      }
    }
    if (customNames.size > 0) {
      // The person's own symptom, as the web cycle picker's "add" makes it
      // (lower-case name, typed display name); one already there is kept.
      await client.query(
        `INSERT INTO user_custom_symptoms (user_id, name, display_name)
         SELECT $1, n, d FROM unnest($2::text[], $3::text[]) AS t(n, d)
         ON CONFLICT (user_id, name) DO NOTHING`,
        [userId, [...customNames.keys()], [...customNames.values()]]
      );
      // An empty list shows every symptom; a chosen list gets the new ones.
      await client.query(
        `UPDATE user_cycle_display_preferences p
            SET visible_items = jsonb_set(
                  p.visible_items, '{enabled_items}',
                  (p.visible_items -> 'enabled_items') || (
                    SELECT COALESCE(jsonb_agg(n), '[]'::jsonb)
                      FROM unnest($2::text[]) AS n
                     WHERE NOT (p.visible_items -> 'enabled_items') ? n)),
                updated_at = NOW()
          WHERE p.user_id = $1 AND p.view_group = 'symptoms'
            AND jsonb_typeof(p.visible_items -> 'enabled_items') = 'array'
            AND jsonb_array_length(p.visible_items -> 'enabled_items') > 0
            AND EXISTS (
              SELECT 1 FROM unnest($2::text[]) AS n
               WHERE NOT (p.visible_items -> 'enabled_items') ? n)`,
        [userId, [...customNames.keys()]]
      );
    }
    if (symptomDates.length > 0) {
      const inserted = await client.query(
        `INSERT INTO symptom_entries
           (user_id, symptom_name_snapshot, entry_date, logged_at, source)
         SELECT $1, s, d, (d + time '12:00') AT TIME ZONE $4, 'cycle'
           FROM unnest($2::date[], $3::text[]) AS t(d, s)
          WHERE NOT EXISTS (
            SELECT 1 FROM symptom_entries e
             WHERE e.user_id = $1 AND e.entry_date = t.d
               AND lower(e.symptom_name_snapshot) = lower(t.s))`,
        [userId, symptomDates, symptomNames, timezone]
      );
      counts.symptoms = inserted.rowCount ?? 0;
      counts.keptExisting += symptomDates.length - counts.symptoms;
    }

    // --- Moods: one check-in a day, only on days with none ----------------
    const moodDays = days.filter((d) => d.moods.length > 0);
    if (moodDays.length > 0) {
      const inserted = await client.query(
        `INSERT INTO mood_entries
           (user_id, mood_tags, entry_date, entry_timestamp, source)
         SELECT $1, string_to_array(m, ','), d, (d + time '12:00') AT TIME ZONE $4, 'import'
           FROM unnest($2::date[], $3::text[]) AS t(d, m)
          WHERE NOT EXISTS (
            SELECT 1 FROM mood_entries e WHERE e.user_id = $1 AND e.entry_date = t.d)`,
        [
          userId,
          moodDays.map((d) => d.date),
          moodDays.map((d) => d.moods.join(',')),
          timezone,
        ]
      );
      counts.moods = inserted.rowCount ?? 0;
      counts.keptExisting += moodDays.length - counts.moods;
    }

    // --- Ovulation and pregnancy tests -------------------------------------
    const testDates: string[] = [];
    const testTypes: string[] = [];
    const testResults: string[] = [];
    for (const day of days) {
      if (day.opk) {
        testDates.push(day.date);
        testTypes.push('opk');
        testResults.push(day.opk);
      }
      if (day.pregnancyTest) {
        testDates.push(day.date);
        testTypes.push('hpt');
        testResults.push(day.pregnancyTest);
      }
    }
    if (testDates.length > 0) {
      const inserted = await client.query(
        `INSERT INTO cycle_test_entries (user_id, entry_date, tested_at, test_type, result)
         SELECT $1, d, (d + time '12:00') AT TIME ZONE $5, ty, r
           FROM unnest($2::date[], $3::text[], $4::text[]) AS t(d, ty, r)
          WHERE NOT EXISTS (
            SELECT 1 FROM cycle_test_entries e
             WHERE e.user_id = $1 AND e.entry_date = t.d AND e.test_type = t.ty)`,
        [userId, testDates, testTypes, testResults, timezone]
      );
      counts.tests = inserted.rowCount ?? 0;
      counts.keptExisting += testDates.length - counts.tests;
    }

    await client.query('COMMIT');
    return counts;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

export default { importCycleDays };
