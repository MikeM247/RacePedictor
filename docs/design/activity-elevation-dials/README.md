# Activity detail · Elevation gain per kilometre

**Design review only.** Synthetic examples for the elevation comparison below Run at a glance. The summary keeps total ascent. The proposal leaves the rest of the activity record and plan matching alone.

![Desktop mockup with four elevation dials](history-1440.png)

| Example | Desktop | Phone |
|---|---|---|
| 84 m over 8 km, compared with earlier runs | [1440 px](history-1440.png) | [390 px](history-390.png) |
| No recent history, two older runs | [1440 px](limited-1440.png) | [390 px](limited-390.png) |
| No eligible history | [1440 px](empty-1440.png) | [390 px](empty-390.png) |
| Confirmed zero ascent | [1440 px](zero-1440.png) | [390 px](zero-390.png) |
| Ascent unknown | [1440 px](unknown-1440.png) | [390 px](unknown-390.png) |

Download [the standalone prototype](index.html) to switch examples and open the calculation notes. The sample selector belongs only to the review. No network or account access is needed.

## Reading the dials

- The purple needle and number beneath it show the selected run. The cyan arc, dot and labelled average show the rolling benchmark. Text describes flatter, hillier or equal terrain without scoring the runner.
- Each dotted amber mark means **15 mtr/km**. It gives context for weekly climbing density. It carries no workout grade or injury prediction.
- All four dials share one scale. The samples use 0–20 mtr/km. For larger values, raise all four maxima together to the next multiple of five that accommodates the highest reading. Reposition the 15 marker accordingly.
- The row becomes a two-by-two grid on phones and a single column below 356 px.

## Proposed measurement rules

Use the activity’s saved local date. Each window starts 1, 3, 6 or 12 calendar months earlier, clamping to month end when necessary, and ends before the selected date. This excludes the selected run and avoids later data leaking into old records. This date-based proposal also omits earlier runs on the same day.

For each period, divide summed ascent in metres by summed kilometres across distinct eligible runs. Include finite positive distances and known, nonnegative ascent only. Count a verified zero. Treat an unverified placeholder zero as missing. Round only for display.

Show the eligible count with each benchmark. The proposal uses every eligible run without a minimum sample threshold. With no eligible runs, keep the selected run’s needle when available, omit the cyan marker and comparison and display “Insufficient history”. With unknown selected gain or invalid distance, keep historical values and omit the purple needle, selected reading and comparison.

## Design checks

Chromium rendered all five states at 320, 390, 768 and 1440 px. All 20 views showed four reference marks and fit horizontally. The calculation disclosure opened by keyboard. The fixed-date mockups illustrate presentation only.
