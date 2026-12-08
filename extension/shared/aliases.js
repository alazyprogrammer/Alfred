// @ts-check
// Short field names forms use for each profile key.

/** @type {Record<string, string>} profile key → "|"-separated normalized names */
export const aliases = {
  prefix: 'prefix|name prefix|salutation|honorific',
  firstName: 'given name|first name|firstname|fname|preferred first name|preferred name',
  lastName: 'family name|last name|lastname|surname|lname|preferred last name',
  fullName: 'name|full name|your name|candidate name|applicant name|legal name',
  email: 'email|email address|e mail|e mail address',
  phone: 'tel|tel national|phone|telephone|phone number|mobile number|mobile phone number|mobile',
  phoneCountryCode:
    'tel country code|phone country code|mobile country code|telephone country code|dialing code|dialling code',
  address1: 'street address',
  address2: 'apt|apartment|suite|apartment or suite|apt suite',
  addressLine1: 'address line1|address line 1|address 1|address1',
  addressLine2: 'address line2|address line 2|address 2|address2',
  city: 'address level2|city|town|location city|current city|city of residence|current location|location',
  region: 'address level1|state|province|state province|state or province|region',
  postalCode: 'postal code|zip code|zip|postcode',
  country: 'country|country name|country region|country of residence',
  employer: 'current employer|most recent employer|current company|company name',
  title: 'current job title|current title|most recent job title',
  experience: 'years of experience|total years of experience',
  educationDegree: 'degree|education degree',
  educationSchool: 'school or college|school name|college name|university name|education institution',
  educationStartDate: 'education start date|school start date|college start date',
  educationEndDate: 'education end date|school end date|college end date',
  educationCity: 'education city|school city|college city',
  educationCountry: 'education country|school country|college country',
  educationArea: 'area of study|field of study|major',
  skills: 'skills|technical skills|relevant skills',
  linkedin: 'linkedin|linked in|linkedin url|linkedin profile|linkedin profile url',
  github: 'github|git hub|github url|git hub url|github profile|github profile url',
  portfolio: 'portfolio|portfolio url|personal website|website|website url|personal website url|portfolio website',
  leetcode: 'leetcode|leet code|leetcode url|leet code url|leetcode profile|leetcode profile url|leet code profile url',
  desiredLocation: 'preferred location|preferred work location|desired location',
  workMode:
    'work arrangement|work preference|preferred work arrangement|working model preference|work model|working model|work mode|working mode',
  employment: 'employment type|preferred employment type',
  salary: 'salary expectation|salary expectations|expected salary|desired salary',
  noticePeriod: 'notice period|current notice period|notice period in days|notice period days',
  resume: 'resume|r sum|cv|resume cv|r sum cv|attach resume|upload resume|upload your resume',
};

/**
 * Normalized name → profile key. Keys also match without spaces, because "LinkedIn" normalizes to "linked in".
 * @type {Map<string, string>}
 */
export const fieldKeys = new Map(
  Object.entries(aliases).flatMap(([key, names]) =>
    names.split('|').flatMap((name) => [
      [name, key],
      [name.replaceAll(' ', ''), key],
    ]),
  ),
);
