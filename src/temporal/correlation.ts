import { observations } from './observations';
import { pairEvidence, triggers, compareFindings, comparePaths } from './pairEvidence';
import type { ChronolintConfig } from '../config';
import { isTestFile } from '../project';
import type { HistorySnapshot } from '../history';

import type { TemporalFile, CorrelationFinding } from './contracts';
/**
 * All qualifying cross-ownership pairs, without transitive clustering. A module owns the modules nested
 * beneath it, so co-change inside one subtree is cohesion; tests are expected to change with what they check.
 * Siblings and test-to-test pairs remain comparable.
 */
export function correlate(history: HistorySnapshot, files: readonly TemporalFile[], options: ChronolintConfig) {
  const tracked = files.filter(file => history.paths.includes(file.path)).sort((a, b) => comparePaths(a.path, b.path));
  const { eligible, oversized } = observations(history, tracked.map(file => file.path), options.maximumFiles);
  const findings: CorrelationFinding[] = [];
  for (let left = 0; left < tracked.length; left++) for (let right = left + 1; right < tracked.length; right++) {
    const a = tracked[left], b = tracked[right];
    if (sharesOwnership(a, b)) continue;
    const evidence = pairEvidence(eligible, left, right, a, b);
    const fired = triggers(evidence, options);
    if (fired.length) findings.push({ ...evidence, triggers: fired });
  }
  findings.sort(compareFindings);
  return { findings, filters: { oversized, eligible: eligible.length, analyzedFiles: tracked.length } };
}
function sharesOwnership(a: TemporalFile, b: TemporalFile): boolean {
  const contains = (outer: string, inner: string) => outer === inner || inner.startsWith(`${outer}/`);
  return contains(a.module, b.module) || contains(b.module, a.module) || isTestFile(a.path) !== isTestFile(b.path);
}
