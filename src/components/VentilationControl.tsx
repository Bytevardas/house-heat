interface VentilationControlProps {
  open: boolean;
  onToggle: () => void;
}

export default function VentilationControl({ open, onToggle }: VentilationControlProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={open}
      title="Open or close all exterior windows and doors"
      onClick={onToggle}
      className="group flex min-h-11 shrink-0 items-center gap-3 rounded-3xl bg-white/95 px-5 text-left text-ink shadow-panel hover:bg-white focus-visible:-outline-offset-4
                 short:px-4 stacked:gap-2 stacked:rounded-2xl stacked:px-3"
    >
      <svg
        viewBox="0 0 24 24"
        className="size-6 fill-none stroke-current max-lg:hidden"
        strokeWidth="1.7"
        strokeLinecap="round"
        aria-hidden="true"
      >
        <path d="M3 8h9a3 3 0 1 0-3-3M2 12h17a3 3 0 1 0-3-3M5 16h9a3 3 0 1 1-3 3" />
      </svg>
      <span className="text-sm font-semibold">
        Ventilation
        <span aria-hidden="true" className="block text-xs font-normal text-muted">
          {open ? 'Open' : 'Closed'}
        </span>
      </span>
      <span
        aria-hidden="true"
        className="ml-1 w-10 rounded-full bg-ink/55 p-0.75 group-aria-checked:bg-accent forced-colors:outline stacked:ml-0"
      >
        <span className="block size-4.5 rounded-full bg-white shadow-sm motion-safe:transition-transform group-aria-checked:translate-x-4 forced-colors:bg-[ButtonText]" />
      </span>
    </button>
  );
}
