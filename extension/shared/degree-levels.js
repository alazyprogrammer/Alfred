// @ts-check
// Degrees: "B.E. in Computer Science" or "B.Tech" picks "Bachelor's Degree"; "M.Tech", "MBA" pick "Master's".
import { normalize } from './normalize.js';

/**
 * Option names forms use for the level of a degree, or [] when the level is unknown.
 * @param {string} answer
 * @returns {string[]}
 */
export function degreeLevel(answer) {
  const text = normalize(answer).replace(/\b([bm]) (e|tech|sc|s|a|com|ca|ba|eng|arch|des|ed|phil)\b/g, '$1$2');
  if (/\b(ph ?d|doctor(ate)?|d ?phil)\b/.test(text)) return ['Doctorate', 'Doctoral', 'Doctor', 'PhD', 'Ph.D'];
  if (/\b(master s?|masters|m(e|tech|sc|s|a|com|ca|ba|eng|arch|des|ed|phil))\b/.test(text))
    return ["Master's Degree", 'Masters', 'Master'];
  if (/\b(bachelor s?|bachelors|b(e|tech|sc|s|a|com|ca|ba|eng|arch|des|ed))\b/.test(text))
    return ["Bachelor's Degree", 'Bachelors', 'Bachelor'];
  if (/\bassociate s? degree\b/.test(text)) return ["Associate's Degree", 'Associate'];
  if (/\bdiploma\b/.test(text)) return ['Diploma'];
  return [];
}
