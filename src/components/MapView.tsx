import { useEffect, useRef, useState, type ReactNode } from 'react';
import * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import '../lib/maplibre';
import { getMapStyle } from '../lib/mapStyle';
import { hasWebGL } from '../lib/webgl';

export interface MapViewProps {
  className?: string;
  center: [number, number];
  zoom: number;
  pitch?: number;
  bearing?: number;
  interactive?: boolean;
  /** Hide labels for small story panels (fallback style only). */
  minimal?: boolean;
  /** Apply MapLibre v6 sky/fog settings for the horizon. */
  sky?: boolean;
  onReady?: (map: maplibregl.Map) => void;
  /** Called once when the first frame of the map has actually been drawn. */
  onPainted?: () => void;
  /** Called when WebGL is missing or the map fails to start. */
  onFail?: () => void;
  ariaLabel?: string;
  /** What to show when the map cannot be displayed (defaults to a quiet note). */
  fallback?: ReactNode;
}

const SKY = {
  'sky-color': '#0B1220',
  'horizon-color': '#14213A',
  'fog-color': '#1A2A44',
  'sky-horizon-blend': 0.55,
  'horizon-fog-blend': 0.85,
  'fog-ground-blend': 0.4,
  'atmosphere-blend': 0,
} as const;

export default function MapView({
  className,
  center,
  zoom,
  pitch = 0,
  bearing = 0,
  interactive = true,
  minimal = false,
  sky = true,
  onReady,
  onPainted,
  onFail,
  ariaLabel = 'Map',
  fallback,
}: MapViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const onReadyRef = useRef(onReady);
  onReadyRef.current = onReady;
  const onPaintedRef = useRef(onPainted);
  onPaintedRef.current = onPainted;
  const onFailRef = useRef(onFail);
  onFailRef.current = onFail;
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    if (!hasWebGL()) {
      setFailed(true);
      onFailRef.current?.();
      return;
    }

    let map: maplibregl.Map;
    try {
      map = new maplibregl.Map({
        container,
        style: getMapStyle(minimal),
        center,
        zoom,
        pitch,
        bearing,
        interactive,
        attributionControl: false,
        maxPitch: 70,
        fadeDuration: 0,
        pixelRatio: Math.min(window.devicePixelRatio || 1, 1.5),
        validateStyle: false,
      });
    } catch {
      setFailed(true);
      onFailRef.current?.();
      return;
    }
    mapRef.current = map;
    let painted = false;
    let paintedTimer: number | undefined;

    map.on('load', () => {
      if (sky) {
        try {
          map.setSky(SKY);
        } catch {
          // sky is optional; the canvas fog layer carries the look on its own
        }
      }
      setLoaded(true);
      onReadyRef.current?.(map);
      // 'idle' fires after the first tiles have rendered; a short fallback
      // timer makes sure the fog starts even if a tile never settles.
      const markPainted = () => {
        if (painted) return;
        painted = true;
        if (paintedTimer !== undefined) window.clearTimeout(paintedTimer);
        onPaintedRef.current?.();
      };
      map.once('idle', markPainted);
      paintedTimer = window.setTimeout(markPainted, 4000);
    });

    map.on('error', (e) => {
      // A style or tile error does not kill the map; only a fatal start does.
      if (!map.isStyleLoaded()) {
        console.warn('Dhundh map error', e);
      }
    });

    const ro = new ResizeObserver(() => {
      map.resize();
    });
    ro.observe(container);

    return () => {
      if (paintedTimer !== undefined) window.clearTimeout(paintedTimer);
      ro.disconnect();
      map.remove();
      mapRef.current = null;
    };
    // map is created once; camera changes after load go through the map instance
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (failed) {
    return (
      <div
        className={className}
        aria-label={ariaLabel}
        role="img"
        style={{ overflow: 'hidden', background: '#0B1220' }}
      >
        {fallback ?? (
          <div className="grid-night flex h-full w-full items-center justify-center bg-night px-6 text-center">
            <p className="max-w-xs text-[14px] leading-snug text-mist/80">The map can&rsquo;t be shown in this browser.</p>
          </div>
        )}
      </div>
    );
  }

  return (
    <div
      className={className}
      aria-label={ariaLabel}
      style={{ overflow: 'hidden', background: '#0B1220' }}
    >
      <div
        ref={containerRef}
        className="transition-opacity duration-700"
        style={{ position: 'absolute', inset: 0, opacity: loaded ? 1 : 0 }}
      />
      {!loaded && (
        <div className="grid-night absolute inset-0 flex items-end justify-center bg-night pb-4" aria-hidden="true">
          <span className="mono-label text-[10px] text-mist/60">Loading map…</span>
        </div>
      )}
    </div>
  );
}
