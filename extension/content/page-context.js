// What the job page says about itself: its title, site name, heading and JobPosting data.
// Chrome injects readJobPage on its own with executeScript({ func }), so it must stay self-contained.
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
