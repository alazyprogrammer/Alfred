// @ts-check
// Common questions, answered from the profile. Each rule is [pattern over the normalized question, answer(question)].
import { normalize } from './normalize.js';

/** @typedef {[RegExp, (question: string) => unknown]} Intent */
/**
 * @typedef {object} IntentContext
 * @property {Record<string, any>} details  the saved profile
 * @property {string[]} [employers]         past employers, any case
 * @property {string} [pageText]            page title and host, used to name the employer
 */

const consents = '(willing|comfortable|able|open|ok|okay|agree|fine|available|prepared|happy)';
/** "How did you hear about us?" in its many wordings. */
export const referralQuestion =
  /\bhow did you (first )?(hear|find|learn|come across)\b|\bwhere (did|have) you (hear|heard|find|found|see|seen|learn|learned) about\b|\b(referral|application|candidate) source\b/;

/**
 * Consent, acknowledgement and declaration questions. Alfred never answers these or remembers answers to them:
 * the applicant must read and accept them.
 */
export const consentQuestion =
  /\b(acknowledg\w*|consent\w*|privacy (notice|policy|statement)|terms (and|of)\b|i (hereby )?(certify|declare|undertake|attest|confirm that)|true and (accurate|correct|complete)|data (processing|protection) (notice|policy)|by (selecting|checking|clicking)|acceptance of|(keep|retain|store) your (application|information|data|details|resume|cv)|(reach out|contact you) (about|for|regarding|if) (other|future))\b/;

/** @param {boolean} value */
const yesNo = (value) => (value ? 'Yes' : 'No');
/** @param {string} [value] yes | no | prefer-not-to-say */
export const disclosure = (value) =>
  /** @type {Record<string, string>} */ ({ yes: 'Yes', no: 'No', 'prefer-not-to-say': 'Prefer not to say' })[
    value ?? ''
  ];

/**
 * @param {IntentContext} context
 * @returns {Intent[]}
 */
export function createIntents({ details, employers = [], pageText = '' }) {
  const pastEmployers = [...employers, details.employer ?? ''].map(normalize).filter(Boolean);
  const page = normalize(pageText);
  const workMode = (details.workMode ?? []).map(normalize);
  return [
    // Authorization comes first: "authorized to work without sponsorship?" asks about authorization.
    [
      /\b(authori[sz]ed|eligible|permitted|legally able|right) to work\b|\bwork (authori[sz]ation|permit)\b/,
      () => details.workAuthorization,
    ],
    [/\b(require|need|requiring|needing)\b.*\b(sponsor|sponsorship|visa)\b|\bsponsorship\b/, () => details.sponsorship],
    // "Are you serving your notice period?" is a yes/no question, not "What is your notice period?".
    [
      /\b(serving|currently on|currently in|currently serving)\b.*\bnotice\b/,
      () => (details.noticePeriod ? yesNo(details.noticePeriod === 'Serving notice') : undefined),
    ],
    // "Do you require relocation assistance?" is not "Are you willing to relocate?": leave it to the applicant.
    [
      /\breloca\w*\b.*\b(assistance|package|support|benefits?|reimburse\w*|stipend|expenses?)\b|\b(assistance|package|support)\b.*\breloca/,
      () => undefined,
    ],
    [/\breloca/, () => details.relocate],
    [
      /\b(18|eighteen)\b.*\b(years|older|age)\b|\bage of (18|eighteen)\b|\bat least (18|eighteen)\b/,
      () => details.over18,
    ],
    [/\bbackground (check|verification|screening)\b/, () => details.backgroundCheck],
    [referralQuestion, () => details.referralSource],
    // "Have you worked for <company> before?": yes only if a past employer is named in the question or the page.
    [
      /\b(previously|ever|formerly|earlier)\b.*\b(employed|worked) (at|for|by|with)\b|\b(employed|worked) (at|for|by|with)\b.*\b(previously|before|earlier|in the past)\b|\bformer employee\b|\bcurrent or former\b/,
      (question) =>
        pastEmployers.length
          ? yesNo(
              pastEmployers.some(
                (name) => ` ${normalize(question)} `.includes(` ${name} `) || ` ${page} `.includes(` ${name} `),
              ),
            )
          : undefined,
    ],
    // Office questions follow the saved work arrangement, but only when they ask whether you are willing.
    [
      new RegExp(
        `\\b(on ?site|in office|from office|office based|hybrid)\\b.*\\b${consents}\\b|\\b${consents}\\b.*\\b(on ?site|in office|from office|office based|hybrid)\\b`,
      ),
      (question) => {
        if (!workMode.length) return undefined;
        const asked = /\bhybrid\b/.test(normalize(question)) ? 'hybrid' : 'on site';
        return yesNo(workMode.includes(asked) || (asked === 'hybrid' && workMode.includes('on site')));
      },
    ],
    [
      new RegExp(`\\b${consents}\\b.*\\bremote(ly)?\\b|\\bwork(ing)? remotely\\b`),
      () => (workMode.length ? yesNo(workMode.includes('remote')) : undefined),
    ],
    // Voluntary self-identification, answered only from what the applicant saved.
    [/\bgender\b|\bsex\b/, () => details.gender],
    [/\b(race|ethnicity|ethnic)\b/, () => details.ethnicity],
    [/\bveteran\b|\b(military|armed forces)\b/, () => disclosure(details.militaryService)],
    [/\bdisabilit/, () => disclosure(details.disability)],
  ];
}

/**
 * The answer of the first rule whose pattern matches, or undefined.
 * @param {Intent[]} intents
 * @param {string} question
 * @returns {string | undefined}
 */
export function intentAnswer(intents, question) {
  const text = normalize(question);
  if (!text) return undefined;
  for (const [pattern, answer] of intents) {
    if (!pattern.test(text)) continue;
    const value = answer(question);
    return value === undefined || value === '' ? undefined : String(value);
  }
  return undefined;
}
