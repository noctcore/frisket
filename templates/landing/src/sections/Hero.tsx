import { site } from '../site.ts';

export function Hero() {
  return (
    <section id="top" aria-labelledby="hero-title" className="px-6 py-24 sm:py-32">
      <div className="mx-auto max-w-3xl text-center">
        <p className="text-sm font-medium tracking-wide text-accent uppercase">{site.name}</p>
        <h1
          id="hero-title"
          className="mt-4 font-display text-4xl leading-tight font-semibold tracking-tight sm:text-6xl"
        >
          Say what you do in one clear sentence.
        </h1>
        <p className="mx-auto mt-6 max-w-xl text-lg text-text-muted">
          A short line on who it is for and why it matters, so a visitor knows in five seconds
          whether to read on.
        </p>
        <div className="mt-10 flex flex-wrap items-center justify-center gap-4">
          <a
            href="#get-started"
            className="rounded-token bg-accent px-6 py-3 font-medium text-on-accent hover:opacity-90"
          >
            Get started
          </a>
          <a
            href="#how-it-works"
            className="rounded-token border border-border px-6 py-3 font-medium hover:bg-surface"
          >
            See how it works
          </a>
        </div>
      </div>
    </section>
  );
}
