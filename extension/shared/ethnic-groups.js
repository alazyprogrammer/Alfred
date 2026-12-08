// @ts-check
// A nationality also matches the broader groups forms list it under, most specific first:
// "Indian" picks "South Asian (…)" when a form has it, otherwise "Asian".
// Each entry is [nationalities, levels]; each level lists names forms use for the same group.
// A saved group name falls back to its other names and to broader levels, never to narrower ones.
import { normalize } from './normalize.js';

const asian = ['Asian'];
/** @type {Array<[RegExp, string[][]]>} */
const ethnicGroups = /** @type {Array<[string, string[][]]>} */ ([
  ['indian|pakistani|bangladeshi|sri lankan|nepali|nepalese|bhutanese|maldivian', [['South Asian'], asian]],
  ['chinese|japanese|korean|mongolian|taiwanese|tibetan|hong konger', [['East Asian'], asian]],
  [
    'filipino|filipina|vietnamese|thai|indonesian|malaysian|singaporean|burmese|cambodian|laotian|hmong',
    [['Southeast Asian', 'South East Asian'], asian],
  ],
  [
    'lebanese|iranian|persian|iraqi|syrian|egyptian|moroccan|algerian|tunisian|libyan|saudi|emirati|jordanian' +
      '|palestinian|israeli|turkish|kuwaiti|qatari|bahraini|omani|yemeni|arab|kurdish',
    [['Middle Eastern', 'North African', 'Arab']],
  ],
  [
    'nigerian|kenyan|ghanaian|ethiopian|eritrean|somali|ugandan|tanzanian|rwandan|cameroonian|senegalese' +
      '|congolese|zimbabwean|jamaican|haitian|trinidadian|barbadian',
    [['Black', 'African American', 'African']],
  ],
  [
    'mexican|colombian|puerto rican|cuban|dominican|salvadoran|guatemalan|honduran|nicaraguan|costa rican' +
      '|panamanian|venezuelan|ecuadorian|peruvian|bolivian|chilean|argentinian|argentine|uruguayan|paraguayan' +
      '|latin american|chicano|chicana',
    [['Hispanic', 'Latino', 'Latina', 'Latinx', 'Latine']],
  ],
  [
    'british|english|scottish|welsh|irish|german|french|italian|spanish|portuguese|dutch|belgian|swiss|austrian' +
      '|swedish|norwegian|danish|finnish|icelandic|polish|czech|slovak|hungarian|romanian|bulgarian|greek' +
      '|russian|ukrainian|croatian|serbian',
    [['White', 'Caucasian', 'European']],
  ],
  [
    'samoan|tongan|fijian|chamorro|maori|hawaiian|polynesian|micronesian|melanesian',
    [['Native Hawaiian', 'Pacific Islander']],
  ],
  [
    'cherokee|navajo|sioux|lakota|apache|ojibwe|first nations|inuit',
    [['Native American', 'American Indian', 'Alaska Native', 'Indigenous']],
  ],
]).map(([names, levels]) => [new RegExp(`^(${names})$`), levels]);

/**
 * The broader group names an ethnicity answer also matches, most specific first.
 * @param {string} answer
 * @returns {string[]}
 */
export function broaderGroups(answer) {
  const text = normalize(answer);
  if (!text) return [];
  for (const [names, levels] of ethnicGroups) {
    if (names.test(text)) return levels.flat();
    const level = levels.findIndex((names) => names.some((name) => normalize(name) === text));
    if (level >= 0)
      return levels
        .slice(level)
        .flat()
        .filter((name) => normalize(name) !== text);
  }
  return [];
}
