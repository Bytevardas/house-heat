import type { CameraState } from '../viewer/camera.ts';
import type { View } from '../viewer/scene.ts';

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

export default function CameraControls({ view, camera }: { view: View; camera: CameraState }) {
  return (
    <div
      role="group"
      aria-label="Camera"
      className="camera-controls absolute right-0 bottom-full mb-6 flex flex-col self-end rounded-2xl bg-white/95 text-ink shadow-panel
                 short:mb-3 stacked:static stacked:mb-0 stacked:flex-row"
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
