const SERVICES = [
  'Amazon Location Service',
  'AWS Lambda',
  'Amazon API Gateway',
  'Amazon S3',
  'AWS Amplify',
];

export default function BuiltOnAWS() {
  return (
    <section aria-label="Built on AWS" className="grid-frost relative bg-frost px-5 py-24 text-night sm:px-8 sm:py-28">
      <div className="mx-auto max-w-6xl">
        <div className="flex flex-col gap-8 lg:flex-row lg:items-end lg:justify-between">
          <div className="max-w-xl">
            <div className="mono-label text-[10px] text-slate">Built on AWS</div>
            <h2 className="display mt-3 text-[clamp(2rem,4.2vw,3rem)] text-night">Static front end, serverless router.</h2>
            <p className="mt-4 text-[1rem] leading-relaxed text-slate">
              The pages are a static build on AWS Amplify. When the router API arrives it will run on Lambda behind
              API Gateway, with routes and map data in Amazon S3.
            </p>
          </div>
        </div>

        <ul className="mt-10 grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
          {SERVICES.map((name, i) => (
            <li
              key={name}
              className="flex items-center gap-3 rounded-xl border border-night/10 bg-white/50 px-4 py-3.5"
            >
              <span className="mono-label text-[10px] text-slate">{String(i + 1).padStart(2, '0')}</span>
              <span className="font-mono text-[0.82rem] tracking-tight text-night">{name}</span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
