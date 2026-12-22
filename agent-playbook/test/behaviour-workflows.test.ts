// Refusals that agent-playbook/README.md promises of workflowFindings, each made by one change to a
// workflow that is otherwise clean.
import { describe, expect, it } from 'vitest';
import { DEFAULT_WORKFLOW_POLICY, workflowFindings, type WorkflowPolicy } from '../src/workflow-secrets.ts';

const SHA = '0123456789abcdef0123456789abcdef01234567';

const workflow = ({ permissions = 'permissions:\n  contents: read\n', job = '', step = '' } = {}) =>
  `on: push
${permissions}jobs:
  check:
    runs-on: ubuntu-latest
${job}    steps:
      - uses: actions/setup-node@${SHA}
${step}`;

const rules = (text: string, policy: WorkflowPolicy = DEFAULT_WORKFLOW_POLICY) => workflowFindings(text, policy).map((f) => f.rule);

it('finds nothing in the clean workflow these cases start from', () => {
  expect(rules(workflow())).toEqual([]);
});

describe('write permissions', () => {
  it.each(['admin', 'Write', '${{ inputs.level }}', ''])('reports a permission level it cannot read: "%s"', (level) => {
    expect(rules(workflow({ permissions: `permissions:\n  contents: ${level}\n` }))).toEqual(['write-permission']);
  });

  it.each(['contents', 'packages', 'actions', 'pull-requests', 'deployments', 'security-events', 'statuses', 'checks', 'issues'])(
    'keeps %s: write a finding when a policy lists it in allowWrite',
    (name) => {
      const policy: WorkflowPolicy = { ...DEFAULT_WORKFLOW_POLICY, allowWrite: [name] };
      expect(rules(workflow({ job: `    permissions:\n      ${name}: write\n` }), policy)).toEqual(['write-permission']);
    },
  );

  it("allows a repository write in a job's own block and not at the top level", () => {
    const policy: WorkflowPolicy = { ...DEFAULT_WORKFLOW_POLICY, allowRepositoryWrite: ['contents'] };
    expect(rules(workflow({ job: '    permissions:\n      contents: write\n' }), policy)).toEqual([]);
    expect(rules(workflow({ permissions: 'permissions:\n  contents: write\n' }), policy)).toEqual(['write-permission']);
  });

  it('reports a missing top-level block when only a job declares permissions', () => {
    expect(rules(workflow({ permissions: '', job: '    permissions:\n      contents: read\n' }))).toEqual(['no-top-level-permissions']);
  });
});

it('still reads a secret on a # line that follows a blank line inside a run block', () => {
  const step = '      - run: |\n          echo one\n\n          # ${{ secrets.DEPLOY_TOKEN }}\n';
  expect(rules(workflow({ step }))).toEqual(['secret-expression']);
});

it.each(['20261201', '1a2b3c4'])('reports an action pinned to @%s, which is not a full commit SHA', (ref) => {
  expect(rules(workflow({ step: `      - uses: example/deploy@${ref}\n` }))).toEqual(['unpinned-action']);
});
