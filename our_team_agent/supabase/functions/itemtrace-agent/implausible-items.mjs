export const DEFAULT_IMPLAUSIBLE_ITEMS = [
  'yacht', 'boat', 'house', 'apartment', 'condo', 'car', 'motorcycle',
  'truck', 'piano', 'sofa', 'refrigerator',
];

export function parseImplausibleItems(value) {
  const entries = Array.isArray(value) ? value : String(value || '').split(/[,\n]/);
  const items = [...new Set(entries.map(item => String(item).trim().toLowerCase().replace(/\s+/g, ' ')).filter(Boolean))];
  if (!items.length || items.length > 50 || items.some(item => item.length > 60 || !/^[a-z]+(?:[ -][a-z]+)*$/.test(item)))
    throw new Error('Enter 1–50 item names, separated by commas; use letters, spaces, or hyphens');
  return items;
}

const safeBefore = new Set(['toy', 'model', 'miniature', 'photo', 'picture', 'poster', 'drawing']);
const safeAfter = new Set(['key', 'keys', 'keychain', 'fob', 'remote', 'toy', 'model', 'photo',
  'picture', 'poster', 'drawing', 'book', 'manual', 'charger', 'part', 'parts',
  'cover', 'case', 'plant', 'helmet', 'cushion', 'magnet']);

export function implausibleItemReason(itemType, list = DEFAULT_IMPLAUSIBLE_ITEMS) {
  const words = String(itemType || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(/\s+/).filter(Boolean);
  for (const item of list) {
    const phrase = String(item).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(/\s+/).filter(Boolean);
    if (!phrase.length) continue;
    for (let i = 0; i <= words.length - phrase.length; i++) {
      if (!phrase.every((word, j) => words[i + j] === word)) continue;
      if (safeBefore.has(words[i - 1]) || safeAfter.has(words[i + phrase.length])) continue;
      return `Implausible item type: ${item}`;
    }
  }
  return null;
}
