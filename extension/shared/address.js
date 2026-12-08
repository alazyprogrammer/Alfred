// @ts-check
// The profile keeps an address as four parts, in reading order: apartment or suite, street, Address Line 1 and
// Address Line 2 (usually the area or locality). Forms ask for it in different shapes, so every part saved is
// placed into whatever fields the form has, and nothing is dropped:
// - a field the form has for a part gets that part;
// - parts with no field of their own are added to the nearest field the form does have;
// - a form with only Address Line 1 and 2 gets apartment and street on line 1, the area on line 2.

/** @typedef {'address2' | 'address1' | 'addressLine1' | 'addressLine2'} AddressKey */

/** @type {AddressKey[]} */
const order = ['address2', 'address1', 'addressLine1', 'addressLine2'];

/**
 * @param {Partial<Record<AddressKey, string>>} details
 * @param {Iterable<string>} [onForm] The address fields the form asks for. Defaults to Address Line 1 and 2.
 * @returns {Record<AddressKey, string>}
 */
export function addressFields(details, onForm = ['addressLine1', 'addressLine2']) {
  const asked = new Set([...onForm].filter((key) => order.includes(/** @type {AddressKey} */ (key))));
  /** @type {Record<AddressKey, string>} */
  const result = { address2: '', address1: '', addressLine1: '', addressLine2: '' };
  if (!asked.size) return result;
  const parts = order.map((key) => ({ key, text: details[key]?.trim() ?? '' })).filter((part) => part.text);
  if (!parts.length) return result;

  // Only Address Line 1 and 2: the flat and street read as line 1, the area as line 2.
  if (!asked.has('address1') && !asked.has('address2') && asked.has('addressLine1') && asked.has('addressLine2')) {
    const first = parts.filter((part) => part.key === 'address2' || part.key === 'address1');
    const rest = parts.filter((part) => part.key === 'addressLine1' || part.key === 'addressLine2');
    const [one, two] = first.length && rest.length ? [first, rest] : halves(parts);
    result.addressLine1 = join(one);
    result.addressLine2 = join(two);
    return result;
  }

  // Otherwise each part goes to its own field, or else to the nearest field before it (after it for leading parts).
  const fields = order.filter((key) => asked.has(key));
  for (const part of parts) {
    const index = order.indexOf(part.key);
    const target = asked.has(part.key)
      ? part.key
      : (order
          .slice(0, index)
          .reverse()
          .find((key) => asked.has(key)) ?? fields[0]);
    result[target] = result[target] ? `${result[target]}, ${part.text}` : part.text;
  }
  return result;
}

/** @param {{ text: string }[]} parts */
function join(parts) {
  return parts.map((part) => part.text).join(', ');
}

/** @template T @param {T[]} items @returns {[T[], T[]]} */
function halves(items) {
  const middle = Math.ceil(items.length / 2);
  return [items.slice(0, middle), items.slice(middle)];
}

/**
 * The title before a name. A saved prefix wins; otherwise "Mr." for a saved gender of male. Anything else is left
 * to the applicant, because the right title for a woman (Ms., Mrs., Miss) cannot be told from gender.
 * @param {{ prefix?: string, gender?: string }} details
 * @returns {string | undefined}
 */
export function namePrefix(details) {
  if (details.prefix?.trim()) return details.prefix.trim();
  return /^(male|man)$/i.test(details.gender?.trim() ?? '') ? 'Mr.' : undefined;
}
