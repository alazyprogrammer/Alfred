// @ts-check
// Workday rejects text with any of < > [ ] " { } \ ("Contains illegal characters"). Swap them for the closest
// characters it accepts, so résumé text such as "p95 <200ms", "[Java]" or "a -> b" still goes in.

/** Characters Workday text fields reject. */
export const workdayIllegal = /[<>[\]"{}\\]/;

/**
 * @param {string} text
 * @returns {string}
 */
export function workdaySafe(text) {
  return String(text)
    .replace(/<=/g, '≤')
    .replace(/>=/g, '≥')
    .replace(/<-+>|<=>/g, '↔')
    .replace(/-+>|=>/g, '→')
    .replace(/<-+/g, '←')
    .replace(/ ?< ?(?=\S)/g, ' less than ')
    .replace(/ ?> ?(?=\S)/g, ' more than ')
    .replace(/[<>]/g, '')
    .replace(/"/g, "'")
    .replace(/[[{]/g, '(')
    .replace(/[\]}]/g, ')')
    .replace(/\\/g, '/')
    .replace(/^ +| +$/gm, '')
    .replace(/ {2,}/g, ' ');
}
