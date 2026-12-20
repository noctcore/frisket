/* global document, window */
// The views worth showing, as steps the kit runs in the page. Each one waits for something on
// the screen to be there (never a fixed delay), then for the fonts, then parks the pointer.
const settled = async (page) => {
  await page.evaluate(() => document.fonts.ready);
  await page.mouse.move(1439, 899);
};

/** Open the Ledgerly workspace and wait until the desktop proof has drawn and the pin is up. */
async function openWorkspace(page, visit, extra) {
  await visit('/projects/ledgerly/design')(page, extra);
  await page.frameLocator('iframe').first().locator('h1').waitFor();
  await page.locator('[data-comment-pin]').first().waitFor();
}

const scrollTo = (page, y) => page.evaluate((top) => window.scrollTo(0, top), y);

export function shots({ visit }) {
  return [
    {
      id: 'home',
      title: 'Home',
      alt: 'Frisket home: a prompt box asking what to make, project type chips and a list of recent projects.',
      nav: async (page) => {
        await visit('/home')(page);
        await page.getByText('Recent projects').waitFor();
        await settled(page);
      },
    },
    {
      id: 'workspace',
      title: 'Workspace',
      alt: 'The workspace: live desktop, tablet and mobile previews of a landing page, a numbered comment pin, and the agent panel.',
      nav: async (page) => {
        await openWorkspace(page, visit);
        await settled(page);
      },
    },
    {
      id: 'inspector',
      title: 'Selection and command',
      alt: 'A selected heading outlined in all three previews, its source file and size in the inspector, and a command typed into the change field.',
      nav: async (page) => {
        await openWorkspace(page, visit, '&proposal=none');
        await page.frameLocator('iframe').first().locator('h1').click();
        const field = page.getByPlaceholder(/Make it bolder/);
        await field.waitFor();
        await field.fill('Make it bolder and say what Ledgerly is for');
        await scrollTo(page, 150);
        await settled(page);
      },
    },
    {
      id: 'proposal',
      title: 'Proposal diff',
      alt: 'A proposed change to one file as a diff, with Apply, Compare and Discard, and the agent panel noting that a file waits for review.',
      nav: async (page) => {
        await openWorkspace(page, visit);
        await page.getByText('Waiting for review').waitFor();
        await scrollTo(page, 870);
        await settled(page);
      },
    },
    {
      id: 'comment',
      title: 'Pinned comment',
      alt: 'A comment pinned to the Get started button in each preview, with its card open under the desktop preview.',
      nav: async (page) => {
        await openWorkspace(page, visit);
        await page.locator('[data-comment-pin]').first().click();
        await page.getByRole('button', { name: 'Resolve' }).first().waitFor();
        await settled(page);
      },
    },
    {
      id: 'settings',
      title: 'Settings',
      alt: 'Frisket settings: the Claude CLI it runs prompts through, the model, and when it asks before changing files.',
      nav: async (page) => {
        await visit('/settings')(page);
        await page.getByText('Runs your prompts').waitFor();
        await settled(page);
      },
    },
  ];
}
