// @ts-check
// Pick the single option that matches an answer. Tests run in order; the first test that matches exactly one
// option wins, and a test that matches several makes the answer ambiguous (nothing is picked).
import { degreeLevel } from './degree-levels.js';
import { broaderGroups } from './ethnic-groups.js';
import { normalize, sameText } from './normalize.js';

/** @param {unknown} text */
const firstWord = (text) => normalize(text).split(' ')[0];
/** @param {unknown} answer */
export const isYesNo = (answer) => ['yes', 'no'].includes(normalize(answer));

/**
 * A number such as "7" also matches a range option: "6-8 years", "5 to 10", "9+ years", "less than 2".
 * @param {unknown} text
 * @param {unknown} answer
 */
export function inRange(text, answer) {
  if (!/^\d+(\.\d+)?$/.test(String(answer).trim())) return false;
  const n = Number(answer);
  const t = String(text).toLowerCase();
  const between = t.match(/(\d+(?:\.\d+)?)\s*(?:-|–|to)\s*(\d+(?:\.\d+)?)/);
  if (between) return n >= Number(between[1]) && n <= Number(between[2]);
  const atLeast = t.match(/(\d+(?:\.\d+)?)\s*\+|(?:more than|over|above|at least)\s*(\d+(?:\.\d+)?)/);
  if (atLeast) return n >= Number(atLeast[1] ?? atLeast[2]);
  const below = t.match(/(?:less than|under|below|up to)\s*(\d+(?:\.\d+)?)/);
  if (below) return n < Number(below[1]);
  return false;
}

/** "I don't wish to answer", "Decline to self-identify", "Prefer not to say". @param {unknown} text */
export const declines = (text) =>
  /\b(don ?t|do not|not) wish\b|\bdecline\b|\bprefer not\b|\bnot to (answer|say|disclose)\b/.test(normalize(text));
/** @param {unknown} text */
const negative = (text) => /\b(no|not|don ?t|do not|am not|never)\b/.test(normalize(text)) && !declines(text);
/** @type {Record<string, string>} */
const synonyms = { male: 'man', man: 'male', female: 'woman', woman: 'female' };
/** "American Indian" is a different group from Indian. @param {unknown} text */
const words = (text) => ` ${normalize(text).replace(/\bamerican indian\b/g, 'native american')} `;

/**
 * @template T
 * @param {T[]} items
 * @param {string} answer
 * @param {(item: T) => string[]} textsOf
 * @returns {T | undefined}
 */
export function pickOne(items, answer, textsOf) {
  const other = synonyms[normalize(answer)];
  /** @type {Array<(text: string) => boolean>} */
  const tests = [
    (text) => sameText(text, answer),
    (text) => normalize(text).startsWith(normalize(answer)),
    (text) => isYesNo(answer) && firstWord(text) === normalize(answer),
    (text) => inRange(text, answer),
    (text) => Boolean(other) && (sameText(text, other) || firstWord(text) === other),
    (text) => declines(answer) && declines(text),
    // Options worded as statements: "I am not a protected veteran" answers No, "I identify as…" answers Yes.
    (text) => isYesNo(answer) && !declines(text) && negative(text) === (normalize(answer) === 'no'),
    // The option names the answer somewhere: "South Asian (inclusive of … Indian …)".
    (text) => !isYesNo(answer) && normalize(answer).length > 3 && words(text).includes(` ${normalize(answer)} `),
  ];
  for (const test of tests) {
    const found = items.filter((item) => textsOf(item).some(test));
    if (found.length === 1) return found[0];
    if (found.length > 1) return undefined;
  }
  return undefined;
}

/**
 * A matcher that also tries broader names for the applicant's own ethnicity and degree answers.
 * Broader names are scoped to those answers so "Asian" never stands in for some other question's answer.
 * @param {{ ethnicity?: string, degrees?: string[] }} profile
 */
export function createChoiceMatcher({ ethnicity, degrees = [] }) {
  const degreeAnswers = new Set(degrees.map(normalize).filter(Boolean));
  /**
   * @template T
   * @param {T[]} items
   * @param {string} answer
   * @param {(item: T) => string[]} textsOf
   * @returns {T | undefined}
   */
  function pickChoice(items, answer, textsOf) {
    const text = normalize(answer);
    const broader = text && text === normalize(ethnicity) ? broaderGroups(answer) : [];
    const levels = degreeAnswers.has(text) ? degreeLevel(answer) : [];
    for (const candidate of [answer, ...broader, ...levels]) {
      const found = pickOne(items, candidate, textsOf);
      if (found) return found;
    }
    return undefined;
  }
  return { pickChoice };
}
