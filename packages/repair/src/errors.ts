export type PhoenixEvidenceErrorCode =
  | 'phoenix_source_outside_package'
  | 'phoenix_symbol_not_in_range'
  | 'phoenix_evidence_reference_invalid';

const phoenixEvidenceErrorMessages: Record<PhoenixEvidenceErrorCode, string> = {
  phoenix_source_outside_package:
    'PHOENIX cited a source outside the deterministic evidence package.',
  phoenix_symbol_not_in_range: 'PHOENIX source reference does not contain its cited symbol.',
  phoenix_evidence_reference_invalid:
    'PHOENIX cited evidence outside the validated evidence package.',
};

export class PhoenixEvidenceError extends Error {
  public readonly code: PhoenixEvidenceErrorCode;

  public constructor(code: PhoenixEvidenceErrorCode) {
    super(phoenixEvidenceErrorMessages[code]);
    this.name = 'PhoenixEvidenceError';
    this.code = code;
  }
}
