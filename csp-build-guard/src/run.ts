/** Builds the context once (pages, policies, header rules) and runs every check over it. */
import { existsSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { checkHeaders } from './checks/headers.ts';
import { checkInlineHashes } from './checks/inline-hashes.ts';
import { checkJsBudget } from './checks/js-budget.ts';
import { checkLookbehind } from './checks/lookbehind.ts';
import { checkPolicy } from './checks/policy.ts';
import { checkSecrets, hideSecrets } from './checks/secrets.ts';
import { ConfigError, type GuardConfig, readTextFile } from './config.ts';
import { parseCsp, parseSerializedCsp } from './csp.ts';
import { parsePage } from './html.ts';
import { printable } from './report.ts';
import { buildOutputRules, type HeaderRule, headerValues, netlifyHeadersRules, vercelJsonFolders, vercelJsonRules } from './routes.ts';
import { type FolderUrls, openSite, type Site, urlPathsForPage } from './site.ts';
import type { Context, GuardReport, Page } from './types.ts';

/** The header rules of the deploy configuration, and which folder URLs that host serves. */
function readRules(config: GuardConfig, site: Site): { rules: HeaderRule[] | null; folderUrls: FolderUrls } {
  const csp = config.csp;
  if (csp === undefined || csp.from === 'meta' || csp.from === 'literal') return { rules: null, folderUrls: 'either' };
  let file: string;
  if (csp.from === 'vercel-json') file = resolve(config.configDir, csp.file);
  else if (csp.from === 'vercel-output') file = csp.file === undefined ? join(site.dir, 'config.json') : resolve(config.configDir, csp.file);
  else file = csp.file === undefined ? join(site.staticRoot, '_headers') : resolve(config.configDir, csp.file);
  if (!existsSync(file)) throw new ConfigError(`csp source ${csp.from}: ${file} does not exist`);
  const label = relative(process.cwd(), file) || file;
  const text = readTextFile(file);
  try {
    if (csp.from === 'netlify-headers') return { rules: netlifyHeadersRules(text, label), folderUrls: 'either' };
    const json: unknown = JSON.parse(text);
    if (csp.from === 'vercel-output') return { rules: buildOutputRules(json, label), folderUrls: 'either' };
    return { rules: vercelJsonRules(json, label), folderUrls: vercelJsonFolders(json, label) };
  } catch (error) {
    throw new ConfigError(`csp source ${csp.from}: ${printable((error as Error).message)}`);
  }
}

export interface RunOptions {
  readonly dir: string;
  readonly config: GuardConfig;
  /** The environment to read secret values from; defaults to process.env. */
  readonly env?: Readonly<Record<string, string | undefined>>;
}

export function runGuard({ dir, config, env = process.env }: RunOptions): GuardReport {
  const site = openSite(dir, config.basePath, config.exclude);
  const { rules: headerRules, folderUrls } = readRules(config, site);
  const prefix = site.buildOutput ? 'static/' : '';
  const pages: Page[] = site.pages.map((path) => {
    const parts = parsePage(readFileSync(join(site.staticRoot, path), 'utf8'));
    const urlPaths = urlPathsForPage(site, path, folderUrls);
    const csp = config.csp;
    let headers: Page['csp'] = [];
    if (csp?.from === 'literal') headers = [{ origin: 'literal', value: csp.value }];
    else if (headerRules !== null) headers = headerValues(headerRules, urlPaths, 'content-security-policy', folderUrls);
    // The browser enforces every <meta> policy in <head> next to the header ones, whatever the
    // configured source, so they are delivered too.
    const metas = csp === undefined ? [] : parts.metaPolicies.map((value, i) => ({ origin: `<meta> ${i + 1}`, value, meta: true }));
    const policies = [...parseCsp(headers.map((d) => d.value).join(', ')), ...metas.flatMap((d) => parseSerializedCsp(d.value) ?? [])];
    return { path, display: `${prefix}${path}`, urlPaths, parts, csp: [...headers, ...metas], policies };
  });
  const ctx: Context = { site, config, pages, headerRules, folderUrls, env };
  const hide = hideSecrets(ctx);
  const checks = [checkInlineHashes, checkPolicy, checkHeaders, checkSecrets, checkLookbehind, checkJsBudget].map((check) => hide(check(ctx)));
  return {
    ok: checks.every((c) => c.status !== 'fail'),
    dir: site.dir,
    staticRoot: site.staticRoot,
    pages: pages.length,
    checks,
  };
}
