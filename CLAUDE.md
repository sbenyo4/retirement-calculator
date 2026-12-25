# Retirement Calculator

React 19 + Vite 7 single-page app in plain JavaScript (no TypeScript), styled with Tailwind 3. Firebase provides
sign-in and Firestore storage. There is no backend: AI providers (Gemini, OpenAI, Anthropic) are called from the browser.

## Commands

- `npm run dev`: dev server
- `npm run test:run`: all unit and screen tests, including an ESLint check of `src`
- `npx vitest run path/to/file.test.js`: one test file
- `npm run test:e2e`: Playwright, starts its own server on port 5189 (uses Edge on Windows)
- `npm run test:coverage`: coverage report
- `npm run build`: production build

On Windows, run Vitest from a path with an uppercase drive letter (`C:\...`). From `c:\...` every suite fails with
"Cannot read properties of undefined (reading 'config')" or "failed to find the runner".

## Layout

- `src/App.jsx`: top-level state and wiring
- `src/utils/calculator.js`: projection entry point; the steps live in `src/utils/calculators/`
- `src/utils/pensionCalculator.js`: pensions, National Insurance and tax on them
- `src/utils/fiscalDefaults.js`: default fiscal parameters
- `src/utils/ai-*.js`, `src/config/ai-models.js`: AI calls, prompts and model list
- `src/utils/db.js`: all Firestore access; `firestore.rules` limits each user to their own data
- `src/workers/`: heavy simulations run in web workers
- `src/utils/translations.js`: `en` and `he` strings
- `e2e/`: browser tests on a fixture page, without sign-in or Firebase

## Money rules

- Amounts are nominal ("account" shekels) by default. Purchasing power is a secondary view behind a toggle.
- Deposits and withdrawals are fixed in shekels. Budget expenses rise with inflation.
- The entered return rate is already net of management fees; never subtract fees again.
- Pension and manager's insurance that start at or after the plan's end age fund later years, not the plan itself.
- Savings grow at the plan's return until the plan's end age (or the later `pensionRateStartAge` the user set), then at the
  pension window's rate. Buckets exist only until that age; after it the savings are one sum at that rate. Every screen
  must use `src/utils/postPlanGrowth.js` for this.
- After the plan's end age the pension pays for the target of the plan's last year (fixed shekels). What it does not cover
  is drawn from the savings with the tax on it; a surplus is added to them. Every screen must take balances and draws
  from `src/utils/postPlanSavings.js`, never compute its own.
- The spending goal is a user setting (default 75%); do not hard-code it.

## UI rules

- Every string and layout must work in Hebrew (right to left) and English, and in light and dark themes
  (`src/hooks/useThemeClasses.js`).
- Never cut text or amounts with an ellipsis.
- Passing tests do not prove a UI change works: look at the screen in a browser too.

## Secrets

Published files are public, and every push to `main` is deployed by Vercel. `envPrefix` in `vite.config.js` therefore
lets only `VITE_FIREBASE_*` values (not secret) into a build. AI keys in `.env` work in the dev server only; on the
site each user enters their own key in the AI settings. Do not widen `envPrefix` for builds.

## Dependencies

- `xlsx` is installed from cdn.sheetjs.com because the npm registry copy is outdated and has known vulnerabilities.
- If npm 10 fails with `Cannot read properties of null (reading 'edgesOut')`, run the same command with `npx npm@11`.
