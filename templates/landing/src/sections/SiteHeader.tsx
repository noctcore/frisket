import { site } from '../site.ts';

const links = [
  { href: '#features', label: 'Features' },
  { href: '#how-it-works', label: 'How it works' },
  { href: '#get-started', label: 'Get started' },
];

export function SiteHeader() {
  return (
    <header className="border-b border-border">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-x-6 gap-y-3 px-6 py-5">
        <a href="#top" className="font-display text-xl font-semibold tracking-tight">
          {site.name}
        </a>
        <nav aria-label="Main">
          <ul className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm whitespace-nowrap text-text-muted">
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
