import type { ActivityDetail } from "../../../../packages/core/src/contracts/activity";
import { measuredGain, periods, runSports } from "../../../../packages/core/src/services/elevation-history";
import styles from "./elevation-dials.module.css";

export function runGain(activity: ActivityDetail) {
  return runSports.includes(activity.sport) ? measuredGain(activity) : activity.elevationGainM;
}

function comparison(current: number | null, average: number | null, gain: number | null) {
  if (current === null) return gain === null ? "Gain unavailable" : "Distance unavailable";
  if (average === null) return "No comparison";
  const delta = current - average;
  if (delta === 0) return "Same as average";
  return `${Math.abs(delta) < 0.05 ? "<0.1" : Math.abs(delta).toFixed(1)} mtr/km ${delta > 0 ? "hillier" : "flatter"}`;
}

function Dial({ current, average, max }: { current: number | null; average: number | null; max: number }) {
  const turn = (value: number) => `rotate(${180 * value / max - 90} 110 115)`;
  const arc = "M22 115 A88 88 0 0 1 198 115";
  const text = current === null ? "—" : current.toFixed(1);
  return <svg viewBox="0 0 220 194" aria-hidden="true">
    <path d={arc} fill="none" stroke="#29465a" strokeWidth="11" strokeLinecap="round"/>
    {average !== null && <>
      <path d={arc} fill="none" pathLength={max} stroke="#71e2ff" strokeWidth="11" strokeLinecap="round" strokeDasharray={`${average} ${max + 1}`}/>
      <circle cx="110" cy="27" r="6" transform={turn(average)} fill="#71e2ff" stroke="#091926" strokeWidth="2"/>
    </>}
    {current !== null && <g transform={turn(current)} fill="#c2acff">
      <path d="M110 35 L115 115 H105 Z"/>
      <circle cx="110" cy="115" r="8" stroke="#091926" strokeWidth="2"/>
      <circle cx="110" cy="115" r="3" fill="#302551"/>
    </g>}
    <path d="M110 13 V45" transform={turn(15)} stroke="#ffd17a" strokeWidth="4" strokeLinecap="round" strokeDasharray="0 7"/>
    <g textAnchor="middle" fontSize="16" fill="#b8ccdb">
      <text x="22" y="140">0</text><text x="198" y="140">{max}</text>
      <text x="110" y="159" fontSize={Math.min(37, 185 / text.length)} fontWeight="bold" fill="#c9b5ff">{text}</text>
      <text x="110" y="181">mtr/km</text>
    </g>
  </svg>;
}

export function ElevationDials({ activity }: { activity: ActivityDetail }) {
  if (!runSports.includes(activity.sport)) return null;
  const gain = runGain(activity);
  const current = gain !== null && activity.distanceM > 0 ? gain * 1000 / activity.distanceM : null;
  const history = activity.elevationHistory;
  const max = Math.ceil(Math.max(20, current ?? 0, ...(history ?? []).map(row => row.average ?? 0)) / 5) * 5;
  return <section className={styles.panel} aria-label="Elevation gain per kilometre">
    <div className={styles.row}>
      <div><h3>Elevation gain per kilometre</h3><p>This run compared with your previous runs</p></div>
      <div className={styles.key}>
        <span><i className={styles.current}/>This run</span>
        <span><i/>Average</span>
        <span><i className={styles.ref}/>15 mtr/km</span>
      </div>
    </div>
    <div className={styles.dials}>
      {periods.map(months => {
        const row = history?.find(item => item.months === months);
        const average = row?.count ? row.average : null;
        return <figure key={months}>
          <h4>{months} {months === 1 ? "month" : "months"}</h4>
          <Dial current={current} average={average} max={max}/>
          <figcaption>
            <span className={styles.sr}>This run {current === null ? "unavailable" : current.toFixed(1) + " mtr/km"}. </span>
            {!row ? "History unavailable" : average === null ? "Insufficient history" : <>Avg <b>{average.toFixed(1)} mtr/km</b></>}
            <strong>{comparison(current, average, gain)}</strong>
            {row && <span>{row.count ? `${row.count} prior run${row.count === 1 ? "" : "s"}` : "No eligible runs"}</span>}
          </figcaption>
        </figure>;
      })}
    </div>
    <div className={styles.note}><i className={styles.ref}/><p><b>15 mtr/km</b> is a weekly climbing reference. It doesn’t grade this run or predict injury.</p></div>
    <details>
      <summary>How are the averages calculated?</summary>
      <p>For each period before {(activity.localOccurredAt || activity.occurredAt).slice(0, 10)}, divide total elevation gain by total kilometres across eligible runs. This run and others on the same day are excluded. A confirmed zero counts. Missing gain and invalid distances are left out.</p>
    </details>
  </section>;
}
