import { useEffect, useState } from 'react';
import url from '../../thermal/target/courtyard.flow?url';
import integrity from '../../thermal/target/courtyard.integrity?raw';
import { decodeFlow, type FlowField } from '../viewer/flowField.ts';

async function load(signal: AbortSignal) {
  const response = await fetch(url, { signal, integrity });
  if (!response.ok || !response.body) throw new Error('Missing airflow field');
  const bytes = response.body.pipeThrough(new DecompressionStream('gzip'));
  return decodeFlow(await new Response(bytes).arrayBuffer());
}

export type WindStatus =
  'hidden' | 'loading' | 'failed' | 'seeking' | 'pending' | 'open' | 'sealed';

type Result = { status: 'ready'; field: FlowField } | { status: 'failed' };

// An immutable endpoint pair is independent of the worker trajectory. A
// network error must not stop playback, destroy a pin or reset temperatures.
export function useAirflow(
  interior: boolean,
  effective: boolean,
  target: boolean,
  pending: boolean,
) {
  const [visible, setVisible] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const show = visible && interior;

  useEffect(() => {
    if (!show || result) return;
    const controller = new AbortController();
    const { signal } = controller;
    load(signal).then(
      (field) => {
        if (!signal.aborted) setResult({ status: 'ready', field });
      },
      (error) => {
        if (signal.aborted) return;
        console.error('Airflow unavailable', error);
        setResult({ status: 'failed' });
      },
    );
    return () => controller.abort();
  }, [show, result]);

  function status(): WindStatus {
    if (!show) return 'hidden';
    if (!result) return 'loading';
    if (result.status === 'failed') return 'failed';
    if (pending) return 'seeking';
    if (effective !== target) return 'pending';
    return effective ? 'open' : 'sealed';
  }

  const state = status();
  const field =
    (state === 'sealed' || state === 'open') && result?.status === 'ready' ? result.field : null;
  function toggle() {
    if (result?.status === 'failed') setResult(null);
    setVisible((v) => !v);
  }
  return { status: state, field, visible: show, toggle };
}
