import { buildExport, lines, statuses } from '../shared/jobs.js';
import {
  isGitHubProfile,
  readResume,
  suggestEducation,
  suggestProfile,
  suggestSkills,
  suggestWorkHistory,
} from '../shared/resume.js';
import { backupKeys, createBackup, describeBackup, readBackup } from './backup.js';

const sections = {
  Contact: [
    ['prefix', 'Prefix (Mr., Ms., Dr.)'],
    ['firstName', 'First name'],
    ['lastName', 'Last name'],
    ['email', 'Email', 'email'],
    ['phone', 'Phone (include country code)', 'tel'],
  ],
  Address: [
    ['address2', 'Apartment or suite'],
    ['address1', 'Street address'],
    ['addressLine1', 'Address Line 1'],
    ['addressLine2', 'Address Line 2'],
    ['city', 'City'],
    ['region', 'State or province'],
    ['postalCode', 'Postal code'],
    ['country', 'Country'],
  ],
  Work: [
    ['employer', 'Current or most recent employer'],
    ['title', 'Current or most recent job title'],
    ['jobLocation', 'Job location (city, country)'],
    ['experience', 'Years of experience'],
  ],
  Education: [
    ['educationDegree', 'Degree'],
    ['educationSchool', 'School or college'],
    ['educationStartDate', 'Start date', 'partial-date'],
    ['educationEndDate', 'End date', 'partial-date'],
    ['educationCity', 'City'],
    ['educationCountry', 'Country'],
    ['educationArea', 'Area of study'],
  ],
  Skills: [],
  Social: [
    ['linkedin', 'LinkedIn URL', 'url'],
    ['github', 'GitHub URL', 'url'],
    ['portfolio', 'Portfolio URL', 'url'],
    ['leetcode', 'LeetCode URL', 'url'],
  ],
  'Diversity information': [
    ['ethnicity', 'Ethnicity (optional)'],
    ['gender', 'Gender (optional)'],
  ],
  Preferences: [
    ['desiredLocation', 'Preferred work location'],
    ['employment', 'Employment type'],
    ['salary', 'Salary expectation'],
    ['noticePeriod', 'Notice period', 'notice'],
    ['militaryService', 'Have you served in the armed forces?', 'disclosure'],
    ['disability', 'Do you identify as a person with a disability?', 'disclosure'],
  ],
  // Answers to questions most applications ask, matched by pattern on the page.
  'Common questions': [
    ['workAuthorization', 'Authorized to work in your country without restrictions?', 'yesno'],
    ['sponsorship', 'Will you need visa sponsorship?', 'yesno'],
    ['relocate', 'Willing to relocate?', 'yesno'],
    ['over18', 'Are you 18 or older?', 'yesno'],
    ['backgroundCheck', 'Consent to a background check?', 'yesno'],
    ['currentCtc', 'Current CTC or salary'],
    ['referralSource', 'How did you hear about the job? (default answer)'],
  ],
};

const selfIdentification = new Set(['ethnicity', 'gender', 'militaryService', 'disability']);
const selectChoices = {
  disclosure: [
    ['Yes', 'yes'],
    ['No', 'no'],
    ['Prefer not to say', 'prefer-not-to-say'],
  ],
  yesno: [
    ['Yes', 'Yes'],
    ['No', 'No'],
  ],
  notice: ['Immediate joinee', '15 days', '30 days', '60 days', '90 days', 'Serving notice'].map((option) => [
    option,
    option,
  ]),
};
const commonSkills = [
  'Communication',
  'Leadership',
  'Project management',
  'Customer service',
  'Microsoft Excel',
  'Data analysis',
  'Agile',
  'Git',
  'HTML',
  'CSS',
  'JavaScript',
  'TypeScript',
  'Python',
  'Java',
  'C++',
  'SQL',
  'AWS',
  'Docker',
];
const form = document.querySelector('#profile-form');
const status = document.querySelector('#status');
const save = document.querySelector('#save');
const upload = document.querySelector('#resume');
const remove = document.querySelector('#remove-resume');
const resumeName = document.querySelector('#resume-name');
const importButton = document.querySelector('#import-resume');
const importStatus = document.querySelector('#import-status');
const fields = new Map();
const workModes = new Map();
const skillChoices = new Map();
const workEntries = new Map();
const workHistory = document.createElement('div');
workHistory.className = 'entry-list';
const educationHistory = document.createElement('div');
educationHistory.className = 'entry-list';
const educationEntries = new Map();
const workArrangement = document.createElement('fieldset');
workArrangement.className = 'work-arrangement';
const arrangementLegend = document.createElement('legend');
arrangementLegend.textContent = 'Work arrangement';
workArrangement.append(arrangementLegend);
let resume;
let ready = false;
let busy = false;
let reviewedImport = false;

function addRoleDetails(grid, entry, endMonth) {
  const current = document.createElement('input');
  current.type = 'checkbox';
  current.checked = entry.current === true;
  const currentLabel = document.createElement('label');
  currentLabel.className = 'full-width';
  currentLabel.append(current, ' Current job');

  const description = document.createElement('textarea');
  description.rows = 5;
  description.value = entry.description ?? '';
  const descriptionLabel = document.createElement('label');
  descriptionLabel.className = 'full-width';
  descriptionLabel.append('Job description', description);
  grid.append(currentLabel, descriptionLabel);

  if (endMonth) {
    const updateEndMonth = () => {
      endMonth.disabled = current.checked;
    };
    current.addEventListener('change', updateEndMonth);
    updateEndMonth();
  }

  return { current, description };
}

let primaryRole;
function appendInputs(grid, entries, values = {}) {
  const inputs = new Map();
  for (const [key, name, type = 'text'] of entries) {
    const label = document.createElement('label');
    label.textContent = name;
    const choices = selectChoices[type];
    const input = document.createElement(choices ? 'select' : 'input');
    if (choices) {
      input.add(new Option(type === 'notice' ? 'Select a notice period' : 'Select an answer (optional)', ''));
      for (const [label, value] of choices) input.add(new Option(label, value));
    } else {
      input.type = type === 'partial-date' ? 'text' : type;
      input.maxLength = 500;
      if (type === 'partial-date') {
        input.placeholder = 'YYYY, YYYY-MM or YYYY-MM-DD';
        input.pattern = '[0-9]{4}(?:-[0-9]{2}(?:-[0-9]{2})?)?';
      }
    }
    input.value = values[key] ?? '';
    label.append(input);
    grid.append(label);
    inputs.set(key, input);
  }
  return inputs;
}

for (const [section, entries] of Object.entries(sections)) {
  const fieldset = document.createElement('fieldset');
  const legend = document.createElement('legend');
  legend.textContent = section;
  const grid = document.createElement('div');
  grid.className = 'grid';
  for (const [key, input] of appendInputs(grid, entries)) {
    input.addEventListener('input', () => {
      if (reviewedImport) input.classList.toggle('missing', !input.value.trim());
    });
    fields.set(key, input);
  }
  fieldset.append(legend, grid);
  if (section === 'Work') {
    const dates = appendInputs(grid, [
      ['startMonth', 'Start month', 'month'],
      ['endMonth', 'End month', 'month'],
    ]);
    primaryRole = {
      startMonth: dates.get('startMonth'),
      endMonth: dates.get('endMonth'),
      ...addRoleDetails(grid, {}, dates.get('endMonth')),
    };
    const add = document.createElement('button');
    add.type = 'button';
    add.className = 'secondary';
    add.textContent = 'Add work experience';
    add.addEventListener('click', () => addWorkEntry({}).focus());
    fieldset.append(workHistory, add);
  }
  if (section === 'Education') {
    const add = document.createElement('button');
    add.type = 'button';
    add.className = 'secondary';
    add.textContent = 'Add education';
    add.addEventListener('click', () => addEducationEntry({}).focus());
    fieldset.append(educationHistory, add);
  }
  if (section === 'Skills') {
    grid.classList.add('skill-options');
    const skillInput = document.createElement('input');
    skillInput.maxLength = 80;
    const skillLabel = document.createElement('label');
    skillLabel.append('Add a skill', skillInput);
    const add = document.createElement('button');
    add.type = 'button';
    add.className = 'secondary';
    add.textContent = 'Add skill';
    const controls = document.createElement('div');
    controls.className = 'skill-controls';
    controls.append(skillLabel, add);
    fieldset.append(controls);
    for (const skill of commonSkills) addSkillChoice(grid, skill);
    const addCustomSkill = () => {
      const value = skillInput.value.trim();
      if (!value) return;
      addSkillChoice(grid, value).checked = true;
      skillInput.value = '';
      skillInput.focus();
    };
    add.addEventListener('click', addCustomSkill);
    skillInput.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter') return;
      event.preventDefault();
      addCustomSkill();
    });
  }
  if (section === 'Preferences') fieldset.append(workArrangement);
  document.querySelector('#sections').append(fieldset);
}

function addSkillChoice(grid, value) {
  const key = value.toLowerCase();
  if (skillChoices.has(key)) return skillChoices.get(key).input;
  const label = document.createElement('label');
  const input = document.createElement('input');
  input.type = 'checkbox';
  label.append(input, ' ' + value);
  grid.append(label);
  skillChoices.set(key, { input, value });
  return input;
}

function addWorkEntry(entry) {
  const group = document.createElement('fieldset');
  const legend = document.createElement('legend');
  legend.textContent = 'Additional work experience';
  const grid = document.createElement('div');
  grid.className = 'grid';
  const inputs = appendInputs(
    grid,
    [
      ['employer', 'Employer', 'text'],
      ['title', 'Job title', 'text'],
      ['location', 'Location (city, country)', 'text'],
      ['startMonth', 'Start month', 'month'],
      ['endMonth', 'End month', 'month'],
    ],
    entry,
  );
  const { current, description } = addRoleDetails(grid, entry, inputs.get('endMonth'));
  const removeEntry = document.createElement('button');
  removeEntry.type = 'button';
  removeEntry.className = 'link';
  removeEntry.textContent = 'Remove this experience';
  removeEntry.addEventListener('click', () => {
    workEntries.delete(group);
    group.remove();
    workHistory.nextElementSibling.focus();
  });
  group.append(legend, grid, removeEntry);
  workEntries.set(group, { inputs, current, description });
  workHistory.append(group);
  return inputs.get('employer');
}

function addEducationEntry(entry) {
  const group = document.createElement('fieldset');
  const legend = document.createElement('legend');
  legend.textContent = 'Additional education';
  const grid = document.createElement('div');
  grid.className = 'grid';
  const inputs = appendInputs(grid, sections.Education, entry);
  const removeEntry = document.createElement('button');
  removeEntry.type = 'button';
  removeEntry.className = 'link';
  removeEntry.textContent = 'Remove this education';
  removeEntry.addEventListener('click', () => {
    educationEntries.delete(group);
    group.remove();
    educationHistory.nextElementSibling.focus();
  });
  group.append(legend, grid, removeEntry);
  educationEntries.set(group, inputs);
  educationHistory.append(group);
  return inputs.get('educationDegree');
}

function addWorkMode(value) {
  const label = document.createElement('label');
  const checkbox = document.createElement('input');
  checkbox.type = 'checkbox';
  label.append(checkbox, ' ' + value);
  workArrangement.append(label);
  workModes.set(value, checkbox);
  checkbox.addEventListener('change', () => {
    if (reviewedImport) {
      workArrangement.classList.toggle('missing', ![...workModes.values()].some((input) => input.checked));
    }
  });
  return checkbox;
}

function chooseWorkModes(value, preserveCustom = false) {
  const choices = Array.isArray(value) ? value : (value ?? '').split(/[,;/|]+|\s+or\s+/i);
  for (const choice of choices) {
    const name = choice.trim();
    if (!name) continue;
    const normalized = name.toLowerCase().replace(/[^a-z0-9]/g, '');
    const match = [...workModes].find(([option]) => option.toLowerCase().replace(/[^a-z0-9]/g, '') === normalized);
    const checkbox = match?.[1] ?? (preserveCustom ? addWorkMode(name) : null);
    if (checkbox) checkbox.checked = true;
  }
}

for (const choice of ['On-site', 'Hybrid', 'Remote']) addWorkMode(choice);

function showResume() {
  resumeName.textContent = resume?.name ?? 'No saved résumé';
  document.querySelector('#remove-label').hidden = !resume;
  remove.checked = false;
}

function refreshButtons() {
  save.disabled = !ready || busy;
  upload.disabled = remove.disabled = !ready || busy;
  importButton.disabled =
    !ready || busy || remove.checked || !/\.pdf$/i.test(upload.files[0]?.name ?? resume?.name ?? '');
}

const answerList = document.querySelector('#answer-list');
const answerRows = new Map();
function addAnswerRow({ question = '', answer = '' } = {}) {
  const row = document.createElement('div');
  row.className = 'grid answer-row';
  const questionInput = document.createElement('input');
  questionInput.maxLength = 300;
  questionInput.value = question;
  const answerInput = document.createElement('input');
  answerInput.maxLength = 1000;
  answerInput.value = answer;
  const questionLabel = document.createElement('label');
  questionLabel.append('Question', questionInput);
  const answerLabel = document.createElement('label');
  answerLabel.append('Answer', answerInput);
  const removeRow = document.createElement('button');
  removeRow.type = 'button';
  removeRow.className = 'link full-width';
  removeRow.textContent = 'Remove this answer';
  removeRow.addEventListener('click', () => {
    answerRows.delete(row);
    row.remove();
    document.querySelector('#add-answer').focus();
  });
  row.append(questionLabel, answerLabel, removeRow);
  answerList.append(row);
  answerRows.set(row, { questionInput, answerInput });
  return questionInput;
}
document.querySelector('#add-answer').addEventListener('click', () => addAnswerRow().focus());
// Answers Alfred learns while this page is open appear here, so saving the profile keeps them.
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local' || !changes.answers) return;
  const known = new Set([...answerRows.values()].map(({ questionInput }) => questionInput.value.trim().toLowerCase()));
  for (const entry of changes.answers.newValue ?? []) {
    if (!known.has(entry.question.trim().toLowerCase())) addAnswerRow(entry);
  }
});

// Job search preferences are saved with the profile.
const targetRoles = document.querySelector('#target-roles');
const skipCompanies = document.querySelector('#skip-companies');

// The applications log saves each change right away; the popup adds new entries.
const applicationList = document.querySelector('#application-list');
const applicationsEmpty = document.querySelector('#applications-empty');
let applicationsCache = [];

async function saveApplications(applications) {
  applicationsCache = applications;
  await chrome.storage.local.set({ applications });
}

function showApplications(applications) {
  applicationsCache = applications;
  applicationsEmpty.hidden = applications.length > 0;
  applicationList.replaceChildren(
    ...applications.map((entry) => {
      const row = document.createElement('div');
      row.className = 'grid application-row';
      const update = (change) =>
        saveApplications(applicationsCache.map((item) => (item.key === entry.key ? { ...item, ...change } : item)));
      const textInput = (name, key, maxLength) => {
        const input = document.createElement('input');
        input.maxLength = maxLength;
        input.value = entry[key] ?? '';
        input.addEventListener('change', () => update({ [key]: input.value.trim() }));
        const label = document.createElement('label');
        label.append(name, input);
        return label;
      };
      const select = document.createElement('select');
      for (const status of statuses) select.add(new Option(status, status));
      select.value = statuses.includes(entry.status) ? entry.status : 'Started';
      select.addEventListener('change', () => update({ status: select.value }));
      const statusLabel = document.createElement('label');
      statusLabel.append('Status', select);

      const meta = document.createElement('p');
      meta.className = 'meta';
      const date = document.createElement('span');
      date.textContent = 'Added ' + entry.date;
      const link = document.createElement('a');
      link.href = /^https?:/.test(entry.url) ? entry.url : '#';
      link.target = '_blank';
      link.rel = 'noreferrer';
      link.textContent = 'Open posting';
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'link';
      remove.textContent = 'Remove';
      remove.addEventListener('click', () => {
        const next = applicationsCache.filter((item) => item.key !== entry.key);
        saveApplications(next);
        showApplications(next);
      });
      meta.append(date, link, remove);
      row.append(textInput('Company', 'company', 120), textInput('Role', 'role', 200), statusLabel, meta);
      return row;
    }),
  );
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local' || !changes.applications) return;
  const next = changes.applications.newValue ?? [];
  if (JSON.stringify(next) !== JSON.stringify(applicationsCache)) showApplications(next);
});

const exportStatus = document.querySelector('#export-status');
document.querySelector('#export').addEventListener('click', async () => {
  const stored = await chrome.storage.local.get(['applicant', 'jobSearch', 'applications']);
  download('alfred-job-search.json', buildExport(stored));
  exportStatus.textContent =
    'Saved alfred-job-search.json to your Downloads folder. Save the profile first to include unsaved changes.';
});

function download(name, data) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

// Back up and restore everything Alfred stores.
const backupStatus = document.querySelector('#backup-status');
const backupRestore = document.querySelector('#backup-restore');
document.querySelector('#backup-save').addEventListener('click', async () => {
  const stored = await chrome.storage.local.get(backupKeys);
  const backup = createBackup(stored, chrome.runtime.getManifest?.().version ?? '');
  const summary = describeBackup(backup.data);
  if (!summary) {
    backupStatus.textContent = 'There is nothing to back up yet. Save your profile first.';
    return;
  }
  download('alfred-backup-' + new Date().toLocaleDateString('en-CA') + '.json', backup);
  backupStatus.textContent = 'Saved a backup with ' + summary + ' to your Downloads folder.';
});
backupRestore.addEventListener('change', async () => {
  const file = backupRestore.files[0];
  backupRestore.value = '';
  if (!file) return;
  try {
    if (file.size > 20_000_000) throw new Error('This file is too large to be an Alfred backup.');
    const data = readBackup(await file.text());
    const summary = describeBackup(data);
    if (!confirm('Restore ' + summary + '? This replaces what Alfred has saved now.')) return;
    await chrome.storage.local.set(data);
    backupStatus.textContent = 'Restored ' + summary + '. Reloading…';
    setTimeout(() => location.reload(), 800);
  } catch (error) {
    backupStatus.textContent = error.message || 'Could not restore this backup.';
  }
});

refreshButtons();
try {
  const { applicant, answers, jobSearch, applications } = await chrome.storage.local.get([
    'applicant',
    'answers',
    'jobSearch',
    'applications',
  ]);
  for (const entry of answers ?? []) addAnswerRow(entry);
  targetRoles.value = (jobSearch?.roles ?? []).join('\n');
  skipCompanies.value = (jobSearch?.skipCompanies ?? []).join('\n');
  showApplications(applications ?? []);
  resume = applicant?.resume;
  for (const [key, input] of fields) input.value = applicant?.details?.[key] ?? '';
  const github = fields.get('github');
  const portfolio = fields.get('portfolio');
  if (!github.value && isGitHubProfile(portfolio.value)) {
    github.value = portfolio.value;
    portfolio.value = '';
  }
  primaryRole.current.checked = applicant?.details?.currentJob === true;
  primaryRole.startMonth.value = applicant?.details?.jobStartMonth ?? '';
  primaryRole.endMonth.value = applicant?.details?.jobEndMonth ?? '';
  primaryRole.endMonth.disabled = primaryRole.current.checked;
  primaryRole.description.value = applicant?.details?.jobDescription ?? '';
  chooseWorkModes(applicant?.details?.workMode, true);
  const skillGrid = document.querySelector('.skill-options');
  for (const skill of applicant?.customSkills ?? []) addSkillChoice(skillGrid, skill);
  for (const skill of applicant?.details?.skills ?? []) addSkillChoice(skillGrid, skill).checked = true;
  for (const entry of applicant?.workHistory ?? []) addWorkEntry(entry);
  for (const entry of applicant?.educationHistory ?? []) addEducationEntry(entry);
  showResume();
  ready = true;
  refreshButtons();
} catch {
  status.textContent = 'Could not load your saved profile. Reload this page to retry.';
}

function replaceImportedWork(roles, experience) {
  const primary = roles.find(({ current }) => current) ?? roles[0];
  fields.get('employer').value = primary.employer;
  fields.get('title').value = primary.title;
  fields.get('jobLocation').value = primary.location ?? '';
  fields.get('experience').value = experience ?? '';
  primaryRole.startMonth.value = primary.startMonth;
  primaryRole.endMonth.value = primary.endMonth;
  primaryRole.current.checked = primary.current;
  primaryRole.endMonth.disabled = primary.current;
  primaryRole.description.value = primary.description;
  workHistory.replaceChildren();
  workEntries.clear();
  for (const entry of roles) {
    if (entry !== primary) addWorkEntry(entry);
  }
}

async function importResume() {
  if (importButton.disabled) return;
  busy = true;
  refreshButtons();
  importStatus.textContent = 'Reading your PDF…';
  try {
    const file = upload.files[0];
    if (file && (file.size > 5_000_000 || file.size === 0)) {
      importStatus.textContent = 'Choose a nonempty PDF up to 5 MB.';
      return;
    }
    const data = file
      ? new Uint8Array(await file.arrayBuffer())
      : Uint8Array.from(atob(resume.base64), (character) => character.charCodeAt(0));
    const extracted = await readResume(data);
    const roles = suggestWorkHistory(extracted.lines);
    const suggestions = suggestProfile(extracted, roles);
    const education = suggestEducation(extracted.lines);
    const replacedSections = [];
    if (roles.length) {
      replaceImportedWork(roles, suggestions.experience);
      replacedSections.push('work experience');
    }
    if (education.length) {
      educationHistory.replaceChildren();
      educationEntries.clear();
      for (const [key] of sections.Education) fields.get(key).value = education[0][key] ?? '';
      for (const entry of education.slice(1)) addEducationEntry(entry);
      replacedSections.push('education');
    }
    let added = 0;
    let missing = 0;
    for (const [key, input] of fields) {
      if (selfIdentification.has(key)) continue;
      if (!input.value.trim() && suggestions[key]) {
        input.value = suggestions[key];
        added++;
      }
      const blank = !input.value.trim();
      input.classList.toggle('missing', blank);
      if (blank) missing++;
    }
    const skillGrid = document.querySelector('.skill-options');
    for (const skill of suggestSkills(extracted.lines)) {
      const input = addSkillChoice(skillGrid, skill);
      if (input.checked) continue;
      input.checked = true;
      added++;
    }
    if (![...workModes.values()].some((input) => input.checked)) {
      chooseWorkModes(suggestions.workMode);
      if ([...workModes.values()].some((input) => input.checked)) added++;
    }
    const missingArrangement = ![...workModes.values()].some((input) => input.checked);
    workArrangement.classList.toggle('missing', missingArrangement);
    if (missingArrangement) missing++;
    reviewedImport = true;
    const outcome = !extracted.lines.some((line) => line.trim())
      ? 'This PDF has no selectable text. Enter your details below.'
      : added
        ? 'Added ' + added + (added === 1 ? ' suggestion.' : ' suggestions.')
        : 'No new profile details were found.';
    const replacement = replacedSections.length ? 'Replaced ' + replacedSections.join(' and ') + ' in the editor.' : '';
    importStatus.textContent =
      [replacement, added || !replacement ? outcome : ''].filter(Boolean).join(' ') +
      (missing ? ' Fill in the highlighted fields that apply to you.' : '') +
      ' Review your details before saving.';
  } catch {
    importStatus.textContent = 'Could not read this PDF. Try an unlocked, text-based PDF or enter your details below.';
  } finally {
    busy = false;
    refreshButtons();
  }
}

upload.addEventListener('change', () => {
  if (upload.files.length) remove.checked = false;
  importStatus.textContent = '';
  refreshButtons();
  if (/\.pdf$/i.test(upload.files[0]?.name ?? '')) void importResume();
});
remove.addEventListener('change', () => {
  if (remove.checked) upload.value = '';
  refreshButtons();
});
importButton.addEventListener('click', importResume);

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!ready || busy) return;
  busy = true;
  refreshButtons();
  const details = Object.fromEntries([...fields].map(([key, input]) => [key, input.value.trim()]));
  details.currentJob = primaryRole.current.checked;
  details.jobStartMonth = primaryRole.startMonth.value;
  details.jobEndMonth = primaryRole.current.checked ? '' : primaryRole.endMonth.value;
  details.jobDescription = primaryRole.description.value;
  details.workMode = [...workModes].filter(([, input]) => input.checked).map(([value]) => value);
  details.skills = [...skillChoices.values()].filter(({ input }) => input.checked).map(({ value }) => value);
  const customSkills = [...skillChoices.values()]
    .map(({ value }) => value)
    .filter((value) => !commonSkills.includes(value));
  const workHistory = [...workEntries.values()]
    .map(({ inputs, current, description }) => ({
      ...Object.fromEntries([...inputs].map(([key, input]) => [key, input.disabled ? '' : input.value.trim()])),
      current: current.checked,
      description: description.value,
    }))
    .filter(
      ({ current, description, ...entry }) => current || description.trim() || Object.values(entry).some(Boolean),
    );
  const educationHistory = [...educationEntries.values()]
    .map((inputs) => Object.fromEntries([...inputs].map(([key, input]) => [key, input.value.trim()])))
    .filter((entry) => Object.values(entry).some(Boolean));
  try {
    const file = upload.files[0];
    let nextResume = remove.checked ? null : resume;
    if (file) {
      if (!/\.(pdf|docx?)$/i.test(file.name) || file.size > 5_000_000 || file.size === 0) {
        throw new Error('Choose a nonempty PDF, DOC or DOCX file up to 5 MB.');
      }
      const data = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(new Error('Could not read the résumé.'));
        reader.readAsDataURL(file);
      });
      const extension = file.name.toLowerCase().split('.').at(-1);
      const types = {
        pdf: 'application/pdf',
        doc: 'application/msword',
        docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      };
      nextResume = { name: file.name, type: types[extension], base64: data.split(',')[1] };
    }
    const answers = [...answerRows.values()]
      .map(({ questionInput, answerInput }) => ({
        question: questionInput.value.trim(),
        answer: answerInput.value.trim(),
      }))
      .filter(({ question, answer }) => question && answer);
    await chrome.storage.local.set({
      applicant: { details, workHistory, educationHistory, customSkills, resume: nextResume ?? null },
      answers,
      jobSearch: { roles: lines(targetRoles.value), skipCompanies: lines(skipCompanies.value) },
    });
    resume = nextResume;
    targetRoles.value = lines(targetRoles.value).join('\n');
    skipCompanies.value = lines(skipCompanies.value).join('\n');
    upload.value = '';
    showResume();
    status.textContent = 'Profile saved.';
  } catch (error) {
    status.textContent = error.message || 'Could not save the profile.';
  } finally {
    busy = false;
    refreshButtons();
  }
});
