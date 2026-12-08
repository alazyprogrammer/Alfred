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
 * A number from an answer: "7", "7,000,000", "70 LPA", "70 lakhs", "1.2 Cr", "80k", "8 million".
 * @param {unknown} answer
 * @returns {number | undefined}
 */
export function amount(answer) {
  const match = String(answer)
    .trim()
    .toLowerCase()
    .replace(/(\d),(?=\d)/g, '$1')
    .match(
      /^(?:inr|rs\.?|₹|\$|usd|eur|€|£)?\s*(\d+(?:\.\d+)?)\s*(lpa|lakhs?|lacs?|l|cr|crores?|k|m|mn|million)?\s*(?:inr|rs|usd|per annum|pa|a year|per year)?$/,
    );
  if (!match) return undefined;
  const scale = {
    lpa: 1e5,
    lakh: 1e5,
    lakhs: 1e5,
    lac: 1e5,
    lacs: 1e5,
    l: 1e5,
    cr: 1e7,
    crore: 1e7,
    crores: 1e7,
    k: 1e3,
    m: 1e6,
    mn: 1e6,
    million: 1e6,
  };
  return Number(match[1]) * (match[2] ? scale[/** @type {keyof typeof scale} */ (match[2])] : 1);
}

/**
 * The [low, high] range an option names: "6-8 years", "5 to 10", "9+ years", "less than 2", "Over 9,000,000 INR".
 * @param {unknown} text
 * @returns {[number, number] | undefined}
 */
function range(text) {
  const t = String(text)
    .toLowerCase()
    .replace(/(\d),(?=\d{3}\b)/g, '$1');
  const between = t.match(/(\d+(?:\.\d+)?)\s*(?:-|–|to)\s*(\d+(?:\.\d+)?)/);
  if (between) return [Number(between[1]), Number(between[2])];
  const atLeast = t.match(/(\d+(?:\.\d+)?)\s*\+|at least\s*(\d+(?:\.\d+)?)/);
  if (atLeast) return [Number(atLeast[1] ?? atLeast[2]), Number.POSITIVE_INFINITY];
  // "More than 60 days" starts after 60, so 60 belongs to "46-60 days".
  const above = t.match(/(?:more than|over|above|greater than)\s*(\d+(?:\.\d+)?)/);
  if (above) return [Number(above[1]) + Number.EPSILON * Number(above[1]) + 1e-9, Number.POSITIVE_INFINITY];
  const below = t.match(/(?:less than|under|below|up to)\s*(\d+(?:\.\d+)?)/);
  if (below) return [Number.NEGATIVE_INFINITY, Number(below[1]) - Number.EPSILON];
  return undefined;
}

/**
 * A number such as "7" also matches a range option: "6-8 years", "5 to 10", "9+ years", "less than 2".
 * Amounts work too: "70 LPA" falls in "7,000,000 - 8,000,000 INR".
 * @param {unknown} text
 * @param {unknown} answer
 */
export function inRange(text, answer) {
  const n = amount(answer);
  const bounds = range(text);
  return n !== undefined && bounds !== undefined && n >= bounds[0] && n <= bounds[1];
}

/**
 * Days in a notice period or duration: "60 days", "Immediate joinee", "2 months", "1-2 weeks" (a range).
 * @param {unknown} text
 * @returns {[number, number] | undefined}
 */
export function durationDays(text) {
  const t = normalize(text);
  if (/\b(immediate\w*|immediately|right away|0 days)\b/.test(t)) return [0, 0];
  const unit = t.match(/\b(day|week|month)s?\b/)?.[1];
  if (!unit) return undefined;
  const days = { day: 1, week: 7, month: 30 }[unit] ?? 1;
  // Ranges are read from the raw text: normalizing drops the "-" and "+" in "1-2 weeks" and "5+ weeks".
  const bounds = range(text);
  if (bounds) return [bounds[0] * days, bounds[1] * days];
  const single = t.match(/(\d+(?:\.\d+)?)/);
  return single ? [Number(single[1]) * days, Number(single[1]) * days] : undefined;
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
    // Durations are left to the range match below: "60 days" is named in both "46-60 days" and "More than 60 days".
    (text) =>
      !isYesNo(answer) &&
      !durationDays(answer) &&
      normalize(answer).length > 3 &&
      words(text).includes(` ${normalize(answer)} `),
  ];
  for (const test of tests) {
    const found = items.filter((item) => textsOf(item).some(test));
    if (found.length === 1) return found[0];
    // A number on the edge of two ranges ("7,000,000" in "6M - 7M" and "7M - 8M") belongs to the one it starts.
    if (found.length > 1 && test === tests[3]) {
      const n = amount(answer);
      const starts = found.filter((item) => textsOf(item).some((text) => range(text)?.[0] === n));
      if (starts.length === 1) return starts[0];
    }
    if (found.length > 1) return undefined;
  }
  return nearestDuration(items, answer, textsOf);
}

/**
 * A notice period in other units: "60 days" picks "5+ weeks", "30 days" picks "3-4 weeks" (the closest range).
 * @template T
 * @param {T[]} items
 * @param {string} answer
 * @param {(item: T) => string[]} textsOf
 * @returns {T | undefined}
 */
function nearestDuration(items, answer, textsOf) {
  const wanted = durationDays(answer);
  if (!wanted || wanted[0] !== wanted[1]) return undefined;
  const days = wanted[0];
  const scored = items
    .map((item) => {
      const bounds = textsOf(item)
        .map(durationDays)
        .find((found) => found !== undefined);
      if (!bounds) return undefined;
      const distance = days < bounds[0] ? bounds[0] - days : days > bounds[1] ? days - bounds[1] : 0;
      return { item, distance };
    })
    .filter((entry) => entry !== undefined);
  if (scored.length < 2) return undefined;
  const best = Math.min(...scored.map((entry) => entry.distance));
  const closest = scored.filter((entry) => entry.distance === best);
  return closest.length === 1 ? closest[0].item : undefined;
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
