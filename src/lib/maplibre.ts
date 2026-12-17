/**
 * MapLibre worker setup for Vite.
 *
 * MapLibre GL JS v6 loads its worker relative to its own module URL. Under
 * Vite's dependency pre-bundling that URL points at the bundled dep, so we
 * point MapLibre at the worker file explicitly (works in dev and in the
 * static build, where Vite emits it as an asset).
 */
import * as maplibregl from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';

maplibregl.setWorkerUrl(workerUrl);
