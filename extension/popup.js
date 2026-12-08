import { readJobPage } from './content/page-context.js';
import { describeJob, findApplication, isSkipped, jobKey, today } from './shared/jobs.js';
import { missingJobLocations, readResume, suggestWorkHistory, withJobLocations } from './shared/resume.js';

const fill = document.querySelector('#fill');
const apply = document.querySelector('#apply');
const status = document.querySelector('#status');
const job = document.querySelector('#job');
const mark = document.querySelector('#mark');
const isWorkday = (url) => /^https:\/\/([^/]+\.)?(myworkdayjobs|myworkdaysite)\.com\//.test(url ?? '');
let tab;
let pageUrl;

document.querySelector('#profile').onclick = () => chrome.runtime.openOptionsPage();

try {
  [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (/^https?:\/\//.test(tab?.url ?? '')) {
    document.querySelector('#site').textContent = new URL(tab.url).hostname;
    fill.disabled = apply.disabled = false;
    pageUrl = tab.url;
    await showJob();
  }
} catch {
  status.textContent = 'Could not access the active tab.';
}

// Saved answers are keyed by question; a newer answer replaces an older one.
function mergeAnswers(answers, learned) {
  const normalize = (text) =>
    text
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
  const merged = [...answers];
  for (const entry of learned) {
    const index = merged.findIndex(({ question }) => normalize(question) === normalize(entry.question));
    if (index >= 0) merged[index] = { ...merged[index], answer: entry.answer };
    else merged.push(entry);
  }
  return merged;
}

// Tell the applicant if they already applied here or chose to skip this company.
async function showJob() {
  const { applications = [], jobSearch } = await chrome.storage.local.get(['applications', 'jobSearch']);
  const entry = findApplication(applications, pageUrl);
  let company = entry?.company;
  if (!company) {
    try {
      const [{ result }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: readJobPage });
      company = describeJob(result, pageUrl).company;
    } catch {
      company = '';
    }
  }
  const skipped = isSkipped(jobSearch, company);
  job.classList.toggle('warning', skipped || entry?.status === 'Submitted');
  job.textContent = [
    skipped ? company + ' is on your companies to skip.' : '',
    entry
      ? ({ Started: 'Started this application', Submitted: 'Applied' }[entry.status] ?? entry.status + ', added') +
        ' on ' +
        entry.date +
        '.'
      : '',
  ]
    .filter(Boolean)
    .join(' ');
  job.hidden = !job.textContent;
  mark.hidden = entry?.status !== 'Started';
}

// Add the job to the applications log, or update its status.
async function logApplication(url, submitted) {
  const { applications = [] } = await chrome.storage.local.get('applications');
  const entry = findApplication(applications, url);
  if (entry) {
    if (!submitted || entry.status !== 'Started') return;
    entry.status = 'Submitted';
    entry.date = today();
  } else {
    let page = {};
    try {
      [{ result: page }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: readJobPage });
    } catch {}
    applications.unshift({
      key: jobKey(url),
      url,
      ...describeJob(page ?? {}, url),
      date: today(),
      status: submitted ? 'Submitted' : 'Started',
    });
  }
  await chrome.storage.local.set({ applications });
}

mark.onclick = async () => {
  await logApplication(pageUrl, true);
  await showJob();
};

// Injects the content bundle into the target frames, then runs Alfred's form filler there.
async function runInPage(target, args) {
  await chrome.scripting.executeScript({ target, files: ['dist/content.js'] });
  return chrome.scripting.executeScript({
    target,
    func: (...args) => globalThis.Alfred?.runApplication(...args),
    args,
  });
}

const maxSteps = 15;
// Sites the applicant must allow before Alfred can read an embedded application form.
let pendingOrigins = [];

// Many career sites embed the form from another site (for example Greenhouse) in an iframe.
// Find the one frame that holds the application form, asking for access to embedded sites once.
async function findFormFrame(quiet = false) {
  const probe = async () =>
    (await runInPage({ tabId: tab.id, allFrames: true }, [{ details: {} }, false, '', { probe: true }])).filter(
      ({ result }) => result,
    );
  let frames = await probe();
  let found = frames.filter(({ result }) => result.state === 'found');
  if (!found.length) {
    const origins = [
      ...new Set(
        frames
          .flatMap(({ result }) => result.frames ?? [])
          .filter((src) => /^https:\/\//.test(src))
          .map((src) => new URL(src).origin + '/*'),
      ),
    ];
    const missing = [];
    for (const origin of origins) if (!(await chrome.permissions.contains({ origins: [origin] }))) missing.push(origin);
    if (missing.length) {
      let granted = false;
      try {
        granted = await chrome.permissions.request({ origins: missing });
      } catch {
        pendingOrigins = missing;
        status.textContent =
          'This form is embedded from ' +
          missing.map((origin) => new URL(origin.slice(0, -2)).hostname).join(', ') +
          '. Click Fill again and allow Alfred to read it.';
        return null;
      }
      if (!granted) {
        status.textContent = 'Alfred needs access to the embedded application form to fill it.';
        return null;
      }
      frames = await probe();
      found = frames.filter(({ result }) => result.state === 'found');
    }
  }
  if (found.length === 1) return { frameId: found[0].frameId, url: found[0].result.url };
  if (quiet) return null;
  status.textContent = found.length
    ? 'More than one possible application form was found.'
    : frames.find(({ frameId }) => frameId === 0)?.result.message ||
      'No supported application form was found. Try again once the application fields are visible.';
  return null;
}

async function run(submit) {
  // Ask for sites found on the previous click first, while the click still counts as a user gesture.
  if (pendingOrigins.length) {
    const origins = pendingOrigins;
    pendingOrigins = [];
    try {
      await chrome.permissions.request({ origins });
    } catch {}
  }
  fill.disabled = apply.disabled = true;
  status.textContent = 'Checking application…';
  try {
    let { applicant, answers: storedAnswers } = await chrome.storage.local.get(['applicant', 'answers']);
    let answers = storedAnswers ?? [];
    if (!applicant || (!applicant.resume && !Object.values(applicant.details ?? {}).some(Boolean))) {
      status.textContent = 'Save your applicant profile first.';
      return;
    }
    // Profiles saved before job locations existed: take them from the saved résumé once.
    if (applicant.resume?.base64 && missingJobLocations(applicant)) {
      try {
        const bytes = Uint8Array.from(atob(applicant.resume.base64), (character) => character.charCodeAt(0));
        const updated = withJobLocations(applicant, suggestWorkHistory((await readResume(bytes)).lines));
        if (updated) {
          applicant = updated;
          await chrome.storage.local.set({ applicant });
        }
      } catch {}
    }
    const details = applicant.details ?? {};
    for (let step = 1; step <= maxSteps; step++) {
      // After a step, the next page may still be loading: give it a few seconds.
      let result;
      const patient = step > 1 || isWorkday(tab.url);
      for (let attempt = 0; attempt < (patient ? 8 : 1) && !result; attempt++) {
        if (attempt) await new Promise((resolve) => setTimeout(resolve, 1000));
        try {
          const frame = await findFormFrame(patient && attempt < 7);
          if (!frame) {
            if (!patient || attempt === 7) return;
            continue;
          }
          [{ result }] = await runInPage({ tabId: tab.id, frameIds: [frame.frameId] }, [
            {
              details,
              resume: applicant.resume,
              workHistory: applicant.workHistory ?? [],
              educationHistory: applicant.educationHistory ?? [],
            },
            submit,
            frame.url,
            {
              answers,
              continuing: step > 1,
              employers: [details.employer, ...(applicant.workHistory ?? []).map((entry) => entry.employer)].filter(
                Boolean,
              ),
            },
          ]);
        } catch (error) {
          // The page navigated while Alfred was running; try again on the new page.
          if (!patient) throw error;
        }
      }
      if (!result) {
        status.textContent = 'The page did not finish loading. Run Alfred again.';
        return;
      }
      if (result.learned?.length) {
        answers = mergeAnswers(answers, result.learned);
        await chrome.storage.local.set({ answers });
      }
      status.textContent = (step > 1 ? 'Step ' + step + ': ' : '') + result.message;
      if (result.state !== 'error' && step === 1) await logApplication(pageUrl, false);
      if (result.state === 'submitted') await logApplication(pageUrl, true);
      if (result.state !== 'advanced') {
        await showJob();
        return;
      }
      if (step === maxSteps)
        status.textContent += ' Stopped after ' + maxSteps + ' steps. Run Alfred again to continue.';
    }
  } catch {
    status.textContent = 'Could not complete this action. Check the application page before retrying.';
  } finally {
    fill.disabled = apply.disabled = false;
  }
}

fill.onclick = () => run(false);
apply.onclick = () => run(true);
