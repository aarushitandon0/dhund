import { apiBaseUrl, type ApiError } from '../../data/api';

/** True when the router could not be reached at all (not a bad trip or a no-route reply). */
export function isUnreachable(e: ApiError): boolean {
  if (e.code === 'network' || e.code === 'timeout') return true;
  if (e.status === null) return true;
  return e.status === 404 || e.status >= 500;
}

/**
 * Shown when the API cannot be reached. One card, one action: retry in place
 * without reloading the page. In local development the API address is shown
 * so a wrong VITE_API_URL is easy to spot.
 */
export default function ApiErrorCard({
  onRetry,
  className = '',
}: {
  onRetry: () => void;
  className?: string;
}) {
  return (
    <div role="alert" className={`rounded-xl border border-gap/45 bg-gap/10 p-3.5 ${className}`}>
      <h3 className="text-[15px] font-medium leading-snug text-frost">Can't reach the route planner</h3>
      <p className="mt-1.5 text-[14px] leading-snug text-mist/80">
        Check that the API is running and your connection is up, then try again.
      </p>
      {import.meta.env.DEV && (
        <p className="mono-num mt-2.5 break-all rounded-lg border border-white/10 bg-night/50 px-2.5 py-1.5 text-[12px] leading-snug text-mist/75">
          API: {apiBaseUrl() || 'VITE_API_URL is not set'}
        </p>
      )}
      <button
        type="button"
        onClick={onRetry}
        className="mt-3 inline-flex items-center rounded-lg border border-white/20 px-3 text-[14px] text-frost hover:border-sky/60 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky"
        style={{ minHeight: 44 }}
      >
        Try again
      </button>
    </div>
  );
}
