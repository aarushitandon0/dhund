import { mapCredit, usingAwsStyle } from '../lib/mapStyle';

/** Small `SAMPLE DATA` tag shown in the corner of every map while the sample is in use. */
export function SampleTag({ className = '' }: { className?: string }) {
  return (
    <span
      className={`holo mono-label pointer-events-none inline-flex items-center gap-2 rounded-md px-2.5 py-1.5 text-[10px] text-mist ${className}`}
    >
      <span className="blink-square blink-square-light" style={{ width: 6, height: 6 }} aria-hidden="true" />
      SAMPLE DATA
    </span>
  );
}

/** OpenStreetMap credit, plus the Amazon Location credit when the AWS style is active. */
export function MapCredit({ className = '' }: { className?: string }) {
  return (
    <span
      className={`pointer-events-none rounded-md border border-white/10 bg-night/75 px-2 py-1 font-mono text-[10px] leading-none tracking-wide text-mist/90 backdrop-blur-sm ${className}`}
    >
      {mapCredit()}
      {!usingAwsStyle() && <span className="text-mist/70"> · tiles by OpenFreeMap</span>}
    </span>
  );
}
