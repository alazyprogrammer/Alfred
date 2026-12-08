# Alfred architecture

Status: design accepted, revision 3, decisions D1–D5 confirmed. It covers how Alfred is structured so that new job sites, field widgets,
question rules and sign-in flows can be added without rewriting what already works. Section 15 records the
review findings behind this revision.

## 1. Goals and non-goals

Goals:

- **Add a site without touching the engine.** Workday, iCIMS, Oracle and SuccessFactors are adapters, not branches.
- **Keep running through interruptions.** Sign-in, verification codes and questions only the applicant can answer
  pause a session, and the session resumes, by itself where the page changes or on Continue where it does not.
- **Pure logic, tested without a browser.** Question matching and option choosing are plain functions with unit tests.
- **Secure by construction.** Alfred never stores, reads or sends a password, code or token, and never answers consent.

Non-goals:

- A server, or any data leaving the applicant's Chrome profile.
- Non-English portals. Labels and rules are English; an adapter can match on a site's automation ids instead.
- Submitting on multi-step portals. Alfred stops at their Review page (decision D3).

## 2. Constraints that shape the design

| Constraint | Consequence |
|---|---|
| `executeScript({ func })` serializes one function, so injected code cannot import. That is why today's `application.js` is a single 1,000-line function | Content code is written as modules and bundled into `dist/content.js` (decision D1) |
| The popup closes as soon as the applicant clicks the page | The UI is the **side panel**, and the session lives in the **service worker** (decision D4) |
| The MV3 service worker stops after ~30 s idle | Session state is persisted in `chrome.storage.session` on every transition, and every handler reloads it |
| `activeTab` survives same-origin navigation but is revoked on cross-origin navigation (careers.company.com → company.wd5.myworkdayjobs.com) | A durable **grant per portal origin**, requested once from a click (section 7.2) |
| `tabs.onUpdated` only reports URLs with the `tabs` permission ("Read your browsing history" warning) or a host grant | Page changes come from Alfred's own **PageWatcher** in the tab, plus the permission-free `status: complete` |
| A click that loads a new page destroys the script that made it, so `executeScript` rejects | A step **never awaits after a navigating click**. It returns `navigating`, and the session waits for the page to settle |
| Single-page apps (Workday) render steps after spinners | Each adapter declares when its page is **ready**, and the engine waits for that before reading questions |
| Pages are hostile input | Page text is only ever *matched*. It never selects code paths beyond the adapter and matcher rules, and never reaches storage except as learned answers |
| Credentials belong to Chrome or Google Password Manager | Alfred fills an email at most. Drivers refuse `input[type=password]` |

## 3. Overview

```mermaid
flowchart LR
  subgraph UI[Extension pages]
    SP[Side panel<br/>status, Continue, Stop, Allow site]
    PR[Profile page]
  end
  subgraph BG[Service worker]
    SM[SessionManager<br/>state machine per tab]
    INJ[Injector<br/>frames, site access]
    LOG[StepLog]
    Q[(Write queue)]
  end
  subgraph CT[Content bundle: dist/content.js]
    EN[StepEngine]
    AUTH[AuthGate]
    PW[PageWatcher]
    REG[AdapterRegistry]
    AD[Site adapters]
    WD[Widget drivers]
  end
  subgraph SH[Shared, DOM-free, bundled into content and used by pages]
    RES[AnswerResolver chain]
    CM[ChoiceMatcher]
    CP[ConsentPolicy]
    DATA[Aliases, intents, groups, degrees]
  end
  ST[(chrome.storage<br/>via repositories)]

  SP -- commands --> SM
  SM -- session/updated --> SP
  PW -- page/changed --> SM
  SM --> INJ --> EN
  SM --> LOG
  EN --> REG --> AD --> WD
  EN --> AUTH
  EN --> RES --> DATA
  EN --> CP
  WD --> CM --> DATA
  SM --> Q --> ST
  PR --> Q
```

## 4. Components

Each component has one reason to change.

| Component | Where | Responsibility | Changes when |
|---|---|---|---|
| **SessionManager** | background | One session per tab as a state machine (section 6). Decides the next action and records results | The session flow changes |
| **Injector** | background | Finds the frame that holds the application, checks site access, injects the bundle, runs one step | Frame or permission handling changes |
| **StepLog** | background | What each step did (filled 13, waited for sign-in), without answer values. Shown in the side panel and copied into bug reports | What is worth showing |
| **Write queue** | background | Serializes every storage write, so two tabs cannot overwrite each other's saved answers | Never in practice |
| **StepEngine** | content | Runs one step: wait until ready, classify, dispatch (section 5.3) | The step contract changes |
| **AuthGate** | content | Recognises sign-in, create-account and verification pages, fills the email, and reports what the applicant must do | Sign-in patterns change |
| **PageWatcher** | content | Injected while a session waits. Reports `page/changed` when the URL or page kind changes (MutationObserver, debounced 500 ms) | What counts as a page change |
| **AdapterRegistry** | content | Picks the adapter with the highest specificity whose `matches` is true. The generic adapter always matches, at specificity 0 | Only its registration list changes |
| **Site adapters** | content | One site's structure: page kinds, readiness, questions, repeating sections, how to advance | That site changes |
| **Widget drivers** | content | Read and write one kind of control | That control kind changes |
| **AnswerResolver chain** | shared | Question → answer from the profile and saved answers (section 5.4) | Answer rules change |
| **ChoiceMatcher** | shared | Answer → one option (section 5.5) | Matching rules change |
| **ConsentPolicy** | shared | Is this question an agreement, consent, attestation or signature? Those are never answered or learned | What counts as consent |
| **Repositories** | shared | The only code that reads or writes `chrome.storage`, with schema versions and migrations | Storage schema changes |
| **Side panel** | UI | Shows the session for the active tab and sends commands. No logic | The UI changes |

## 5. Contracts

Types are JSDoc, checked with `// @ts-check` (decision D2).

### 5.1 Page and site

```js
/** @typedef {'posting' | 'apply-choice' | 'sign-in' | 'create-account' | 'verification'
 *   | 'step' | 'review' | 'confirmation' | 'unknown'} PageKind */

/**
 * What adapters see. Built once per step by the engine.
 * @typedef {object} PageContext
 * @property {Document} document
 * @property {URL} url
 * @property {Element} root          the part of the page that holds the application (dialog, form or app container)
 */

/**
 * One site's knowledge. The engine only talks to this interface.
 * @typedef {object} SiteAdapter
 * @property {string} id                                          'generic', 'workday'
 * @property {number} specificity                                 the generic adapter is 0
 * @property {(page: PageContext) => boolean} matches
 * @property {(page: PageContext) => PageKind} classify
 * @property {(page: PageContext) => boolean} [isReady]           default: no DOM change for 300 ms
 * @property {(page: PageContext) => Question[]} questions        every question on the step, sections included
 * @property {(page: PageContext) => RepeatingSection[]} [sections]
 * @property {(page: PageContext) => Promise<StepOutcome>} advance   Next, Continue, Save and Continue
 * @property {(page: PageContext) => Promise<StepOutcome>} [start]   posting and apply-choice pages
 * @property {boolean} [canSubmit]                                true only for single-page forms (decision D3)
 */

/**
 * A repeating block such as Work Experience. The engine adds entries until there are enough, then answers each
 * entry's questions from that entry. Questions inside a section are excluded from the general pass.
 * @typedef {object} RepeatingSection
 * @property {'work' | 'education' | 'website'} source       which profile list fills it
 * @property {() => Element[]} entries                       the current entry containers, in order
 * @property {() => Promise<boolean>} add                    adds one entry; false if it could not
 * @property {(entry: Element) => Question[]} questions
 * @property {(question: Question, item: object) => Answer | undefined} answer   maps "Job Title" → item.title
 */
```

### 5.2 Questions, widgets and answers

```js
/**
 * A question on the page, bound to the driver that reads and writes its control.
 * @typedef {object} Question
 * @property {string} text              the label as the applicant sees it, without the required marker
 * @property {boolean} required
 * @property {Element} container        highlighted when the applicant must answer
 * @property {WidgetDriver} driver
 * @property {string} [profileKey]      when the adapter knows the field ('firstName', 'postalCode')
 */

/**
 * Reads and writes one kind of control. Every driver keeps the same promises, so the engine treats them alike:
 * write() never overwrites a value, never guesses (it returns false instead), and never touches password inputs.
 * @typedef {object} WidgetDriver
 * @property {string} kind              'text', 'native-select', 'radio-group', 'checkbox-group', 'react-select',
 *                                      'workday-list', 'workday-search', 'date-parts', 'file-upload'
 * @property {(container: Element) => boolean} detects
 * @property {(container: Element) => string} read
 * @property {(container: Element, answer: Answer, choose: ChoiceMatcher) => Promise<boolean>} write
 */

/** @typedef {{ value: string | boolean, source: 'saved' | 'profile' | 'rule' | 'similar', loose?: boolean }} Answer */
/** @typedef {{ question: string, answer: string }} SavedAnswer */

/**
 * What resolvers may use. Built by the engine from the session input.
 * @typedef {object} AnswerContext
 * @property {object} profile           the applicant's details
 * @property {SavedAnswer[]} saved
 * @property {string[]} employers       current and past, for "Have you worked here before?"
 * @property {string} company           this application's company
 */

/** @typedef {(question: Question, context: AnswerContext) => Answer | undefined} AnswerResolver */
/** @typedef {(options: string[], answer: Answer) => number | undefined} ChoiceMatcher   index of the one match */
```

### 5.3 Step outcome and dispatch

```js
/** @typedef {'sign-in' | 'create-account' | 'verification' | 'questions' | 'agreement' | 'page-error' | 'not-ready'} WaitReason */

/**
 * What a step reports to the session.
 * @typedef {{ kind: 'advanced', filled: number, learned: SavedAnswer[], navigating: boolean }
 *   | { kind: 'waiting', reason: WaitReason, message: string, filled: number, learned: SavedAnswer[] }
 *   | { kind: 'review', filled: number, learned: SavedAnswer[] }
 *   | { kind: 'confirmation' }
 *   | { kind: 'stopped' }
 *   | { kind: 'error', message: string }} StepOutcome
 */
```

`StepEngine.runStep(input)` waits for `isReady` (up to 10 s, else `waiting: not-ready`), classifies the page and dispatches:

| PageKind | Handler | Outcome |
|---|---|---|
| posting, apply-choice | `adapter.start`: click Apply, choose Apply Manually | `advanced`, `navigating: true` |
| sign-in, create-account, verification | `AuthGate` (section 7) | `waiting` |
| step | 1. learn answers to questions highlighted last time<br/>2. fill repeating sections<br/>3. fill the other questions, twice, because a country choice can add questions<br/>4. highlight required questions still empty, or call `adapter.advance` | `waiting: questions` or `agreement`, or `advanced` |
| review | nothing to fill | `review` |
| confirmation | nothing to fill | `confirmation` |
| unknown | nothing to fill | `error` with the reason |

**Stop.** The service worker sets `globalThis.Alfred.stopRequested` through a one-line injection. The engine checks it
between questions and returns `stopped`. A step never stops halfway through writing one control.

### 5.4 Answer resolution (chain of responsibility)

```mermaid
flowchart LR
  Q[Question] --> A[SavedExact] --> B[AdapterProfileKey] --> C[ProfileAlias] --> D[IntentRules] --> E[SavedSimilar] --> X[none:<br/>ask the applicant]
```

- ConsentPolicy runs first. A consent question never enters the chain.
- Each resolver is a pure function in its own module. A new rule is a new resolver or an entry in `intents.js`, with a unit test.
- **SavedExact comes first on purpose:** an answer the applicant typed for this exact question is their deliberate choice.
- **Learning policy:** Alfred learns an answer only for a question nothing in the chain could answer, and never for
  consent. So a learned answer never shadows a profile field, and editing the profile always takes effect.

### 5.5 Choosing an option (ordered strategies)

`ChoiceMatcher` tries matchers in order. The first matcher that matches exactly one option wins, and a matcher
that matches several makes the result "no choice", never a guess.

exact → prefix → yes/no first word → numeric range → synonym (male/man) → broader group (ethnicity) → degree level →
statement polarity ("I am not a protected veteran") → whole-word containment. With `loose` (referral source, city),
the first prefix match is accepted.

Each matcher is `(optionText, answer) => boolean`. The groups and levels are data files (`ethnic-groups.js`,
`degree-levels.js`). Matchers that use them run only for the matching profile field, so "English" for a language
question never becomes "White".

## 6. Session

```mermaid
stateDiagram-v2
  [*] --> Idle
  Idle --> Running: Fill
  Running --> Settling: advanced
  Settling --> Running: page settled
  Settling --> Waiting: not settled in 20 s
  Running --> Waiting: waiting
  Waiting --> Running: auth page left (automatic)
  Waiting --> Running: Continue
  Running --> Review: review
  Review --> Done: confirmation seen
  Running --> Failed: error
  Running --> Idle: Stop
  Settling --> Idle: Stop
  Waiting --> Idle: Stop
  Review --> Idle: Stop
  Failed --> Idle: Fill again
  Done --> [*]
```

- **Settling** waits for `page/changed` or `status: complete`, then for the adapter to be ready.
- **Automatic resume** applies only to `sign-in`, `create-account` and `verification`: every `page/changed` triggers a
  re-classify, and once the page is no longer an auth page the next step runs. Questions and agreements resume on
  **Continue**, because typing into a field does not change the page.
- **Loop guard:** if two consecutive steps report the same page signature (URL, step name, question count),
  the session moves to `Waiting: page-error` instead of spinning.
- **Persistence:** `{ tabId, state, reason, site, company, step, signature, updatedAt }` goes to
  `chrome.storage.session` on every transition, so a restarted service worker resumes.
- **Tabs and the side panel:** sessions are per tab. The side panel is per window and shows the active tab's session.
  Switching tabs switches what the panel shows. Closing a tab ends its session.
- **Side effects of transitions:** the first `Running` logs the application as Started, and `Done` marks it Submitted.
  Learned answers are saved through the write queue after every step.

## 7. Sign-in, consent and site access

### 7.1 Rules

1. Alfred never stores, reads, logs or sends a password, verification code or token. Drivers refuse
   `input[type=password]`, and a unit test asserts it.
2. **Sign in:** Alfred fills the email from the profile, focuses the password field and waits. Chrome or Google
   Password Manager supplies the password, and the applicant clicks Sign In.
3. **Create account:** Alfred fills the email and asks the applicant to use Chrome's "Suggest strong password",
   which saves it to Google Password Manager.
4. **Single sign-on:** if the page offers Sign in with Google or LinkedIn, the side panel says so. The consent click is the applicant's.
5. **Verification codes, magic links, CAPTCHAs:** Alfred waits, and resumes when the page moves on.
6. **Consent:** agreements, "I certify…", acknowledgements and e-signatures are never answered, ticked or learned.
7. **Accounts list:** when a session leaves an auth page for an application step, AccountsRepository records
   `{ origin, email, method }`, where method is `email`, or `sso` if the tab went through a Google or LinkedIn sign-in page.
   It holds no secrets. Next time, AuthGate tells the applicant "You have an account here" instead of suggesting Create Account.

Detection is generic first (a visible password field, sign-in or create-account headings and buttons, single sign-on
buttons, one-time code inputs), with adapter hints on top (Workday's `signInContent`).

### 7.2 Site access

- The first Fill on a tab uses `activeTab`.
- When the application lives on another origin (a careers site that hands off to Workday, or a form embedded from
  Greenhouse), the side panel shows **Allow Alfred on company.wd5.myworkdayjobs.com**. The click calls
  `chrome.permissions.request` for exactly that origin. It is a user gesture in an extension page, so Chrome shows its own prompt.
- Grants are listed on the profile page and can be removed there. The manifest declares `https://*/*` as optional
  only. Alfred never requests all sites at once.

### 7.3 Data given to the page

The bundle runs in Chrome's isolated world, so page scripts cannot read Alfred's variables. The session input
contains the profile, saved answers and employers. The résumé file goes only to `step` pages, because it is needed
only when an upload field exists and posting and sign-in pages never have one.

## 8. Storage

| Repository | Area and key | Contents | In backups |
|---|---|---|---|
| ProfileRepository | local `applicant` | details, work and education history, résumé; `schemaVersion` | yes |
| AnswersRepository | local `answers` | saved answers, merged by normalized question | yes |
| JobSearchRepository | local `jobSearch` | target roles, companies to skip | yes |
| ApplicationsRepository | local `applications` | the applications log | yes |
| AccountsRepository | local `accounts` | `{ origin, email, method, createdAt }`, no secrets | yes |
| SessionStore | session `sessions` | live sessions and their step logs | no |

Migrations run on read and are written back through the write queue. Each migration is a pure function `(v_n) => v_n+1` with a unit test.

## 9. Messages

One handler per type, in `background/messages.js`. Every message is validated, and unknown types are ignored.

| From → to | Type | Payload |
|---|---|---|
| Side panel → background | `session/start` | `{ tabId, submit }` |
| Side panel → background | `session/continue`, `session/stop` | `{ tabId }` |
| Side panel → background | `site/allow` | `{ tabId, origin }` (the panel calls `permissions.request` itself, then reports) |
| Background → side panel | `session/updated` | `{ tabId, state, reason, message, filled, step, log }` |
| Background → content | injection `Alfred.runStep(input)` | `{ profile, saved, employers, company, resume? }` |
| Content → background | `page/changed` | `{ url, kind }` |

## 10. Folder structure

```
extension/
  manifest.json
  background/   service-worker.js  session-manager.js  injector.js  site-access.js  step-log.js  write-queue.js  messages.js
  sidepanel/    sidepanel.html  sidepanel.js
  profile/      profile.html  profile.js  backup.js
  content/      index.js (defines globalThis.Alfred)  step-engine.js  page-context.js  auth-gate.js  page-watcher.js
    adapters/   index.js (registration list)  generic-form.js  workday.js
    widgets/    index.js  text.js  native-select.js  radio-group.js  checkbox-group.js  react-select.js
                workday-list.js  workday-search.js  date-parts.js  file-upload.js
  shared/       normalize.js  aliases.js  label-patterns.js  intents.js  resolvers.js  consent-policy.js
                choice-matcher.js  ethnic-groups.js  degree-levels.js  jobs.js  resume.js
  storage/      repositories.js  schema.js
  dist/         content.js (built, committed)
package.json    dev dependencies only: esbuild, Biome, TypeScript (type checking, never compiling); scripts: build, watch, test, check
biome.json      formatting and lint rules
test/
  unit/         *.test.js run by node --test: shared/, storage/, background/session-manager (with fakes)
  pages/        harness pages (today's test/*.html), loading dist/content.js
  fixtures/     sanitized captures of real pages, one or more per adapter
```

## 11. SOLID, concretely

- **Single responsibility:** see section 4. A Workday change touches `adapters/workday.js` and at most the two Workday widgets.
- **Open/closed:** a new site, widget, resolver or matcher is a new file plus one line in its registration list.
  The engine, the session and the other adapters do not change.
- **Liskov:** every adapter and driver keeps the contracts in section 5 (never overwrite, never guess, never touch
  passwords, return `navigating` after a navigating click), so any one can replace another in the engine.
- **Interface segregation:** `start`, `sections`, `isReady` and `canSubmit` are optional. The generic adapter implements none of them.
- **Dependency inversion:** the engine depends on `SiteAdapter`, `WidgetDriver`, `AnswerResolver` and `ChoiceMatcher`.
  Registration lists supply the concrete ones, and tests supply fakes. The session depends on an `Injector`
  interface, so its tests run in Node without Chrome.

## 12. Build and tests

- **Build:** esbuild bundles `content/index.js` into `dist/content.js`. Use `npm run build` before reloading the
  extension, and `npm run watch` while developing. Background, side panel and profile stay plain ES modules, loaded by Chrome directly.
- **Injection:** `executeScript({ files: ['dist/content.js'] })` defines `globalThis.Alfred` once (it checks for an existing
  one first), then `executeScript({ func: (input) => Alfred.runStep(input), args: [input] })`.
- **dist in git:** committed, so the repository loads as an unpacked extension without Node.
- **`npm run check`** runs Biome (format and lint), `tsc --noEmit` over the JSDoc types, the unit tests, and a
  check that `dist/` is up to date. It runs before every commit and in CI.
- **Unit tests:** `node --test test/unit` covers resolvers, the matcher, intents, consent, job description,
  migrations and the session state machine. This is most of the logic, and it runs in milliseconds.
- **Page tests:** harness pages for each widget and adapter, plus captured fixtures.
- **Capturing real pages:** a developer action, "Capture this page", saves the step's DOM with every input value,
  text inside fields and personal attribute removed. The applicant shares it, and it becomes
  `test/fixtures/<site>-<step>.html`. Each adapter needs at least one real fixture before it ships.

## 13. Migration plan

Every phase is usable on its own, keeps every harness page passing, and is its own commit.

| Phase | Work | User-visible change |
|---|---|---|
| 0 | Commit today's working state as the baseline | none |
| 1 | `package.json`, esbuild, `shared/` modules with unit tests. `application.js` imports them through the bundle | none |
| 2 | `StepEngine`, widget drivers and `generic-form.js` replace the generic half of `application.js` | none |
| 3 | `adapters/workday.js` replaces the Workday half. `application.js` is deleted | none |
| 4 | Session state machine, page watcher, settling, site access, side panel, step log. The popup is removed | side panel with automatic resume |
| 5 | AuthGate generic detection, accounts list, single sign-on hints | smoother sign-in on any portal |
| 6 | Further adapters (iCIMS, Oracle, SuccessFactors), each only after the generic adapter fails on a real application, and each with a fixture | per site |

Phases 1 to 3 are refactors with no visible change. They come first because phases 4 and 5 depend on the
`StepOutcome` contract, which today's single function cannot provide.

### 13.1 Where today's code goes

All existing code is moved into the new structure, not left beside it. Each move keeps behaviour the same, and the
harness pages prove it before the old file is deleted.

| Today | Becomes | Phase |
|---|---|---|
| `application.js`: normalize, aliases, label patterns | `shared/normalize.js`, `shared/aliases.js`, `shared/label-patterns.js` | 1 |
| `application.js`: intents, findAnswer, saved-answer similarity | `shared/intents.js`, `shared/resolvers.js` | 1 |
| `application.js`: pickChoice, ranges, synonyms, ethnicity groups, degree levels, polarity | `shared/choice-matcher.js`, `shared/ethnic-groups.js`, `shared/degree-levels.js` | 1 |
| `application.js`: form and dialog detection, step buttons, submit | `adapters/generic-form.js`, `content/step-engine.js` | 2 |
| `application.js`: setValue, selects, radios, React-select, file upload | `widgets/*.js` | 2 |
| `application.js`: frame probe | `background/injector.js` | 2 |
| `application.js`: `runWorkday` | `adapters/workday.js`, `widgets/workday-list.js`, `widgets/workday-search.js`, `widgets/date-parts.js`, `content/auth-gate.js` | 3 |
| `popup.js`, `popup.html` | `sidepanel/*`, with the run loop moving to `background/session-manager.js` | 4 |
| `jobs.js` | `shared/jobs.js` (the page reader goes to `content/page-context.js`) | 1 |
| `resume.js` | `shared/resume.js` | 1 |
| `backup.js`, `profile.js`, `profile.html` | `profile/*`, with storage calls through `storage/repositories.js` | 1, then 4 |
| `test/*.html` | `test/pages/*.html` | 1 |

Formatting and lint fixes for the whole codebase land in one separate commit at the start of phase 1, with no other
changes in it, so later diffs show only real changes (decision D5).

## 14. Decisions

All confirmed.

| # | Decision | Why | Alternative rejected |
|---|---|---|---|
| D1 | esbuild, one dev dependency | Real modules and imports; one small, fast tool | Classic scripts on a shared global, injected in order: no imports, and the order has to be maintained by hand |
| D2 | JSDoc with `// @ts-check`, checked by `tsc --noEmit` | Type errors in the editor and in `npm run check`, no compile step, and the code stays plain JavaScript | TypeScript: a second build and a migration of every file |
| D3 | "Fill and submit" stays only where the adapter sets `canSubmit` (single-page forms) | Keeps today's feature where Alfred can see everything it submits | Submitting on multi-step portals, where the applicant would not see what was sent |
| D4 | Side panel only. The toolbar button opens it | The popup cannot survive a click on the page, and two UIs would duplicate state | Keeping the popup as a launcher |
| D5 | Biome for formatting and linting, one dev dependency, run by `npm run check` | One fast tool for both, with config matching today's style (2 spaces, single quotes, semicolons, 120 columns) | ESLint plus Prettier: two tools, more config and more dependencies |

## 15. Review log

| # | Severity | Finding | Resolution |
|---|---|---|---|
| 1 | High | `activeTab` is revoked on cross-origin navigation, so careers-site → Workday hand-offs would lose access | Per-origin grants from a click (7.2) |
| 2 | High | URL-based navigation watching needs `tabs` or `webNavigation`, which show a "Read your browsing history" warning | PageWatcher plus `status: complete` (4, 6) |
| 3 | High | A navigating click kills the injected script, so `executeScript` rejects | `navigating` outcome and a Settling state (5.3, 6) |
| 4 | High | No readiness model, so a half-rendered single-page-app step could look empty | `isReady` with a quiet-DOM default (5.1) |
| 5 | High | Learning would re-tick agreements | ConsentPolicy before the chain, and never learned (5.4, 7.1) |
| 6 | Medium | Learned answers could shadow profile edits | Learn only what the chain could not answer (5.4) |
| 7 | Medium | Sign-in inside a modal changes no URL | PageWatcher also reports page-kind changes (4) |
| 8 | Medium | Two tabs could race on saved answers | Write queue (4) |
| 9 | Medium | The section contract was implicit, which caused the Workday "one entry swallows the page" bug | `RepeatingSection` contract (5.1) |
| 10 | Medium | Imitation pages drift from real sites | Sanitized captures as fixtures (12) |
| 11 | Medium | An ignored `dist/` breaks loading the extension without Node | Commit `dist/` with a freshness check (12) |
| 12 | Medium | No way to stop a running step | `stopped` outcome, checked between questions (5.3) |
| 13 | Medium | The accounts list had no rule for when an account counts as created | Recorded on leaving an auth page for a step (7.1) |
| 14 | Low | Withholding the résumé "unless the page has an upload field" was impossible to know in advance | Sent only to `step` pages (7.3) |
| 15 | Low | Per-tab sessions against a per-window side panel was undefined | The panel follows the active tab (6) |
| 16 | Low | Adapters planned with nothing to put in them | Adapters only on evidence (13) |
| 17 | Low | Feedback depended on screenshots | StepLog (4) |

Accepted risks:

- Re-injecting the ~100 KB bundle per step costs milliseconds. The bundle checks for an existing copy, so a second injection is a no-op.
- The service worker awaits `executeScript` for up to ~20 s on long Workday steps. Pending extension calls keep it
  alive, and the session is persisted on every transition in case it stops.
- Rules are English-only (section 1).
