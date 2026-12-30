-- Move cycle data synced from Apple Health and Health Connect into the Cycle hub.
--
-- /api/health-data had no handler for menstruation_flow, menstruation_period,
-- intermenstrual_bleeding, ovulation_test and cervical_mucus, so they were kept
-- as custom measurements holding the platform's own enum numbers, and the Cycle
-- hub never saw them. healthDataHandlers.ts now saves them through the cycle
-- import (#1819); this moves what was already synced, then removes the moved
-- rows and the categories left empty.
--
-- It follows the import's rule: a day already in the Cycle log keeps its flow
-- and cervical mucus, a day that already has an ovulation test gets none, and
-- a day that already has the Spotting symptom gets it once.
-- The value maps are the ones parseHealthCycleRecords uses
-- (shared/src/cycle/import.ts):
--   flow    HealthKit 1 unspecified -> medium, 2 light, 3 medium, 4 heavy,
--           5 none; Health Connect 0 unknown -> medium, 1 light, 2 medium,
--           3 heavy; a period day -> medium. Per day a flow record wins over
--           a period day, and the heavier level wins within one kind.
--   spotting intermenstrual bleeding -> the cycle symptom "Spotting", never a
--           flow level: any flow counts as a period day and would start a
--           cycle in the middle of one.
--   mucus   1 dry, 2 sticky, 3 creamy, 4 watery, 5 egg-white (both platforms).
--   opk     HealthKit 1 negative, 2 peak (LH surge), 4 high (estrogen surge);
--           Health Connect 1 peak (positive), 2 high, 3 negative.
-- Values that mean nothing to the Cycle hub (an inconclusive test, unusual
-- mucus, other sources) stay where they are. basal_body_temperature is not
-- touched: the cycle log reads it from its custom category.
--
-- Values are text; a value is only read when it is one digit (optionally
-- written as "1.0"), so no cast can fail. A profile timezone PostgreSQL does
-- not know falls back to UTC. Each statement stands alone (no temp table):
-- the migration runner executes the file as a single simple query. Running it
-- again finds nothing left to move.

-- Daily log: flow and cervical mucus, only where the day has none.
INSERT INTO public.cycle_daily_entries (user_id, entry_date, flow_level, cervical_mucus)
SELECT COALESCE(f.user_id, m.user_id), COALESCE(f.entry_date, m.entry_date), f.flow_level, m.cervical_mucus
FROM (
    SELECT DISTINCT ON (d.user_id, d.entry_date) d.user_id, d.entry_date, d.flow_level
    FROM (
        SELECT cm.user_id, cm.entry_date,
               CASE
                   WHEN cc.name = 'menstruation_period' THEN 'medium'
                   WHEN cm.source = 'HealthKit' THEN
                       CASE left(cm.value, 1) WHEN '1' THEN 'medium' WHEN '2' THEN 'light'
                                              WHEN '3' THEN 'medium' WHEN '4' THEN 'heavy' END
                   ELSE
                       CASE left(cm.value, 1) WHEN '0' THEN 'medium' WHEN '1' THEN 'light'
                                              WHEN '2' THEN 'medium' WHEN '3' THEN 'heavy' END
               END AS flow_level,
               CASE cc.name WHEN 'menstruation_flow' THEN 2 ELSE 1 END AS kind_rank
        FROM public.custom_measurements cm
        JOIN public.custom_categories cc ON cc.id = cm.category_id
        WHERE cm.source IN ('HealthKit', 'Health Connect')
          AND cc.name IN ('menstruation_flow', 'menstruation_period')
          AND cm.value ~ '^[0-9](\.0+)?$'
    ) d
    WHERE d.flow_level IS NOT NULL
    ORDER BY d.user_id, d.entry_date, d.kind_rank DESC,
             CASE d.flow_level WHEN 'heavy' THEN 3 WHEN 'medium' THEN 2 WHEN 'light' THEN 1 ELSE 0 END DESC
) f
FULL JOIN (
    SELECT DISTINCT ON (cm.user_id, cm.entry_date) cm.user_id, cm.entry_date,
           CASE left(cm.value, 1) WHEN '1' THEN 'dry' WHEN '2' THEN 'sticky' WHEN '3' THEN 'creamy'
                                  WHEN '4' THEN 'watery' WHEN '5' THEN 'egg-white' END AS cervical_mucus
    FROM public.custom_measurements cm
    JOIN public.custom_categories cc ON cc.id = cm.category_id
    WHERE cm.source IN ('HealthKit', 'Health Connect')
      AND cc.name = 'cervical_mucus'
      AND cm.value ~ '^[1-5](\.0+)?$'
    ORDER BY cm.user_id, cm.entry_date, cm.entry_timestamp DESC
) m ON m.user_id = f.user_id AND m.entry_date = f.entry_date
ON CONFLICT (user_id, entry_date) DO UPDATE SET
    flow_level = COALESCE(public.cycle_daily_entries.flow_level, EXCLUDED.flow_level),
    cervical_mucus = COALESCE(public.cycle_daily_entries.cervical_mucus, EXCLUDED.cervical_mucus),
    updated_at = now()
WHERE (public.cycle_daily_entries.flow_level IS NULL AND EXCLUDED.flow_level IS NOT NULL)
   OR (public.cycle_daily_entries.cervical_mucus IS NULL AND EXCLUDED.cervical_mucus IS NOT NULL);

-- Spotting: the cycle symptom, at noon in the person's timezone, as the cycle
-- import logs it (symptom_entries, source 'cycle'), on days without it.
INSERT INTO public.symptom_entries (user_id, symptom_name_snapshot, entry_date, logged_at, source)
SELECT s.user_id, 'Spotting', s.entry_date,
       (s.entry_date + time '12:00') AT TIME ZONE COALESCE(
           (SELECT tz.name FROM pg_timezone_names tz
             JOIN public.user_preferences up ON up.timezone = tz.name
            WHERE up.user_id = s.user_id LIMIT 1),
           'UTC'),
       'cycle'
FROM (
    SELECT DISTINCT cm.user_id, cm.entry_date
    FROM public.custom_measurements cm
    JOIN public.custom_categories cc ON cc.id = cm.category_id
    WHERE cm.source IN ('HealthKit', 'Health Connect')
      AND cc.name = 'intermenstrual_bleeding'
      AND cm.value ~ '^[0-9](\.0+)?$'
) s
WHERE NOT EXISTS (
    SELECT 1 FROM public.symptom_entries e
     WHERE e.user_id = s.user_id AND e.entry_date = s.entry_date
       AND lower(e.symptom_name_snapshot) = 'spotting');

-- Ovulation tests, at noon in the person's timezone, on days without one.
INSERT INTO public.cycle_test_entries (user_id, entry_date, tested_at, test_type, result)
SELECT o.user_id, o.entry_date,
       (o.entry_date + time '12:00') AT TIME ZONE COALESCE(
           (SELECT tz.name FROM pg_timezone_names tz
             JOIN public.user_preferences up ON up.timezone = tz.name
            WHERE up.user_id = o.user_id LIMIT 1),
           'UTC'),
       'opk', o.result
FROM (
    SELECT DISTINCT ON (d.user_id, d.entry_date) d.user_id, d.entry_date, d.result
    FROM (
        SELECT cm.user_id, cm.entry_date, cm.entry_timestamp,
               CASE
                   WHEN cm.source = 'HealthKit' THEN
                       CASE left(cm.value, 1) WHEN '1' THEN 'negative' WHEN '2' THEN 'peak' WHEN '4' THEN 'high' END
                   ELSE
                       CASE left(cm.value, 1) WHEN '1' THEN 'peak' WHEN '2' THEN 'high' WHEN '3' THEN 'negative' END
               END AS result
        FROM public.custom_measurements cm
        JOIN public.custom_categories cc ON cc.id = cm.category_id
        WHERE cm.source IN ('HealthKit', 'Health Connect')
          AND cc.name = 'ovulation_test'
          AND cm.value ~ '^[0-9](\.0+)?$'
    ) d
    WHERE d.result IS NOT NULL
    ORDER BY d.user_id, d.entry_date, d.entry_timestamp DESC
) o
WHERE NOT EXISTS (
    SELECT 1 FROM public.cycle_test_entries e
     WHERE e.user_id = o.user_id AND e.entry_date = o.entry_date AND e.test_type = 'opk');

-- Remove what was moved above (and HealthKit "no flow" days, which say nothing).
DELETE FROM public.custom_measurements cm
USING public.custom_categories cc
WHERE cc.id = cm.category_id
  AND cm.source IN ('HealthKit', 'Health Connect')
  AND cm.value ~ '^[0-9](\.0+)?$'
  AND (
      cc.name IN ('menstruation_period', 'intermenstrual_bleeding')
      OR (cc.name = 'menstruation_flow' AND cm.source = 'HealthKit' AND left(cm.value, 1) IN ('1', '2', '3', '4', '5'))
      OR (cc.name = 'menstruation_flow' AND cm.source = 'Health Connect' AND left(cm.value, 1) IN ('0', '1', '2', '3'))
      OR (cc.name = 'cervical_mucus' AND left(cm.value, 1) IN ('1', '2', '3', '4', '5'))
      OR (cc.name = 'ovulation_test' AND cm.source = 'HealthKit' AND left(cm.value, 1) IN ('1', '2', '4'))
      OR (cc.name = 'ovulation_test' AND cm.source = 'Health Connect' AND left(cm.value, 1) IN ('1', '2', '3'))
  );

-- Those categories, once nothing is left in them.
DELETE FROM public.custom_categories cc
WHERE cc.name IN ('menstruation_flow', 'menstruation_period', 'intermenstrual_bleeding', 'ovulation_test', 'cervical_mucus')
  AND NOT EXISTS (SELECT 1 FROM public.custom_measurements cm WHERE cm.category_id = cc.id);
