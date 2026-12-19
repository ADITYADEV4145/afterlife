import type { TirionAdapter, TirionVortexStatus } from './tirion.js';

export class VortexAdapter {
  constructor(private readonly tirion: TirionAdapter) {}

  detect(workspace: string): Promise<TirionVortexStatus> {
    return this.tirion.vortexStatus(workspace);
  }
}
