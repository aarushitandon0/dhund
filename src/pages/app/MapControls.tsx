export type ViewMode = 'top' | 'angled';

interface MapControlsProps {
  viewMode: ViewMode;
  onViewMode: (v: ViewMode) => void;
  tilt: number;
  onTilt: (n: number) => void;
  onResetNorth: () => void;
  onOverview: () => void;
}

/**
 * Camera controls over the map, top right: Top view / Angled, reset north,
 * Overview (fits both routes) and the tilt slider while Angled is selected.
 * Hidden on the Blind spots tab.
 */
export default function MapControls({
  viewMode,
  onViewMode,
  tilt,
  onTilt,
  onResetNorth,
  onOverview,
}: MapControlsProps) {
  return (
    <div className="flex flex-col items-end gap-2">
      <div
        role="group"
        aria-label="Map view"
        className="flex items-center gap-1 rounded-xl border border-white/10 bg-night/85 p-1 backdrop-blur-sm"
      >
        <button
          type="button"
          aria-pressed={viewMode === 'top'}
          onClick={() => onViewMode('top')}
          className={`rounded-lg px-2.5 text-[13px] font-medium transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky ${
            viewMode === 'top' ? 'bg-sky text-night' : 'text-mist/80 hover:bg-white/6 hover:text-frost'
          }`}
          style={{ minHeight: 44, minWidth: 44 }}
        >
          Top view
        </button>
        <button
          type="button"
          aria-pressed={viewMode === 'angled'}
          onClick={() => onViewMode('angled')}
          className={`rounded-lg px-2.5 text-[13px] font-medium transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky ${
            viewMode === 'angled' ? 'bg-sky text-night' : 'text-mist/80 hover:bg-white/6 hover:text-frost'
          }`}
          style={{ minHeight: 44, minWidth: 44 }}
        >
          Angled
        </button>
        <button
          type="button"
          aria-label="Reset north"
          title="Reset north"
          onClick={onResetNorth}
          className="flex items-center justify-center rounded-lg border-l border-white/10 px-2 text-[16px] text-mist/85 hover:text-frost focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky"
          style={{ minHeight: 44, minWidth: 44 }}
        >
          <span aria-hidden="true">◎</span>
        </button>
      </div>

      <button
        type="button"
        onClick={onOverview}
        className="rounded-xl border border-white/10 bg-night/85 px-3.5 text-[13px] font-medium text-mist/85 backdrop-blur-sm transition-colors duration-200 hover:border-sky/50 hover:text-frost focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky"
        style={{ minHeight: 44, minWidth: 44 }}
      >
        Overview
      </button>

      {viewMode === 'angled' && (
        <label className="flex w-[172px] flex-col gap-1 rounded-xl border border-white/10 bg-night/85 px-3 py-2 backdrop-blur-sm">
          <span className="mono-label text-[11px] text-mist/75">Tilt {Math.round(tilt)}°</span>
          <input
            type="range"
            min={0}
            max={70}
            step={1}
            value={tilt}
            aria-label="Tilt angle"
            aria-valuetext={`${Math.round(tilt)} degrees`}
            onChange={(e) => onTilt(Number(e.target.value))}
            className="gap-slider"
            style={{ ['--fill' as string]: `${(tilt / 70) * 100}%`, height: 28 }}
          />
        </label>
      )}
    </div>
  );
}
