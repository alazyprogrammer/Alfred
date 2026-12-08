# Chrome Web Store listing

Upload `dist/alfred-<version>.zip` (made by `npm run package`) in the
[Chrome Web Store developer dashboard](https://chrome.google.com/webstore/devconsole), then fill in the tabs below.

## Store listing

**Name:** Alfred — Job Applications

**Summary (132 characters max):**
Fills long job application forms from your saved profile, remembers screening answers and tracks every job you apply to.

**Description:**

Alfred is your butler for job hunting. Save your details once and let Alfred fill in long application forms, page by
page, while you stay in charge.

What Alfred does
• Fills application forms from your profile: contact details, address, work history, education, skills and links.
• Works with Workday's multi-step applications and the forms on most career sites.
• Imports your work history and skills from a PDF résumé.
• Answers common screening questions from your profile, and remembers new answers you give.
• Highlights the questions it cannot answer, so you never miss a required field.
• Keeps a log of the jobs you start and submit, with status, export and backup.

You stay in charge
• Alfred fills forms when you click. Nothing is submitted without your click.
• It never stores passwords and never accepts terms or agreements for you.
• Your data stays in your browser. Alfred has no servers, analytics or tracking.

**Category:** Productivity (Workflow & Planning)
**Language:** English

**Images:**
- Store icon: `extension/icons/icon128.png`
- Screenshots (1280×800): `store/screenshot-1.png`, `store/screenshot-2.png`, `store/screenshot-3.png`
- Small promo tile (440×280): `store/promo-small.png`
- Marquee promo tile (1400×560): `store/promo-marquee.png`

## Privacy practices

**Single purpose:** Fill job application forms from the user's saved profile and keep a log of the applications.

**Permission justifications:**
- activeTab: Reads and fills the application form on the current tab when the user clicks Fill application.
- scripting: Injects Alfred's form-filling script into the current tab when the user clicks Fill application.
- storage: Saves the user's profile, screening answers and application log locally in the browser.
- Host permissions (optional, https://*/*): Requested at runtime only when an application form is embedded from
  another site, so Alfred can fill that embedded form. The user can refuse.

**Remote code:** No. All code is in the package.

**Data usage:** Declare Personally identifiable information, Location (address) and Website content (form
questions). Certify that the data is not sold, not used for purposes unrelated to the single purpose, and not used
for creditworthiness or lending.

**Privacy policy URL:** https://github.com/alazyprogrammer/Alfred/blob/main/PRIVACY.md
