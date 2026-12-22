// @vitest-environment happy-dom
import { render, screen } from '@testing-library/react';
import { createRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { PromptField } from './PromptField.tsx';

function field(value: string) {
  const ref = createRef<HTMLTextAreaElement>();
  const view = render(<PromptField aria-label="Prompt" fieldRef={ref} value={value} readOnly />);
  return { view, ref, element: screen.getByRole('textbox', { name: 'Prompt' }) };
}

function contentHeight(height: number) {
  vi.spyOn(HTMLTextAreaElement.prototype, 'scrollHeight', 'get').mockReturnValue(height);
}

function cssSizesFields(supported: boolean) {
  vi.stubGlobal('CSS', { supports: () => supported });
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('PromptField', () => {
  it('grows with its text up to the cap, then scrolls, where CSS cannot size it', () => {
    cssSizesFields(false);
    contentHeight(120);
    const { view, ref, element } = field('a few lines');
    const short = [element.style.height, element.style.overflowY];
    contentHeight(900);
    view.rerender(
      <PromptField aria-label="Prompt" fieldRef={ref} value={'many lines\n'.repeat(40)} readOnly />,
    );
    expect([short, [element.style.height, element.style.overflowY]]).toEqual([
      ['120px', 'hidden'],
      ['192px', 'auto'],
    ]);
  });

  it('leaves the height to CSS where the engine sizes fields to their content', () => {
    cssSizesFields(true);
    contentHeight(900);
    const { element } = field('text');
    expect([element.style.height, element.className.includes('[field-sizing:content]')]).toEqual([
      '',
      true,
    ]);
  });
});
