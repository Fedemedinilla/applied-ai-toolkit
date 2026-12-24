import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PAGES_DEPLOY_POLICY, RELEASE_POLICY, workflowFindings, type WorkflowPolicy } from '../src/workflow-secrets.ts';

const WORKFLOWS = new URL('../../.github/workflows/', import.meta.url);
const SHA = '3d3c42e5aac5ba805825da76410c181273ba90b1';
/**
 * The two workflows that publish: the static demos to GitHub Pages, and the npm packages through
 * Changesets. Every other file gets the default policy.
 */
const POLICIES: Readonly<Record<string, WorkflowPolicy>> = { 'pages.yml': PAGES_DEPLOY_POLICY, 'release.yml': RELEASE_POLICY };

// The rule pointed at this repository's own CI. Adding a secret, an environment or a write
// permission to a workflow fails the suite, so the decision is made in review, not by accident.
describe("this repository's workflows", () => {
  const files = readdirSync(WORKFLOWS).filter((f) => /\.ya?ml$/.test(f)).sort();

  it('exist, so the check below is not vacuous', () => {
    expect(files).toContain('ci.yml');
  });

  it.each(files)('%s holds no secret and cannot write beyond its policy', (file) => {
    const text = readFileSync(new URL(file, WORKFLOWS), 'utf8');
    expect(workflowFindings(text, POLICIES[file])).toEqual([]);
  });

  it('gives pages.yml its write permissions only in the deploy job, and ci.yml none', () => {
    const pages = readFileSync(new URL('pages.yml', WORKFLOWS), 'utf8');
    expect(pages).toMatch(/^permissions:\n  contents: read\n/m);
    expect(workflowFindings(pages).map((f) => f.rule).sort()).toEqual(['environment', 'write-permission', 'write-permission']);
  });

  it('gives release.yml its write permissions only in jobs, and the publish job only id-token', () => {
    const release = readFileSync(new URL('release.yml', WORKFLOWS), 'utf8');
    expect(release).toMatch(/^permissions:\n  contents: read\n/m);
    expect(release).toMatch(/^on:\n  push:\n    branches:\n      - main\n\npermissions:$/m);
    expect(release).not.toMatch(/pull_request/);
    // Under the default policy, the three writes and the environment are the only findings: contents
    // and pull-requests in the version job, environment and id-token in the publish job.
    expect(workflowFindings(release).map((f) => f.text)).toEqual(['contents: write', 'pull-requests: write', 'environment: npm', 'id-token: write']);
  });

  it('runs the publish job of release.yml in the npm environment', () => {
    const release = readFileSync(new URL('release.yml', WORKFLOWS), 'utf8');
    const publish = release.slice(release.search(/^  publish:$/m));
    expect(publish).toMatch(/^    environment: npm$/m);
    expect(publish).toMatch(/^      id-token: write$/m);
  });

  it('ci.yml really passes credential-shaped variables, so the placeholder check is exercised', () => {
    const text = readFileSync(new URL('ci.yml', WORKFLOWS), 'utf8');
    expect(text).toMatch(/^\s+[A-Z_]*(KEY|SECRET|PASSWORD)[A-Z_]*: ci-placeholder-/m);
  });
});

/** A minimal clean workflow; each test below breaks it in one way. */
const CLEAN = `name: CI
on:
  push:
permissions:
  contents: read
jobs:
  test:
    runs-on: ubuntu-latest
    env:
      APP_API_KEY: ci-placeholder-app-0001
      NODE_ENV: test
    steps:
      - name: Check out
        uses: actions/checkout@${SHA} # v7.0.1
        with:
          persist-credentials: false
      - run: npm test
`;

const rules = (text: string): string[] => workflowFindings(text).map((f) => `${f.line}:${f.rule}`);

describe('workflowFindings', () => {
  it('accepts the clean workflow', () => {
    expect(workflowFindings(CLEAN)).toEqual([]);
  });

  it('reports a secret read through an expression, and one handed to a reusable workflow', () => {
    expect(rules(CLEAN.replace('ci-placeholder-app-0001', '${{ secrets.APP_API_KEY }}'))).toEqual(['10:credential-value', '10:secret-expression']);
    expect(rules(CLEAN.replace('      - run: npm test\n', '      - run: npm test\n  deploy:\n    uses: ./.github/workflows/deploy.yml\n    secrets: inherit\n'))).toEqual([
      '20:secret-expression',
    ]);
  });

  it('reports the job token used inline', () => {
    expect(rules(CLEAN.replace('      - run: npm test\n', '      - uses: ./.github/actions/release\n        with:\n          token: ${{ github.token }}\n'))).toEqual(['19:secret-expression']);
  });

  it('reads the whole expression, so a format string or the index form cannot hide a secret', () => {
    const step = (expr: string) => CLEAN.replace('      - run: npm test', `      - run: echo "\${{ ${expr} }}"`);
    expect(rules(step("format('{0}', secrets.DEPLOY_TOKEN)"))).toEqual(['17:secret-expression']);
    expect(rules(step("github['token']"))).toEqual(['17:secret-expression']);
    expect(rules(step('github[ "token" ]'))).toEqual(['17:secret-expression']);
    expect(rules(step("format('{0}', github.token)"))).toEqual(['17:secret-expression']);
    expect(rules(step("format('{0}', github.sha)"))).toEqual([]);
    expect(rules(CLEAN.replace('      - run: npm test', '      - run: echo "${{ github.sha }}" "${{ secrets.X }}"'))).toEqual(['17:secret-expression']);
  });

  it('matches the contexts in any letter case and reads past "}}" inside a string literal', () => {
    const step = (expr: string) => CLEAN.replace('      - run: npm test', `      - run: echo "\${{ ${expr} }}"`);
    for (const expr of ['SECRETS.DEPLOY', 'Secrets.DEPLOY', 'GITHUB.TOKEN', 'GitHub.Token', "github['TOKEN']", "format('}}', secrets.DEPLOY)", "format('it''s }}', SECRETS.X)"]) {
      expect(rules(step(expr)), expr).toEqual(['17:secret-expression']);
    }
    expect(rules(step("format('}}', github.sha)"))).toEqual([]);
    expect(rules(step('GITHUB.SHA'))).toEqual([]);
  });

  it('reports a real-looking value in a credential-shaped variable, and leaves other variables alone', () => {
    const found = workflowFindings(CLEAN.replace('ci-placeholder-app-0001', 'sk-live-0000'));
    expect(found).toEqual([{ line: 10, rule: 'credential-value', text: 'APP_API_KEY: sk-live-0000' }]);
    expect(rules(CLEAN.replace('NODE_ENV: test', 'NODE_ENV: production'))).toEqual([]);
  });

  it('reads a quoted or dashed variable name, and reports an env entry it cannot read', () => {
    expect(rules(CLEAN.replace('APP_API_KEY: ci-placeholder-app-0001', '"APP_API_KEY": sk-live-0000'))).toEqual(['10:credential-value']);
    expect(rules(CLEAN.replace('APP_API_KEY: ci-placeholder-app-0001', "'APP_API_KEY': ci-placeholder-app-0001"))).toEqual([]);
    expect(rules(CLEAN.replace('APP_API_KEY: ci-placeholder-app-0001', 'MY-TOKEN: sk-live-0000'))).toEqual(['10:credential-value']);
    expect(rules(CLEAN.replace('APP_API_KEY: ci-placeholder-app-0001', '- APP_API_KEY=sk-live-0000'))).toEqual(['10:credential-value']);
    // A multi-line value belongs to its entry and is not read as entries of its own.
    expect(rules(CLEAN.replace('NODE_ENV: test', 'NOTES: |\n        API_KEY: some text'))).toEqual([]);
  });

  it('reports literal container credentials and a password inside a URL', () => {
    const container = (password: string) =>
      CLEAN.replace('    runs-on: ubuntu-latest\n', `    runs-on: ubuntu-latest\n    container:\n      image: ghcr.io/example/app@sha256:${'a'.repeat(64)}\n      credentials:\n        username: ci\n        password: ${password}\n`);
    expect(rules(container('hunter2-real-password'))).toEqual(['13:credential-value']);
    expect(rules(container('ci-placeholder-registry'))).toEqual([]);
    const url = (value: string) => CLEAN.replace('NODE_ENV: test', `DATABASE_URL: ${value}`);
    expect(rules(url('postgres://admin:realpass@db.example.test/app'))).toEqual(['11:credential-value']);
    expect(rules(url("'postgres://admin:ci-placeholder-db@localhost/app'"))).toEqual([]);
    expect(rules(url('postgres://localhost/app'))).toEqual([]);
  });

  it('accepts a quoted placeholder', () => {
    expect(rules(CLEAN.replace('ci-placeholder-app-0001', "'ci-placeholder-app-0001'"))).toEqual([]);
  });

  it('reports a deployment environment, which is where secrets for production live', () => {
    expect(rules(CLEAN.replace('    runs-on: ubuntu-latest\n', '    runs-on: ubuntu-latest\n    environment: production\n'))).toEqual(['9:environment']);
  });

  it('reports triggers that run with the base repository secrets on code from elsewhere', () => {
    expect(rules(CLEAN.replace('  push:', '  pull_request_target:'))).toEqual(['3:privileged-trigger']);
    expect(rules(CLEAN.replace('  push:', '  workflow_run:'))).toEqual(['3:privileged-trigger']);
  });

  it('reports write permissions and a missing top-level permissions block', () => {
    expect(rules(CLEAN.replace('contents: read', 'contents: write'))).toEqual(['5:write-permission']);
    expect(rules(CLEAN.replace('permissions:\n  contents: read', 'permissions: write-all'))).toEqual(['4:write-permission']);
    expect(rules(CLEAN.replace('permissions:\n  contents: read\n', ''))).toEqual(['1:no-top-level-permissions']);
  });

  it('allows only the write permissions and environments a policy names', () => {
    const deploy = CLEAN.replace(
      '    runs-on: ubuntu-latest\n',
      '    runs-on: ubuntu-latest\n    permissions:\n      pages: write\n      id-token: write\n    environment:\n      name: github-pages\n',
    );
    expect(rules(deploy)).toEqual(['10:write-permission', '11:write-permission', '12:environment']);
    expect(rules(deploy.replace('id-token: write', 'packages: write'))).toEqual(['10:write-permission', '11:write-permission', '12:environment']);
    expect(workflowFindings(deploy, PAGES_DEPLOY_POLICY)).toEqual([]);
    expect(rules(deploy.replace('id-token: write', 'contents: write')).length).toBe(3);
    const strict = (text: string) => workflowFindings(text, PAGES_DEPLOY_POLICY).map((f) => `${f.line}:${f.rule}`);
    expect(strict(deploy.replace('id-token: write', 'contents: write'))).toEqual(['11:write-permission']);
    expect(strict(deploy.replace('name: github-pages', 'name: production'))).toEqual(['12:environment']);
    expect(strict(deploy.replace('    environment:\n      name: github-pages\n', '    environment: github-pages\n'))).toEqual([]);
    expect(strict(deploy.replace('    environment:\n      name: github-pages\n', '    environment: production\n'))).toEqual(['12:environment']);
    // contents can push to the repository: a policy that lists it still gets the finding.
    const listed = workflowFindings(deploy.replace('id-token: write', 'contents: write'), { ...PAGES_DEPLOY_POLICY, allowWrite: ['pages', 'contents'] });
    expect(listed.map((f) => `${f.line}:${f.rule}`)).toEqual(['11:write-permission']);
  });

  it('reads write permissions in a flow mapping or under a quoted key, and fails on a value it cannot read', () => {
    expect(rules(CLEAN.replace('permissions:\n  contents: read', 'permissions: { contents: write }'))).toEqual(['4:write-permission']);
    expect(rules(CLEAN.replace('permissions:\n  contents: read', 'permissions: {}'))).toEqual([]);
    expect(rules(CLEAN.replace('permissions:\n  contents: read', 'permissions: read-all'))).toEqual([]);
    expect(rules(CLEAN.replace('contents: read', '"contents": write'))).toEqual(['5:write-permission']);
    expect(rules(CLEAN.replace('permissions:\n  contents: read', '"permissions":\n  contents: write'))).toEqual(['5:write-permission']);
    expect(rules(CLEAN.replace('permissions:\n  contents: read', 'permissions: ${{ fromJSON(vars.PERMS) }}'))).toEqual(['4:write-permission']);
  });

  it('reads quoted permission values', () => {
    expect(rules(CLEAN.replace('contents: read', "contents: 'write'"))).toEqual(['5:write-permission']);
    expect(rules(CLEAN.replace('contents: read', 'contents: "write"'))).toEqual(['5:write-permission']);
    expect(rules(CLEAN.replace('permissions:\n  contents: read', "permissions: 'write-all'"))).toEqual(['4:write-permission']);
  });

  it('reports a checkout that keeps the token in .git/config', () => {
    expect(rules(CLEAN.replace('persist-credentials: false', 'persist-credentials: true'))).toEqual(['14:persisted-credentials']);
    expect(rules(CLEAN.replace('        with:\n          persist-credentials: false\n', ''))).toEqual(['14:persisted-credentials']);
    expect(rules(CLEAN.replace('persist-credentials: false', "persist-credentials: 'false'"))).toEqual([]);
  });

  it('matches checkout in any letter case, and reads persist-credentials only from with:', () => {
    expect(rules(CLEAN.replace(`uses: actions/checkout@${SHA}`, `uses: Actions/Checkout@${SHA}`))).toEqual([]);
    const noOption = CLEAN.replace('        with:\n          persist-credentials: false\n', '');
    expect(rules(noOption.replace(`uses: actions/checkout@${SHA}`, `uses: Actions/Checkout@${SHA}`))).toEqual(['14:persisted-credentials']);
    // Under env: the setting is not a checkout input and changes nothing. Its name also looks like
    // a credential, so the env check reports the entry as well.
    expect(rules(CLEAN.replace('        with:\n', '        env:\n'))).toEqual(['14:persisted-credentials', '16:credential-value']);
  });

  it('reads a quoted uses value, so a quoted checkout is still checked', () => {
    expect(rules(CLEAN.replace(`uses: actions/checkout@${SHA}`, `uses: "actions/checkout@${SHA}"`))).toEqual([]);
    const quotedNoOption = CLEAN.replace(`uses: actions/checkout@${SHA}`, `uses: 'actions/checkout@${SHA}'`).replace(
      '        with:\n          persist-credentials: false\n',
      '',
    );
    expect(rules(quotedNoOption)).toEqual(['14:persisted-credentials']);
    expect(rules(CLEAN.replace(`uses: actions/checkout@${SHA}`, "uses: 'actions/checkout@v7'"))).toEqual(['14:unpinned-action']);
  });

  it('reports an action pinned to a tag or a branch, and accepts local actions', () => {
    expect(rules(CLEAN.replace(`@${SHA}`, '@v7'))).toEqual(['14:unpinned-action']);
    expect(rules(CLEAN.replace('      - run: npm test', '      - uses: ./.github/actions/setup'))).toEqual([]);
  });

  it('reports a container action by tag, and accepts one pinned to a digest', () => {
    expect(rules(CLEAN.replace('      - run: npm test', '      - uses: docker://alpine:latest'))).toEqual(['17:unpinned-action']);
    expect(rules(CLEAN.replace('      - run: npm test', '      - uses: docker://alpine'))).toEqual(['17:unpinned-action']);
    expect(rules(CLEAN.replace('      - run: npm test', `      - uses: docker://alpine@sha256:${'a'.repeat(64)}`))).toEqual([]);
    expect(rules(CLEAN.replace('      - run: npm test', `      - uses: docker://alpine:3.20@sha256:${'a'.repeat(64)}`))).toEqual([]);
  });

  it('ignores what a comment says, at the end of a line or on a line of its own', () => {
    // Without the comment stripping, each of these lines would produce a finding.
    expect(rules(CLEAN.replace('      - run: npm test', '      - run: npm test # ${{ secrets.APP_API_KEY }}'))).toEqual([]);
    expect(rules(CLEAN.replace('    runs-on: ubuntu-latest\n', '    runs-on: ubuntu-latest\n    # environment: production\n'))).toEqual([]);
    expect(rules(CLEAN.replace('  contents: read', '  contents: read\n  # packages: write'))).toEqual([]);
  });

  it('keeps a # inside a block scalar, where it is text and GitHub still fills in expressions', () => {
    const heredoc = '      - run: |\n          cat <<EOF\n          # ${{ secrets.TOKEN }}\n          EOF\n';
    expect(rules(CLEAN.replace('      - run: npm test\n', heredoc))).toEqual(['19:secret-expression']);
    const body = `      - uses: ./.github/actions/comment\n        with:\n          body: >-\n            # Report \${{ secrets.API_KEY }}\n`;
    expect(rules(CLEAN.replace('      - run: npm test\n', body))).toEqual(['20:secret-expression']);
    // The scalar ends at a line indented no deeper than its key, and comments count again there.
    const after = '      - run: |\n          echo hi\n      # ${{ secrets.TOKEN }}\n';
    expect(rules(CLEAN.replace('      - run: npm test\n', after))).toEqual([]);
  });
});

/** The shape of release.yml: a version job that can push and open a pull request, a publish job with OIDC. */
const RELEASE = `name: Release
on:
  push:
    branches:
      - main
permissions:
  contents: read
jobs:
  version:
    runs-on: ubuntu-latest
    permissions:
      contents: write
      pull-requests: write
    steps:
      - run: npx changeset version
  publish:
    runs-on: ubuntu-latest
    permissions:
      id-token: write
    steps:
      - run: npx changeset publish
`;

describe('RELEASE_POLICY', () => {
  const strict = (text: string) => workflowFindings(text, RELEASE_POLICY).map((f) => `${f.line}:${f.rule}`);

  it('accepts the version and publish jobs, which the default and Pages policies reject', () => {
    expect(strict(RELEASE)).toEqual([]);
    expect(rules(RELEASE)).toEqual(['12:write-permission', '13:write-permission', '19:write-permission']);
    expect(workflowFindings(RELEASE, PAGES_DEPLOY_POLICY).map((f) => f.line)).toEqual([12, 13]);
  });

  it('rejects every other write permission, in a job or at the top level', () => {
    for (const name of ['packages', 'actions', 'issues', 'deployments', 'statuses', 'checks', 'security-events', 'pages', 'attestations']) {
      expect(strict(RELEASE.replace('      pull-requests: write\n', `      pull-requests: write\n      ${name}: write\n`))).toEqual(['14:write-permission']);
    }
    expect(strict(RELEASE.replace('    permissions:\n      id-token: write\n', '    permissions: write-all\n'))).toEqual(['18:write-permission']);
  });

  it('rejects the repository writes at the top level, where they would reach every job', () => {
    expect(strict(RELEASE.replace('permissions:\n  contents: read', 'permissions:\n  contents: write'))).toEqual(['7:write-permission']);
    expect(strict(RELEASE.replace('permissions:\n  contents: read', 'permissions:\n  contents: read\n  pull-requests: write'))).toEqual(['8:write-permission']);
    // id-token is allowed in a job; at the top level every job could publish.
    expect(strict(RELEASE.replace('permissions:\n  contents: read', 'permissions:\n  contents: read\n  id-token: write'))).toEqual(['8:write-permission']);
  });

  it('rejects a job that holds id-token next to a repository write', () => {
    expect(strict(RELEASE.replace('      id-token: write\n', '      id-token: write\n      contents: write\n'))).toEqual(['20:write-permission']);
    expect(strict(RELEASE.replace('      pull-requests: write\n', '      pull-requests: write\n      id-token: write\n'))).toEqual([
      '12:write-permission',
      '13:write-permission',
    ]);
  });

  it('reads a quoted key and a flow mapping, so neither hides id-token next to a repository write', () => {
    for (const key of ['"id-token"', "'id-token'"]) {
      expect(strict(RELEASE.replace('      id-token: write\n', `      ${key}: write\n      contents: write\n`))).toEqual(['20:write-permission']);
      expect(strict(RELEASE.replace('      id-token: write\n', `      ${key}: write\n`))).toEqual([]);
    }
    expect(strict(RELEASE.replace('    permissions:\n      id-token: write\n', '    "permissions":\n      id-token: write\n      contents: write\n'))).toEqual([
      '20:write-permission',
    ]);
    const flow = (value: string) => strict(RELEASE.replace('    permissions:\n      id-token: write\n', `    permissions: ${value}\n`));
    expect(flow('{ id-token: write, contents: write }')).toEqual(['18:write-permission']);
    expect(flow('{ "id-token": "write", "contents": "write" }')).toEqual(['18:write-permission']);
    expect(flow('{id-token: write}')).toEqual([]);
    expect(strict(RELEASE.replace('permissions:\n  contents: read', 'permissions: { contents: read, id-token: write }'))).toEqual(['6:write-permission']);
  });

  it('accepts the npm environment, and reports any other name', () => {
    const inPublish = (block: string) =>
      strict(RELEASE.replace('    runs-on: ubuntu-latest\n    permissions:\n      id-token', `    runs-on: ubuntu-latest\n${block}    permissions:\n      id-token`));
    expect(inPublish('    environment: npm\n')).toEqual([]);
    expect(inPublish('    environment:\n      name: npm\n')).toEqual([]);
    for (const name of ['production', 'github-pages', 'npm-staging', 'NPM', '${{ github.ref_name }}']) {
      expect(inPublish(`    environment: ${name}\n`), name).toEqual(['18:environment']);
    }
  });

  it('still rejects secrets, the token written out and untrusted triggers', () => {
    const step = '      - run: npx changeset publish\n';
    expect(strict(RELEASE.replace(step, `${step}        env:\n          NPM_TOKEN: \${{ secrets.NPM_TOKEN }}\n`))).toEqual(['23:credential-value', '23:secret-expression']);
    expect(strict(RELEASE.replace(step, `${step}        env:\n          GITHUB_TOKEN: \${{ secrets.GITHUB_TOKEN }}\n`))).toEqual(['23:credential-value', '23:secret-expression']);
    expect(strict(RELEASE.replace(step, '      - uses: ./.github/actions/release\n        with:\n          github-token: ${{ github.token }}\n'))).toEqual(['23:secret-expression']);
    expect(strict(RELEASE.replace('  push:', '  pull_request_target:'))).toEqual(['3:privileged-trigger']);
  });
});

// Block-style YAML has several ways to write the same key or value. GitHub's own parser
// (@actions/workflow-parser 0.3.62) accepts each form below, so the check must read it too.
describe('workflowFindings, other spellings GitHub accepts', () => {
  const STEP = '      - run: npm test\n';
  const step = (text: string) => rules(CLEAN.replace(STEP, text));
  const inJob = (text: string) => rules(CLEAN.replace('    runs-on: ubuntu-latest\n', `    runs-on: ubuntu-latest\n${text}`));

  it('reads an expression that closes on a later line, and reports the line it opens on', () => {
    expect(step('      - run: |\n          curl -d "${{\n            secrets.DEPLOY\n          }}" https://example.test\n')).toEqual(['18:secret-expression']);
    expect(step('      - run: "echo ${{\n          secrets.DEPLOY }}"\n')).toEqual(['17:secret-expression']);
    expect(step('      - run: echo ${{\n          github.token }}\n      - run: echo ${{ secrets.X }}\n')).toEqual(['17:secret-expression', '19:secret-expression']);
    expect(step('      - run: echo ${{\n          github.sha }}\n')).toEqual([]);
  });

  it('reads the whole github context as the job token it holds', () => {
    const echo = (expr: string) => step(`      - run: echo "\${{ ${expr} }}"\n`);
    for (const expr of ['toJSON(github)', 'toJSON( GitHub )', "join(github.*, ' ')", "github[format('to{0}', 'ken')]", 'github[env.NAME]', '(github).token']) {
      expect(echo(expr), expr).toEqual(['17:secret-expression']);
    }
    for (const expr of ['github.sha', "github['sha']", 'github . sha', 'toJSON(github.event)', 'inputs.github', 'inputs.github-host', 'steps.github.outputs.x', "hashFiles('.github/x')"]) {
      expect(echo(expr), expr).toEqual([]);
    }
  });

  it('reads secrets, environment, uses, env and credentials under a quoted key', () => {
    expect(rules(`${CLEAN}  deploy:\n    uses: ./.github/workflows/deploy.yml\n    "secrets": inherit\n`)).toEqual(['20:secret-expression']);
    expect(inJob("    'environment': production\n")).toEqual(['9:environment']);
    expect(step('      - "uses": someone/action@main\n')).toEqual(['17:unpinned-action']);
    expect(rules(CLEAN.replace('    env:\n', '    "env":\n').replace('ci-placeholder-app-0001', 'sk-live-0000'))).toEqual(['10:credential-value']);
    expect(inJob(`    container:\n      image: node:24@sha256:${'a'.repeat(64)}\n      "credentials":\n        password: hunter2\n`)).toEqual(['12:credential-value']);
    const named = CLEAN.replace('    runs-on: ubuntu-latest\n', '    runs-on: ubuntu-latest\n    environment:\n      "name": github-pages\n');
    expect(workflowFindings(named, { ...PAGES_DEPLOY_POLICY })).toEqual([]);
  });

  it('leaves a quoted key alone inside a script, where it is text', () => {
    expect(step('      - run: |\n          cat > app.json <<EOF\n          { "a": 1,\n            "environment": "production",\n            "secrets": [] }\n          EOF\n')).toEqual([]);
  });

  it('reads past a YAML anchor on a key, a value or a block', () => {
    expect(rules(CLEAN.replace('    env:\n', '    env: &shared\n').replace('ci-placeholder-app-0001', 'sk-live-0000'))).toEqual(['10:credential-value']);
    expect(step('      - &pin uses: someone/action@main\n')).toEqual(['17:unpinned-action']);
    expect(step(`      - uses: &pin actions/checkout@${SHA}\n`)).toEqual(['17:persisted-credentials']);
    expect(step('      - run: &script |\n          # ${{ secrets.TOKEN }}\n')).toEqual(['18:secret-expression']);
  });

  it('reads an env block that opens a step, and an action named on the line after its key', () => {
    expect(step('      - env:\n          API_KEY: sk-live-0000\n        run: npm test\n')).toEqual(['18:credential-value']);
    expect(step('      - uses:\n          someone/action@main\n')).toEqual(['17:unpinned-action']);
  });

  it('ends an env block that opens a step where the env key starts, before the other keys of the step', () => {
    expect(step('      - env:\n          NODE_ENV: test\n        run: |\n          npm ci\n          npm test\n')).toEqual([]);
    expect(step(`      - env:\n          NODE_ENV: test\n        uses: someone/action@${SHA}\n        with:\n          key: deps-v1\n`)).toEqual([]);
    expect(step('      - &shared env:\n          NODE_ENV: test\n        run: |\n          npm ci\n')).toEqual([]);
    expect(step('      - env:\n          NODE_ENV: test\n          API_KEY: sk-live-0000\n        run: |\n          npm ci\n')).toEqual(['19:credential-value']);
  });
});

describe('workflowFindings, the images a job runs in', () => {
  const DIGEST = `@sha256:${'a'.repeat(64)}`;
  const inJob = (text: string) => rules(CLEAN.replace('    runs-on: ubuntu-latest\n', `    runs-on: ubuntu-latest\n${text}`));

  it('reports a job container or a service by tag', () => {
    expect(inJob('    container: node:24\n')).toEqual(['9:unpinned-action']);
    expect(inJob('    container:\n      image: node:24\n')).toEqual(['10:unpinned-action']);
    expect(inJob('    services:\n      db:\n        image: postgres:16\n      cache:\n        "image": redis:8\n')).toEqual(['11:unpinned-action', '13:unpinned-action']);
  });

  it('accepts an image pinned to its digest', () => {
    expect(inJob(`    container: 'node:24${DIGEST}'\n`)).toEqual([]);
    expect(inJob(`    container:\n      image: node:24${DIGEST}\n    services:\n      db:\n        image: postgres:16${DIGEST}\n`)).toEqual([]);
  });

  it('reports an image whose digest it cannot see', () => {
    expect(inJob('    container: ${{ matrix.image }}\n')).toEqual(['9:unpinned-action']);
    expect(inJob('    container: { image: node:24 }\n')).toEqual(['9:unpinned-action']);
    expect(inJob('    container:\n      node:24\n')).toEqual(['9:unpinned-action']);
    expect(inJob('    container:\n      image:\n        node:24\n')).toEqual(['10:unpinned-action']);
  });

  it('reports services written in flow style, whose images it cannot see', () => {
    expect(inJob("    services: { db: { image: 'postgres:16' } }\n")).toEqual(['9:unpinned-action']);
    expect(inJob("    services:\n      { db: { image: 'postgres:16' } }\n")).toEqual(['10:unpinned-action']);
    expect(inJob("    services:\n      db: { image: 'postgres:16' }\n")).toEqual(['10:unpinned-action']);
  });

  it('leaves alone an input, a variable or a script line with the same name', () => {
    const input = `      - uses: someone/action@${SHA}\n        with:\n          container: web\n          image: web:1\n`;
    const script = '      - run: |\n          services:\n            db:\n              image: web:1\n          container: web\n';
    expect(rules(CLEAN.replace('      - run: npm test\n', input + script))).toEqual([]);
    expect(rules(CLEAN.replace('NODE_ENV: test', 'container: web'))).toEqual([]);
  });

  it("fails when the PostgreSQL service of this repository's CI loses its digest", () => {
    const ci = readFileSync(new URL('ci.yml', WORKFLOWS), 'utf8');
    const tagged = ci.replace(/(image: postgres:[\d.]+)@sha256:[0-9a-f]{64}/, '$1');
    expect(tagged).not.toBe(ci);
    expect(workflowFindings(tagged).map((f) => f.rule)).toEqual(['unpinned-action']);
  });
});
