import { site } from '../site.ts';

export function SiteFooter() {
  return (
    <footer className="border-t border-border px-6 py-10">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 text-sm text-text-muted">
        <p>
          © {site.year} {site.name}
        </p>
        <a href="#top" className="hover:text-text">
          Back to top
        </a>
      </div>
    </footer>
  );
}
