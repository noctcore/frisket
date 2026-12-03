// @vitest-environment happy-dom
import { render, screen } from '@testing-library/react';
import { createRef } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { Button } from './Button.tsx';
import { Chip } from './Chip.tsx';
import { IconButton } from './IconButton.tsx';
import { Input } from './Input.tsx';
import { Switch } from './Switch.tsx';
import { Textarea } from './Textarea.tsx';

describe('refs reach the native element', () => {
  it('Button, IconButton, Input, Textarea, Switch and Chip take a typed ref', () => {
    const button = createRef<HTMLButtonElement>();
    const iconButton = createRef<HTMLButtonElement>();
    const input = createRef<HTMLInputElement>();
    const textarea = createRef<HTMLTextAreaElement>();
    const toggle = createRef<HTMLButtonElement>();
    const chip = createRef<HTMLElement>();
    const toggleChip = createRef<HTMLElement>();
    render(
      <>
        <Button ref={button}>Save</Button>
        <IconButton ref={iconButton} label="Copy" icon={<svg />} />
        <Input ref={input} label="Name" />
        <Textarea ref={textarea} label="Notes" />
        <Switch ref={toggle} label="Snap" checked={false} onCheckedChange={vi.fn()} />
        <Chip ref={chip}>Mobile</Chip>
        <Chip ref={toggleChip} onToggle={vi.fn()}>
          Dark
        </Chip>
      </>,
    );
    expect(button.current).toBe(screen.getByRole('button', { name: 'Save' }));
    expect(iconButton.current).toBe(screen.getByRole('button', { name: 'Copy' }));
    expect(input.current).toBe(screen.getByRole('textbox', { name: 'Name' }));
    expect(textarea.current).toBe(screen.getByRole('textbox', { name: 'Notes' }));
    expect(toggle.current).toBe(screen.getByRole('switch', { name: 'Snap' }));
    expect(chip.current?.textContent).toBe('Mobile');
    expect(toggleChip.current).toBe(screen.getByRole('button', { name: 'Dark' }));
    // Focus can now be moved from code.
    input.current?.focus();
    expect(document.activeElement).toBe(input.current);
  });

  it('calls a callback ref with the node', () => {
    const seen: (HTMLElement | null)[] = [];
    const { unmount } = render(<Chip ref={(node) => void seen.push(node)}>Tag</Chip>);
    expect(seen[0]?.textContent).toBe('Tag');
    unmount();
    expect(seen.at(-1)).toBeNull();
  });

  it('rejects a ref to the wrong element type (checked by tsc)', () => {
    const wrong = createRef<HTMLInputElement>();
    // @ts-expect-error a button ref cannot point at an input
    const mismatched = <Button ref={wrong}>Save</Button>;
    expect(mismatched.type).toBe(Button);
  });
});

describe('class overrides', () => {
  it('a caller className beats a conflicting base class', () => {
    render(
      <>
        <Button className="px-6 text-ink-3">Wide</Button>
        <Input label="Short" className="h-8" />
      </>,
    );
    const button = screen.getByRole('button', { name: 'Wide' }).className.split(' ');
    expect(button).toContain('px-6');
    expect(button).not.toContain('px-4');
    expect(button).toContain('text-sm');
    expect(button).toContain('text-ink-3');
    expect(button).not.toContain('text-ink');
    const input = screen.getByRole('textbox', { name: 'Short' }).className.split(' ');
    expect(input).toContain('h-8');
    expect(input).not.toContain('h-9');
  });
});
