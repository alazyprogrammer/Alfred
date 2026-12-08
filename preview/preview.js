const profile = document.querySelector('#profile');
const popup = document.querySelector('#popup');
const practice = document.querySelector('#practice');
const application = document.querySelector('#application');
const profileButton = document.querySelector('#show-profile');
const applicationButton = document.querySelector('#show-application');
const status = document.querySelector('#preview-status');

function showProfile(show) {
  profile.hidden = !show;
  application.hidden = show;
  profileButton.classList.toggle('secondary', !show);
  applicationButton.classList.toggle('secondary', show);
  profileButton.setAttribute('aria-pressed', show);
  applicationButton.setAttribute('aria-pressed', !show);
}
profileButton.onclick = () => showProfile(true);
applicationButton.onclick = () => showProfile(false);

function previewStorage() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('alfred-preview', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('settings');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
  });
}

try {
  const db = await previewStorage();
  function query(mode, run) {
    return new Promise((resolve, reject) => {
      const transaction = db.transaction('settings', mode);
      const request = run(transaction.objectStore('settings'));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => reject(transaction.error);
    });
  }
  window.alfredPreview = {
    storage: { local: {
      get: async (key) => ({ [key]: await query('readonly', (store) => store.get(key)) }),
      set: ({ applicant }) => query('readwrite', (store) => store.put(applicant, 'applicant')),
    } },
    tabs: { query: async () => [{ id: 1, url: practice.contentWindow.location.href }] },
    runtime: { openOptionsPage: () => showProfile(true) },
    scripting: { executeScript: async ({ args }) => [{
      result: await practice.contentWindow.runAlfredPreview(...args),
    }] },
  };

  async function loadExtensionPage(frame, file) {
    const response = await fetch('/alfred-extension/' + file, { cache: 'no-store' });
    if (!response.ok) throw new Error('Could not open ' + file);
    const html = await response.text();
    frame.srcdoc = html.replace('<head>', '<head><base href="/alfred-extension/">'
      + '<script>Object.assign(window.chrome ??= {}, parent.alfredPreview)</script>');
  }

  function enablePractice() {
    const script = practice.contentDocument.createElement('script');
    script.type = 'module';
    script.textContent = 'import { runApplication } from "/alfred-extension/application.js";'
      + 'window.runAlfredPreview = runApplication;';
    practice.contentDocument.head.append(script);
  }
  practice.addEventListener('load', enablePractice);
  if (practice.contentDocument.readyState === 'complete') enablePractice();
  await Promise.all([loadExtensionPage(profile, 'profile.html'), loadExtensionPage(popup, 'popup.html')]);
} catch (error) {
  status.textContent = 'Could not load the preview. ' + error.message;
}
