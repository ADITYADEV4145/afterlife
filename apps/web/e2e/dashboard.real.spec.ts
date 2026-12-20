import { expect, test } from '@playwright/test';
import { join } from 'node:path';
import {
  listOf,
  runSchema,
  incidentSchema,
  candidateSchema,
  receiptSchema,
} from '../src/api/contract';

const screenshotStyle = `
  html, body, .shell { height: auto !important; min-height: 100vh; }
  html, body, .shell, .workspace, .content { overflow: visible !important; }
  body { background-attachment: scroll; }
  *, *::before, *::after { transition: none !important; }
`;

async function captureThemes(
  page: import('@playwright/test').Page,
  directory: string,
  name: string
) {
  await page.evaluate(() => document.fonts.ready);
  for (const theme of ['dark', 'light'] as const) {
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    await expect(page.locator('.content')).toHaveCSS(
      'color',
      theme === 'dark' ? 'rgb(255, 246, 233)' : 'rgb(37, 32, 30)'
    );
    await page.screenshot({
      path: join(directory, `${name}-${theme}.png`),
      fullPage: true,
      style: screenshotStyle,
    });
    await page
      .getByRole('button', {
        name: theme === 'dark' ? 'Light appearance' : 'Dark appearance',
      })
      .click();
  }
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
}

for (const viewport of [
  { width: 1440, height: 900 },
  { width: 390, height: 844 },
]) {
  test(`persisted fixture dashboard at ${viewport.width}px`, async ({ page, request }) => {
    const response = await request.get('/api/v1/runs');
    expect(response.ok()).toBe(true);
    const { items } = listOf(runSchema).parse(await response.json());
    const campaign = items.find(
      (run) => run.mode === 'fixture_test' && run.metrics.confirmedFailures
    );
    const repair = items.find(
      (run) => run.mode === 'fixture_test' && run.metrics.verifiedRepairs !== null
    );
    if (!campaign || !repair)
      throw new Error('Seed the API database with the fixture campaign and repair first');
    const incidents = listOf(incidentSchema).parse(
      await (await request.get(`/api/v1/runs/${campaign.id}/incidents`)).json()
    );
    const candidates = listOf(candidateSchema).parse(
      await (await request.get(`/api/v1/runs/${repair.id}/candidates`)).json()
    );
    const incident = incidents.items[0];
    const candidate = candidates.items.find((item) => item.incidentRunId === campaign.id);
    if (!incident || !candidate)
      throw new Error('Persisted incident and candidate evidence required');

    await page.setViewportSize(viewport);
    await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'dark' });
    await page.addInitScript(() => localStorage.setItem('afterlife-theme', 'dark'));
    const views = [
      ['overview', 'Mission control', campaign.id],
      ['incidents', 'Incidents', campaign.id],
      ['incident', incident.title, campaign.id, incident.id],
      ['replay', incident.title, campaign.id, incident.id],
      ['repairs', 'Repairs & Candidates', repair.id, candidate.id],
      ['agents', 'Agents', campaign.id],
      ['topology', 'Agent Topology', campaign.id],
      ['experiments', 'Experiments Matrix', campaign.id],
      ['report', 'Checkout campaign handover', campaign.id],
      ['blackout', 'Blackout Mode', campaign.id],
    ] as const;
    for (const [view, heading, run, id] of views) {
      const params = new URLSearchParams({ view, run, ...(id && { id }) });
      await page.goto('/?' + params);
      await expect(page.getByRole('heading', { name: heading, exact: true }).first()).toBeVisible();
      await expect(
        page
          .getByText(view === 'replay' ? 'RECORDED REPLAY' : 'TEST FIXTURE', { exact: true })
          .first()
      ).toBeVisible();
      await expect(page.getByText('LIVE', { exact: true })).toHaveCount(0);
      await expect(page.getByText('Stream connected', { exact: true })).toBeVisible();
      if (view === 'overview') {
        await expect(page.locator('.signal-label')).toContainText(/[1-9]\d* retained/);
        const summary = page.getByLabel('Night summary');
        await expect(summary).toContainText('Fixture campaign:');
        const broken = summary.getByRole('button', {
          name: `${campaign.metrics.experimentsWithViolations} broke an invariant`,
        });
        await expect(broken).toBeVisible();
        await broken.focus();
        await expect(summary.getByRole('tooltip')).toHaveText(
          'Distinct experiment cases with at least one recorded violated evaluation.'
        );
        await broken.blur();
        if (viewport.width === 1440) {
          await page.getByRole('button', { name: 'Failure groups' }).hover();
          await expect(page.getByRole('tooltip')).toHaveText(
            'Number of distinct recorded application failure groups.'
          );
          await page.mouse.move(0, 0);
        }
        const attention = page.getByRole('region', { name: 'Requires attention' });
        await expect(attention.getByRole('heading', { name: /I1 Payment uniqueness/ })).toHaveCount(
          1
        );
        await expect(attention.getByRole('link', { name: 'Open incident' }).first()).toBeVisible();
      }
      if (view === 'replay') {
        await expect(page.getByText('Candidate not evaluated', { exact: true })).toBeVisible();
        await page.getByRole('slider', { name: 'Timeline scrubber' }).press('End');
      }
      if (view === 'experiments' && viewport.width === 1440) {
        const result = page.getByRole('region', { name: 'Experiment results' });
        const firstOutcome = result.getByRole('button').first();
        await expect(firstOutcome).toBeInViewport();
      }
      if (view === 'repairs') {
        await expect(page.getByText(/^ARGUS review\b/)).toBeVisible();
        await expect(
          page.getByRole('link', { name: 'Original failure recording' })
        ).toHaveAttribute('href', new RegExp(campaign.id));
        await page.getByRole('button', { name: 'Inspect source diff' }).click();
        await expect(page.getByRole('region', { name: 'Recorded source diff' })).toBeVisible();
      }
      if (view === 'report' && viewport.width === 1440) {
        await page.getByRole('link', { name: 'Dispatch', exact: true }).click();
        await page
          .getByRole('combobox', { name: 'Link visibility', exact: true })
          .selectOption('PUBLIC');
        await page.getByRole('button', { name: 'Create share link' }).click();
        const link = page.getByRole('link', { name: 'Open public snapshot' });
        const path = await link.getAttribute('href');
        if (!path) throw new Error('Expected a share path');
        const anonymous = await request.get(path);
        expect(anonymous.ok()).toBe(true);
        const snapshot = await anonymous.text();
        expect(snapshot).toContain('[FIXTURE_TEST]');
        expect(snapshot).not.toContain(campaign.id);
        const shares = '/api/v1/dispatch/shares';
        const { items } = await (await page.request.get(shares)).json();
        expect(items).toEqual([
          { id: expect.any(String), visibility: 'PUBLIC', expiresAt: expect.any(String) },
        ]);
        expect(JSON.stringify(items)).not.toContain(path);
        expect(await (await request.get(shares)).json()).toEqual({ items: [] });
        await page.reload();
        await expect(page.getByText('public snapshot', { exact: true })).toBeVisible();
        await expect(link).toHaveCount(0);
        await page.getByRole('button', { name: 'Revoke' }).click();
        await expect(page.getByText('public snapshot', { exact: true })).toHaveCount(0);
        expect((await request.get(path)).status()).toBe(404);
        await page.goto('/?' + params);
      }
      if (view === 'blackout') {
        await expect(page.getByText(/Controls require an enabled local supervisor/)).toBeVisible();
        await expect(
          page.getByText('No recorded worker interruption or resume sequence.')
        ).toBeVisible();
        await expect(page.locator('.worker-stages')).toHaveCount(0);
      }
      const output = process.env.AFTERLIFE_SCREENSHOT_DIR;
      if (
        output &&
        (viewport.width === 1440
          ? ['overview', 'experiments', 'incidents', 'repairs', 'report', 'blackout'].includes(view)
          : view === 'overview')
      )
        await captureThemes(page, output, `${view}-${viewport.width}`);
    }
  });

  test(`persisted worker recovery at ${viewport.width}px`, async ({ page, request }) => {
    const runId = process.env.AFTERLIFE_RECOVERED_RUN_ID;
    test.skip(!runId, 'Requires an interrupted and resumed worker fixture');
    if (!runId) return;
    const response = await request.get(`/api/v1/runs/${runId}/receipts`);
    expect(response.ok()).toBe(true);
    const { items } = listOf(receiptSchema).parse(await response.json());
    const receipt = items.at(-1);
    if (!receipt?.checkpoint)
      throw new Error('Expected a persisted receipt with a resumed checkpoint');
    expect(receipt).toMatchObject({
      previousFencingToken: expect.any(Number),
      fencingToken: expect.any(Number),
      checkpoint: expect.any(String),
      outcome: 'completed',
    });
    await page.setViewportSize(viewport);
    await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'dark' });
    await page.addInitScript(() => localStorage.setItem('afterlife-theme', 'dark'));
    await page.goto('/?' + new URLSearchParams({ view: 'blackout', run: runId }));
    await expect(page.getByRole('banner').getByText('TEST FIXTURE')).toBeVisible();
    const stages = page.locator('.worker-stages');
    await expect(stages).toContainText('Previous worker lease expired');
    await expect(stages).toContainText('Worker resume started');
    await expect(stages).toContainText('Recovery completed');
    await expect(stages).not.toHaveAttribute('data-stage-motion', 'enabled');
    const card = page.getByRole('article').filter({ hasText: receipt.id });
    await expect(card).toContainText(`${receipt.previousFencingToken} → ${receipt.fencingToken}`);
    await expect(card).toContainText(receipt.checkpoint);
    expect(receipt.skippedSteps?.length).toBeGreaterThan(0);
    expect(receipt.reexecutedSteps?.length).toBeGreaterThan(0);
    for (const step of receipt.skippedSteps ?? [])
      await expect(card.getByText(step, { exact: true })).toBeVisible();
    for (const step of receipt.reexecutedSteps ?? [])
      await expect(card.getByText(step, { exact: true })).toBeVisible();
    const output = process.env.AFTERLIFE_SCREENSHOT_DIR;
    if (output) await captureThemes(page, output, `blackout-recovered-${viewport.width}`);
  });
}
