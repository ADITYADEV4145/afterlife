import { expect, test } from '@playwright/test';
import { join } from 'node:path';

test('live API without runs is honest and never starts a run', async ({ page }) => {
  let posts = 0;
  await page.route('**/api/v1/**', async (route) => {
    if (route.request().method() === 'POST') posts++;
    await route.fulfill({
      json: route.request().url().endsWith('/health')
        ? { status: 'ok', localDemoEnabled: false }
        : { items: [], nextCursor: null },
    });
  });
  await page.goto('/');
  await expect(page.getByText('No runs recorded', { exact: true })).toBeVisible();
  await expect(page.getByText('LIVE', { exact: true })).toBeVisible();
  await expect(page.getByText('SAMPLE FIXTURE', { exact: true })).toHaveCount(0);
  expect(posts).toBe(0);
});

test('sample incident scrubs measured state and preserves a deep link', async ({ page }) => {
  await page.goto('/?sample=1');
  await page.getByRole('link', { name: 'Incidents', exact: true }).click();
  await page.getByRole('link', { name: 'Open recorded replay' }).click();
  await expect(
    page.getByRole('heading', { name: 'Payment interrupted after authorization' })
  ).toBeVisible();
  await page.getByRole('slider', { name: 'Timeline scrubber' }).press('End');
  await expect(
    page.getByRole('heading', { name: 'Authorization has no persisted order' })
  ).toBeVisible();
  await expect(page).toHaveURL(/event=sample-violated/);
  await page.reload();
  await expect(
    page.getByRole('heading', { name: 'Authorization has no persisted order' })
  ).toBeVisible();
  await expect(page.getByText('RECORDED REPLAY', { exact: true })).toBeVisible();
  await expect(page.getByText('Candidate not evaluated', { exact: true })).toBeVisible();
});

test('sample blackout cannot mutate; report exports its manifest', async ({ page }) => {
  await page.goto('/?sample=1&view=blackout');
  await expect(page.getByRole('button', { name: 'PULL THE PLUG', exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'RESTORE WORKER', exact: true })).toBeDisabled();
  await page.getByRole('link', { name: 'Morning Report', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'The payment outlived the checkout' })
  ).toBeVisible();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'JSON Export' }).click();
  expect((await download).suggestedFilename()).toContain('.json');
});

for (const [size, width, height] of [
  ['desktop', 1440, 900],
  ['mobile', 390, 844],
] as const) {
  test(`dashboard evidence • ${size}`, async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.setViewportSize({ width, height });
    const screenshot = async (name: string) => {
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        width
      );
      if (process.env.SCREENSHOT_DIR)
        await page.screenshot({
          path: join(process.env.SCREENSHOT_DIR, name + '-' + size + '.png'),
          animations: 'disabled',
          fullPage: size === 'mobile',
        });
    };
    await page.route('**/api/v1/**', async (route) =>
      route.fulfill({
        json: route.request().url().endsWith('/health')
          ? { status: 'ok', localDemoEnabled: false }
          : { items: [], nextCursor: null },
      })
    );
    await page.goto('/');
    await expect(page.getByText('No runs recorded', { exact: true })).toBeVisible();
    await screenshot('overview-live-empty-api-harness');
    await page.goto('/?sample=1&view=replay&event=sample-violated');
    await expect(
      page.getByRole('heading', { name: 'Authorization has no persisted order' })
    ).toBeVisible();
    await screenshot('replay-sample');
    await page.goto('/?sample=1&view=blackout');
    await expect(page.getByRole('heading', { name: 'Blackout Mode', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'PULL THE PLUG', exact: true })).toBeDisabled();
    await screenshot('blackout-sample');
    expect(errors).toEqual([]);
  });
}
