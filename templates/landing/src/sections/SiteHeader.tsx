import { site } from '../site.ts';

const links = [
  { href: '#features', label: 'Features' },
  { href: '#how-it-works', label: 'How it works' },
  { href: '#get-started', label: 'Get started' },
];

export function SiteHeader() {
  return (
    <header className="border-b border-border">
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-6 px-6 py-5">
        <a href="#top" className="font-display text-xl font-semibold tracking-tight">
          {site.name}
        </a>
        <nav aria-label="Main">
          <ul className="flex items-center gap-6 text-sm text-text-muted">
            {links.map((link) => (
              <li key={link.href}>
                <a href={link.href} className="hover:text-text">
                  {link.label}
                </a>
              </li>
            ))}
          </ul>
        </nav>
      </div>
    </header>
  );
}
