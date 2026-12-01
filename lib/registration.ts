export const minimumPasswordLength = 8;
export const maximumPasswordLength = 128;

export function normalizePhone(input: string) {
  const compact = input.trim().replace(/[\s().-]/g, "");
  // Strip Mexico's legacy mobile "1" prefix (+521XXXXXXXXXX or 521XXXXXXXXXX) and accept bare 52XXXXXXXXXX.
  let phone = compact;
  if (/^\d{10}$/.test(compact)) phone = `+52${compact}`;
  else if (/^521\d{10}$/.test(compact)) phone = `+52${compact.slice(3)}`;
  else if (/^52\d{10}$/.test(compact)) phone = `+52${compact.slice(2)}`;
  else if (/^\+521\d{10}$/.test(compact)) phone = `+52${compact.slice(4)}`;
  if (phone.startsWith("+52") && !/^\+52\d{10}$/.test(phone)) return null;
  return /^\+[1-9]\d{7,14}$/.test(phone) ? phone : null;
}

// Mexico City, Guadalajara and Monterrey use two-digit area codes; everywhere else uses three.
function groupNational(digits: string) {
  const area = /^(55|56|33|81)/.test(digits) ? 2 : 3;
  const groups = area === 2 ? [2, 4, 4] : [3, 3, 4];
  let start = 0;
  return groups.map((length) => digits.slice(start, start += length)).filter(Boolean).join(" ");
}

/** Spaces a number as it's typed. Numbers without "+" are Mexican; others keep their own prefix. */
export function formatPhoneInput(input: string) {
  const international = input.trimStart().startsWith("+");
  let digits = input.replace(/\D/g, "");
  // A full number with Mexico's prefix (typed, pasted or autofilled, including legacy +52 1) is shown as national.
  if (digits.length === 13 && digits.startsWith("521")) digits = digits.slice(3);
  else if (digits.length === 12 && digits.startsWith("52")) digits = digits.slice(2);
  else if (international) {
    if (!digits.startsWith("52")) return `+${digits.slice(0, 15)}`;
    const body = digits.startsWith("521") && digits.length > 3 ? digits.slice(3, 13) : digits.slice(2, 12);
    return digits.length > 2 ? `+52 ${groupNational(body)}` : `+${digits}`;
  }
  return groupNational(digits.slice(0, 10));
}

/** Shows a stored number, such as +525512345678, the way people read it. */
export function formatPhone(phone: string) {
  const national = /^\+52(\d{10})$/.exec(phone)?.[1];
  return national ? `+52 ${groupNational(national)}` : phone;
}
