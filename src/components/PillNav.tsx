import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { LogoMark } from './Logo';
import { goToHowItWorks } from '../lib/scroll';

export default function PillNav() {
  const [storyEnded, setStoryEnded] = useState(false);

  // Quiet outline while the visitor is in the scroll story; solid once the
  // story ends. The "Try it" button stays visible at all times.
  useEffect(() => {
    let raf = 0;
    const check = () => {
      raf = 0;
      const end = document.getElementById('story-end');
      if (end) {
        const top = end.getBoundingClientRect().top;
        setStoryEnded(top <= window.innerHeight * 0.72);
      } else {
        setStoryEnded(false);
      }
    };
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(check);
    };
    check();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    const timer = window.setInterval(check, 600);
    return () => {
      if (raf) cancelAnimationFrame(raf);
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
      window.clearInterval(timer);
    };
  }, []);

  return (
    <header className="pointer-events-none fixed inset-x-0 top-0 z-50 flex justify-center px-4 pt-4 sm:pt-5">
      <nav
        aria-label="Primary"
        className="pointer-events-auto flex items-center gap-0.5 rounded-full border border-white/12 bg-night/78 py-1.5 pl-3 pr-1.5 sm:gap-1 sm:pl-4 text-frost shadow-[0_14px_40px_-14px_rgba(0,0,0,0.65)] backdrop-blur-xl"
      >
        <Link
          to="/"
          className="flex items-center gap-2 rounded-full py-1 pr-3 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-sky"
          onClick={() => window.scrollTo({ top: 0 })}
          aria-label="Dhundh — home"
        >
          <LogoMark size={20} />
          <span className="display text-[1rem] font-medium tracking-[-0.03em]">Dhundh</span>
        </Link>
        <span className="mx-1 hidden h-4 w-px bg-white/15 sm:block" aria-hidden="true" />
        <button
          type="button"
          onClick={goToHowItWorks}
          className="whitespace-nowrap rounded-full px-2.5 py-2 text-[0.78rem] text-mist transition-colors duration-200 hover:bg-white/8 hover:text-frost focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky sm:px-3.5 sm:text-[0.84rem]"
        >
          How it works
        </button>
        <Link
          to="/app?mode=choose"
          data-solid={storyEnded ? 'true' : 'false'}
          className={`ml-0.5 inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-[0.84rem] font-medium transition-[transform,background-color,color,border-color] duration-300 ease-[var(--ease-expo)] active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ice ${
            storyEnded
              ? 'border border-transparent bg-sky text-night hover:bg-ice'
              : 'border border-sky/70 bg-transparent text-sky hover:bg-sky/10'
          }`}
        >
          Try it
          <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">
            <path d="M2.5 9.5 9.5 2.5M4 2.5h5.5V8" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </Link>
      </nav>
    </header>
  );
}
