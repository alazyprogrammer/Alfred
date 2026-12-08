// Fills the application form on the page. Bundled into dist/content.js and run in the page by the popup.
import { addressFields, namePrefix } from '../shared/address.js';
import { fieldKeys } from '../shared/aliases.js';
import { amount, createChoiceMatcher } from '../shared/choice-matcher.js';
import { consentQuestion, createIntents, disclosure, referralQuestion } from '../shared/intents.js';
import { labelPatterns } from '../shared/label-patterns.js';
import { normalize, sameText } from '../shared/normalize.js';
import { createAnswerer } from '../shared/resolvers.js';
import { workdayIllegal, workdaySafe } from '../shared/workday-text.js';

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
  const details = {
    ...applicant.details,
    fullName: [applicant.details.firstName, applicant.details.lastName].filter(Boolean).join(' '),
  };
  // The main job from the profile, then any additional ones.
  const workHistory = [
    {
      title: details.title,
      employer: details.employer,
      location: details.jobLocation,
      startMonth: details.jobStartMonth,
      endMonth: details.jobEndMonth,
      current: details.currentJob === true,
      description: details.jobDescription,
    },
    ...(applicant.workHistory ?? []),
  ].filter((entry) => entry.title || entry.employer);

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
    const ownLabels = [...(field.labels ?? [])].map(textWithoutControls);
    const labels =
      ownLabels.length || field.getAttribute('aria-label') || field.getAttribute('aria-labelledby')
        ? ownLabels
        : [containerQuestion(field)].filter(Boolean);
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

  // Some forms (Ashby) put the question in a label that points at the group, not at the input. Find the nearest
  // label or legend around the field that belongs to no other control.
  function containerQuestion(field) {
    const label = containerLabel(field);
    if (!label) return '';
    // Lever: <div class="application-label"><div class="text">Question</div><p class="description">…</p></div>
    return textWithoutControls(label.querySelector(':scope > .text') ?? label);
  }
  function containerLabel(field) {
    let node = field.parentElement;
    for (let depth = 0; node && node !== document.body && depth < 6; depth++, node = node.parentElement) {
      // Lever writes the question in <div class="application-label">, not in a <label>.
      const found = [
        ...node.querySelectorAll('label, legend, [class*="label"]:not(input, select, textarea, button)'),
      ].filter(
        (label) =>
          !label.contains(field) &&
          (label.tagName !== 'LABEL' ||
            !label.control ||
            (label.control === field && field.type !== 'radio' && field.type !== 'checkbox')) &&
          !label.querySelector('input, select, textarea') &&
          label.textContent.trim() &&
          label.compareDocumentPosition(field) & Node.DOCUMENT_POSITION_FOLLOWING,
      );
      const candidates = found.filter((label) => !found.some((other) => other !== label && other.contains(label)));
      if (candidates.length > 1) return undefined;
      if (candidates.length === 1) return candidates[0];
    }
    return undefined;
  }
  // The element to outline for a radio or checkbox group.
  const groupBox = (field) =>
    field.closest('fieldset, [role="radiogroup"], [role="group"], ul, ol') ?? field.parentElement ?? field;
  // A consent question, judged by its wording and the description shown with it.
  const isConsent = (question, label) =>
    consentQuestion.test(normalize(question)) ||
    Boolean(label?.parentElement && consentQuestion.test(normalize(textWithoutControls(label.parentElement))));
  // A question label marked required ("Name *", or a class such as Ashby's "_required_…").
  const labelMarkedRequired = (label) =>
    Boolean(label) && (/\brequired\b|_required/i.test(label.className) || /\*\s*$/.test(label.textContent));

  const cleanQuestion = (text) =>
    String(text ?? '')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/\s*\*\s*$/, '')
      .replace(/\s*\(?required\)?\s*$/i, '')
      .trim();

  // The question a field asks, used to look up saved screening answers.
  function questionText(field) {
    const group = field.type === 'radio' ? field.closest('fieldset, [role="radiogroup"]') : null;
    const parts = group
      ? [
          group.querySelector('legend')?.textContent,
          group.getAttribute('aria-label'),
          ...textOfIds(group.getAttribute('aria-labelledby')),
        ]
      : field.type === 'radio'
        ? []
        : [
            ...[...(field.labels ?? [])].map(textWithoutControls),
            field.getAttribute('aria-label'),
            ...textOfIds(field.getAttribute('aria-labelledby')),
          ];
    parts.push(containerQuestion(field));
    const text = parts
      .map((part) =>
        String(part ?? '')
          .replace(/\s+/g, ' ')
          .trim(),
      )
      .find(Boolean);
    return cleanQuestion(text);
  }
  const savedAnswers = (options.answers ?? []).filter((entry) => entry?.question && entry.answer !== undefined);
  const intents = createIntents({
    details,
    employers: options.employers ?? [],
    pageText: `${document.title} ${location.hostname}`,
  });
  const { findAnswer } = createAnswerer({ intents, savedAnswers });
  // A profile value for a question worded in full ("What is your notice period?"), for choices with no saved answer.
  function profileAnswerFor(question) {
    const text = normalize(question);
    if (!text || consentQuestion.test(text)) return undefined;
    const key = labelPatterns.find(([, pattern]) => pattern.test(text))?.[0];
    const value = key ? details[key] : undefined;
    return (Array.isArray(value) ? value[0] : value) || undefined;
  }
  // "I live in Bengaluru" answers a relocation question for someone who already lives there.
  const cityNames = {
    bangalore: 'bengaluru',
    bombay: 'mumbai',
    madras: 'chennai',
    calcutta: 'kolkata',
    gurgaon: 'gurugram',
  };
  const cityName = (text) => cityNames[normalize(text)] ?? normalize(text);
  function livesHere(text) {
    const home = cityName(details.city);
    if (!home) return false;
    const words = normalize(text);
    return (
      /\b(i live|i am based|i m based|i am located|i m located|i reside|already (live|based|located)|(residing|living|based|located) in)\b/.test(
        words,
      ) && words.split(' ').some((word) => cityName(word) === home)
    );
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
      // Oracle labels its country-code search box "Phone Number"; a box holding "+91" is the code, not the number.
      .map(([field, key]) =>
        key === 'phone' && isCombobox(field) && /^\+?\d{0,3}$/.test(field.value.trim())
          ? [field, 'phoneCountryCode']
          : [field, key],
      )
      .filter(
        ([field, key]) =>
          visible(field) || ((key === 'resume' || field.type === 'radio') && [...(field.labels ?? [])].some(visible)),
      );
    const keys = new Set(fields.map(([, key]) => key));
    const hasName = keys.has('fullName') || (keys.has('firstName') && keys.has('lastName'));
    // Some sites (Oracle) lock the email to the account it was signed in with. It still marks an application form.
    const lockedEmail = controlsFor(form).some(
      (field) => field.readOnly && field.value && visible(field) && fieldKey(field) === 'email',
    );
    return { form, fields, keys, matches: (keys.has('email') || lockedEmail) && (keys.has('resume') || hasName) };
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
  const { pickChoice } = createChoiceMatcher({
    ethnicity: details.ethnicity,
    degrees: [details.educationDegree, ...(applicant.educationHistory ?? []).map((entry) => entry.educationDegree)],
  });
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  // Custom dropdowns: an <input role="combobox"> that shows the chosen option as text beside it.
  function isCombobox(field) {
    return field.getAttribute('role') === 'combobox' && !(field instanceof HTMLSelectElement);
  }
  function comboboxControl(field) {
    const label = field.labels?.[0] ?? containerLabel(field);
    let control = field.parentElement;
    // The label sits right beside the input: the input is its own control, or the label would read as the value.
    if (label && control?.contains(label)) return field;
    for (let depth = 0; control && depth < 4; depth++, control = control.parentElement) {
      if (/control/i.test(control.className) || (label && control.parentElement?.contains(label))) break;
    }
    return control ?? field.parentElement;
  }
  function comboboxValue(field) {
    const control = comboboxControl(field);
    const chosen = control.querySelector('[class*="single-value"], [class*="singleValue"], [class*="multi-value"]');
    if (chosen) return chosen.textContent.trim();
    const text = textWithoutControls(control).replace(/\s+/g, ' ').trim();
    if (text && !/^(select|choose|search|type|start typing)\b/i.test(text)) return text;
    // Search boxes such as Ashby's show the chosen option in the input itself. Text being typed is not an answer.
    return document.activeElement === field ? '' : field.value.trim();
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
  async function chooseComboboxOption(field, answer, { firstPrefixMatch = false, match } = {}) {
    // Some sites (Greenhouse) open the menu on mouseup and keyup, not on mousedown or input.
    field.focus();
    field.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
    field.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0 }));
    const typed = /^\d+(\.\d+)?$/.test(answer) ? '' : answer;
    if (typed) setValue(field, typed) || notify(field);
    if (!typed) field.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    field.dispatchEvent(new KeyboardEvent('keyup', { key: typed.slice(-1) || 'ArrowDown', bubbles: true }));
    let options = [];
    for (let attempt = 0; attempt < 20; attempt++) {
      await sleep(150);
      options = comboboxOptions(field);
      if (options.length && !options.every((option) => /loading|searching/i.test(option.textContent))) break;
    }
    const prefix = options.filter((option) => normalize(option.textContent).startsWith(normalize(answer)));
    let choice =
      (match ? options.find(match) : pickChoice(options, answer, (option) => [option.textContent])) ??
      (firstPrefixMatch && prefix.length ? prefix[0] : undefined);
    // Typing filters the list by text, which hides options worded differently ("Man" for "Male"). Try the full list.
    if (!choice && typed) {
      setValue(field, '') || notify(field);
      field.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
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
  globalThis.alfredSubmitAttempts ??= new WeakSet();
  const submitted = globalThis.alfredSubmitAttempts;
  if (submit && submitted.has(form))
    return result('error', 'A submit attempt was already made. Check the page for its outcome.');

  // Yes/No answered with a pair of toggle buttons (aria-pressed), as on Ashby.
  // Oracle uses buttons with role="radio" and aria-checked inside a labelled radiogroup.
  const toggleSelector = 'button[aria-pressed], [role="button"][aria-pressed], [role="radio"]:not(input)';
  const toggleGroups = [
    ...new Set(
      [...form.querySelectorAll(toggleSelector)]
        .filter(visible)
        .map((button) => button.closest('[role="radiogroup"]') ?? button.parentElement),
    ),
  ]
    .map((group) => ({
      group,
      buttons: [...group.querySelectorAll(toggleSelector)].filter(visible),
    }))
    .filter(({ buttons }) => buttons.length >= 2)
    .map((toggle) => ({ ...toggle, label: containerLabel(toggle.buttons[0]) }))
    .map((toggle) => ({
      ...toggle,
      question: cleanQuestion(
        toggle.group.getAttribute('aria-label') ||
          textOfIds(toggle.group.getAttribute('aria-labelledby')).join(' ') ||
          (toggle.label ? textWithoutControls(toggle.label) : ''),
      ),
    }));
  // "Select all that apply": checkboxes sharing a name. A lone checkbox ("I agree") is never a question Alfred answers.
  const checkboxLabel = (box) => [...(box.labels ?? [])].map(textWithoutControls).join(' ').trim() || box.value;
  const checkboxGroups = [
    ...Map.groupBy(
      [...form.querySelectorAll('input[type="checkbox"]')].filter(
        (box) => box.name && !box.disabled && (visible(box) || [...(box.labels ?? [])].some(visible)),
      ),
      (box) => box.name,
    ).values(),
  ]
    .filter((boxes) => boxes.length >= 2)
    .map((boxes) => ({ boxes, label: containerLabel(boxes[0]), question: cleanQuestion(containerQuestion(boxes[0])) }));
  const checkedText = ({ boxes }) =>
    boxes
      .filter((box) => box.checked)
      .map(checkboxLabel)
      .join('; ');
  const pressedText = ({ buttons }) =>
    buttons
      .find(
        (button) => button.getAttribute('aria-pressed') === 'true' || button.getAttribute('aria-checked') === 'true',
      )
      ?.textContent.trim() ?? '';

  // Learn the answers the applicant typed into questions Alfred highlighted on an earlier run.
  const learned = [];
  for (const checks of checkboxGroups) {
    const [first] = checks.boxes;
    if (!first.hasAttribute('data-alfred-question')) continue;
    const answer = checkedText(checks);
    if (!answer) continue;
    const question = first.getAttribute('data-alfred-question');
    if (!isConsent(question, checks.label) && !learned.some((entry) => entry.question === question))
      learned.push({ question, answer });
    first.removeAttribute('data-alfred-question');
    groupBox(first).style.removeProperty('outline');
    groupBox(first).style.removeProperty('outline-offset');
  }
  for (const toggle of toggleGroups) {
    if (!toggle.group.hasAttribute('data-alfred-question')) continue;
    const answer = pressedText(toggle);
    if (!answer) continue;
    const question = toggle.group.getAttribute('data-alfred-question');
    if (!isConsent(question, toggle.label) && !learned.some((entry) => entry.question === question))
      learned.push({ question, answer });
    toggle.group.removeAttribute('data-alfred-question');
    toggle.group.style.removeProperty('outline');
    toggle.group.style.removeProperty('outline-offset');
  }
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
    if (!isConsent(question, containerLabel(field)) && !learned.some((entry) => entry.question === question))
      learned.push({ question, answer });
    field.removeAttribute('data-alfred-question');
    const marked = field.type === 'radio' ? groupBox(field) : isCombobox(field) ? comboboxControl(field) : field;
    marked.style.removeProperty('outline');
    marked.style.removeProperty('outline-offset');
  }

  let filled = 0;
  let attached = false;
  const countryCode = (option) =>
    option?.textContent.match(/\+(\d{1,3})\b/)?.[1] ?? option?.value.match(/^\+?(\d{1,3})$/)?.[1];
  const phoneField = fields.find(([, key]) => key === 'phone')?.[0];
  const codeField = fields.find(([, key]) => key === 'phoneCountryCode')?.[0];
  /** @type {Record<string, string>} */
  const address = addressFields(details, keys);
  const savedPhone = details.phone ?? '';
  const internationalPhone = savedPhone.startsWith('+') ? savedPhone.replace(/\D/g, '') : '';
  let phoneValue = savedPhone;
  let codeOption;
  if (codeField && internationalPhone && isCombobox(codeField)) {
    // A search box already showing the code ("+91"): type the rest of the number.
    const code = codeField.value.replace(/\D/g, '');
    phoneValue = code && internationalPhone.startsWith(code) ? internationalPhone.slice(code.length) : '';
  } else if (codeField && internationalPhone) {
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
      const answer = isConsent(question, containerLabel(field))
        ? undefined
        : (findAnswer(question) ?? profileAnswerFor(question));
      const radioText = (radio) => [...(radio.labels ?? [])].map(textWithoutControls).join(' ');
      // One option says the applicant lives in their own city ("I live in Bengaluru", "Residing in Bangalore and…").
      const homes = group.filter((radio) => livesHere(radioText(radio)));
      const home = homes.length === 1 && !isConsent(question, containerLabel(field)) ? homes[0] : undefined;
      const choice =
        home ??
        (answer === undefined
          ? undefined
          : pickChoice(group, String(answer), (radio) => [
              ...[...(radio.labels ?? [])].map(textWithoutControls),
              radio.value,
            ]));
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

    // A prefix can come from gender. Address parts are spread over the address fields this form has.
    const saved =
      key === 'phone'
        ? phoneValue
        : key === 'phoneCountryCode'
          ? codeOption
          : Object.hasOwn(address, key)
            ? address[key]
            : details[key] || (key === 'prefix' ? (namePrefix(details) ?? '') : '');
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
          : sameText(text, choice),
      );
      // "7" years picks "6-10 years"; "60 days" picks "46-60 days".
      if (value === undefined) {
        const options = [...field.options].filter((option) => option.value && !option.matches(':disabled'));
        value = values
          .map((choice) => pickChoice(options, String(choice), (option) => [option.textContent, option.value]))
          .find(Boolean)?.value;
      }
      if (value === undefined) continue;
    } else if (
      ['salary', 'currentCtc'].includes(key) &&
      /\blpa\b|\blakhs?\b|\blacs?\b/.test(normalize(questionText(field)))
    ) {
      // The question asks in lakhs: 7000000 becomes 70.
      const rupees = amount(value);
      if (rupees !== undefined && rupees >= 1e5 && /^[\d,.\s]+$/.test(value)) value = String(rupees / 1e5);
    }
    if (setValue(field, value)) filled++;
  }

  for (const toggle of toggleGroups) {
    if (!toggle.question || pressedText(toggle)) continue;
    const answer = isConsent(toggle.question, toggle.label)
      ? undefined
      : (findAnswer(toggle.question) ?? profileAnswerFor(toggle.question));
    const choice =
      answer === undefined
        ? undefined
        : pickChoice(toggle.buttons, String(answer), (button) => [button.textContent, button.dataset.option ?? '']);
    if (choice) {
      choice.click();
      await sleep(50);
      filled++;
    } else {
      unanswered.push([toggle.group, toggle.question]);
    }
  }

  for (const checks of checkboxGroups) {
    if (!checks.question || checkedText(checks)) continue;
    const answer = isConsent(checks.question, checks.label)
      ? undefined
      : (findAnswer(checks.question) ?? profileAnswerFor(checks.question));
    const picks =
      answer === undefined
        ? []
        : String(answer)
            .split(/;\s*/)
            .map((part) => pickChoice(checks.boxes, part, (box) => [checkboxLabel(box)]))
            .filter(Boolean);
    for (const box of new Set(picks)) {
      box.click();
      if (!box.checked) box.checked = true;
      notify(box);
    }
    if (picks.length) filled++;
    else unanswered.push([checks.boxes[0], checks.question]);
  }

  // Oracle lists experience as saved items: "Add Experience" opens an editor that is saved as one item.
  // Only an empty list is filled, so items the applicant imported or added are never duplicated.
  let experienceOpen = false;
  const oracleAddExperience = [...document.querySelectorAll('button')].find(
    (button) =>
      visible(button) &&
      /^add experience$/i.test(button.textContent.trim()) &&
      /apply-flow-profile-item/.test(button.className) &&
      !/footer/.test(button.className),
  );
  const experienceBlock = oracleAddExperience?.closest('.standard-apply-flow-profile-item');
  if (experienceBlock && !experienceBlock.querySelector('.apply-flow-profile-item-tile')) {
    const monthNames = [
      'january',
      'february',
      'march',
      'april',
      'may',
      'june',
      'july',
      'august',
      'september',
      'october',
      'november',
      'december',
    ];
    const monthMatch = (month) => (option) => {
      const text = normalize(option.textContent);
      return [
        monthNames[month - 1],
        monthNames[month - 1].slice(0, 3),
        String(month),
        String(month).padStart(2, '0'),
      ].includes(text);
    };
    const chooseMonth = async ([monthField, yearField], value) => {
      const [, year, month] = String(value ?? '').match(/^(\d{4})-(\d{2})/) ?? [];
      if (!year || !monthField || !yearField) return;
      await chooseComboboxOption(monthField, String(Number(month)), { match: monthMatch(Number(month)) });
      await chooseComboboxOption(yearField, year, { match: (option) => option.textContent.trim() === year });
    };
    for (const entry of workHistory) {
      oracleAddExperience.click();
      let editor;
      for (let attempt = 0; attempt < 20 && !editor; attempt++) {
        await sleep(150);
        editor = experienceBlock
          .querySelector('input[name="employerName"]')
          ?.closest('.standard-apply-flow-profile-item');
      }
      if (!editor) break;
      const input = (name) => editor.querySelector(`[name="${name}"]`);
      if (entry.employer) setValue(input('employerName'), entry.employer);
      if (entry.title) setValue(input('jobTitle'), entry.title);
      await chooseMonth(editor.querySelectorAll('input[name="startDate"]'), entry.startMonth);
      const currentJob = editor.querySelector(
        'input[type="checkbox"][name*="currentJob" i], input[type="checkbox"][id*="currentJob" i]',
      );
      if (entry.current && currentJob && !currentJob.checked) currentJob.click();
      if (!entry.current) await chooseMonth(editor.querySelectorAll('input[name="endDate"]'), entry.endMonth);
      const [city, ...rest] = String(entry.location ?? '')
        .split(',')
        .map((part) => part.trim())
        .filter(Boolean);
      const country = rest.at(-1);
      if (city && input('employerCity')) setValue(input('employerCity'), city);
      if (country && input('countryCode')) await chooseComboboxOption(input('countryCode'), country);
      if (entry.description && input('responsibilities')) setValue(input('responsibilities'), entry.description);
      const save = [...editor.querySelectorAll('button')].find(
        (button) => /footer/.test(button.className) && /^add experience$/i.test(button.textContent.trim()),
      );
      save?.click();
      let closed = false;
      for (let attempt = 0; attempt < 20 && !closed; attempt++) {
        await sleep(150);
        closed = !experienceBlock.querySelector('input[name="employerName"]');
      }
      // The editor stays open when Oracle rejects something: the applicant finishes it.
      if (!closed) {
        experienceOpen = true;
        break;
      }
      filled++;
    }
  }

  // Highlight required questions that are still empty so the applicant can answer them.
  const isRequired = (field) =>
    field.required ||
    field.getAttribute('aria-required') === 'true' ||
    labelMarkedRequired(containerLabel(field)) ||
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
      field.type === 'radio' || field.type === 'checkbox'
        ? groupBox(field)
        : isCombobox(field)
          ? comboboxControl(field)
          : field;
    target.style.setProperty('outline', '3px solid #d97706');
    target.style.setProperty('outline-offset', '2px');
  }
  const missingRequired = [
    ...fields,
    ...toggleGroups
      .filter((toggle) => labelMarkedRequired(toggle.label) && !pressedText(toggle))
      .map((toggle) => [toggle.group]),
  ]
    .filter(
      ([field]) =>
        toggleGroups.some((toggle) => toggle.group === field) ||
        (fieldVisible(field) && isRequired(field) && isEmpty(field)),
    )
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

  if (experienceOpen) {
    return result('needs-input', summary + ' Finish the experience Alfred opened and save it, then run Alfred again.', {
      learned,
    });
  }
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
    const pressEscape = () =>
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
      // Consent is the applicant's to give on every application: never remember it.
      const consent = consentQuestion.test(normalize(`${question} ${answer}`));
      if (!consent && !learnedHere.some((entry) => entry.question === question)) learnedHere.push({ question, answer });
      box.removeAttribute('data-alfred-question');
      box.style.removeProperty('outline');
      box.style.removeProperty('outline-offset');
    }
    for (const entry of learnedHere) savedAnswers.push(entry);

    async function chooseFromList(button, answer, loose) {
      press(button);
      const items = await waitFor(() => {
        // Chosen values in other fields are listboxes too ("India (+91)" under Country Phone Code); skip them.
        const list = [...document.querySelectorAll('[role="listbox"]')]
          .filter((candidate) => visible(candidate) && !candidate.matches('[data-automation-id="selectedItemList"]'))
          .at(-1);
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
        pressEscape();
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
      input.select?.();
      if (!document.execCommand('insertText', false, answer)) setValue(input, answer) || notify(input);
      // Workday searches when Enter is released, and picks the result itself when only one matches.
      const enter = { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true };
      input.dispatchEvent(new KeyboardEvent('keydown', enter));
      input.dispatchEvent(new KeyboardEvent('keyup', enter));
      // The unfiltered list stays on screen until the results arrive, so give the search a moment.
      await sleep(600);
      await waitFor(
        () =>
          ![...document.querySelectorAll('[data-automation-id="promptOption"], [role="option"], [role="status"]')].some(
            (item) => visible(item) && /^(searching|loading)/i.test(clean(item.textContent)),
          ) || undefined,
        20,
      );
      // A choice can be a category ("Job Board") that opens its own list ("LinkedIn").
      for (let depth = 0; depth < 3; depth++) {
        const items = await waitFor(() => {
          const found = [
            ...document.querySelectorAll(
              '[data-automation-id="promptOption"], [data-automation-id="promptLeafNode"], [role="option"]',
            ),
          ]
            .filter((option) => visible(option) && !option.closest('[data-automation-id="selectedItemList"]'))
            .filter(
              (option) =>
                clean(option.textContent) && !/^(no items|searching|loading)/i.test(clean(option.textContent)),
            );
          return found.length ? found : undefined;
        }, 20);
        if (!items) break;
        if (chosenIn(box).length > before) break;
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
      pressEscape();
      const chosen = chosenIn(box).length > before;
      // Leave no search text behind, or the next pass would type after it.
      if (!chosen && input.value) {
        input.focus();
        input.select?.();
        if (!document.execCommand('delete')) setValue(input, '') || notify(input);
        input.blur();
      }
      return chosen;
    }
    async function chooseRadio(box, answer) {
      const radios = [...box.querySelectorAll('input[type="radio"]')];
      const choice = pickChoice(radios, answer, (radio) => [radioLabel(radio)]);
      if (!choice) return false;
      press(choice.labels?.[0] ?? choice);
      if (!choice.checked) press(choice);
      return choice.checked;
    }
    // Workday checks a date when focus leaves the whole date, and keeps an "Invalid Date" error from a half-typed
    // one ("01/") even after the year arrives. So type every part, moving focus inside the date, and leave once.
    function fillDate(box, value) {
      const [year, month, day] = String(value).split('-');
      let last;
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
        const text = String(Number(number)).padStart(width, '0');
        input.focus();
        input.select?.();
        if (
          !document.execCommand('insertText', false, text) ||
          input.value.replace(/^0+/, '') !== text.replace(/^0+/, '')
        )
          setValue(input, text) || notify(input);
        last = input;
      }
      last?.blur();
      return Boolean(last);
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
    // Workday asks for Address Line 1, and usually Line 2.
    function workdayAddress() {
      const line2 = [...document.querySelectorAll('label, legend')].some((label) =>
        /^address line 2\b/.test(normalize(label.textContent ?? '')),
      );
      return addressFields(details, line2 ? ['addressLine1', 'addressLine2'] : ['addressLine1']);
    }
    function profileAnswer(question) {
      const text = normalize(question);
      const named = {
        'given name s': details.firstName,
        'given names': details.firstName,
        'first name': details.firstName,
        'family name': details.lastName,
        'last name': details.lastName,
        name: details.fullName,
        prefix: namePrefix(details),
        'address line 1': workdayAddress().addressLine1,
        'address line 2': workdayAddress().addressLine2,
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
      // A profile value wins; when the profile has none, an answer the applicant gave before still counts.
      if (Object.hasOwn(named, text)) return named[text] || findAnswer(question);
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
    // Skills are many answers in one search box: add each saved skill that is not there yet.
    async function fillSkills(box) {
      const have = new Set(chosenIn(box).map(normalize));
      const skills = [...new Set((details.skills ?? []).map((skill) => String(skill).trim()).filter(Boolean))];
      for (const skill of skills.slice(0, 30)) {
        if (have.has(normalize(skill))) continue;
        if (await chooseFromSearch(box, skill, false)) {
          filledHere++;
          have.add(normalize(skill));
        }
      }
      return chosenIn(box).length > 0 || !requiredIn(box);
    }

    async function fillBox(box, answerFor) {
      const kind = kindOf(box);
      if (!kind) return true;
      if (kind === 'search' && /\bskills?\b/i.test(questionIn(box))) return fillSkills(box);
      if (kind === 'file')
        return (
          attachResume(box) ||
          Boolean(box.querySelector('[data-automation-id="file-upload-item"], [data-automation-id="fileName"]')) ||
          !applicant.resume
        );
      // Text already in a field that Workday will reject ("Contains illegal characters"): swap those characters.
      if (kind === 'text') {
        const input = box.querySelector('textarea, input[type="text"], input:not([type])');
        if (input && !isSearch(input) && workdayIllegal.test(input.value)) {
          typeInto(input, workdaySafe(input.value));
          filledHere++;
        }
      }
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
        ok = Boolean(input) && !isSearch(input) && typeInto(input, workdaySafe(answer));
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
    const work = workHistory;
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
      if (/^(job )?location$/.test(text)) return entry.location;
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
