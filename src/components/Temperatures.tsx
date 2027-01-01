import { houses } from '../plan.ts';
import {
  airColor,
  airGradient,
  floorOf,
  onPlan,
  formatEnergy,
  formatPower,
  formatC,
  roomNames,
  type RoomId,
} from '../rooms.ts';
import type { useAirflow } from '../simulation/useAirflow.ts';
import type { RoomReading, Snapshot } from '../simulation/solver.ts';
import { sectionAnchors } from '../viewer/roomAnchors.ts';
import type { HouseView } from '../viewer/scene.ts';

interface TemperatureProps {
  snapshot: Snapshot;
  mode: HouseView;
  sectionX: number;
  visible: boolean;
  airflow: ReturnType<typeof useAirflow>;
  onToggle: () => void;
  onInspect: (id: RoomId | 'all') => void;
  onFloor: (mode: HouseView) => void;
}

export function AirDot({ airC }: { airC: number }) {
  return (
    <span
      className="inline-block size-3 shrink-0 rounded-full"
      style={{ backgroundColor: airColor(airC) }}
    />
  );
}

export default function Temperatures({
  snapshot,
  mode,
  sectionX,
  visible,
  airflow,
  onToggle,
  onInspect,
  onFloor,
}: TemperatureProps) {
  const { rooms, coolingW, totalCoolingJ } = snapshot;
  const house = houses[snapshot.houseId];
  const exterior = mode === 'exterior';
  const plan = mode === 'ground' || mode === 'upper';
  const cut = mode === 'section' ? sectionAnchors(sectionX, house.id) : [];
  let warmest: RoomReading | undefined;
  for (const room of rooms) {
    if (room.id === 'rv-attic') continue;
    if (plan && !onPlan(room.id, mode)) continue;
    if (mode === 'section' && !cut.some((anchor) => anchor.id === room.id)) continue;
    if (!warmest || room.airC > warmest.airC) warmest = room;
  }
  const summary = plan ? 'Warmest mean' : mode === 'section' ? 'Warmest in cut' : 'Warmest air';
  const action =
    exterior && warmest
      ? `Show ${roomNames[warmest.id]} on the ${house.upper ? floorOf(warmest.id) + ' floor' : 'floor plan'}`
      : 'Inspect surfaces';
  const toggle = visible ? 'Hide temperatures' : 'Show temperatures';

  const wind = {
    hidden: '',
    loading: 'Loading…',
    failed: 'Off/on to retry',
    seeking: 'Seeking…',
    pending: 'Play to apply',
    sealed: 'Still · sealed',
    open: 'From ENE',
  }[airflow.status];

  return (
    <aside
      aria-label={exterior || !house.airflow ? 'Temperatures' : 'Temperatures and airflow'}
      className="temperatures z-10 rounded-2xl bg-white/95 text-sm text-ink shadow-panel tabular-nums"
    >
      <button
        type="button"
        className="heat-toggle flex min-h-11 items-center justify-between gap-2 rounded-xl px-3 font-semibold hover:bg-ink/5"
        onClick={onToggle}
        aria-label={toggle}
        title={toggle}
      >
        <span>{visible ? (plan ? 'Local air' : 'Room air') : 'Temperatures'}</span>
        <svg
          className="size-5 fill-none stroke-current"
          viewBox="0 0 24 24"
          strokeWidth="1.7"
          strokeLinecap="round"
          aria-hidden="true"
        >
          <path d="M2 12Q12 -3 22 12Q12 27 2 12Z" />
          <circle cx="12" cy="12" r="3" />
          {!visible && <path d="M3 3l18 18" />}
        </svg>
      </button>
      {visible && (
        <>
          <div className="heat-scale text-xs">
            <div
              className="h-2 rounded-full forced-color-adjust-none"
              style={{ background: airGradient }}
            />
            <div className="mt-1 relative flex justify-between">
              <span>≤20</span>
              <span className="middle-tick absolute left-1/2 -translate-x-1/2">26</span>
              <span>≥32 °C</span>
            </div>
          </div>
          {warmest ? (
            <button
              type="button"
              className="warmest rounded-xl text-left hover:bg-ink/5"
              onClick={() => (exterior ? onFloor(floorOf(warmest.id)) : onInspect(warmest.id))}
              aria-haspopup={exterior ? undefined : 'dialog'}
              aria-label={`${summary}, ${roomNames[warmest.id]} ${formatC(warmest.airC)}C. ${action}`}
              title={action}
            >
              <span className="block text-xs text-muted">
                {summary}
                {exterior && house.upper && (
                  <span className="floor-name">
                    {' '}
                    · {warmest.id === 'cy-r06' ? 'Both' : floorOf(warmest.id)}
                  </span>
                )}
                <span aria-hidden="true" className="float-right">
                  {exterior ? '↗' : '›'}
                </span>
              </span>
              <span className="flex items-center gap-1 font-medium">
                <AirDot airC={warmest.airC} />
                {roomNames[warmest.id]}
                <strong className="ml-auto font-semibold">{formatC(warmest.airC)}</strong>
              </span>
            </button>
          ) : (
            <p className="warmest text-xs text-muted">Between rooms</p>
          )}
          <div className="delivery text-xs text-muted">
            {totalCoolingJ !== null ? (
              <>
                {coolingW !== null && (
                  <span>
                    Cooling <span>· 10 s</span> <b>{formatPower(coolingW)}</b>
                  </span>
                )}
                <span>
                  Since start <b>{formatEnergy(totalCoolingJ)}</b>
                </span>
              </>
            ) : (
              'No completed interval'
            )}
          </div>
        </>
      )}
      {!exterior && house.airflow && (
        <button
          type="button"
          className="flow-toggle flex min-h-11 items-center justify-between gap-2 rounded-xl px-3 text-left font-semibold hover:bg-ink/5 aria-pressed:bg-ink aria-pressed:text-white"
          aria-pressed={airflow.visible}
          aria-label={airflow.visible ? 'Airflow · Example wind' : 'Airflow'}
          aria-describedby="wind-state wind-context"
          title="Example wind from ENE at 2 m/s. Heat uses separate mixing. See Rooms for details."
          onClick={airflow.toggle}
        >
          <span>
            {airflow.visible ? <span className="text-xs">Example wind</span> : 'Airflow'}
            <small
              id="wind-state"
              role="status"
              className="block text-[11px] leading-tight font-medium"
            >
              {wind}
            </small>
          </span>
          <span id="wind-context" className="sr-only">
            Example wind at 2 m/s from ENE. Heat uses separate mixing. See Rooms for details.
          </span>
          <svg
            aria-hidden="true"
            viewBox="0 0 24 24"
            className="size-5 fill-none stroke-current"
            strokeWidth="1.7"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M3 7h15m-4-4 4 4-4 4M3 13h6q4 0 6 3h6m-3-3 3 3-3 3M3 19h6" />
          </svg>
        </button>
      )}
      {(visible || airflow.visible) && (
        <button
          type="button"
          className="all-rooms flex min-h-11 items-center justify-between gap-1 rounded-xl bg-ink/5 px-3 font-semibold hover:bg-ink/10"
          onClick={() => onInspect('all')}
          aria-label="Rooms and surfaces"
          aria-haspopup="dialog"
        >
          <span>
            Rooms<span> &amp; surfaces</span>
          </span>
          <svg
            className="size-4 fill-none stroke-current"
            viewBox="0 0 24 24"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M9 5l7 7-7 7" />
          </svg>
        </button>
      )}
    </aside>
  );
}
