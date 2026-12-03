import { CallToAction } from './sections/CallToAction.tsx';
import { Features } from './sections/Features.tsx';
import { Hero } from './sections/Hero.tsx';
import { SiteFooter } from './sections/SiteFooter.tsx';
import { SiteHeader } from './sections/SiteHeader.tsx';
import { Steps } from './sections/Steps.tsx';
import { Testimonial } from './sections/Testimonial.tsx';

/** The landing page, one section per component, top to bottom. */
export function App() {
  return (
    <>
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:top-4 focus:left-4 focus:rounded-token focus:bg-surface focus:px-4 focus:py-2"
      >
        Skip to content
      </a>
      <SiteHeader />
      <main id="main">
        <Hero />
        <Features />
        <Steps />
        <Testimonial />
        <CallToAction />
      </main>
      <SiteFooter />
    </>
  );
}
