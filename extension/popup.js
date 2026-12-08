import { runApplication } from './application.js';

const fill = document.querySelector('#fill');
const apply = document.querySelector('#apply');
const status = document.querySelector('#status');
let tab;

document.querySelector('#profile').onclick = () => chrome.runtime.openOptionsPage();

try {
  [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (/^https?:\/\//.test(tab?.url ?? '')) {
    document.querySelector('#site').textContent = new URL(tab.url).hostname;
    fill.disabled = apply.disabled = false;
  }
} catch {
  status.textContent = 'Could not access the active tab.';
}

// Saved answers are keyed by question; a newer answer replaces an older one.
function mergeAnswers(answers, learned) {
  const normalize = (text) => text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const merged = [...answers];
  for (const entry of learned) {
    const index = merged.findIndex(({ question }) => normalize(question) === normalize(entry.question));
    if (index >= 0) merged[index] = { ...merged[index], answer: entry.answer };
    else merged.push(entry);
  }
  return merged;
}

const maxSteps = 15;

async function run(submit) {
  fill.disabled = apply.disabled = true;
  status.textContent = 'Checking application…';
  try {
    const { applicant, answers: storedAnswers } = await chrome.storage.local.get(['applicant', 'answers']);
    let answers = storedAnswers ?? [];
    const { ethnicity, gender, militaryService, disability, ...details } = applicant?.details ?? {};
    if (!applicant || (!applicant.resume && !Object.values(details).some(Boolean))) {
      status.textContent = 'Save your applicant profile first.';
      return;
    }
    for (let step = 1; step <= maxSteps; step++) {
      const { url } = await chrome.tabs.get(tab.id);
      const [{ result }] = await chrome.scripting.executeScript({
        target: { tabId: tab.id }, func: runApplication,
        args: [{ details, resume: applicant.resume }, submit, url, { answers, continuing: step > 1 }],
      });
      if (result.learned?.length) {
        answers = mergeAnswers(answers, result.learned);
        await chrome.storage.local.set({ answers });
      }
      status.textContent = (step > 1 ? 'Step ' + step + ': ' : '') + result.message;
      if (result.state !== 'advanced') return;
      if (step === maxSteps) status.textContent += ' Stopped after ' + maxSteps + ' steps. Run Alfred again to continue.';
    }
  } catch {
    status.textContent = 'Could not complete this action. Check the application page before retrying.';
  } finally {
    fill.disabled = apply.disabled = false;
  }
}

fill.onclick = () => run(false);
apply.onclick = () => run(true);
