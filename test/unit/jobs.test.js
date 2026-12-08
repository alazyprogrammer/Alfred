import assert from 'node:assert/strict';
import { test } from 'node:test';
import { describeJob, jobKey } from '../../extension/shared/jobs.js';

test('Workday prefers the company in the URL over the legal entity', () => {
  const page = { title: 'Senior Engineer', postingCompany: 'Some Legal Entity Inc', postingRole: 'Senior Engineer' };
  const url = 'https://nvidia.wd5.myworkdayjobs.com/en-US/NVIDIAExternal/job/Senior-Engineer_JR1';
  assert.deepEqual(describeJob(page, url), { company: 'Nvidia', role: 'Senior Engineer' });
});

test('job boards name the company in the path', () => {
  assert.deepEqual(
    describeJob(
      { title: 'Job Application for Software Engineer at Samsara' },
      'https://job-boards.greenhouse.io/samsara/jobs/1',
    ),
    { company: 'Samsara', role: 'Software Engineer' },
  );
  assert.deepEqual(describeJob({ title: 'Data Engineer' }, 'https://jobs.lever.co/plaid/abc'), {
    company: 'Plaid',
    role: 'Data Engineer',
  });
});

test('JobPosting data and title parts', () => {
  const posting = { title: 'Backend Engineer', postingCompany: 'Acme Corp', postingRole: 'Backend Engineer' };
  assert.deepEqual(describeJob(posting, 'https://careers.acme.com/jobs/1'), {
    company: 'Acme Corp',
    role: 'Backend Engineer',
  });
  assert.deepEqual(describeJob({ title: 'Software Engineer | Stripe Careers' }, 'https://stripe.com/jobs/listing/1'), {
    company: 'Stripe',
    role: 'Software Engineer',
  });
});

test('jobKey ignores apply paths and LinkedIn search pages', () => {
  assert.equal(
    jobKey('https://www.linkedin.com/jobs/search/?currentJobId=42&x=1'),
    'https://www.linkedin.com/jobs/view/42',
  );
  assert.equal(jobKey('https://jobs.lever.co/plaid/abc/apply'), 'https://jobs.lever.co/plaid/abc');
});
