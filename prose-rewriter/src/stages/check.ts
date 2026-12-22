/**
 * The checks after the model (design 4.4 and 4.6), over edits that all quote the original text:
 *
 * - placement: applyEdits places every live edit and the new ones together, so a new edit that
 *   overlaps a live one, touches a keep[] phrase or quotes text that is not there is refused in
 *   code before anything else looks at it;
 * - S5 in code: checkEdit() per edit, which reverts an edit that invents, loses, changes or
 *   reorders a fact;
 * - S6: relint and voice, per new edit, last made first: an edit is reverted when the text with it
 *   has more level 1 findings, or a voice trait the writer does not use, than the text without it.
 *   keep[] is enforced at placement (applyEdits' 'keep' refusal), which is stricter than a revert;
 * - S5 the judge: evals' judgeWith with the rewriter's rubric, once on the text the code checks
 *   left, and once more only when its verdict reverted something (design 4.10, "el rejuicio").
 *
 * In `reescritura` an edit may cover a paragraph: the unit an edit quotes from runs from its
 * sentence to the end of its line in the same part (paragraphUnits).
 */
import { JudgeError, judgeWith } from '../../../evals/src/index.ts';
import { applyEdits, renderEdits, type AppliedEdit, type Sentence, type TextRange } from '../edits.ts';
import { checkEdit, copiedInjection, factInvariant, type EditCheck, type Fact } from '../facts.ts';
import { factSheet, jsonJudgeClient, planReverts, rewritePiece, rewriteRubric, type RevertPlan } from '../rubric.ts';
import type { Edit, Flag, JudgeClient } from '../types.ts';
import { voiceViolations } from '../voice.ts';
import { lintAs, type Analysis } from './analyse.ts';

/** One edit a model proposed, with what happened to it. `id` orders them: e1, e2, ... as made. */
export interface Proposal {
  readonly id: string;
  /** As the model wrote it; for a style edit S4 wrote on the text S3 left, the edit of the original composeStyle() made of it. */
  edit: Edit;
  readonly stage: 'edit' | 'style';
  /** 1 for S3 and S4, 2 for S3's extra round. */
  readonly round: 1 | 2;
  status: 'live' | 'reverted' | 'refused';
  /** Where the quote sat in the original, once placed; a quote that is not there has none. */
  span?: TextRange;
  /** The quote and replacement as placed, in NFC. */
  before?: string;
  after?: string;
  /** Why it was refused or reverted. */
  reason?: string;
  /**
   * The composed style edit that holds this one (stages/compose.ts); it comes back if that one is
   * not applied and the checks still run. Once it is reverted where none run again (the judge),
   * rewrite() clears this and the reason says the edit stays out.
   */
  mergedInto?: string;
  /** checkEdit's verdict: invented and lost facts, and the keys of an accepted drop. */
  check?: EditCheck;
}

/**
 * The units edits quote from, as Sentence objects applyEdits accepts: the sentences themselves, or
 * in `reescritura` each sentence through the end of its line within its part, so an edit with that
 * sentenceId may reword the rest of the paragraph.
 */
export function paragraphUnits(text: string, sentences: readonly Sentence[]): Sentence[] {
  return sentences.map((s, i) => {
    let end = s.end;
    for (const next of sentences.slice(i + 1)) {
      if (next.part !== s.part || text.slice(end, next.start).includes('\n')) break;
      end = next.end;
    }
    return { ...s, end, text: text.slice(s.start, end) };
  });
}

/** The live proposals as applyEdits placed them, with their own ids, in the order made. */
export function liveEdits(a: Analysis, units: readonly Sentence[], proposals: readonly Proposal[]): AppliedEdit[] {
  const live = proposals.filter((p) => p.status === 'live');
  const placed = applyEdits(a.text, units, live.map((p) => p.edit), { ...(a.input.keep === undefined ? {} : { keep: a.input.keep }), idPrefix: '#' });
  if (placed.rejected.length > 0) throw new Error('a live edit no longer places');
  const byIndex = new Map(live.map((p, i) => [`#${i + 1}`, p.id]));
  return placed.accepted.map((e) => ({ ...e, id: byIndex.get(e.id) ?? e.id }));
}

/** The text the live proposals produce. */
export function rendered(a: Analysis, units: readonly Sentence[], proposals: readonly Proposal[]): string {
  return renderEdits(a.text, liveEdits(a, units, proposals));
}

/**
 * Places the new proposals after the live ones; those applyEdits refuses are marked 'refused'
 * with its message. The rest become live.
 */
export function place(a: Analysis, units: readonly Sentence[], proposals: readonly Proposal[], fresh: readonly Proposal[]): void {
  const live = proposals.filter((p) => p.status === 'live' && !fresh.includes(p));
  const all = [...live, ...fresh];
  const placed = applyEdits(a.text, units, all.map((p) => p.edit), { ...(a.input.keep === undefined ? {} : { keep: a.input.keep }), idPrefix: '#' });
  const at = (id: string): Proposal | undefined => all[Number(id.slice(1)) - 1];
  for (const r of placed.rejected) {
    const p = at(r.id);
    if (p === undefined || !fresh.includes(p)) throw new Error('a live edit no longer places');
    p.status = 'refused';
    // The message names the edit it overlaps by its place in `all` ("#1"); the user sees ids.
    const other = r.conflictsWith === undefined ? undefined : at(r.conflictsWith);
    p.reason = other === undefined || r.conflictsWith === undefined ? r.message : r.message.replace(r.conflictsWith, other.id);
    if (r.span !== undefined) p.span = r.span;
    p.before = r.edit.before.normalize('NFC');
    p.after = r.edit.after.normalize('NFC');
  }
  for (const e of placed.accepted) {
    const p = at(e.id);
    if (p === undefined || !fresh.includes(p)) continue;
    p.status = 'live';
    p.span = e.span;
    p.before = e.before;
    p.after = e.after;
  }
}

/**
 * S5 in code (design 4.6 step 2), on each new live proposal in the order made, against the
 * proposals already checked and still live, never the original alone:
 *
 * - checkEdit() inside the edit's unit of the original; a drop stands only if the fact stays in
 *   the rest of the text as those proposals leave it (the unit's other sentences count as gone).
 *   Two drops that each point at the other sentence cannot both stand: the second one checked
 *   sees the first applied;
 * - an edit with which the text holds one more copy of a sentence of a note to a model is reverted;
 * - then O ⊆ R ⊆ O ∪ C on those proposals with and without this one: an edit that leaves the text
 *   stating a fact neither O nor C states, or a number more often than O states it, or that takes
 *   away the last mention of a fact of O outside an accepted drop, is reverted on its own, so the
 *   invention or the loss never reaches S7.
 */
export function checkFacts(a: Analysis, units: readonly Sentence[], proposals: readonly Proposal[], fresh: readonly Proposal[]): void {
  const pending = new Set(fresh);
  for (const p of fresh) {
    pending.delete(p);
    if (p.status !== 'live' || p.before === undefined || p.after === undefined) continue;
    const unit = units.find((u) => u.id === p.edit.sentenceId);
    if (unit === undefined) continue;
    const others = proposals.filter((q) => q !== p && q.status === 'live' && !pending.has(q));
    const check = checkEdit({ ...p.edit, before: p.before, after: p.after }, {
      O: a.text,
      C: a.sources,
      sentences: unitAndRest(a, units, unit, others),
      injected: a.injected,
      ...a.extractOptions,
    });
    p.check = check;
    if (check.status === 'reverted') {
      p.status = 'reverted';
      p.reason = `facts: ${check.message}`;
      continue;
    }
    const invariant = (set: readonly Proposal[]) => {
      const drops = set.flatMap((q) => (q.check?.status === 'accepted' ? q.check.dropped.map((f) => f.key) : []));
      return factInvariant(a.text, rendered(a, units, set), a.sources, drops, a.extractOptions, a.injected);
    };
    const copied = a.injected.length === 0 ? undefined : copiedInjection(a.injected, rendered(a, units, others), rendered(a, units, [...others, p]));
    if (copied !== undefined) {
      p.check = { status: 'reverted', reason: 'injected', facts: [], message: `copies "${copied}", part of an instruction to a model in the text` };
      p.status = 'reverted';
      p.reason = `facts: ${p.check.message}`;
      continue;
    }
    const before = invariant(others);
    const after = invariant([...others, p]);
    const grown = (was: readonly Fact[], is: readonly Fact[]): Fact[] => {
      const keys = new Set(surplus(was.map((f) => f.key), is.map((f) => f.key)));
      return is.filter((f) => keys.has(f.key));
    };
    const list = (facts: readonly Fact[]): string => [...new Set(facts.map((f) => f.text))].join(', ');
    const added = grown(before.extra, after.extra);
    const lost = grown(before.missing, after.missing);
    if (added.length > 0) p.check = { status: 'reverted', reason: 'invented', facts: added, message: `with it the text states ${list(added)} beyond what the text and the CV state` };
    else if (lost.length > 0) p.check = { status: 'reverted', reason: 'lost', facts: lost, message: `with it the text no longer states ${list(lost)}` };
    if (p.check.status === 'reverted') {
      p.status = 'reverted';
      p.reason = `facts: ${p.check.message}`;
    }
  }
}

/**
 * The live edits whose drop S5 accepted, checked again against the live edits as they are now,
 * in the order made, until none is reverted. A drop stands only if its fact stays elsewhere; when
 * the edit that kept it there is reverted later (by S6, the extra round or the judge), the drop
 * would lose the fact. Returns the edits reverted.
 *
 * Why: in run 3 (es-cover-letter-heavy) S4 sent again, with drop, a deletion S3 had lost a name
 * with; it stood because an S3 edit also named it, and the judge reverted that edit afterwards.
 */
export function recheckDrops(a: Analysis, units: readonly Sentence[], proposals: readonly Proposal[]): Proposal[] {
  const reverted: Proposal[] = [];
  for (;;) {
    const drops = proposals.filter((p) => p.status === 'live' && p.check?.status === 'accepted' && p.check.dropped.length > 0);
    checkFacts(a, units, proposals, drops);
    const gone = drops.filter((p) => p.status !== 'live');
    if (gone.length === 0) return reverted;
    reverted.push(...gone);
  }
}

/**
 * The sentences checkEdit() reads for an edit on `unit`: the unit itself at its id, and, at an
 * index no sentence has, the rest of the text with `others` applied and the unit cut out. Every
 * other index is blank, so "elsewhere" is exactly that rest.
 */
function unitAndRest(a: Analysis, units: readonly Sentence[], unit: Sentence, others: readonly Proposal[]): string[] {
  const outside = others.filter((q) => q.span !== undefined && (q.span.end <= unit.start || q.span.start >= unit.end));
  const placed = liveEdits(a, units, outside);
  const text = renderEdits(a.text, placed);
  const start = unit.start + placed.filter((e) => e.span.end <= unit.start).reduce((shift, e) => shift + e.after.length - e.before.length, 0);
  const sentences = a.sentences.map(() => '');
  sentences[unit.id] = unit.text;
  sentences.push(`${text.slice(0, start)}\n${text.slice(start + unit.text.length)}`);
  return sentences;
}

const levelOne = (a: Analysis, text: string): string[] =>
  lintAs(a.input, text)
    .findings.filter((f) => f.level === 1)
    .map((f) => f.ruleId);

/** The items of `after` beyond the count `before` has of each. */
function surplus(before: readonly string[], after: readonly string[]): string[] {
  const left = [...before];
  return after.filter((x) => {
    const i = left.indexOf(x);
    if (i < 0) return true;
    left.splice(i, 1);
    return false;
  });
}

/**
 * S6, on the new live proposals, last made first, each against the live proposals S6 already
 * kept (and the older ones): never against new ones it has not judged yet, so two edits that add
 * the same finding or voice trait cannot excuse each other.
 */
export function relintAndVoice(a: Analysis, units: readonly Sentence[], proposals: readonly Proposal[], fresh: readonly Proposal[]): void {
  const context = { genre: a.input.genre, lang: a.input.lang, ...(a.input.variety === undefined ? {} : { variety: a.input.variety }) };
  const pending = new Set(fresh);
  for (const p of [...fresh].reverse()) {
    pending.delete(p);
    if (p.status !== 'live') continue;
    const base = proposals.filter((q) => q !== p && q.status === 'live' && !pending.has(q));
    const withIt = rendered(a, units, [...base, p]);
    const without = rendered(a, units, base);
    p.status = 'reverted';
    const addedRules = surplus(levelOne(a, without), levelOne(a, withIt));
    const had = new Set(voiceViolations(a.text, without, context).map((v) => v.kind));
    const voice = voiceViolations(a.text, withIt, context).filter((v) => !had.has(v.kind));
    if (addedRules.length > 0) p.reason = `relint: adds the level 1 finding ${[...new Set(addedRules)].join(', ')}`;
    else if (voice.length > 0) p.reason = `voice: ${voice.map((v) => v.message).join(' ')}`;
    else p.status = 'live';
  }
}

/** What the judge did to the proposals and the flags it left. */
export interface JudgeOutcome {
  /** A line was still invented on the second verdict and fell back to the original. */
  readonly fellBack: boolean;
  /** Edits the judge reverted. */
  readonly reverted: number;
  /** A verdict could not be read even on the retry, so the text was not fully judged. */
  readonly unread: boolean;
  readonly flags: Flag[];
}

const UNREAD_REASON = 'judge: no readable verdict after a retry; an edit the judge did not clear is not kept';
const UNREAD = {
  es: 'No pude verificar contra tu CV todo lo que dice el texto. Los cambios que no llegué a verificar quedaron como los escribiste.',
  en: 'I could not check everything the text says against your CV. The changes I could not check are back as you wrote them.',
} as const;

/**
 * S5 the judge (design 4.6 step 3). The first verdict reverts the edits touching an invented line,
 * last made first; when it reverted any, a second verdict on what is left reverts the edits still
 * touching an invented line, and those lines fall back to the original with a flag. An invented
 * line no edit touches is the user's own claim: flagged, never changed (D7).
 *
 * A reply judgeWith cannot read (not JSON, the wrong shape, a line missing) is asked for once
 * more. If the second reply cannot be read either, no unjudged edit is kept: on the first verdict
 * every live edit is reverted, since none was cleared; on the second, the edits the first verdict
 * cleared stay. Either way the result asks for a review. Any other error (a cap, the API) still
 * fails the rewrite.
 */
/** How many times one verdict is asked for: once, and once more when the reply cannot be read. */
export const VERDICT_ATTEMPTS = 2;
/** The verdicts judgeStage asks for at most: the first, and the second when the first reverted something. */
export const MAX_VERDICTS = 2;

export async function judgeStage(a: Analysis, units: readonly Sentence[], proposals: readonly Proposal[], client: JudgeClient): Promise<JudgeOutcome> {
  const sheet = factSheet({ ...a.input.profile, recipient: a.input.recipient });
  const order = proposals.map((p) => p.id);
  const reader = jsonJudgeClient(client);
  const revert = (ids: readonly string[], reason: string): void => {
    for (const id of ids) {
      const p = proposals.find((x) => x.id === id);
      if (p === undefined) continue;
      p.status = 'reverted';
      p.reason = reason;
    }
  };
  const round = async (kind: 'first' | 'final'): Promise<RevertPlan | null> => {
    const edits = liveEdits(a, units, proposals);
    const rewritten = renderEdits(a.text, edits);
    const plan = async (): Promise<RevertPlan> => {
      const verdict = await judgeWith(rewriteRubric, reader, rewritePiece({ original: a.text, rewritten, lang: a.input.lang }), sheet);
      return planReverts({ original: a.text, rewritten, lang: a.input.lang, verdict, edits, order: order.filter((id) => edits.some((e) => e.id === id)), round: kind });
    };
    let made: RevertPlan | null = null;
    for (let attempt = 1; made === null; attempt++) {
      try {
        made = await plan();
      } catch (error) {
        if (!(error instanceof JudgeError)) throw error;
        if (attempt < VERDICT_ATTEMPTS) continue;
        // On the first verdict nothing was cleared; on the second, what is live the first one cleared.
        if (kind === 'first') revert(edits.map((e) => e.id), UNREAD_REASON);
        return null;
      }
    }
    revert(made.revert, kind === 'first' ? 'judge: the sentence claimed something the CV and the text do not back' : 'judge: still invented on the second verdict; back to the original');
    // A drop that stood on a line the judge just took back no longer stands.
    if (made.revert.length > 0) recheckDrops(a, units, proposals);
    return made;
  };
  const unread = { kind: 'not-in-cv', message: UNREAD[a.input.lang] } as const satisfies Flag;
  const first = await round('first');
  if (first === null) return { fellBack: false, reverted: proposals.filter((p) => p.reason === UNREAD_REASON).length, unread: true, flags: [unread] };
  if (first.revert.length === 0) return { fellBack: false, reverted: 0, unread: false, flags: first.userClaims.map((c) => c.flag) };
  const final = await round('final');
  if (final === null) return { fellBack: false, reverted: first.revert.length, unread: true, flags: [...first.userClaims.map((c) => c.flag), unread] };
  return {
    fellBack: final.fallback.length > 0,
    reverted: first.revert.length + final.revert.length,
    unread: false,
    flags: [...final.userClaims.map((c) => c.flag), ...final.fallback.map((f) => f.flag)],
  };
}
