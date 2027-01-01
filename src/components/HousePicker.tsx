import { useRef } from 'react';
import { houses, type House } from '../plan.ts';

interface PickerProps {
  house: House;
  onOpen: () => void;
  onSelect: (house: House) => void;
}

export default function HousePicker({ house, onOpen, onSelect }: PickerProps) {
  const dialog = useRef<HTMLDialogElement>(null);

  return (
    <>
      <h1 className="text-[clamp(1.625rem,2.4vw,2.375rem)] leading-tight font-semibold short:text-xl">
        <button
          type="button"
          className="pointer-events-auto -ml-2 flex items-center gap-2 rounded-xl px-2 tracking-[-0.05em] hover:bg-white/20"
          aria-haspopup="dialog"
          onClick={() => {
            onOpen();
            dialog.current?.showModal();
            dialog.current?.querySelector<HTMLButtonElement>('[aria-pressed=true]')?.focus();
          }}
        >
          {house.name}
          <svg
            viewBox="0 0 20 20"
            className="size-5 fill-none stroke-current"
            strokeWidth="2"
            aria-hidden="true"
          >
            <path d="m5 8 5 5 5-5" />
          </svg>
        </button>
      </h1>
      <dialog
        ref={dialog}
        className="pointer-events-auto m-auto w-[min(22rem,94vw)] rounded-3xl bg-white px-5 pb-5 text-sm text-ink shadow-xl backdrop:bg-ink/25"
        closedby="any"
        aria-labelledby="choose-house"
        aria-describedby="house-reset"
      >
        <div className="flex items-center justify-between pt-3">
          <h2 className="text-xl font-semibold tracking-tight" id="choose-house">
            Choose a house
          </h2>
          <button
            type="button"
            className="size-11 rounded-xl text-xl hover:bg-ink/5"
            aria-label="Close house picker"
            onClick={() => dialog.current?.close()}
          >
            ×
          </button>
        </div>
        <p id="house-reset" className="mb-4 text-xs leading-relaxed text-muted">
          Keep the weather and time. Ventilation and AC apply from midnight on day 1.
        </p>
        <div
          className="grid gap-1.5"
          onKeyDown={(event) => {
            if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
            event.preventDefault();
            const choices = [...event.currentTarget.querySelectorAll('button')];
            const at = choices.findIndex((item) => item === event.target);
            const next =
              event.key === 'Home'
                ? 0
                : event.key === 'End'
                  ? choices.length - 1
                  : at + (event.key === 'ArrowUp' ? -1 : 1);
            choices[(next + choices.length) % choices.length]?.focus();
          }}
        >
          {Object.values(houses).map((item) => (
            <button
              key={item.id}
              type="button"
              aria-pressed={item === house}
              className="flex min-h-12 items-center justify-between rounded-xl bg-ink/5 px-4 font-semibold hover:bg-ink/10 aria-pressed:bg-ink aria-pressed:text-white"
              onClick={() => {
                dialog.current?.close();
                onSelect(item);
              }}
            >
              {item.name}
              {item === house && <span aria-hidden="true">✓</span>}
            </button>
          ))}
        </div>
      </dialog>
    </>
  );
}
