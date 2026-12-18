/** Story section: why Dhundh was built. */
export default function WhyDhundh() {
  return (
    <section
      id="why-dhundh"
      aria-label="Why Dhundh"
      className="grid-night relative bg-night px-5 py-24 text-frost sm:px-8 sm:py-32"
    >
      <div className="mx-auto max-w-6xl">
        <div className="mono-label text-[10px] text-mist/75">Why we built it</div>
        <h2 className="display mt-3 text-[clamp(2.1rem,4.6vw,3.4rem)] text-frost">Why Dhundh</h2>
        <p className="mt-5 max-w-3xl text-[1.05rem] leading-relaxed text-mist sm:text-[1.15rem]">
          On 31 December 2025, gig and delivery workers held a nationwide strike. The unions&rsquo; demands were about pay,
          an end to 10-minute delivery targets, social security and safer working conditions. The same morning, dense fog
          was reported across Delhi-NCR. It left us with a smaller question: when a rider has to stop, is there anywhere
          to stop?
        </p>
        <p className="mt-4 max-w-3xl text-[0.8rem] leading-relaxed text-mist/60">
          Sources:{' '}
          <a
            href="https://www.thequint.com/amp/story/news/breaking-news/gig-workers-nationwide-strike-disrupts-delivery-services"
            target="_blank"
            rel="noopener noreferrer"
            className="underline decoration-mist/30 underline-offset-2 hover:text-mist"
          >
            The Quint
          </a>{' '}
          &middot;{' '}
          <a
            href="https://www.businesstoday.in/india/story/dense-fog-blankets-delhi-ncr-airport-imposes-cat-iii-protocols-indigo-air-india-issue-advisories-508786-2025-12-31"
            target="_blank"
            rel="noopener noreferrer"
            className="underline decoration-mist/30 underline-offset-2 hover:text-mist"
          >
            Business Today
          </a>
        </p>
      </div>
    </section>
  );
}
