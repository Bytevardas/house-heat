import { useLayoutEffect, useReducer, useRef } from 'react';
import {
  clockAt,
  initialTime,
  requestedStep,
  updateTime,
  type TimeAction,
  type Timeline,
} from './timeline.ts';
import { validateSnapshot, type AirCell, type Snapshot } from './solver.ts';
import type { Reply, Request } from './worker.ts';
import { demo, weatherDays } from '../weather.ts';

const day = weatherDays[0] ?? demo;

interface Session {
  time: Timeline;
  snapshot: Snapshot | null;
  publishedSeek: number;
  generation: number;
  status: 'loading' | 'ready' | 'error';
}

const initial: Session = {
  time: initialTime,
  snapshot: null,
  publishedSeek: 0,
  generation: 0,
  status: 'loading',
};

type Action =
  | TimeAction
  | { type: 'restart' | 'retry' }
  | { type: 'publish'; generation: number; seek: number; snapshot: Snapshot }
  | { type: 'failed'; generation: number };

function update(session: Session, action: Action): Session {
  const { time, generation } = session;
  if ('generation' in action && (generation !== action.generation || session.status === 'error'))
    return session;
  switch (action.type) {
    case 'publish':
      if (time.seek !== action.seek) return session;
      return { ...session, status: 'ready', snapshot: action.snapshot, publishedSeek: action.seek };
    case 'failed':
      return { ...session, status: 'error', time: { ...time, previousUs: null } };
    case 'retry':
      return { ...session, generation: generation + 1, status: 'loading' };
    case 'restart':
      return { ...initial, generation: generation + 1, time: { ...initialTime, elapsedUs: 0 } };
    default:
      return { ...session, time: updateTime(time, action) };
  }
}

interface Goal {
  step: number;
  seek: number;
  changes: Timeline['changes'];
}

function connect(
  weatherId: number,
  publish: (snapshot: Snapshot, seek: number) => void,
  fail: (reason: string) => void,
) {
  const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
  let cells: readonly AirCell[] | undefined;
  let latest: Goal;
  let sent: Goal | undefined;
  let id = 0;
  let busy = false;

  // Only one batch in flight. Frequent scrub or playback updates replace the
  // next destination, never the history needed to compute it.
  function send() {
    if (busy) return;
    busy = true;
    const revised = latest.changes !== sent?.changes;
    const request: Request = {
      id: ++id,
      weatherId,
      step: latest.step,
      changes: revised ? latest.changes : undefined,
      rewind: revised && latest.seek !== sent?.seek,
    };
    sent = latest;
    worker.postMessage(request);
  }

  worker.onerror = (error) => fail(error.message);
  worker.onmessageerror = () => fail('The simulation reply could not be decoded');
  worker.onmessage = ({ data }: MessageEvent<Reply>) => {
    if (!busy || !sent) return;
    if (!data || !Number.isSafeInteger(data.id) || data.id > id) {
      return fail('Unexpected simulation reply');
    }
    if (data.id < id) return;
    busy = false;
    if ('error' in data) return fail(data.error);
    if (data.snapshot !== null) {
      // Cache even if a newer seek superseded the first completed step.
      if (cells && data.cells !== undefined) return fail('Unexpected change of air cells');
      cells ??= data.cells;
      if (!cells) return fail('Missing air cells');
      const snapshot = { ...data.snapshot, field: { ...data.snapshot?.field, cells } };
      try {
        validateSnapshot(snapshot, sent.step, weatherId);
      } catch (error) {
        return fail(String(error));
      }
      if (sent.seek === latest.seek) {
        publish(snapshot, sent.seek);
        if (sent.step === latest.step) return;
      }
    }
    send();
  };
  return {
    request(goal: Goal) {
      latest = goal;
      if (sent?.seek === goal.seek && sent.step === goal.step) return;
      send();
    },
    dispose() {
      busy = false;
      worker.terminate();
    },
  };
}

export function useSimulation(enabled: boolean) {
  const [session, dispatch] = useReducer(update, initial);
  const { time, snapshot, generation, status } = session;
  const failed = status === 'error';
  const { changes, seek } = time;
  const step = requestedStep(time);
  const playing = time.previousUs !== null;
  const client = useRef<ReturnType<typeof connect> | null>(null);

  useLayoutEffect(() => {
    if (!enabled || failed) return;
    let disposed = false;
    function fail(reason: string) {
      if (disposed) return;
      console.error('Could not simulate Courtyard House', reason);
      dispatch({ type: 'failed', generation });
    }
    try {
      client.current = connect(
        day.id,
        (snapshot, seek) => dispatch({ type: 'publish', generation, snapshot, seek }),
        fail,
      );
    } catch (error) {
      fail(String(error));
    }
    return () => {
      disposed = true;
      client.current?.dispose();
      client.current = null;
    };
  }, [enabled, generation, failed]);

  useLayoutEffect(() => {
    client.current?.request({ step, seek, changes });
  }, [enabled, generation, failed, step, seek, changes]);

  useLayoutEffect(() => {
    if (!playing || !enabled) return;
    let frame: number;
    function tick() {
      dispatch({ type: 'tick', nowMs: performance.now() });
      frame = requestAnimationFrame(tick);
    }
    function pauseWhenHidden() {
      if (document.hidden) dispatch({ type: 'pause', nowMs: performance.now() });
    }

    frame = requestAnimationFrame(tick);
    document.addEventListener('visibilitychange', pauseWhenHidden);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('visibilitychange', pauseWhenHidden);
    };
  }, [playing, enabled]);

  const shown = snapshot?.step ?? step;
  // At 1× the clock advances 180 steps per second. Signal a backlog over 100 ms.
  const seeking =
    status === 'ready' &&
    (session.publishedSeek !== seek || (playing ? step - shown > 18 * time.speed : step !== shown));
  const restart = () => dispatch({ type: 'restart' });
  return {
    status,
    day,
    conditions: snapshot?.conditions,
    snapshot: status === 'ready' ? snapshot : null,
    open: time.open,
    ac: time.ac,
    toggleVentilation: () => dispatch({ type: 'open', nowMs: performance.now() }),
    toggleAc: () => dispatch({ type: 'ac', nowMs: performance.now() }),
    retry: () => dispatch({ type: 'retry' }),
    playback: {
      ...clockAt(shown),
      pending: seeking ? clockAt(step) : null,
      playing,
      speed: time.speed,
      disabled: status !== 'ready',
      solar: day.id === 0,
      sunrise: snapshot?.conditions.sunrise ?? 6,
      sunset: snapshot?.conditions.sunset ?? 18,
      onSeek: (minute: number) => dispatch({ type: 'seek', minute }),
      onPlay: () => dispatch({ type: playing ? 'pause' : 'play', nowMs: performance.now() }),
      onSpeed: (speed: number) => dispatch({ type: 'speed', speed, nowMs: performance.now() }),
      onRestart: restart,
    },
  };
}
