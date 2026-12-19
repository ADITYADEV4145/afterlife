import { createHash } from 'node:crypto';
import { readFileSync, realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compareCodeUnits } from '@afterlife/domain';
import {
  CHECKOUT_CONTRACT,
  checkoutFixtureManifestSchema,
  type CheckoutFixtureManifest,
} from './contract.js';

const checkoutRoot = realpathSync(
  resolve(fileURLToPath(new URL('../../../fixtures/checkout', import.meta.url)))
);
const sourcePaths = ['manifest.json', 'package.json', 'src/index.ts', 'src/process.ts'].sort(
  compareCodeUnits
);

export function loadCheckoutFixtureManifest(root = checkoutRoot): CheckoutFixtureManifest {
  const fixtureRoot = realpathSync(root);
  const manifestPath = resolve(fixtureRoot, 'manifest.json');
  const manifest = checkoutFixtureManifestSchema.parse(
    JSON.parse(readFileSync(manifestPath, 'utf8')) as unknown
  );
  const contractBoundaries = CHECKOUT_CONTRACT.boundaries.map(({ id }) => id);
  if (
    manifest.boundaries.length !== contractBoundaries.length ||
    manifest.boundaries.some((boundary, index) => boundary !== contractBoundaries[index])
  ) {
    throw new Error('Registered checkout fixture manifest and behavioral contract disagree.');
  }
  return manifest;
}

export function checkoutFixtureRevision(root = checkoutRoot): string {
  const fixtureRoot = realpathSync(root);
  const hash = createHash('sha256');
  for (const relativePath of sourcePaths) {
    hash.update(relativePath);
    hash.update('\0');
    hash.update(readFileSync(resolve(fixtureRoot, relativePath)));
    hash.update('\0');
  }
  return hash.digest('hex');
}

export function checkoutFixtureRoot(root = checkoutRoot): string {
  return realpathSync(root);
}

export function checkoutFixtureProcessEntry(root = checkoutRoot): string {
  return resolve(realpathSync(root), 'dist/process.js');
}
