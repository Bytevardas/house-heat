import { useRef } from 'react';
import { formatTime } from '../day.ts';
import { dayLabel, demo, weatherDays, type WeatherDay } from '../weather.ts';
import type { Conditions } from '../simulation/solver.ts';

const cities = [...new Set(weatherDays.map((day) => day.city))];
const dates = [...new Set(weatherDays.map(dayLabel))];

interface PickerProps {
  day: WeatherDay;
  historyDays: number;
  loading?: WeatherDay;
  rejected: WeatherDay | null;
  onDismiss: () => void;
  conditions?: Conditions;
  onSelect: (day: WeatherDay) => void;
  onOpen: () => void;
}

function sunlight({ sunrise, sunset, east, north, up }: Conditions) {
  const hours = [sunrise, sunset].map((h) => formatTime(Math.round(h * 60))).join('–');
  const elevation = (Math.asin(up) * 180) / Math.PI;
  const azimuth = ((Math.atan2(east, north) * 180) / Math.PI + 360) % 360;
  const position =
    up > 0
      ? `Sun ${elevation.toFixed(1)}° high · Bearing ${Math.round(azimuth) % 360}°`
      : 'Sun below horizon';
  return `Daylight ${hours} · ${position}`;
}

export default function WeatherPicker({
  day,
  historyDays,
  loading,
  rejected,
  onDismiss,
  conditions,
  onSelect,
  onOpen,
}: PickerProps) {
  const dialog = useRef<HTMLDialogElement>(null);

  function choose(candidate: WeatherDay) {
    dialog.current?.close();
    onSelect(candidate);
  }

  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        className="location pointer-events-auto -ml-2 flex min-h-11 items-center gap-1.5 rounded-xl px-2 text-sm whitespace-nowrap tabular-nums hover:bg-white/20 phone:text-xs short:text-xs"
        onClick={() => {
          onOpen();
          dialog.current?.showModal();
          const selected = dialog.current?.querySelector<HTMLButtonElement>('[aria-pressed=true]');
          selected?.focus({ preventScroll: true });
          selected?.scrollIntoView({ block: 'nearest' });
        }}
      >
        <span className="sr-only">Location and weather, </span>
        <svg
          viewBox="0 0 24 24"
          className="size-4 fill-none stroke-current"
          strokeWidth="1.8"
          aria-hidden="true"
        >
          <path d="M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0Z" />
          <circle cx="12" cy="10" r="2.5" />
        </svg>
        <b className="font-semibold">{day.city}</b> · {dayLabel(day)}
        {conditions && (
          <>
            {' '}
            · <span className="sr-only">Outside </span>
            {conditions.outdoorC.toFixed(1)} °C
          </>
        )}
        <svg
          viewBox="0 0 20 20"
          className="size-4 fill-none stroke-current"
          strokeWidth="1.7"
          aria-hidden="true"
        >
          <path d="m5 8 5 5 5-5" />
        </svg>
      </button>
      <div
        role="status"
        className="fixed top-1/2 left-1/2 z-20 w-max max-w-[90vw] -translate-1/2 rounded-xl bg-ink px-3 py-2 text-xs text-white shadow-panel empty:hidden"
      >
        {loading ? (
          `Calculating ${loading.city} · ${dayLabel(loading)}…`
        ) : rejected ? (
          <>
            Couldn’t load {rejected.city} · {dayLabel(rejected)}.{' '}
            <button
              type="button"
              className="pointer-events-auto min-h-11 px-2 underline"
              onClick={onDismiss}
            >
              Dismiss
            </button>
          </>
        ) : null}
      </div>
      <dialog
        ref={dialog}
        aria-labelledby="weather-heading"
        className="pointer-events-auto m-auto max-h-[94dvh] w-[min(24rem,94vw)] scroll-pt-10 scroll-pb-4 rounded-3xl bg-white px-5 pb-5 text-sm text-ink shadow-xl backdrop:bg-ink/25 max-[360px]:px-3 max-[360px]:pb-3"
        closedby="any"
        aria-describedby="weather-reset"
      >
        <div className="flex items-center justify-between pt-5 max-[360px]:pt-3">
          <h2 id="weather-heading" className="text-xl font-semibold tracking-tight">
            Location &amp; weather
          </h2>
          <button
            type="button"
            className="grid size-11 place-items-center rounded-xl hover:bg-ink/5"
            aria-label="Close weather"
            onClick={() => dialog.current?.close()}
          >
            <svg
              className="size-5 fill-none stroke-current"
              viewBox="0 0 24 24"
              strokeWidth="2"
              aria-hidden="true"
            >
              <path d="M5 5l14 14M19 5 5 19" />
            </svg>
          </button>
        </div>
        <p id="weather-reset" className="text-xs leading-relaxed text-muted">
          Historical days start after {historyDays === 1 ? 'one day' : `${historyDays} days`} of
          local weather with exterior openings shut and AC off. Switching keeps the time and applies
          your settings from midnight on day 1. Weather repeats daily.
        </p>
        <div className="my-4 grid grid-cols-[auto_1fr_1fr] items-center gap-1.5 tabular-nums">
          <div className="sticky top-0 z-10 col-span-full grid grid-cols-subgrid bg-white py-2 text-xs">
            <span className="text-muted">Low / high</span>
            {dates.map((date) => (
              <span key={date} className="text-center font-medium">
                {date}
              </span>
            ))}
          </div>
          {cities.map((city) => (
            <div key={city} className="contents">
              <span className="pr-1 font-medium">{city}</span>
              {weatherDays
                .filter((option) => option.city === city)
                .map((option) => (
                  <button
                    type="button"
                    key={option.id}
                    aria-pressed={option === day}
                    aria-label={`${city} ${dayLabel(option)}, ${option.low} to ${option.high} °C`}
                    className="min-h-11 rounded-xl bg-ink/5 text-xs font-medium hover:bg-ink/10 aria-pressed:bg-ink aria-pressed:text-white"
                    onClick={() => choose(option)}
                  >
                    {Math.round(option.low)}° <span className="opacity-60">/</span>{' '}
                    {Math.round(option.high)}°C
                  </button>
                ))}
            </div>
          ))}
          <button
            type="button"
            aria-pressed={day === demo}
            onClick={() => choose(demo)}
            className="col-span-full min-h-11 rounded-xl bg-ink/5 text-xs font-medium hover:bg-ink/10 aria-pressed:bg-ink aria-pressed:text-white"
          >
            Lisbon · March equinox demo
          </button>
        </div>
        <div className="border-t border-ink/10 pt-3 text-xs leading-relaxed text-muted">
          <p className="font-semibold text-ink">
            {day.city} ·{' '}
            {day.offset === null
              ? 'Solar time'
              : `Local time · UTC${day.offset === 0 ? '' : '+' + day.offset}`}
          </p>
          {conditions && <p>{sunlight(conditions)}</p>}
          <p className="mt-2">
            Modelled Copernicus ERA5 data via{' '}
            <a
              href="https://open-meteo.com/en/docs/historical-weather-api"
              target="_blank"
              rel="noreferrer"
              className="underline"
            >
              Open-Meteo
            </a>{' '}
            (
            <a
              className="whitespace-nowrap underline"
              href="https://creativecommons.org/licenses/by/4.0/"
              target="_blank"
              rel="noreferrer"
            >
              CC BY 4.0
            </a>
            ). We resample hourly air temperature and sunlight. The demo uses constructed weather.
          </p>
        </div>
      </dialog>
    </>
  );
}
