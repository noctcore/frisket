import { describe, expect, it } from 'vitest';

import { AGENT_SYSTEM_PROMPT, NEXT_PROMPTS_FENCE, splitReply } from './next-prompts.ts';

const FENCE = '```';

describe('splitReply', () => {
  it('takes the prompts out of a closed block at the end', () => {
    const reply = `Done.\n\n${FENCE}${NEXT_PROMPTS_FENCE}\nRun the gate\n- Check tablet\n2. Undo it\n\n${FENCE}`;
    expect(splitReply(reply)).toEqual({
      body: 'Done.',
      prompts: ['Run the gate', 'Check tablet', 'Undo it'],
    });
  });

  it('keeps at most three prompts and any text after the block', () => {
    const reply = `A\n${FENCE}${NEXT_PROMPTS_FENCE}\n1\n2\n3\n4\n${FENCE}\nB`;
    expect(splitReply(reply)).toEqual({ body: 'A\n\nB', prompts: ['1', '2', '3'] });
  });

  it('hides a block that is still streaming and offers nothing yet', () => {
    expect(splitReply(`Done.\n${FENCE}${NEXT_PROMPTS_FENCE}`)).toEqual({
      body: 'Done.',
      prompts: [],
    });
    expect(splitReply(`Done.\n${FENCE}${NEXT_PROMPTS_FENCE}\nRun the`)).toEqual({
      body: 'Done.',
      prompts: [],
    });
  });

  it('leaves a reply without the block alone, other code blocks included', () => {
    const reply = `Use this:\n${FENCE}css\na { color: red }\n${FENCE}`;
    expect(splitReply(reply)).toEqual({ body: reply, prompts: [] });
  });

  it('is what the system prompt teaches', () => {
    expect(splitReply(AGENT_SYSTEM_PROMPT).prompts).toEqual([
      'Run the gate on Home',
      'Check the tablet menu next',
    ]);
  });
});
