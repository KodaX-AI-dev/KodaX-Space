import { expect, type Locator, type Page } from '@playwright/test';

/** These provider plans emit native read/write/edit calls instead of script cells. */
export async function useDirectTools(page: Page): Promise<void> {
  const toggle = page.getByTestId('tool-mode-toggle');
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await expect(toggle).toBeEnabled();
}

/** A sandboxed command may finish without a prompt. Grant only expected commands once. */
export async function waitForToolReply(
  page: Page,
  reply: Locator,
  commands: readonly string[],
): Promise<void> {
  const dialog = page.getByRole('dialog', { name: 'Tool permission request', exact: true });
  const pending = new Set(commands);
  while (pending.size > 0) {
    await expect(reply.or(dialog)).toBeVisible({ timeout: 20_000 });
    if (await reply.isVisible()) break;
    const command = await dialog.locator('pre').first().innerText();
    if (!pending.delete(command)) throw new Error(`Unexpected command: ${command}`);
    const request = dialog.filter({ has: page.getByText(command, { exact: true }) });
    await request.getByRole('button', { name: 'Allow once (Enter)', exact: true }).click();
    await expect(request).toHaveCount(0);
  }
  await expect(reply).toBeVisible({ timeout: 30_000 });
}
