// Chrome serializes this function before injecting it into the active tab, so it must stay self-contained.
// It returns { state, message, learned } where state is one of:
//   'advanced'    filled this step and moved to the next one (the popup runs it again)
//   'needs-input' required questions are still empty; they are highlighted on the page
//   'review'      reached the final step; the applicant reviews and submits
//   'done'        filled a single-page form
//   'submitted'   clicked the employer's submit button
//   'error'       nothing could be done; the message explains why
export async function runApplication(applicant, submit, expectedUrl, options = {}) {
  const result = (state, message, extra = {}) => ({ state, message, learned: [], ...extra });
  // A probe only reports whether this frame holds an application form, so the popup can pick the frame.
  if (!options.probe && location.href !== expectedUrl)
    return result('error', 'The page changed. Reopen Alfred on the application.');

  const normalize = (value) =>
    String(value ?? '')
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();

  const aliases = {
    firstName: 'given name|first name|firstname|fname|preferred first name|preferred name',
    lastName: 'family name|last name|lastname|surname|lname|preferred last name',
    fullName: 'name|full name|your name|candidate name|applicant name|legal name',
    email: 'email|email address|e mail|e mail address',
    phone: 'tel|tel national|phone|telephone|phone number|mobile number|mobile phone number|mobile',
    phoneCountryCode:
      'tel country code|phone country code|mobile country code|telephone country code|dialing code|dialling code',
    address1: 'street address',
    address2: 'apt|apartment|suite|apartment or suite|apt suite',
    addressLine1: 'address line1|address line 1|address 1|address1',
    addressLine2: 'address line2|address line 2|address 2|address2',
    city: 'address level2|city|town|location city|current city|city of residence|current location|location',
    region: 'address level1|state|province|state province|state or province|region',
    postalCode: 'postal code|zip code|zip|postcode',
    country: 'country|country name|country region|country of residence',
    employer: 'current employer|most recent employer|current company|company name',
    title: 'current job title|current title|most recent job title',
    experience: 'years of experience|total years of experience',
    educationDegree: 'degree|education degree',
    educationSchool: 'school or college|school name|college name|university name|education institution',
    educationStartDate: 'education start date|school start date|college start date',
    educationEndDate: 'education end date|school end date|college end date',
    educationCity: 'education city|school city|college city',
    educationCountry: 'education country|school country|college country',
    educationArea: 'area of study|field of study|major',
    skills: 'skills|technical skills|relevant skills',
    linkedin: 'linkedin|linked in|linkedin url|linkedin profile|linkedin profile url',
    github: 'github|git hub|github url|git hub url|github profile|github profile url',
    portfolio: 'portfolio|portfolio url|personal website|website',
    leetcode:
      'leetcode|leet code|leetcode url|leet code url|leetcode profile|leetcode profile url|leet code profile url',
    desiredLocation: 'preferred location|preferred work location|desired location',
    workMode: 'work arrangement|work preference|preferred work arrangement',
    employment: 'employment type|preferred employment type',
    salary: 'salary expectation|salary expectations|expected salary|desired salary',
    noticePeriod: 'notice period|current notice period|notice period in days|notice period days',
    resume: 'resume|r sum|cv|resume cv|r sum cv|attach resume|upload resume|upload your resume',
  };
  // When a label is a full question rather than a short name, match it by pattern instead.
  // Order matters: the first pattern that matches wins.
  const labelPatterns = [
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
    ['experience', /\byears? of ([a-z]+ ){0,4}experience\b(?!.*\b(in|with|using|on)\b)/],
    ['employer', /\b(current|present|most recent|latest) (company|employer|organi[sz]ation)\b/],
    ['title', /\b(current|present|most recent|latest) (job )?(title|designation|role|position)\b/],
    ['desiredLocation', /\bpreferred (work |job )?location\b/],
    ['postalCode', /\b(zip|postal|pin) ?code\b/],
    ['city', /\bcurrent (city|location)\b|\bwhere are you (currently )?(based|located)\b/],
  ];
  const types = {
    text: true,
    email: true,
    tel: true,
    url: true,
    search: true,
    radio: true,
    number: true,
    date: true,
    file: true,
    'select-one': true,
    textarea: true,
  };
  // Keys also match without spaces, because "LinkedIn" normalizes to "linked in".
  const fieldKeys = new Map(
    Object.entries(aliases).flatMap(([key, names]) =>
      names.split('|').flatMap((name) => [
        [name, key],
        [name.replaceAll(' ', ''), key],
      ]),
    ),
  );
  const details = {
    ...applicant.details,
    fullName: [applicant.details.firstName, applicant.details.lastName].filter(Boolean).join(' '),
  };

  function visible(element) {
    return element.getClientRects().length > 0 && getComputedStyle(element).visibility === 'visible';
  }
  const textWithoutControls = (element) => {
    const copy = element.cloneNode(true);
    for (const control of copy.querySelectorAll('input, select, textarea, button')) control.remove();
    return copy.textContent;
  };
  const textOfIds = (ids) => (ids ?? '').split(/\s+/).map((id) => document.getElementById(id)?.textContent ?? '');

  function fieldKey(field) {
    if (field.type === 'radio') return undefined;
    const labels = [...(field.labels ?? [])].map(textWithoutControls);
    const names = [
      ...labels,
      field.getAttribute('aria-label'),
      ...textOfIds(field.getAttribute('aria-labelledby')),
      field.autocomplete?.split(/\s+/).at(-1),
      field.name,
      field.id,
      field.placeholder,
    ];
    const key =
      names
        .map(normalize)
        .map((name) => fieldKeys.get(name) ?? fieldKeys.get(name.replaceAll(' ', '')))
        .find(Boolean) ??
      (field.type === 'file'
        ? undefined
        : (() => {
            const label = normalize(
              [...labels, field.getAttribute('aria-label'), ...textOfIds(field.getAttribute('aria-labelledby'))]
                .filter(Boolean)
                .join(' '),
            );
            // A common question ("…require sponsorship to remain in your current location?") is not a profile field.
            if (!label || intents.some(([pattern]) => pattern.test(label))) return undefined;
            return labelPatterns.find(([, pattern]) => pattern.test(label))?.[0];
          })());
    if (field.type === 'file') return key === 'resume' ? key : undefined;
    return key === 'resume' ? undefined : (key ?? { tel: 'phone', email: 'email' }[field.type]);
  }

  // The question a field asks, used to look up saved screening answers.
  function questionText(field) {
    const group = field.type === 'radio' ? field.closest('fieldset, [role="radiogroup"]') : null;
    const parts = group
      ? [
          group.querySelector('legend')?.textContent,
          group.getAttribute('aria-label'),
          ...textOfIds(group.getAttribute('aria-labelledby')),
        ]
      : [
          ...[...(field.labels ?? [])].map(textWithoutControls),
          field.getAttribute('aria-label'),
          ...textOfIds(field.getAttribute('aria-labelledby')),
        ];
    const text = parts
      .map((part) =>
        String(part ?? '')
          .replace(/\s+/g, ' ')
          .trim(),
      )
      .find(Boolean);
    return (
      text
        ?.replace(/\s*\*\s*$/, '')
        .replace(/\s*\(?required\)?\s*$/i, '')
        .trim() ?? ''
    );
  }
  const stopWords = new Set(
    (
      'a an and are as at be by can do does for from have has how i if in is it many ' +
      'much of on or please our the this to what when which with would you your'
    ).split(' '),
  );
  const tokens = (text) =>
    new Set(
      normalize(text)
        .split(' ')
        .filter((word) => word && !stopWords.has(word)),
    );
  const savedAnswers = (options.answers ?? []).filter((entry) => entry?.question && entry.answer !== undefined);
  // Common questions, answered from the profile. Each rule is [pattern, answer(question)].
  const pageText = normalize(document.title + ' ' + location.hostname);
  const employers = (options.employers ?? []).map(normalize).filter(Boolean);
  const workMode = (details.workMode ?? []).map(normalize);
  const yesNo = (value) => (value ? 'Yes' : 'No');
  const disclosure = (value) => ({ yes: 'Yes', no: 'No', 'prefer-not-to-say': 'Prefer not to say' })[value];
  const consents = '(willing|comfortable|able|open|ok|okay|agree|fine|available|prepared|happy)';
  const referralQuestion =
    /\bhow did you (hear|find|learn|come across)\b|\bwhere (did|have) you (hear|heard|find|found|see|seen|learn|learned) about\b|\b(referral|application|candidate) source\b/;
  const intents = [
    // Authorization comes first: "authorized to work without sponsorship?" asks about authorization.
    [
      /\b(authori[sz]ed|eligible|permitted|legally able|right) to work\b|\bwork (authori[sz]ation|permit)\b/,
      () => details.workAuthorization,
    ],
    [/\b(require|need|requiring|needing)\b.*\b(sponsor|sponsorship|visa)\b|\bsponsorship\b/, () => details.sponsorship],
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
      /\b(previously|ever|formerly)\b.*\b(employed|worked) (at|for|by)\b|\b(employed|worked) (at|for|by)\b.*\b(previously|before)\b|\bformer employee\b|\bcurrent or former\b/,
      (question) =>
        employers.length
          ? yesNo(
              employers.some(
                (name) => ` ${normalize(question)} `.includes(` ${name} `) || ` ${pageText} `.includes(` ${name} `),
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
  function intentAnswer(question) {
    const text = normalize(question);
    if (!text) return undefined;
    for (const [pattern, answer] of intents) {
      if (!pattern.test(text)) continue;
      const value = answer(question);
      return value === undefined || value === '' ? undefined : String(value);
    }
    return undefined;
  }
  // A saved answer to the same question wins, then the common-question rules, then a close saved match.
  function findAnswer(question) {
    const wanted = normalize(question);
    if (!wanted) return undefined;
    const exact = savedAnswers.find((entry) => normalize(entry.question) === wanted);
    if (exact) return exact.answer;
    const intent = intentAnswer(question);
    if (intent !== undefined) return intent;
    const asked = tokens(question);
    let best;
    let bestScore = 0;
    for (const entry of savedAnswers) {
      const known = tokens(entry.question);
      const shared = [...asked].filter((word) => known.has(word)).length;
      const score = shared / new Set([...asked, ...known]).size;
      if (score > bestScore) [best, bestScore] = [entry, score];
    }
    return bestScore >= 0.7 ? best.answer : undefined;
  }

  const controlSelector = 'input, select, textarea, button, [role="button"]';
  const buttonSelector = 'button, input[type="submit"], [role="button"]';
  const controlsFor = (form) => [...(form.elements ?? form.querySelectorAll(controlSelector))];
  const buttonLabel = (button) =>
    normalize(button.getAttribute('aria-label') || button.textContent.trim() || button.value);
  const isApplicationSubmit = (button) =>
    /^(submit (job )?application|send (my )?application|apply for this (job|position|role))$/.test(buttonLabel(button));
  const isStepButton = (button) =>
    /^(next|continue|review|review application|continue to next step|save and continue|save continue)$/.test(
      buttonLabel(button),
    );
  const fieldVisible = (field) => visible(field) || [...(field.labels ?? [])].some(visible);
  // Custom dropdown widgets (React-select and similar) render a hidden input that only carries
  // the "required" flag. It is not a question, so skip it.
  const isHelperInput = (field) =>
    field.getAttribute('aria-hidden') === 'true' ||
    (field.tabIndex === -1 && !field.labels?.length && !field.getAttribute('aria-label') && !field.id);
  function inspectForm(form) {
    const fields = controlsFor(form)
      .filter(
        (field) =>
          !field.matches(':disabled') && !field.readOnly && Object.hasOwn(types, field.type) && !isHelperInput(field),
      )
      .map((field) => [field, fieldKey(field)])
      .filter(
        ([field, key]) =>
          visible(field) || ((key === 'resume' || field.type === 'radio') && [...(field.labels ?? [])].some(visible)),
      );
    const keys = new Set(fields.map(([, key]) => key));
    const hasName = keys.has('fullName') || (keys.has('firstName') && keys.has('lastName'));
    return { form, fields, keys, matches: keys.has('email') && (keys.has('resume') || hasName) };
  }

  function notify(field) {
    field.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    field.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
  }
  function setValue(field, value) {
    if (field.maxLength >= 0 && value.length > field.maxLength) return false;
    const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value')?.set;
    if (!setter) return false;
    setter.call(field, value);
    if (!field.value) return false;
    notify(field);
    return true;
  }
  function chooseOption(select, values, matches) {
    const options = [...select.options].filter(
      (option) =>
        option.value &&
        !option.matches(':disabled') &&
        [option.value, option.textContent].some((text) => values.some((choice) => matches(text, choice))),
    );
    return options.length === 1 ? options[0].value : undefined;
  }
  const same = (text, choice) => normalize(text) === normalize(choice);
  const firstWord = (text) => normalize(text).split(' ')[0];
  const isYesNo = (answer) => ['yes', 'no'].includes(normalize(answer));
  // Pick the single option that matches an answer: exactly, by prefix, or "Yes"/"No" by its first word.
  // A number such as "7" also matches a range option: "6-8 years", "5 to 10", "9+ years", "less than 2".
  function inRange(text, answer) {
    if (!/^\d+(\.\d+)?$/.test(String(answer).trim())) return false;
    const n = Number(answer);
    const t = String(text).toLowerCase();
    let m = t.match(/(\d+(?:\.\d+)?)\s*(?:-|–|to)\s*(\d+(?:\.\d+)?)/);
    if (m) return n >= Number(m[1]) && n <= Number(m[2]);
    if ((m = t.match(/(\d+(?:\.\d+)?)\s*\+|(?:more than|over|above|at least)\s*(\d+(?:\.\d+)?)/)))
      return n >= Number(m[1] ?? m[2]);
    if ((m = t.match(/(?:less than|under|below|up to)\s*(\d+(?:\.\d+)?)/))) return n < Number(m[1]);
    return false;
  }
  // "I don't wish to answer", "Decline to self-identify", "Prefer not to say".
  const declines = (text) =>
    /\b(don ?t|do not|not) wish\b|\bdecline\b|\bprefer not\b|\bnot to (answer|say|disclose)\b/.test(normalize(text));
  const negative = (text) => /\b(no|not|don ?t|do not|am not|never)\b/.test(normalize(text)) && !declines(text);
  const synonyms = { male: 'man', man: 'male', female: 'woman', woman: 'female' };
  // A nationality also matches the broader groups forms list it under, most specific first:
  // "Indian" picks "South Asian (…)" when a form has it, otherwise "Asian".
  // Each entry is [nationalities, levels]; each level lists names forms use for the same group.
  // A saved group name falls back to its other names and to broader levels, never to narrower ones.
  const asian = ['Asian'];
  const ethnicGroups = [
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
  ].map(([names, levels]) => [new RegExp(`^(${names})$`), levels]);
  function broader(answer) {
    const text = normalize(answer);
    if (!text || text !== normalize(details.ethnicity)) return [];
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
  // "American Indian" is a different group from Indian.
  const words = (text) => ` ${normalize(text).replace(/\bamerican indian\b/g, 'native american')} `;
  // Degrees: "B.E. in Computer Science" or "B.Tech" picks "Bachelor's Degree"; "M.Tech", "MBA" pick "Master's".
  function degreeLevel(answer) {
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
  function pickChoice(items, answer, textsOf) {
    const degree =
      normalize(answer) === normalize(details.educationDegree) ||
      (applicant.educationHistory ?? []).some((entry) => normalize(entry.educationDegree) === normalize(answer));
    for (const candidate of [answer, ...broader(answer), ...(degree ? degreeLevel(answer) : [])]) {
      const found = pickOne(items, candidate, textsOf);
      if (found) return found;
    }
    return undefined;
  }
  function pickOne(items, answer, textsOf) {
    const other = synonyms[normalize(answer)];
    const tests = [
      (text) => same(text, answer),
      (text) => normalize(text).startsWith(normalize(answer)),
      (text) => isYesNo(answer) && firstWord(text) === normalize(answer),
      (text) => inRange(text, answer),
      (text) => Boolean(other) && (same(text, other) || firstWord(text) === other),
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
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  // Custom dropdowns: an <input role="combobox"> that shows the chosen option as text beside it.
  function isCombobox(field) {
    return field.getAttribute('role') === 'combobox' && !(field instanceof HTMLSelectElement);
  }
  function comboboxControl(field) {
    let control = field.parentElement;
    for (let depth = 0; control && depth < 4; depth++, control = control.parentElement) {
      if (/control/i.test(control.className) || control.parentElement?.querySelector('label') === field.labels?.[0])
        break;
    }
    return control ?? field.parentElement;
  }
  function comboboxValue(field) {
    const control = comboboxControl(field);
    const chosen = control.querySelector('[class*="single-value"], [class*="singleValue"], [class*="multi-value"]');
    if (chosen) return chosen.textContent.trim();
    const text = textWithoutControls(control).replace(/\s+/g, ' ').trim();
    return /^(select|choose|search|type)\b/i.test(text) ? '' : text;
  }
  function comboboxOptions(field) {
    const list =
      document.getElementById(field.getAttribute('aria-controls') ?? '') ??
      comboboxControl(field).parentElement?.querySelector('[role="listbox"]');
    if (!list) return [];
    return [...list.querySelectorAll('[role="option"]')]
      .filter(visible)
      .filter((option) => option.getAttribute('aria-disabled') !== 'true');
  }
  // Open the dropdown, type the answer to filter it, and click the single matching option.
  async function chooseComboboxOption(field, answer, { firstPrefixMatch = false } = {}) {
    // Some sites (Greenhouse) open the menu on mouseup and keyup, not on mousedown or input.
    field.focus();
    field.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
    field.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0 }));
    const typed = /^\d+(\.\d+)?$/.test(answer) ? '' : answer;
    if (typed) setValue(field, typed) || notify(field);
    field.dispatchEvent(new KeyboardEvent('keyup', { key: typed.slice(-1) || 'ArrowDown', bubbles: true }));
    let options = [];
    for (let attempt = 0; attempt < 20; attempt++) {
      await sleep(150);
      options = comboboxOptions(field);
      if (options.length && !options.every((option) => /loading|searching/i.test(option.textContent))) break;
    }
    const prefix = options.filter((option) => normalize(option.textContent).startsWith(normalize(answer)));
    let choice =
      pickChoice(options, answer, (option) => [option.textContent]) ??
      (firstPrefixMatch && prefix.length ? prefix[0] : undefined);
    // Typing filters the list by text, which hides options worded differently ("Man" for "Male"). Try the full list.
    if (!choice && typed) {
      setValue(field, '') || notify(field);
      field.dispatchEvent(new KeyboardEvent('keyup', { key: 'ArrowDown', bubbles: true }));
      for (let attempt = 0; attempt < 10; attempt++) {
        await sleep(150);
        options = comboboxOptions(field);
        if (options.length) break;
      }
      choice = pickChoice(options, answer, (option) => [option.textContent]);
    }
    if (!choice) {
      setValue(field, '') || notify(field);
      field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      field.blur();
      return false;
    }
    choice.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    choice.click();
    await sleep(150);
    field.blur();
    return Boolean(comboboxValue(field));
  }

  // Workday portals share one structure across every company, so they get their own flow below.
  const onWorkday =
    /(^|\.)(myworkdayjobs|myworkdaysite)\.com$/.test(location.hostname) ||
    Boolean(document.querySelector('[data-automation-id="applyFlowPage"], [data-automation-id="applyAdventurePage"]'));
  if (onWorkday) return options.probe ? result('found', '', { url: location.href }) : runWorkday();

  function findDialogs() {
    const nodes = document.evaluate(
      '//dialog[@open] | //*[@role="dialog" and @aria-modal="true"]',
      document,
      null,
      XPathResult.ORDERED_NODE_SNAPSHOT_TYPE,
      null,
    );
    return Array.from({ length: nodes.snapshotLength }, (_, index) => nodes.snapshotItem(index)).filter(visible);
  }
  const dialogs = findDialogs();
  const dialog = dialogs.length === 1 ? dialogs[0] : null;
  if (dialogs.length) {
    const title =
      dialog?.getAttribute('aria-label') ||
      document.getElementById(dialog?.getAttribute('aria-labelledby'))?.textContent ||
      dialog?.querySelector('h1, h2, h3, [role="heading"]')?.textContent ||
      '';
    const actions = dialog ? [...dialog.querySelectorAll(buttonSelector)].filter(visible) : [];
    if (!actions.some(isApplicationSubmit) && !(/\b(apply|application)\b/i.test(title) && actions.some(isStepButton))) {
      return result('error', 'The active dialog could not be identified as a job application.');
    }
  }
  const matchingForms = dialog
    ? [inspectForm(dialog)]
    : [...document.forms].map(inspectForm).filter(({ matches }) => matches);
  // Some job boards render a form as ordinary HTML around a final application button.
  for (const button of dialog ? [] : document.querySelectorAll(buttonSelector)) {
    if (!visible(button) || !isApplicationSubmit(button) || button.form || button.closest('form')) continue;
    for (let parent = button.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
      // Crossing another form or application button makes ownership ambiguous.
      if (
        parent.querySelector('form') ||
        [...parent.querySelectorAll(buttonSelector)].filter(visible).filter(isApplicationSubmit).length > 1
      )
        break;
      const candidate = inspectForm(parent);
      if (!candidate.matches) continue;
      matchingForms.push(candidate);
      break;
    }
  }
  // Later steps of a multi-step application often lack the contact fields that identify step one.
  if (!matchingForms.length && options.continuing) {
    const navigation = [...document.querySelectorAll(buttonSelector)]
      .filter(visible)
      .filter((button) => isStepButton(button) || isApplicationSubmit(button));
    const owners = new Set(navigation.map((button) => button.form ?? button.closest('form')).filter(Boolean));
    if (owners.size === 1) matchingForms.push(inspectForm([...owners][0]));
  }

  if (options.probe) {
    return matchingForms.length === 1
      ? result('found', '', { url: location.href })
      : result('error', '', {
          frames: [...document.querySelectorAll('iframe[src]')].filter(visible).map((frame) => frame.src),
        });
  }
  if (matchingForms.length !== 1) {
    return result(
      'error',
      matchingForms.length
        ? 'More than one possible application form was found.'
        : 'No supported application form was found. Try again once the application fields are visible.',
    );
  }
  const { form, fields, keys } = matchingForms[0];
  const submitted = (globalThis.alfredSubmitAttempts ??= new WeakSet());
  if (submit && submitted.has(form))
    return result('error', 'A submit attempt was already made. Check the page for its outcome.');

  // Learn the answers the applicant typed into questions Alfred highlighted on an earlier run.
  const learned = [];
  for (const [field] of fields) {
    if (!field.hasAttribute('data-alfred-question')) continue;
    const question = field.getAttribute('data-alfred-question');
    const answer =
      field.type === 'radio'
        ? (() => {
            const checked = fields
              .map(([other]) => other)
              .find((other) => other.type === 'radio' && other.name === field.name && other.checked);
            return checked
              ? [...(checked.labels ?? [])].map(textWithoutControls).join(' ').trim() || checked.value
              : '';
          })()
        : isCombobox(field)
          ? comboboxValue(field)
          : field instanceof HTMLSelectElement
            ? field.value
              ? (field.selectedOptions?.[0]?.textContent.trim() ?? '')
              : ''
            : field.value.trim();
    if (!answer || field.type === 'file') continue;
    if (!learned.some((entry) => entry.question === question)) learned.push({ question, answer });
    field.removeAttribute('data-alfred-question');
    const marked =
      field.type === 'radio'
        ? (field.closest('fieldset, [role="radiogroup"]') ?? field)
        : isCombobox(field)
          ? comboboxControl(field)
          : field;
    marked.style.removeProperty('outline');
    marked.style.removeProperty('outline-offset');
  }

  let filled = 0;
  let attached = false;
  const countryCode = (option) =>
    option?.textContent.match(/\+(\d{1,3})\b/)?.[1] ?? option?.value.match(/^\+?(\d{1,3})$/)?.[1];
  const phoneField = fields.find(([, key]) => key === 'phone')?.[0];
  const codeField = fields.find(([, key]) => key === 'phoneCountryCode')?.[0];
  const savedPhone = details.phone ?? '';
  const internationalPhone = savedPhone.startsWith('+') ? savedPhone.replace(/\D/g, '') : '';
  let phoneValue = savedPhone;
  let codeOption;
  if (codeField && internationalPhone) {
    const available = [...(codeField.options ?? [])].filter(
      (option) =>
        option.value && !option.matches(':disabled') && internationalPhone.startsWith(countryCode(option) ?? '+'),
    );
    const longest = Math.max(0, ...available.map((option) => countryCode(option).length));
    const matching = available.filter((option) => countryCode(option).length === longest);
    const selected = codeField.selectedOptions?.[0];
    if (matching.includes(selected)) {
      phoneValue = internationalPhone.slice(longest);
    } else if (!codeField.value && matching.length === 1 && !phoneField?.value) {
      codeOption = matching[0].value;
      phoneValue = internationalPhone.slice(longest);
    } else {
      phoneValue = '';
    }
  }
  // Apply the country code first because changing it can affect the phone input.
  const orderedFields = codeField
    ? [[codeField, 'phoneCountryCode'], ...fields.filter(([field]) => field !== codeField)]
    : fields;
  const answeredGroups = new Set();
  const unanswered = [];
  for (const [field, key] of orderedFields) {
    if (!form.isConnected || location.href !== expectedUrl)
      return result('error', 'The application changed. Review the page.', { learned });
    if (!field.isConnected) continue;

    if (field.type === 'radio') {
      if (answeredGroups.has(field.name)) continue;
      answeredGroups.add(field.name);
      const group = fields
        .map(([other]) => other)
        .filter((other) => other.type === 'radio' && other.name === field.name);
      if (group.some((radio) => radio.checked)) continue;
      const question = questionText(field);
      const answer = findAnswer(question);
      const choice =
        answer === undefined
          ? undefined
          : pickChoice(group, String(answer), (radio) => [
              ...[...(radio.labels ?? [])].map(textWithoutControls),
              radio.value,
            ]);
      if (choice) {
        choice.click();
        if (!choice.checked) choice.checked = true;
        notify(choice);
        filled++;
      } else if (question) {
        unanswered.push([group[0], question]);
      }
      continue;
    }

    if (isCombobox(field)) {
      if (comboboxValue(field)) continue;
      const question = questionText(field);
      const saved = key ? details[key] : findAnswer(question);
      const answer = String((Array.isArray(saved) ? saved[0] : saved) ?? '').trim();
      // Places such as cities come back as "Bengaluru, Karnataka, India", so take the first match.
      const done =
        answer &&
        (await chooseComboboxOption(
          field,
          answer,
          // "LinkedIn" fits "LinkedIn Jobs", "LinkedIn Post"…: any of them is a fair answer, so take the first.
          {
            firstPrefixMatch:
              ['city', 'country', 'region', 'desiredLocation'].includes(key) ||
              referralQuestion.test(normalize(question)),
          },
        ));
      if (done) filled++;
      else if (question) unanswered.push([field, question]);
      continue;
    }
    if (field.value) continue;

    if (!key) {
      // Not a profile field: try the applicant's saved screening answers.
      if (field.type === 'file') continue;
      const question = questionText(field);
      const answer = findAnswer(question);
      let done = false;
      if (answer !== undefined && String(answer).trim()) {
        const text = String(answer).trim();
        if (field instanceof HTMLSelectElement) {
          const options = [...field.options].filter((option) => option.value && !option.matches(':disabled'));
          const option = (
            pickChoice(options, text, (item) => [item.textContent, item.value]) ??
            (referralQuestion.test(normalize(question))
              ? options.find((item) => normalize(item.textContent).startsWith(normalize(text)))
              : undefined)
          )?.value;
          done = option !== undefined && setValue(field, option);
        } else if (field.type !== 'number' || /^-?\d+(\.\d+)?$/.test(text)) {
          done = setValue(field, text);
        }
      }
      if (done) filled++;
      else if (question) unanswered.push([field, question]);
      continue;
    }

    if (key === 'resume') {
      const resume = applicant.resume;
      if (!resume) continue;
      const accepts = field.accept
        .toLowerCase()
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean);
      if (
        accepts.length &&
        !accepts.some((item) =>
          item.startsWith('.') ? resume.name.toLowerCase().endsWith(item) : item === resume.type,
        )
      )
        continue;
      const transfer = new DataTransfer();
      transfer.items.add(
        new File([Uint8Array.from(atob(resume.base64), (char) => char.charCodeAt(0))], resume.name, {
          type: resume.type,
        }),
      );
      field.files = transfer.files;
      notify(field);
      attached = field.files?.length === 1;
      continue;
    }

    const fallback = { addressLine1: 'address1', addressLine2: 'address2' }[key];
    const saved =
      key === 'phone'
        ? phoneValue
        : key === 'phoneCountryCode'
          ? codeOption
          : details[key] || (fallback && !keys.has(fallback) ? details[fallback] : '');
    const values = Array.isArray(saved) ? saved : [saved];
    let value = values.filter(Boolean).join(', ');
    if (!value) continue;
    if (key === 'noticePeriod' && field.type === 'number') {
      value = value === 'Immediate joinee' ? '0' : value.match(/^\d+(?= days$)/)?.[0];
      if (!value) continue;
    }
    if (field instanceof HTMLSelectElement) {
      value = chooseOption(field, values, (text, choice) =>
        key === 'workMode'
          ? normalize(text).replaceAll(' ', '') === normalize(choice).replaceAll(' ', '')
          : same(text, choice),
      );
      if (value === undefined) continue;
    }
    if (setValue(field, value)) filled++;
  }

  // Highlight required questions that are still empty so the applicant can answer them.
  const isRequired = (field) =>
    field.required ||
    field.getAttribute('aria-required') === 'true' ||
    (field.type === 'radio' &&
      fields.some(([other]) => other.type === 'radio' && other.name === field.name && other.required));
  const isEmpty = (field) =>
    field.type === 'radio'
      ? !fields.some(([other]) => other.type === 'radio' && other.name === field.name && other.checked)
      : field.type === 'file'
        ? !field.files?.length
        : isCombobox(field)
          ? !comboboxValue(field)
          : !field.value;
  for (const [field, question] of unanswered) {
    field.setAttribute('data-alfred-question', question);
    const target =
      field.type === 'radio'
        ? (field.closest('fieldset, [role="radiogroup"]') ?? field)
        : isCombobox(field)
          ? comboboxControl(field)
          : field;
    target.style.setProperty('outline', '3px solid #d97706');
    target.style.setProperty('outline-offset', '2px');
  }
  const missingRequired = fields
    .filter(([field]) => fieldVisible(field) && isRequired(field) && isEmpty(field))
    .filter(
      ([field], index, list) =>
        field.type !== 'radio' ||
        list.findIndex(([other]) => other.type === 'radio' && other.name === field.name) === index,
    );

  const summary =
    'Filled ' +
    filled +
    (filled === 1 ? ' field' : ' fields') +
    (attached ? ' and attached your résumé.' : '.') +
    (learned.length ? ' Saved ' + learned.length + (learned.length === 1 ? ' new answer.' : ' new answers.') : '');
  const askMessage = (count) =>
    ' Answer the highlighted questions (' +
    count +
    ' required), ' +
    'then run Alfred again. Alfred will remember your answers.';

  const root = dialog ?? form;
  const navigation = [...root.querySelectorAll(buttonSelector)].filter(visible);
  const stepButton = navigation.find(isStepButton);
  const finalButton = navigation.find(isApplicationSubmit);

  if (missingRequired.length) {
    return result('needs-input', summary + askMessage(missingRequired.length), { learned });
  }

  // Multi-step application: move on to the next step and let the popup run Alfred again.
  if (stepButton && !finalButton) {
    if (stepButton.matches(':disabled, [aria-disabled="true"]')) {
      return result('needs-input', summary + ' Complete this step, then run Alfred again.', { learned });
    }
    const signature = () => {
      const current = dialog ? findDialogs()[0] : form;
      if (!current?.isConnected) return 'gone';
      return [...current.querySelectorAll('input, select, textarea, h1, h2, h3, legend, label')]
        .filter(visible)
        .map((node) => node.tagName + (node.name ?? '') + node.textContent.trim().slice(0, 60))
        .join('|');
    };
    const before = signature();
    const startUrl = location.href;
    await new Promise((resolve) => setTimeout(resolve, 300));
    stepButton.click();
    for (let attempt = 0; attempt < 50; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 200));
      if (location.href !== startUrl || signature() !== before) {
        return result('advanced', summary + ' Moved to the next step.', { learned });
      }
    }
    return result(
      'needs-input',
      summary +
        ' Chose ' +
        buttonLabel(stepButton) +
        ', but the application did not move on. Check the page for errors, then run Alfred again.',
      { learned },
    );
  }

  if (dialog || (stepButton && finalButton) || (finalButton && options.continuing)) {
    return result('review', summary + ' This is the final step. Review the application and submit it on the page.', {
      learned,
    });
  }
  if (!submit) return result('done', summary + ' Review the application before submitting.', { learned });

  // Give input-driven rendering and validation a chance to update.
  await new Promise((resolve) => setTimeout(resolve, 350));
  if (!form.isConnected || location.href !== expectedUrl)
    return result('error', summary + ' The application changed. Review the page.', { learned });
  if (submitted.has(form))
    return result('error', 'A submit attempt was already made. Check the page for its outcome.', { learned });

  const nativeForm = form.tagName === 'FORM';
  const submitters = (
    nativeForm
      ? controlsFor(form).filter((button) => button.type === 'submit')
      : [...form.querySelectorAll(buttonSelector)]
  ).filter(visible);
  const explicitSubmit = submitters.filter(isApplicationSubmit);
  const candidates = explicitSubmit.length ? explicitSubmit : nativeForm && keys.has('resume') ? submitters : [];
  if (candidates.length !== 1 || candidates[0].matches(':disabled, [aria-disabled="true"]')) {
    return result('done', summary + ' Review the page and use the employer’s submit button.', { learned });
  }

  const [button] = candidates;
  if (!explicitSubmit.length && !/^(submit|apply now|apply)$/.test(buttonLabel(button))) {
    return result('done', summary + ' This page may have another step. Continue on the application.', { learned });
  }
  const customRequired = [...form.querySelectorAll('[aria-required="true"]:not([required])')].some(
    (field) => visible(field) && !(isCombobox(field) ? comboboxValue(field) : field.value || field.checked),
  );
  const valid = nativeForm
    ? form.checkValidity()
    : controlsFor(form).every((field) => !field.willValidate || field.validity.valid);
  if (customRequired || !valid) {
    return result('needs-input', summary + ' Complete the remaining required fields on the page.', { learned });
  }
  const target = button.getAttribute('formtarget') || form.target;
  if (target && target.toLowerCase() !== '_self')
    return result('done', summary + ' Submit manually on the page.', { learned });
  submitted.add(form);
  button.click();
  return result('submitted', summary + ' Clicked submit. Check the employer’s confirmation.', { learned });

  // ---------------------------------------------------------------------------------------------
  // Workday
  // Every company's Workday portal has the same pages: the job posting, a choice of how to apply,
  // Sign In or Create Account, then steps such as My Information, My Experience, Application Questions,
  // Voluntary Disclosures and Self Identify, and finally Review. Each run handles the current page and
  // moves on; the popup runs Alfred again for the next page. Alfred never submits on Workday.
  async function runWorkday() {
    const auto = (id, root = document) => root.querySelector(`[data-automation-id="${id}"]`);
    const clean = (text) =>
      String(text ?? '')
        .replace(/\s+/g, ' ')
        .trim();
    const shown = (element) => Boolean(element) && visible(element);
    const questionOf = (text) =>
      clean(text)
        .replace(/\s*\*\s*$/, '')
        .replace(/\s*\(?required\)?\s*$/i, '')
        .trim();
    const learnedHere = [];
    let filledHere = 0;
    const done = (state, message) => result(state, message, { learned: learnedHere });
    const summary = () =>
      'Filled ' +
      filledHere +
      (filledHere === 1 ? ' field.' : ' fields.') +
      (learnedHere.length
        ? ' Saved ' + learnedHere.length + (learnedHere.length === 1 ? ' new answer.' : ' new answers.')
        : '');

    async function waitFor(find, tries = 25, ms = 200) {
      for (let attempt = 0; attempt < tries; attempt++) {
        const found = find();
        if (found) return found;
        await sleep(ms);
      }
      return undefined;
    }
    function press(element) {
      const Pointer = globalThis.PointerEvent ?? MouseEvent;
      element.scrollIntoView?.({ block: 'center' });
      element.dispatchEvent(new Pointer('pointerdown', { bubbles: true, cancelable: true }));
      element.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
      element.dispatchEvent(new Pointer('pointerup', { bubbles: true, cancelable: true }));
      element.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true }));
      element.click();
    }
    // Workday is a React app: type the way a person would, so it registers the value.
    function typeInto(input, value) {
      input.focus();
      input.select?.();
      const typed = document.execCommand('insertText', false, value);
      if (!typed || input.value !== value) setValue(input, value) || notify(input);
      input.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
      input.blur();
      return Boolean(input.value);
    }
    const escape = () =>
      (document.activeElement ?? document.body).dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true }),
      );
    const buttonNamed = (pattern, root = document) =>
      [...root.querySelectorAll('button, [role="button"]')]
        .filter(visible)
        .find((button) => pattern.test(clean(button.getAttribute('aria-label') || button.textContent)));

    const activeStep = () =>
      clean(auto('progressBarActiveStep')?.textContent).replace(/^current step \d+ of \d+\s*/i, '');
    const pageErrors = () =>
      [
        ...document.querySelectorAll(
          '[data-automation-id="errorMessage"], [data-automation-id="inputAlert"], [data-automation-id="errorBanner"]',
        ),
      ]
        .filter(visible)
        .map((element) => clean(element.textContent))
        .filter(Boolean);
    const signature = () =>
      location.href +
      '|' +
      activeStep() +
      '|' +
      [...document.querySelectorAll('input, button, textarea')].filter(visible).length;

    // 1. Review: the applicant reads it and submits.
    if (/\breview\b/i.test(activeStep())) {
      return done('review', 'This is the Review step. Check your application on Workday and submit it yourself.');
    }

    // 2. The job posting and the choice of how to apply.
    const applyChoice = auto('applyManually');
    const applyButton = auto('adventureButton') ?? auto('applyButton');
    if (shown(applyChoice) || (shown(applyButton) && !auto('applyFlowPage'))) {
      const before = signature();
      press(shown(applyChoice) ? applyChoice : applyButton);
      await waitFor(() => signature() !== before, 40);
      return done('advanced', shown(applyChoice) ? 'Chose Apply Manually.' : 'Opened the application.');
    }

    // 3. Sign In or Create Account. The applicant's password stays with Chrome's or Google's password manager:
    // Alfred opens the email form and fills the email, and the applicant picks the saved password.
    const passwordInput = () => [...document.querySelectorAll('input[type="password"]')].filter(visible);
    const emailButton = auto('SignInWithEmailButton');
    if (shown(auto('signInContent')) || shown(emailButton) || passwordInput().length) {
      if (!passwordInput().length && shown(emailButton)) {
        press(emailButton);
        await waitFor(() => passwordInput().length, 25);
      }
      const email = [
        ...document.querySelectorAll(
          'input[data-automation-id="email"], input[type="email"], input[autocomplete="email"], input[autocomplete="username"]',
        ),
      ].find(visible);
      if (email && !email.value && details.email) typeInto(email, details.email);
      const [password] = passwordInput();
      password?.focus();
      if (passwordInput().length > 1) {
        return done(
          'needs-login',
          "Create your account for this company's Workday. Alfred filled your email. " +
            'In the password box, choose Chrome\'s "Suggest strong password" so Google Password Manager saves it, ' +
            'accept the agreement if asked, choose Create Account, then run Alfred again.',
        );
      }
      return done(
        'needs-login',
        'Sign in to Workday: Alfred filled your email. Pick your saved password from Chrome, ' +
          'choose Sign In, then run Alfred again. No account here yet? Choose Create Account and run Alfred.',
      );
    }

    if (!auto('applyFlowPage') && !auto('progressBar')) {
      return done('error', 'Open the job posting on Workday, then run Alfred again.');
    }

    // 4. An application step.
    const root = auto('applyFlowPage') ?? document.body;
    const labelText = (element) => questionOf(textWithoutControls(element));
    const isSearch = (input) =>
      input.matches('[data-automation-id="searchBox"]') ||
      Boolean(input.closest('[data-automation-id="multiselectInputContainer"], [data-uxi-widget-type="multiselect"]'));
    // Each question sits in a container with its label and its control.
    function boxesIn(scope) {
      let found = [...scope.querySelectorAll('[data-automation-id^="formField"]')].filter(visible);
      found = found.filter((box) => !found.some((other) => other !== box && box.contains(other)));
      if (found.length) return found;
      return [...scope.querySelectorAll('label, legend')]
        .filter(visible)
        .map((label) => {
          let box = label.parentElement;
          while (box && box !== scope && !box.querySelector('input, textarea, button[aria-haspopup="listbox"]'))
            box = box.parentElement;
          return box;
        })
        .filter((box, index, list) => box && box !== scope && list.indexOf(box) === index);
    }
    const questionIn = (box) => {
      const label = box.querySelector('legend, label');
      return label ? labelText(label) : questionOf(box.getAttribute('aria-label'));
    };
    const requiredIn = (box) =>
      /\*/.test(box.querySelector('legend, label')?.textContent ?? '') ||
      Boolean(box.querySelector('[aria-required="true"], [required]'));
    const chosenIn = (box) =>
      [...box.querySelectorAll('[data-automation-id="selectedItem"], [data-automation-id="promptSelectionLabel"]')]
        .map((element) => clean(element.textContent))
        .filter(Boolean);
    const listButtonIn = (box) => box.querySelector('button[aria-haspopup="listbox"]');
    const emptyButton = (button) => !clean(button.textContent) || /^select( one)?$/i.test(clean(button.textContent));
    const radioLabel = (radio) =>
      clean(
        [...(radio.labels ?? [])].map(textWithoutControls).join(' ') || radio.getAttribute('aria-label') || radio.value,
      );
    const kindOf = (box) =>
      box.querySelector('[data-automation-id^="dateSection"], input[role="spinbutton"]')
        ? 'date'
        : box.querySelector('input[type="radio"]')
          ? 'radio'
          : box.querySelector('input[type="file"]')
            ? 'file'
            : box.querySelector('input[type="checkbox"]') && !box.querySelector('input[type="text"], textarea')
              ? 'checkbox'
              : box.querySelector(
                    '[data-automation-id="multiselectInputContainer"], [data-automation-id="searchBox"], [data-uxi-widget-type="multiselect"]',
                  )
                ? 'search'
                : listButtonIn(box)
                  ? 'list'
                  : box.querySelector(
                        'textarea, input[type="text"], input[type="email"], input[type="tel"], input:not([type])',
                      )
                    ? 'text'
                    : '';
    function answerIn(box) {
      const kind = kindOf(box);
      if (kind === 'radio') {
        const checked = [...box.querySelectorAll('input[type="radio"]')].find((radio) => radio.checked);
        return checked ? radioLabel(checked) : '';
      }
      if (kind === 'checkbox')
        return [...box.querySelectorAll('input[type="checkbox"]')]
          .filter((box) => box.checked)
          .map(radioLabel)
          .join(', ');
      if (kind === 'search') return chosenIn(box)[0] ?? '';
      if (kind === 'list') return emptyButton(listButtonIn(box)) ? '' : clean(listButtonIn(box).textContent);
      if (kind === 'text') return (box.querySelector('textarea, input:not([type="hidden"])')?.value ?? '').trim();
      if (kind === 'date')
        return [...box.querySelectorAll('input')]
          .map((input) => input.value.trim())
          .filter((value) => /\d/.test(value))
          .join('/');
      return '';
    }

    // Learn the answers the applicant gave to questions Alfred highlighted on an earlier run.
    for (const box of root.querySelectorAll('[data-alfred-question]')) {
      const answer = answerIn(box);
      if (!answer) continue;
      const question = box.getAttribute('data-alfred-question');
      if (!learnedHere.some((entry) => entry.question === question)) learnedHere.push({ question, answer });
      box.removeAttribute('data-alfred-question');
      box.style.removeProperty('outline');
      box.style.removeProperty('outline-offset');
    }
    for (const entry of learnedHere) savedAnswers.push(entry);

    async function chooseFromList(button, answer, loose) {
      press(button);
      const items = await waitFor(() => {
        const list = [...document.querySelectorAll('[role="listbox"]')].filter(visible).at(-1);
        const found = list
          ? [...list.querySelectorAll('[role="option"]')]
              .filter(visible)
              .filter((option) => !/^select( one)?$/i.test(clean(option.textContent)))
          : [];
        return found.length ? found : undefined;
      }, 15);
      if (!items) return false;
      const choice =
        pickChoice(items, answer, (option) => [clean(option.textContent)]) ??
        (loose ? items.find((option) => normalize(option.textContent).startsWith(normalize(answer))) : undefined);
      if (!choice) {
        escape();
        return false;
      }
      press(choice);
      await sleep(300);
      return !emptyButton(button);
    }
    async function chooseFromSearch(box, answer, loose) {
      const input = box.querySelector('input[data-automation-id="searchBox"], input[type="text"], input:not([type])');
      if (!input) return false;
      const before = chosenIn(box).length;
      press(input);
      input.focus();
      if (!document.execCommand('insertText', false, answer)) setValue(input, answer) || notify(input);
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, bubbles: true }));
      // A choice can be a category ("Job Board") that opens its own list ("LinkedIn").
      for (let depth = 0; depth < 3; depth++) {
        const items = await waitFor(() => {
          const found = [
            ...document.querySelectorAll(
              '[data-automation-id="promptOption"], [data-automation-id="promptLeafNode"], [role="option"]',
            ),
          ]
            .filter(visible)
            .filter(
              (option) =>
                clean(option.textContent) && !/^(no items|searching|loading)/i.test(clean(option.textContent)),
            );
          return found.length ? found : undefined;
        }, 20);
        if (!items) break;
        const choice =
          pickChoice(items, answer, (option) => [clean(option.textContent)]) ??
          (loose
            ? (items.find((option) => normalize(option.textContent).startsWith(normalize(answer))) ??
              (items.length === 1 ? items[0] : undefined))
            : undefined);
        if (!choice) break;
        press(choice);
        await sleep(400);
        if (chosenIn(box).length > before) break;
      }
      escape();
      return chosenIn(box).length > before;
    }
    async function chooseRadio(box, answer) {
      const radios = [...box.querySelectorAll('input[type="radio"]')];
      const choice = pickChoice(radios, answer, (radio) => [radioLabel(radio)]);
      if (!choice) return false;
      press(choice.labels?.[0] ?? choice);
      if (!choice.checked) press(choice);
      return choice.checked;
    }
    function fillDate(box, value) {
      const [year, month, day] = String(value).split('-');
      let any = false;
      for (const [part, number, width] of [
        ['Month', month, 2],
        ['Day', day, 2],
        ['Year', year, 4],
      ]) {
        const input =
          box.querySelector(
            `[data-automation-id^="dateSection${part}"] input, input[data-automation-id^="dateSection${part}"]`,
          ) ?? box.querySelector(`input[aria-label*="${part}" i]`);
        if (!input || !number || (input.value && /\d/.test(input.value))) continue;
        any = typeInto(input, String(Number(number)).padStart(width, '0')) || any;
      }
      return any;
    }
    function attachResume(box) {
      const resume = applicant.resume;
      const input = box.querySelector('input[type="file"]');
      if (
        !resume ||
        !input ||
        box.querySelector('[data-automation-id="file-upload-item"], [data-automation-id="fileName"]')
      )
        return false;
      const transfer = new DataTransfer();
      transfer.items.add(
        new File([Uint8Array.from(atob(resume.base64), (char) => char.charCodeAt(0))], resume.name, {
          type: resume.type,
        }),
      );
      input.files = transfer.files;
      notify(input);
      return true;
    }

    // Answers from the profile, by question. Workday's own labels come first.
    const phoneDigits = String(details.phone ?? '').replace(/[^\d+]/g, '');
    let phoneCode = '';
    function nationalPhone() {
      if (!phoneDigits.startsWith('+')) return phoneDigits;
      const digits = phoneDigits.slice(1);
      if (phoneCode && digits.startsWith(phoneCode)) return digits.slice(phoneCode.length);
      const guess = [1, 2, 3].find((length) => digits.length - length === 10);
      return guess ? digits.slice(guess) : digits;
    }
    const today = new Date();
    const todayValue = [today.getFullYear(), today.getMonth() + 1, today.getDate()].join('-');
    function profileAnswer(question) {
      const text = normalize(question);
      const named = {
        'given name s': details.firstName,
        'given names': details.firstName,
        'first name': details.firstName,
        'family name': details.lastName,
        'last name': details.lastName,
        name: details.fullName,
        'address line 1': details.addressLine1 || details.address1,
        'address line 2': details.addressLine2 || details.address2,
        city: details.city,
        state: details.region,
        province: details.region,
        'state province': details.region,
        region: details.region,
        'postal code': details.postalCode,
        'zip code': details.postalCode,
        postcode: details.postalCode,
        country: details.country,
        'country territory': details.country,
        'country region': details.country,
        'phone device type': 'Mobile',
        'country phone code': details.country,
        'phone number': nationalPhone(),
        email: details.email,
        'email address': details.email,
        date: todayValue,
      };
      if (Object.hasOwn(named, text)) return named[text];
      const key =
        fieldKeys.get(text) ??
        fieldKeys.get(text.replaceAll(' ', '')) ??
        (intents.some(([pattern]) => pattern.test(text))
          ? undefined
          : labelPatterns.find(([, pattern]) => pattern.test(text))?.[0]);
      if (key === 'phone') return nationalPhone();
      if (key && key !== 'resume') {
        const value = details[key];
        return Array.isArray(value) ? value[0] : value;
      }
      return findAnswer(question);
    }

    // Fill one container. Returns true when it holds an answer afterwards.
    async function fillBox(box, answerFor) {
      const kind = kindOf(box);
      if (!kind) return true;
      if (kind === 'file')
        return (
          attachResume(box) ||
          Boolean(box.querySelector('[data-automation-id="file-upload-item"], [data-automation-id="fileName"]')) ||
          !applicant.resume
        );
      if (answerIn(box)) {
        if (normalize(questionIn(box)) === 'country phone code')
          phoneCode = answerIn(box).match(/\+(\d{1,3})/)?.[1] ?? phoneCode;
        return true;
      }
      const question = questionIn(box);
      let answer = answerFor(question, box);
      if (kind === 'checkbox') {
        const boxes = [...box.querySelectorAll('input[type="checkbox"]')];
        // A single checkbox is a statement ("I currently work here"); an agreement is left to the applicant.
        if (boxes.length === 1) {
          if (answer === true && !boxes[0].checked) press(boxes[0]);
          return boxes[0].checked || !requiredIn(box);
        }
        // Self Identify lists disability answers as checkboxes.
        if (answer === undefined && boxes.some((item) => /disabilit/i.test(radioLabel(item))))
          answer = disclosure(details.disability);
        const choice =
          answer === undefined ? undefined : pickChoice(boxes, String(answer), (item) => [radioLabel(item)]);
        if (!choice) return false;
        press(choice);
        filledHere++;
        return true;
      }
      if (answer === undefined || answer === null || answer === false || !String(answer).trim()) return false;
      answer = String(answer).trim();
      const loose =
        referralQuestion.test(normalize(question)) ||
        /\b(country|state|province|degree|field of study|school)\b/i.test(question);
      let ok = false;
      if (kind === 'date') ok = fillDate(box, answer);
      else if (kind === 'radio') ok = await chooseRadio(box, answer);
      else if (kind === 'search') {
        ok = await chooseFromSearch(box, answer, loose);
        if (ok && normalize(question) === 'country phone code')
          phoneCode = chosenIn(box)[0]?.match(/\+(\d{1,3})/)?.[1] ?? '';
      } else if (kind === 'list') ok = await chooseFromList(listButtonIn(box), answer, loose);
      else {
        const input = box.querySelector(
          'textarea, input[type="text"], input[type="email"], input[type="tel"], input:not([type])',
        );
        ok = Boolean(input) && !isSearch(input) && typeInto(input, answer);
      }
      if (ok) filledHere++;
      return ok;
    }

    const handled = new Set();
    const unanswered = [];
    async function fillAll(boxes, answerFor) {
      for (const box of boxes) {
        if (handled.has(box) || !box.isConnected || !visible(box)) continue;
        handled.add(box);
        const ok = await fillBox(box, answerFor);
        if (!ok && requiredIn(box) && questionIn(box)) unanswered.push(box);
      }
    }

    // Repeating sections on My Experience: "Work Experience 1", "Education 2", "Website 1".
    const months = (value) => String(value ?? '').match(/^\d{4}(-\d{2})?/)?.[0] ?? '';
    async function fillEntries(title, entries, answerFor) {
      if (!entries.length) return;
      const titlePattern = new RegExp(`^${title}s?$`, 'i');
      const numbered = new RegExp(`^${title}s? \\d+$`, 'i');
      const headings = () =>
        [...root.querySelectorAll('h2, h3, h4, h5, [role="heading"], legend')]
          .filter(visible)
          .filter((heading) => numbered.test(clean(heading.textContent)));
      const section = [...root.querySelectorAll('h2, h3, h4, [role="heading"]')]
        .filter(visible)
        .find((heading) => titlePattern.test(clean(heading.textContent)));
      if (!section && !headings().length) return;
      // An entry's area grows from its heading until it would take in any other heading on the page.
      const panelOf = (heading) => {
        const allHeadings = [...root.querySelectorAll('h1, h2, h3, h4, h5, h6, [role="heading"]')];
        let panel = heading;
        while (
          panel.parentElement &&
          panel.parentElement !== root &&
          !allHeadings.some((other) => !panel.contains(other) && panel.parentElement.contains(other))
        )
          panel = panel.parentElement;
        return panel;
      };
      for (let index = 0; index < entries.length; index++) {
        if (headings().length <= index) {
          const addPattern = new RegExp(`^add( another)?( ${title}s?)?$`, 'i');
          let scope = section ?? headings().at(-1);
          let add;
          for (let depth = 0; scope && depth < 6 && !add; depth++, scope = scope.parentElement) {
            add = [...scope.querySelectorAll('button')]
              .filter(visible)
              .find(
                (button) =>
                  new RegExp(`\\badd\\b.*\\b${title}`, 'i').test(button.getAttribute('aria-label') ?? '') ||
                  addPattern.test(clean(button.textContent)),
              );
          }
          if (!add) break;
          press(add);
          if (!(await waitFor(() => headings().length > index, 20))) break;
        }
        await fillAll(boxesIn(panelOf(headings()[index])), (question) => answerFor(entries[index], question));
      }
    }
    const work = [
      {
        title: details.title,
        employer: details.employer,
        startMonth: details.jobStartMonth,
        endMonth: details.jobEndMonth,
        current: details.currentJob === true,
        description: details.jobDescription,
      },
      ...(applicant.workHistory ?? []),
    ].filter((entry) => entry.title || entry.employer);
    const education = [
      {
        educationDegree: details.educationDegree,
        educationSchool: details.educationSchool,
        educationArea: details.educationArea,
        educationStartDate: details.educationStartDate,
        educationEndDate: details.educationEndDate,
      },
      ...(applicant.educationHistory ?? []),
    ].filter((entry) => entry.educationSchool || entry.educationDegree);
    await fillEntries('Work Experience', work, (entry, question) => {
      const text = normalize(question);
      if (/^job title$|^title$/.test(text)) return entry.title;
      if (/^company$|^employer$/.test(text)) return entry.employer;
      if (/currently work here/.test(text)) return entry.current === true;
      if (/^from$|^start date$/.test(text)) return months(entry.startMonth);
      if (/^to$|^end date$/.test(text)) return entry.current ? undefined : months(entry.endMonth);
      if (/role description|^description$/.test(text)) return entry.description;
      return undefined;
    });
    await fillEntries('Education', education, (entry, question) => {
      const text = normalize(question);
      if (/school|university|college|institution/.test(text)) return entry.educationSchool;
      if (/^degree/.test(text)) return entry.educationDegree;
      if (/field of study|major|discipline/.test(text)) return entry.educationArea;
      if (/^from$|start/.test(text)) return months(entry.educationStartDate);
      if (/^to$|end|actual or expected/.test(text)) return months(entry.educationEndDate);
      return undefined;
    });
    await fillEntries(
      'Website',
      [details.portfolio, details.github, details.leetcode].filter(Boolean),
      (url, question) => (/url|website|link/i.test(question) ? url : undefined),
    );

    // Everything else on the page, twice: choosing a country can reveal more address questions.
    for (let pass = 0; pass < 2; pass++) await fillAll(boxesIn(root), profileAnswer);

    for (const box of unanswered) {
      if (answerIn(box)) continue;
      box.setAttribute('data-alfred-question', questionIn(box));
      box.style.setProperty('outline', '3px solid #d97706');
      box.style.setProperty('outline-offset', '2px');
    }
    const missing = unanswered.filter((box) => !answerIn(box) && kindOf(box) !== 'file');
    if (missing.length) {
      return done(
        'needs-input',
        summary() +
          ' Answer the highlighted questions (' +
          missing.length +
          ' required), then run Alfred again. Alfred will remember your answers.',
      );
    }

    // Save and continue to the next step.
    const next =
      auto('pageFooterNextButton') ??
      auto('bottom-navigation-next-button') ??
      buttonNamed(/^(save and continue|next|continue)$/i);
    if (!shown(next)) return done('needs-input', summary() + ' Continue on the page, then run Alfred again.');
    const step = activeStep();
    const before = signature();
    await sleep(300);
    press(next);
    const outcome = await waitFor(
      () => (activeStep() !== step ? 'next' : pageErrors().length ? 'error' : undefined),
      50,
    );
    if (outcome === 'next') return done('advanced', summary() + ' Moved to ' + (activeStep() || 'the next step') + '.');
    if (outcome === 'error') {
      return done(
        'needs-input',
        summary() +
          ' Workday flagged: ' +
          pageErrors().slice(0, 2).join(' ') +
          ' Fix it on the page, then run Alfred again.',
      );
    }
    return done(
      'needs-input',
      summary() +
        (signature() !== before
          ? ' Check the page, then run Alfred again.'
          : ' Chose Save and Continue, but Workday did not move on. Check the page, then run Alfred again.'),
    );
  }
}
