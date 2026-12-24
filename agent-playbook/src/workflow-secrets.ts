/**
 * "CI holds no secrets", as a check over GitHub Actions workflow files.
 *
 * Coding agents push branches. A workflow that reads a repository secret runs on every branch that
 * triggers it, so a branch pushed by an agent session could change the workflow and print the
 * secret, or use it against production. The safe arrangement is a CI that verifies and holds
 * nothing: deploys come from the host's own Git integration, and database changes are applied by
 * a person's request outside CI. This module turns that arrangement into findings a test can
 * assert empty, so adding a secret to CI fails the suite and forces the decision to be revisited.
 *
 * The parser is line-based on purpose: the checks look for keys that are recognizable on one line,
 * and it needs no YAML dependency. It reads block-style YAML as GitHub's own examples write it, with
 * keys in quotes or not and with anchors; a workflow written in flow style ({ a: b }) is out of
 * scope. Permissions are the exception, since the rule that keeps id-token apart from repository
 * writes depends on them: a flow mapping is read, and a value the check cannot read is a finding.
 */

export interface WorkflowPolicy {
  /** Every value under an env: block whose name looks like a credential must match this. */
  readonly placeholder: RegExp;
  /**
   * Permissions this workflow may set to write, by name. Empty by default. A static-site deploy
   * through GitHub Pages needs `pages` and `id-token`, which publish an artifact and nothing else;
   * `contents`, `packages` and `write-all` stay findings whatever this lists.
   */
  readonly allowWrite?: readonly string[];
  /** Deployment environments this workflow may name, such as `github-pages`. Empty by default. */
  readonly allowEnvironments?: readonly string[];
  /**
   * Permissions from the never-write set below that this workflow may still set to write. Empty by
   * default, and only RELEASE_POLICY lists any. Each one is allowed in a job's own permissions
   * block only: at the top level it would reach every job. And never in a job that also holds
   * `id-token: write`, so the job that can publish cannot push to the repository.
   */
  readonly allowRepositoryWrite?: readonly string[];
  /** When true, every write permission at the top level is a finding, whatever the lists allow. */
  readonly writeInJobsOnly?: boolean;
}

export const DEFAULT_WORKFLOW_POLICY: WorkflowPolicy = { placeholder: /^ci-placeholder-[\w-]+$/ };

/** The policy for a workflow that only deploys a static site to GitHub Pages. */
export const PAGES_DEPLOY_POLICY: WorkflowPolicy = {
  ...DEFAULT_WORKFLOW_POLICY,
  allowWrite: ['pages', 'id-token'],
  allowEnvironments: ['github-pages'],
};

/**
 * The policy for .github/workflows/release.yml, which versions and publishes the npm packages with
 * Changesets. Its version job pushes a branch and opens the "Version Packages" pull request
 * (`contents` and `pull-requests`); its publish job holds `id-token`, for npm trusted publishing
 * and provenance, and runs in the `npm` environment, which the trusted publisher of each package
 * names. No secret: the actions take the job token as their default input, so the workflow never
 * writes a secrets or github.token expression.
 */
export const RELEASE_POLICY: WorkflowPolicy = {
  ...DEFAULT_WORKFLOW_POLICY,
  allowWrite: ['id-token'],
  allowEnvironments: ['npm'],
  allowRepositoryWrite: ['contents', 'pull-requests'],
  writeInJobsOnly: true,
};

/**
 * Never allowed to write, even when a policy lists them in allowWrite: each one can change the
 * repository. A policy can allow some of them only through allowRepositoryWrite.
 */
const NEVER_WRITE = new Set(['contents', 'packages', 'actions', 'pull-requests', 'deployments', 'security-events', 'statuses', 'checks', 'issues']);

export interface Finding {
  readonly line: number;
  readonly rule:
    | 'secret-expression'
    | 'environment'
    | 'privileged-trigger'
    | 'write-permission'
    | 'no-top-level-permissions'
    | 'persisted-credentials'
    | 'unpinned-action'
    | 'credential-value';
  readonly text: string;
}

const CREDENTIAL_NAME = /(KEY|SECRET|TOKEN|PASSWORD|PASSWD|CREDENTIAL|PRIVATE)/i;
const PINNED = /@[0-9a-f]{40}(\s|$)/;
/** A container image is pinned by its digest; a tag such as :latest can be replaced upstream. */
const IMAGE_PINNED = /@sha256:[0-9a-f]{64}$/;
/** The password of a URL with credentials in it, as in scheme://user:password@host. */
const URL_PASSWORD = /:\/\/[^/\s:@]+:([^@\s]+)@/;

interface Line {
  readonly number: number;
  readonly indent: number;
  /** As written, without the comment and the trailing spaces. */
  readonly text: string;
  /** The text as the checks of a key read it (see plainKey). Inside a block scalar, the same text. */
  readonly code: string;
}

/** A key whose value is a block scalar (`run: |`, `body: >-`); group 1 runs up to the key. */
const BLOCK_SCALAR = /^(\s*(?:-\s+)?)\S[^:]*:\s*[|>][-+0-9]*\s*$/;

/**
 * The line with its key out of quotes and without YAML anchors or tags, which GitHub reads through:
 * `- &step "uses": &pin a/b@v1` becomes `- uses: a/b@v1`.
 */
function plainKey(text: string): string {
  return text
    .replace(/^(\s*(?:-\s+)*)(?:[&!][^\s{}[\],]*\s+)+/, '$1')
    .replace(/^(\s*(?:-\s+)*)(['"])([\w-]+)\2(\s*:)/, '$1$3$4')
    .replace(/^(\s*(?:-\s+)*[\w-]+\s*:\s+)(?:[&!][^\s{}[\],]*(?:\s+|$))+/, '$1')
    .trimEnd();
}

function lines(text: string): Line[] {
  // The column of the key that opened the block scalar being read, or -1 outside one.
  let scalarKey = -1;
  return text.split(/\r?\n/).map((raw, i) => {
    const indent = raw.length - raw.trimStart().length;
    if (scalarKey >= 0 && (raw.trim() === '' || indent > scalarKey)) {
      // Inside a block scalar a # is text, and GitHub still fills in the expressions on that line.
      return { number: i + 1, indent, text: raw.trimEnd(), code: raw.trimEnd() };
    }
    // A # starts a comment at the line start or after a space, outside quotes. Workflow values
    // rarely quote a #, and a false cut only hides text from the checks after it.
    const uncommented = raw.replace(/(^|\s)#.*$/, '').trimEnd();
    const code = plainKey(uncommented);
    const scalar = BLOCK_SCALAR.exec(code);
    scalarKey = scalar?.[1] === undefined ? -1 : scalar[1].length;
    return { number: i + 1, indent, text: uncommented, code };
  });
}

/**
 * The lines nested under the key on line `at`, by indentation. `column` is where that key starts. By
 * default it is the line's indentation, which on a `- key:` line takes in the whole step.
 */
function blockUnder(all: readonly Line[], at: number, column = all[at]?.indent ?? 0): Line[] {
  const out: Line[] = [];
  for (let i = at + 1; i < all.length; i += 1) {
    const line = all[i];
    if (line === undefined || line.code.trim() === '') continue;
    if (line.indent <= column) break;
    out.push(line);
  }
  return out;
}

/** The entries of the block under line `at`: the lines at the indentation of its first one. */
function entriesUnder(all: readonly Line[], at: number, column?: number): Line[] {
  const block = blockUnder(all, at, column);
  const indent = block[0]?.indent;
  return block.filter((line) => line.indent === indent);
}

/** Every line of the step that holds line `at`, from its dash to the next item at its level. */
function stepOf(all: readonly Line[], at: number): Line[] {
  let start = at;
  while (start >= 0 && !/^\s*-\s/.test(all[start]?.code ?? '')) start -= 1;
  const dash = all[start];
  if (dash === undefined) return [];
  return [dash, ...blockUnder(all, start)];
}

const unquote = (value: string): string => value.trim().replace(/^(['"])(.*)\1$/, '$2');

/** A permissions key, quoted or not; group 2 is what follows the colon. */
const PERMISSIONS = /^\s*(['"]?)permissions\1\s*:(.*)$/;
/** One `name: value` entry of a permissions block or flow mapping, the name quoted or not. */
const KEY_VALUE = /^\s*(['"]?)([\w-]+)\1\s*:(.*)$/;

/**
 * The bodies of the ${{ }} expressions in a text, and where each opens. Each runs to the "}}" that
 * closes it outside a string literal ('...' with '' for a quote, as GitHub writes them), so neither
 * a '}' in format('{0}', secrets.X) nor a '}}' in format('}}', secrets.X) ends it early.
 */
function expressionBodies(code: string): Array<{ at: number; body: string }> {
  const bodies: Array<{ at: number; body: string }> = [];
  let at = code.indexOf('${{');
  while (at !== -1) {
    let i = at + 3;
    let quoted = false;
    while (i < code.length && (quoted || !code.startsWith('}}', i))) {
      if (code[i] === "'") quoted = !quoted;
      i++;
    }
    bodies.push({ at, body: code.slice(at + 3, i) });
    at = code.indexOf('${{', i + 2);
  }
  return bodies;
}

/**
 * True when the body of an expression reads a secret or the job token. GitHub resolves context and
 * property names in any letter case, so SECRETS.X and GitHub.Token count too. The token is matched
 * as github.token and as github['token']. The github context holds it, so the whole context, as in
 * toJSON(github) or github.*, and an index the check cannot read count as well.
 */
function readsSecret(body: string): boolean {
  if (/\bsecrets\b/i.test(body) || /\bgithub\s*(?:\.\s*token\b|\[\s*(['"])token\1\s*\])/i.test(body)) return true;
  const code = body.replace(/'(?:[^']|'')*'/g, "''");
  return /(?<![\w.-])github\b(?!-|\s*\.\s*\w|\s*\[\s*(?:''|"[^"]*")\s*\])/i.test(code);
}

/**
 * The numbers of the lines where an expression that reads a secret opens. The text is read whole,
 * because an expression can close on a later line.
 */
function secretLines(all: readonly Line[]): Set<number> {
  const text = all.map((line) => line.text).join('\n');
  const found = new Set<number>();
  let number = 1;
  let from = 0;
  for (const { at, body } of expressionBodies(text)) {
    number += text.slice(from, at).split('\n').length - 1;
    from = at;
    if (readsSecret(body)) found.add(number);
  }
  return found;
}

/**
 * The lines that name an image a job runs in without its digest: a job's container: and the image:
 * under it or under a service. One the check cannot read, such as an expression, is on the list.
 */
function unpinnedImages(all: readonly Line[]): Set<Line> {
  const under = (line: Line): Line[] => entriesUnder(all, line.number - 1);
  const named = (entries: readonly Line[], name: string): Line[] => entries.filter((line) => KEY_VALUE.exec(line.code)?.[2] === name);
  const value = (line: Line): string => unquote(KEY_VALUE.exec(line.code)?.[3] ?? '');
  const jobKeys = named(all.filter((line) => line.indent === 0), 'jobs').flatMap(under).flatMap(under);
  // services: with a value on its line is flow style, whose images the check cannot see.
  const services = named(jobKeys, 'services').flatMap((line) => (value(line) === '' ? under(line) : [line]));
  const runsIn = [...named(jobKeys, 'container'), ...services];
  const images = runsIn.map((line) => (value(line) === '' ? (named(under(line), 'image')[0] ?? line) : line));
  return new Set(images.filter((line) => !IMAGE_PINNED.test(value(line))));
}

export function workflowFindings(text: string, policy: WorkflowPolicy = DEFAULT_WORKFLOW_POLICY): Finding[] {
  const all = lines(text);
  const findings: Finding[] = [];
  const add = (line: Line, rule: Finding['rule']): void => {
    findings.push({ line: line.number, rule, text: line.text.trim() });
  };

  const secrets = secretLines(all);
  const images = unpinnedImages(all);
  let topPermissions = false;
  all.forEach((line, i) => {
    const code = line.code;
    if (secrets.has(line.number) || /^\s*secrets\s*:/.test(code)) add(line, 'secret-expression');
    const environment = /^\s*environment\s*:(.*)$/.exec(code)?.[1];
    if (environment !== undefined) {
      // `environment: name` or a block with `name: name` under it.
      const name =
        environment.trim() === ''
          ? blockUnder(all, i)
              .map((l) => /^\s*name\s*:(.*)$/.exec(l.code)?.[1])
              .find((v) => v !== undefined)
          : environment;
      if (name === undefined || !(policy.allowEnvironments ?? []).includes(unquote(name))) add(line, 'environment');
    }
    if (/\bpull_request_target\b|\bworkflow_run\b/.test(code)) add(line, 'privileged-trigger');
    const permissions = PERMISSIONS.exec(code)?.[2];
    if (line.indent === 0 && permissions !== undefined) topPermissions = true;
    if (permissions !== undefined) {
      const value = unquote(permissions);
      // A block under the key, or a flow mapping on its line, read entry by entry. Anything else
      // but read-all is a value the check cannot read, so it fails closed.
      const pairs =
        value === ''
          ? blockUnder(all, i).map((entry) => ({ pair: KEY_VALUE.exec(entry.code), entry }))
          : /^\{.*\}$/.test(value)
            ? value.slice(1, -1).split(',').filter((part) => part.trim() !== '').map((part) => ({ pair: KEY_VALUE.exec(part), entry: line }))
            : undefined;
      if (pairs === undefined && value !== 'read-all') add(line, 'write-permission');
      const writes: Array<{ name: string; entry: Line }> = [];
      for (const { pair, entry } of pairs ?? []) {
        const [name, level] = [pair?.[2], pair?.[3] === undefined ? undefined : unquote(pair[3])];
        if (name === undefined || level === undefined || !['read', 'write', 'none'].includes(level)) add(entry, 'write-permission');
        else if (level === 'write') writes.push({ name, entry });
      }
      const holdsIdToken = writes.some((w) => w.name === 'id-token');
      for (const { name, entry } of writes) {
        const allowed = NEVER_WRITE.has(name)
          ? (policy.allowRepositoryWrite ?? []).includes(name) && line.indent > 0 && !holdsIdToken
          : (policy.allowWrite ?? []).includes(name);
        if (!allowed || (policy.writeInJobsOnly === true && line.indent === 0)) add(entry, 'write-permission');
      }
    }

    const usesRaw = /^\s*(?:-\s*)?uses\s*:\s*(.*)$/.exec(code)?.[1];
    const uses = usesRaw === undefined ? undefined : unquote(usesRaw);
    const pinned = uses?.startsWith('docker://') === true ? IMAGE_PINNED.test(uses) : PINNED.test(`${uses ?? ''} `);
    if ((uses !== undefined && !uses.startsWith('./') && !pinned) || images.has(line)) {
      add(line, 'unpinned-action');
    }
    // actions/checkout keeps the job's token in .git/config unless the step says otherwise.
    // One finding per step, on its uses line, whether the option is missing or set to true.
    // GitHub resolves owner and repository names in any letter case, so the match ignores it. The
    // option counts only as an input under the step's own with: block.
    if (uses?.toLowerCase().startsWith('actions/checkout@') === true) {
      const [dash] = stepOf(all, i);
      const inputs = dash === undefined ? undefined : entriesUnder(all, dash.number - 1).find((l) => /^\s*with\s*:\s*$/.test(l.code));
      const persist =
        inputs === undefined
          ? undefined
          : entriesUnder(all, inputs.number - 1)
              .map((l) => /^\s*(['"]?)persist-credentials\1\s*:(.*)$/.exec(l.code)?.[2])
              .find((v) => v !== undefined);
      if (persist === undefined || unquote(persist) !== 'false') add(line, 'persisted-credentials');
    }

    // An env: block, or the registry login of a container or service (credentials: with username
    // and password under it).
    if (/^\s*(?:-\s+)?(env|credentials)\s*:\s*$/.test(code)) {
      // Each entry, the name quoted or not. An entry the check cannot read is a finding, so it
      // fails closed as the permissions check does; the lines of a multi-line value are skipped.
      // After a dash the block ends at the key's own column, where the step's next key starts.
      const column = /^\s*(?:-\s+)?/.exec(line.text)?.[0].length;
      for (const entry of entriesUnder(all, i, column)) {
        const pair = KEY_VALUE.exec(entry.code);
        const [name, value] = [pair?.[2], pair?.[3] === undefined ? undefined : unquote(pair[3])];
        if (name === undefined || value === undefined) add(entry, 'credential-value');
        else if (CREDENTIAL_NAME.test(name) && !policy.placeholder.test(value)) add(entry, 'credential-value');
        else {
          // A password inside a URL (DATABASE_URL: postgres://user:pass@host) under any name.
          const password = URL_PASSWORD.exec(value)?.[1];
          if (password !== undefined && !policy.placeholder.test(password)) add(entry, 'credential-value');
        }
      }
    }
  });
  if (!topPermissions) findings.push({ line: 1, rule: 'no-top-level-permissions', text: 'permissions: is missing at the top level' });
  return findings;
}
