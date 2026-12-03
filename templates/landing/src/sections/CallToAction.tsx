export function CallToAction() {
  return (
    <section id="get-started" aria-labelledby="cta-title" className="px-6 py-20">
      <div className="mx-auto max-w-4xl rounded-token bg-accent px-8 py-14 text-center text-on-accent">
        <h2 id="cta-title" className="font-display text-3xl font-semibold tracking-tight">
          Ready when you are.
        </h2>
        <p className="mx-auto mt-4 max-w-xl opacity-90">
          Repeat the main promise and make the next step feel small.
        </p>
        <a
          href="#top"
          className="mt-8 inline-block rounded-token bg-on-accent px-6 py-3 font-medium text-accent hover:opacity-90"
        >
          Get started
        </a>
      </div>
    </section>
  );
}
