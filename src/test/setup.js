import '@testing-library/jest-dom';

// Browser mocks — skipped for node-environment tests (e.g. lint.test.js)
if (typeof window !== 'undefined') {
    // Mock window.matchMedia for responsive tests
    Object.defineProperty(window, 'matchMedia', {
        writable: true,
        value: (query) => ({
            matches: false,
            media: query,
            onchange: null,
            addListener: () => { },
            removeListener: () => { },
            addEventListener: () => { },
            removeEventListener: () => { },
            dispatchEvent: () => { },
        }),
    });

    // Mock localStorage
    const localStorageMock = {
        getItem: vi.fn(),
        setItem: vi.fn(),
        removeItem: vi.fn(),
        clear: vi.fn(),
    };
    Object.defineProperty(window, 'localStorage', { value: localStorageMock });

    // jsdom has no ResizeObserver (used by charts/layout code)
    if (typeof window.ResizeObserver === 'undefined') {
        window.ResizeObserver = class ResizeObserver {
            observe() { }
            unobserve() { }
            disconnect() { }
        };
        globalThis.ResizeObserver = window.ResizeObserver;
    }
}
