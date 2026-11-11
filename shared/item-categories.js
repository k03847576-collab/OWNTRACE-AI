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

