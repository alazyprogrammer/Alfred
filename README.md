<img src="assets/logo.svg" alt="Alfred" width="360">

# Alfred for Chrome

Alfred saves your résumé, contact and address details, recent work, and job preferences. Open an employer’s application form, then click Alfred in the Chrome toolbar. **Fill application** enters saved values in recognized empty fields. **Fill and submit** also clicks the employer’s submit button when Alfred recognizes a single compatible form and its required fields pass validation.

## Multi-step applications and screening answers

Starting in 0.4.0, **Fill application** works through multi-step applications such as LinkedIn Easy Apply. On each step Alfred fills what it knows, chooses **Next**, **Continue** or **Review**, and runs again on the new step. It stops when:

- a required question has no saved answer. Alfred highlights the questions it could not answer. Answer them on the page and run Alfred again: it saves your answers and continues.
- it reaches the final step. Review the application and submit it yourself. Alfred never submits a multi-step application.
- a step does not move on, for example because the site shows a validation error.

Alfred also answers employer questions such as "Will you require visa sponsorship?" or "How many years of experience do you have with Java?" from **Screening answers** in your profile. It matches questions with slightly different wording, and leaves a question for you when it is not confident. You can review, edit and remove saved answers in the profile editor.

## Job search and applications

The profile page has a **Job search** section for your target roles and companies to skip. When Alfred fills an application, it adds the job to **Applications** on the profile page with the status Started. Use **Mark as submitted** in the popup after you submit, or change the status on the profile page. The popup warns you when you open a job you already applied to or a company on your skip list.

**Export job search** saves `alfred-job-search.json` to your Downloads folder. It holds your job search, preferences and applications, and leaves out your contact details and résumé, so you can share it with an assistant that finds jobs for you.

## Backup

Alfred keeps everything in this Chrome profile, and removing Alfred deletes it. On the profile page, **Back up everything** saves `alfred-backup-<date>.json` to your Downloads folder with your profile, résumé, screening answers, job search and applications. **Restore from backup** loads it again, for example after reinstalling Alfred or on another computer. The backup includes your contact details and résumé, so keep it private.

## Development

Run `npm install` once. The content script is written as modules in `extension/content` and `extension/shared` and bundled into `extension/dist/content.js`, which is committed so the `extension` folder loads as is.

- `npm run build` rebuilds the bundle. Run it before reloading the extension (`npm run watch` rebuilds on save).
- `npm test` runs the unit tests in `test/unit`.
- `npm run check` runs Biome, the type check, the unit tests, and fails if the bundle is out of date.

## Chrome Web Store

- `npm run package` checks the bundle and writes `dist/alfred-<version>.zip` for upload. Raise `version` in `extension/manifest.json` for every upload.
- `store/listing.md` has the listing text, permission justifications and privacy answers. `PRIVACY.md` is the privacy policy.
- `assets/` holds the icon and logo sources: `icon.svg` (48 and 128 px), `icon-small.svg` (32 px) and `icon-16.svg` (16 px). Store images in `store/` are made from `store/images.html` with fake data.

## Test pages

`test/pages/multistep.html`, `singlepage.html`, `combobox.html` (Greenhouse-style dropdowns), `common-questions.html`, `self-identification.html`, `embedded.html`, `workday.html`, `ashby.html`, `lever.html` and `oracle.html` are local practice forms. `test/pages/extension-pages.html?page=profile` (or `?page=popup`) opens the extension's own pages with stand-in Chrome APIs. Serve the project folder (for example `python3 -m http.server 8766`) and open them at `http://127.0.0.1:8766/test/pages/`. They import `extension/content/application.js` directly and do not send data anywhere.

## Install locally

1. Open `chrome://extensions` in Google Chrome.
2. Turn on **Developer mode** and click **Load unpacked**.
3. Select the `extension` folder in this project.
4. Open Alfred and choose **Edit applicant profile**. Add your details and résumé, then click **Save profile**.

## Compatibility and storage

Alfred works on conventional, single-page HTML application forms in the active tab. Review any questions Alfred leaves empty. Multi-step workflows, embedded forms, custom widgets, required attestations, and CAPTCHAs may need your input. The employer’s page confirms whether an application was accepted. Job discovery and background applications are outside this version’s workflow.

The profile and résumé stay in Chrome’s local extension storage. Alfred only accesses the current site when invoked from the toolbar. Filling a form puts your saved details on that site, where its scripts can read them. Removing the extension deletes its local storage.

## Import a PDF résumé

Select a PDF in the profile editor to extract suggestions automatically, or click **Read PDF résumé** for a previously saved file. Alfred fills empty fields, preserves your existing entries, and highlights gaps. Review the suggestions, enter any missing information that applies, then click **Save profile**.

PDF parsing runs on your device using the bundled Mozilla PDF.js 6.5.438 library (Apache-2.0). Text-based PDFs work best. Scanned PDFs need OCR before import, and DOC and DOCX files can still be saved as attachments.

## LinkedIn Easy Apply investigation

On 2026-12-07, tested the first Contact info step for [project44 — Software Engineer 2](https://www.linkedin.com/jobs/view/4424839439/) in desktop Chrome. The application was at 25% and showed required phone country code, mobile number, and email controls. The available progression button was **Next**. The investigation ended on that step before entering any answers or submitting an application.

XPath results from the Chrome DevTools Elements search:

| XPath | Matches |
| --- | ---: |
| `//dialog[@open]` | 1 |
| `//button[normalize-space(.)='Next' or @aria-label='Next']` | 2 |
| `//dialog[@open]//button[normalize-space(.)='Next' or @aria-label='Next']` | 1 |
| `//dialog[@open]//input[@type='tel']` | 1 |
| `//input[@type='tel']/ancestor::form[1]` | 0 |
| `//dialog[@open]//button[normalize-space(.)='Submit application']` | 0 |

At the time of the investigation, Alfred looked for a native form or a container around a final application button. Those signals were missing on this step.

Starting in 0.3.14, Alfred scopes autofill to the active application dialog and matches fields by label and type. If a country code selector provides a match for the saved international phone number, Alfred can fill the dialing code and local number separately. Review the filled fields, use the site's **Next** or **Review** button, then run **Fill application** again on the new step. Submit from the employer's final review screen. A disposable Chrome test verified this flow across contact, résumé, and final review steps. Later steps on the live project44 listing still need verification.

## License

MIT. See [LICENSE](LICENSE).
