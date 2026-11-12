export const CATEGORY_ITEMS = {
  Electronics: [
    'Mobile Phone',
    'Laptop',
    'Tablet',
    'Smartwatch',
    'Headphones',
    'Earbuds',
    'Charger',
    'Power Bank',
    'Camera',
    'Calculator',
    'Other',
  ],
  Bags: [
    'Backpack',
    'Handbag',
    'Laptop Bag',
    'Travel Bag',
    'Purse',
    'Sling Bag',
    'Other',
  ],
  Wallets: [
    'Leather Wallet',
    'Card Holder',
    'Coin Purse',
    'Other',
  ],
  Documents: [
    'ID Card',
    'College ID',
    'Driving Licence',
    'Passport',
    'Aadhaar Card',
    'PAN Card',
    'Notebook',
    'Certificate',
    'Other',
  ],
  Jewellery: [
    'Ring',
    'Necklace',
    'Bracelet',
    'Earrings',
    'Chain',
    'Watch',
    'Other',
  ],
  Clothing: [
    'Shirt',
    'T-Shirt',
    'Jeans',
    'Jacket',
    'Hoodie',
    'Shoes',
    'Dress',
    'Other',
  ],
  Accessories: [
    'Spectacles',
    'Sunglasses',
    'Keychain',
    'Umbrella',
    'Water Bottle',
    'Other',
  ],
  Other: [
    'Keys',
    'Water Bottle',
    'Book',
    'Sports Equipment',
    'Umbrella',
    'Stationery',
    'Other',
  ],
};

export const COMMON_COLORS = [
  'Black',
  'White',
  'Grey',
  'Silver',
  'Gold',
  'Red',
  'Blue',
  'Navy Blue',
  'Sky Blue',
  'Green',
  'Dark Green',
  'Yellow',
  'Orange',
  'Pink',
  'Purple',
  'Brown',
  'Beige',
  'Maroon',
  'Multicolour',
  'Other',
];

export const APP_TIMEZONE = 'Asia/Kolkata';

export function getAppDateString(date = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: APP_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

export function getAppMinLostDateString(date = new Date()) {
  const todayStr = getAppDateString(date);
  const [y, m, d] = todayStr.split('-').map(Number);
  const cal = new Date(Date.UTC(y, m - 1, d));
  cal.setUTCDate(cal.getUTCDate() - 7);
  return cal.toISOString().slice(0, 10);
}

export const CATEGORY_VISUAL_KEYWORDS = {
  Electronics: [
    'phone', 'cellular', 'mobile', 'cellphone', 'smartphone', 'telephone',
    'laptop', 'notebook', 'computer', 'screen', 'monitor', 'desktop', 'keyboard', 'mouse',
    'tablet', 'ipad', 'ipod', 'smartwatch', 'headphones', 'earphone', 'headset', 'earbud',
    'charger', 'power bank', 'battery', 'camera', 'calculator', 'electronic', 'radio',
    'television', 'loudspeaker', 'microphone', 'cassette', 'modem', 'printer', 'projector',
    'remote control', 'hard disc', 'joystick', 'camcorder', 'reflex camera'
  ],
  Bags: [
    'backpack', 'back pack', 'bookbag', 'rucksack', 'haversack', 'knapsack',
    'handbag', 'pocketbook', 'purse', 'tote', 'shoulder bag', 'clutch',
    'laptop bag', 'travel bag', 'luggage', 'suitcase', 'briefcase', 'valise',
    'duffel', 'duffle', 'gym bag', 'pouch', 'satchel', 'mailbag', 'shopping basket'
  ],
  Wallets: [
    'wallet', 'billfold', 'notecase', 'card holder', 'coin purse', 'money clip'
  ],
  Documents: [
    'envelope', 'packet', 'paper', 'document', 'certificate', 'passport', 'id card', 'identity card',
    'driving licence', 'license', 'binder', 'folder', 'dossier', 'book', 'booklet', 'notebook',
    'diary', 'magazine', 'comic book', 'menu', 'newspaper', 'pamphlet', 'ticket', 'receipt'
  ],
  Jewellery: [
    'ring', 'wedding ring', 'necklace', 'bracelet', 'bangle', 'earring', 'chain',
    'locket', 'brooch', 'pendant', 'medallion', 'tiara', 'crown', 'watch', 'wrist watch',
    'pocket watch', 'analog watch', 'digital watch'
  ],
  Clothing: [
    'shirt', 't-shirt', 'jersey', 'polo', 'sweatshirt', 'hoodie', 'sweater', 'cardigan',
    'jacket', 'coat', 'trench coat', 'suit', 'blazer', 'trousers', 'pants', 'jeans',
    'shorts', 'skirt', 'miniskirt', 'dress', 'gown', 'sock', 'shoe', 'sneaker', 'running shoe',
    'boot', 'sandal', 'loafer', 'clog', 'high-heeled shoe', 'cowboy boot', 'cap', 'hat',
    'beanie', 'beret', 'tie', 'bow tie', 'scarf', 'glove', 'mitten', 'apron', 'vest', 'swimsuit',
    'cloak', 'shawl', 'pajama', 'overcoat', 'kimono'
  ],
  Accessories: [
    'sunglass', 'sunglasses', 'dark glasses', 'shades', 'spectacles', 'eyeglasses', 'specs',
    'glasses', 'goggles', 'umbrella', 'parasol', 'keychain', 'key', 'keys', 'key ring',
    'water bottle', 'bottle', 'pop bottle', 'water jug', 'flask', 'thermos',
    'cup', 'coffee mug', 'mug', 'belt', 'buckle', 'hairband', 'headband', 'hair clip'
  ],
  Other: [
    'keys', 'water bottle', 'book', 'sports equipment', 'umbrella', 'stationery', 'pen', 'pencil'
  ]
};

export function detectCategoryFromLabels(labels) {
  if (!labels) return null;
  const list = Array.isArray(labels) ? labels : [labels];
  for (const label of list) {
    if (!label || typeof label !== 'string') continue;
    const lower = label.toLowerCase();
    for (const [cat, keywords] of Object.entries(CATEGORY_VISUAL_KEYWORDS)) {
      if (cat === 'Other') continue;
      const matched = keywords.find((kw) => {
        // Match word boundaries or substring in ImageNet comma-separated lists
        return lower.includes(kw);
      });
      if (matched) {
        return {
          detectedCategory: cat,
          matchedKeyword: matched,
          label,
        };
      }
    }
  }
  return null;
}

export function isImageLabelMatchingCategory(labels, selectedCategory) {
  if (!selectedCategory || selectedCategory === 'Other') {
    return { valid: true };
  }
  const detected = detectCategoryFromLabels(labels);
  if (!detected) {
    // If no distinct category can be confirmed, allow with caution rather than false-reject
    return { valid: true, detectedCategory: null };
  }
  if (detected.detectedCategory === selectedCategory) {
    return {
      valid: true,
      detectedCategory: detected.detectedCategory,
      matchedKeyword: detected.matchedKeyword,
    };
  }
  // Mismatch detected: e.g. spectacles (Accessories) uploaded under Documents or Bags
  return {
    valid: false,
    detectedCategory: detected.detectedCategory,
    matchedKeyword: detected.matchedKeyword,
    message: `Uploaded photo is not valid as category ${selectedCategory}.`,
  };
}
