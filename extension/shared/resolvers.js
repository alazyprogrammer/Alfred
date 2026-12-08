// @ts-check
// Find the answer to a question: a saved answer to the same question wins, then the common-question rules,
// then a close saved match.
import { consentQuestion, intentAnswer } from './intents.js';
import { normalize, tokens } from './normalize.js';

/** @typedef {{ question: string, answer: string }} SavedAnswer */

/**
 * @param {{ intents: import('./intents.js').Intent[], savedAnswers: SavedAnswer[] }} context
 *   savedAnswers is read on every call, so answers learned later on the page count.
 */
export function createAnswerer({ intents, savedAnswers }) {
  /** @param {string} question */
  function findAnswer(question) {
    const wanted = normalize(question);
    // Consent questions are the applicant's to accept, never answered from memory.
    if (!wanted || consentQuestion.test(wanted)) return undefined;
    const exact = savedAnswers.find((entry) => normalize(entry.question) === wanted);
    if (exact) return exact.answer;
    const intent = intentAnswer(intents, question);
    if (intent !== undefined) return intent;
    const asked = tokens(question);
    /** @type {SavedAnswer | undefined} */
    let best;
    let bestScore = 0;
    for (const entry of savedAnswers) {
      const known = tokens(entry.question);
      const shared = [...asked].filter((word) => known.has(word)).length;
      const score = shared / new Set([...asked, ...known]).size;
      if (score > bestScore) [best, bestScore] = [entry, score];
    }
    return bestScore >= 0.7 ? best?.answer : undefined;
  }
  return { findAnswer, intentAnswer: (/** @type {string} */ question) => intentAnswer(intents, question) };
}
