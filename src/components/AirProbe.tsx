import { useEffectEvent, useLayoutEffect, useRef } from 'react';
import { airColor, formatC, roomNames, type RoomId } from '../rooms.ts';
import type { Point } from '../viewer/flowField.ts';
import type { PlanFrame, View } from '../viewer/scene.ts';

interface AirProbeProps {
  view: View;
  airflowVisible: boolean;
  onInspect: (id: RoomId) => void;
}

type Probe =
  | { kind: 'hover'; clientX: number; clientY: number }
  | { kind: 'pin' | 'keyboard'; east: number; north: number };

const moves = new Map([
  ['ArrowLeft', { east: -0.25, north: 0 }],
  ['ArrowRight', { east: 0.25, north: 0 }],
  ['ArrowUp', { east: 0, north: 0.25 }],
  ['ArrowDown', { east: 0, north: -0.25 }],
]);

function planPoint(
  frame: PlanFrame,
  canvas: HTMLCanvasElement,
  { clientX, clientY }: Pick<PointerEvent, 'clientX' | 'clientY'>,
) {
  const box = canvas.getBoundingClientRect();
  return {
    east: frame.east + (((clientX - box.left) / box.width - 0.5) * frame.width) / frame.scale,
    north: frame.north - (((clientY - box.top) / box.height - 0.5) * frame.height) / frame.scale,
  };
}

function describeFlow([east, north, up]: Point) {
  const horizontal = Math.hypot(east, north);
  const speed = Math.hypot(horizontal, up);
  if (speed === 0) return 'Still · 0 m/s';
  const bearing = Math.round((Math.atan2(east, north) * 4) / Math.PI);
  const compass = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][(bearing + 8) % 8];
  const tilt = Math.round((Math.atan2(up, horizontal) * 180) / Math.PI);
  const heading = Math.abs(tilt) === 90 ? '' : ' to ' + compass;
  const vertical = tilt === 0 ? '' : (tilt > 0 ? ' up ' : ' down ') + Math.abs(tilt) + '°';
  return (speed < 0.01 ? '<0.01' : speed.toFixed(2)) + ' m/s' + heading + vertical;
}

export default function AirProbe({ view, airflowVisible, onInspect }: AirProbeProps) {
  const layer = useRef<HTMLDivElement>(null);
  const label = useRef<HTMLSpanElement>(null);
  const temperature = useRef<HTMLElement>(null);
  const velocity = useRef<HTMLSpanElement>(null);
  const swatch = useRef<HTMLElement>(null);
  const announcement = useRef<HTMLSpanElement>(null);
  const inspect = useRef<HTMLButtonElement>(null);
  const dismiss = useRef<HTMLButtonElement>(null);
  const waitingForAirflow = useEffectEvent((frame: PlanFrame) => airflowVisible && !frame.flow);

  useLayoutEffect(() => {
    const host = layer.current;
    const name = label.current;
    const value = temperature.current;
    const wind = velocity.current;
    const dot = swatch.current;
    const live = announcement.current;
    const details = inspect.current;
    const close = dismiss.current;
    if (!host || !name || !value || !wind || !dot || !live || !details || !close) return;

    const { canvas } = view;
    const controller = new AbortController();
    const { signal } = controller;
    let frame: PlanFrame | null = null;
    let probe: Probe | null = null;
    let room: RoomId | undefined;
    let down: PointerEvent | null = null;

    const hide = () => {
      room = undefined;
      delete host.dataset.probe;
      live.textContent = '';
      canvas.style.cursor = '';
    };

    const clear = () => {
      probe = null;
      hide();
    };

    // Publish in the same draw as the field. Hover follows the pointer through
    // camera moves. Pins stay at their physical location while scrubbing.
    const show = (source: 'frame' | 'pointer' | 'keyboard') => {
      if (!frame || !probe) return;
      const point = probe.kind === 'hover' ? planPoint(frame, canvas, probe) : probe;
      const x = 0.5 + ((point.east - frame.east) * frame.scale) / frame.width;
      const y = 0.5 - ((point.north - frame.north) * frame.scale) / frame.height;
      if (x < 0 || x > 1 || y < 0 || y > 1) return clear();
      const reading = frame.sample?.(point.east, point.north);
      const flow = frame.flow?.(point.east, point.north);
      room = reading?.id ?? flow?.id;
      if (!room && probe.kind !== 'keyboard') {
        if (probe.kind === 'hover') return hide();
        // A doorway can have airflow but no heat-map column. Keep an existing
        // pin through a seek or moving door, without accepting a new empty tap.
        if (source === 'frame' && waitingForAirflow(frame)) return hide();
        return clear();
      }

      host.dataset.probe = probe.kind;
      // Use spare landscape width for hover and keys. Pins stay above or
      // below so their buttons never intercept a tap along the same row.
      const placeRight = x >= 0.5;
      const space = frame.width * (placeRight ? 1 - x : x);
      const beside = probe.kind !== 'pin' && frame.height < 280 && space >= 296;
      host.toggleAttribute('data-right', beside && placeRight);
      host.toggleAttribute('data-left', beside && !placeRight);
      host.toggleAttribute('data-below', y < 0.5 && y * frame.height < 95);
      host.toggleAttribute('data-no-heat', !reading);
      host.style.setProperty('--x', x * 100 + 'cqw');
      host.style.setProperty('--y', y * 100 + 'cqh');
      canvas.style.cursor = probe.kind === 'keyboard' ? '' : 'crosshair';
      details.disabled = probe.kind !== 'pin';
      const title = room ? roomNames[room] : 'No mapped air here';
      const text = reading ? formatC(reading.airC) + 'C' : '';
      const speed = flow
        ? describeFlow(flow.velocity) + ' at ' + frame.flowHeightM.toFixed(2) + ' m'
        : frame.flow && reading
          ? 'No air at probe height'
          : '';
      if (wind.textContent !== speed) wind.textContent = speed;
      if (name.textContent !== title) name.textContent = title;
      if (value.textContent !== text) value.textContent = text;
      dot.style.backgroundColor = reading ? airColor(reading.airC) : '';
      // Announce deliberate moves, never the playback frame stream.
      if (source === 'keyboard') live.textContent = [title, text, speed].join(' ');
    };

    const open = () => {
      if (!room) return;
      canvas.focus({ preventScroll: true });
      onInspect(room);
    };

    function explore(event: KeyboardEvent) {
      if (!frame || event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.key === 'Enter') {
        event.preventDefault();
        if (event.repeat) return;
        if (probe?.kind === 'keyboard') return open();
        const { east, north } = probe?.kind === 'pin' ? probe : frame;
        probe = { kind: 'keyboard', east, north };
        return show('keyboard');
      }
      const move = moves.get(event.key);
      if (!move || probe?.kind !== 'keyboard') return;
      // Leave arrow pan available whenever the keyboard probe is inactive.
      event.preventDefault();
      event.stopPropagation();
      const east = probe.east + move.east;
      const north = probe.north + move.north;
      if (Math.abs(east - frame.east) * frame.scale >= frame.width / 2) return;
      if (Math.abs(north - frame.north) * frame.scale >= frame.height / 2) return;
      probe = { kind: 'keyboard', east, north };
      show('keyboard');
    }

    // OrbitControls owns drag, pinch and pointer capture. A second contact,
    // movement beyond tap slop or cancellation disqualifies the whole tap.
    function cancel() {
      down = null;
      clear();
    }

    function start(event: PointerEvent) {
      if (!frame) return;
      if (!event.isPrimary || event.button !== 0) return cancel();
      down = event;
    }

    function moved(event: PointerEvent) {
      return down && Math.hypot(event.clientX - down.clientX, event.clientY - down.clientY) > 5;
    }

    function hover(event: PointerEvent) {
      if (!frame) return;
      if (moved(event)) return cancel();
      if (down || event.buttons || event.pointerType === 'touch') return;
      if (probe && probe.kind !== 'hover') return;
      probe = { kind: 'hover', clientX: event.clientX, clientY: event.clientY };
      show('pointer');
    }

    function pin(event: PointerEvent) {
      if (!frame) return;
      if (down?.pointerId !== event.pointerId || moved(event)) return cancel();
      down = null;
      probe = { kind: 'pin', ...planPoint(frame, canvas, event) };
      show('pointer');
    }

    const unsubscribe = view.observePlan((next) => {
      if (next && !frame) canvas.setAttribute('aria-describedby', 'probe-help');
      if (!next && frame) canvas.removeAttribute('aria-describedby');
      frame = next;
      if (frame) return show('frame');
      // Retain a pin's physical location across context loss, never its reading.
      down = null;
      if (probe?.kind !== 'pin') probe = null;
      hide();
    });
    canvas.addEventListener('pointerdown', start, { signal });
    canvas.addEventListener('pointermove', hover, { signal });
    canvas.addEventListener('pointerup', pin, { signal });
    canvas.addEventListener('pointercancel', cancel, { signal });
    canvas.addEventListener(
      'pointerleave',
      () => {
        if (probe?.kind === 'hover') clear();
      },
      { signal },
    );
    canvas.addEventListener('keydown', explore, { capture: true, signal });
    canvas.addEventListener(
      'blur',
      () => {
        if (probe?.kind === 'keyboard') clear();
      },
      { signal },
    );
    details.addEventListener('click', open, { signal });
    close.addEventListener('click', clear, { signal });
    document.addEventListener(
      'keydown',
      (event) => {
        if (event.key === 'Escape') clear();
      },
      { signal },
    );

    return () => {
      unsubscribe();
      controller.abort();
      canvas.removeAttribute('aria-describedby');
      canvas.style.cursor = '';
    };
  }, [view, onInspect]);

  return (
    <div
      className="air-probe pointer-events-none absolute inset-0 overflow-clip text-[13px] leading-tight font-medium whitespace-nowrap text-white"
      ref={layer}
    >
      <span
        id="probe-help"
        className="probe-help absolute bottom-1.5 left-1/2 hidden -translate-x-1/2 rounded-xl bg-ink px-3 py-2 text-xs"
      >
        Enter to explore local air
        <span aria-hidden="true"> · Arrows to pan</span>
        <span className="sr-only">
          . Arrows to move, Enter for room details, Escape to return to pan.
        </span>
      </span>
      <span className="sr-only" aria-live="polite" ref={announcement} />
      <i
        className="probe-point absolute top-(--y) left-(--x) size-3.5 -translate-1/2 rounded-full border-[3px] border-white bg-ink shadow"
        aria-hidden="true"
      />
      <div className="probe-tip absolute top-0 left-0 flex items-center rounded-2xl bg-[#192525] tabular-nums shadow-lg">
        <button
          ref={inspect}
          type="button"
          className="probe-reading relative flex min-h-12 items-center gap-2 rounded-2xl px-3 text-left"
          aria-haspopup="dialog"
        >
          <i ref={swatch} className="size-3 rounded-full forced-color-adjust-none" />
          <span>
            <span ref={label} />
            <small className="block text-[11px] text-[#c3d1ce]">Est. local air</small>
          </span>
          <strong ref={temperature} className="text-base font-semibold" />
          <span
            ref={velocity}
            className="probe-wind absolute bottom-1.5 left-3 text-xs leading-tight text-[#bef2e6] empty:hidden"
          />
          <span className="inspect-arrow text-lg text-[#c3d1ce]" aria-hidden="true">
            ›
          </span>
          <span className="sr-only">Inspect room</span>
        </button>
        <button
          type="button"
          ref={dismiss}
          aria-label="Dismiss reading"
          className="min-h-12 w-11 rounded-r-2xl border-l border-white/20 text-lg text-[#c3d1ce]"
        >
          ×
        </button>
        <span className="probe-keys px-3 pb-2 text-[11px] text-[#c3d1ce]">
          Arrows to move · Enter for details · Esc to exit
        </span>
      </div>
    </div>
  );
}
