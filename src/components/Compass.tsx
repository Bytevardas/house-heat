import type { Conditions } from '../simulation/solver.ts';

export default function Compass({ bearing, sun }: { bearing: number; sun?: Conditions }) {
  return (
    <div
      aria-hidden="true"
      className="relative grid size-16 place-items-center rounded-full border border-current/20 phone:size-12 short:size-12"
      style={{ transform: `rotate(${bearing}rad)` }}
    >
      {sun && sun.up > 0 && (
        <span
          className="absolute inset-0 flex justify-center"
          style={{ transform: `rotate(${Math.atan2(sun.east, sun.north)}rad)` }}
        >
          <svg
            viewBox="0 0 24 24"
            className="-mt-2 size-4 rounded-full bg-(--sky) fill-[#ffaa38] stroke-current"
            strokeWidth="1.5"
            strokeLinecap="round"
          >
            <circle cx="12" cy="12" r="5.5" />
            <path d="M12 1v2m0 18v2M1 12h2m18 0h2M4 4l1.5 1.5m13 13L20 20M4 20l1.5-1.5m13-13L20 4" />
          </svg>
        </span>
      )}
      <span
        className="absolute -top-2 bg-(--sky) px-1 text-xs font-semibold"
        style={{ transform: `rotate(${-bearing}rad)` }}
      >
        N
      </span>
      <svg viewBox="0 0 20 44" className="h-10 phone:h-7 short:h-7">
        <path className="fill-accent" d="M10 0 18 22 10 19 2 22Z" />
        <path fill="currentColor" d="M10 44 2 22 10 25 18 22Z" />
      </svg>
    </div>
  );
}
