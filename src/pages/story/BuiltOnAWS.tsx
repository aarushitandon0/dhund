const SERVICES = [
  { name: 'AWS Lambda', desc: 'runs the gap-limited router (Python)' },
  { name: 'Amazon API Gateway', desc: 'the HTTP API the site calls' },
  { name: 'Amazon S3', desc: 'stores the road graphs and stops when deployed' },
];

export default function BuiltOnAWS() {
  return (
    <section aria-label="Built on AWS" className="grid-frost relative bg-frost px-5 py-24 text-night sm:px-8 sm:py-28">
      <div className="mx-auto max-w-6xl">
        <div className="flex flex-col gap-8 lg:flex-row lg:items-end lg:justify-between">
          <div className="max-w-xl">
            <div className="mono-label text-[10px] text-slate">BUILT ON AWS</div>
            <h2 className="display mt-3 text-[clamp(2rem,4.2vw,3rem)] text-night">
              Our own router, built serverless on AWS.
            </h2>
            <p className="mt-4 text-[1rem] leading-relaxed text-slate">
              No off-the-shelf directions service: Dhundh has its own routing engine, running as an AWS Lambda function
              behind Amazon API Gateway. For this demo it runs on a laptop with AWS SAM, an open-source tool from AWS.
              The same code is ready to deploy to the cloud.
            </p>
          </div>
        </div>

        <ul className="mt-10 grid gap-2 sm:grid-cols-3">
          {SERVICES.map((s, i) => (
            <li
              key={s.name}
              className="flex items-start gap-3 rounded-xl border border-night/10 bg-white/50 px-4 py-3.5"
            >
              <span className="mono-label mt-0.5 text-[10px] text-slate">{String(i + 1).padStart(2, '0')}</span>
              <span className="flex flex-col gap-0.5">
                <span className="font-mono text-[0.82rem] tracking-tight text-night">{s.name}</span>
                <span className="text-[0.75rem] leading-snug text-slate">{s.desc}</span>
              </span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
