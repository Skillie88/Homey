import { BASE_CURRENCY, NUMBER_RULES, type NumberProblem, type NumberRule, moneyRule, readNumber, scaledText } from '@homey/core';

/**
 * Every number an owner types is read by `readNumber` in the core (one rule, see money.ts). This
 * file turns a refusal into one short sentence at the field, and lets a save button show the
 * refusals of the fields on screen at once.
 */
export { NUMBER_RULES, moneyRule, type NumberRule };

/** A field's rule; `required`: leaving it empty is refused too (on save, not while typing). */
export type FieldRule = NumberRule & { required?: boolean };

type T = (key: string, vars?: Record<string, string | number>) => string;

/** Why the typed text is not taken, as a sentence; null when it is fine. Nothing typed is fine, unless `required` and `onSave`. */
export function numberError(t: T, text: string | undefined, rule: FieldRule, onSave = false): string | null {
  const r = readNumber(text ?? '', rule);
  if (r.ok || (r.problem === 'empty' && !(rule.required && onSave))) return null;
  return problemText(t, r.problem, rule);
}

export function problemText(t: T, problem: NumberProblem, rule: NumberRule): string {
  if (problem === 'decimals') return t('errors.number_decimals', { n: rule.decimals });
  if (problem === 'max') return rule.max === undefined ? t('errors.number_too_large') : t('errors.number_max', { max: scaledText(rule.max, rule.decimals) });
  if (problem === 'too_large') return t('errors.number_too_large');
  if (problem === 'currency') return t('errors.number_currency', { currency: rule.currency ?? BASE_CURRENCY });
  if (problem === 'empty') return t('errors.number_empty');
  return t(`errors.number_${problem}`);
}

/** Fields with a rule listen here, so a refused save shows the error at every field that has one. */
const listeners = new Set<() => void>();
export function onReveal(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
export function revealNumberErrors(): void {
  for (const l of [...listeners]) l();
}

/** The value of typed text by its rule; `empty` when nothing (or something refused) is typed. Use after `useNumberCheck` passed. */
export function valueOf(text: string | undefined, rule: NumberRule, empty: number): number;
export function valueOf(text: string | undefined, rule: NumberRule, empty?: null): number | null;
export function valueOf(text: string | undefined, rule: NumberRule, empty: number | null = null): number | null {
  const r = readNumber(text ?? '', rule);
  return r.ok ? r.value : empty;
}
