import type { CSSProperties } from 'react';
import type { House } from '../plan.ts';
import type { HouseView } from '../viewer/scene.ts';

const layers = 'm2 8 10-5 10 5-10 5L2 8Zm0 5 10 5 10-5M2 17l10 5 10-5';
const views = [
  { id: 'exterior', label: 'Exterior', icon: 'M3 21V8l9-5 9 5v13H3Zm0-9h18M8 21v-5h4v5m4-5h1' },
  { id: 'ground', label: 'Ground', icon: layers },
  { id: 'upper', label: 'Upper', icon: layers },
  { id: 'section', label: 'Section', icon: 'M4 20V5h16v15H4Zm0-8h16M12 2v20' },
] as const;

interface ViewControlsProps {
  house: House;
  mode: HouseView;
  onSelect: (mode: HouseView) => void;
}

export function ViewControls({ house, mode, onSelect }: ViewControlsProps) {
  return (
    <div
      role="group"
      aria-label="House view"
      className="views absolute z-10 flex rounded-2xl bg-white/95 p-1 text-sm font-medium text-ink shadow-panel"
    >
      {views.map(({ id, label, icon }) => {
        if (id === 'upper' && !house.upper) return null;
        const single = id === 'ground' && !house.upper;
        const isFloor = id === 'ground' || id === 'upper';
        return (
          <button
            key={id}
            type="button"
            className="flex h-11 items-center justify-center gap-2 rounded-xl px-3 whitespace-nowrap hover:bg-ink/5 aria-pressed:bg-ink aria-pressed:text-white"
            aria-pressed={mode === id}
            aria-label={single ? 'Floor plan' : isFloor ? `${label} floor` : label}
            onClick={() => onSelect(id)}
          >
            <svg
              viewBox="0 0 24 24"
              className="size-5 fill-none stroke-current"
              strokeWidth="1.7"
              strokeLinejoin="round"
              strokeLinecap="round"
              aria-hidden="true"
            >
              <path d={icon} />
              {id === 'ground' && (
                <path className="fill-current" d="m2 13 10 5 10-5v4l-10 5-10-5Z" />
              )}
              {id === 'upper' && <path className="fill-current" d="m2 8 10-5 10 5-10 5Z" />}
            </svg>
            <span>
              {single ? 'Floor plan' : label}
              {isFloor && !single && <span className="floor-label"> floor</span>}
            </span>
          </button>
        );
      })}
    </div>
  );
}

export function SectionControl({
  house,
  position,
  onChange,
}: {
  house: House;
  position: number;
  onChange: (value: number) => void;
}) {
  const distance = Math.abs(position).toFixed(3);
  const direction = position < 0 ? 'west' : 'east';
  const { min, max } = house.cut;
  const track: CSSProperties & { '--cut': string } = {
    '--cut': `${((position - min) / (max - min)) * 100}%`,
  };
  return (
    <label className="cut z-10 block rounded-2xl bg-white/95 px-4 pt-3 text-xs text-ink shadow-panel">
      <span className="whitespace-nowrap">
        <span className="flex items-center justify-between gap-3">
          <span className="cut-label text-sm font-semibold">Cut position</span>
          <span className="font-medium tabular-nums">
            X {position < 0 ? '−' : '+'}
            {distance} m
          </span>
        </span>
        <span className="text-muted">East side shown</span>
      </span>
      <span className="flex items-center gap-2 font-semibold">
        W
        <input
          type="range"
          aria-label="Section position"
          aria-valuetext={`${distance} metres ${direction} of centre, showing the east side`}
          style={track}
          min={min}
          max={max}
          step="0.001"
          value={position}
          onChange={(event) => onChange(event.currentTarget.valueAsNumber)}
          className="h-11 min-w-0 flex-1 cursor-ew-resize appearance-none"
        />
        E
      </span>
    </label>
  );
}
