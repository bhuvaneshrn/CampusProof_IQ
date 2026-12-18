import React, { useEffect, useRef, useState } from 'react';
import { Clock } from 'lucide-react';

export const fmtClock = (secs: number) => {
  const s = Math.max(0, Math.floor(secs));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
};

/**
 * Counts down to `deadlineMs` (epoch ms, from the server's remaining seconds) and calls `onExpire` once at zero.
 * Pass null to pause. Returns whole seconds left.
 */
export function useCountdown(deadlineMs: number | null, onExpire?: () => void): number | null {
  const [left, setLeft] = useState<number | null>(deadlineMs === null ? null : Math.max(0, Math.ceil((deadlineMs - Date.now()) / 1000)));
  const fired = useRef(false);
  const expireRef = useRef(onExpire);
  expireRef.current = onExpire;

  useEffect(() => {
    fired.current = false;
    if (deadlineMs === null) {
      setLeft(null);
      return;
    }
    const tick = () => {
      const secs = Math.max(0, Math.ceil((deadlineMs - Date.now()) / 1000));
      setLeft(secs);
      if (secs === 0 && !fired.current) {
        fired.current = true;
        expireRef.current?.();
      }
    };
    tick();
    const id = window.setInterval(tick, 500);
    return () => window.clearInterval(id);
  }, [deadlineMs]);

  return left;
}

/** Pill showing the time left; turns red in the last 5 minutes and again, louder, in the last minute. */
export const TimerPill: React.FC<{ seconds: number | null; label?: string }> = ({ seconds, label = 'Time left' }) => {
  if (seconds === null) return null;
  const tone = seconds <= 60 ? 'semantic-status-surface--error animate-pulse' : seconds <= 300 ? 'semantic-status-surface--warning' : 'semantic-status-surface--neutral';
  return (
    <span
      role="timer"
      aria-label={`${label} ${fmtClock(seconds)}`}
      className={`semantic-status-label inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold tabular-nums ${tone}`}
    >
      <Clock aria-hidden="true" className="h-3.5 w-3.5" /> {label}: {fmtClock(seconds)}
    </span>
  );
};
