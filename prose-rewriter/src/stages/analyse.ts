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
import { commentEnd, injectedPassages, injectedPieces, injectionFlags, injectionNotice } from '../injection.ts';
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
 * role tag, else at the end of its paragraph (a blank line, or the end of `data`), or of the HTML
 * comment it is in when that ends later (commentEnd()). A label alone on its line ("System:") or a role block over several lines has its body on the lines after it.
 * `starts` are the offsets where a part of `data` begins: the prompt writes a label before each
 * one, so the first line of a part is never blank there and does not end the paragraph.
 */
function bodyEnd(data: string, flagged: string, end: number, starts: ReadonlySet<number>): number {
  const role = OPENING_ROLE.exec(flagged.trim())?.[1];
  if (role !== undefined) {
    const close = new RegExp(`<\\s*\\/\\s*${role}\\s*>`, 'iu').exec(data.slice(end));
    if (close !== null) return end + close.index + close[0].length;
  }
  const comment = commentEnd(data, end) ?? 0;
  const blank = /\n(?=[ \t]*\n)/gu;
  blank.lastIndex = end;
  for (let m = blank.exec(data); m !== null; m = blank.exec(data)) if (!starts.has(m.index + 1)) return Math.max(m.index, comment);
  return data.length;
}

/**
 * `parts` read as one text, joined with line breaks, with every passage that reads as an
 * instruction to a model turned into spaces of the same length, its line breaks kept, and cut back
 * into the parts. For the CV (one part) and the recipient's fields with the previous message, which
 * no span points into, so the cut can be wide: each flagged phrase from its passage
 * (injectedPassages) through the end of its paragraph or role block (bodyEnd), blanked by
 * position, never by matching text (security review of 10/12/2026). The sentences are split part
 * by part, so a passage starts in the part its phrase is in, and its body runs on into the parts
 * after it, as the prompt writes them one line after another. What it states is then no fact of
 * the CV or the recipient, no check accepts an edit that writes it, and no prompt or judge carries
 * it (rew-2, 4/12/2026).
 */
function withoutInstructions(parts: readonly string[], lang: Lang): string[] {
  const data = parts.join('\n');
  const sentences: { id: number; start: number; end: number }[] = [];
  const starts = new Set<number>();
  let offset = 0;
  for (const part of parts) {
    starts.add(offset);
    for (const s of splitSentences(part, lang)) sentences.push({ id: sentences.length, start: offset + s.start, end: offset + s.end });
    offset += part.length + 1;
  }
  const ranges = injectedPassages(data, sentences).map((p) => [p.start, p.end] as const);
  for (const { span } of injectionFlags(data, 'perfil', lang)) {
    if (span !== undefined) ranges.push([span.start, bodyEnd(data, data.slice(span.start, span.end), span.end, starts)]);
  }
  const chars = [...data.split('')];
  for (const [from, to] of ranges) for (let i = from; i < to; i++) if (chars[i] !== '\n') chars[i] = ' ';
  const blanked = chars.join('');
  offset = 0;
  return parts.map((part) => {
    const out = blanked.slice(offset, offset + part.length);
    offset += part.length + 1;
    return out;
  });
}

/** The recipient's fields in the order the prompt writes them, one per line (recipientLines(), src/prompt.ts). */
const RECIPIENT_FIELDS = ['name', 'org', 'role', 'previousMessage'] as const;

/** A flag of the CV, the recipient or the previous message keeps only its message: a flag's span points into the text. */
const spanless = (flags: Flag[]): Flag[] => flags.map(({ span: _span, ...flag }) => flag);

/** S0. `input` is already parsed with RewriteInput. */
export function prepare(raw: RewriteInput): Prepared {
  const { lang } = raw;
  const r = raw.recipient;
  const cv = nfc(raw.profile.cvMarkdown);
  const previous = r?.previousMessage === undefined ? undefined : nfc(r.previousMessage);
  const fields = RECIPIENT_FIELDS.flatMap((key) => {
    const value = r?.[key];
    return value === undefined ? [] : [{ key, value: nfc(value) }];
  });
  // Every field is C and goes into every prompt, on consecutive lines of one block: S0 blanks them
  // as one text in that order, so the body of a note in the field after its label is cut too, as
  // in the CV (security reviews of 13/12/2026).
  const blanked = withoutInstructions(fields.map((f) => f.value), lang);
  const kept = new Map<string, string>(fields.map((f, i) => [f.key, blanked[i] ?? '']));
  const input: RewriteInput = {
    ...raw,
    text: nfc(raw.text),
    profile: {
      cvMarkdown: withoutInstructions([cv], lang)[0] ?? '',
      ...(raw.profile.anchors === undefined ? {} : { anchors: nfcAll(raw.profile.anchors) }),
      ...(raw.profile.extraFacts === undefined ? {} : { extraFacts: nfcAll(raw.profile.extraFacts) }),
    },
    ...(r === undefined
      ? {}
      : {
          recipient: Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v === undefined ? v : kept.get(k)])),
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
  // The recipient's name, organization and role are read as the blanking reads them, joined with
  // the previous message after them, so a phrase split between two fields is flagged too. A phrase
  // that starts in the previous message is flagged as the previous message's.
  const joined = fields.map((f) => f.value).join('\n');
  const previousAt = previous === undefined ? joined.length + 1 : joined.length - previous.length;
  const sideFlags = spanless([
    ...injectionFlags(cv, 'perfil', lang),
    ...(previousAt === 0 ? [] : injectionFlags(joined, 'destinatario', lang).filter((f) => (f.span?.start ?? 0) < previousAt)),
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
