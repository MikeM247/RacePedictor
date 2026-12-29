"use client";

import Image from "next/image";
import { useSyncExternalStore } from "react";
import styles from "./startup-splash.module.css";

const subscribe = () => () => {};

export function StartupSplash({ untilHydrated = false }: { untilHydrated?: boolean }) {
  // Home renders immediately on client navigation. Only cover its initial document.
  const hydrated = useSyncExternalStore(subscribe, () => true, () => false);
  if (untilHydrated && hydrated) return null;

  return (
    <div
      role="status"
      aria-label="Loading Race Predictor"
      className={styles.splash}
    >
      <Image
        src="/racepredictor-navy-512.png"
        alt=""
        width={512}
        height={512}
        preload
        unoptimized
        className={styles.image}
        onError={(event) => { event.currentTarget.style.visibility = "hidden"; }}
      />
      <strong aria-hidden="true">RACE<span>PREDICTOR</span></strong>
      <div aria-hidden="true" className={styles.track} />
    </div>
  );
}
