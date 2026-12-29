/**
 * Reads what a JavaScript or TypeScript file imports, from the TypeScript AST. Comments and strings
 * that look like imports are not imports, and an AST walk does not confuse them the way a regex does.
 */
import ts from 'typescript';

export type RefKind =
  /** import ... from 'x', import 'x' */
  | 'import'
  /** export ... from 'x', export * from 'x' */
  | 'export'
  /** import('x') in code */
  | 'dynamic'
  /** require('x'), anywhere in the file, inside a function or not */
  | 'require'
  /** import x = require('x') */
  | 'import-equals'
  /** typeof import('x'), import('x').T in a type position */
  | 'import-type'
  /** new URL('x', import.meta.url): bundlers emit the file as an asset or a worker */
  | 'url'
  /** import.meta.glob(...): every file matching a pattern */
  | 'glob';

export interface ModuleRef {
  readonly kind: RefKind;
  /** The literal text, or null when the argument is computed (a variable, a template with ${}). */
  readonly specifier: string | null;
  /** Erased by the compiler: brings no code at runtime. */
  readonly typeOnly: boolean;
  /** `import { type A }`: the module runs, but every binding is a type (see hasOnlyInlineTypes). */
  readonly inlineTypesOnly: boolean;
  readonly line: number;
  readonly column: number;
}

export interface Located {
  readonly line: number;
  readonly column: number;
  /** A short excerpt of the code, for the report. */
  readonly text: string;
}

const KIND_BY_EXTENSION: Record<string, ts.ScriptKind> = {
  '.ts': ts.ScriptKind.TS,
  '.mts': ts.ScriptKind.TS,
  '.cts': ts.ScriptKind.TS,
  '.tsx': ts.ScriptKind.TSX,
  '.js': ts.ScriptKind.JS,
  '.mjs': ts.ScriptKind.JS,
  '.cjs': ts.ScriptKind.JS,
  '.jsx': ts.ScriptKind.JSX,
};

export const CODE_EXTENSIONS: readonly string[] = Object.keys(KIND_BY_EXTENSION);

export function isCodeFile(path: string): boolean {
  return CODE_EXTENSIONS.some((ext) => path.endsWith(ext));
}

export function parse(path: string, content: string): ts.SourceFile {
  const ext = CODE_EXTENSIONS.find((e) => path.endsWith(e)) ?? '.ts';
  return ts.createSourceFile(path, content, ts.ScriptTarget.Latest, true, KIND_BY_EXTENSION[ext]);
}

const lineStartsCache = new WeakMap<ts.SourceFile, readonly number[]>();

/**
 * Offsets where each line starts, splitting on \n only (so \r\n too). TypeScript's own line map also
 * breaks on U+2028, U+2029 and a lone \r, which git, GitHub and editors do not count as new lines.
 */
function lineStarts(file: ts.SourceFile): readonly number[] {
  const cached = lineStartsCache.get(file);
  if (cached !== undefined) return cached;
  const starts = [0];
  for (let i = file.text.indexOf('\n'); i !== -1; i = file.text.indexOf('\n', i + 1)) starts.push(i + 1);
  lineStartsCache.set(file, starts);
  return starts;
}

const position = (file: ts.SourceFile, node: ts.Node) => positionAt(file, node.getStart(file));

function positionAt(file: ts.SourceFile, offset: number): { line: number; column: number } {
  const starts = lineStarts(file);
  let low = 0;
  let high = starts.length - 1;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if ((starts[mid] ?? 0) <= offset) low = mid;
    else high = mid - 1;
  }
  // A byte order mark is not a column an editor shows.
  const bom = low === 0 && file.text.startsWith('﻿') ? 1 : 0;
  return { line: low + 1, column: offset - (starts[low] ?? 0) - bom + 1 };
}

/**
 * The first syntax error of a file, or null when TypeScript parsed all of it. After an error the parser guesses, and an import
 * can end up inside a string or be left out. `parseDiagnostics` is not in TypeScript's public types. The public ways to the same
 * list parse the file again or build a program for it. The version is pinned, and a release without the field stops the run
 * here instead of passing every file.
 */
export function syntaxError(file: ts.SourceFile): Located | null {
  const { parseDiagnostics } = file as ts.SourceFile & { parseDiagnostics?: readonly ts.DiagnosticWithLocation[] };
  if (parseDiagnostics === undefined) throw new Error(`TypeScript ${ts.version} does not say whether it could parse a file`);
  const [first] = parseDiagnostics;
  if (first === undefined) return null;
  return { ...positionAt(file, first.start), text: ts.flattenDiagnosticMessageText(first.messageText, ' ').replace(/\.$/, '') };
}

function excerpt(file: ts.SourceFile, node: ts.Node): string {
  const text = node.getText(file).replace(/\s+/g, ' ');
  return text.length > 80 ? `${text.slice(0, 77)}...` : text;
}

/** The text of a string literal or a template without ${}; null when the value is computed. */
function literalText(expression: ts.Expression | undefined): string | null {
  const node = expression === undefined ? undefined : unwrap(expression);
  return node !== undefined && (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) ? node.text : null;
}

function isImportMeta(expression: ts.Expression): boolean {
  const node = unwrap(expression);
  return ts.isMetaProperty(node) && node.keywordToken === ts.SyntaxKind.ImportKeyword && node.name.text === 'meta';
}

function isUrlClass(expression: ts.Expression): boolean {
  const node = unwrap(expression);
  return ts.isIdentifier(node) && node.text === 'URL';
}

function isImportMetaUrl(expression: ts.Expression): boolean {
  const node = unwrap(expression);
  return ts.isPropertyAccessExpression(node) && isImportMeta(node.expression) && node.name.text === 'url';
}

/** `import(x)`, `import.defer(x)` or `import.source(x)`. TypeScript parses the last two as calls of a meta property. */
function isImportCall(node: ts.Node): node is ts.CallExpression {
  if (!ts.isCallExpression(node)) return false;
  const callee = node.expression;
  return callee.kind === ts.SyntaxKind.ImportKeyword || (ts.isMetaProperty(callee) && callee.keywordToken === ts.SyntaxKind.ImportKeyword && callee.name.text !== 'meta');
}

/**
 * `import type ...` (TypeScript 5.9 reports it in phaseModifier; isTypeOnly is deprecated since
 * `import defer`) or `export type ...`. Only these are erased. `import { type A }` and
 * `export { type A } from 'x'` keep the module: under verbatimModuleSyntax tsc emits
 * `import {} from 'x'`, and Node's type stripping keeps the import, so the module runs.
 */
export function isTypeOnlyDeclaration(node: ts.ImportDeclaration | ts.ExportDeclaration): boolean {
  if (ts.isExportDeclaration(node)) return node.isTypeOnly;
  return node.importClause?.phaseModifier === ts.SyntaxKind.TypeKeyword;
}

/**
 * Bindings exist and every one is marked `type`: `import { type A, type B } from 'x'`. The module
 * still runs, but no value crosses; `import type` says the same thing and is erased.
 */
export function hasOnlyInlineTypes(node: ts.ImportDeclaration | ts.ExportDeclaration): boolean {
  if (isTypeOnlyDeclaration(node)) return false;
  if (ts.isExportDeclaration(node)) {
    const clause = node.exportClause;
    return clause !== undefined && ts.isNamedExports(clause) && clause.elements.length > 0 && clause.elements.every((e) => e.isTypeOnly);
  }
  const clause = node.importClause;
  const bindings = clause?.namedBindings;
  return (
    clause !== undefined &&
    clause.name === undefined &&
    bindings !== undefined &&
    ts.isNamedImports(bindings) &&
    bindings.elements.length > 0 &&
    bindings.elements.every((e) => e.isTypeOnly)
  );
}

const MODULE_MODULE = new Set(['module', 'node:module']);
const requireCalleeCache = new WeakMap<ts.SourceFile, (callee: ts.Expression) => boolean>();

/** Without the parentheses and what the compiler erases around a value: `x as T`, `x satisfies T`, `x!`, `<T>x`, `x<T>`. */
function unwrap(node: ts.Expression): ts.Expression {
  let current = node;
  while (
    ts.isParenthesizedExpression(current) ||
    ts.isAsExpression(current) ||
    ts.isSatisfiesExpression(current) ||
    ts.isNonNullExpression(current) ||
    ts.isTypeAssertionExpression(current) ||
    ts.isExpressionWithTypeArguments(current)
  ) {
    current = current.expression;
  }
  return current;
}

/**
 * Whether a callee calls Node's require in this file: `require` or `(require)`, a variable set to
 * `createRequire(...)`, or `createRequire(...)` called directly. createRequire counts when it comes
 * from `module` or `node:module`: imported by name or renamed, through a namespace, or destructured
 * from `require('node:module')`.
 */
function requireCallee(file: ts.SourceFile): (callee: ts.Expression) => boolean {
  const cached = requireCalleeCache.get(file);
  if (cached !== undefined) return cached;
  const names = new Set(['require']);
  const creators = new Set<string>();
  const namespaces = new Set<string>();
  const isCreator = (callee: ts.Expression): boolean => {
    const c = unwrap(callee);
    if (ts.isIdentifier(c)) return creators.has(c.text);
    const object = ts.isPropertyAccessExpression(c) && c.name.text === 'createRequire' ? unwrap(c.expression) : null;
    return object !== null && ts.isIdentifier(object) && namespaces.has(object.text);
  };
  const isRequire = (callee: ts.Expression): boolean => {
    const c = unwrap(callee);
    if (ts.isIdentifier(c)) return names.has(c.text);
    return ts.isCallExpression(c) && isCreator(c.expression);
  };
  requireCalleeCache.set(file, isRequire);
  if (!file.text.includes('createRequire')) return isRequire;
  for (const node of file.statements) {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier) && MODULE_MODULE.has(node.moduleSpecifier.text)) {
      const clause = node.importClause;
      const bindings = clause?.namedBindings;
      if (clause?.name !== undefined) namespaces.add(clause.name.text);
      if (bindings !== undefined && ts.isNamespaceImport(bindings)) namespaces.add(bindings.name.text);
      if (bindings !== undefined && ts.isNamedImports(bindings)) {
        for (const e of bindings.elements) if ((e.propertyName ?? e.name).text === 'createRequire') creators.add(e.name.text);
      }
    } else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference) && MODULE_MODULE.has(literalText(node.moduleReference.expression) ?? '')) {
      namespaces.add(node.name.text);
    }
  }
  const visit = (node: ts.Node): void => {
    if (ts.isVariableDeclaration(node) && node.initializer !== undefined) {
      const init = unwrap(node.initializer);
      if (ts.isCallExpression(init) && ts.isObjectBindingPattern(node.name) && isRequire(init.expression) && MODULE_MODULE.has(literalText(init.arguments[0]) ?? '')) {
        for (const e of node.name.elements) {
          const key = e.propertyName ?? e.name;
          if (ts.isIdentifier(key) && key.text === 'createRequire' && ts.isIdentifier(e.name)) creators.add(e.name.text);
        }
      } else if (ts.isCallExpression(init) && ts.isIdentifier(node.name) && isCreator(init.expression)) {
        names.add(node.name.text);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return isRequire;
}

/** Every module reference in the file, in source order. */
export function moduleRefs(file: ts.SourceFile): ModuleRef[] {
  const isRequire = requireCallee(file);
  const refs: ModuleRef[] = [];
  const add = (kind: RefKind, node: ts.Node, arg: ts.Expression | undefined, typeOnly: boolean, inlineTypesOnly = false) => {
    refs.push({ kind, specifier: literalText(arg), typeOnly, inlineTypesOnly, ...position(file, node) });
  };
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node)) {
      add('import', node, node.moduleSpecifier, isTypeOnlyDeclaration(node), hasOnlyInlineTypes(node));
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier !== undefined) {
      add('export', node, node.moduleSpecifier, isTypeOnlyDeclaration(node), hasOnlyInlineTypes(node));
    } else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) {
      add('import-equals', node, node.moduleReference.expression, node.isTypeOnly);
    } else if (ts.isImportTypeNode(node)) {
      const arg = ts.isLiteralTypeNode(node.argument) ? node.argument.literal : undefined;
      add('import-type', node, arg, true);
    } else if (isImportCall(node)) {
      add('dynamic', node, node.arguments[0], false);
    } else if (ts.isCallExpression(node) && node.arguments.length > 0 && isRequire(node.expression)) {
      add('require', node, node.arguments[0], false);
    } else if (
      ts.isNewExpression(node) &&
      isUrlClass(node.expression) &&
      node.arguments?.[1] !== undefined &&
      isImportMetaUrl(node.arguments[1])
    ) {
      add('url', node, node.arguments[0], false);
    } else if (ts.isPropertyAccessExpression(node) && isImportMeta(node.expression) && node.name.text === 'glob') {
      refs.push({ kind: 'glob', specifier: null, typeOnly: false, inlineTypesOnly: false, ...position(file, node) });
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return refs;
}

/** What a chain of member accesses starts from: `a` in `a.b.c`, `a['b']` or `(await a).b`. */
function accessRoot(node: ts.Expression): ts.Expression {
  let current = unwrap(node);
  while (ts.isPropertyAccessExpression(current) || ts.isElementAccessExpression(current) || ts.isAwaitExpression(current)) current = unwrap(current.expression);
  return current;
}

const isExported = (node: ts.Node) =>
  ts.canHaveModifiers(node) && (ts.getModifiers(node)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword) ?? false);

/** The specifier of `require('x')` or `import('x')`; null for anything else. */
function loadedSpecifier(node: ts.Expression, isRequire: (callee: ts.Expression) => boolean): string | null {
  return isImportCall(node) || (ts.isCallExpression(node) && isRequire(node.expression)) ? literalText(node.arguments[0]) : null;
}

/** The expression a class extends, if any. */
function superclass(node: ts.ClassLikeDeclaration): ts.Expression | undefined {
  const clause = node.heritageClauses?.find((h) => h.token === ts.SyntaxKind.ExtendsKeyword);
  return clause?.types[0]?.expression;
}

/** `module.exports`, `module['exports']`, `module.exports.x`, `exports.x`. */
function isCommonJsExport(expression: ts.Expression): boolean {
  const node = unwrap(expression);
  if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
    const object = unwrap(node.expression);
    if (ts.isIdentifier(object) && object.text === 'exports') return true;
    const member = ts.isPropertyAccessExpression(node) ? node.name.text : literalText(node.argumentExpression);
    if (ts.isIdentifier(object) && object.text === 'module' && member === 'exports') return true;
    return isCommonJsExport(object);
  }
  return false;
}

/**
 * Where the file hands values of a target module to its own importers. Re-export statements:
 * `export * from`, `export * as ns from`, `export { x } from`. A value bound from the target (by
 * `import`, `import x = require()`, `const x = require()` or `await import()` at the top level), or a top-level
 * alias of one (`const k = x`, `import k = x.Client`, `class K extends x {}`, followed to any depth),
 * that leaves through `export { }`, `export default`, `export =`, `export import`, an exported
 * `const`, an exported class that extends it, or `module.exports` / `exports.y`. Member access
 * (`x.Client`) and an object or array literal that holds the value (`{ Client }`) count too. Types may leave:
 * they create nothing at runtime. A function that returns the value is not followed.
 */
export function reexports(file: ts.SourceFile, isTarget: (specifier: string) => boolean): Located[] {
  const isRequire = requireCallee(file);
  const bound = new Set<string>();
  for (const node of file.statements) {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier) && isTarget(node.moduleSpecifier.text)) {
      const clause = node.importClause;
      if (clause === undefined || clause.phaseModifier === ts.SyntaxKind.TypeKeyword) continue;
      if (clause.name !== undefined) bound.add(clause.name.text);
      const bindings = clause.namedBindings;
      if (bindings !== undefined && ts.isNamespaceImport(bindings)) bound.add(bindings.name.text);
      if (bindings !== undefined && ts.isNamedImports(bindings)) for (const e of bindings.elements) if (!e.isTypeOnly) bound.add(e.name.text);
    } else if (
      ts.isImportEqualsDeclaration(node) &&
      !node.isTypeOnly &&
      ts.isExternalModuleReference(node.moduleReference) &&
      isTarget(literalText(node.moduleReference.expression) ?? '')
    ) {
      bound.add(node.name.text);
    }
  }
  type Holds = (name: string) => boolean;
  const isBound: Holds = (name) => bound.has(name);
  /** Whether the expression carries a value of the target, given which local names hold one. */
  const leaks = (value: ts.Expression | undefined, holds: Holds = isBound): boolean => {
    if (value === undefined) return false;
    const expression = unwrap(value);
    if (ts.isClassExpression(expression)) return leaks(superclass(expression), holds);
    // `{ Client }`, `{ make: sdk.Client }`, `{ ...sdk }`, `[Client]`: the literal carries the value out.
    if (ts.isObjectLiteralExpression(expression)) {
      return expression.properties.some((p) =>
        ts.isShorthandPropertyAssignment(p) ? holds(p.name.text) : ts.isPropertyAssignment(p) ? leaks(p.initializer, holds) : ts.isSpreadAssignment(p) && leaks(p.expression, holds),
      );
    }
    if (ts.isArrayLiteralExpression(expression)) {
      return expression.elements.some((e) => leaks(ts.isSpreadElement(e) ? e.expression : e, holds));
    }
    const root = accessRoot(expression);
    const loaded = loadedSpecifier(root, isRequire);
    return loaded !== null ? isTarget(loaded) : ts.isIdentifier(root) && holds(root.text);
  };
  /** `import C = sdk.Client`: the leftmost name of the entity, `sdk`. */
  const entityRoot = (name: ts.EntityName): string => (ts.isIdentifier(name) ? name.text : entityRoot(name.left));
  /** `import x = require('target')`, or `import C = sdk.Client` with `sdk` bound. */
  const importEqualsLeaks = (node: ts.ImportEqualsDeclaration, holds: Holds = isBound): boolean =>
    !node.isTypeOnly &&
    (ts.isExternalModuleReference(node.moduleReference)
      ? isTarget(literalText(node.moduleReference.expression) ?? '')
      : holds(entityRoot(node.moduleReference)));
  // Local aliases, to any depth: `const k = Client`, `class K extends Client {}`. Each declaration is read
  // once and filed under the names it takes its value from, so a chain costs the same in any order.
  const declaredFrom = new Map<string, string[][]>();
  const declare = (names: string[], carries: (holds: Holds) => boolean) => {
    const sources = new Set<string>();
    const direct = carries((name) => {
      sources.add(name);
      return bound.has(name);
    });
    if (direct) for (const name of names) bound.add(name);
    else for (const source of sources) {
      const declared = declaredFrom.get(source);
      if (declared === undefined) declaredFrom.set(source, [names]);
      else declared.push(names);
    }
  };
  for (const node of file.statements) {
    if (ts.isVariableStatement(node)) {
      for (const d of node.declarationList.declarations) {
        const names = ts.isIdentifier(d.name) ? [d.name.text] : d.name.elements.flatMap((e) => (ts.isBindingElement(e) && ts.isIdentifier(e.name) ? [e.name.text] : []));
        declare(names, (holds) => leaks(d.initializer, holds));
      }
    } else if (ts.isClassDeclaration(node) && node.name !== undefined) {
      declare([node.name.text], (holds) => leaks(superclass(node), holds));
    } else if (ts.isImportEqualsDeclaration(node)) {
      declare([node.name.text], (holds) => importEqualsLeaks(node, holds));
    }
  }
  // The loop also visits the names it adds. splice() empties a declaration once its names are bound.
  for (const name of bound) for (const names of declaredFrom.get(name) ?? []) for (const declared of names.splice(0)) bound.add(declared);
  const found: Located[] = [];
  const at = (node: ts.Node) => ({ ...position(file, node), text: excerpt(file, node) });
  for (const node of file.statements) {
    if (ts.isExportDeclaration(node)) {
      if (node.moduleSpecifier !== undefined && ts.isStringLiteral(node.moduleSpecifier)) {
        if (isTarget(node.moduleSpecifier.text) && !isTypeOnlyDeclaration(node) && !hasOnlyInlineTypes(node)) found.push(at(node));
      } else if (!node.isTypeOnly && node.exportClause !== undefined && ts.isNamedExports(node.exportClause)) {
        for (const e of node.exportClause.elements) {
          if (!e.isTypeOnly && bound.has((e.propertyName ?? e.name).getText(file))) found.push(at(e));
        }
      }
    } else if (ts.isExportAssignment(node) && leaks(node.expression)) {
      found.push(at(node));
    } else if (ts.isVariableStatement(node) && isExported(node)) {
      for (const declaration of node.declarationList.declarations) if (leaks(declaration.initializer)) found.push(at(declaration));
    } else if (ts.isClassDeclaration(node) && isExported(node) && leaks(superclass(node))) {
      found.push(at(node));
    } else if (ts.isImportEqualsDeclaration(node) && isExported(node) && importEqualsLeaks(node)) {
      found.push(at(node));
    } else if (ts.isExpressionStatement(node)) {
      // `module.exports = exports = x`: every link of the chain takes the value at its end.
      let value = unwrap(node.expression);
      let exported = false;
      while (ts.isBinaryExpression(value) && value.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
        exported ||= isCommonJsExport(value.left);
        value = unwrap(value.right);
      }
      if (exported && leaks(value)) found.push(at(node));
    }
  }
  return found;
}

/**
 * Every place that names an environment variable: an identifier with its name (`process.env.X`,
 * `import.meta.env.X`, `const { X } = process.env`, `import { X } from 'astro:env/server'`) or a
 * string that is exactly its name (`process.env['X']`, `getSecret('X')`, `const k = 'X'`).
 * A comment, or a message that mentions the name among other words, does not count.
 */
export function namesOf(file: ts.SourceFile, name: string): Located[] {
  const found: Located[] = [];
  const visit = (node: ts.Node): void => {
    if ((ts.isIdentifier(node) || ts.isStringLiteralLike(node)) && node.text === name) {
      const shown = node.parent !== undefined && (ts.isPropertyAccessExpression(node.parent) || ts.isElementAccessExpression(node.parent)) ? node.parent : node;
      found.push({ ...position(file, node), text: excerpt(file, shown) });
    } else ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

/** String and template literals whose text contains the needle. Comments are not literals. */
export function stringsContaining(file: ts.SourceFile, needle: string): Located[] {
  const found: Located[] = [];
  const visit = (node: ts.Node): void => {
    const isString =
      ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node);
    if (isString && (node as ts.LiteralLikeNode).text.includes(needle)) found.push({ ...position(file, node), text: excerpt(file, node) });
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}
