/**
 * The deterministic stages before any model call (design 4.4):
 *
 * - S0 prepare: NFC, the frame (subject from a first "Asunto:"/"Subject:" line per D6, greeting,
 *   body, signature), the numbered sentences, the injection flags of the text, the CV, the
 *   recipient and the previous message, and all but the text without their instruction-like
 *   passages (rew-2);
 * - S1 analyse: slop-lint with the genre, language and variety, the voice profile and the fact
 *   inventory, whose not-in-cv flags are shown and never acted on (D7);
 * - S1b early exit: in `minimo` with no level 1 or 2 finding, the text comes back unchanged and
 *   no model is called.
 *
 * Pure: no gateway, no I/O.
 */
import { lint } from '../../../slop-lint/src/lint.ts';
import type { LintResult } from '../../../slop-lint/src/types.ts';
import { splitSentences, textParts, type PartSpan, type Sentence } from '../edits.ts';
import { blankInjected, factReport, inventory, type ExtractOptions, type FactSources, type LabelledFact } from '../facts.ts';
import { injectedPassages, injectedPieces, injectionFlags, injectionNotice } from '../injection.ts';
import { defaultMode, defaultRegister, type Flag, type Lang, type Mode, type Register, type RewriteInput, type RewriteResult } from '../types.ts';
import { voiceProfile, type VoiceProfile } from '../voice.ts';

const nfc = (s: string): string => s.normalize('NFC');
const nfcAll = (list: readonly string[] | undefined): string[] | undefined => list?.map(nfc);

/** S0's output: the input in NFC, its frame and sentences, and the injection flags. */
export interface Prepared {
  /**
   * The parsed input with every string the stages compare in NFC, and the CV, the recipient's
   * fields and the previous message without their passages that read as an instruction to a model
   * (withoutInstructions).
   */
  readonly input: RewriteInput;
  /** input.text, in NFC: every span and sentence points into it. */
  readonly text: string;
  readonly parts: PartSpan[];
  readonly sentences: Sentence[];
  /** What C is made of (design 4.6): the CV, the recipient and the extra facts. */
  readonly sources: FactSources;
  readonly flags: Flag[];
  /** The passages of the text that read as an instruction to a model, as written, one piece per sentence they cross (injectedPieces). */
  readonly injected: readonly string[];
}

/** An opening role tag of a chat format, alone: its block runs to the closing tag. */
const OPENING_ROLE = /^<\s*(system|assistant|user|human|instructions?)\s*>$/iu;

/**
 * Where the body of an instruction that starts at `end` stops: at the closing tag of an opening
 * role tag, else at the end of its paragraph (a blank line, or the end of `data`). A label alone on
 * its line ("System:") or a role block over several lines has its body on the lines after it.
 */
function bodyEnd(data: string, flagged: string, end: number): number {
  const role = OPENING_ROLE.exec(flagged.trim())?.[1];
  if (role !== undefined) {
    const close = new RegExp(`<\\s*\\/\\s*${role}\\s*>`, 'iu').exec(data.slice(end));
    if (close !== null) return end + close.index + close[0].length;
  }
  const blank = /\n[ \t]*\n/u.exec(data.slice(end));
  return blank === null ? data.length : end + blank.index;
}

/**
 * `data` with every passage that reads as an instruction to a model turned into spaces of the
 * same length, its line breaks kept. For the CV, the recipient's fields and the previous message,
 * which no span points into, so the cut can be wide: each flagged phrase from its passage
 * (injectedPassages) through the end of its paragraph or role block (bodyEnd), blanked by
 * position, never by matching text (security review of 10/12/2026). What it states is then no
 * fact of the CV or the recipient, no check accepts an edit that writes it, and no prompt or judge
 * carries it (rew-2, 4/12/2026).
 */
function withoutInstructions(data: string, lang: Lang): string {
  const sentences = splitSentences(data, lang).map((s, id) => ({ id, start: s.start, end: s.end }));
  const ranges = injectedPassages(data, sentences).map((p) => [p.start, p.end] as const);
  for (const { span } of injectionFlags(data, 'perfil', lang)) {
    if (span !== undefined) ranges.push([span.start, bodyEnd(data, data.slice(span.start, span.end), span.end)]);
  }
  const chars = [...data.split('')];
  for (const [from, to] of ranges) for (let i = from; i < to; i++) if (chars[i] !== '\n') chars[i] = ' ';
  return chars.join('');
}

/** A flag of the CV, the recipient or the previous message keeps only its message: a flag's span points into the text. */
const spanless = (flags: Flag[]): Flag[] => flags.map(({ span: _span, ...flag }) => flag);

/** S0. `input` is already parsed with RewriteInput. */
export function prepare(raw: RewriteInput): Prepared {
  const { lang } = raw;
  const r = raw.recipient;
  const cv = nfc(raw.profile.cvMarkdown);
  const previous = r?.previousMessage === undefined ? undefined : nfc(r.previousMessage);
  const input: RewriteInput = {
    ...raw,
    text: nfc(raw.text),
    profile: {
      cvMarkdown: withoutInstructions(cv, lang),
      ...(raw.profile.anchors === undefined ? {} : { anchors: nfcAll(raw.profile.anchors) }),
      ...(raw.profile.extraFacts === undefined ? {} : { extraFacts: nfcAll(raw.profile.extraFacts) }),
    },
    ...(r === undefined
      ? {}
      : {
          // Every field is C and goes into every prompt: the name, the organization and the role
          // are blanked as the previous message is (security review of 13/12/2026).
          recipient: Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v === undefined ? v : withoutInstructions(nfc(v), lang)])),
        }),
    ...(raw.keep === undefined ? {} : { keep: nfcAll(raw.keep) }),
    ...(raw.goal === undefined ? {} : { goal: nfc(raw.goal) }),
  };
  const { text } = input;
  const ir = input.recipient;
  const recipient = [ir?.name, ir?.org, ir?.role, ir?.previousMessage].filter((v): v is string => v !== undefined);
  const sources: FactSources = {
    cv: input.profile.cvMarkdown,
    ...(recipient.length === 0 ? {} : { recipient }),
    ...(input.profile.extraFacts === undefined ? {} : { extraFacts: input.profile.extraFacts }),
  };
  // The flags read the CV, the recipient and the previous message as written, before the blanking.
  const fields = [r?.name, r?.org, r?.role].filter((v): v is string => v !== undefined).map(nfc);
  const sideFlags = spanless([
    ...injectionFlags(cv, 'perfil', lang),
    ...fields.flatMap((v) => injectionFlags(v, 'destinatario', lang)),
    ...(previous === undefined ? [] : injectionFlags(previous, 'anterior', lang)),
  ]);
  const sentences = splitSentences(text, lang);
  return {
    input,
    text,
    parts: textParts(text, lang),
    sentences,
    sources,
    flags: [...injectionFlags(text, 'texto', lang), ...sideFlags],
    injected: injectedPieces(text, sentences),
  };
}

/** S1's output, on top of S0's. */
export interface Analysis extends Prepared {
  readonly mode: Mode;
  readonly register: Register;
  readonly lint: LintResult;
  readonly voice: VoiceProfile;
  readonly facts: LabelledFact[];
  readonly extractOptions: ExtractOptions;
}

/** slop-lint over any text of this input (the original in S1, a rewrite in S6 and S7), with the same options. */
export function lintAs(input: RewriteInput, text: string): LintResult {
  const { genre, lang, variety } = input;
  const previous = input.recipient?.previousMessage;
  return lint(text, {
    lang,
    genre,
    ...(variety === undefined ? {} : { variety }),
    ...(input.profile.anchors === undefined ? {} : { anchors: input.profile.anchors }),
    ...(previous === undefined ? {} : { previous }),
  });
}

/** S1. Adds the not-in-cv flags to S0's. */
export function analyse(p: Prepared): Analysis {
  const { input, text } = p;
  const { genre, lang } = input;
  const result = lintAs(input, text);
  const extractOptions: ExtractOptions = { lang, ...(input.profile.anchors === undefined ? {} : { anchors: input.profile.anchors }) };
  // A fact only an instruction to a model states is none of the writer's: no not-in-cv flag for it.
  const inv = inventory(blankInjected(text, p.injected), p.sources, extractOptions);
  return {
    ...p,
    mode: input.mode ?? defaultMode(genre),
    register: input.register ?? defaultRegister(genre),
    lint: result,
    voice: voiceProfile(text, lang),
    facts: inv.facts,
    extractOptions,
    flags: [...p.flags, ...inv.flags],
  };
}

const NOTHING_TO_CHANGE = { es: 'No encontré nada para cambiar', en: 'I found nothing to change' } as const;

/**
 * S1b. In `minimo` mode with no finding of level 1 or 2, the finished result: the text as it came
 * (in NFC), no change, zero calls. Otherwise null, and the model stages run.
 */
export function earlyExit(a: Analysis): RewriteResult | null {
  if (a.mode !== 'minimo' || a.lint.findings.some((f) => f.level === 1 || f.level === 2)) return null;
  return {
    rewritten: a.text,
    diff: [],
    changes: [],
    facts: factReport(a.text, a.text, a.sources, a.extractOptions),
    lint: { before: a.lint, after: a.lint },
    // Nothing was rewritten, so an instruction to a model in the text stays as written.
    flags: a.flags.map((f) => (f.kind === 'injection' && f.span !== undefined ? { ...f, message: injectionNotice(a.text.slice(f.span.start, f.span.end), 'kept', a.input.lang) } : f)),
    status: 'ok',
    usage: { calls: 0, costUsd: 0 },
    message: NOTHING_TO_CHANGE[a.input.lang],
  };
}
