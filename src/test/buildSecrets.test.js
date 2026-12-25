// @vitest-environment node
import { describe, it, expect } from 'vitest';
import viteConfig from '../../vite.config.js';

// Everything in a build is public: only the Firebase web config may be copied into it.
describe('build secrets', () => {
    it('exposes only Firebase variables to a production build', () => {
        expect(viteConfig({ command: 'build', mode: 'production' }).envPrefix).toBe('VITE_FIREBASE_');
    });

    it('keeps AI keys from .env available in the dev server', () => {
        expect(viteConfig({ command: 'serve', mode: 'development' }).envPrefix).toBe('VITE_');
    });
});
