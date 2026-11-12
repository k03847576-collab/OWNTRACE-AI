# Category Photo Validation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ensure uploaded photos for lost and found reports are analyzed and compared with the selected category; if the photo does not match the category, the photo is not considered and the user is alerted with "Uploaded photo is not valid as category."

**Architecture:** 
1. Real-time vision-to-category mapping rules defined in `shared/item-categories.js` linking visual objects (e.g., spectacles, sunglasses, bags, phones, cards) to the 8 platform categories.
2. Server-side validation module (`server/services/vision-validator.js`) and endpoint `POST /api/ai/validate-photo` with support for Google Gemini Vision API (when `GEMINI_API_KEY`/`AI_API_KEY` is set) and structured heuristic classification.
3. Client-side classifier in `src/services/image-classifier.js` utilizing in-browser vision intelligence to analyze selected image files in real time upon upload and category changes.
4. UI enhancements in `src/App.jsx` (`ReportForm` and `UploadThumbnail`) providing real-time feedback, status badges, blocking or discarding invalid photos, and presenting the message: "Uploaded photo is not valid as category."

**Tech Stack:** React 18, Vite, Express, Node.js, TensorFlow.js/MobileNet vision classification, Gemini Multimodal Vision API, CSS.

**Spec:** User request: "when the user is submitting the losted/found item reports, analyze the category and the uploaded photo, after the comparision of the category and the uploaded photo, is not similar that photo will not be considered , user gets a msg like uploaded photo is not valid as category."

## Global Constraints
- Do not break existing report creation, JWT authentication, Google OAuth, or MongoDB Atlas persistence.
- Timezone rules (`Asia/Kolkata`) and date constraints (lost: past 7 days, found: up to today) must remain strictly preserved.
- When an uploaded photo is not similar to the selected category: that photo must not be considered/stored in the report, and the user must be notified with the message: "Uploaded photo is not valid as category."
- If the category is "Other", valid items are accepted.
- When switching categories in the form, existing uploaded photos must be re-evaluated against the new category.

## Review Focus
- Photo of spectacles/sunglasses uploaded with category "Documents" or "Bags" must be rejected with message "Uploaded photo is not valid as category."
- Photo of mobile phone / laptop uploaded with category "Electronics" must be accepted.
- Photo of backpack / handbag uploaded with category "Bags" must be accepted.
- Photo of wallet uploaded with category "Wallets" must be accepted.
- Mismatched photos must never be persisted to MongoDB Atlas or the filesystem when creating reports.

---

### Task 1: Category Visual Keywords and Mapping Engine

**Files:**
- Modify: `shared/item-categories.js`
- Test: `test/category-photo-validation.test.js`

**Interfaces:**
- Produces: `isImageLabelMatchingCategory(label, category)` and `detectCategoryFromLabels(labels)` in `shared/item-categories.js`.
- Consumes: `CATEGORY_ITEMS` in `shared/item-categories.js`.

- [ ] **Step 1: Write failing tests in `test/category-photo-validation.test.js`**
- [ ] **Step 2: Run test to verify it fails (`node --test test/category-photo-validation.test.js`)**
- [ ] **Step 3: Implement `isImageLabelMatchingCategory` and `detectCategoryFromLabels` in `shared/item-categories.js`**
- [ ] **Step 4: Run test to verify it passes**

---

### Task 2: Server-Side Vision Validator and Photo Validation Route

**Files:**
- Create: `server/services/vision-validator.js`
- Modify: `server/index.js`
- Test: `test/category-photo-validation.test.js`

**Interfaces:**
- Produces: `validatePhotoCategory(buffer, mimetype, category, item)` in `server/services/vision-validator.js`.
- Route: `POST /api/ai/validate-photo` returning `{ valid, detected, message }`.
- Route: `POST /api/reports` filtering out invalid photos or rejecting if photo is not valid as category.

- [ ] **Step 1: Write tests for `validatePhotoCategory` and `POST /api/ai/validate-photo`**
- [ ] **Step 2: Implement `server/services/vision-validator.js` with Gemini Vision API fallback**
- [ ] **Step 3: Wire route in `server/index.js` and add category validation to `POST /api/reports`**
- [ ] **Step 4: Verify test passes**

---

### Task 3: Client-Side Real-Time Image Classifier Service

**Files:**
- Create: `src/services/image-classifier.js`
- Test: Verified via Vite build and synthetic test

**Interfaces:**
- Produces: `analyzeImageCategory(fileOrDataUrl, category)` in `src/services/image-classifier.js`.
- Returns: `{ valid: boolean, detected: string, predictedCategory: string, message: string }`.

- [ ] **Step 1: Implement `src/services/image-classifier.js` with browser Image/Canvas and MobileNet loader with fallback**
- [ ] **Step 2: Verify module export and syntax**

---

### Task 4: Frontend UI Integration in ReportForm and UploadThumbnail

**Files:**
- Modify: `src/App.jsx`
- Modify: `src/style.css`

**Interfaces:**
- Consumes: `analyzeImageCategory` from `src/services/image-classifier.js`.
- UI: Real-time visual status badges on `UploadThumbnail`, re-check on category dropdown change, filter out invalid photos from `FormData` so they are not considered, and show notice: "Uploaded photo is not valid as category."

- [ ] **Step 1: Update `UploadThumbnail` to accept validation status (`checking`, `valid`, `invalid`) and show badges**
- [ ] **Step 2: Update `ReportForm` in `src/App.jsx` to validate photos on upload and on category change**
- [ ] **Step 3: Ensure invalid photos are excluded from submission and show message `Uploaded photo is not valid as category.`**
- [ ] **Step 4: Add styling for validation badges and warnings in `src/style.css`**
- [ ] **Step 5: Run `npm run build` to verify 0 frontend build errors**

---

### Task 5: Full Verification, Deployment, and Live Verification

**Files:**
- Verify: Full test suite (`npm test`)
- Verify: Frontend production build (`npm run build`)
- Git: Stage, commit, and push to GitHub `main`
- Verify: Deployed Render service at `https://owntrace-ai-2.onrender.com`

- [ ] **Step 1: Run `npm test` to verify all 65+ unit tests pass**
- [ ] **Step 2: Run `npm run build` to verify clean Vite build**
- [ ] **Step 3: Commit and push changes to GitHub `main` branch**
- [ ] **Step 4: Monitor Render deployment and verify live site**
