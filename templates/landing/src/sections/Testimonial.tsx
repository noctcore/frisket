export function Testimonial() {
  return (
    <section aria-label="What customers say" className="border-t border-border px-6 py-20">
      <figure className="mx-auto max-w-3xl text-center">
        <blockquote className="font-display text-2xl leading-snug sm:text-3xl">
          “A quote from a real customer about the difference it made for them.”
        </blockquote>
        <figcaption className="mt-6 text-text-muted">Customer name, their role</figcaption>
      </figure>
    </section>
  );
}
