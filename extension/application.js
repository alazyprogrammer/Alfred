// Chrome serializes this function before injecting it into the active tab.
export async function runApplication(applicant, submit, expectedUrl) {
  if (location.href !== expectedUrl) return 'The page changed. Reopen Alfred on the application.';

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
    city: 'address level2|city|town',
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
    text: true, email: true, tel: true, url: true, search: true,
    number: true, date: true, file: true, 'select-one': true, textarea: true,
  };
  const fieldKeys = new Map(Object.entries(aliases).flatMap(([key, names]) =>
    names.split('|').map((name) => [name, key])));
  const details = {
    ...applicant.details,
    fullName: [applicant.details.firstName, applicant.details.lastName].filter(Boolean).join(' '),
  };

  function visible(element) {
    return element.getClientRects().length > 0 && getComputedStyle(element).visibility === 'visible';
  }

  function fieldKey(field) {
    const labels = [...(field.labels ?? [])].map((label) => {
      const copy = label.cloneNode(true);
      for (const control of copy.querySelectorAll('input, select, textarea, button')) control.remove();
      return copy.textContent;
    });
    const labelledBy = (field.getAttribute('aria-labelledby') ?? '').split(/\s+/)
      .map((id) => document.getElementById(id)?.textContent);
    const names = [...labels, field.getAttribute('aria-label'), ...labelledBy,
      field.autocomplete?.split(/\s+/).at(-1), field.name, field.id, field.placeholder];
    const key = names.map(normalize).map((name) => fieldKeys.get(name)).find(Boolean);
    if (field.type === 'file') return key === 'resume' ? key : undefined;
    return key === 'resume' ? undefined : key ?? { tel: 'phone', email: 'email' }[field.type];
  }

  const controlSelector = 'input, select, textarea, button, [role="button"]';
  const buttonSelector = 'button, input[type="submit"], [role="button"]';
  const controlsFor = (form) => [...(form.elements ?? form.querySelectorAll(controlSelector))];
  const buttonLabel = (button) => normalize(button.getAttribute('aria-label')
    || button.textContent.trim() || button.value);
  const isApplicationSubmit = (button) =>
    /^(submit (job )?application|send (my )?application|apply for this (job|position|role))$/
      .test(buttonLabel(button));
  const isStepButton = (button) => /^(next|continue|review|review application|continue to next step)$/.test(buttonLabel(button));
  function inspectForm(form) {
    const fields = controlsFor(form)
      .filter((field) => !field.matches(':disabled') && !field.readOnly && Object.hasOwn(types, field.type))
      .map((field) => [field, fieldKey(field)])
      .filter(([field, key]) => visible(field)
        || key === 'resume' && [...(field.labels ?? [])].some(visible));
    const keys = new Set(fields.map(([, key]) => key));
    const hasName = keys.has('fullName') || keys.has('firstName') && keys.has('lastName');
    return { form, fields, keys, matches: keys.has('email') && (keys.has('resume') || hasName) };
  }

  const dialogNodes = document.evaluate(
    '//dialog[@open] | //*[@role="dialog" and @aria-modal="true"]',
    document, null, XPathResult.ORDERED_NODE_SNAPSHOT_TYPE, null);
  const dialogs = Array.from({ length: dialogNodes.snapshotLength }, (_, index) => dialogNodes.snapshotItem(index))
    .filter(visible);
  const dialog = dialogs.length === 1 ? dialogs[0] : null;
  if (dialogs.length) {
    const title = dialog?.getAttribute('aria-label')
      || document.getElementById(dialog?.getAttribute('aria-labelledby'))?.textContent
      || dialog?.querySelector('h1, h2, h3, [role="heading"]')?.textContent || '';
    const actions = dialog ? [...dialog.querySelectorAll(buttonSelector)].filter(visible) : [];
    if (!actions.some(isApplicationSubmit)
      && !(/\b(apply|application)\b/i.test(title) && actions.some(isStepButton))) {
      return 'The active dialog could not be identified as a job application.';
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

  if (matchingForms.length !== 1) {
    return matchingForms.length ? 'More than one possible application form was found.' :
      'No supported application form was found. Try again once the application fields are visible.';
  }
  const { form, fields, keys } = matchingForms[0];
  const submitted = globalThis.alfredSubmitAttempts ??= new WeakSet();
  if (submit && submitted.has(form)) return 'A submit attempt was already made. Check the page for its outcome.';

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

  // Apply the country code first because changing it can affect the phone input.
  const orderedFields = codeField ? [[codeField, 'phoneCountryCode'], ...fields.filter(([field]) => field !== codeField)] : fields;
  for (const [field, key] of orderedFields) {
    if (!form.isConnected || location.href !== expectedUrl) return 'The application changed. Review the page.';
    if (!key || field.value || !field.isConnected) continue;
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
      const options = [...field.options].filter((option) => option.value && !option.matches(':disabled')
        && [option.value, option.textContent].some((text) => values.some((choice) =>
          key === 'workMode'
            ? normalize(text).replaceAll(' ', '') === normalize(choice).replaceAll(' ', '')
            : normalize(text) === normalize(choice))));
      if (options.length !== 1) continue;
      value = options[0].value;
    }
    if (field.maxLength >= 0 && value.length > field.maxLength) continue;
    const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value')?.set;
    if (!setter) continue;
    setter.call(field, value);
    if (field.value) {
      notify(field);
      filled++;
    }
  }

  const summary = 'Filled ' + filled + (filled === 1 ? ' field' : ' fields') +
    (attached ? ' and attached your résumé.' : '.');
  if (dialog) {
    const stepButton = [...dialog.querySelectorAll(buttonSelector)].filter(visible).find(isStepButton);
    return summary + (stepButton
      ? ' Review this step, choose ' + buttonLabel(stepButton) + ', then run Alfred again.'
      : ' Review this step and submit manually when ready.');
  }
  if (!submit) return summary + ' Review the application before submitting.';

  // Give input-driven rendering and validation a chance to update.
  await new Promise((resolve) => setTimeout(resolve, 350));
  if (!form.isConnected || location.href !== expectedUrl) return summary + ' The application changed. Review the page.';
  if (submitted.has(form)) return 'A submit attempt was already made. Check the page for its outcome.';

  const nativeForm = form.tagName === 'FORM';
  const submitters = (nativeForm ? controlsFor(form).filter((button) => button.type === 'submit')
    : [...form.querySelectorAll(buttonSelector)]).filter(visible);
  const explicitSubmit = submitters.filter(isApplicationSubmit);
  const candidates = explicitSubmit.length ? explicitSubmit : nativeForm && keys.has('resume') ? submitters : [];
  if (candidates.length !== 1 || candidates[0].matches(':disabled, [aria-disabled="true"]')) {
    return summary + ' Review the page and use the employer’s submit button.';
  }

  const [button] = candidates;
  if (!explicitSubmit.length && !/^(submit|apply now|apply)$/.test(buttonLabel(button))) {
    return summary + ' This page may have another step. Continue on the application.';
  }
  const customRequired = [...form.querySelectorAll('[aria-required="true"]:not([required])')]
    .some((field) => visible(field) && !(field.value || field.checked));
  const valid = nativeForm ? form.checkValidity() : controlsFor(form).every((field) =>
    !field.willValidate || field.validity.valid);
  if (customRequired || !valid) {
    return summary + ' Complete the remaining required fields on the page.';
  }
  const target = button.getAttribute('formtarget') || form.target;
  if (target && target.toLowerCase() !== '_self') return summary + ' Submit manually on the page.';
  submitted.add(form);
  button.click();
  return summary + ' Clicked submit. Check the employer’s confirmation.';
}
