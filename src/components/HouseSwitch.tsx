interface SwitchProps {
  label: 'Ventilation' | 'AC';
  enabled: boolean;
  disabled: boolean;
  onToggle: () => void;
}

export default function HouseSwitch({ label, enabled, disabled, onToggle }: SwitchProps) {
  const ventilation = label === 'Ventilation';
  const state = ventilation ? (enabled ? 'Open' : 'Closed') : enabled ? 'On' : 'Off';
  return (
    <button
      type="button"
      role="switch"
      aria-checked={enabled}
      disabled={disabled}
      title={
        ventilation
          ? 'Open or close all exterior windows and doors'
          : 'Enable cooling in the kitchen, living room and bedroom'
      }
      onClick={onToggle}
      className="house-switch group flex text-sm min-h-11 shrink-0 items-center gap-3 rounded-3xl bg-white/95 px-5 text-left text-ink shadow-panel hover:bg-white disabled:opacity-70 focus-visible:-outline-offset-4
                 short:px-4 stacked:gap-2 stacked:rounded-2xl stacked:px-3"
    >
      <svg
        viewBox="0 0 24 24"
        className="size-6 fill-none stroke-current max-lg:hidden"
        strokeWidth="1.7"
        strokeLinecap="round"
        aria-hidden="true"
      >
        {ventilation ? (
          <path d="M3 8h9a3 3 0 1 0-3-3M2 12h17a3 3 0 1 0-3-3M5 16h9a3 3 0 1 1-3 3" />
        ) : (
          <path d="M12 2v20M3.34 7l17.32 10M3.34 17 20.66 7M9 4l3 3 3-3M9 20l3-3 3 3M4 10l4-1-1-4M20 14l-4 1 1 4M4 14l4 1-1 4M20 10l-4-1 1-4" />
        )}
      </svg>
      <span className="font-semibold">
        {label}
        <span aria-hidden="true" className="block text-xs font-normal text-muted">
          {state}
        </span>
      </span>
      <span
        aria-hidden="true"
        className="switch-track ml-1 w-10 shrink-0 rounded-full bg-ink/55 p-0.75 group-aria-checked:bg-accent forced-colors:outline stacked:ml-0"
      >
        <span className="block size-4.5 rounded-full bg-white shadow-sm motion-safe:transition-transform group-aria-checked:translate-x-4 forced-colors:bg-[ButtonText]" />
      </span>
    </button>
  );
}
