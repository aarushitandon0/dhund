/** Legend for the route colours used on the ride and the "How it works" panels. */
export default function RouteLegend({
  className = '',
  tone = 'light',
}: {
  className?: string;
  /** 'light' = on frost, 'dark' = on a dark panel. */
  tone?: 'light' | 'dark';
}) {
  const text = tone === 'dark' ? 'text-mist' : 'text-slate';
  return (
    <ul
      className={`flex flex-wrap items-center gap-x-3.5 gap-y-1.5 ${className}`}
      aria-label="Map legend"
    >
      <li className="flex items-center gap-2">
        <svg width="22" height="6" viewBox="0 0 22 6" aria-hidden="true" className="flex-none">
          <line x1="1" y1="3" x2="21" y2="3" stroke="var(--mist)" strokeWidth="2.4" strokeDasharray="4 3" strokeOpacity="0.8" />
        </svg>
        <span className={`mono-label text-[9px] ${text}`}>Fastest</span>
      </li>
      <li className="flex items-center gap-2">
        <svg width="22" height="6" viewBox="0 0 22 6" aria-hidden="true" className="flex-none">
          <line x1="1" y1="3" x2="21" y2="3" stroke="var(--sky)" strokeWidth="3.6" strokeLinecap="round" />
        </svg>
        <span className={`mono-label text-[9px] ${text}`}>Dhundh</span>
      </li>
      <li className="flex items-center gap-2">
        <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true" className="flex-none">
          <circle cx="6" cy="6" r="5" fill="var(--ember)" opacity="0.22" />
          <circle cx="6" cy="6" r="3" fill="var(--ember)" />
        </svg>
        <span className={`mono-label text-[9px] ${text}`}>Place to stop</span>
      </li>
      <li className="flex items-center gap-2">
        <svg width="22" height="6" viewBox="0 0 22 6" aria-hidden="true" className="flex-none">
          <line x1="1" y1="3" x2="21" y2="3" stroke="var(--gap)" strokeWidth="3" strokeLinecap="round" />
        </svg>
        <span className={`mono-label text-[9px] ${text}`}>Gap</span>
      </li>
    </ul>
  );
}
