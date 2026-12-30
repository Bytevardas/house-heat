export default function Compass({ bearing }: { bearing: number }) {
  return (
    <div
      aria-hidden="true"
      className="relative grid size-16 place-items-center rounded-full border border-current/20 phone:size-12 short:size-12"
      style={{ transform: `rotate(${bearing}rad)` }}
    >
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
