// @ts-check
// Text helpers shared by every part of Alfred. Pure: no DOM, no chrome APIs.

/**
 * Lower-case words separated by single spaces: "LinkedIn URL*" becomes "linked in url".
 * Accents are dropped, so "Karnātaka" matches "Karnataka".
 * @param {unknown} value
 * @returns {string}
 */
export const normalize = (value) =>
  String(value ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/** @param {unknown} a @param {unknown} b */
export const sameText = (a, b) => normalize(a) === normalize(b);

const stopWords = new Set(
  (
    'a an and are as at be by can do does for from have has how i if in is it many ' +
    'much of on or please our the this to what when which with would you your'
  ).split(' '),
);

/**
 * The meaningful words of a question, used to compare two wordings of the same question.
 * @param {unknown} text
 * @returns {Set<string>}
 */
export const tokens = (text) =>
  new Set(
    normalize(text)
      .split(' ')
      .filter((word) => word && !stopWords.has(word)),
  );
