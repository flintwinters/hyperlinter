import type { Observation } from './observations';
import type { TemporalFile, CorrelationFinding, CorrelationTrigger } from './contracts';
import type { ChronolintConfig } from '../config';

export function pairEvidence(observations: readonly Observation[], left: number, right: number,
  a: TemporalFile, b: TemporalFile): Omit<CorrelationFinding, 'triggers'> {
  let n = 0, ac = 0, bc = 0, shared = 0;
  const commits: string[] = [];
  for (const observation of observations) {
    if (!observation.alive.has(left) || !observation.alive.has(right)) continue;
    n++;
    const ae = observation.edited.has(left), be = observation.edited.has(right);
    ac += Number(ae); bc += Number(be);
    if (ae && be) { shared++; commits.push(observation.id); }
  }
  return { paths: [a.path, b.path], modules: [a.module, b.module], observations: n, edits: [ac, bc], shared,
    rates: [shared / ac, shared / bc], lift: shared * n / (ac * bc),
    dependency: dependency(a, b), commits: commits.slice(0, 5) };
}
function dependency(a: TemporalFile, b: TemporalFile): CorrelationFinding['dependency'] {
  const ab = a.dependencies.includes(b.module), ba = b.dependencies.includes(a.module);
  if (ab && ba) return 'both';
  if (ab) return 'left-to-right';
  return ba ? 'right-to-left' : 'none';
}
/**
 * Independent triggers over a supported pair with at least `minimumLift` association; empty when none fires.
 * Lift is the primary signal. The rate trigger uses the stronger rate because ownership leaks are usually
 * one-sided: an owner rarely changes without its dependent, while the dependent often changes alone.
 * The lift floor keeps files that are merely edited often from firing the rate trigger.
 */
export function triggers(finding: Omit<CorrelationFinding, 'triggers'>, options: ChronolintConfig): CorrelationTrigger[] {
  if (finding.observations < options.minimumObservations || finding.shared < options.minimumShared
    || finding.lift < options.minimumLift) return [];
  const fired: CorrelationTrigger[] = [];
  if (finding.lift >= options.liftTrigger) fired.push('lift');
  if (Math.max(...finding.rates) >= options.rateTrigger) fired.push('rate');
  return fired;
}
export function compareFindings(a: CorrelationFinding, b: CorrelationFinding): number {
  return b.lift - a.lift || b.shared - a.shared || Math.max(...b.rates) - Math.max(...a.rates)
    || comparePaths(a.paths[0], b.paths[0]) || comparePaths(a.paths[1], b.paths[1]);
}
export function comparePaths(a: string, b: string): number { return a < b ? -1 : a > b ? 1 : 0; }
