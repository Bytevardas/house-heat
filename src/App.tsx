import { useCallback, useLayoutEffect, useMemo, useState, type CSSProperties } from 'react';
import CameraControls from './components/CameraControls.tsx';
import Compass from './components/Compass.tsx';
import Playback from './components/Playback.tsx';
import VentilationControl from './components/VentilationControl.tsx';
import { SectionControl, ViewControls } from './components/ViewControls.tsx';
import type { CameraState } from './viewer/camera.ts';
import { lightingAt } from './viewer/lighting.ts';
import {
  createView,
  sectionRange,
  type HouseView,
  type Ventilation,
  type View,
} from './viewer/scene.ts';

type Viewer =
  { status: 'loading' } | { status: 'ready'; view: View } | { status: 'fallback'; message: string };

interface VentilationChange {
  solarMinute: number;
  ventilation: Ventilation;
}

// Solar time can repeat or go backwards, so changes stay in input order.
function currentVentilation(changes: VentilationChange[]) {
  return changes.at(-1)?.ventilation ?? 'closed';
}

export default function App() {
  const [viewer, setViewer] = useState<Viewer>({ status: 'loading' });
  const [camera, setCamera] = useState<CameraState>();
  const [mode, setMode] = useState<HouseView>('exterior');
  const [sectionX, setSectionX] = useState(sectionRange.initial);
  const [position, setPosition] = useState(15 * 60);
  const [ventilationChanges, setVentilationChanges] = useState<VentilationChange[]>([]);
  const ventilation = currentVentilation(ventilationChanges);
  const minute = Math.floor(position);
  const lighting = useMemo(() => lightingAt(minute), [minute]);
  const skyStyle: CSSProperties & { '--sky': string } = { '--sky': lighting.sky };
  const view = viewer.status === 'ready' ? viewer.view : null;

  const mountScene = useCallback((canvas: HTMLCanvasElement) => {
    const controller = new AbortController();
    const { signal } = controller;
    let mounted: View | null = null;

    createView(canvas, setCamera, signal).then(
      (result) => {
        if (signal.aborted) {
          result?.dispose();
          return;
        }
        mounted = result;
        setViewer(
          result
            ? { status: 'ready', view: result }
            : {
                status: 'fallback',
                message: 'Interactive views and playback need WebGL with stencil support.',
              },
        );
      },
      (error) => {
        if (signal.aborted) return;
        console.error('Could not load Courtyard House', error);
        setViewer({
          status: 'fallback',
          message: 'The 3D model could not load. Reload to try again.',
        });
      },
    );

    return () => {
      controller.abort();
      mounted?.dispose();
    };
  }, []);

  useLayoutEffect(() => {
    view?.setLighting(lighting);
  }, [view, lighting]);

  useLayoutEffect(() => {
    view?.setView(mode, sectionX);
  }, [view, mode, sectionX]);

  useLayoutEffect(() => {
    view?.setVentilation(ventilation);
  }, [view, ventilation]);

  function toggleVentilation() {
    setVentilationChanges((changes) => [
      ...changes,
      {
        solarMinute: position,
        ventilation: currentVentilation(changes) === 'open' ? 'closed' : 'open',
      },
    ]);
  }

  return (
    <main
      data-view={mode}
      className={`relative isolate flex h-dvh flex-col overflow-hidden bg-(--sky) ${lighting.day < 0.22 ? 'text-white' : 'text-ink'}`}
      style={skyStyle}
    >
      <div className="house-heading pointer-events-none absolute inset-x-[3.6%] top-10 z-10 flex justify-between phone:inset-x-5 phone:top-6 short:top-4">
        <div>
          <h1 className="text-[clamp(1.625rem,2.4vw,2.375rem)] leading-tight font-semibold tracking-[-0.05em] short:text-xl">
            Courtyard House
          </h1>
          <p className="mt-1.5 flex items-center gap-1.5 text-sm opacity-75 phone:text-xs short:mt-0.5 short:text-xs">
            <svg
              viewBox="0 0 24 24"
              className="size-4 fill-none stroke-current"
              strokeWidth="1.8"
              aria-hidden="true"
            >
              <path d="M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0Z" />
              <circle cx="12" cy="10" r="2.5" />
            </svg>
            Lisbon, Portugal <span>·</span> March equinox
          </p>
        </div>
        {camera && <Compass bearing={camera.bearing} />}
      </div>

      {view && <ViewControls mode={mode} onSelect={setMode} />}
      <div className="model relative mt-24 min-h-0 flex-1 drop-shadow-[0_18px_15px_#17281929] xl:mt-6 short:mt-12">
        {viewer.status === 'fallback' ? (
          <img
            className="size-full object-contain"
            src="/courtyard.webp"
            alt="Courtyard House with a pool and garden"
          />
        ) : (
          <canvas
            ref={mountScene}
            className="size-full cursor-grab active:cursor-grabbing"
            tabIndex={mode === 'exterior' ? undefined : 0}
            aria-label={
              mode === 'exterior'
                ? 'Courtyard House with a pool and garden'
                : `Courtyard House, ${mode} view. Zoom and use arrow keys to pan.`
            }
          />
        )}
      </div>

      {view && mode === 'section' && <SectionControl position={sectionX} onChange={setSectionX} />}

      {viewer.status === 'fallback' && (
        <p className="m-auto mb-10 px-5 text-center text-sm text-balance">
          Static preview at 15:00. {viewer.message}
        </p>
      )}
      {viewer.status === 'loading' && (
        <p role="status" className="absolute inset-0 grid place-items-center text-sm">
          Loading Courtyard House…
        </p>
      )}
      {view && (
        <div className="relative mx-[3.6%] mb-8 flex shrink-0 justify-center gap-4 phone:mx-4 phone:mb-4 phone:gap-y-5 short:mb-2 short:gap-3 stacked:flex-wrap stacked:justify-between stacked:gap-x-1">
          <VentilationControl open={ventilation === 'open'} onToggle={toggleVentilation} />
          {camera && <CameraControls view={view} camera={camera} />}
          <Playback minute={minute} onMinuteChange={setPosition} />
        </div>
      )}
    </main>
  );
}
