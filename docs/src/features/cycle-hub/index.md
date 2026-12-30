# Period & Cycle Hub

Track a menstrual cycle, fertility, or a pregnancy. The Cycle Hub is off until you turn it on.

![Today's log on the Cycle Hub](/screenshots/cycle/today-log.png)

## Turn it on

**Settings → Profile & Account → Features → Cycle tracking** is one switch for the website and the app. Finishing onboarding with **Female** as your sex also turns it on, unless you had already set it. Changing your sex later does not change it.

The first time, it asks a few questions to set it up. Turning it off later only hides it, and your history comes back when you turn it on again. If you open the Cycle tab while it is off, a short notice offers **Turn on**.

While it is off, cycle data also leaves the other places it showed: the cycle symptoms in the symptom history and calendars, and the cycle column of the symptoms CSV.

## Set it up and log a day

1. Open **Settings → Wellness → Cycle & Pregnancy**.
2. Choose a **Tracker Mode**.
3. Press **Save Preferences**. The pick is a draft until you save it.
4. Open **Cycle** in the top bar. The page opens on the **Log** tab.
5. Pick today's date with the arrows, then choose **Flow**.

The tiles above the log fill in: **Next period**, **Ovulation**, **Cycle length**, **Cycle avg**, **Period avg** and **Prediction**. A prediction shows **low** until enough cycles are logged, so the first weeks look empty by design.

If it does not work, the **Cycle** tab is missing. Then check the switch in **Settings → Profile & Account → Features**. If the tiles stay empty, log at least one period start and end date with **Flow** or **Edit Periods**.

## Settings

**Settings → Wellness → Cycle & Pregnancy** holds:

| Setting                                                              | What it does                                                                                                    |
| -------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| **Tracker Mode**                                                     | **Standard Cycle**, **Trying to Conceive (TTC)**, **Pregnancy Tracking**, **Postpartum** or **Menopause-aware** |
| **Average Cycle Length (days)** and **Average Period Length (days)** | Used when your history is thin                                                                                  |
| **Birth Control**                                                    | Calibrates the predictions                                                                                      |
| **Terminology**                                                      | The words the hub uses for a period and a cycle                                                                 |
| **Discreet mode**                                                    | Renames the hub **Wellness** and uses a neutral icon                                                            |

See [Tracking modes](/features/cycle-hub/modes-comparison) for what each mode adds.

## Today's log

**Today's log** records the day:

- **Flow**, in four levels: spotting, light, medium, heavy. It sets the period start and end dates.
- **Basal body temperature**, to two decimals, for ovulation detection.
- **Ovulation and fertile window**, estimated from your logs and your history.
- **Symptoms** from the 80 built-in ones, **moods**, **medications** and **sex**, with a protected or unprotected tag.
- **Sleep, water, weight and energy**. A header shows today's water, sleep and weight.

## From Apple Health and Health Connect

When the app syncs your phone's health data, cycle records land in the Cycle Hub, not in custom measurements:

| From the phone                        | In the Cycle Hub                                                                       |
| ------------------------------------- | -------------------------------------------------------------------------------------- |
| Menstrual flow, period days           | **Flow** (a flow level wins over a plain period day)                                   |
| Spotting (intermenstrual bleeding)    | The **Spotting** symptom, so it never starts a new cycle                               |
| Ovulation test                        | An ovulation test (negative, high or peak); an inconclusive one goes in the day's note |
| Cervical mucus                        | **Cervical mucus**                                                                     |
| Cycle Tracking symptoms (iPhone only) | **Symptoms**, matched to the built-in ones                                             |

Turn the ones you want on in the app's **Sync** settings, under **Reproductive**. **Cycle Symptoms** reads the symptoms the Health app's Cycle Tracking offers. Bladder incontinence, hair loss, sleep changes and vaginal dryness have no built-in symptom, so the first sync adds each as your own cycle symptom. Health Connect has no symptoms to read.

A day already in your log keeps what you logged, and a later change in the Health app does not change it. Basal body temperature stays a custom measurement, which the log reads.

## Calendar

The **Calendar** tab shows period history, predicted periods and the fertile window on a month grid. The pencil button (**Edit periods**) paint-logs or erases period days in bulk. **Cycle history** lists your past cycles on a track, and lets you exclude an outlier or add an older cycle by hand.

Period and ovulation reminders are not built yet. They need a background notification service.

Next step: [Cycle Insights](/features/cycle-hub/insights) to carry on from here.
