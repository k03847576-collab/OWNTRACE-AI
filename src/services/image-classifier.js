import { isImageLabelMatchingCategory, detectCategoryFromLabels } from '../../shared/item-categories.js';

let modelPromise = null;

function loadScript(src) {
  return new Promise((resolve, reject) => {
    if (document.querySelector(`script[src="${src}"]`)) {
      resolve();
      return;
    }
    const script = document.createElement('script');
    script.src = src;
    script.crossOrigin = 'anonymous';
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error(`Failed to load script ${src}`));
    document.head.appendChild(script);
  });
}

async function getMobileNetModel() {
  if (typeof window === 'undefined') return null;
  if (window._owntraceMobilenet) return window._owntraceMobilenet;
  if (modelPromise) return modelPromise;

  modelPromise = (async () => {
    try {
      if (!window.tf) {
        try {
          await loadScript('https://cdn.jsdelivr.net/npm/@tensorflow/tfjs@4.22.0/dist/tf.min.js');
        } catch {
          await loadScript('https://unpkg.com/@tensorflow/tfjs@4.22.0/dist/tf.min.js');
        }
      }
      if (!window.mobilenet) {
        try {
          await loadScript('https://cdn.jsdelivr.net/npm/@tensorflow-models/mobilenet@2.1.1/dist/mobilenet.min.js');
        } catch {
          await loadScript('https://unpkg.com/@tensorflow-models/mobilenet@2.1.1/dist/mobilenet.min.js');
        }
      }
      if (window.mobilenet && window.mobilenet.load) {
        const model = await window.mobilenet.load({ version: 2, alpha: 1.0 });
        window._owntraceMobilenet = model;
        return model;
      }
    } catch (err) {
      console.warn('MobileNet could not be loaded in browser, falling back to server validation:', err.message);
    }
    return null;
  })();

  return modelPromise;
}

function loadImageElement(fileOrUrl) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    let url = '';
    if (typeof fileOrUrl === 'string') {
      url = fileOrUrl;
    } else if (fileOrUrl instanceof Blob || fileOrUrl instanceof File) {
      url = URL.createObjectURL(fileOrUrl);
    } else {
      return reject(new Error('Invalid image source'));
    }

    img.onload = () => {
      if (typeof fileOrUrl !== 'string') URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = (e) => {
      if (typeof fileOrUrl !== 'string') URL.revokeObjectURL(url);
      reject(e);
    };
    img.src = url;
  });
}

/**
 * Analyzes an image file against the selected category.
 * Returns: { valid: boolean, detected?: string, detectedCategory?: string, message?: string, labels?: string[] }
 */
export async function analyzeImageCategory(file, selectedCategory) {
  if (!selectedCategory || selectedCategory === 'Other') {
    return { valid: true };
  }

  // 1. Try In-Browser Vision Classifier (MobileNet)
  try {
    const model = await getMobileNetModel();
    if (model) {
      const img = await loadImageElement(file);
      const predictions = await model.classify(img, 3);
      if (predictions && predictions.length > 0) {
        const labels = predictions.map((p) => p.className);
        const matchResult = isImageLabelMatchingCategory(labels, selectedCategory);
        return {
          valid: matchResult.valid,
          detected: labels[0],
          detectedCategory: matchResult.detectedCategory,
          message: matchResult.message,
          labels,
        };
      }
    }
  } catch (err) {
    console.warn('Client-side vision analysis skipped/failed:', err.message);
  }

  // 2. Fallback to Server AI Validation endpoint (/api/ai/validate-photo)
  if (typeof fetch !== 'undefined' && (file instanceof File || file instanceof Blob)) {
    try {
      const body = new FormData();
      body.append('image', file);
      body.append('category', selectedCategory);
      const token = typeof localStorage !== 'undefined' ? localStorage.getItem('ot-token') : null;
      const res = await fetch('/api/ai/validate-photo', {
        method: 'POST',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        body,
      });
      if (res.ok) {
        const data = await res.json();
        return data;
      }
    } catch (err) {
      console.warn('Server photo validation error:', err.message);
    }
  }

  // If both are unavailable or offline, allow by default rather than completely blocking
  return { valid: true };
}
