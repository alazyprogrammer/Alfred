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

async function run(submit) {
  fill.disabled = apply.disabled = true;
  status.textContent = 'Checking application…';
  try {
    const { applicant } = await chrome.storage.local.get('applicant');
    const { ethnicity, gender, militaryService, disability, ...details } = applicant?.details ?? {};
    if (!applicant || (!applicant.resume && !Object.values(details).some(Boolean))) {
      status.textContent = 'Save your applicant profile first.';
      return;
    }
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id }, func: runApplication,
      args: [{ details, resume: applicant.resume }, submit, tab.url],
    });
    status.textContent = result;
  } catch {
    status.textContent = 'Could not complete this action. Check the application page before retrying.';
  } finally {
    fill.disabled = apply.disabled = false;
  }
}

fill.onclick = () => run(false);
apply.onclick = () => run(true);
