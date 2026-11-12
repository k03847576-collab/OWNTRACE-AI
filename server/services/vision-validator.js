import { CATEGORY_ITEMS, CATEGORY_VISUAL_KEYWORDS, detectCategoryFromLabels } from '../../shared/item-categories.js';

export const VALIDATION_MESSAGES = {
  VALID: 'Image matches the selected category.',
  INVALID: 'Uploaded photo does not match the selected category. Please upload a valid photo of an item belonging to the selected category.',
  UNCERTAIN: "We couldn't clearly identify the uploaded item. Please upload a clearer image so we can verify its category.",
  ERROR: 'Validation service error: AI vision verification is unavailable. Please try again later.',
};

export const VALIDATION_ERROR_CODES = {
  KEY_MISSING: 'KEY_MISSING',
  AUTH_FAILED: 'AUTH_FAILED',
  RATE_LIMITED: 'RATE_LIMITED',
  MODEL_UNAVAILABLE: 'MODEL_UNAVAILABLE',
  NETWORK_TIMEOUT: 'NETWORK_TIMEOUT',
  PROVIDER_ERROR: 'PROVIDER_ERROR',
  PAYLOAD_INVALID: 'PAYLOAD_INVALID',
};

/**
 * Cleanly extracts configured API key from various supported environment variables.
 */
function resolveApiKey(overrideKey) {
  const raw =
    overrideKey ||
    process.env.GEMINI_API_KEY ||
    process.env.AI_API_KEY ||
    process.env.GOOGLE_API_KEY ||
    process.env.GOOGLE_GEMINI_API_KEY ||
    '';
  return typeof raw === 'string' ? raw.trim().replace(/^["']|["']$/g, '') : '';
}

let cachedDiscoveredModel = null;
let lastModelDiscoveryTime = 0;

/**
 * Dynamically queries Google AI Studio models endpoint to pick the active vision model for this API key.
 */
async function getActiveGeminiModel(apiKey) {
  const now = Date.now();
  if (cachedDiscoveredModel && now - lastModelDiscoveryTime < 1000 * 60 * 15) {
    return cachedDiscoveredModel;
  }

  try {
    const listUrl = `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}`;
    const res = await fetch(listUrl, {
      method: 'GET',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      signal: AbortSignal.timeout(8000),
    });

    if (res.ok) {
      const data = await res.json();
      const contentModels = (data.models || [])
        .filter((m) => (m.supportedGenerationMethods || []).includes('generateContent'))
        .map((m) => m.name.replace(/^models\//, ''));

      const priority = [
        process.env.GEMINI_MODEL,
        'gemini-2.5-flash',
        'gemini-2.0-flash',
        'gemini-2.0-flash-exp',
        'gemini-1.5-flash',
        'gemini-1.5-flash-latest',
        'gemini-1.5-flash-001',
        'gemini-1.5-flash-002',
        'gemini-1.5-flash-8b',
        'gemini-1.5-pro',
        'gemini-1.5-pro-latest',
      ].filter(Boolean);

      for (const pref of priority) {
        if (contentModels.includes(pref)) {
          cachedDiscoveredModel = pref;
          lastModelDiscoveryTime = now;
          return pref;
        }
      }

      if (contentModels.length > 0) {
        cachedDiscoveredModel = contentModels[0];
        lastModelDiscoveryTime = now;
        return contentModels[0];
      }
    } else {
      const errJson = await res.json().catch(() => null);
      if (errJson?.error?.message) {
        console.warn('Google Models API message:', errJson.error.message);
      }
    }
  } catch (err) {
    console.warn('Google Model discovery probe error:', err.message);
  }

  return process.env.GEMINI_MODEL || 'gemini-1.5-flash';
}

/**
 * Validates an image against a user-selected category using AI vision analysis.
 *
 * @param {Object} options
 * @param {Buffer} [options.buffer] - Image buffer
 * @param {string} [options.mimetype] - Image mime type
 * @param {string} options.category - User-selected category
 * @param {string} [options.type='lost'] - Report type ('lost' | 'found')
 * @param {string} [options.item=''] - User-entered item name hint
 * @param {string} [options.provider] - 'gemini' | 'mock'
 * @param {string} [options.apiKey] - Google Gemini API Key
 * @param {string} [options.testScenario] - Optional test override for unit/integration testing
 * @returns {Promise<{ status: 'VALID'|'INVALID'|'UNCERTAIN'|'ERROR', valid: boolean, selectedCategory: string, detectedObject: string, confidence: number, message: string, code?: string, reason?: string }>}
 */
export async function validateImageWithAI({
  buffer,
  mimetype,
  category,
  type = 'lost',
  item = '',
  provider = process.env.AI_PROVIDER || 'gemini',
  apiKey: rawApiKey = null,
  testScenario = null,
}) {
  const selectedCategory = category || 'Other';
  const apiKey = resolveApiKey(rawApiKey);

  // 1. Check for test scenario or mock mode (used for unit tests and local reproducible testing)
  if (testScenario || provider === 'mock' || (process.env.DEMO_MODE === 'true' && !apiKey)) {
    return handleMockValidation({ category: selectedCategory, type, item, testScenario, buffer });
  }

  // 2. If no API key is provided and live provider is expected, reject with service error
  if (!apiKey) {
    return {
      status: 'ERROR',
      valid: false,
      code: VALIDATION_ERROR_CODES.KEY_MISSING,
      selectedCategory,
      detectedObject: 'Unknown',
      confidence: 0,
      message: VALIDATION_MESSAGES.ERROR,
      reason: 'AI vision provider API key is not configured. Please set GEMINI_API_KEY in the environment.',
    };
  }

  // 3. Validate image payload
  if (!buffer || !mimetype) {
    return {
      status: 'UNCERTAIN',
      valid: false,
      code: VALIDATION_ERROR_CODES.PAYLOAD_INVALID,
      selectedCategory,
      detectedObject: 'Unclear',
      confidence: 0,
      message: VALIDATION_MESSAGES.UNCERTAIN,
      reason: 'Image buffer or mime type is missing.',
    };
  }

  // 4. Invoke Google Gemini Multimodal Vision API
  try {
    const base64Data = Buffer.isBuffer(buffer) ? buffer.toString('base64') : Buffer.from(buffer).toString('base64');
    const knownItems = (CATEGORY_ITEMS[selectedCategory] || []).join(', ');

    const prompt = `You are an expert automated object recognition and category verification AI for a lost-and-found system.
Your job is to analyze the uploaded photograph and verify if the primary physical item shown belongs to the user's selected Category.

Selected Category: "${selectedCategory}"
Report Type: "${type}"
Item Name (user's input): "${item || 'Not specified'}"
Known valid items for this category: ${knownItems}

Decision Rules:
1. UNCERTAIN: If the image is too blurry, dark, cropped, obstructed, corrupted, or completely unrecognizable to determine what the primary object is, classify status as "UNCERTAIN".
2. VALID: If the primary object in the photo matches or reasonably belongs to "${selectedCategory}", classify status as "VALID".
3. INVALID: If the primary object in the photo clearly belongs to a DIFFERENT category (for example: a water bottle or mug when category is Electronics; shoes or jacket when category is Documents; eyeglasses/spectacles when category is Bags; laptop when category is Clothing), classify status as "INVALID".

You must respond ONLY with a raw JSON object in this exact structure:
{
  "status": "VALID" | "INVALID" | "UNCERTAIN",
  "detectedObject": "Specific name of primary object visible (e.g. Laptop, Water Bottle, Backpack, Shoes, Shirt, Spectacles, or Unclear)",
  "confidence": 0.95,
  "reason": "Brief explanation of your visual assessment"
}`;

    const discovered = await getActiveGeminiModel(apiKey);
    const modelsToTry = [
      discovered,
      process.env.GEMINI_MODEL,
      'gemini-1.5-flash',
      'gemini-1.5-flash-latest',
      'gemini-2.0-flash',
      'gemini-2.5-flash',
    ].filter((m, i, arr) => m && arr.indexOf(m) === i);

    let lastError = null;
    let candidateText = '';

    for (const model of modelsToTry) {
      try {
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
        const response = await fetch(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': apiKey,
          },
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
              response_mime_type: 'application/json',
            },
          }),
          signal: AbortSignal.timeout(15000),
        });

        const errorPayload = !response.ok ? await response.json().catch(() => null) : null;
        const googleMsg = errorPayload?.error?.message || '';

        if (response.status === 404) {
          lastError = new Error(googleMsg || `Model ${model} is not available.`);
          lastError.code = VALIDATION_ERROR_CODES.MODEL_UNAVAILABLE;
          continue;
        }

        if (response.status === 401 || response.status === 403) {
          const authError = new Error(googleMsg || 'AI vision authentication failed. Invalid API key or permission denied.');
          authError.code = VALIDATION_ERROR_CODES.AUTH_FAILED;
          throw authError;
        }

        if (response.status === 429) {
          const rateError = new Error(googleMsg || 'AI vision rate limit exceeded or quota exhausted.');
          rateError.code = VALIDATION_ERROR_CODES.RATE_LIMITED;
          throw rateError;
        }

        if (!response.ok) {
          const providerErr = new Error(googleMsg || `Vision API returned HTTP ${response.status}`);
          providerErr.code = VALIDATION_ERROR_CODES.PROVIDER_ERROR;
          throw providerErr;
        }

        const data = await response.json();
        candidateText = data.candidates?.[0]?.content?.parts?.[0]?.text || '';
        if (candidateText) {
          lastError = null;
          break;
        }
      } catch (callErr) {
        if (callErr.name === 'TimeoutError' || callErr.name === 'AbortError') {
          const timeoutErr = new Error('AI vision request timed out.');
          timeoutErr.code = VALIDATION_ERROR_CODES.NETWORK_TIMEOUT;
          throw timeoutErr;
        }
        if (callErr.code === VALIDATION_ERROR_CODES.AUTH_FAILED || callErr.code === VALIDATION_ERROR_CODES.RATE_LIMITED) {
          throw callErr;
        }
        lastError = callErr;
      }
    }

    if (lastError || !candidateText) {
      const errorCode = lastError?.code || VALIDATION_ERROR_CODES.PROVIDER_ERROR;
      return {
        status: 'ERROR',
        valid: false,
        code: errorCode,
        selectedCategory,
        detectedObject: 'Unknown',
        confidence: 0,
        message: VALIDATION_MESSAGES.ERROR,
        reason: lastError?.message || 'AI vision provider failed to respond.',
      };
    }

    let parsed;
    try {
      parsed = JSON.parse(candidateText);
    } catch {
      const jsonMatch = candidateText.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        parsed = JSON.parse(jsonMatch[0]);
      } else {
        return {
          status: 'UNCERTAIN',
          valid: false,
          selectedCategory,
          detectedObject: 'Unclear',
          confidence: 0.3,
          message: VALIDATION_MESSAGES.UNCERTAIN,
          reason: 'AI vision response could not be parsed as structured JSON.',
        };
      }
    }

    if (parsed.status === 'VALID') {
      return {
        status: 'VALID',
        valid: true,
        selectedCategory,
        detectedObject: parsed.detectedObject || item || selectedCategory,
        confidence: parsed.confidence || 0.95,
        message: VALIDATION_MESSAGES.VALID,
        reason: parsed.reason,
      };
    }

    if (parsed.status === 'INVALID') {
      return {
        status: 'INVALID',
        valid: false,
        selectedCategory,
        detectedObject: parsed.detectedObject || 'Unmatched object',
        confidence: parsed.confidence || 0.9,
        message: VALIDATION_MESSAGES.INVALID,
        reason: parsed.reason,
      };
    }

    return {
      status: 'UNCERTAIN',
      valid: false,
      selectedCategory,
      detectedObject: parsed.detectedObject || 'Unclear',
      confidence: parsed.confidence || 0.3,
      message: VALIDATION_MESSAGES.UNCERTAIN,
      reason: parsed.reason || 'Image contents were not identifiable with confidence.',
    };
  } catch (error) {
    return {
      status: 'ERROR',
      valid: false,
      code: error.code || VALIDATION_ERROR_CODES.PROVIDER_ERROR,
      selectedCategory,
      detectedObject: 'Unknown',
      confidence: 0,
      message: VALIDATION_MESSAGES.ERROR,
      reason: error.message,
    };
  }
}

/**
 * Deterministic validation handler for automated test suites and mock mode.
 */
function handleMockValidation({ category, type, item, testScenario, buffer }) {
  if (testScenario === 'api_unavailable' || testScenario === 'error') {
    return {
      status: 'ERROR',
      valid: false,
      code: VALIDATION_ERROR_CODES.PROVIDER_ERROR,
      selectedCategory: category,
      detectedObject: 'Unknown',
      confidence: 0,
      message: VALIDATION_MESSAGES.ERROR,
      reason: 'Simulated AI API failure',
    };
  }

  if (testScenario === 'blurry' || testScenario === 'unclear') {
    return {
      status: 'UNCERTAIN',
      valid: false,
      selectedCategory: category,
      detectedObject: 'Unclear',
      confidence: 0.25,
      message: VALIDATION_MESSAGES.UNCERTAIN,
      reason: 'Image is blurry or unclear.',
    };
  }

  // Check if test scenario specifies the detected object
  const detectedObject = testScenario || item || 'Object';
  const detectedLower = detectedObject.toLowerCase();

  // Cross-category incompatibility checks
  const conflicts = [
    { label: 'water bottle', belongsTo: 'Accessories', conflictsWith: ['Electronics', 'Clothing', 'Documents'] },
    { label: 'shoes', belongsTo: 'Clothing', conflictsWith: ['Documents', 'Electronics', 'Jewellery'] },
    { label: 'spectacles', belongsTo: 'Accessories', conflictsWith: ['Documents', 'Bags', 'Clothing'] },
    { label: 'sunglasses', belongsTo: 'Accessories', conflictsWith: ['Documents', 'Bags', 'Clothing'] },
    { label: 'laptop', belongsTo: 'Electronics', conflictsWith: ['Clothing', 'Documents', 'Jewellery'] },
    { label: 'backpack', belongsTo: 'Bags', conflictsWith: ['Electronics', 'Jewellery', 'Documents'] },
    { label: 'shirt', belongsTo: 'Clothing', conflictsWith: ['Electronics', 'Documents', 'Bags'] },
    { label: 'wallet', belongsTo: 'Wallets', conflictsWith: ['Electronics', 'Clothing'] },
  ];

  for (const c of conflicts) {
    if (detectedLower.includes(c.label)) {
      if (category === c.belongsTo || category === 'Other') {
        return {
          status: 'VALID',
          valid: true,
          selectedCategory: category,
          detectedObject: c.label.charAt(0).toUpperCase() + c.label.slice(1),
          confidence: 0.95,
          message: VALIDATION_MESSAGES.VALID,
        };
      }
      if (c.conflictsWith.includes(category)) {
        return {
          status: 'INVALID',
          valid: false,
          selectedCategory: category,
          detectedObject: c.label.charAt(0).toUpperCase() + c.label.slice(1),
          confidence: 0.92,
          message: VALIDATION_MESSAGES.INVALID,
        };
      }
    }
  }

  // Check visual label keywords
  const detectedCat = detectCategoryFromLabels([detectedObject])?.detectedCategory;
  if (detectedCat && detectedCat !== category && category !== 'Other') {
    return {
      status: 'INVALID',
      valid: false,
      selectedCategory: category,
      detectedObject: detectedObject,
      confidence: 0.9,
      message: VALIDATION_MESSAGES.INVALID,
    };
  }

  return {
    status: 'VALID',
    valid: true,
    selectedCategory: category,
    detectedObject: detectedObject,
    confidence: 0.9,
    message: VALIDATION_MESSAGES.VALID,
  };
}

// Backward compatibility alias for validatePhotoCategory
export const validatePhotoCategory = async (opts) => {
  const result = await validateImageWithAI(opts);
  return {
    valid: result.valid,
    status: result.status,
    detectedCategory: result.detectedObject,
    message: result.message,
  };
};
