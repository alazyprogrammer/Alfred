export async function readResume(data) {
  const { getDocument, GlobalWorkerOptions } = await import('../vendor/pdfjs/build/pdf.min.mjs');
  GlobalWorkerOptions.workerSrc = new URL('../vendor/pdfjs/build/pdf.worker.min.mjs', import.meta.url).href;
  const task = getDocument({ data, isEvalSupported: false, useWasm: false, disableFontFace: true });
  const lines = [];
  const links = [];
  try {
    const pdf = await task.promise;
    for (let number = 1; number <= pdf.numPages; number++) {
      const page = await pdf.getPage(number);
      const { items } = await page.getTextContent();
      const pageLines = [];
      let line = '';
      let baseline;
      let left;
      let end;
      function finishLine() {
        if (line.trim()) pageLines.push({ line, baseline, left });
        line = '';
      }
      for (const item of items) {
        if (!item.str) {
          if (item.hasEOL) finishLine();
          continue;
        }
        const [, , , , x, y] = item.transform;
        if (line && (Math.abs(y - baseline) > 3 || x - end > 48 || x < left - 3)) finishLine();
        if (!line) {
          baseline = y;
          left = x;
        }
        if (line && x - end > 1.5 && !line.endsWith(' ')) line += ' ';
        line += item.str;
        if (item.hasEOL) finishLine();
        end = x + item.width;
      }
      finishLine();
      pageLines.sort((a, b) => Math.round(b.baseline) - Math.round(a.baseline) || a.left - b.left);
      lines.push(...pageLines.map(({ line }) => line));
      for (const annotation of await page.getAnnotations()) {
        if (annotation.url) links.push(annotation.url);
      }
      page.cleanup();
    }
    return { lines, links };
  } finally {
    await task.destroy();
  }
}

export function isGitHubProfile(value) {
  try {
    const url = new URL(value);
    return (
      /^(?:www\.)?github\.com$/i.test(url.hostname) && /^\/[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?\/?$/i.test(url.pathname)
    );
  } catch {
    return false;
  }
}

export function suggestProfile({ lines, links = [] }, work = suggestWorkHistory(lines)) {
  lines = lines.map((line) => line.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const header = lines.slice(0, 14);
  const contact = header.join('\n');
  const details = {};
  const set = (key, value) => {
    if (value && value.length <= 500 && !details[key]) details[key] = value.trim();
  };
  const labels = {
    firstName: /^(?:first|given) name$/i,
    lastName: /^(?:last|family) name$|^surname$/i,
    address1: /^(?:street |mailing )?address$/i,
    address2: /^(?:apt|apartment|suite|apartment or suite)$/i,
    addressLine1: /^address (?:line )?1$/i,
    addressLine2: /^address (?:line )?2$/i,
    city: /^city$/i,
    region: /^(?:state|region|province)$/i,
    postalCode: /^(?:zip(?: code)?|post(?:al)? code|postcode|pin(?: code)?)$/i,
    country: /^country$/i,
    employer: /^(?:current|most recent) (?:employer|company)$/i,
    title: /^(?:current|most recent) (?:job )?title$/i,
    desiredLocation: /^(?:desired|preferred) (?:work )?location$/i,
    workMode: /^(?:preferred )?work arrangement$/i,
    employment: /^(?:preferred )?employment type$/i,
    salary: /^(?:expected salary|salary expectations?)$/i,
  };
  for (const line of lines) {
    const match = line.match(/^([^:]{2,38}):\s*(.+)$/);
    if (!match) continue;
    const entry = Object.entries(labels).find(([, pattern]) => pattern.test(match[1].trim()));
    if (entry) set(entry[0], match[2]);
  }

  const fullName = header
    .slice(0, 4)
    .map((line) => line.replace(/^(?:(?:full )?name:\s*)/i, ''))
    .find(
      (line) =>
        /^(?:[\p{L}\p{M}][\p{L}\p{M}.'’-]* ){1,3}[\p{L}\p{M}][\p{L}\p{M}.'’-]*$/u.test(line) &&
        !/\b(resume|résumé|curriculum|vitae|profile|engineer|developer|designer|manager|analyst|consultant|specialist|experience|contact)\b/i.test(
          line,
        ),
    );
  if (fullName) {
    const words = fullName.split(' ');
    const lastName = words.pop();
    const titleCase = (word) =>
      word === word.toUpperCase()
        ? word.replace(/\p{L}[\p{L}\p{M}]*/gu, (part) => part[0] + part.slice(1).toLowerCase())
        : word;
    set('firstName', words.map(titleCase).join(' '));
    set('lastName', titleCase(lastName));
  }

  const emailPattern = /[\w.!#$%&'*+/=?^{}|~-]+@[\w-]+(?:\.[\w-]+)+/;
  set(
    'email',
    contact.match(emailPattern)?.[0] ?? links.find((url) => url.startsWith('mailto:'))?.match(emailPattern)?.[0],
  );
  for (const candidate of contact.matchAll(
    /(?<![\w])(?:\+?\d{1,3}[ .-]?)?(?:\(\d{2,5}\)|\d{2,5})[ .-]?\d{2,5}[ .-]?\d{3,5}(?![\w])/g,
  )) {
    const phone = candidate[0];
    const digits = phone.replace(/\D/g, '');
    if (digits.length >= 10 && digits.length <= 15 && !/^\d{4}[- ]\d{4}/.test(phone)) {
      set('phone', phone);
      break;
    }
  }

  const visibleUrls = [
    ...lines
      .join('\n')
      .matchAll(/(?:https?:\/\/|www\.|(?:[\w-]+\.)?linkedin\.com\/in\/|github\.com\/|leetcode\.com\/)[^\s|<>,]+/gi),
  ].map(([url]) => url);
  for (const raw of [...visibleUrls, ...links]) {
    if (!/^(?:https?:\/\/|www\.|(?:[\w-]+\.)?linkedin\.com\/|github\.com\/|leetcode\.com\/)/i.test(raw)) continue;
    try {
      const clean = raw.replace(/[.;:)\]]+$/, '');
      const url = new URL(/^https?:\/\//i.test(clean) ? clean : 'https://' + clean);
      if (/(^|\.)linkedin\.com$/i.test(url.hostname) && url.pathname.startsWith('/in/')) {
        set('linkedin', url.href);
      } else if (/^(?:www\.)?leetcode\.com$/i.test(url.hostname) && /^\/u\/[\w-]+\/?$/.test(url.pathname)) {
        set('leetcode', url.href);
      } else if (isGitHubProfile(url.href)) {
        set('github', url.href);
      } else if (
        header.some((line) => /^(?:portfolio|personal (?:site|website)|website)\b/i.test(line) && line.includes(raw))
      ) {
        set('portfolio', url.href);
      }
    } catch {
      // Ignore text that resembles a URL but cannot be parsed.
    }
  }

  const experience = lines
    .join('\n')
    .match(/\b(\d{1,2}(?:\.\d+)?)(\+)?\s+years?\s+(?:of\s+)?(?:[\w-]+\s+){0,2}experience\b/i);
  if (experience) set('experience', experience[1] + (experience[2] ?? ''));

  const latest = work.find((entry) => entry.current) ?? work[0];
  set('title', latest?.title);
  set('employer', latest?.employer);
  return details;
}

const date =
  "(?:(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)[ .’'-]*)?(?:\\d{4}|[’']?\\d{2})";
const range = new RegExp('(?:^|\\s)(' + date + ')\\s*(?:[-–—]|to)\\s*(' + date + '|present|current|now)\\s*$', 'i');
const months = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
function toMonth(value) {
  const month = months.indexOf(value.slice(0, 3).toLowerCase()) + 1;
  const year = value.match(/\d+$/)?.[0];
  if (!month || !year) return '';
  const fullYear = year.length === 4 ? year : (Number(year) >= 70 ? '19' : '20') + year;
  return fullYear + '-' + String(month).padStart(2, '0');
}

const jobTitle =
  /\b(engineer|developer|manager|analyst|designer|lead|intern|consultant|specialist|director|officer|scientist|associate|architect|coordinator|technician|assistant|recruiter|accountant|researcher|sde|swe|sdet|programmer)\b/i;

export function suggestWorkHistory(rawLines) {
  const lines = rawLines.map((line) => line.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const heading = /^(?:(?:professional|work|employment|relevant) (?:experience|history)|experience|employment):?$/i;
  const nextSection =
    /^(?:(?:technical |core )?skills|education|certifications|projects|personal projects|publications|awards|references|volunteering|languages):?$/i;
  const section = lines.findIndex((line) => heading.test(line));
  if (section < 0) return [];
  const end = lines.findIndex((line, index) => index > section && nextSection.test(line));
  const work = lines.slice(section + 1, end < 0 ? undefined : end);

  const roles = [];
  const isHeaderLine = (line) => line && line.length <= 100 && !/^[•▪◦●*–-]|[.!?]$/.test(line);
  const location = /^[\p{L}\p{M} .'-]+,\s*[\p{L}\p{M} .'-]+$/u;
  for (const [index, line] of work.entries()) {
    const dates = line.match(range);
    if (!dates) continue;
    let start = index;
    const inline = line.slice(0, dates.index).replace(/[\s|–—-]+$/, '');
    // "Bengaluru, India | Jan'26 – Present": the text before the dates is a place, not a title.
    const titleLine = inline && !location.test(inline) ? inline : work[--start];
    if (!isHeaderLine(titleLine)) continue;
    const combined = titleLine.match(/^(.+?)\s+(?:at|@)\s+(.+)$/i);
    let title = combined?.[1] ?? titleLine;
    let employer = combined?.[2];
    // "Walmart | Senior Software Engineer" or "Amazon | Team | SDE": the part that names a job is the title.
    const parts = combined
      ? []
      : titleLine
          .split(/\s+\|\s+/)
          .map((part) => part.trim())
          .filter(Boolean);
    const titleIndex = parts.length > 1 ? parts.findIndex((part) => jobTitle.test(part)) : -1;
    if (titleIndex >= 0) {
      title = parts[titleIndex];
      employer = parts.find((_, partIndex) => partIndex !== titleIndex);
    }
    if (!employer) {
      if (location.test(work[start - 1] ?? '')) start--;
      employer = work[--start];
      if (!isHeaderLine(employer) || !jobTitle.test(title)) continue;
    }
    if (start <= (roles.at(-1)?.dateIndex ?? -1)) continue;
    // "Bengaluru, India" beside the dates or on a line of the role's header.
    const place = location.test(inline)
      ? inline
      : work
          .slice(Math.max(0, start - 1), index)
          .map((part) => part.trim())
          .find((part) => location.test(part));
    roles.push({
      start,
      dateIndex: index,
      title,
      employer,
      location: place ?? '',
      startMonth: toMonth(dates[1]),
      endMonth: toMonth(dates[2]),
      current: /^(present|current|now)$/i.test(dates[2]),
    });
  }

  return roles.map(({ start, dateIndex, ...entry }, index) => ({
    ...entry,
    description: work
      .slice(dateIndex + 1, roles[index + 1]?.start)
      .join('\n')
      .replace(/\n(?![•▪◦●*–-])/g, (newline, offset, text) => (/[.!?:]$/.test(text.slice(0, offset)) ? newline : ' ')),
  }));
}

export function suggestEducation(rawLines) {
  const lines = resumeSection(rawLines, /^(?:education|academic background|academic qualifications):?$/i);
  const entries = [];
  const degreePattern =
    /^(?:doctor(?:ate)?|ph\.?\s?d\.?|master(?:['’]s)?|bachelor(?:['’]s)?|associate(?:['’]s)?|diploma|(?:b|m)\.?\s?(?:tech|sc|eng|com|ba|ca|s|a|e)\.?|mba)\b/i;
  const schoolPattern = /\b(?:university|college|institute|institution|school|academy|polytechnic)\b/i;
  const locationPattern = /^([\p{L}\p{M} .'-]+),\s*([\p{L}\p{M} .'-]+)$/u;
  const pipeParts = (text) =>
    text
      .split(/\s+\|\s+/)
      .map((part) => part.trim())
      .filter(Boolean);
  for (const [index, line] of lines.entries()) {
    // "The Oxford College of Engineering | B.E. in Computer Science" puts the degree after the school.
    const parts = pipeParts(line);
    const degreePart = parts.find((part) => degreePattern.test(part));
    if (!degreePart) continue;
    const inlineDates = degreePart.match(range);
    const nextLine = lines[index + 1] ?? '';
    const dates = line.match(range) ?? nextLine.match(range);
    const degreeText = (inlineDates ? degreePart.slice(0, inlineDates.index) : degreePart)
      .replace(/\s*[|–—-]\s*(?:cgpa|gpa|grade|percentage)\b.*$/i, '')
      .replace(/[\s|–—-]+$/, '');
    const [degree, area] = degreeText.split(/\s+(?:in|majoring in)\s+/i, 2);
    const before = lines[index - 1] ?? '';
    const after = lines[index + 2] ?? '';
    // "Bengaluru, India | Aug'14 – Jun'18" holds the place before the dates.
    const nextPlace =
      !line.match(range) && nextLine.match(range) ? pipeParts(nextLine)[0].match(locationPattern) : null;
    const location = nextPlace ?? before.match(locationPattern) ?? (dates ? after.match(locationPattern) : null);
    const precedingSchool = before.match(locationPattern) ? lines[index - 2] : before;
    const school = [parts.find((part) => part !== degreePart), precedingSchool, dates ? after : nextLine].find(
      (candidate) => candidate && schoolPattern.test(candidate) && !degreePattern.test(candidate),
    );
    const precision = (value) => (value ? toMonth(value) || value.match(/^\d{4}$/)?.[0] || '' : '');
    entries.push({
      educationDegree: degree,
      educationSchool: school ?? '',
      educationStartDate: precision(dates?.[1]),
      educationEndDate: precision(dates?.[2]),
      educationCity: location?.[1] ?? '',
      educationCountry: location?.[2] ?? '',
      educationArea: area ?? '',
    });
  }
  return entries;
}

function resumeSection(rawLines, heading) {
  const lines = rawLines.map((line) => line.trim()).filter(Boolean);
  const start = lines.findIndex((line) => heading.test(line));
  if (start < 0) return [];
  const nextSection =
    /^(?:education|academic background|academic qualifications|(?:technical |core |professional )?skills|(?:professional|work|employment|relevant) (?:experience|history)|experience|employment|certifications|(?:personal )?projects|publications|awards|references|volunteering|languages|interests):?$/i;
  const end = lines.findIndex((line, index) => index > start && nextSection.test(line));
  return lines.slice(start + 1, end < 0 ? undefined : end);
}

// Split a skills line at separators outside brackets: "AWS (Lambda, SNS), Azure" is two parts, not three.
function splitOutsideBrackets(line) {
  const parts = [];
  let depth = 0;
  let part = '';
  for (const char of line) {
    if ('([{'.includes(char)) depth++;
    if (')]}'.includes(char)) depth = Math.max(0, depth - 1);
    if (depth === 0 && ',;|•▪◦●'.includes(char)) {
      parts.push(part);
      part = '';
    } else part += char;
  }
  return [...parts, part];
}

// "AWS (Lambda, SNS)" gives AWS, Lambda and SNS. "Amazon CloudWatch (metrics, logs)" gives Amazon CloudWatch:
// lowercase words in brackets describe the skill rather than name other skills.
function skillsIn(part) {
  const bracketed = part.match(/^(.*?)\s*[([{](.*)[)\]}]\s*$/);
  if (!bracketed) return [part];
  const named = bracketed[2]
    .split(/[,;/]/)
    .map((item) => item.trim())
    .filter((item) => /^[\p{Lu}\p{N}]/u.test(item));
  return [bracketed[1], ...named];
}

export function suggestSkills(rawLines) {
  const lines = resumeSection(rawLines, /^(?:technical |core |professional )?skills:?$/i);
  const skills = lines
    .flatMap((line) => splitOutsideBrackets(line.replace(/^[^:]{1,32}:\s*/, '')))
    .flatMap((part) => skillsIn(part.replace(/^[*-]\s+/, '').trim()))
    .map((skill) => skill.trim())
    .filter((skill) => /^[\p{L}\p{N}]/u.test(skill) && skill.length <= 45 && skill.split(/\s+/).length <= 6);
  return [...new Set(skills)];
}

const sameEmployer = (a, b) =>
  String(a ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim() ===
  String(b ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/** True when a saved job has no location. */
export const missingJobLocations = (applicant) =>
  Boolean(applicant?.details?.employer && !applicant.details.jobLocation) ||
  (applicant?.workHistory ?? []).some((entry) => entry.employer && !entry.location);

/**
 * Fills empty job locations from the roles read out of the résumé, matched by employer.
 * Returns the updated applicant, or undefined when nothing changed. Locations already saved are kept.
 */
export function withJobLocations(applicant, roles) {
  const locationOf = (employer) =>
    roles.find((role) => role.location && sameEmployer(role.employer, employer))?.location;
  let changed = false;
  const details = { ...applicant.details };
  if (details.employer && !details.jobLocation && locationOf(details.employer)) {
    details.jobLocation = locationOf(details.employer);
    changed = true;
  }
  const workHistory = (applicant.workHistory ?? []).map((entry) => {
    if (!entry.employer || entry.location || !locationOf(entry.employer)) return entry;
    changed = true;
    return { ...entry, location: locationOf(entry.employer) };
  });
  return changed ? { ...applicant, details, workHistory } : undefined;
}
