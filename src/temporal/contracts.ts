export interface TemporalFile {
  readonly path: string;
  readonly module: string;
  readonly dependencies: readonly string[];
}
/** Lift: association beyond chance. Rate: the stronger file's share of edits that also edit its partner. */
export type CorrelationTrigger = 'lift' | 'rate';
export interface CorrelationFinding {
  readonly paths: readonly [string, string];
  readonly modules: readonly [string, string];
  readonly observations: number;
  readonly edits: readonly [number, number];
  readonly shared: number;
  readonly rates: readonly [number, number];
  readonly lift: number;
  readonly dependency: 'none' | 'left-to-right' | 'right-to-left' | 'both';
  readonly commits: readonly string[];
  readonly triggers: readonly CorrelationTrigger[];
}

