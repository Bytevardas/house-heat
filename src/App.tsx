import { useCallback, useLayoutEffect, useMemo, useState, type CSSProperties } from 'react';
import Playback from './Playback.tsx';
import { createView, lightingAt, type CameraState, type View } from './scene.ts';

function Compass({ bearing }: { bearing: number }) {
  return (
    <div
      aria-hidden="true"
      className="relative grid size-16 place-items-center rounded-full border border-current/20 phone:size-12 short:size-12"
      style={{ transform: `rotate(${bearing}rad)` }}
    >
      <span className="absolute -top-2 bg-(--sky) px-1 text-xs font-semibold">N</span>
      <svg viewBox="0 0 20 44" className="h-10 phone:h-7 short:h-7">
        <path className="fill-accent" d="M10 0 18 22 10 19 2 22Z" />
        <path fill="currentColor" d="M10 44 2 22 10 25 18 22Z" />
      </svg>
    </div>
  );
}

interface CameraButtonProps {
  label: string;
  path: string;
  onClick: () => void;
  disabled?: boolean;
}

function CameraButton({ label, path, onClick, disabled }: CameraButtonProps) {
  return (
    <button
      type="button"
      className="grid size-11 place-items-center rounded-xl enabled:hover:bg-ink/5 disabled:opacity-35"
      title={label}
      aria-label={label}
      onClick={onClick}
      disabled={disabled}
    >
      <svg
        viewBox="0 0 24 24"
        className="size-5 fill-none stroke-current"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d={path} />
      </svg>
    </button>
  );
}

function CameraControls({ view, camera }: { view: View; camera: CameraState }) {
  return (
    <div
      role="group"
      aria-label="Camera"
      className="absolute right-0 bottom-full mb-6 flex flex-col self-end rounded-2xl bg-white/95 text-ink shadow-panel
                 phone:static phone:mb-5 phone:flex-row short:mb-3"
    >
      <CameraButton
        label="Reset view"
        path="m12 2 9 5v10l-9 5-9-5V7ZM3 7l9 5 9-5m-9 5v10"
        onClick={view.reset}
      />
      <CameraButton
        label="Zoom in"
        path="M5 12h14M12 5v14"
        onClick={() => view.zoom(1.25)}
        disabled={!camera.canZoomIn}
      />
      <CameraButton
        label="Zoom out"
        path="M5 12h14"
        onClick={() => view.zoom(0.8)}
        disabled={!camera.canZoomOut}
      />
    </div>
  );
}

type Viewer =
  { status: 'loading' } | { status: 'ready'; view: View } | { status: 'fallback'; message: string };

export default function App() {
  const [viewer, setViewer] = useState<Viewer>({ status: 'loading' });
  const [camera, setCamera] = useState<CameraState>();
  const [position, setPosition] = useState(15 * 60);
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
            : { status: 'fallback', message: 'Enable WebGL for playback and camera controls.' },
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

  return (
    <main
      className={`relative isolate flex h-dvh flex-col overflow-hidden bg-(--sky) ${lighting.day < 0.22 ? 'text-white' : 'text-ink'}`}
      style={skyStyle}
    >
      <div className="pointer-events-none absolute inset-x-[3.6%] top-10 z-10 flex justify-between phone:inset-x-5 phone:top-6 short:top-4">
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

      <div className="relative mt-24 min-h-0 flex-1 drop-shadow-[0_18px_15px_#17281929] xl:mt-6 short:mt-12">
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
            aria-label="Courtyard House with a pool and garden"
          />
        )}
      </div>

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
        <div className="relative mx-[3.6%] mb-8 flex shrink-0 flex-col phone:mx-4 phone:mb-4 short:mb-2">
          {camera && <CameraControls view={view} camera={camera} />}
          <Playback minute={minute} onMinuteChange={setPosition} />
        </div>
      )}
    </main>
  );
}
