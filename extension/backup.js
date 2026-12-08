// A backup file holds everything Alfred stores, so it can be restored after reinstalling Alfred.

export const backupKeys = ['applicant', 'answers', 'jobSearch', 'applications'];

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

export function createBackup(stored, version) {
  return {
    alfredBackup: 1,
    version,
    createdAt: new Date().toISOString(),
    data: Object.fromEntries(backupKeys.filter((key) => stored[key] !== undefined).map((key) => [key, stored[key]])),
  };
}

// Returns the data to store, or throws an error that explains what is wrong with the file.
export function readBackup(text) {
  let backup;
  try {
    backup = JSON.parse(text);
  } catch {
    throw new Error('This file is not an Alfred backup.');
  }
  if (!isObject(backup) || backup.alfredBackup !== 1 || !isObject(backup.data)) {
    throw new Error('This file is not an Alfred backup.');
  }
  const { applicant, answers, jobSearch, applications } = backup.data;
  if (applicant !== undefined && !(isObject(applicant) && isObject(applicant.details ?? {}))) {
    throw new Error('The backup has an unreadable profile.');
  }
  if (
    answers !== undefined &&
    !(
      Array.isArray(answers) &&
      answers.every(
        (entry) => isObject(entry) && typeof entry.question === 'string' && typeof entry.answer === 'string',
      )
    )
  ) {
    throw new Error('The backup has unreadable screening answers.');
  }
  if (jobSearch !== undefined && !isObject(jobSearch)) throw new Error('The backup has an unreadable job search.');
  if (applications !== undefined && !(Array.isArray(applications) && applications.every(isObject))) {
    throw new Error('The backup has an unreadable applications list.');
  }
  const data = Object.fromEntries(
    backupKeys.filter((key) => backup.data[key] !== undefined).map((key) => [key, backup.data[key]]),
  );
  if (!Object.keys(data).length) throw new Error('The backup is empty.');
  return data;
}

const count = (list, noun) => (list?.length ? list.length + ' ' + noun + (list.length === 1 ? '' : 's') : '');

export function describeBackup(data) {
  const details = data.applicant?.details ?? {};
  const name = [details.firstName, details.lastName].filter(Boolean).join(' ');
  return [
    name ? 'the profile for ' + name : data.applicant ? 'a profile' : '',
    data.applicant?.resume ? 'a résumé' : '',
    count(data.answers, 'screening answer'),
    count(data.applications, 'application'),
  ]
    .filter(Boolean)
    .join(', ');
}
