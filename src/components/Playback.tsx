import { useEffect, useState, type ChangeEvent, type Dispatch, type SetStateAction } from 'react';
import { advanceTime, formatTime } from '../day.ts';

interface PlaybackProps {
  minute: number;
  onMinuteChange: Dispatch<SetStateAction<number>>;
}

export default function Playback({ minute, onMinuteChange }: PlaybackProps) {
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const time = formatTime(minute);
  const action = playing ? 'Pause day' : 'Play day';

  useEffect(() => {
    if (!playing) return;
    let previousFrame = performance.now();
    let frame: number;

    function tick(now: number) {
      const elapsed = Math.max(0, now - previousFrame) / 1000;
      previousFrame = now;
      onMinuteChange((current) => advanceTime(current, elapsed, 30 * speed));
      frame = requestAnimationFrame(tick);
    }

    function pauseWhenHidden() {
      if (document.hidden) setPlaying(false);
    }

    frame = requestAnimationFrame(tick);
    document.addEventListener('visibilitychange', pauseWhenHidden);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('visibilitychange', pauseWhenHidden);
    };
  }, [playing, speed, onMinuteChange]);

  function scrub(event: ChangeEvent<HTMLInputElement>) {
    setPlaying(false);
    onMinuteChange(event.currentTarget.valueAsNumber);
  }

  return (
    <section
      aria-label="Daylight playback"
      className="grid w-full max-w-3xl min-w-0 grid-cols-[auto_auto_1fr_auto] items-center gap-x-6
                 rounded-3xl bg-white/95 p-4 text-ink shadow-panel
                 phone:grid-cols-[auto_auto_1fr] phone:gap-x-4 phone:gap-y-2 short:gap-x-3 short:p-2"
    >
      <button
        type="button"
        className="grid size-13 place-items-center rounded-full bg-accent text-white hover:brightness-95 phone:size-11 short:size-11"
        aria-label={action}
        title={action}
        onClick={() => setPlaying(!playing)}
      >
        <svg viewBox="0 0 24 24" className="size-6 fill-current" aria-hidden="true">
          {playing ? (
            <path d="M5 4h5v16H5zm9 0h5v16h-5z" />
          ) : (
            <path d="M7 4.8v14.4a1 1 0 0 0 1.52.85l12-7.2a1 1 0 0 0 0-1.7l-12-7.2A1 1 0 0 0 7 4.8Z" />
          )}
        </svg>
      </button>
      <div className="grid">
        <time className="text-2xl leading-tight font-semibold tracking-tight tabular-nums phone:text-xl short:text-lg">
          {time}
        </time>
        <span className="text-xs text-muted">Solar time</span>
      </div>
      <div className="@container min-w-0 phone:order-last phone:col-span-full">
        <input
          type="range"
          className="timeline block h-8 w-full cursor-pointer appearance-none"
          aria-label="Solar time"
          aria-valuetext={time}
          min="0"
          max="1439"
          value={minute}
          onChange={scrub}
        />
        <ol className="flex justify-between text-xs text-muted tabular-nums" aria-hidden="true">
          {['00', '06', '12', '18', '24'].map((hour) => (
            <li key={hour} className="@max-[7rem]:even:hidden">
              {hour}
            </li>
          ))}
        </ol>
      </div>
      <label className="relative justify-self-end">
        <select
          className="h-11 appearance-none rounded-xl bg-ink/5 pr-7 pl-3 text-center text-sm font-semibold hover:bg-ink/10"
          aria-label="Playback speed"
          title="Playback speed"
          value={speed}
          onChange={(event) => setSpeed(Number(event.target.value))}
        >
          {[0.5, 1, 2, 4].map((rate) => (
            <option key={rate} value={rate}>
              {rate}×
            </option>
          ))}
        </select>
        <svg
          viewBox="0 0 24 24"
          className="pointer-events-none absolute top-3.5 right-2 size-4 fill-none stroke-current"
          strokeWidth="2"
          aria-hidden="true"
        >
          <path d="m6 9 6 6 6-6" />
        </svg>
      </label>
    </section>
  );
}
