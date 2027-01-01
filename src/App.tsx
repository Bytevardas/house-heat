import { useCallback, useLayoutEffect, useMemo, useState, type CSSProperties } from 'react';
import AirProbe from './components/AirProbe.tsx';
import AirMarkers from './components/AirMarkers.tsx';
import CameraControls from './components/CameraControls.tsx';
import Compass from './components/Compass.tsx';
import HouseSwitch from './components/HouseSwitch.tsx';
import Playback from './components/Playback.tsx';
import RoomDetails from './components/RoomDetails.tsx';
import Temperatures from './components/Temperatures.tsx';
import { SectionControl, ViewControls } from './components/ViewControls.tsx';
import { dayLabel } from './weather.ts';
import type { RoomId } from './rooms.ts';
import { useAirflow } from './simulation/useAirflow.ts';
import { useSimulation } from './simulation/useSimulation.ts';
import type { CameraState } from './viewer/camera.ts';
import { lightingAt } from './viewer/lighting.ts';
import { createView, sectionRange, type HouseView, type View } from './viewer/scene.ts';

type Viewer =
  { status: 'loading' } | { status: 'ready'; view: View } | { status: 'fallback'; message: string };

export default function App() {
  const [viewer, setViewer] = useState<Viewer>({ status: 'loading' });
  const [camera, setCamera] = useState<CameraState>();
  const [mode, setMode] = useState<HouseView>('exterior');
  const [sectionX, setSectionX] = useState(sectionRange.initial);
  const [showTemperatures, setShowTemperatures] = useState(true);
  const [inspection, setInspection] = useState<RoomId | 'all' | null>(null);
  const view = viewer.status === 'ready' ? viewer.view : null;
  const simulation = useSimulation(view !== null);
  const { snapshot, status, playback, conditions } = simulation;
  const plan = mode === 'ground' || mode === 'upper';
  const effectiveOpen = snapshot?.interval?.open ?? false;
  const airflow = useAirflow(
    mode !== 'exterior' && !!snapshot,
    effectiveOpen,
    simulation.open,
    !!playback.pending,
  );
  const mountProbe = plan && (showTemperatures || airflow.visible) && !!snapshot;
  const field = plan && showTemperatures && snapshot ? snapshot.field : null;
  const ventilation = simulation.open ? 'open' : 'closed';
  const minute = playback.minute + playback.second / 60;
  const lighting = useMemo(() => lightingAt(minute, conditions), [minute, conditions]);
  // The sky passes through mid-grey at twilight. Use full contrast there.
  const textColor =
    lighting.day < 0.23 ? 'text-white' : lighting.day < 0.42 ? 'text-black' : 'text-ink';
  const skyStyle: CSSProperties & { '--sky': string } = { '--sky': lighting.sky };

  // Explicit room shortcuts must reveal the room even after a close-up.
  // Normal floor changes keep the shared camera position.
  function showFloor(floor: HouseView) {
    view?.resetPlan();
    setMode(floor);
  }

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
    view?.setConditions(lighting, field);
  }, [view, lighting, field]);

  useLayoutEffect(() => {
    // Hiding airflow must also refresh pins when a seek already hid the field.
    view?.setFlow(airflow.field, effectiveOpen, playback.playing);
  }, [view, airflow.field, airflow.visible, effectiveOpen, playback.playing]);

  useLayoutEffect(() => {
    view?.setView(mode, sectionX);
  }, [view, mode, sectionX]);

  useLayoutEffect(() => {
    view?.setVentilation(ventilation);
  }, [view, ventilation]);

  return (
    <main
      data-view={mode}
      className={`relative isolate flex h-dvh flex-col overflow-hidden bg-(--sky) ${textColor}`}
      style={skyStyle}
    >
      <div className="house-heading pointer-events-none absolute inset-x-[3.6%] top-10 z-10 flex justify-between phone:inset-x-5 phone:top-6 short:top-4">
        <div>
          <h1 className="text-[clamp(1.625rem,2.4vw,2.375rem)] leading-tight font-semibold tracking-[-0.05em] short:text-xl">
            Courtyard House
          </h1>
          <p
            className={`mt-1.5 flex items-center gap-1.5 text-sm phone:text-xs short:mt-0.5 short:text-xs ${lighting.day > 0.8 ? 'opacity-75' : ''}`}
          >
            <svg
              viewBox="0 0 24 24"
              className="size-4 fill-none stroke-current"
              strokeWidth="1.8"
              aria-hidden="true"
            >
              <path d="M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0Z" />
              <circle cx="12" cy="10" r="2.5" />
            </svg>
            {simulation.day.city} · {dayLabel(simulation.day)}
            {conditions && <span>· {conditions.outdoorC.toFixed(1)} °C</span>}
          </p>
        </div>
        {camera && <Compass bearing={camera.bearing} sun={conditions} />}
      </div>

      {view && <ViewControls mode={mode} onSelect={setMode} />}
      {view && !snapshot && (
        <div
          role="status"
          className="temperatures z-10 flex min-h-14 items-center justify-center gap-2 rounded-2xl bg-white px-2 text-center text-sm text-ink shadow-panel"
        >
          {status === 'loading' ? (
            'Calculating temperatures…'
          ) : (
            <>
              Simulation unavailable
              <button
                type="button"
                className="min-h-11 font-semibold underline"
                onClick={simulation.retry}
              >
                Retry
              </button>
            </>
          )}
        </div>
      )}
      {snapshot && (
        <Temperatures
          snapshot={snapshot}
          visible={showTemperatures}
          airflow={airflow}
          mode={mode}
          sectionX={sectionX}
          onToggle={() => setShowTemperatures((visible) => !visible)}
          onInspect={setInspection}
          onFloor={showFloor}
        />
      )}
      {snapshot && inspection && (
        <RoomDetails
          snapshot={snapshot}
          open={simulation.open}
          ac={simulation.ac}
          selection={inspection}
          airflow={airflow.field}
          onSelect={setInspection}
          onFloor={showFloor}
        />
      )}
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
            className="peer size-full cursor-grab active:cursor-grabbing"
            tabIndex={mode === 'exterior' ? undefined : 0}
            aria-label={
              mode === 'exterior'
                ? 'Courtyard House with a pool and garden'
                : `Courtyard House, ${mode} ${plan ? 'plan' : 'view'}. Zoom and use arrow keys to pan.`
            }
          />
        )}
        {mountProbe && view && !inspection && (
          <AirProbe
            key={mode}
            view={view}
            airflowVisible={airflow.visible}
            onInspect={setInspection}
          />
        )}
        {showTemperatures && mode === 'section' && view && snapshot && (
          <AirMarkers view={view} rooms={snapshot.rooms} onInspect={setInspection} />
        )}
        <p
          role="status"
          className="pointer-events-none absolute inset-0 hidden place-items-center text-sm peer-aria-busy:grid"
        >
          Restoring house view…
        </p>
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
        <div className="controls relative mx-[3.6%] mb-8 flex shrink-0 justify-center gap-4 phone:mb-4 short:mb-2 short:gap-3">
          <HouseSwitch
            label="Ventilation"
            enabled={simulation.open}
            disabled={status === 'loading'}
            onToggle={simulation.toggleVentilation}
          />
          <HouseSwitch
            label="AC"
            enabled={simulation.ac}
            disabled={status !== 'ready'}
            onToggle={simulation.toggleAc}
          />
          {camera && <CameraControls view={view} camera={camera} />}
          <Playback {...playback} />
        </div>
      )}
    </main>
  );
}
