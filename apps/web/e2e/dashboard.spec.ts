import { expect, test } from '@playwright/test';
import { join } from 'node:path';
import { readFile } from 'node:fs/promises';
import { sample } from '../src/sample';

test('loads incident code on navigation and keeps the workspace available while it loads', async ({
  page,
}) => {
  const incidentModule = '**/src/views/operations.tsx';
  const requests: string[] = [];
  page.on('request', (request) => requests.push(new URL(request.url()).pathname));
  await page.goto('/?sample=1&view=overview');
  await expect(page.getByRole('heading', { name: 'Mission control' })).toBeVisible();
  expect(requests).not.toContain('/src/views/operations.tsx');

  let release!: () => void;
  const ready = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(incidentModule, async (route) => {
    await ready;
    await route.continue();
  });
  const incidents = page.getByRole('link', { name: 'Incidents', exact: true }).first();
  try {
    await incidents.click();
    await expect(
      page.getByRole('status').filter({ hasText: 'Loading dashboard view' })
    ).toBeVisible();
    await expect(incidents).toBeVisible();
  } finally {
    release();
  }
  await expect(page.getByRole('heading', { name: 'Incidents', exact: true })).toBeVisible();
});

test('glass theme follows the system and keeps evidence colors readable', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
  await page.goto('/?sample=1&view=experiments');
  const root = page.locator('html');
  await expect(root).toHaveAttribute('data-theme', 'light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(root).toHaveAttribute('data-theme', 'dark');
  for (const theme of ['dark', 'light']) {
    await expect(root).toHaveAttribute('data-theme', theme);
    const filters = page.locator('.experiment-filters');
    const boundary = filters.getByRole('combobox', { name: 'Boundary', exact: true });
    const selectBackground = await root.evaluate((element) => {
      const computed = document.createElement('span');
      computed.style.color = 'var(--bg-elevated)';
      element.append(computed);
      const color = getComputedStyle(computed).color;
      computed.remove();
      return color;
    });
    await expect(boundary).toHaveCSS('background-color', selectBackground);
    for (const name of ['Experiment class', 'Invariant', 'Outcome']) {
      const input = filters.getByRole('textbox', { name, exact: true });
      await expect(input).toBeEnabled();
      await expect(input).toHaveCSS('background-color', selectBackground);
    }
    const ratios = await root.evaluate((element, palette) => {
      const styles = getComputedStyle(element);
      const ctx = document.createElement('canvas').getContext('2d')!;
      const pixel = (color: string, background?: string) => {
        ctx.clearRect(0, 0, 1, 1);
        if (background) {
          ctx.fillStyle = background;
          ctx.fillRect(0, 0, 1, 1);
        }
        ctx.fillStyle = color;
        ctx.fillRect(0, 0, 1, 1);
        return [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3);
      };
      const luminance = (rgb: number[]) => {
        const [r, g, b] = rgb.map((channel) => {
          const normalized = channel / 255;
          return normalized <= 0.04045 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4;
        });
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      };
      const token = (name: string) => styles.getPropertyValue(name).trim();
      const scene = palette === 'dark' ? '#805549' : '#c59b8a';
      const layer = (name: string, behind: string) =>
        `rgb(${pixel(token(name), behind).join(' ')})`;
      const glass = (name: string, behind: string) => layer('--gd-gloss', layer(name, behind));
      const frame = glass('--gd-frame', scene);
      const surfaces = [
        frame,
        glass('--gd-rail', scene),
        glass('--gd-card', frame),
        token('--bg-surface'),
        token('--bg-elevated'),
        token('--selected-surface'),
      ];
      const contrast = (foreground: number, background: number) =>
        (Math.max(foreground, background) + 0.05) / (Math.min(foreground, background) + 0.05);
      const ratios = Object.fromEntries(
        [
          '--text-primary',
          '--text-muted',
          '--text-dim',
          '--accent-cyan',
          '--semantic-green',
          '--semantic-red',
          '--semantic-amber',
          '--fixture-ink',
        ].map((name) => {
          const foreground = luminance(pixel(token(name)));
          return [
            name,
            Math.min(
              ...surfaces.map((surface) => {
                const background = luminance(pixel(surface));
                return contrast(foreground, background);
              })
            ),
          ];
        })
      );
      for (const input of document.querySelectorAll('.experiment-filters input')) {
        const name = input.getAttribute('aria-label');
        const style = getComputedStyle(input);
        const placeholder = getComputedStyle(input, '::placeholder');
        const background = luminance(pixel(style.backgroundColor));
        ratios[`${name} input`] = contrast(luminance(pixel(style.color)), background);
        ratios[`${name} placeholder`] = contrast(
          luminance(pixel(placeholder.color, style.backgroundColor)),
          background
        );
      }
      return ratios;
    }, theme);
    for (const name of ['Experiment class', 'Invariant', 'Outcome']) {
      expect(ratios).toHaveProperty(`${name} input`);
      expect(ratios).toHaveProperty(`${name} placeholder`);
    }
    for (const [token, ratio] of Object.entries(ratios))
      expect(ratio, `${theme} ${token}`).toBeGreaterThanOrEqual(4.5);
    if (theme === 'dark') {
      await page.getByRole('button', { name: 'Light appearance' }).click();
      await page.emulateMedia({ colorScheme: 'dark' });
    }
  }
});

test('sample counts do not animate and reduced motion disables page entrance', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.addInitScript(() => {
    const counts: string[] = [];
    Object.defineProperty(window, 'observedRecorderCounts', { value: counts });
    new MutationObserver(() => {
      const count = document.querySelector('.recorder-count-value')?.textContent;
      if (count) counts.push(count);
    }).observe(document, { subtree: true, childList: true, characterData: true });
  });
  await page.goto('/?sample=1');
  const content = page.locator('.content');
  await expect(content).toHaveAttribute('data-entrance-motion', 'enabled');
  const count = page.locator('.recorder-count-value').first();
  const expected = String(sample.run.metrics.experimentsCompleted);
  await expect(count).toHaveText(expected);
  await expect(content).toHaveCSS('opacity', '1');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(content).not.toHaveAttribute('data-entrance-motion', 'enabled');
  const seen = await page.evaluate(() => Reflect.get(window, 'observedRecorderCounts') as string[]);
  expect([...new Set(seen)]).toEqual([expected]);
});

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
  if (process.env.AFTERLIFE_FOCUSED_SCREENSHOTS) {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'dark' });
    await page.addInitScript(() => localStorage.setItem('afterlife-theme', 'dark'));
  }
  await page.goto('/?sample=1&view=blackout');
  await expect(page.getByRole('banner').getByText('SAMPLE FIXTURE')).toBeVisible();
  await expect(page.getByText('No recorded worker interruption or resume sequence.')).toBeVisible();
  await expect(page.locator('.worker-stages')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Interrupt agents', exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Restore worker', exact: true })).toBeDisabled();
  const receipt = page.getByRole('article').filter({ hasText: 'sample-reconciliation-receipt' });
  await expect(receipt).toContainText('4 → 5');
  await expect(receipt).toContainText('2026-12-19T02:00:08.000Z');
  await expect(receipt).toContainText('sample-checkpoint-authorization');
  await expect(receipt.getByRole('heading', { name: 'Skipped steps' }).locator('..')).toContainText(
    'Authorize payment'
  );
  await expect(
    receipt.getByRole('heading', { name: 'Steps executed after resume' }).locator('..')
  ).toContainText('Reconcile order');
  if (process.env.AFTERLIFE_FOCUSED_SCREENSHOTS) {
    await page.evaluate(() => document.fonts.ready);
    await receipt.scrollIntoViewIfNeeded();
    await page.screenshot({
      path: join(process.env.AFTERLIFE_FOCUSED_SCREENSHOTS, 'blackout-sample-1440.png'),
      fullPage: true,
    });
  }
  await page.getByRole('link', { name: 'Morning Reports', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'The payment outlived the checkout' })
  ).toBeVisible();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export JSON' }).click();
  const manifest = await download;
  expect(manifest.suggestedFilename()).toContain('.json');
  const exportedReport = JSON.parse(await readFile(await manifest.path(), 'utf8'));
  expect(exportedReport.source).toBe('SAMPLE FIXTURE');
  expect(exportedReport.handover).toMatchObject({ version: 1, source: 'SAMPLE' });
  const markdown = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export Markdown' }).click();
  expect(await readFile(await (await markdown).path(), 'utf8')).toContain(
    'Worker interruptions: Not measured'
  );
  await page.emulateMedia({ media: 'print' });
  await expect(page.getByRole('navigation', { name: 'Mission control' })).toBeHidden();
  await expect(
    page.getByRole('heading', { name: 'The payment outlived the checkout' })
  ).toBeVisible();
});

test('blackout stages an observed interruption and later resume, with a static reduced-motion view', async ({
  page,
  context,
}) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const digest = 'abc123'.repeat(10) + 'abcd';
  const unnamed = 'def456'.repeat(10) + 'defa';
  const campaignId = 'test-supervised-campaign';
  const experiment = { ...sample.experiments[0], id: digest, boundary: 'before_payment_commit' };
  const receipt = {
    ...sample.receipts[0],
    resumedAt: sample.run.startedAt,
    completedAt: sample.run.startedAt,
    outcome: 'completed',
    reexecutedSteps: [digest, unnamed],
  };
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.route('**/api/v1/health', (route) =>
    route.fulfill({ json: { status: 'ok', localDemoEnabled: true } })
  );
  await page.route('**/api/v1/campaigns', (route) =>
    route.fulfill({
      json: [
        {
          campaign: { id: campaignId, status: 'completed' },
          config: {},
          workers: [{ runId: sample.run.id }],
          interruptions: [],
          recoveryReceipts: [],
          verification: { campaignId, ok: true, findings: [] },
        },
      ],
    })
  );
  await page.route('**/experiments', (route) =>
    route.fulfill({
      json: { items: [experiment], nextCursor: null },
    })
  );
  await page.route('**/supervisor', async (route) => {
    const response = await route.fetch();
    await route.fulfill({
      response,
      json: { ...(await response.json()), checkpoint: receipt.checkpoint },
    });
  });
  await page.route('**/receipts', (route) =>
    route.fulfill({ json: { items: [receipt], nextCursor: null } })
  );
  await page.route('**/events', (route) =>
    route.fulfill({
      json: {
        items: ['worker.lease_acquired', 'worker.resume_started', 'worker.recovery_receipt'].map(
          (kind, index) => ({
            id: `synthetic-worker-${index}`,
            runId: sample.run.id,
            timestamp: sample.run.startedAt,
            sequence: 20 + index,
            kind,
            title: kind,
            recoveryReceiptId: receipt.id,
          })
        ),
        nextCursor: null,
      },
    })
  );
  await page.goto('/?view=blackout');
  const stages = page.locator('.worker-stages');
  await expect(stages).toHaveAttribute('data-sequence', 'paired');
  const resumed = stages.locator('[data-stage="resumed"]');
  await expect(resumed).toContainText('#21');
  await expect(stages).toHaveAttribute('data-stage-motion', 'enabled');
  const completed = stages.locator('[data-stage="completed"]');
  await expect(completed).toContainText('Recovery completed');
  await expect(completed.locator('code')).toHaveText(`#22 · ${sample.run.startedAt}`);
  await expect(completed).toHaveCSS('clip-path', 'none');
  await expect(page.getByRole('combobox', { name: 'Local supervisor campaign' })).toHaveValue(
    campaignId
  );
  await expect(page.locator('.blackout-layout .page-head')).toContainText('Campaign Status:');
  await expect(page.locator('.blackout-layout .page-head .status')).toHaveText('completed');
  await expect(page.getByText('Steps executed after resume: 2 recorded')).toBeVisible();
  await expect(page.getByText(/^Completed external operations:/)).toBeVisible();
  const card = page.getByRole('article').filter({ hasText: receipt.id });
  const step = card.getByText(digest.slice(0, 12), { exact: true }).locator('../..');
  const label = step.locator('.receipt-step-label');
  await expect(label).toHaveText(`${experiment.class} · ${experiment.boundary}`);
  await expect(label.locator('wbr')).toHaveCount(2);
  await expect(step.getByText(digest.slice(0, 12), { exact: true })).toHaveAttribute(
    'title',
    digest
  );
  await expect(card.getByText(unnamed.slice(0, 12), { exact: true })).toHaveAttribute(
    'title',
    unnamed
  );
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    const actions = card.locator('.receipt-step-digest');
    await expect(actions).toHaveCount(2);
    expect(
      await step.evaluate((row, isMobile) => {
        const label = row.querySelector('.receipt-step-label')!.getBoundingClientRect();
        const actions = row.querySelector('.receipt-step-digest')!.getBoundingClientRect();
        if (isMobile) {
          return label.width === row.getBoundingClientRect().width && label.bottom <= actions.top;
        }
        return (
          label.right <= actions.left && label.top < actions.bottom && label.bottom > actions.top
        );
      }, width === 390)
    ).toBe(true);
    expect(
      await actions.evaluateAll((groups) => {
        const rightEdges = groups.map((group) => group.getBoundingClientRect().right);
        return (
          rightEdges.every((edge) => edge === rightEdges[0]) &&
          groups.every((group) => {
            const [digest, button] = Array.from(group.children, (child) =>
              child.getBoundingClientRect()
            );
            return (
              digest.right <= button.left &&
              digest.top < button.bottom &&
              digest.bottom > button.top
            );
          })
        );
      })
    ).toBe(true);
  }
  await step.getByRole('button', { name: `Copy digest ${digest.slice(0, 12)}` }).click();
  await expect(step.getByRole('status')).toHaveText('Copied');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(digest);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(stages).not.toHaveAttribute('data-stage-motion', 'enabled');
  await expect(resumed).toBeVisible();
});

test('mobile Agent Survival keeps all columns reachable in its own scroll region', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?view=agents');
  await expect(page.getByText('Scroll sideways for more columns →')).toBeVisible();
  const region = page.getByRole('region', { name: 'Agent status table' });
  await region.focus();
  await expect(region).toBeFocused();
  await region.press('ArrowRight');
  await expect.poll(() => region.evaluate((element) => element.scrollLeft)).toBeGreaterThan(0);
  expect(
    await region.evaluate((element) => {
      element.scrollLeft = element.scrollWidth;
      const lastColumn = element.querySelector('th:last-child')!;
      return lastColumn.getBoundingClientRect().right <= element.getBoundingClientRect().right + 1;
    })
  ).toBe(true);
  expect(
    await page.locator('.content').evaluate((element) => element.scrollWidth <= element.clientWidth)
  ).toBe(true);
});

test('sample Dispatch downloads only redacted aggregates for the public card', async ({ page }) => {
  await page.goto('/?sample=1&view=dispatch');
  await expect(page.getByRole('heading', { name: 'Public Redacted Digest' })).toBeVisible();
  await page.getByRole('button', { name: 'Run send test (preview only)' }).click();
  await expect(page.locator('#dispatch-test-payload')).toContainText('"plain_text"');
  await expect(
    page.getByRole('status').filter({ hasText: 'No delivery was attempted.' })
  ).toBeVisible();
  const pending = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download SVG Social Card' }).click();
  const svg = await readFile(await (await pending).path(), 'utf8');
  expect(svg).toContain('SAMPLE FIXTURE');
  expect(svg).toContain('Not measured');
  expect(svg).not.toContain('The payment outlived the checkout');
  expect(svg).not.toContain('sample-checkout-run');
  const email = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Generate React-Email Private HTML Email' }).click();
  const html = await readFile(await (await email).path(), 'utf8');
  expect(html).toContain('The payment outlived the checkout');
  expect(html).toContain('SAMPLE FIXTURE');
});

test('Dispatch uses an in-app notification without opting in, and offers a local voice transcript', async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'Notification', { value: undefined, configurable: true });
  });
  await page.goto('/?sample=1&view=dispatch');
  const channel = page.getByRole('combobox', { name: 'Channel', exact: true });
  await channel.selectOption('Browser notifications');
  await page.getByRole('button', { name: 'Enable browser notifications' }).click();
  await expect(page.getByText(/In-app report alerts are enabled/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Disable browser notifications' })).toBeVisible();
  await page.getByRole('button', { name: 'Preview notification' }).click();
  await expect(page.getByText(/In-app notification:/)).toBeVisible();
  await channel.selectOption('Voice briefing');
  await page.getByRole('combobox', { name: 'Briefing length', exact: true }).selectOption('60');
  await expect(page.getByText(/This concludes the morning handover/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Generate cloud audio' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Create share link' })).toBeDisabled();
  await page.route('**/morning-report', async (route) => {
    const upstream = await route.fetch();
    const report = await upstream.json();
    await route.fulfill({ json: { ...report, handover: { ...report.handover, source: 'LIVE' } } });
  });
  await page.goto('/?view=dispatch');
  await expect(
    page.getByText('In-app notification: Your morning handover is ready.')
  ).toBeVisible();
});

test('contract server drives fixture mode, recorded replay, and read-only settings', async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(page.getByRole('heading', { name: 'Mission control' })).toBeVisible();
  const skipLink = page.getByRole('link', { name: 'Skip to content' });
  await expect(skipLink).toBeAttached();
  await page.keyboard.press('Tab');
  await expect(skipLink).toBeFocused();
  await expect(page.getByRole('heading', { name: /Operations Overview/ })).toHaveCount(0);
  await expect(page.getByRole('banner').getByText('TEST FIXTURE', { exact: true })).toBeVisible();
  await expect(page.getByText('Stream connected')).toBeVisible();
  await page.keyboard.press('Control+k');
  await expect(page.getByRole('dialog', { name: 'Command menu' })).toBeVisible();
  await page
    .getByRole('searchbox', { name: 'Find a command or recorded item' })
    .fill('change theme');
  await page.keyboard.press('Enter');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.getByRole('link', { name: 'Agent Topology' }).click();
  await expect(page.getByRole('heading', { name: 'Persisted agent observations' })).toBeVisible();
  await expect(page.getByText('Last observed: 02:00:06 UTC')).toBeVisible();
  await expect(page.getByRole('link', { name: 'React Flow' })).toBeVisible();
  await page.getByRole('link', { name: 'Experiments' }).click();
  await page.getByRole('button', { name: /: violated$/i }).click();
  await expect(page.getByText('Snapshot differences:')).toBeVisible();
  await page.getByRole('link', { name: 'Open recording' }).click();
  await expect(
    page.getByRole('heading', { name: 'Payment interrupted after authorization' })
  ).toBeVisible();
  await page.getByRole('link', { name: 'Incidents', exact: true }).click();
  const search = page.getByRole('searchbox', { name: 'Find incident' });
  await search.fill('unmatched record');
  await expect(page.getByText('No incidents match these filters.')).toBeVisible();
  await search.clear();
  await expect(page.getByRole('link', { name: 'Open recorded replay' })).toBeVisible();
  await page.getByRole('button', { name: 'Severity', exact: true }).click();
  await expect(page.getByRole('columnheader', { name: 'Severity' })).toHaveAttribute(
    'aria-sort',
    'descending'
  );
  await page.getByRole('combobox', { name: 'Severity', exact: true }).selectOption('high');
  await expect(page.getByRole('article').getByText('high', { exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'Open full incident' }).click();
  await expect(page.getByText('EXECUTION TRACE / RECOVERY OBSERVED')).toHaveCount(0);
  await expect(page.getByRole('complementary', { name: 'Incident properties' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Application interrupted' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Application restarted' })).toBeVisible();
  await page.getByRole('link', { name: 'Settings', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Control plane readiness' })).toBeVisible();
  await expect(page.getByText('Not enabled', { exact: true })).toBeVisible();
});

test('Observatory compares sample states and deep links to retained event evidence', async ({
  page,
}) => {
  await page.goto('/?sample=1&view=replay');
  const comparison = page.getByRole('region', { name: 'Parallel Universes' });
  await expect(
    comparison.getByRole('heading', { name: 'Parallel Universes · SAMPLE' })
  ).toBeVisible();
  await comparison.getByRole('button', { name: 'First divergence' }).click();
  await expect(comparison.getByText('First observed divergence:')).toBeVisible();
  await expect(comparison.getByText('Order present after recovery', { exact: true })).toBeVisible();
  await page.goto('/?sample=1&view=events&event=sample-recovered');
  const details = page.getByRole('complementary', { name: 'Event details' });
  await expect(details.getByRole('heading', { name: 'Application restarted' })).toBeVisible();
  await details.getByText('Redacted event JSON').click();
  await expect(details.locator('pre')).toContainText('application_recovered');
  await page.goto('/?sample=1&view=agents');
  await expect(page.getByRole('button', { name: 'KILL ALL AGENTS' })).toHaveCount(0);
});

test('closing a legacy Black Box deep link clears the event on reload', async ({ page }) => {
  await page.goto('/?sample=1&view=events&id=sample-recovered');
  const details = page.getByRole('complementary', { name: 'Event details' });
  await expect(details.getByRole('heading', { name: 'Application restarted' })).toBeVisible();
  await details.getByRole('button', { name: 'Close event' }).click();
  expect(new URL(page.url()).searchParams.has('id')).toBe(false);
  await page.reload();
  await expect(details).toHaveCount(0);
});

test('incident filters survive reload and can be restored locally', async ({ page }) => {
  await page.goto('/?sample=1&view=incidents');
  const filter = page.getByRole('searchbox', { name: 'Find incident' });
  await filter.fill('authorization');
  await page.getByRole('button', { name: 'Save filters' }).click();
  await page.reload();
  await expect(filter).toHaveValue('authorization');
  await filter.fill('');
  await page.getByRole('button', { name: 'Restore filters' }).click();
  await expect(filter).toHaveValue('authorization');
  await filter.fill('payment & severity=critical');
  await page.getByRole('button', { name: 'Save filters' }).click();
  await page.goto('/?sample=1&view=incidents&q=other');
  await page.getByRole('button', { name: 'Restore filters' }).click();
  await expect(filter).toHaveValue('payment & severity=critical');
  const restored = new URL(page.url()).searchParams;
  expect(restored.get('q')).toBe('payment & severity=critical');
  expect(restored.has('severity')).toBe(false);
  await filter.fill('');
  await page.getByRole('button', { name: 'Save filters' }).click();
  await filter.fill('no matching incident');
  await page.getByRole('button', { name: 'Restore filters' }).click();
  await expect(filter).toHaveValue('');
  expect(new URL(page.url()).searchParams.has('q')).toBe(false);
});

test('tabbing past unchanged elapsed bounds does not pin the timeline', async ({ page }) => {
  await page.goto('/?sample=1&view=events');
  await page.getByText('Set elapsed range', { exact: true }).click();
  const start = page.getByRole('spinbutton', { name: 'Start (seconds)' });
  const end = page.getByRole('spinbutton', { name: 'End (seconds)' });
  await start.click();
  await start.press('Tab');
  await expect(end).toBeFocused();
  await end.press('Tab');
  await expect(page.getByText(/Selected interval/)).toHaveCount(0);
  await start.fill('2');
  await start.press('Tab');
  await expect(page.getByText(/Selected interval/)).toBeVisible();
});

test('incident rows support j/k focus and Enter without capturing the search field', async ({
  page,
}) => {
  await page.route('**/runs/*/incidents*', (route) => {
    const incident = sample.incidents[0];
    return route.fulfill({
      json: {
        items: [incident, { ...incident, id: 'sample-second', title: 'Second synthetic incident' }],
        nextCursor: null,
      },
    });
  });
  await page.goto('/?view=incidents');
  const list = page.getByRole('table', { name: 'Recorded incidents' });
  const first = list.getByRole('link', { name: 'Payment interrupted after authorization' });
  const second = list.getByRole('link', { name: 'Second synthetic incident' });
  const search = page.getByRole('searchbox', { name: 'Find incident' });
  await search.press('j');
  await expect(search).toHaveValue('j');
  await search.clear();
  await first.press('j');
  await expect(second).toBeFocused();
  await page.keyboard.press('k');
  await expect(first).toBeFocused();
  await page.keyboard.press('j');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/id=sample-second/);
  await expect(
    page.getByRole('article').getByRole('heading', { name: 'Second synthetic incident' })
  ).toBeVisible();
});

for (const [size, width, height] of [
  ['desktop', 1440, 900],
  ['mobile', 390, 844],
] as const) {
  test(`dashboard evidence • ${size}`, async ({ page }) => {
    test.setTimeout(90000);
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.setViewportSize({ width, height });
    const screenshot = async (name: string) => {
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        width
      );
      expect(await page.locator('main').evaluate((main) => main.scrollWidth)).toBeLessThanOrEqual(
        await page.locator('main').evaluate((main) => main.clientWidth)
      );
      if (size === 'mobile' && !name.startsWith('command-palette')) {
        const broken = await page
          .locator('.status, .severity-chip, .badge')
          .evaluateAll((elements) =>
            elements
              .filter(
                (element) =>
                  element.getClientRects().length > 0 &&
                  (getComputedStyle(element).whiteSpace !== 'nowrap' ||
                    element.scrollWidth > element.clientWidth + 1)
              )
              .map((element) => element.textContent)
          );
        expect(broken).toEqual([]);
        await page.getByRole('button', { name: 'Toggle navigation' }).click();
        const navTargets = await page
          .getByRole('navigation', { name: 'Mission control' })
          .getByRole('link')
          .evaluateAll((links) => links.map((link) => link.getBoundingClientRect().height));
        expect(Math.min(...navTargets)).toBeGreaterThanOrEqual(38);
        await page.keyboard.press('Escape');
      }
      if (process.env.SCREENSHOT_DIR) {
        for (const theme of ['dark', 'light']) {
          await page.locator('html').evaluate((element, appearance) => {
            element.dataset.theme = appearance;
          }, theme);
          await page.screenshot({
            path: join(process.env.SCREENSHOT_DIR, name + '-' + size + '-' + theme + '.png'),
            animations: 'disabled',
            fullPage: size === 'mobile' && !name.startsWith('command-palette'),
            timeout: 12000,
          });
        }
        await page.locator('html').evaluate((element) => {
          element.dataset.theme = 'dark';
        });
      }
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
    await page.goto('/?sample=1');
    await expect(page.getByRole('heading', { name: 'Execution timeline' })).toBeVisible();
    await screenshot('overview-sample');
    if (size === 'mobile') {
      const briefing = page.getByLabel('Night summary');
      await expect(briefing).toBeInViewport();
      expect(await page.locator('body').evaluate((body) => body.scrollHeight)).toBeLessThan(1600);
    }
    await page.getByRole('button', { name: 'Jump to incident' }).click();
    await expect(page.getByRole('complementary', { name: 'Event details' })).toBeVisible();
    await screenshot('execution-timeline-sample');
    await page.goto('/?sample=1&view=replay&event=sample-violated');
    await expect(
      page.getByRole('heading', { name: 'Authorization has no persisted order' })
    ).toBeVisible();
    await screenshot('replay-sample');
    await page.goto('/?sample=1&view=blackout');
    await expect(page.getByRole('heading', { name: 'Blackout Mode', exact: true })).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'Interrupt agents', exact: true })
    ).toBeDisabled();
    await screenshot('blackout-sample');
    const receiptId = page.getByText('sample-reconciliation-receipt', { exact: true });
    await expect(receiptId).toBeVisible();
    const evidence = page.getByRole('article').filter({ has: receiptId }).locator('details');
    const identity = evidence.getByText('sample-order-persistence', { exact: true }).first();
    await expect(identity).toBeHidden();
    await evidence.getByText('Worker and operation evidence').click();
    await expect(identity).toBeVisible();
    await expect(
      evidence
        .locator('dt')
        .filter({ hasText: /^Reconciled$/ })
        .locator('..')
    ).toHaveText('ReconciledNone recorded');
    if (size === 'desktop') await receiptId.scrollIntoViewIfNeeded();
    await screenshot('recovery-receipt-sample');
    await page.goto('/?sample=1&view=incidents');
    await expect(page.getByRole('link', { name: 'Open recorded replay' })).toBeVisible();
    await screenshot('incidents-sample');
    await page.getByRole('link', { name: 'Open full incident' }).click();
    await expect(page.getByRole('link', { name: 'Back to incidents' })).toBeVisible();
    await screenshot('incident-full-sample');
    await page.goto('/?sample=1&view=report');
    await expect(
      page.getByRole('heading', { name: 'The payment outlived the checkout' })
    ).toBeVisible();
    await screenshot('morning-report-sample');
    await page.goto('/?sample=1&view=dispatch');
    await expect(page.getByRole('heading', { name: 'Public Redacted Digest' })).toBeVisible();
    await screenshot('dispatch-sample');
    await page.getByRole('combobox', { name: 'Channel' }).selectOption('WhatsApp Business');
    await expect(
      page.getByText('Not configured. No delivery is available for this channel.')
    ).toBeVisible();
    for (const [view, heading] of [
      ['topology', 'Agent Topology'],
      ['experiments', 'Experiments Matrix'],
      ['repairs', 'Repairs'],
      ['settings', 'Settings'],
      ['campaigns', 'Campaigns'],
      ['agents', 'Agents'],
      ['events', 'Black Box'],
      ['verification', 'Repairs'],
      ['integrations', 'Integrations'],
    ] as const) {
      await page.goto('/?sample=1&view=' + view);
      await expect(page.getByRole('heading', { name: new RegExp(heading) }).first()).toBeVisible();
      if (view === 'topology') await expect(page.locator('.agent-node')).toHaveCount(4);
      await screenshot(view + '-sample');
    }
    await page.goto('/?sample=1&view=campaigns&id=new');
    await expect(page.getByRole('button', { name: 'Start campaign' })).toBeDisabled();
    await screenshot('campaign-creation-sample');
    await page.goto('/?sample=1&view=agents&id=CHAOS');
    await expect(page.getByRole('link', { name: 'Close inspector' })).toBeVisible();
    await screenshot('agent-inspector-sample');
    await page.goto('/?sample=1&view=repairs');
    await page.getByRole('button', { name: 'Inspect source diff' }).click();
    await expect(page.getByText('awaiting reconciliation', { exact: false })).toBeVisible();
    await page.getByRole('button', { name: 'Side by side' }).click();
    await page
      .getByRole('navigation', { name: 'Changed files' })
      .getByRole('button', { name: 'order-status.ts' })
      .click();
    await expect(page.getByRole('row').filter({ hasText: 'diff --git' })).toBeFocused();
    await screenshot('code-diff-sample');
    await page.keyboard.press('Control+k');
    await expect(page.getByRole('dialog', { name: 'Command menu' })).toBeVisible();
    await screenshot('command-palette-sample');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: 'Command menu' })).toHaveCount(0);
    expect(errors).toEqual([]);
  });
}
