import { isImageLabelMatchingCategory, detectCategoryFromLabels, CATEGORY_ITEMS } from '../../shared/item-categories.js';

export async function validatePhotoCategory({
  buffer,
  mimetype,
  category,
  item = '',
  labels = [],
  apiKey = process.env.GEMINI_API_KEY || process.env.AI_API_KEY || null,
}) {
  if (!category || category === 'Other') {
    return { valid: true };
  }

  // 1. If explicit labels or client detection provided, check against keyword dictionary
  if (labels && labels.length > 0) {
    const labelResult = isImageLabelMatchingCategory(labels, category);
    if (!labelResult.valid) {
      return {
        valid: false,
        detectedCategory: labelResult.detectedCategory,
        message: labelResult.message || `Uploaded photo is not valid as category ${category}.`,
      };
    }
  }

  // 2. If Gemini API key is available and buffer exists, use Google Gemini Multimodal API
  if (apiKey && buffer && (mimetype === 'image/jpeg' || mimetype === 'image/png' || mimetype === 'image/webp')) {
    try {
      const base64Data = Buffer.isBuffer(buffer) ? buffer.toString('base64') : Buffer.from(buffer).toString('base64');
      const validItems = (CATEGORY_ITEMS[category] || []).join(', ');

      const prompt = `You are a strict automated visual auditor for a lost-and-found registry.
Analyze this photo and determine if the primary physical object in the image matches the selected Category: "${category}".
(Specific item name provided by user: "${item || 'N/A'}")
Known items belonging to category "${category}": ${validItems}.

Rules:
- If the image depicts an object that belongs to a completely different category (for example: eyeglasses or sunglasses when category is Documents or Bags; a laptop when category is Clothing), you MUST set "valid": false.
- If the image matches the category or cannot be clearly determined as a conflict, set "valid": true.

Respond strictly with valid JSON only in this exact format:
{
  "valid": true or false,
  "detected": "short name of the detected object",
  "message": "Uploaded photo is not valid as category ${category}." if invalid, or "Photo matches category." if valid
}`;

      const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent?key=${apiKey}`;
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [
            {
              parts: [
                { inline_data: { mime_type: mimetype, data: base64Data } },
                { text: prompt },
              ],
            },
          ],
          generationConfig: {
            temperature: 0.1,
            maxOutputTokens: 256,
          },
        }),
      });

      if (response.ok) {
        const result = await response.json();
        const candidateText = result.candidates?.[0]?.content?.parts?.[0]?.text || '';
        const cleanedJson = candidateText.replace(/```json/g, '').replace(/```/g, '').trim();
        const parsed = JSON.parse(cleanedJson);
        if (parsed.valid === false) {
          return {
            valid: false,
            detectedCategory: parsed.detected,
            message: parsed.message || `Uploaded photo is not valid as category ${category}.`,
          };
        }
        return { valid: true, detectedCategory: parsed.detected };
      }
    } catch (err) {
      console.error('Gemini vision validation error:', err.message);
      // Fallback: don't crash on network failure
    }
  }

  // 3. Default fallback: if no conflicting category detected, valid
  return { valid: true };
}
