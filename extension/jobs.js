// The job search preferences and applications log, shared by the popup and the profile page.

export const statuses = ['Started', 'Submitted', 'Interviewing', 'Offer', 'Rejected', 'Withdrawn'];

export const lines = (text) => [
  ...new Set(
    String(text ?? '')
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean),
  ),
];

const sameText = (a, b) =>
  a
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim() ===
  b
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

// One key per job, so the same posting is not logged twice.
export function jobKey(url) {
  const { origin, pathname, searchParams } = new URL(url);
  const linkedInJob = searchParams.get('currentJobId');
  if (linkedInJob) return origin + '/jobs/view/' + linkedInJob;
  return origin + pathname.replace(/\/(apply|application)\/?$/i, '').replace(/\/+$/, '');
}

// Chrome injects this into the job page, so it must stay self-contained.
export function readJobPage() {
  const meta = (name) =>
    document.querySelector(`meta[property="${name}"], meta[name="${name}"]`)?.content?.trim() ?? '';
  const text = (value) =>
    String(value ?? '')
      .replace(/\s+/g, ' ')
      .trim();
  // Most career sites describe the job for search engines as a JobPosting with the hiring company's name.
  let posting = {};
  for (const script of document.querySelectorAll('script[type="application/ld+json"]')) {
    try {
      const items = [JSON.parse(script.textContent)].flat().flatMap((item) => item?.['@graph'] ?? [item]);
      const found = items.find((item) => [item?.['@type']].flat().includes('JobPosting'));
      if (found) {
        const org = [found.hiringOrganization].flat()[0];
        posting = { company: text(typeof org === 'string' ? org : org?.name), role: text(found.title) };
        break;
      }
    } catch {}
  }
  return {
    title: text(meta('og:title') || document.title),
    site: text(meta('og:site_name')),
    heading: text(document.querySelector('h1')?.textContent),
    postingCompany: posting.company ?? '',
    postingRole: posting.role ?? '',
  };
}

const jobBoards =
  /(^|\.)(greenhouse\.io|lever\.co|ashbyhq\.com|workable\.com|smartrecruiters\.com|myworkdayjobs\.com|icims\.com)$/;
// Site names and title parts that are not a company.
const generic =
  /^(linkedin|careers?|jobs?|job board|current openings|open positions|open roles|job openings|join us|work with us|apply)$/i;
const titleCase = (name) => name.replace(/[-_]+/g, ' ').replace(/\b[a-z]/g, (char) => char.toUpperCase());

// The company named in the web address: samsara.com, careers.microsoft.com, job-boards.greenhouse.io/samsara.
function companyFromUrl(url) {
  const { hostname, pathname, searchParams } = new URL(url);
  if (/(^|\.)(myworkdayjobs|myworkdaysite)\.com$|(^|\.)icims\.com$/.test(hostname))
    return titleCase(hostname.split('.')[0].replace(/^careers-/, ''));
  if (jobBoards.test(hostname)) {
    return titleCase(
      searchParams.get('for') ??
        pathname
          .split('/')
          .filter(Boolean)
          .find((part) => part !== 'embed') ??
        '',
    );
  }
  const labels = hostname.split('.');
  // example.co.uk keeps "example", not "co".
  const index =
    labels.length > 2 && /^(co|com|org|net|ac|gov)$/.test(labels.at(-2)) ? labels.length - 3 : labels.length - 2;
  return titleCase(labels[Math.max(0, index)] ?? '');
}

// Guess the company and role from the page. The applicant can correct both on the profile page.
export function describeJob({ title = '', site = '', heading = '', postingCompany = '', postingRole = '' }, url) {
  let role = postingRole;
  // Workday's job data names the legal entity ("IL00 Mellanox Technologies, Ltd."); its web address names the company.
  let company = /(^|\.)(myworkdayjobs|myworkdaysite)\.com$/.test(new URL(url).hostname)
    ? companyFromUrl(url)
    : postingCompany;
  const clean = title.replace(/^\(\d+\)\s*/, '').replace(/^job application for\s+/i, '');
  // "Role at Company", or LinkedIn's "Company hiring Role in Place | LinkedIn".
  const at = clean.match(/^(.+?)\s+at\s+(.+)$/i);
  const hiring = clean.match(/^(.+?)\s+hiring\s+(.+?)(?:\s+in\s+.+?)?(?:\s+[|\-–—]\s+linkedin)?$/i);
  if (at) [role, company] = [role || at[1], company || at[2]];
  else if (hiring) [role, company] = [role || hiring[2], company || hiring[1]];
  const parts = clean
    .split(/\s+[|\-–—]\s+/)
    .map((part) => part.trim())
    .filter((part) => part && !generic.test(part));
  const { hostname } = new URL(url);
  const linkedIn = /(^|\.)linkedin\.com$/.test(hostname);
  const fromUrl = linkedIn ? '' : companyFromUrl(url);
  if (!company && linkedIn && parts.length > 1) [role, company] = [role || parts[0], parts[1]];
  if (!company) {
    // A title part counts as the company only if it is the site name or matches the web address,
    // so a location in "Engineer - Bengaluru, India" is never taken for the company.
    company =
      parts.find((part) => site && sameText(part, site)) ??
      parts.find((part) => fromUrl && sameText(part.replace(/\s+(inc|llc|ltd|corp)\.?$/i, ''), fromUrl)) ??
      '';
  }
  company ||= (site && !generic.test(site) ? site : '') || fromUrl;
  company = company.replace(/\s+(careers?|jobs)$/i, '');
  role ||= heading || parts.find((part) => !sameText(part, company)) || title;
  return { company: company.trim().slice(0, 120), role: role.trim().slice(0, 200) };
}

export const today = () => new Date().toLocaleDateString('en-CA');

export function findApplication(applications, url) {
  const key = jobKey(url);
  return applications.find((entry) => entry.key === key);
}

export function isSkipped(jobSearch, company) {
  return Boolean(company) && (jobSearch?.skipCompanies ?? []).some((name) => sameText(name, company));
}

// The file the applicant exports so an assistant can search for jobs. It leaves out contact details and the résumé.
export function buildExport({ applicant, jobSearch, applications }) {
  const details = applicant?.details ?? {};
  const pick = (...keys) => Object.fromEntries(keys.map((key) => [key, details[key] ?? '']));
  return {
    exportedAt: new Date().toISOString(),
    jobSearch: { roles: jobSearch?.roles ?? [], skipCompanies: jobSearch?.skipCompanies ?? [] },
    preferences: {
      ...pick('title', 'experience', 'city', 'country', 'desiredLocation', 'employment', 'noticePeriod'),
      workMode: details.workMode ?? [],
      skills: details.skills ?? [],
    },
    applications: (applications ?? []).map(({ company, role, url, date, status }) => ({
      company,
      role,
      url,
      date,
      status,
    })),
  };
}
