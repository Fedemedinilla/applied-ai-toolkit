/**
 * The build folder as the checks see it: where the static files are, which HTML pages it serves at
 * which URLs, and how a URL in a page maps back to a file.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, posix, relative, resolve, sep } from 'node:path';
import { matchesAny } from './glob.ts';

export interface Site {
  /** The folder passed with --dir. Every file under it is scanned for secrets. */
  readonly dir: string;
  /** Where the served files are: --dir itself, or its static/ folder for a Vercel Build Output. */
  readonly staticRoot: string;
  /** True when --dir is a Vercel Build Output folder (config.json with a version, static/, and no page outside static/ and functions/). */
  readonly buildOutput: boolean;
  readonly basePath: string;
  /** HTML pages, as paths relative to the static root with forward slashes, sorted. */
  readonly pages: readonly string[];
}

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    // A dangling symlink (ENOENT) or a symlink loop (ELOOP).
    return false;
  }
}

/**
 * Every file under a folder, as forward-slash paths relative to it, sorted. A symlink counts as
 * what it points to; a dangling one points to nothing a host could serve, so it is skipped, and so is a symlink loop.
 */
export function listFiles(root: string): string[] {
  const names = readdirSync(root, { recursive: true, encoding: 'utf8' });
  // A name that is not UTF-8 comes back with U+FFFD in it. That name opens nothing, so the file, or
  // the whole folder, would look like a dangling symlink and be left out.
  const unreadable = names.find((p) => p.includes('\uFFFD'));
  if (unreadable !== undefined) throw new InputError(`${root} holds a name that is not UTF-8 (${unreadable}), so the guard cannot read every file; rename it`);
  return names
    .filter((p) => isFile(join(root, p)))
    .map((p) => p.split(sep).join('/'))
    .sort();
}

/** A --dir that cannot be read as a build folder. The CLI reports it with exit code 2. */
export class InputError extends Error {
  override name = 'InputError';
}

export function openSite(dir: string, basePath: string, exclude: readonly string[]): Site {
  const root = resolve(dir);
  if (!existsSync(root) || !statSync(root).isDirectory()) throw new InputError(`--dir ${dir} is not a folder`);
  let buildOutput = false;
  const configJson = join(root, 'config.json');
  if (existsSync(configJson) && existsSync(join(root, 'static'))) {
    try {
      buildOutput = typeof (JSON.parse(readFileSync(configJson, 'utf8')) as { version?: unknown }).version === 'number';
    } catch {
      buildOutput = false;
    }
  }
  // A Build Output keeps its pages in static/, and prerendered fallbacks in functions/. Any other page means an ordinary build.
  if (buildOutput && listFiles(root).some((p) => p.endsWith('.html') && !/^(?:static|functions)\//.test(p))) buildOutput = false;
  const staticRoot = buildOutput ? join(root, 'static') : root;
  const html = listFiles(staticRoot).filter((p) => p.endsWith('.html'));
  const pages = html.filter((p) => !matchesAny(p, exclude));
  // With no page, every page-based check would pass over nothing: a wrong --dir or a build that
  // wrote elsewhere would turn CI green.
  if (pages.length === 0) {
    const where = buildOutput ? `${dir}/static` : dir;
    throw new InputError(`--dir ${where} holds no .html page${html.length ? ' outside exclude' : ''}, so there is nothing to check`);
  }
  return { dir: root, staticRoot, buildOutput, basePath: basePath.replace(/\/+$/, ''), pages };
}

/**
 * The URLs a host serves a folder's index page at, "/blog/" and "/blog". `both`: each of them, so each needs its headers.
 * `slash` or `no-slash`: that one, and the other redirects to it. `either`: the guard cannot tell, and one is enough.
 */
export type FolderUrls = 'both' | 'slash' | 'no-slash' | 'either';

/**
 * The URL paths a page can be requested at. "blog/index.html" is "/blog/index.html", "/blog/" and
 * "/blog"; "about.html" is also "/about" (clean URLs), or "/about/" on a host that adds the slash.
 * Header rules are matched against all of them.
 */
export function urlPathsForPage(site: Site, page: string, folderUrls: FolderUrls = 'either'): string[] {
  const full = `${site.basePath}/${page}`;
  if (page === 'index.html' || page.endsWith('/index.html')) {
    const folder = full.slice(0, -'index.html'.length);
    if (folder === '/') return [full, folder];
    return [full, ...(folderUrls === 'no-slash' ? [] : [folder]), ...(folderUrls === 'slash' ? [] : [folder.slice(0, -1)])];
  }
  return page.endsWith('.html') ? [full, `${full.slice(0, -'.html'.length)}${folderUrls === 'slash' ? '/' : ''}`] : [full];
}

export type Resolved =
  | { readonly kind: 'file'; readonly url: string; readonly file: string }
  | { readonly kind: 'external' | 'missing' | 'bare' | 'invalid'; readonly url: string };

/**
 * Maps a script URL found in a page or a module to a file in the static root. `from` is the URL
 * path of the document or module it appears in, for relative URLs. With `specifier`, the URL is a
 * module import specifier, where a name that is not a URL and does not start with "/", "./" or
 * "../" is bare (resolved by an import map, which this guard does not read).
 */
export function resolveUrl(site: Site, from: string, url: string, specifier = false): Resolved {
  if (specifier && !/^(?:[a-z][a-z0-9+.-]*:|\/|\.\.?\/)/i.test(url)) return { kind: 'bare', url };
  // A URL the browser cannot parse (`https://bad host/a.js`) loads nothing; it is reported, not thrown.
  const base = new URL(from, 'http://site.invalid').href;
  if (!URL.canParse(url, base)) return { kind: 'invalid', url };
  const parsed = new URL(url, base);
  if (parsed.origin !== 'http://site.invalid') return { kind: 'external', url };
  let path: string;
  try {
    path = decodeURIComponent(parsed.pathname);
  } catch {
    return { kind: 'missing', url: parsed.pathname };
  }
  const prefix = `${site.basePath}/`;
  if (!path.startsWith(prefix)) return { kind: 'missing', url: path };
  const relativePath = posix.normalize(path.slice(prefix.length));
  const file = resolve(site.staticRoot, relativePath);
  if (relative(site.staticRoot, file).startsWith('..') || !existsSync(file) || !statSync(file).isFile()) return { kind: 'missing', url: path };
  return { kind: 'file', url: path, file };
}

export const pageUrl = (site: Site, page: string): string => `${site.basePath}/${page}`;
