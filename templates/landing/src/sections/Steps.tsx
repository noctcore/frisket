const steps = [
  { title: 'Sign up', body: 'One short step to begin, with nothing to install.' },
  { title: 'Set it up', body: 'Tell it what you need; sensible defaults cover the rest.' },
  { title: 'See results', body: 'The moment it pays off, described plainly.' },
];

export function Steps() {
  return (
    <section
      id="how-it-works"
      aria-labelledby="steps-title"
      className="border-t border-border px-6 py-20"
    >
      <div className="mx-auto max-w-6xl">
        <h2 id="steps-title" className="font-display text-3xl font-semibold tracking-tight">
          How it works
        </h2>
        <ol className="mt-10 grid gap-10 md:grid-cols-3">
          {steps.map((step, index) => (
            <li key={step.title}>
              <span className="font-display text-4xl font-semibold text-accent">{index + 1}</span>
              <h3 className="mt-3 text-lg font-semibold">{step.title}</h3>
              <p className="mt-2 text-text-muted">{step.body}</p>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
