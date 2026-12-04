Shared route mapping for the React site is in legacyRoutes.js.

The existing Apps Script API and authentication client are still in public/legacy/portal/assets/js/api.js so legacy workflows and the migrated React forms share the same request format, token storage, and redirects. Keep it in place until all dependent pages are migrated and verified.
