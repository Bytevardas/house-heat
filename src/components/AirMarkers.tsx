import { markerStyle, formatC, roomNames, type RoomId } from '../rooms.ts';
import type { View } from '../viewer/scene.ts';

interface AirMarkersProps {
  view: View;
  rooms: readonly { id: RoomId; airC: number }[];
  onInspect: (id: RoomId) => void;
}

export default function AirMarkers({
  view: { attachAirMarkers },
  rooms,
  onInspect,
}: AirMarkersProps) {
  return (
    <div
      ref={attachAirMarkers}
      className="pointer-events-none absolute inset-0 overflow-clip"
      role="group"
      aria-label="Room air temperatures"
    >
      {rooms.map(({ id, airC }) => (
        <button
          key={id}
          type="button"
          data-room={id}
          className="group invisible pointer-events-auto absolute grid size-11 data-[size]:visible -translate-1/2 place-items-center rounded-xl
                     text-xs leading-[14px] tabular-nums data-[size=named]:w-max data-[size=dot]:size-6"
          onClick={() => onInspect(id)}
          aria-label={`${roomNames[id]}, ${formatC(airC)}C, inspect room`}
          aria-haspopup="dialog"
          title={`Inspect ${roomNames[id]}`}
        >
          <span
            className="grid min-w-10 justify-items-center rounded-full border-2 border-white px-0.5
                       shadow-[0_2px_6px_#0003] group-hover:ring-2 group-hover:ring-ink
                       group-data-[size=named]:rounded-xl group-data-[size=named]:px-2
                       group-data-[size=named]:py-0.5 group-data-[size=dot]:size-4
                       group-data-[size=dot]:min-w-0"
            style={markerStyle(airC)}
          >
            <span className="hidden font-medium group-data-[size=named]:block">
              {id === 'cy-r04' ? 'WC' : roomNames[id]}
            </span>
            <strong className="font-semibold tracking-tight group-data-[size=named]:text-sm group-data-[size=dot]:hidden">
              {formatC(airC)}
            </strong>
          </span>
        </button>
      ))}
    </div>
  );
}
