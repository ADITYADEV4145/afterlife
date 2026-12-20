import { expect, test } from '@playwright/test';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  listOf,
  runSchema,
  incidentSchema,
  candidateSchema,
  experimentSchema,
  receiptSchema,
  campaignExportSchema,
  campaignKillPreviewSchema,
  campaignCommandResponseSchema,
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
    test.setTimeout(90000);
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
      ['campaigns', 'Campaigns', campaign.id],
      ['incidents', 'Incidents', campaign.id],
      ['incident', incident.title, campaign.id, incident.id],
      ['replay', incident.title, campaign.id, incident.id],
      ['repairs', 'Repairs & Candidates', repair.id, candidate.id],
      ['agents', 'Agents', campaign.id],
      ['topology', 'Agent Topology', campaign.id],
      ['experiments', 'Experiments Matrix', campaign.id],
      ['events', 'Black Box', campaign.id],
      ['report', 'Checkout campaign handover', campaign.id],
      ['dispatch', 'Prepare the morning dispatch', campaign.id],
      ['settings', 'Settings', campaign.id],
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
        if (process.env.AFTERLIFE_EXPECT_UNIVERSES) {
          const comparison = page.getByRole('region', { name: 'Parallel Universes' });
          await expect(
            comparison.getByRole('link', { name: 'Download recorded replay bundle' }).first()
          ).toBeVisible();
          await expect(comparison.getByRole('button', { name: 'Next event' })).toBeEnabled();
          await comparison.getByRole('button', { name: 'Compare final states' }).click();
          await expect(
            comparison.getByText('Successful payments', { exact: true }).first()
          ).toBeVisible();
        }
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
      if (output) await captureThemes(page, output, `${view}-${viewport.width}`);
    }
  });

  test(`persisted worker recovery at ${viewport.width}px`, async ({ page, request }) => {
    test.setTimeout(90000);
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
      if (/^[a-f0-9]{64}$/i.test(step)) {
        await expect(card.getByText(step.slice(0, 12), { exact: true })).toHaveAttribute(
          'title',
          step
        );
      } else {
        await expect(card.getByText(step, { exact: true })).toBeVisible();
      }
    for (const step of receipt.reexecutedSteps ?? [])
      if (/^[a-f0-9]{64}$/i.test(step)) {
        await expect(card.getByText(step.slice(0, 12), { exact: true })).toHaveAttribute(
          'title',
          step
        );
      } else {
        await expect(card.getByText(step, { exact: true })).toBeVisible();
      }
    const output = process.env.AFTERLIFE_SCREENSHOT_DIR;
    if (output) await captureThemes(page, output, `blackout-recovered-${viewport.width}`);
  });
}

test('local fixture campaign requires confirmation, rejects a stale preview and records recovery', async ({
  browser,
  page,
  request,
}) => {
  const id = process.env.AFTERLIFE_KILL_CAMPAIGN_ID;
  test.skip(!id, 'Requires an isolated running fixture supervisor');
  if (!id) return;
  test.setTimeout(150000);
  const output = process.env.AFTERLIFE_SCREENSHOT_DIR;
  const targetAttempt = Number(process.env.AFTERLIFE_KILL_ON_ATTEMPT ?? 0);
  const base = '/api/v1/campaigns/' + id;
  const mobile = await browser.newPage({
    viewport: { width: 390, height: 844 },
    reducedMotion: 'reduce',
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  async function review(target: typeof page, view: string) {
    await target.goto(
      page.url().startsWith('http') ? new URL('/?view=' + view, page.url()).href : '/?view=' + view
    );
    await target.getByRole('combobox', { name: 'Local supervisor campaign' }).selectOption(id!);
    await target.getByRole('button', { name: 'Review workers' }).click();
    await expect(
      target.getByRole('heading', { name: 'Workers that will be affected' })
    ).toBeVisible();
    const kill = target.getByRole('button', { name: 'KILL ALL AGENTS' });
    await expect(kill).toBeDisabled();
    await target
      .getByRole('checkbox', { name: 'I confirm these workers should be interrupted.' })
      .check();
    await expect(kill).toBeDisabled();
    await target.getByRole('textbox', { name: /Type campaign ID/ }).fill(id!);
    await expect(kill).toBeEnabled();
    return kill;
  }
  try {
    let workers: ReturnType<typeof campaignKillPreviewSchema.parse> = [];
    await expect
      .poll(
        async () => {
          workers = campaignKillPreviewSchema.parse(
            await (await request.get(base + '/kill-preview')).json()
          );
          return workers.length;
        },
        { timeout: 30000 }
      )
      .toBeGreaterThan(0);
    const desktopKill = await review(page, 'agents');
    const mobileKill = await review(mobile, 'blackout');
    for (const worker of workers) {
      await expect(page.getByText(worker.id, { exact: true })).toBeVisible();
      await expect(mobile.getByText(worker.id, { exact: true })).toBeVisible();
    }
    if (output && !targetAttempt) {
      await page.screenshot({
        path: join(output, 'kill-confirmation-1440.png'),
        fullPage: true,
        style: screenshotStyle,
      });
      await mobile.screenshot({
        path: join(output, 'kill-confirmation-390.png'),
        fullPage: true,
        style: screenshotStyle,
      });
    }
    const submitted = page.waitForResponse(
      (response) =>
        response.url().endsWith(base + '/commands') && response.request().method() === 'POST'
    );
    const dbPath = process.env.AFTERLIFE_DB_PATH;
    const worker = workers[0];
    let interruptedAttemptId: string | undefined;
    if (targetAttempt > 0) {
      if (!dbPath) throw new Error('Targeted fixture kill requires AFTERLIFE_DB_PATH');
      await page.route(
        '**' + base + '/commands',
        async (route) => {
          const db = new DatabaseSync(dbPath, { readOnly: true });
          try {
            const findAttempt = db.prepare(`
            SELECT a.attempt_id AS id
            FROM experiment_case_attempts a JOIN experiment_cases c USING (experiment_id)
            WHERE c.run_id = ? AND c.boundary_id = 'after_order_persist'
              AND a.attempt_number = ? AND a.status = 'claimed'
              AND (SELECT count(*) FROM experiment_cases
                   WHERE run_id = c.run_id AND status = 'completed') >= 7
          `);
            await expect
              .poll(
                () => {
                  const id = findAttempt.get(worker.runId, targetAttempt)?.id;
                  if (typeof id === 'string') interruptedAttemptId = id;
                  return id;
                },
                {
                  intervals: [20],
                  timeout: 40000,
                }
              )
              .toEqual(expect.any(String));
            await route.continue();
          } finally {
            db.close();
          }
        },
        { times: 1 }
      );
    }
    await desktopKill.click();
    const acknowledged = await submitted;
    expect(acknowledged.status()).toBe(202);
    const command = campaignCommandResponseSchema.parse(await acknowledged.json());
    expect(command).toMatchObject({ campaignId: id, status: 'pending' });
    await expect(page.getByText(/Command acknowledged \(202\)/)).toBeVisible();
    await expect
      .poll(async () => {
        const preview = campaignKillPreviewSchema.parse(
          await (await request.get(base + '/kill-preview')).json()
        );
        return preview.some(({ id: current }) =>
          workers.some(({ id: prior }) => prior === current)
        );
      })
      .toBe(false);
    const stale = mobile.waitForResponse(
      (response) =>
        response.url().endsWith(base + '/commands') && response.request().method() === 'POST'
    );
    await mobileKill.click();
    expect((await stale).status()).toBe(409);
    await expect(mobile.getByText(/The preview is stale \(409\)/)).toBeVisible();

    await expect
      .poll(
        async () => {
          const campaign = campaignExportSchema.parse(await (await request.get(base)).json());
          return campaign.interruptions.find(({ workerId }) => workerId === worker.id)?.outcome;
        },
        { timeout: 100000 }
      )
      .toBe('recovered');
    const finalCampaign = campaignExportSchema.parse(await (await request.get(base)).json());
    const interruption = finalCampaign.interruptions.find(({ workerId }) => workerId === worker.id);
    expect(finalCampaign.workers.find(({ id }) => id === worker.id)).toMatchObject({
      exitSignal: 'SIGKILL',
    });
    const receipts = listOf(receiptSchema).parse(
      await (await request.get('/api/v1/runs/' + worker.runId + '/receipts')).json()
    ).items;
    const receipt = receipts.find((item) => item.id === interruption?.recoveryReceiptId);
    expect(receipt?.outcome).toBe('completed');
    expect(receipt?.previousFencingToken).toEqual(expect.any(Number));
    expect(receipt?.fencingToken).toBe(receipt!.previousFencingToken! + 1);
    if (targetAttempt > 0 && dbPath) {
      const db = new DatabaseSync(dbPath, { readOnly: true });
      try {
        const interrupted = db
          .prepare('SELECT status, result_json FROM experiment_case_attempts WHERE attempt_id = ?')
          .get(interruptedAttemptId!);
        expect(interrupted?.status).toBe('interrupted');
        expect(JSON.parse(String(interrupted?.result_json))).toMatchObject({
          reason: 'abandoned_worker_loss',
        });
        const cases = db
          .prepare('SELECT status FROM experiment_cases WHERE run_id = ?')
          .all(worker.runId);
        expect(cases.length).toBeGreaterThan(0);
        expect(cases.filter(({ status }) => status !== 'completed')).toEqual([]);
        console.log('Verified targeted fixture attempt', {
          targetAttempt,
          interruptedAttemptId,
          caseCount: cases.length,
        });
      } finally {
        db.close();
      }
    }
    if (output) {
      await expect(page.getByRole('link', { name: /Inspect recorded recovery/ })).toBeVisible();
      for (const [width, height] of [
        [1440, 900],
        [390, 844],
      ] as const) {
        await page.setViewportSize({ width, height });
        await page.screenshot({
          path: join(output, 'agent-survival-acknowledged-' + width + '.png'),
          fullPage: true,
          style: screenshotStyle,
        });
      }
      await page.setViewportSize({ width: 1440, height: 900 });
    }
    let terminalStatus: unknown;
    await expect
      .poll(
        async () => {
          const campaign = campaignExportSchema.parse(await (await request.get(base)).json());
          terminalStatus = campaign.campaign.status;
          return terminalStatus;
        },
        { timeout: 65000 }
      )
      .toMatch(/^(completed|failed|cancelled)$/);
    const experiments = listOf(experimentSchema).parse(
      await (await request.get('/api/v1/runs/' + worker.runId + '/experiments')).json()
    ).items;
    const recovered = new URL('/?view=blackout&run=' + worker.runId, page.url()).href;
    for (const [target, width] of [
      [page, 1440],
      [mobile, 390],
    ] as const) {
      await target.emulateMedia({ reducedMotion: 'reduce' });
      await target.goto(recovered);
      const card = target.getByRole('article').filter({ hasText: receipt!.id });
      await expect(card).toContainText(
        `${receipt!.previousFencingToken} → ${receipt!.fencingToken}`
      );
      await expect(target.getByRole('combobox', { name: 'Local supervisor campaign' })).toHaveValue(
        id
      );
      const heading = target.locator('.blackout-layout .page-head');
      await expect(heading).toContainText('Campaign Status:');
      await expect(heading.locator('.status')).toHaveText(String(terminalStatus));
      const stages = target.locator('.worker-stages');
      await expect(stages.locator('li')).toHaveCount(3);
      await expect(stages.locator('[data-stage="completed"] code')).toContainText(
        receipt!.completedAt!
      );
      expect(
        await stages
          .locator('li :is(span, code)')
          .evaluateAll((items) => items.every((item) => item.scrollWidth <= item.clientWidth))
      ).toBe(true);
      await expect(
        target.getByText(
          `Steps executed after resume: ${receipt!.reexecutedSteps!.length} recorded`
        )
      ).toBeVisible();
      for (const step of [...(receipt!.skippedSteps ?? []), ...receipt!.reexecutedSteps!]) {
        const digest = card.getByText(step.slice(0, 12), { exact: true });
        await expect(digest).toHaveAttribute('title', step);
        const experiment = experiments.find(({ id }) => id === step);
        if (experiment) {
          await expect(digest.locator('../..')).toContainText(
            `${experiment.class} · ${experiment.boundary}`
          );
        }
      }
      if (output)
        await target.screenshot({
          path: join(output, 'post-kill-recovery-' + width + '.png'),
          fullPage: true,
          style: screenshotStyle,
        });
    }
    console.log('Verified local fixture recovery', {
      campaign: id,
      workers,
      replacementWorkers: finalCampaign.workers
        .filter(({ runId, phase }) => runId === worker.runId && phase === 'resume')
        .map(({ id, pid, phase }) => ({ id, pid, phase })),
      commandId: command.id,
      receipt,
    });
  } finally {
    await mobile.close();
  }
});
