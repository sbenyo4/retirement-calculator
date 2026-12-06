// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { ESLint } from 'eslint';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

// Runs the project's ESLint config as part of the test suite, so `npm test` fails on lint
// errors (e.g. an undefined variable or JSX tag such as <Icon /> after a rename) and not
// only when someone remembers to run `npm run lint`. Warnings are allowed.
describe('lint', () => {
    it('src has no ESLint errors', async () => {
        const eslint = new ESLint({
            cwd: root,
            cache: true,
            cacheLocation: path.join(root, 'node_modules/.cache/eslint-test/'),
        });
        const results = await eslint.lintFiles(['src/**/*.{js,jsx}']);
        const errors = results.flatMap((r) =>
            r.messages
                .filter((m) => m.severity === 2)
                .map((m) => `${path.relative(root, r.filePath)}:${m.line}:${m.column} ${m.message} (${m.ruleId})`)
        );
        expect(errors).toEqual([]);
    }, 120_000);
});
