import { useEffect, useRef, useState, type ReactNode } from 'react';

interface SwapTextProps {
  step: number;
  render: (step: number) => ReactNode;
  className?: string;
}

/**
 * Swaps its content when `step` changes: the old line fades out and moves up
 * 12 px with a slight blur while the new line fades in from 12 px below.
 * 0.6 s with expo.out — driven by CSS keyframes (see `.step-line-in/out`).
 * The animation classes (and their `will-change`) are removed once the
 * animation ends, so nothing stays promoted at rest.
 */
export default function SwapText({ step, render, className = '' }: SwapTextProps) {
  const [cur, setCur] = useState(step);
  const [prev, setPrev] = useState<number | null>(null);
  const [animKey, setAnimKey] = useState<number | null>(null);
  const hasSwapped = useRef(false);

  useEffect(() => {
    if (step === cur) return;
    hasSwapped.current = true;
    setPrev(cur);
    setCur(step);
    setAnimKey(step);
  }, [step, cur]);

  return (
    <div className={`relative ${className}`}>
      {prev !== null && (
        <div
          key={`prev-${prev}`}
          aria-hidden="true"
          className="step-line-out pointer-events-none absolute inset-0"
          onAnimationEnd={() => setPrev(null)}
        >
          {render(prev)}
        </div>
      )}
      <div
        key={`cur-${cur}`}
        className={hasSwapped.current && animKey === cur ? 'step-line-in' : undefined}
        onAnimationEnd={() => setAnimKey((k) => (k === cur ? null : k))}
      >
        {render(cur)}
      </div>
    </div>
  );
}
