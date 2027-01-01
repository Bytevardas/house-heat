import type { CSSProperties } from 'react';
import { formatTime } from '../day.ts';

interface PlaybackProps {
  solar: boolean;
  sunrise: number;
  sunset: number;
  minute: number;
  second: number;
  day: number;
  pending: { day: number; minute: number } | null;
  speed: number;
  playing: boolean;
  disabled: boolean;
  onSeek: (minute: number) => void;
  onPlay: () => void;
  onSpeed: (speed: number) => void;
  onRestart: () => void;
}

export default function Playback({
  minute,
  solar,
  sunrise,
  sunset,
  second,
  day,
  pending,
  speed,
  playing,
  disabled,
  onSeek,
  onPlay,
  onSpeed,
  onRestart,
}: PlaybackProps) {
  const daylight: CSSProperties & { '--sunrise': string; '--sunset': string } = {
    '--sunrise': `${(sunrise * 100) / 24}%`,
    '--sunset': `${(sunset * 100) / 24}%`,
  };
  const action = playing ? 'Pause day' : 'Play day';
  const time = formatTime(minute);
  const targetDay = pending?.day ?? day;
  const targetTime = pending ? formatTime(pending.minute) : time;
  const destination = targetDay === day ? targetTime : `Day ${targetDay} ${targetTime}`;
  return (
    <section
      aria-label="Simulation playback"
      className="playback grid w-full max-w-3xl min-w-0 grid-cols-[auto_auto_1fr_auto_auto] items-center gap-x-6
                 rounded-3xl bg-white/95 p-4 text-ink shadow-panel
                 phone:grid-cols-[auto_auto_1fr_auto] phone:gap-x-2 phone:gap-y-2 short:gap-x-3 short:p-2"
    >
      <button
        type="button"
        className="grid size-13 place-items-center rounded-full bg-accent text-white hover:brightness-95 phone:size-11 short:size-11"
        aria-label={action}
        title={action}
        disabled={disabled}
        onClick={onPlay}
      >
        <svg viewBox="0 0 24 24" className="size-6 fill-current" aria-hidden="true">
          {playing ? (
            <path d="M5 4h5v16H5zm9 0h5v16h-5z" />
          ) : (
            <path d="M7 4.8v14.4a1 1 0 0 0 1.52.85l12-7.2a1 1 0 0 0 0-1.7l-12-7.2A1 1 0 0 0 7 4.8Z" />
          )}
        </svg>
      </button>
      <div className="clock grid" data-next-day={targetDay !== day || undefined}>
        <time className="text-2xl leading-tight font-semibold tracking-tight tabular-nums phone:text-xl short:text-lg">
          {time}
          <span className="text-sm">:{String(second).padStart(2, '0')}</span>
        </time>
        <span className="text-xs whitespace-nowrap text-muted tabular-nums">
          Day {day} {pending ? '→' : day > 1 ? '· Repeat' : solar ? '· Solar' : '· Local'}{' '}
          {pending && <span>{destination}</span>}
        </span>
      </div>
      <div className="@container min-w-0 phone:order-last phone:col-span-full">
        <input
          type="range"
          className="timeline -my-1.5 block h-11 w-full cursor-pointer appearance-none"
          aria-label={solar ? 'Solar time' : 'Local time'}
          style={daylight}
          aria-valuetext={`Day ${targetDay}, ${targetTime}`}
          min="0"
          max="1439"
          value={pending?.minute ?? minute}
          disabled={disabled}
          onChange={(event) => onSeek(event.currentTarget.valueAsNumber)}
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
          disabled={disabled}
          onChange={(event) => onSpeed(Number(event.target.value))}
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
      <button
        type="button"
        className="grid size-11 place-items-center rounded-xl hover:bg-ink/5"
        aria-label="Restart simulation"
        title="Restart at midnight on day 1, closed with AC off"
        disabled={disabled}
        onClick={onRestart}
      >
        <svg
          viewBox="0 0 24 24"
          className="size-5 fill-none stroke-current"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M3 5v6h6M3.3 11a9 9 0 1 1 1.8 6.8M12 7v5l3 2" />
        </svg>
      </button>
    </section>
  );
}
