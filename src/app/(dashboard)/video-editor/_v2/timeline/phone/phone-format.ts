/** Short time and duration formatting for the phone editor. */

/** `0:08.1` — tenths of a second for live playhead time. */
export function formatClockTenths(ms: number): string {
  const tenths = Math.max(0, Math.floor(ms / 100 + 1e-6));
  const minutes = Math.floor(tenths / 600);
  const seconds = ((tenths % 600) / 10).toFixed(1).padStart(4, "0");
  return `${minutes}:${seconds}`;
}

/** `0:18` — whole seconds for durations and list timestamps. */
export function formatMinutesSeconds(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1_000 + 1e-6));
  const minutes = Math.floor(totalSec / 60);
  const seconds = String(totalSec % 60).padStart(2, "0");
  return `${minutes}:${seconds}`;
}

/** `3.0` — duration in seconds rounded to one decimal. */
export function formatSecondsOneDecimal(ms: number): string {
  return (Math.round(Math.max(0, ms) / 100) / 10).toFixed(1);
}
