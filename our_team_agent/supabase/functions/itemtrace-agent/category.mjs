export const CATEGORIES = ['bags','electronics','keys','cards','wallets','clothing','other'];

const patterns = [
  ['bags', /\b(backpack|bookbag|rucksack|tote|purse|handbag|duffel|satchel|bag)\b/i],
  ['electronics', /\b(airpods?|earbuds?|headphones?|ipad|tablet|laptop|computer|phone|smartphone|calculator|charger|camera|watch|keyboard|mouse)\b/i],
  ['keys', /\b(keys?|keychain|keyring|key fob|fob)\b/i],
  ['cards', /\b(student id|id card|identification card|credit card|debit card|gift card|access card|cards?)\b/i],
  ['wallets', /\b(wallet|bifold|billfold)\b/i],
  ['clothing', /\b(hoodie|jacket|coat|sweater|shirt|pants|jeans|shoes?|hat|scarf|clothing)\b/i],
];

export function classifyCategory(report) {
  const itemType = String(report?.item_type || '');
  const description = String(report?.description || '');
  const tags = Array.isArray(report?.tags) ? report.tags : [];
  for (const [category, pattern] of patterns) if (pattern.test(itemType)) return category;
  for (const tag of tags) {
    if (tag?.kind === 'category') {
      const value = String(tag.value || '').toLowerCase();
      if (CATEGORIES.includes(value) && value !== 'other') return value;
      for (const [category, pattern] of patterns) if (pattern.test(value)) return category;
    }
  }
  for (const [category, pattern] of patterns) if (pattern.test(description)) return category;
  const chosen = String(report?.category || '').toLowerCase();
  return CATEGORIES.includes(chosen) && chosen !== 'other' ? chosen : 'other';
}
