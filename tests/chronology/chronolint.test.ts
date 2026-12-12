import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { loadHyperlinterConfig } from '../../src/config';
import type { HistoryCommit } from '../../src/history';
import { correlate, correlationDiagnostics, type TemporalRule, type CorrelationFinding, temporalRules } from '../../src/temporal';
import { moduleScoreDiagnostics } from '../../src/scoring';

const config = loadHyperlinterConfig();
import { files, snapshot, support } from './fixtures';

test('inclusive support boundary, deterministic evidence and dependency context', () => {
  const rule: TemporalRule<ReturnType<typeof correlate>> = temporalRules[0];
  const result = rule.analyze(snapshot(support()), files, config.chronolint);
  const finding: CorrelationFinding | undefined = result.findings[0];
  assert.ok(finding);
  assert.equal(result.findings.length, 1);
  assert.deepEqual(result.findings[0], { paths: ['a', 'b'], modules: ['a', 'b'], observations: 30, edits: [5, 5], shared: 5,
    rates: [1, 1], lift: 6, dependency: 'left-to-right', commits: ['0', '1', '2', '3', '4'], triggers: ['lift', 'rate'] });
  assert.deepEqual(correlate(snapshot(support()), [...files].reverse(), config.chronolint), result);
  assert.deepEqual(moduleScoreDiagnostics(correlationDiagnostics(result.findings), config), []);
  assert.match(correlationDiagnostics(result.findings)[0].message, /shared invariant needs one owner/);
});

test('rejects inadequate support, independent high frequencies and same ownership', () => {
  assert.equal(correlate(snapshot(support().slice(0, 29)), files, config.chronolint).findings.length, 0);
  assert.equal(correlate(snapshot(support().map((edits, i) => i === 0 ? ['a'] : edits)), files, config.chronolint).findings.length, 0);
  assert.equal(correlate(snapshot(Array.from({ length: 30 }, () => ['a', 'b'])), files, config.chronolint).findings.length, 0);
  assert.equal(correlate(snapshot(support()), files.map(file => ({ ...file, module: 'same' })), config.chronolint).findings.length, 0);
});

test('one-sided co-change fires the rate trigger alone', () => {
  // b always changes with a; a often changes alone: N=30, edits 12/5, shared 5, rates .417/1, lift 2.5.
  const history = snapshot([...Array.from({ length: 5 }, () => ['a', 'b']), ...Array.from({ length: 7 }, () => ['a']),
    ...Array.from({ length: 18 }, () => ['c'])]);
  assert.deepEqual(correlate(history, files, config.chronolint).findings.map(finding => finding.triggers), [['rate']]);
});

test('triggers fire independently and every threshold is inclusive', () => {
  // N=30, edits 10/10, shared 8: rates .8/.8, lift 2.4.
  const history = snapshot([...Array.from({ length: 8 }, () => ['a', 'b']), ['a'], ['a'], ['b'], ['b'], ...Array.from({ length: 18 }, () => ['c'])]);
  const fired = (options: Partial<typeof config.chronolint>) =>
    correlate(history, files, { ...config.chronolint, ...options }).findings.map(finding => finding.triggers);
  assert.deepEqual(fired({}), [['rate']]);
  assert.deepEqual(fired({ rateTrigger: .8 }), [['rate']]);
  assert.deepEqual(fired({ rateTrigger: .80001 }), []);
  assert.deepEqual(fired({ rateTrigger: 1, liftTrigger: 2.4 }), [['lift']]);
  assert.deepEqual(fired({ rateTrigger: 1, liftTrigger: 2.40001 }), []);
  assert.deepEqual(fired({ minimumLift: 2.4 }), [['rate']]);
  assert.deepEqual(fired({ minimumLift: 2.40001 }), []);
});

test('nested modules and test-to-source pairs share ownership; siblings and test pairs do not', () => {
  type Placed = { path: string; module: string };
  const pair = (a: Placed, b: Placed) => {
    const placed = (name: string) => name === 'a' ? a.path : name === 'b' ? b.path : name;
    const history = snapshot(support().map(edits => edits.map(placed)));
    return correlate({ ...history, paths: ['a', 'b', 'c'].map(placed) },
      [{ ...a, dependencies: [] }, { ...b, dependencies: [] }, files[2]], config.chronolint).findings.length;
  };
  assert.equal(pair({ path: 'src/eval.rs', module: 'src/eval' }, { path: 'src/eval/atomic.rs', module: 'src/eval/atomic' }), 0);
  assert.equal(pair({ path: 'src/eval.rs', module: 'src/eval' }, { path: 'tests/execution.rs', module: 'tests/execution' }), 0);
  assert.equal(pair({ path: 'src/eval.rs', module: 'src/eval' }, { path: 'src/evaluation.rs', module: 'src/evaluation' }), 1);
  assert.equal(pair({ path: 'src/t/ty.rs', module: 'src/t/ty' }, { path: 'src/t/shape.rs', module: 'src/t/shape' }), 1);
  assert.equal(pair({ path: 'tests/a.rs', module: 'tests/a' }, { path: 'tests/b.rs', module: 'tests/b' }), 1);
});

test('creation limits overlap; excluded renames still traverse identities', () => {
  const history = snapshot(support());
  const commits = [...history.commits];
  commits[5] = { ...commits[5], changes: [{ path: 'a', kind: 'A', contentChanged: true }] };
  assert.equal(correlate({ ...history, commits }, files, config.chronolint).findings.length, 0);
  const renamed = snapshot(support());
  const rename: HistoryCommit = { id: 'rename', parents: [], timestamp: 100, changes: [{ path: 'a', previousPath: 'old', kind: 'R', contentChanged: false },
    ...Array.from({ length: 20 }, (_, i) => ({ path: `other${i}`, kind: 'M' as const, contentChanged: true }))] };
  const older = renamed.commits.map(commit => ({ ...commit, changes: commit.changes.map(change => ({ ...change, path: change.path === 'a' ? 'old' : change.path })) }));
  const result = correlate({ ...renamed, commits: [rename, ...older] }, files, config.chronolint);
  assert.equal(result.findings.length, 1); assert.equal(result.filters.oversized, 1);
});


test('versioned chronology configuration rejects invalid engine policy', (t) => {
  fs.mkdirSync('artifacts', { recursive: true });
  const root = fs.mkdtempSync(path.resolve('artifacts/chronolint-config-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const chronolint of [undefined, { ...config.chronolint, window: 0 }, { ...config.chronolint, maximumFiles: 1.2 },
    { ...config.chronolint, rateTrigger: 1.01 }, { ...config.chronolint, liftTrigger: 0 },
    { ...config.chronolint, minimumLift: 0 }]) {
    fs.writeFileSync(path.join(root, 'hyperlinter.config.json'), JSON.stringify({ ...config, chronolint }));
    assert.throws(() => loadHyperlinterConfig(root), /chronolint/);
  }
});

test('non-content commits add no observations and both dependency directions remain advisory', () => {
  const history = snapshot(support());
  const mode: HistoryCommit = { id: 'mode', parents: [], timestamp: 99,
    changes: [{ path: 'a', kind: 'M', contentChanged: false }] };
  const unrelated: HistoryCommit = { id: 'external', parents: [], timestamp: 100,
    changes: [{ path: 'outside', kind: 'A', contentChanged: true }] };
  const result = correlate({ ...history, commits: [mode, unrelated, ...history.commits] },
    files.map(file => ({ ...file, dependencies: file.path === 'b' ? ['a'] : file.dependencies })), config.chronolint);
  assert.equal(result.filters.eligible, 30);
  assert.equal(result.findings[0].dependency, 'both');
  assert.equal(result.findings[0].observations, 30);
});
