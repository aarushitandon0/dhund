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
          Delivery riders work through fog that keeps others at home. In very dense fog, Delhi Traffic Police advise
          drivers to pull into a proper place, such as the parking lot of a local business.
        </p>
        <p className="mt-4 max-w-3xl text-[1.05rem] leading-relaxed text-mist sm:text-[1.15rem]">
          A route planned only for speed does not know where those places are. Dhundh does. It compares every route it
          finds, limits the stretches with no mapped place to stop, and shows what the rider gains for each extra
          minute. It even shows what happens if one of those places is closed.
        </p>
        <p className="mt-4 max-w-3xl text-[1.05rem] leading-relaxed text-mist sm:text-[1.15rem]">
          Before the ride, it adds the latest visibility measured at the city&apos;s airport and the current air
          quality, because a rider on a two-wheeler breathes that air all morning. Dhundh is the Hindi word for fog.
        </p>
        <p className="mt-5 max-w-3xl text-[0.8rem] leading-relaxed text-mist/60">
          In 2025, 17,015 people died in crashes in foggy and misty weather across India, counting all vehicles.
        </p>
        <p className="mt-2 max-w-3xl text-[0.8rem] leading-relaxed text-mist/60">
          Sources:{' '}
          <a
            href="https://www.dtnext.in/news/national/dense-fog-prompts-delhi-police-traffic-advisory-commuters-urged-to-take-precautions-757455"
            target="_blank"
            rel="noopener noreferrer"
            className="underline decoration-mist/30 underline-offset-2 hover:text-mist"
          >
            DT Next
          </a>{' '}
          &middot;{' '}
          <a
            href="https://www.dynamitenews.com/national/india-road-accident-deaths-2025-21-deaths-every-hour"
            target="_blank"
            rel="noopener noreferrer"
            className="underline decoration-mist/30 underline-offset-2 hover:text-mist"
          >
            Dynamite News
          </a>
        </p>
      </div>
    </section>
  );
}
