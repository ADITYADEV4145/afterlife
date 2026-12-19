import { z } from 'zod';
import { reportSchema, type Report, type ExecutionMode } from './contract';

export function createDispatchContract() {
  return z.object({
    report: reportSchema.nullable(),
    isSample: z.boolean(),
    mode: z.enum(['live', 'fixture_test', 'recorded_replay']),
  });
}

export function validateDispatchProps(data: unknown) {
  return createDispatchContract().safeParse(data);
}

export interface DispatchProps {
  report: Report | null;
  isSample: boolean;
  mode: ExecutionMode;
}
