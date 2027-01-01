import { useLayoutEffect, useRef } from 'react';
import { clockAt } from '../simulation/timeline.ts';
import { formatTime } from '../day.ts';
import {
  exteriorOpeningNames,
  floorOf,
  formatEnergy,
  formatPower,
  formatC,
  isRoomId,
  roomNames,
  type RoomId,
} from '../rooms.ts';
import type { RoomReading, Snapshot, SurfaceReading } from '../simulation/solver.ts';
import type { FlowField } from '../viewer/flowField.ts';
import type { HouseView } from '../viewer/scene.ts';
import { AirDot } from './Temperatures.tsx';

interface DetailsProps {
  open: boolean;
  ac: boolean;
  snapshot: Snapshot;
  airflow: FlowField | null;
  selection: RoomId | 'all';
  onSelect: (id: RoomId | 'all' | null) => void;
  onFloor: (mode: HouseView) => void;
}

const sideNames = {
  ...roomNames,
  'cy-r10': 'Terrace',
  'cy-r11': 'Balcony',
  outside: 'Outside',
  ground: 'Ground',
};

const opposite = {
  north: 'south',
  east: 'west',
  west: 'east',
  south: 'north',
  up: 'down',
  down: 'up',
} as const;

// A shared slab is the ceiling below and the floor above. The solver's
// "inside" face belongs to the first room even when inspecting its neighbour.
function surfaceName(surface: SurfaceReading, inside: boolean) {
  const { normal, id } = surface;
  const direction = inside ? normal : opposite[normal];
  if (surface.insideId === 'rv-attic' && normal === 'up')
    return id === 'roof-west' ? 'West roof slope' : 'East roof slope';
  if (surface.outsideId === 'rv-attic') return 'Timber ceiling';
  if (direction === 'down' && surface.outsideId === 'outside') return 'Suspended floor';
  if (direction === 'down') return 'Floor';
  const position =
    direction === 'up' ? 'Rooflight' : direction[0]?.toUpperCase() + direction.slice(1);
  if (id.endsWith('-overlap')) return `${position} stacked glass`;
  if (id.endsWith('-glass')) return `${position} glass`;
  if (id === 'rv-d02-frame') return 'Kitchen door';
  if (id === 'cy-d01-frame' || id === 'rv-d01-frame') return 'Entrance door';
  if (id.endsWith('-frame')) return `${position} frame`;
  return direction === 'up' ? 'Ceiling' : `${position} wall`;
}

function RoomSurfaces({ room, surfaces }: { room: RoomReading; surfaces: SurfaceReading[] }) {
  if (!surfaces.length)
    return <p className="py-5 text-muted">Surface readings start after the first 10 seconds.</p>;
  const patches = surfaces.filter((s) => s.insideId === room.id || s.outsideId === room.id);
  return (
    <table className="w-full table-fixed text-left">
      <caption className="pt-4 pb-2 text-left text-base font-semibold">
        Surface temperatures
      </caption>
      <thead className="sticky top-14 bg-white text-xs text-muted">
        <tr>
          <th className="w-[42%] pb-2 font-medium">Modelled patch</th>
          <th className="text-right font-medium">{roomNames[room.id]} side</th>
          <th className="text-right font-medium">Far side</th>
        </tr>
      </thead>
      <tbody>
        {patches.map((surface) => {
          const inside = surface.insideId === room.id;
          const other = inside ? surface.outsideId : surface.insideId;
          return (
            <tr key={surface.id} className="border-t border-ink/10">
              <th scope="row" className="py-2 font-medium">
                {surfaceName(surface, inside)}
                <small className="block text-xs font-normal text-muted">{surface.id}</small>
              </th>
              <td className="text-right font-semibold">
                {formatC(inside ? surface.insideC : surface.outsideC)}C
              </td>
              <td className="text-right">
                {formatC(inside ? surface.outsideC : surface.insideC)}C
                <small className="block text-xs text-muted">{sideNames[other]}</small>
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function OpeningRates({ field, room, open }: { field: FlowField; room: RoomId; open: boolean }) {
  const openings = field.openings.filter((o) => o.room === room || o.other === room);
  function rate(value: number) {
    if (!open || value === 0) return 0;
    return value < 0.5 ? '<1' : Math.round(value);
  }

  return (
    <table className="mt-4 w-full text-left text-xs">
      <caption className="pb-2 text-left text-base font-semibold">
        Wind example · {open ? 'Open' : 'Sealed'}
      </caption>
      <thead>
        <tr className="text-muted">
          <th scope="col">Connection</th>
          <th scope="col" className="text-right">
            In · L/s
          </th>
          <th scope="col" className="text-right">
            Out · L/s
          </th>
        </tr>
      </thead>
      <tbody>
        {openings.map(({ id, room: first, other, inflowLs, outflowLs }) => {
          const forward = first === room;
          const neighbour = forward ? other : first;
          const name = isRoomId(neighbour)
            ? roomNames[neighbour]
            : (exteriorOpeningNames[id] ?? 'Outside');
          return (
            <tr key={id} className="border-t border-ink/10">
              <th scope="row" className="py-2 font-medium">
                {name} <span className="text-muted">{id}</span>
              </th>
              <td className="text-right">{rate(forward ? inflowLs : outflowLs)}</td>
              <td className="text-right">{rate(forward ? outflowLs : inflowLs)}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function Cooling({ room }: { room: RoomReading }) {
  if (!room.capacityW) return 'No unit';
  if (room.coolingW === null) return '—';
  return formatPower(room.coolingW);
}

export default function RoomDetails({
  snapshot,
  airflow,
  open,
  ac,
  selection,
  onSelect,
  onFloor,
}: DetailsProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const { rooms, surfaces, step, coolingW, totalCoolingJ, interval } = snapshot;
  const room = rooms.find(({ id }) => id === selection);
  const { day, minute, second } = clockAt(step);

  useLayoutEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  useLayoutEffect(() => {
    dialog.current?.scrollTo(0, 0);
    dialog.current?.querySelector('h2')?.focus();
  }, [selection]);

  return (
    <dialog
      ref={dialog}
      aria-labelledby="room-heading"
      onCancel={() => onSelect(null)}
      className="m-auto max-h-[92dvh] w-[min(28rem,94vw)] rounded-3xl bg-white px-6 pb-5 text-sm text-ink shadow-xl tabular-nums backdrop:bg-ink/35 max-sm:px-4"
    >
      <div className="sticky top-0 z-10 flex min-h-14 items-center justify-between bg-white">
        <span className="text-xs text-muted">
          Day {day} · {formatTime(minute)}:{String(second).padStart(2, '0')}{' '}
          {snapshot.conditions.weatherId ? 'local' : 'solar'}
        </span>
        <button
          type="button"
          className="grid size-11 place-items-center rounded-xl hover:bg-ink/5"
          aria-label="Close readings"
          onClick={() => onSelect(null)}
        >
          <svg
            className="size-5 fill-none stroke-current"
            viewBox="0 0 24 24"
            strokeWidth="2"
            strokeLinecap="round"
            aria-hidden="true"
          >
            <path d="M5 5l14 14M19 5 5 19" />
          </svg>
        </button>
      </div>
      <h2
        tabIndex={-1}
        id="room-heading"
        className="flex items-center gap-2 text-2xl font-semibold tracking-tight outline-none"
      >
        {room ? (
          <>
            <AirDot airC={room.airC} />
            {roomNames[room.id]}
            <span className="ml-auto text-right">
              <small className="block text-xs font-medium tracking-normal text-muted">
                Room average
              </small>
              {formatC(room.airC)}C
            </span>
          </>
        ) : (
          'Rooms & surfaces'
        )}
      </h2>
      <p className="mt-1 mb-4 text-xs text-muted">
        {(!interval || interval.open !== open || interval.ac !== ac) && (
          <span className="block font-medium text-ink">
            Selected · {open ? 'Open' : 'Closed'} · AC {ac ? 'on' : 'off'}
          </span>
        )}
        {interval
          ? `Last 10 s · ${interval.open ? 'Open' : 'Closed'} · AC ${interval.ac ? 'on' : 'off'}`
          : 'Initial state · no completed interval'}
      </p>
      {airflow && (
        <details className="mb-3 rounded-xl bg-[#eef4f1] px-3 text-xs leading-relaxed">
          <summary className="cursor-pointer py-3 font-semibold">
            Example wind · 2 m/s from ENE
            <span className="block font-normal">Heat uses separate exchange and mixing.</span>
          </summary>
          <p className="pb-2">
            This example is independent of the selected weather. Steady pressures represent wind at
            6 m. Closing seals the house. The calculation omits leakage, buoyancy, AC jets and
            turbulence. Speeds near sharp corners can be exaggerated.
          </p>
          <p className="pb-2">
            The lines project 3D streamlines onto each floor or the first 20 cm behind the section.
            Gaps can mean air leaves the slice. Highlights use real seconds during playback at every
            day speed. Arrows point downstream.
          </p>
          <p className="pb-3">
            Probes read full speed at 1.80 m above the ground floor or 2.07 m above the upper floor.
            Angles show tilt from horizontal. AC affects temperature only. Opening rates below count
            each direction separately.
          </p>
        </details>
      )}
      {room ? (
        <>
          <p>
            {room.capacityW ? <>25 °C target, {room.capacityW / 1000} kW capacity</> : 'No AC unit'}
          </p>
          {room.capacityW > 0 && room.coolingW !== null && (
            <p>Cooling delivered · {formatPower(room.coolingW)}</p>
          )}
          <div className="mt-3 flex justify-between gap-2 text-sm font-medium">
            <button
              type="button"
              onClick={() => onSelect('all')}
              className="min-h-11 rounded-xl bg-ink/5 px-3 hover:bg-ink/10"
            >
              ‹ All rooms
            </button>
            <button
              type="button"
              onClick={() => {
                onSelect(null);
                onFloor(room.id === 'rv-attic' ? 'section' : floorOf(room.id));
              }}
              className="min-h-11 rounded-xl bg-ink px-3 text-white"
            >
              View{' '}
              {room.id === 'rv-attic'
                ? 'section'
                : snapshot.houseId === 'river'
                  ? 'floor plan'
                  : floorOf(room.id) + ' floor'}{' '}
              ↗
            </button>
          </div>
          {airflow && <OpeningRates field={airflow} room={room.id} open={open} />}
          <RoomSurfaces room={room} surfaces={surfaces} />
        </>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 rounded-2xl bg-[#eef4f1] p-3">
            <div>
              <p className="text-xs">House cooling</p>
              <strong className="text-lg font-semibold">
                {coolingW === null ? '—' : formatPower(coolingW)}
              </strong>
            </div>
            <div>
              <p className="text-xs">Heat removed since start</p>
              <strong className="text-lg font-semibold">
                {totalCoolingJ === null ? '—' : formatEnergy(totalCoolingJ)}
              </strong>
            </div>
          </div>
          <div className="mt-4 mb-1 grid grid-cols-[1fr_21%_32%_1rem] text-xs text-muted">
            <span>Room</span>
            <span className="text-right">Avg air</span>
            <span className="text-right">Cooling</span>
          </div>
          {rooms.map((room) => (
            <button
              type="button"
              className="grid min-h-11 w-full grid-cols-[1fr_21%_32%_1rem] items-center border-t border-ink/10 text-right hover:bg-ink/5"
              key={room.id}
              onClick={() => onSelect(room.id)}
            >
              <span className="flex items-center gap-2 font-medium">
                <AirDot airC={room.airC} />
                {roomNames[room.id]}
              </span>
              <strong className="font-semibold">{formatC(room.airC)}C</strong>
              <span className="text-[0.8125rem] text-muted">
                <Cooling room={room} />
              </span>
              <span aria-hidden="true">›</span>
              <span className="sr-only">Inspect surfaces</span>
            </button>
          ))}
          <p className="mt-4 text-xs leading-relaxed text-muted">
            Choose a room to compare modelled surface temperatures. The plans estimate local air
            temperature in height-averaged columns up to 45 cm wide, assuming prescribed mixing.{' '}
            {snapshot.houseId === 'courtyard'
              ? 'The same stair spans both floors.'
              : 'The ventilated roof void has one separate air temperature.'}{' '}
            AC targets a 25 °C room average where fitted. Cooling is sensible heat removed.
            Electricity use is unknown.
          </p>
        </>
      )}
    </dialog>
  );
}
