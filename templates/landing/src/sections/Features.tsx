const features = [
  {
    title: 'The first reason',
    body: 'What a visitor gets, in their words, not a list of what the product has.',
  },
  {
    title: 'The second reason',
    body: 'A benefit that sets this apart, with one concrete detail that makes it believable.',
  },
  {
    title: 'The third reason',
    body: 'The worry a visitor brings with them, answered before they have to ask.',
  },
];

export function Features() {
  return (
    <section
      id="features"
      aria-labelledby="features-title"
      className="border-t border-border px-6 py-20"
    >
      <div className="mx-auto max-w-6xl">
        <h2 id="features-title" className="font-display text-3xl font-semibold tracking-tight">
          Why people choose it
        </h2>
        <ul className="mt-10 grid gap-6 md:grid-cols-3">
          {features.map((feature) => (
            <li key={feature.title} className="rounded-token bg-surface p-6">
              <h3 className="text-lg font-semibold">{feature.title}</h3>
              <p className="mt-2 text-text-muted">{feature.body}</p>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
