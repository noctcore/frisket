// @vitest-environment happy-dom
import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { COPY_RESET_MS } from './CopyButton.hooks.ts';
import { Markdown } from './Markdown.tsx';

const { openUrl } = vi.hoisted(() => ({
  openUrl: vi.fn<(url: string) => Promise<void>>(() => Promise.resolve()),
}));
vi.mock('@tauri-apps/plugin-opener', () => ({ openUrl }));

afterEach(() => {
  openUrl.mockClear();
  vi.useRealTimers();
});

describe('Markdown', () => {
  it('shows script tags and raw HTML as the text they are', () => {
    const { container } = render(
      <Markdown
        text={
          '<script>window.hit = 1</script> <img src=x onerror="window.hit=1"> <b>bold?</b>\n\n<iframe src="https://example.com"></iframe>'
        }
      />,
    );
    expect([
      container.querySelector('script, img, b, iframe'),
      container.textContent.includes('<script>window.hit = 1</script>'),
      container.textContent.includes('<img src=x onerror="window.hit=1">'),
      (window as { hit?: number }).hit,
    ]).toEqual([null, true, true, undefined]);
  });

  it('never makes a link of javascript:, data: or a relative path', () => {
    const { container } = render(
      <Markdown text="[run](javascript:alert(1)) [data](data:text/html,x) [file](src/App.tsx) <javascript:alert(1)>" />,
    );
    expect([
      container.querySelectorAll('a, button, [href], [role="link"]').length,
      screen.getByText('run').tagName,
    ]).toEqual([0, 'SPAN']);
  });

  it('opens an https link in the system browser on a click or Enter, with no address in the page', async () => {
    const user = userEvent.setup();
    const { container } = render(
      <Markdown text="See [the notes](https://example.com/notes) and <https://example.org/a>." />,
    );
    const link = screen.getByRole('link', {
      name: 'the notes example.com (opens in your browser)',
    });
    const auto = screen.getByRole('link', {
      name: 'https://example.org/a (opens in your browser)',
    });
    expect([
      container.querySelectorAll('a, button, [href]').length,
      [link.tagName, link.tabIndex],
      link.getAttribute('title'),
      auto.textContent.includes('example.org/aexample.org'),
    ]).toEqual([0, ['SPAN', 0], 'https://example.com/notes', false]);
    await user.click(link);
    link.focus();
    await user.keyboard('{Enter}');
    expect(openUrl.mock.calls).toEqual([
      ['https://example.com/notes'],
      ['https://example.com/notes'],
    ]);
  });

  it('draws code blocks with a Copy button that copies the code and says so', async () => {
    const user = userEvent.setup();
    // After setup, which puts its own clipboard in place.
    const writeText = vi.fn<(text: string) => Promise<void>>(() => Promise.resolve());
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    render(<Markdown text={'Run:\n\n```sh\npnpm build <b>\n```'} />);
    const copy = screen.getByRole('button', { name: 'Copy sh code' });
    expect(screen.getByText('pnpm build <b>').tagName).toBe('CODE');
    copy.focus();
    await user.keyboard('{Enter}');
    expect(writeText).toHaveBeenCalledWith('pnpm build <b>');
    expect([copy.textContent, screen.getByRole('status').textContent]).toEqual([
      'Copied',
      'Copied: sh code',
    ]);
  });

  it('says when the copy failed, then reads Copy again', async () => {
    vi.useFakeTimers();
    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
    render(<Markdown text={'```\nx\n```'} />);
    const copy = screen.getByRole('button', { name: 'Copy code' });
    fireEvent.click(copy);
    expect(copy.textContent).toBe('Copy failed');
    await act(() => vi.advanceTimersByTimeAsync(COPY_RESET_MS));
    expect(copy.textContent).toBe('Copy code');
  });

  it('scrolls a huge code block inside a focusable, named region', () => {
    const huge = Array.from({ length: 20_000 }, (_, line) => `line ${String(line)}`).join('\n');
    render(<Markdown text={`\`\`\`ts\n${huge}\n\`\`\``} />);
    const region = screen.getByRole('region', { name: 'ts, scrolls' });
    expect([
      region.tabIndex,
      region.classList.contains('max-h-96'),
      region.classList.contains('wrap-anywhere'),
      region.textContent.length,
    ]).toEqual([0, true, true, huge.length]);
  });

  it('puts a caret after the last words while the text streams in', () => {
    const { container, rerender } = render(<Markdown text="Reading the" streaming />);
    expect(container.querySelector('p .stream-caret')).not.toBeNull();
    rerender(<Markdown text="Reading the footer." />);
    expect(container.querySelector('.stream-caret')).toBeNull();
  });
});
