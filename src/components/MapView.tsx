import { useEffect, useRef, useState } from 'react';
import * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import '../lib/maplibre';
import { getMapStyle } from '../lib/mapStyle';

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
  ariaLabel?: string;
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
  ariaLabel = 'Map',
}: MapViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const onReadyRef = useRef(onReady);
  onReadyRef.current = onReady;
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const map = new maplibregl.Map({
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
    mapRef.current = map;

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
    });

    const ro = new ResizeObserver(() => {
      map.resize();
    });
    ro.observe(container);

    return () => {
      ro.disconnect();
      map.remove();
      mapRef.current = null;
    };
    // map is created once; camera changes after load go through the map instance
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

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
        <div className="absolute inset-0 grid-night bg-night" aria-hidden="true" />
      )}
    </div>
  );
}
