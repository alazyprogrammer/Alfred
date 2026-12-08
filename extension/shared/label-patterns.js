// @ts-check
// When a label is a full question rather than a short name, match it by pattern instead.
// Order matters: the first pattern that matches wins.

/** @type {Array<[string, RegExp]>} [profile key, pattern over normalized label] */
export const labelPatterns = [
  ['linkedin', /\blinked ?in\b/],
  ['github', /\bgit ?hub\b/],
  ['leetcode', /\bleet ?code\b/],
  ['portfolio', /\b(portfolio|personal (web ?)?site|personal website)\b/],
  ['noticePeriod', /\bnotice period\b|\bhow soon can you (join|start)\b/],
  ['currentCtc', /\bcurrent\b.*\b(ctc|salary|compensation|package|pay)\b/],
  [
    'salary',
    /\b(expected|desired|expectation|expectations)\b.*\b(ctc|salary|compensation|package|pay)\b|\b(ctc|salary|compensation)\b.*\bexpect/,
  ],
  // Total experience only: "years of experience in Java" is a different question.
  [
    'experience',
    /\byears? of ([a-z]+ ){0,4}experience\b(?!.*\b(in|with|using|on)\b)|\btotal (work |professional |relevant |it )?experience\b(?!.*\b(in|with|using|on)\b)/,
  ],
  ['employer', /\b(current|present|most recent|latest) (company|employer|organi[sz]ation)\b/],
  ['title', /\b(current|present|most recent|latest) (job )?(title|designation|role|position)\b/],
  ['desiredLocation', /\bpreferred (work |job )?location\b/],
  ['workMode', /\bwork(ing)? (model|mode|arrangement)\b/],
  ['postalCode', /\b(zip|postal|pin) ?code\b/],
  ['city', /\bcurrent (city|location)\b|\bwhere are you (currently )?(based|located)\b|\b(which|what) city\b/],
];
