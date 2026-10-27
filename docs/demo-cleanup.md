# Demo-data cleanup preview

OWN_TRACE AI does not delete reports, audits, conversations, claims, or uploads automatically. A newly created account starts with an empty **My reports** list, which is the recommended way to prepare a fresh demonstration.

For a read-only inventory of reports explicitly marked with `demo: true`, run:

```powershell
npm run demo:cleanup:preview
```

The preview lists only report references, identifies linked records that make a report unsafe to remove, and performs no cleanup. It does not alter the JSON store, uploads, or audit history.

If the preview shows a report with a claim, message, confirmation, notification, custody record, uploaded image, or audit record, it is deliberately blocked. Do not remove it with this project tooling. Any real cleanup design requires separate written approval, a reviewed backup, and a transaction-aware plan that preserves audit history.
