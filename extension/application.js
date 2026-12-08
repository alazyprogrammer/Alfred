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
  if (location.href !== expectedUrl) return result('error', 'The page changed. Reopen Alfred on the application.');

  const normalize = (value) => String(value ?? '')
    .replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ').trim();

  const aliases = {
    firstName: 'given name|first name|firstname|fname',
    lastName: 'family name|last name|lastname|surname|lname',
    fullName: 'name|full name|your name|candidate name|applicant name|legal name',
    email: 'email|email address|e mail|e mail address',
    phone: 'tel|tel national|phone|telephone|phone number|mobile number|mobile phone number|mobile',
    phoneCountryCode: 'tel country code|phone country code|mobile country code|telephone country code|dialing code|dialling code',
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
    leetcode: 'leetcode|leet code|leetcode url|leet code url|leetcode profile|leetcode profile url|leet code profile url',
    desiredLocation: 'preferred location|preferred work location|desired location',
    workMode: 'work arrangement|work preference|preferred work arrangement',
    employment: 'employment type|preferred employment type',
    salary: 'salary expectation|salary expectations|expected salary|desired salary',
    noticePeriod: 'notice period|current notice period|notice period in days|notice period days',
    resume: 'resume|r sum|cv|resume cv|r sum cv|attach resume|upload resume|upload your resume',
  };
  const types = {
    text: true, email: true, tel: true, url: true, search: true, radio: true,
    number: true, date: true, file: true, 'select-one': true, textarea: true,
  };
  // Keys also match without spaces, because "LinkedIn" normalizes to "linked in".
  const fieldKeys = new Map(Object.entries(aliases).flatMap(([key, names]) =>
    names.split('|').flatMap((name) => [[name, key], [name.replaceAll(' ', ''), key]])));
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
    const names = [...labels, field.getAttribute('aria-label'), ...textOfIds(field.getAttribute('aria-labelledby')),
      field.autocomplete?.split(/\s+/).at(-1), field.name, field.id, field.placeholder];
    const key = names.map(normalize)
      .map((name) => fieldKeys.get(name) ?? fieldKeys.get(name.replaceAll(' ', ''))).find(Boolean);
    if (field.type === 'file') return key === 'resume' ? key : undefined;
    return key === 'resume' ? undefined : key ?? { tel: 'phone', email: 'email' }[field.type];
  }

  // The question a field asks, used to look up saved screening answers.
  function questionText(field) {
    const group = field.type === 'radio'
      ? field.closest('fieldset, [role="radiogroup"]') : null;
    const parts = group
      ? [group.querySelector('legend')?.textContent, group.getAttribute('aria-label'),
        ...textOfIds(group.getAttribute('aria-labelledby'))]
      : [...[...(field.labels ?? [])].map(textWithoutControls), field.getAttribute('aria-label'),
        ...textOfIds(field.getAttribute('aria-labelledby'))];
    const text = parts.map((part) => String(part ?? '').replace(/\s+/g, ' ').trim()).find(Boolean);
    return text?.replace(/\s*\*\s*$/, '').replace(/\s*\(?required\)?\s*$/i, '').trim() ?? '';
  }
  const stopWords = new Set(('a an and are as at be by can do does for from have has how i if in is it many '
    + 'much of on or please our the this to what when which with would you your').split(' '));
  const tokens = (text) => new Set(normalize(text).split(' ').filter((word) => word && !stopWords.has(word)));
  const savedAnswers = (options.answers ?? []).filter((entry) => entry?.question && entry.answer !== undefined);
  function findAnswer(question) {
    const wanted = normalize(question);
    if (!wanted) return undefined;
    const exact = savedAnswers.find((entry) => normalize(entry.question) === wanted);
    if (exact) return exact.answer;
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
  const buttonLabel = (button) => normalize(button.getAttribute('aria-label')
    || button.textContent.trim() || button.value);
  const isApplicationSubmit = (button) =>
    /^(submit (job )?application|send (my )?application|apply for this (job|position|role))$/
      .test(buttonLabel(button));
  const isStepButton = (button) =>
    /^(next|continue|review|review application|continue to next step|save and continue|save continue)$/
      .test(buttonLabel(button));
  const fieldVisible = (field) => visible(field) || [...(field.labels ?? [])].some(visible);
  // Custom dropdown widgets (React-select and similar) render a hidden input that only carries
  // the "required" flag. It is not a question, so skip it.
  const isHelperInput = (field) => field.getAttribute('aria-hidden') === 'true'
    || field.tabIndex === -1 && !field.labels?.length && !field.getAttribute('aria-label') && !field.id;
  function inspectForm(form) {
    const fields = controlsFor(form)
      .filter((field) => !field.matches(':disabled') && !field.readOnly && Object.hasOwn(types, field.type)
        && !isHelperInput(field))
      .map((field) => [field, fieldKey(field)])
      .filter(([field, key]) => visible(field)
        || (key === 'resume' || field.type === 'radio') && [...(field.labels ?? [])].some(visible));
    const keys = new Set(fields.map(([, key]) => key));
    const hasName = keys.has('fullName') || keys.has('firstName') && keys.has('lastName');
    return { form, fields, keys, matches: keys.has('email') && (keys.has('resume') || hasName) };
  }

  function findDialogs() {
    const nodes = document.evaluate(
      '//dialog[@open] | //*[@role="dialog" and @aria-modal="true"]',
      document, null, XPathResult.ORDERED_NODE_SNAPSHOT_TYPE, null);
    return Array.from({ length: nodes.snapshotLength }, (_, index) => nodes.snapshotItem(index)).filter(visible);
  }
  const dialogs = findDialogs();
  const dialog = dialogs.length === 1 ? dialogs[0] : null;
  if (dialogs.length) {
    const title = dialog?.getAttribute('aria-label')
      || document.getElementById(dialog?.getAttribute('aria-labelledby'))?.textContent
      || dialog?.querySelector('h1, h2, h3, [role="heading"]')?.textContent || '';
    const actions = dialog ? [...dialog.querySelectorAll(buttonSelector)].filter(visible) : [];
    if (!actions.some(isApplicationSubmit)
      && !(/\b(apply|application)\b/i.test(title) && actions.some(isStepButton))) {
      return result('error', 'The active dialog could not be identified as a job application.');
    }
  }
  const matchingForms = dialog ? [inspectForm(dialog)] : [...document.forms].map(inspectForm).filter(({ matches }) => matches);
  // Some job boards render a form as ordinary HTML around a final application button.
  for (const button of dialog ? [] : document.querySelectorAll(buttonSelector)) {
    if (!visible(button) || !isApplicationSubmit(button) || button.form || button.closest('form')) continue;
    for (let parent = button.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
      // Crossing another form or application button makes ownership ambiguous.
      if (parent.querySelector('form')
        || [...parent.querySelectorAll(buttonSelector)].filter(visible).filter(isApplicationSubmit).length > 1) break;
      const candidate = inspectForm(parent);
      if (!candidate.matches) continue;
      matchingForms.push(candidate);
      break;
    }
  }
  // Later steps of a multi-step application often lack the contact fields that identify step one.
  if (!matchingForms.length && options.continuing) {
    const navigation = [...document.querySelectorAll(buttonSelector)].filter(visible)
      .filter((button) => isStepButton(button) || isApplicationSubmit(button));
    const owners = new Set(navigation.map((button) => button.form ?? button.closest('form')).filter(Boolean));
    if (owners.size === 1) matchingForms.push(inspectForm([...owners][0]));
  }

  if (matchingForms.length !== 1) {
    return result('error', matchingForms.length ? 'More than one possible application form was found.' :
      'No supported application form was found. Try again once the application fields are visible.');
  }
  const { form, fields, keys } = matchingForms[0];
  const submitted = globalThis.alfredSubmitAttempts ??= new WeakSet();
  if (submit && submitted.has(form)) return result('error', 'A submit attempt was already made. Check the page for its outcome.');

  // Learn the answers the applicant typed into questions Alfred highlighted on an earlier run.
  const learned = [];
  for (const [field] of fields) {
    if (!field.hasAttribute('data-alfred-question')) continue;
    const question = field.getAttribute('data-alfred-question');
    const answer = field.type === 'radio'
      ? (() => {
        const checked = fields.map(([other]) => other)
          .find((other) => other.type === 'radio' && other.name === field.name && other.checked);
        return checked ? [...(checked.labels ?? [])].map(textWithoutControls).join(' ').trim() || checked.value : '';
      })()
      : isCombobox(field) ? comboboxValue(field)
        : field instanceof HTMLSelectElement
          ? (field.value ? field.selectedOptions?.[0]?.textContent.trim() ?? '' : '') : field.value.trim();
    if (!answer || field.type === 'file') continue;
    if (!learned.some((entry) => entry.question === question)) learned.push({ question, answer });
    field.removeAttribute('data-alfred-question');
    const marked = field.type === 'radio' ? field.closest('fieldset, [role="radiogroup"]') ?? field
      : isCombobox(field) ? comboboxControl(field) : field;
    marked.style.removeProperty('outline');
    marked.style.removeProperty('outline-offset');
  }

  let filled = 0;
  let attached = false;
  const countryCode = (option) => option?.textContent.match(/\+(\d{1,3})\b/)?.[1]
    ?? option?.value.match(/^\+?(\d{1,3})$/)?.[1];
  const phoneField = fields.find(([, key]) => key === 'phone')?.[0];
  const codeField = fields.find(([, key]) => key === 'phoneCountryCode')?.[0];
  const savedPhone = details.phone ?? '';
  const internationalPhone = savedPhone.startsWith('+') ? savedPhone.replace(/\D/g, '') : '';
  let phoneValue = savedPhone;
  let codeOption;
  if (codeField && internationalPhone) {
    const available = [...(codeField.options ?? [])].filter((option) =>
      option.value && !option.matches(':disabled') && internationalPhone.startsWith(countryCode(option) ?? '+'));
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
    const options = [...select.options].filter((option) => option.value && !option.matches(':disabled')
      && [option.value, option.textContent].some((text) => values.some((choice) => matches(text, choice))));
    return options.length === 1 ? options[0].value : undefined;
  }
  const same = (text, choice) => normalize(text) === normalize(choice);
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  // Custom dropdowns: an <input role="combobox"> that shows the chosen option as text beside it.
  function isCombobox(field) { return field.getAttribute("role") === "combobox" && !(field instanceof HTMLSelectElement); }
  function comboboxControl(field) {
    let control = field.parentElement;
    for (let depth = 0; control && depth < 4; depth++, control = control.parentElement) {
      if (/control/i.test(control.className) || control.parentElement?.querySelector('label') === field.labels?.[0]) break;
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
    const list = document.getElementById(field.getAttribute('aria-controls') ?? '')
      ?? comboboxControl(field).parentElement?.querySelector('[role="listbox"]');
    if (!list) return [];
    return [...list.querySelectorAll('[role="option"]')].filter(visible)
      .filter((option) => option.getAttribute('aria-disabled') !== 'true');
  }
  // Open the dropdown, type the answer to filter it, and click the single matching option.
  async function chooseComboboxOption(field, answer, { firstPrefixMatch = false } = {}) {
    // Some sites (Greenhouse) open the menu on mouseup and keyup, not on mousedown or input.
    field.focus();
    field.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
    field.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0 }));
    setValue(field, answer) || notify(field);
    field.dispatchEvent(new KeyboardEvent('keyup', { key: answer.slice(-1), bubbles: true }));
    let options = [];
    for (let attempt = 0; attempt < 20; attempt++) {
      await sleep(150);
      options = comboboxOptions(field);
      if (options.length && !options.every((option) => /loading|searching/i.test(option.textContent))) break;
    }
    const exact = options.filter((option) => same(option.textContent, answer));
    const prefix = options.filter((option) => normalize(option.textContent).startsWith(normalize(answer)));
    const choice = exact.length === 1 ? exact[0]
      : prefix.length === 1 || (firstPrefixMatch && prefix.length) ? prefix[0] : undefined;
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

  // Apply the country code first because changing it can affect the phone input.
  const orderedFields = codeField ? [[codeField, 'phoneCountryCode'], ...fields.filter(([field]) => field !== codeField)] : fields;
  const answeredGroups = new Set();
  const unanswered = [];
  for (const [field, key] of orderedFields) {
    if (!form.isConnected || location.href !== expectedUrl) return result('error', 'The application changed. Review the page.', { learned });
    if (!field.isConnected) continue;

    if (field.type === 'radio') {
      if (answeredGroups.has(field.name)) continue;
      answeredGroups.add(field.name);
      const group = fields.map(([other]) => other).filter((other) => other.type === 'radio' && other.name === field.name);
      if (group.some((radio) => radio.checked)) continue;
      const question = questionText(field);
      const answer = findAnswer(question);
      const choice = answer === undefined ? undefined : group.filter((radio) =>
        [...[...(radio.labels ?? [])].map(textWithoutControls), radio.value].some((text) => same(text, answer)));
      if (choice?.length === 1) {
        choice[0].click();
        if (!choice[0].checked) choice[0].checked = true;
        notify(choice[0]);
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
      const done = answer && await chooseComboboxOption(field, answer,
        { firstPrefixMatch: ['city', 'country', 'region', 'desiredLocation'].includes(key) });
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
          const option = chooseOption(field, [text], same)
            ?? chooseOption(field, [text], (option, choice) => normalize(option).startsWith(normalize(choice)));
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
      const accepts = field.accept.toLowerCase().split(',').map((item) => item.trim()).filter(Boolean);
      if (accepts.length && !accepts.some((item) => item.startsWith('.')
        ? resume.name.toLowerCase().endsWith(item) : item === resume.type)) continue;
      const transfer = new DataTransfer();
      transfer.items.add(new File([Uint8Array.from(atob(resume.base64), (char) => char.charCodeAt(0))],
        resume.name, { type: resume.type }));
      field.files = transfer.files;
      notify(field);
      attached = field.files?.length === 1;
      continue;
    }

    const fallback = { addressLine1: 'address1', addressLine2: 'address2' }[key];
    const saved = key === 'phone' ? phoneValue : key === 'phoneCountryCode' ? codeOption
      : details[key] || (fallback && !keys.has(fallback) ? details[fallback] : '');
    const values = Array.isArray(saved) ? saved : [saved];
    let value = values.filter(Boolean).join(', ');
    if (!value) continue;
    if (key === 'noticePeriod' && field.type === 'number') {
      value = value === 'Immediate joinee' ? '0' : value.match(/^\d+(?= days$)/)?.[0];
      if (!value) continue;
    }
    if (field instanceof HTMLSelectElement) {
      value = chooseOption(field, values, (text, choice) => key === 'workMode'
        ? normalize(text).replaceAll(' ', '') === normalize(choice).replaceAll(' ', '')
        : same(text, choice));
      if (value === undefined) continue;
    }
    if (setValue(field, value)) filled++;
  }

  // Highlight required questions that are still empty so the applicant can answer them.
  const isRequired = (field) => field.required || field.getAttribute('aria-required') === 'true'
    || field.type === 'radio' && fields.some(([other]) => other.type === 'radio' && other.name === field.name && other.required);
  const isEmpty = (field) => field.type === 'radio'
    ? !fields.some(([other]) => other.type === 'radio' && other.name === field.name && other.checked)
    : field.type === 'file' ? !field.files?.length : isCombobox(field) ? !comboboxValue(field) : !field.value;
  for (const [field, question] of unanswered) {
    field.setAttribute('data-alfred-question', question);
    const target = field.type === 'radio' ? field.closest('fieldset, [role="radiogroup"]') ?? field
      : isCombobox(field) ? comboboxControl(field) : field;
    target.style.setProperty('outline', '3px solid #d97706');
    target.style.setProperty('outline-offset', '2px');
  }
  const missingRequired = fields.filter(([field]) => fieldVisible(field) && isRequired(field) && isEmpty(field))
    .filter(([field], index, list) => field.type !== 'radio'
      || list.findIndex(([other]) => other.type === 'radio' && other.name === field.name) === index);

  const summary = 'Filled ' + filled + (filled === 1 ? ' field' : ' fields') +
    (attached ? ' and attached your résumé.' : '.') +
    (learned.length ? ' Saved ' + learned.length + (learned.length === 1 ? ' new answer.' : ' new answers.') : '');
  const askMessage = (count) => ' Answer the highlighted questions (' + count + ' required), '
    + 'then run Alfred again. Alfred will remember your answers.';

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
        .filter(visible).map((node) => node.tagName + (node.name ?? '') + node.textContent.trim().slice(0, 60)).join('|');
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
    return result('needs-input', summary + ' Chose ' + buttonLabel(stepButton)
      + ', but the application did not move on. Check the page for errors, then run Alfred again.', { learned });
  }

  if (dialog || (stepButton && finalButton) || (finalButton && options.continuing)) {
    return result('review', summary + ' This is the final step. Review the application and submit it on the page.', { learned });
  }
  if (!submit) return result('done', summary + ' Review the application before submitting.', { learned });

  // Give input-driven rendering and validation a chance to update.
  await new Promise((resolve) => setTimeout(resolve, 350));
  if (!form.isConnected || location.href !== expectedUrl) return result('error', summary + ' The application changed. Review the page.', { learned });
  if (submitted.has(form)) return result('error', 'A submit attempt was already made. Check the page for its outcome.', { learned });

  const nativeForm = form.tagName === 'FORM';
  const submitters = (nativeForm ? controlsFor(form).filter((button) => button.type === 'submit')
    : [...form.querySelectorAll(buttonSelector)]).filter(visible);
  const explicitSubmit = submitters.filter(isApplicationSubmit);
  const candidates = explicitSubmit.length ? explicitSubmit : nativeForm && keys.has('resume') ? submitters : [];
  if (candidates.length !== 1 || candidates[0].matches(':disabled, [aria-disabled="true"]')) {
    return result('done', summary + ' Review the page and use the employer’s submit button.', { learned });
  }

  const [button] = candidates;
  if (!explicitSubmit.length && !/^(submit|apply now|apply)$/.test(buttonLabel(button))) {
    return result('done', summary + ' This page may have another step. Continue on the application.', { learned });
  }
  const customRequired = [...form.querySelectorAll('[aria-required="true"]:not([required])')]
    .some((field) => visible(field) && !(isCombobox(field) ? comboboxValue(field) : field.value || field.checked));
  const valid = nativeForm ? form.checkValidity() : controlsFor(form).every((field) =>
    !field.willValidate || field.validity.valid);
  if (customRequired || !valid) {
    return result('needs-input', summary + ' Complete the remaining required fields on the page.', { learned });
  }
  const target = button.getAttribute('formtarget') || form.target;
  if (target && target.toLowerCase() !== '_self') return result('done', summary + ' Submit manually on the page.', { learned });
  submitted.add(form);
  button.click();
  return result('submitted', summary + ' Clicked submit. Check the employer’s confirmation.', { learned });
}
