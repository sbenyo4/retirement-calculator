import React, { Suspense } from 'react';
import { render, screen, act, cleanup, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { DEFAULT_INPUTS, EVENT_TYPES } from '../constants';
import { translations } from '../utils/translations';
import { calculateRetirementProjection } from '../utils/calculator';

// Smoke tests: render every main screen and modal and fail on any render-time error
// (e.g. "Icon is not defined" after a rename). Unit tests cover calculations; these cover
// that the UI actually mounts. Firebase/auth are mocked; DB reads resolve to "no data".

// Chart.js needs a real canvas; charts render as placeholders here (their data code still runs in the parents)
vi.mock('react-chartjs-2', () => {
    const Placeholder = () => <div data-testid="chart" />;
    return { Line: Placeholder, Bar: Placeholder, Doughnut: Placeholder, Pie: Placeholder, Scatter: Placeholder, Chart: Placeholder, Radar: Placeholder, Bubble: Placeholder, PolarArea: Placeholder };
});
vi.mock('../contexts/ThemeContext', () => ({
    useTheme: () => ({ theme: 'dark', toggleTheme: () => {} }),
    ThemeProvider: ({ children }) => children,
}));
vi.mock('../contexts/AuthContext', () => ({
    useAuth: () => ({ currentUser: { uid: 'smoke-user', email: 'smoke@test.local' }, logout: async () => {} }),
    AuthProvider: ({ children }) => children,
}));
vi.mock('../utils/db', async () => {
    // Every db export becomes an async no-op (reads resolve to null) — no Firebase in tests.
    const fs = await import('node:fs');
    const path = await import('node:path');
    const { fileURLToPath } = await import('node:url');
    const dir = path.dirname(fileURLToPath(import.meta.url));
    const source = fs.readFileSync(path.join(dir, '../utils/db.js'), 'utf8');
    const names = [...source.matchAll(/^export\s+(?:async\s+)?(?:function|const|let)\s+([A-Za-z0-9_]+)/gm)].map((m) => m[1]);
    const mod = {};
    for (const name of names) mod[name] = vi.fn(async () => null);
    return mod;
});

const language = 'he';
const t = (key) => translations[language]?.[key] ?? translations.en?.[key] ?? key;

const thisYear = new Date().getFullYear();
const inputs = {
    ...DEFAULT_INPUTS,
    currentAge: 50,
    retirementStartAge: 55,
    retirementEndAge: 85,
    currentSavings: 2_000_000,
    monthlyContribution: 5000,
    monthlyNetIncomeDesired: 12000,
    annualReturnRate: 6,
    taxRate: 25,
    lifeEvents: [
        { id: 'e1', type: EVENT_TYPES.ONE_TIME_EXPENSE, amount: 100000, description: 'רכב', startDate: { year: thisYear + 8, month: 3 }, enabled: true, taxable: false },
        { id: 'e2', type: EVENT_TYPES.EXPENSE_CHANGE, monthlyChange: -2000, description: 'ירידה בהוצאות', startDate: { year: thisYear + 20, month: 1 }, enabled: true },
    ],
};
const results = calculateRetirementProjection(inputs);
const noop = () => {};
const budgetItems = [
    { id: 'rent', categoryId: 'housing', label: 'שכירות', amount: 5000, frequency: 'monthly', enabled: true },
    { id: 'food', categoryId: 'food', label: 'סופר', amount: 3000, frequency: 'monthly', enabled: true },
    { id: 'trip', categoryId: 'entertainment', label: 'חופשה', amount: 20000, frequency: 'annual', enabled: true },
];

/** Renders, lets lazy chunks / effects / async loads settle, and fails on any thrown error. */
async function renderSettled(element) {
    const errors = [];
    const onError = (e) => { errors.push(e.error || e.message); e.preventDefault?.(); };
    window.addEventListener('error', onError);
    let utils;
    try {
        await act(async () => {
            utils = render(<Suspense fallback={<div data-testid="suspense-fallback" />}>{element}</Suspense>);
        });
        // Allow promise chains (db loads, lazy imports) to resolve
        for (let i = 0; i < 5; i++) {
            await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
        }
    } finally {
        window.removeEventListener('error', onError);
    }
    expect(errors).toEqual([]);
    return utils;
}

afterEach(() => cleanup());

describe('screens render without errors', () => {
    it('ResultsDashboard: purchasing-power button in the results header switches the amounts', async () => {
        const { ResultsDashboard } = await import('../components/ResultsDashboard');
        const { fireEvent } = await import('@testing-library/react');
        const { setDisplayPref, getDisplayPref } = await import('../utils/displayPrefs');
        const { toPurchasingPower } = await import('../utils/valueView');
        setDisplayPref('valueView', 'account');
        const inflInputs = { ...inputs, inflationRate: 2 };
        const inflResults = calculateRetirementProjection(inflInputs);
        const props = {
            results: inflResults, inputs: inflInputs, setInputs: noop, t, language, calculationMode: 'math',
            profiles: [], selectedProfileIds: [], setSelectedProfileIds: noop, profileResults: [],
            setShowInterestSensitivity: noop, setShowIncomeSensitivity: noop, setShowAgeSensitivity: noop,
        };
        await renderSettled(<ResultsDashboard {...props} />);
        expect(screen.queryByRole('radio', { name: 'כוח קנייה' })).toBeNull(); // not in the tab bar
        const endAmount = () => Number(screen.getByText(`${t('balanceAtEnd')}:`).nextElementSibling.textContent.replace(/\D/g, ''));
        const inAccount = endAmount();
        expect(inAccount).toBe(Math.round(inflResults.balanceAtEnd));
        const btn = screen.getByTestId('value-view-toggle');
        expect(btn).toHaveAttribute('aria-pressed', 'false');
        await act(async () => { fireEvent.click(btn); });
        expect(getDisplayPref('valueView')).toBe('today');
        expect(localStorage.setItem).toHaveBeenCalledWith('rc.valueView', 'today'); // remembered (storage is mocked here)
        expect(screen.getByTestId('value-view-toggle')).toHaveAttribute('aria-pressed', 'true');
        expect(endAmount()).toBe(Math.round(toPurchasingPower(inflResults, inflInputs).balanceAtEnd));
        expect(endAmount()).toBeLessThan(inAccount);
        await act(async () => { fireEvent.click(screen.getByTestId('value-view-toggle')); });
        expect(endAmount()).toBe(inAccount);
        cleanup();
        // No inflation: no button
        await renderSettled(<ResultsDashboard {...props} inputs={inputs} results={results} />);
        expect(screen.queryByTestId('value-view-toggle')).toBeNull();
    });

    it('RetirementSummaryView: invalid inputs (current age past the retirement age) show what to fix, no crash', async () => {
        const { default: RetirementSummaryView } = await import('../components/RetirementSummaryView');
        const lastValid = calculateRetirementProjection(inputs);
        const bad = { ...inputs, currentAge: parseFloat(inputs.retirementStartAge) + 0.5 };
        await renderSettled(<RetirementSummaryView inputs={bad} results={lastValid} language={language} t={t} />);
        const box = screen.getByTestId('summary-invalid-inputs');
        expect(box.textContent).toContain('הקלט לא תקין');
        expect(box.textContent).toContain('גיל פרישה');
    });

    it('RetirementSummaryView: purchasing-power button in the header (hidden in compare mode)', async () => {
        const { default: RetirementSummaryView } = await import('../components/RetirementSummaryView');
        const { fireEvent } = await import('@testing-library/react');
        const { setDisplayPref, getDisplayPref } = await import('../utils/displayPrefs');
        setDisplayPref('valueView', 'account');
        const inflInputs = { ...inputs, inflationRate: 2 };
        await renderSettled(<RetirementSummaryView inputs={inflInputs} results={calculateRetirementProjection(inflInputs)} language={language} t={t} />);
        await act(async () => { fireEvent.click(screen.getByTestId('value-view-toggle')); });
        expect(getDisplayPref('valueView')).toBe('today');
        setDisplayPref('valueView', 'account');
        cleanup();
        await renderSettled(<RetirementSummaryView inputs={inflInputs} results={calculateRetirementProjection(inflInputs)} language={language} t={t} valueViewEnabled={false} />);
        expect(screen.queryByTestId('value-view-toggle')).toBeNull();
    }, 30000);

    it('ResultsDashboard — every tab (results, insights, budget, summary)', async () => {
        const { ResultsDashboard } = await import('../components/ResultsDashboard');
        await renderSettled(
            <ResultsDashboard
                results={results}
                inputs={inputs}
                setInputs={noop}
                t={t}
                language={language}
                calculationMode="math"
                profiles={[]}
                selectedProfileIds={[]}
                setSelectedProfileIds={noop}
                profileResults={[]}
                setShowInterestSensitivity={noop}
                setShowIncomeSensitivity={noop}
                setShowAgeSensitivity={noop}
            />
        );
        for (const tab of ['tab:results', 'tab:insights', 'tab:budget', 'tab:summary']) {
            const errors = [];
            const onError = (e) => { errors.push(e.error || e.message); e.preventDefault?.(); };
            window.addEventListener('error', onError);
            await act(async () => { window.dispatchEvent(new CustomEvent('app:command', { detail: tab })); });
            for (let i = 0; i < 5; i++) {
                await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
            }
            window.removeEventListener('error', onError);
            expect(errors, tab).toEqual([]);
        }
        // The summary tab really mounted (lazy chunk loaded)
        expect((await screen.findAllByText(/יתרה בגיל/, {}, { timeout: 10_000 })).length).toBeGreaterThan(0);
        // The numerical chart unmounts on other tabs, but its display choices survive.
        const switchTab = detail => act(async () => {
            window.dispatchEvent(new CustomEvent('app:command', { detail }));
        });
        await switchTab('tab:results');
        fireEvent.click(await screen.findByRole('button', { name: 'השוואת אסטרטגיות' }));
        await switchTab('tab:summary');
        expect(screen.queryByText('השוואת סיכויים')).toBeNull();
        await switchTab('tab:results');
        expect(await screen.findByRole('button', { name: 'השוואת אסטרטגיות' })).toHaveAttribute('aria-pressed', 'true');
        expect(screen.getByText('השוואת סיכויים')).toBeVisible();
    }, 30_000);

    it('RetirementChecklist', async () => {
        const { default: RetirementChecklist } = await import('../components/RetirementChecklist');
        const { container } = await renderSettled(
            <RetirementChecklist inputs={inputs} results={results} language={language} t={t} />
        );
        expect(container.textContent.length).toBeGreaterThan(0);
    });

    it('RetirementChecklist: the action plan opens, filters by period and marks items done', async () => {
        const { default: RetirementChecklist } = await import('../components/RetirementChecklist');
        const { fireEvent } = await import('@testing-library/react');
        await renderSettled(
            <RetirementChecklist inputs={inputs} results={results} language={language} t={t} />
        );
        await act(async () => { fireEvent.click(screen.getByText('תוכנית פעולה')); });
        const dialog = await screen.findByRole('dialog', { name: 'תוכנית פעולה' }, { timeout: 10_000 });
        expect(dialog).toBeInTheDocument();
        expect(screen.getByText('הצעדים הבאים')).toBeInTheDocument();
        const list = screen.getByTestId('plan-list');
        const doneButtons = () => list.querySelectorAll('button[aria-label^="סמן כבוצע"]');
        expect(doneButtons().length).toBe(5);
        expect(screen.getByText('התקדמות לפי נושא')).toBeInTheDocument();
        // Marking the first step done moves it out of the list and updates the header count
        const header = () => dialog.querySelector('h3').nextElementSibling.textContent;
        expect(header()).toMatch(/^0 מתוך/);
        await act(async () => { fireEvent.click(doneButtons()[0]); });
        expect(header()).toMatch(/^1 מתוך/);
        // A period tile lists that period's items
        const later = screen.getByTestId('plan-bucket-later');
        await act(async () => { fireEvent.click(later); });
        expect(later).toHaveAttribute('aria-pressed', 'true');
        expect(screen.getByText('חזרה לצעדים הבאים')).toBeInTheDocument();
    });

    it('RetirementChecklist: in-progress and recurring tasks, with their filters and done date', async () => {
        const { default: RetirementChecklist } = await import('../components/RetirementChecklist');
        const { fireEvent, within } = await import('@testing-library/react');
        const { container } = await renderSettled(
            <RetirementChecklist inputs={inputs} results={results} language={language} t={t} />
        );
        // Open the first category so its items render
        await act(async () => { fireEvent.click(screen.getAllByTestId('checklist-category')[0]); });
        const items = () => [...container.querySelectorAll('[id^="checklist-item-"]')];
        expect(items().length).toBeGreaterThan(1);
        const [first, second] = items();
        const inProgressFilter = () => screen.getByTestId('checklist-filter-inProgress');

        // In progress: toggle on → badge + filter count
        await act(async () => { fireEvent.mouseDown(within(first).getByRole('button', { name: 'בטיפול' })); });
        expect(within(first).getByText('בטיפול', { selector: 'span' })).toBeInTheDocument();
        expect(inProgressFilter().getAttribute('title')).toBe('בטיפול (1)');

        // Recurring: pick "every 6 months" → starts in progress, recurring filter counts it
        await act(async () => { fireEvent.mouseDown(within(second).getByRole('button', { name: 'משימה חוזרת' })); });
        const menu = await screen.findByRole('menu', { name: 'תדירות חזרה' });
        await act(async () => { fireEvent.mouseDown(within(menu).getByRole('menuitemradio', { name: 'כל 6 חודשים' })); });
        expect(within(second).getByText('כל 6 חודשים')).toBeInTheDocument();
        expect(inProgressFilter().getAttribute('title')).toBe('בטיפול (2)');
        expect(screen.getByTestId('checklist-filter-recurring').getAttribute('title')).toBe('חוזרות (1)');

        // Done: shows today's date and when it comes back; it leaves "in progress"
        await act(async () => { fireEvent.click(within(second).getByRole('button', { name: 'סמן כבוצע' })); });
        expect(within(second).getByText(/^בוצע .* · חוזר ב-/)).toBeInTheDocument();
        expect(inProgressFilter().getAttribute('title')).toBe('בטיפול (1)');

        // The in-progress filter lists only the in-progress item
        await act(async () => { fireEvent.click(inProgressFilter()); });
        expect(items().map(el => el.id)).toEqual([first.id]);
    });

    it('RetirementSummaryView: computed readiness score in the header', async () => {
        const { default: RetirementSummaryView } = await import('../components/RetirementSummaryView');
        await renderSettled(<RetirementSummaryView inputs={inputs} results={results} accountResults={results} language={language} t={t} />);
        const badge = await screen.findByTestId('summary-code-score', {}, { timeout: 20000 });
        expect(badge.parentElement.textContent).toMatch(/\d+\/100/);
        // A click opens the criteria comparison window
        const { fireEvent } = await import('@testing-library/react');
        await act(async () => { fireEvent.click(screen.getByTestId('summary-code-score-button')); });
        const win = screen.getByTestId('score-compare-window');
        expect(win.textContent).toContain('מונטה קרלו');
        expect(screen.getByTestId('score-compare-code').textContent).toMatch(/\d+/);
    }, 30000);

    it('RetirementSummaryView', async () => {
        const { default: RetirementSummaryView } = await import('../components/RetirementSummaryView');
        const { container } = await renderSettled(
            <RetirementSummaryView inputs={inputs} results={results} language={language} t={t} />
        );
        expect(container.textContent).toContain('יתרה בגיל');
    });

    it('BudgetPlanner', async () => {
        const { default: BudgetPlanner } = await import('../components/BudgetPlanner');
        const { container } = await renderSettled(
            <BudgetPlanner inputs={inputs} setInputs={noop} results={results} t={t} language={language} isLight={false} />
        );
        expect(container.textContent.length).toBeGreaterThan(0);
    });

    it('BudgetPlanner: the spending goal field sets the global goal (default 75%) and moves the mark', async () => {
        const { default: BudgetPlanner } = await import('../components/BudgetPlanner');
        await renderSettled(<BudgetPlanner inputs={inputs} setInputs={noop} results={results} t={t} language={language} isLight={false} />);
        const { fireEvent } = await import('@testing-library/react');
        const field = screen.getByTestId('budget-target-pct');
        expect(field.value).toBe('75');
        expect(screen.getByTestId('budget-target-mark').style.insetInlineStart).toBe('75%');
        fireEvent.change(field, { target: { value: '72' } });
        fireEvent.blur(field);
        expect(localStorage.setItem).toHaveBeenCalledWith('rc.budgetTargetPct', '72');
        expect(screen.getByTestId('budget-target-mark').style.insetInlineStart).toBe('72%');
        fireEvent.change(field, { target: { value: '75' } });
        fireEvent.blur(field);
    });

    it('BudgetPlanner: inflation switch follows the parameters, with a clear within/above-target status', async () => {
        const { default: BudgetPlanner } = await import('../components/BudgetPlanner');
        const inflInputs = { ...inputs, inflationRate: 3 };
        await renderSettled(<BudgetPlanner inputs={inflInputs} setInputs={noop} results={calculateRetirementProjection(inflInputs)} t={t} language={language} isLight={false} />);
        expect(screen.getByTestId('budget-inflation-toggle')).not.toBeDisabled();
        const status = screen.getByTestId('budget-inflation-status');
        expect(status.textContent).toContain('3.0%');
        expect(status.getAttribute('title')).toMatch(/באינפלציה של 3.0%/);
        cleanup();
        await renderSettled(<BudgetPlanner inputs={{ ...inputs, inflationRate: 0 }} setInputs={noop} results={results} t={t} language={language} isLight={false} />);
        expect(screen.getByTestId('budget-inflation-toggle')).toBeDisabled();
        expect(screen.getByTestId('budget-inflation-status').getAttribute('title')).toBeNull();
    }, 30000);

    it('FixedVarModal (budget fixed/variable)', async () => {
        const { FixedVarModal } = await import('../components/budget/FixedVarModal');
        await renderSettled(
            <FixedVarModal
                isOpen
                onClose={noop}
                items={budgetItems}
                isHe
                isLight={false}
                currency="₪"
                maxYear={thisYear + 35}
                initialYear={thisYear}
                results={results}
                inputs={inputs}
                retirementModeByYear={{}}
                getResolvedItemsForYear={() => budgetItems}
            />
        );
        expect(document.body.textContent.length).toBeGreaterThan(0);
    });

    it('LeversModal: lists the levers and recalculates when an amount changes', async () => {
        const { default: LeversModal } = await import('../components/LeversModal');
        const { fireEvent } = await import('@testing-library/react');
        await renderSettled(
            <LeversModal isOpen onClose={noop} inputs={inputs} language={language} retirementStartYear={thisYear + 5} />
        );
        for (const id of ['expense', 'contribution', 'work', 'return', 'event:e1']) {
            expect(screen.getByTestId(`lever-${id}`)).toBeInTheDocument();
        }
        expect(screen.getByText('בלי "רכב"')).toBeInTheDocument();
        const expenseRow = screen.getByTestId('lever-expense');
        const before = expenseRow.textContent;
        await act(async () => { fireEvent.change(screen.getByLabelText('משיכה חודשית נמוכה בפרישה'), { target: { value: '2000' } }); });
        for (let i = 0; i < 3; i++) {
            await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
        }
        expect(screen.getByTestId('lever-expense').textContent).not.toBe(before);
        expect(screen.getByTestId('per-unit-expense')).toBeInTheDocument();
    });

    it('LeversModal: the ↑/↓ keys step each field by its own increment', async () => {
        const { default: LeversModal } = await import('../components/LeversModal');
        const { fireEvent } = await import('@testing-library/react');
        await renderSettled(
            <LeversModal isOpen onClose={noop} inputs={inputs} language={language} retirementStartYear={thisYear + 5} />
        );
        const ret = screen.getByLabelText('תוספת תשואה שנתית באחוזים');
        const start = Number(ret.value);
        await act(async () => { fireEvent.keyDown(ret, { key: 'ArrowUp' }); });
        await act(async () => { fireEvent.keyDown(ret, { key: 'ArrowUp' }); });
        expect(ret.value).toBe(String(Number((start + 0.2).toFixed(1))));
        const exp = screen.getByLabelText('משיכה חודשית נמוכה בפרישה');
        const expStart = Number(exp.value);
        await act(async () => { fireEvent.keyDown(exp, { key: 'ArrowDown' }); });
        expect(Number(exp.value)).toBe(expStart - 100);
        const work = screen.getByLabelText('הכנסה חודשית מעבודה בפרישה');
        const workStart = Number(work.value);
        await act(async () => { fireEvent.keyDown(work, { key: 'ArrowUp' }); });
        expect(Number(work.value)).toBe(workStart + 500);
    });

    describe('LocationSuggestModal (trip planner)', () => {
        const savedPlan = {
            id: 'plan1',
            title: 'ליסבון · 5 לילות',
            countryCode: 'PT',
            countryCodes: ['PT'],
            dateLabel: '',
            request: '5 ימים בליסבון',
            savedAt: 1,
            result: {
                title: 'ליסבון · 5 לילות',
                summary: 'טיול קצר לליסבון',
                nights: 5,
                level: 'medium',
                countryCode: 'PT',
                countryCodes: ['PT'],
                costs: { flights: 1500, housing: 2000 },
                total: 3500,
            },
        };

        async function openWithSavedPlan(onClose = noop) {
            const db = await import('../utils/db');
            db.getTripPlans.mockResolvedValueOnce([savedPlan]);
            const { LocationSuggestModal } = await import('../components/budget/LocationSuggestModal');
            const { fireEvent } = await import('@testing-library/react');
            await renderSettled(
                <LocationSuggestModal
                    isOpen onClose={onClose} availableAmount={12000} userMonthlyCost={9000}
                    monthlySavingsAmount={3000} withdrawalMonthlyAmount={12000} year={thisYear}
                    currency="₪" isHe isLight={false}
                />
            );
            const click = async (el) => { await act(async () => { fireEvent.click(el); }); };
            await click(screen.getByText('תוכניות שמורות'));
            await click(screen.getByText('ליסבון · 5 לילות'));
            expect(screen.getByText('טיול קצר לליסבון')).toBeInTheDocument();
            return { db, fireEvent, click };
        }

        let fetchSpy;
        beforeEach(() => { fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('offline')); });
        afterEach(() => fetchSpy.mockRestore());

        it('delete needs a second click; the trip stays as an unsaved plan, chat stays reachable, and closing warns', async () => {
            const onClose = vi.fn();
            const { db, fireEvent, click } = await openWithSavedPlan(onClose);

            await click(screen.getByLabelText('מחק תוכנית'));
            expect(db.deleteTripPlan).not.toHaveBeenCalled();
            await click(screen.getByLabelText('לחץ שוב למחיקה'));
            expect(db.deleteTripPlan).toHaveBeenCalledWith('smoke-user', 'plan1');
            expect(screen.getByText('אין עדיין תוכניות שמורות')).toBeInTheDocument();
            expect(screen.getByText('טיול קצר לליסבון')).toBeInTheDocument();
            expect(screen.getByTitle('צ׳אט על הנסיעה')).toBeInTheDocument();

            // Closing a never-saved trip asks first; a failed save keeps the window open.
            await act(async () => { fireEvent.keyDown(window, { key: 'Escape' }); });
            expect(screen.getByText(/עדיין לא נשמרה/)).toBeInTheDocument();
            db.saveTripPlan.mockRejectedValueOnce(new Error('network'));
            await click(screen.getByText('שמור וצא'));
            expect(onClose).not.toHaveBeenCalled();
            expect(screen.getByText('שמירת התוכנית נכשלה. נסה שוב.')).toBeInTheDocument();

            await act(async () => { fireEvent.keyDown(window, { key: 'Escape' }); });
            await click(screen.getByText('שמור וצא'));
            expect(onClose).toHaveBeenCalledTimes(1);
        });

        it('find mode: the savings budget shows per-month and per-day amounts, not totals', async () => {
            const { LocationSuggestModal } = await import('../components/budget/LocationSuggestModal');
            const { fireEvent } = await import('@testing-library/react');
            await renderSettled(
                <LocationSuggestModal
                    isOpen onClose={noop} availableAmount={12000} userMonthlyCost={9000}
                    monthlySavingsAmount={3000} withdrawalMonthlyAmount={12000} year={thisYear}
                    currency="₪" isHe isLight={false}
                />
            );
            await act(async () => { fireEvent.click(screen.getByText('מצא יעדים')); });
            await act(async () => { fireEvent.click(screen.getByText('חיסכון')); });
            // 3,000/month × 1 month + (12,000 − 3,000)/30 = 300/day × 30 days = 12,000 in total
            // (₪12.0K also appears in the header as the available amount)
            expect(screen.getAllByText('₪12.0K')).toHaveLength(2);
            expect(screen.getByText("₪3.0K×1ח'")).toBeInTheDocument();
            expect(screen.getByText("₪300×30י'")).toBeInTheDocument();
        });

        it('a search still running when the window closes does not show its result after reopening', async () => {
            const { LocationSuggestModal } = await import('../components/budget/LocationSuggestModal');
            const { fireEvent } = await import('@testing-library/react');
            // Hold every network call until after the reopen
            const pending = [];
            fetchSpy.mockImplementation(() => new Promise((_, reject) => { pending.push(reject); }));
            const modal = (isOpen) => (
                <LocationSuggestModal
                    isOpen={isOpen} onClose={noop} availableAmount={12000} userMonthlyCost={9000}
                    monthlySavingsAmount={3000} withdrawalMonthlyAmount={12000} year={thisYear}
                    currency="₪" isHe isLight={false}
                />
            );
            const { rerender } = await renderSettled(modal(true));
            const click = async (el) => { await act(async () => { fireEvent.click(el); }); };
            await click(screen.getByText('מצא יעדים'));
            await click(screen.getByText('זול'));
            await click(screen.getByText('חפש'));
            expect(screen.getByText('מחפש המלצות...')).toBeInTheDocument();

            // Same wrapper as renderSettled, so the modal stays mounted (as in the app)
            const wrap = (el) => <Suspense fallback={null}>{el}</Suspense>;
            await act(async () => { rerender(wrap(modal(false))); });
            await act(async () => { rerender(wrap(modal(true))); });
            // The old search now finishes (it fails: no API key in tests)
            for (let i = 0; i < 8; i++) {
                await act(async () => {
                    pending.splice(0).forEach(reject => reject(new Error('offline')));
                    await new Promise((r) => setTimeout(r, 0));
                });
            }
            await click(screen.getByText('מצא יעדים'));
            expect(screen.queryByText('מחפש המלצות...')).toBeNull();
            expect(screen.queryByText('חסר API key לספק ה-AI שנבחר')).toBeNull();
            expect(screen.getByText('בחר רמת מחיה ולחץ חפש')).toBeInTheDocument();
        });

        it('a failed delete puts the plan back; a failed recalculation keeps the current plan', async () => {
            const { db, click } = await openWithSavedPlan();

            db.deleteTripPlan.mockRejectedValueOnce(new Error('network'));
            await click(screen.getByLabelText('מחק תוכנית'));
            await click(screen.getByLabelText('לחץ שוב למחיקה'));
            expect(screen.getByText('מחיקת התוכנית נכשלה. היא נשארה ברשימה.')).toBeInTheDocument();
            expect(screen.getAllByText('ליסבון · 5 לילות').length).toBeGreaterThan(0);

            // No API key in tests, so the AI call fails.
            await click(screen.getByText('חשב מחדש'));
            for (let i = 0; i < 5; i++) {
                await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
            }
            expect(screen.getByText('חסר API key לספק ה-AI שנבחר')).toBeInTheDocument();
            expect(screen.getByText('טיול קצר לליסבון')).toBeInTheDocument();
        });
    });

    it('BudgetStatsModal', async () => {
        const { BudgetStatsModal } = await import('../components/budget/BudgetStatsModal');
        await renderSettled(
            <BudgetStatsModal
                isOpen
                onClose={noop}
                items={budgetItems}
                isHe
                isLight={false}
                currency="₪"
                inputs={inputs}
                results={results}
                inflationRate={0.025}
                showInflation={false}
                t={t}
                sliderConsumed={false}
                setSliderConsumed={noop}
                showRetirementMode={false}
                setShowRetirementMode={noop}
                isRetirementModeManual={false}
                retirementModeByYear={{}}
                defaultRetirementModeStartYear={thisYear + 5}
                retirementEndYear={thisYear + 35}
                getResolvedItemsForYear={() => budgetItems}
            />
        );
    });

    it('LifeEventsManager and AddEventModal (one-time expense with taxable toggle)', async () => {
        const { default: LifeEventsManager } = await import('../components/LifeEventsManager');
        const { default: AddEventModal } = await import('../components/AddEventModal');
        await renderSettled(
            <LifeEventsManager events={inputs.lifeEvents} onChange={noop} t={t} language={language} currentAge={50} retirementAge={55} retirementEndAge={85} />
        );
        expect(screen.getByText('לא ממוסה')).toBeInTheDocument();
        cleanup();
        await renderSettled(
            <AddEventModal event={inputs.lifeEvents[0]} events={inputs.lifeEvents} onSave={noop} onCancel={noop} t={t} language={language} currentAge={50} retirementAge={55} retirementEndAge={85} />
        );
        expect(screen.getByText('ממוסה (מכירה מהתיק)')).toBeInTheDocument();
    });

    it('ResultsDashboard compare mode: dragging a column header reorders the columns', async () => {
        const { ResultsDashboard } = await import('../components/ResultsDashboard');
        const { fireEvent } = await import('@testing-library/react');
        const profiles = [
            { id: 'p1', name: 'פרופיל אלף', data: inputs },
            { id: 'p2', name: 'פרופיל בית', data: { ...inputs, monthlyContribution: 5000 } },
        ];
        const profileResults = profiles.map(p => ({ id: p.id, name: p.name, results: calculateRetirementProjection(p.data) }));
        await renderSettled(
            <ResultsDashboard
                results={results} inputs={inputs} setInputs={noop} t={t} language={language}
                calculationMode="compare" profiles={profiles} selectedProfileIds={['p1', 'p2']}
                setSelectedProfileIds={noop} profileResults={profileResults}
                setShowInterestSensitivity={noop} setShowIncomeSensitivity={noop} setShowAgeSensitivity={noop}
            />
        );
        const headerOrder = () => screen.getAllByRole('columnheader')
            .map(th => th.textContent)
            .filter(text => text === 'פרופיל אלף' || text === 'פרופיל בית');
        expect(headerOrder()).toEqual(['פרופיל אלף', 'פרופיל בית']);

        const header = (name) => screen.getAllByRole('columnheader').find(th => th.textContent === name);
        const dataTransfer = { setData: noop, getData: () => '', effectAllowed: '', dropEffect: '' };
        await act(async () => { fireEvent.dragStart(header('פרופיל בית'), { dataTransfer }); });
        await act(async () => { fireEvent.dragOver(header('פרופיל אלף'), { dataTransfer }); });
        await act(async () => { fireEvent.drop(header('פרופיל אלף'), { dataTransfer }); });
        expect(headerOrder()).toEqual(['פרופיל בית', 'פרופיל אלף']);
    });

    it('compare mode: the journey button opens the journey, and the picker switches the profile and keeps the year', async () => {
        const { ResultsDashboard } = await import('../components/ResultsDashboard');
        const profiles = [
            { id: 'p1', name: 'פרופיל אלף', data: inputs },
            { id: 'p2', name: 'פרופיל בית', data: { ...inputs, retirementStartAge: 60, retirementEndAge: 80, inflationRate: 0 } },
            { id: 'p3', name: 'לא בהשוואה', data: { ...inputs, retirementStartAge: 58 } },
        ];
        const onFullWidthChange = vi.fn();
        await renderSettled(
            <ResultsDashboard
                results={results} inputs={inputs} setInputs={noop} t={t} language={language}
                calculationMode="compare" profiles={profiles} selectedProfileIds={['p2', 'p1']} profileContext={{ language }}
                setSelectedProfileIds={noop} onFullWidthChange={onFullWidthChange}
                profileResults={profiles.slice(0, 2).map(p => ({ id: p.id, name: p.name, inputs: p.data, results }))}
                setShowInterestSensitivity={noop} setShowIncomeSensitivity={noop} setShowAgeSensitivity={noop}
            />
        );
        await act(async () => { fireEvent.click(screen.getByTestId('compare-journeys-btn')); });
        const picker = await screen.findByTestId('journey-profile-select');
        expect([...picker.options].map(o => o.textContent)).toEqual(['פרופיל בית', 'פרופיל אלף', 'לא בהשוואה']);
        await screen.findByTestId('retirement-journey-view');
        const view = () => screen.getByTestId('retirement-journey-view').textContent;
        const year = () => screen.getByTestId('journey-selected-year-card').textContent.match(/20\d\d/)[0];
        expect(view()).toContain('פרישה בגיל 60');
        expect(onFullWidthChange).toHaveBeenLastCalledWith(true);

        await act(async () => { fireEvent.keyDown(window, { key: 'ArrowRight' }); });
        await act(async () => { fireEvent.keyDown(window, { key: 'ArrowRight' }); });
        const chosen = year();
        await act(async () => { fireEvent.change(picker, { target: { value: 'p1' } }); });
        expect(view()).toContain('פרישה בגיל 55');
        expect(year()).toBe(chosen);

        // Quick buttons only for the compared profiles
        expect(screen.queryByRole('button', { name: 'לא בהשוואה' })).toBeNull();
        expect(screen.getByRole('button', { name: 'פרופיל אלף' })).toHaveAttribute('aria-pressed', 'true');
        await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'פרופיל בית' })); });
        expect(view()).toContain('פרישה בגיל 60');
        expect(year()).toBe(chosen);
        expect(picker.value).toBe('p2');
        // Nothing to convert in this profile: the toggle keeps its place, disabled
        expect(screen.getByTestId('value-view-toggle')).toBeDisabled();

        await act(async () => { fireEvent.click(screen.getByTestId('journey-back-btn')); });
        expect(screen.queryByTestId('retirement-journey-view')).toBeNull();
        expect(screen.getByTestId('compare-journeys-btn')).toBeInTheDocument();
        expect(onFullWidthChange).toHaveBeenLastCalledWith(false);
    });

    it('journey: a partial last plan year shows the totals of its own months, and yearly rates are not shown as one rate', async () => {
        const { default: RetirementJourneyView } = await import('../components/RetirementJourneyView');
        const plan = {
            ...inputs, manualAge: true, currentAge: 52.7, retirementStartAge: 53.7, retirementEndAge: 60, enableBuckets: false,
            monthlyNetIncomeDesired: 12000, yearlyIncomeOverrides: {}, additionalYearlyIncome: [], pensionIncomeSources: [],
            variableRatesEnabled: true, variableRates: { 2030: 3, 2031: 9 },
        };
        await renderSettled(<RetirementJourneyView inputs={plan} results={calculateRetirementProjection(plan)} language={language} />);
        await act(async () => { fireEvent.click(screen.getByTestId('journey-toggle-table-btn')); });
        const row = [...document.querySelectorAll('tbody tr')].find(r => /4 חודשים/.test(r.textContent));
        expect(row.textContent).toContain('48,000');
        expect(row.textContent).not.toContain('144,000');
        expect(screen.getByTestId('journey-plan-rate').textContent).toMatch(/^תשואה משתנה · ממוצע [\d.]+%$/);
    });

    it('InputForm', async () => {
        const { default: InputForm } = await import('../components/InputForm');
        await renderSettled(<InputForm inputs={inputs} setInputs={noop} t={t} language={language} results={results} activeView="parameters" setActiveView={noop} />);
    });

    it('InputForm: the × switches per-year income off and back on without losing it', async () => {
        const { default: InputForm } = await import('../components/InputForm');
        const seen = [];
        const latest = () => seen[seen.length - 1];
        const year = new Date().getFullYear() + 10;
        const Harness = () => {
            const [state, setState] = React.useState({ ...inputs, yearlyIncomeOverrides: { [year]: 9000 } });
            React.useEffect(() => { seen.push(state); }, [state]);
            return <InputForm inputs={state} setInputs={setState} t={t} language={language} results={results} activeView="parameters" setActiveView={noop} />;
        };
        await renderSettled(<Harness />);

        const reset = screen.getByRole('button', { name: /חזרה להכנסה קבועה/ });
        await act(async () => { reset.click(); });
        expect(latest().yearlyIncomeOverrides).toEqual({});
        expect(latest().yearlyIncomeOverridesParked).toEqual({ [year]: 9000 }); // kept, not deleted
        expect(latest().monthlyNetIncomeDesired).toBe(inputs.monthlyNetIncomeDesired);
        expect(screen.queryByRole('button', { name: /חזרה להכנסה קבועה/ })).toBeNull();

        // Switch back: the same per-year income returns
        await act(async () => { screen.getByRole('button', { name: 'החזרת ההכנסה המשתנה לפי שנה' }).click(); });
        expect(latest().yearlyIncomeOverrides).toEqual({ [year]: 9000 });
        expect(latest().yearlyIncomeOverridesParked).toEqual({});
        expect(screen.queryByRole('button', { name: 'החזרת ההכנסה המשתנה לפי שנה' })).toBeNull();
        expect(screen.getByRole('button', { name: /חזרה להכנסה קבועה/ })).toBeTruthy();
    });

    it('InputForm (life events view)', async () => {
        const { default: InputForm } = await import('../components/InputForm');
        await renderSettled(<InputForm inputs={inputs} setInputs={noop} t={t} language={language} results={results} activeView="events" setActiveView={noop} />);
    });

    it('InputForm: variable rates toggle is independent of the withdrawal strategy', async () => {
        const { default: InputForm } = await import('../components/InputForm');
        const seen = [];
        const latest = () => seen[seen.length - 1];
        const Harness = () => {
            const [state, setState] = React.useState({ ...inputs, withdrawalStrategy: 'fixed', variableRatesEnabled: false });
            React.useEffect(() => { seen.push(state); }, [state]);
            return <InputForm inputs={state} setInputs={setState} t={t} language={language} results={results} activeView="parameters" setActiveView={noop} />;
        };
        await renderSettled(<Harness />);

        const toggle = screen.getByRole('switch', { name: translations.he.variableRates });
        expect(toggle.getAttribute('aria-checked')).toBe('false');

        await act(async () => { toggle.click(); });
        expect(latest().variableRatesEnabled).toBe(true);
        expect(latest().withdrawalStrategy).toBe('fixed');

        // Choosing another strategy keeps variable rates on
        await act(async () => { screen.getByRole('button', { name: translations.he.withdrawalGuardrails }).click(); });
        expect(latest().withdrawalStrategy).toBe('guardrails');
        expect(latest().variableRatesEnabled).toBe(true);
        expect(screen.getByRole('switch', { name: translations.he.variableRates }).getAttribute('aria-checked')).toBe('true');

        await act(async () => { screen.getByRole('switch', { name: translations.he.variableRates }).click(); });
        expect(latest().variableRatesEnabled).toBe(false);
        expect(latest().withdrawalStrategy).toBe('guardrails');
    });

    it('PensionIncomeModal preserves an open editor and undo history across tabs without saving', async () => {
        const { PensionIncomeModal } = await import('../components/PensionIncomeModal');
        const save = vi.fn();
        await renderSettled(
            <PensionIncomeModal inputs={inputs} results={results} onClose={noop} onSave={save} t={t} language={language} familyStatus="single" />
        );
        const openSources = () => fireEvent.click(screen.getByRole('button', { name: /מקורות הכנסה/ }));
        openSources();
        fireEvent.click(screen.getByText(t('addCapital')));
        fireEvent.click(screen.getByText('פנסיה קיימת'));
        const balance = () => screen.getByLabelText('יתרה בתאריך');
        fireEvent.change(balance(), { target: { value: '123456' } });
        const edited = balance().value;
        expect(edited.replace(/,/g, '')).toBe('123456');
        fireEvent.click(screen.getByText('מסלקה'));
        expect(screen.getByText('סיכום קובץ מסלקה')).toBeVisible();
        fireEvent.click(screen.getByText('קיבוע 161ד'));
        openSources();
        expect(balance()).toHaveValue(edited);
        fireEvent.click(screen.getByTitle('Undo (Ctrl+Z)'));
        expect(screen.getByTitle('Redo (Ctrl+Y)')).toBeEnabled();
        fireEvent.click(screen.getByTitle('Redo (Ctrl+Y)'));
        expect(screen.getByTitle('Undo (Ctrl+Z)')).toBeEnabled();
        expect(save).not.toHaveBeenCalled();
    });

    it('ResultsDashboard keeps pension edits after failure and applies them only after retry succeeds', async () => {
        const { ResultsDashboard } = await import('../components/ResultsDashboard');
        const save = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(undefined);
        const setInputs = vi.fn();
        await renderSettled(<ResultsDashboard results={results} inputs={inputs} setInputs={setInputs}
            t={t} language={language} calculationMode="mathematical" profiles={[]} selectedProfileIds={[]}
            profileResults={[]} setSelectedProfileIds={noop} saveGlobalPension={save}
            setShowInterestSensitivity={noop} setShowIncomeSensitivity={noop} setShowAgeSensitivity={noop} />);
        await act(async () => { window.dispatchEvent(new CustomEvent('app:command', { detail: 'open:pension' })); });
        await screen.findByTestId('pension-capital', {}, { timeout: 10000 });
        const rate = document.querySelector('input[type="range"][max="12"][step="0.5"]');
        fireEvent.change(rate, { target: { value: '6.5' } });
        const button = screen.getByText(t('save')).closest('button');
        setInputs.mockClear();
        await act(async () => { fireEvent.click(button); });
        expect(screen.getByText(/נתוני הפנסיה לא נשמרו/)).toBeTruthy();
        expect(setInputs).not.toHaveBeenCalled();
        expect(rate.value).toBe('6.5');
        await act(async () => { fireEvent.click(button); });
        expect(save).toHaveBeenCalledTimes(2);
        expect(setInputs.mock.calls[0][0](inputs).pensionInterestRate).toBe(6.5);
        expect(screen.queryByText(/נתוני הפנסיה לא נשמרו/)).toBeNull();
    }, 30000);

    it('ResultsDashboard: the pension window opened from the results has the purchasing-power button', async () => {
        const { ResultsDashboard } = await import('../components/ResultsDashboard');
        const { setDisplayPref } = await import('../utils/displayPrefs');
        setDisplayPref('valueView', 'account');
        const inflInputs = { ...inputs, inflationRate: 2 };
        const props = {
            results: calculateRetirementProjection(inflInputs), inputs: inflInputs, setInputs: noop, t, language, calculationMode: 'mathematical',
            profiles: [], selectedProfileIds: [], setSelectedProfileIds: noop, profileResults: [],
            setShowInterestSensitivity: noop, setShowIncomeSensitivity: noop, setShowAgeSensitivity: noop,
        };
        await renderSettled(<ResultsDashboard {...props} />);
        await act(async () => { window.dispatchEvent(new CustomEvent('app:command', { detail: 'open:pension' })); });
        for (let i = 0; i < 10; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
        await screen.findByTestId('pension-capital', {}, { timeout: 10000 });
        // One in the results header, one in the pension window
        expect(screen.getAllByTestId('value-view-toggle').length).toBe(2);
    }, 30000);

    it('PensionIncomeModal: the start age of the interest rate defaults to the end age, cannot be earlier, and is saved', async () => {
        const { PensionIncomeModal } = await import('../components/PensionIncomeModal');
        const save = vi.fn().mockResolvedValue(undefined);
        await renderSettled(
            <PensionIncomeModal inputs={inputs} results={results} onClose={noop} onSave={save} t={t} language={language} familyStatus="single" />
        );
        const end = Number(inputs.retirementEndAge);
        const field = screen.getByTestId('pension-rate-start-age');
        const type = (value) => { fireEvent.change(field, { target: { value } }); fireEvent.blur(field); };
        const saved = async () => {
            await act(async () => { fireEvent.click(screen.getByText(t('save')).closest('button')); });
            return save.mock.calls.at(-1)[4].rateStartAge;
        };
        expect(field).toHaveValue(end);
        type(String(end + 3));
        expect(field).toHaveValue(end + 3);
        expect(await saved()).toBe(end + 3);
        type(String(end - 5));
        expect(field).toHaveValue(end);
        type(String(end + 2));
        type('');
        expect(field).toHaveValue(end);
        // Arrow keys move it a year at a time and stop at the end age
        fireEvent.keyDown(field, { key: 'ArrowUp' });
        fireEvent.keyDown(field, { key: 'ArrowUp' });
        expect(field).toHaveValue(end + 2);
        for (let i = 0; i < 4; i++) fireEvent.keyDown(field, { key: 'ArrowDown' });
        expect(field).toHaveValue(end);
    });

    it('PensionIncomeModal: an AI analysis of other data is greyed out and cannot be opened, also after saving', async () => {
        const { PensionIncomeModal } = await import('../components/PensionIncomeModal');
        const save = vi.fn().mockResolvedValue(undefined);
        const plan = {
            ...inputs, pensionInterestRate: 4, pensionAIInsight: { summary: 'סיכום הניתוח', recommendations: [] },
            pensionIncomeSources: [
                { id: 'p', name: 'פנסיה', type: 'pension', amount: 8000, startAge: 67, enabled: true, isTaxable: true },
                { id: 'ni', name: 'ביטוח לאומי', type: 'nationalInsurance', amount: 2000, startAge: 67, enabled: true, autoCalculated: true },
            ],
        };
        const open = (data) => renderSettled(
            <PensionIncomeModal inputs={data} results={results} onClose={noop} onSave={save}
                t={t} language={language} familyStatus="single" aiProvider="gemini" aiModel="m" />
        );
        const view = await open(plan);
        const tab = () => screen.getByTestId('pension-ai-tab');
        const press = async (key) => { await act(async () => { fireEvent.keyDown(screen.getByTestId('pension-rate-start-age'), { key }); }); };
        const text = () => document.body.textContent;

        expect(tab()).toBeEnabled();
        await act(async () => { fireEvent.click(tab()); });
        expect(text()).toContain('סיכום הניתוח');

        await press('ArrowUp');
        expect(tab()).toBeDisabled();
        expect(tab()).toHaveAccessibleName('ניתוח AI (לא מעודכן)');
        expect(text()).not.toContain('סיכום הניתוח');

        // Back to the data it was written on: valid again
        await press('ArrowDown');
        expect(tab()).toBeEnabled();

        await press('ArrowUp');
        await act(async () => { fireEvent.click(screen.getByText(t('save')).closest('button')); });
        const [, , savedInsight, , { rateStartAge }] = save.mock.calls.at(-1);
        expect(savedInsight.summary).toBe('סיכום הניתוח');
        view.unmount();
        await open({ ...plan, pensionAIInsight: savedInsight, pensionRateStartAge: rateStartAge });
        expect(tab()).toBeDisabled();
    });

    it('CustomSelect: the open list is outside the panel, so nothing can cover or cut it, and picking closes it', async () => {
        const { CustomSelect } = await import('../components/common/CustomSelect');
        const onChange = vi.fn();
        const options = Array.from({ length: 12 }, (_, i) => ({ value: `p${i}`, label: `פרופיל ${i}` }));
        await renderSettled(<div data-testid="panel"><CustomSelect value="p9" onChange={onChange} options={options} /></div>);
        fireEvent.click(screen.getByRole('button', { name: 'פרופיל 9' }));
        const list = screen.getByRole('listbox');
        expect(screen.getByTestId('panel').contains(list)).toBe(false);
        expect(list.querySelectorAll('[role="option"]').length).toBe(12);
        fireEvent.mouseDown(screen.getByRole('option', { name: 'פרופיל 3' }));
        expect(onChange).toHaveBeenCalledWith('p3');
        expect(screen.queryByRole('listbox')).toBeNull();
    });

    it('AgeHorizonModal: savings grow at the plan return only until the chosen age', async () => {
        const { default: AgeHorizonModal } = await import('../components/AgeHorizonModal');
        const plan = { ...inputs, annualReturnRate: 6, pensionInterestRate: 4, retirementEndAge: 85 };
        const view = await renderSettled(<AgeHorizonModal inputs={plan} onClose={noop} t={t} language={language} />);
        expect(document.body.textContent).toContain('ההון צומח 4% בשנה');
        view?.unmount?.();
        document.body.innerHTML = '';
        await renderSettled(<AgeHorizonModal inputs={{ ...plan, pensionRateStartAge: 90 }} onClose={noop} t={t} language={language} />);
        expect(document.body.textContent).toContain('עד גיל 90 ומשם 4%');
    });

    it('PensionIncomeModal: age cards split capital and interest into savings vs pension capital sources', async () => {
        const { PensionIncomeModal } = await import('../components/PensionIncomeModal');
        const planInputs = {
            ...inputs, retirementEndAge: 65, pensionOfficialRetirementAge: 67,
            pensionIncomeSources: [
                { id: 'g', type: 'capital', name: 'גמל', isLumpSum: true, isTaxable: false, amount: 400000, startAge: 67, endAge: null, enabled: true },
                { id: 'p', type: 'pension', name: 'פנסיה', amount: 6000, startAge: 67, endAge: null, isTaxable: true, enabled: true },
            ],
        };
        await renderSettled(
            <PensionIncomeModal inputs={planInputs} results={calculateRetirementProjection(planInputs)} onClose={noop} onSave={noop} t={t} language={language} familyStatus="single" />
        );
        const capitalSplits = screen.getAllByTestId('capital-split');
        const interestSplits = screen.getAllByTestId('interest-split');
        expect(capitalSplits.length).toBeGreaterThanOrEqual(2); // in every age card, so the cards keep the same height
        expect(interestSplits.length).toBe(capitalSplits.length);
        expect(capitalSplits.at(-1).textContent).toContain('צבירה');
        expect(capitalSplits.at(-1).textContent).toContain('מקורות');
        expect(capitalSplits.at(-1).querySelector('.truncate')).toBeNull(); // never cut
    }, 30000);

    it('PensionIncomeModal: purchasing-power view applies to capital and expenses alike', async () => {
        const { PensionIncomeModal } = await import('../components/PensionIncomeModal');
        const { toPurchasingPower } = await import('../utils/valueView');
        const inflInputs = { ...inputs, inflationRate: 2 };
        const account = calculateRetirementProjection(inflInputs);
        const today = toPurchasingPower(account, inflInputs);
        const digits = (el) => Number(el.textContent.replace(/\D/g, ''));
        await renderSettled(
            <PensionIncomeModal inputs={inflInputs} results={today} accountResults={account} valueViewEnabled onClose={noop} onSave={noop} t={t} language={language} familyStatus="single" />
        );
        expect(screen.getByTestId('value-view-toggle')).toBeInTheDocument();
        expect(digits(screen.getByTestId('pension-capital'))).toBe(Math.round(today.balanceAtEnd));
        expect(screen.getByTestId('pension-capital').getAttribute('title')).toContain('בחשבון');
        // Expenses are shown in the same money as the capital and the pension
        const expensesLabel = screen.getAllByText(t('monthlyExpenses') || 'הוצאות חודשיות')[0];
        expect(digits(expensesLabel.nextElementSibling)).toBe(Math.round(today.averageNetWithdrawal));
    }, 30000);

    it('PensionIncomeModal: the sources list and its statistics follow the purchasing-power view', async () => {
        const { PensionIncomeModal } = await import('../components/PensionIncomeModal');
        const { toPurchasingPower } = await import('../utils/valueView');
        const plan = { ...inputs, inflationRate: 2, pensionIncomeSources: [
            { id: 'p', name: 'קרן בדיקה', type: 'pension', startAge: 67, endAge: null, enabled: true, isTaxable: true,
                currentAsset: { kind: 'pension', balance: 1_000_000, coefficient: 200, returnRate: 4, ageAtDate: 50, baseStartAge: 67 } },
            { id: 'typed', name: 'קצבה ידנית', type: 'pension', startAge: 67, endAge: null, enabled: true, isTaxable: true, amount: 4321 },
        ] };
        const account = calculateRetirementProjection(plan);
        const paid = Math.round((1_000_000 * 1.04 ** 17) / 200);
        for (const [results, shown] of [[account, paid], [toPurchasingPower(account, plan), Math.round(paid / 1.02 ** 17)]]) {
            await renderSettled(
                <PensionIncomeModal inputs={plan} results={results} accountResults={account} valueViewEnabled onClose={noop} onSave={noop} t={t} language={language} familyStatus="single" />
            );
            await act(async () => { fireEvent.click(screen.getByText('מקורות הכנסה')); });
            const text = document.body.textContent.replace(/[^\d.,]/g, ' ');
            expect(text).toContain(shown.toLocaleString('en-US'));
            expect(text).toContain('4,321'); // typed amounts stay as entered
            cleanup();
        }
    }, 30000);

    it('AIInsightsView', async () => {
        const { default: AIInsightsView } = await import('../components/AIInsightsView');
        await renderSettled(<AIInsightsView inputs={inputs} results={results} language={language} t={t} />);
    });

    it('AIInsightsView: shows the computed score and age next to the AI ones', async () => {
        const { default: AIInsightsView } = await import('../components/AIInsightsView');
        const insightsData = {
            readinessScore: 95,
            executiveSummary: 'סיכום',
            retirementAgeRecommendation: { recommendedAge: 63, expectedScore: 90, reasoning: 'נימוק', firstAge: 56, firstExpectedScore: 52 },
            scoreBreakdown: [{ key: 'crashes', points: 20, max: 25, note: '5 מתוך 5' }],
            codeReadiness: {
                score: 100, threshold: 85, recommendedAge: 52.7, recommendedAgeScore: 100, strong: true,
                aiAgeCheck: { age: 63, score: 43 },
                aiFirstAgeCheck: { age: 56, score: 30 },
                components: [{ key: 'crashes', he: 'עמידה במשברים', en: 'Crashes', points: 25, max: 25, detailHe: '5/5', detailEn: '5/5' }],
                checked: [
                    { age: 51.7, score: 80, endBalance: 250000, ranOutAtAge: null, current: false },
                    { age: 52.7, score: 100, endBalance: 1250000, ranOutAtAge: null, current: false },
                    { age: 53.7, score: 100, endBalance: 2400000, ranOutAtAge: null, current: true },
                ],
            },
        };
        await renderSettled(<AIInsightsView inputs={inputs} results={results} language={language} t={t} insightsData={insightsData} />);
        expect(screen.getByTestId('code-readiness-score').textContent).toContain('100');
        expect(screen.getByTestId('code-readiness-score').textContent).toContain('AI 95');
        // A click opens the comparison window: computed vs AI points per criterion
        {
            const { fireEvent } = await import('@testing-library/react');
            await act(async () => { fireEvent.click(screen.getByTestId('code-readiness-score')); });
            const row = screen.getByTestId('score-row-crashes');
            expect(row.textContent).toContain('עמידה במשברים');
            expect(row.textContent).toContain('25/25');
            expect(row.textContent).toContain('20/25');
            expect(row.textContent).toContain('5 מתוך 5');
            expect(screen.getByTestId('score-compare-ai').textContent).toBe('95');
            // Gap 95 − 100 = −5: its points (20/25 → 80) explain −20, and +15 is not explained by its own points
            const explain = screen.getByTestId('score-gap-explain').textContent;
            expect(explain).toContain('−20');
            expect(explain).toContain('+15');
            expect(explain).toContain('ה-AI לא עקבי');
            await act(async () => { fireEvent.keyDown(window, { key: 'Escape' }); });
            expect(screen.queryByTestId('score-compare-window')).toBeNull();
        }
        expect(screen.getByTestId('code-recommended-age').textContent).toContain('52.7');
        // The AI's own age is checked with the computed score, next to the score the AI expected
        const check = screen.getByTestId('ai-age-check');
        expect(check.textContent).toContain('43');
        expect(check.textContent).toContain('AI ציפה 90');
        expect(check.className).toContain('rose');
        // After the check round: the first age and its computed score
        expect(screen.getByTestId('ai-age-revised').textContent).toContain('תוקן מ-56');
        expect(screen.getByTestId('ai-age-revised').textContent).toContain('30');
        // Full age table: age, score and end balance per age, no truncation
        const table = screen.getByTestId('code-age-table');
        expect(table.textContent).toContain('51.7');
        expect(table.textContent).toContain('₪1.25M');
        expect(table.textContent).toContain('₪250K');
        expect(table.querySelector('.truncate')).toBeNull();
        // The first full score's age is written next to the computed age
        expect(screen.getByTestId('code-full-age').textContent).toContain('52.7');
        // The button opens every age in a window
        const { fireEvent } = await import('@testing-library/react');
        await act(async () => { fireEvent.click(screen.getByTestId('code-age-all')); });
        const win = screen.getByTestId('code-age-window');
        expect(win.textContent).toContain('₪1,250,000');
        expect(win.textContent).toContain('התוכנית הנוכחית');
        await act(async () => { fireEvent.keyDown(window, { key: 'Escape' }); });
        expect(screen.queryByTestId('code-age-window')).toBeNull();
    });

    it('AIInsightsView: an AI age at the plan end age is marked outside the plan', async () => {
        const { default: AIInsightsView } = await import('../components/AIInsightsView');
        const insightsData = {
            readinessScore: 16,
            executiveSummary: 'סיכום',
            retirementAgeRecommendation: { recommendedAge: 85, expectedScore: 90, reasoning: 'נימוק', firstAge: 85, firstExpectedScore: 88 },
            codeReadiness: {
                score: 15, threshold: 85, recommendedAge: 62, recommendedAgeScore: 89, strong: true,
                aiAgeCheck: null, aiAgeOutOfPlan: true, aiAgeRounds: 2,
                aiFirstAgeCheck: { age: 85, score: null, outOfPlan: true },
                components: [],
                checked: [{ age: 62, score: 89, endBalance: 4000000, ranOutAtAge: null, current: false }],
            },
        };
        await renderSettled(<AIInsightsView inputs={inputs} results={results} language={language} t={t} insightsData={insightsData} />);
        const mark = screen.getByTestId('ai-age-out-of-plan');
        expect(mark.textContent).toContain('מחוץ לטווח התכנית');
        expect(mark.textContent).toContain('נבדק 2 פעמים');
        expect(screen.getByTestId('ai-age-revised').textContent).toContain('מחוץ לתכנית');
        expect(screen.getByTestId('code-recommended-age').textContent).toContain('· מחושב: 62');
    });

    it('AIInsightsView: the age strip shows the current plan, then from a score of 80 up to 100', async () => {
        const { pickStripAges } = await import('../components/AIInsightsView');
        const row = (age, score, current = false) => ({ age, score, endBalance: 0, current });
        const rows = [row(50, 40), row(51, 55, true), row(52, 70), row(53, 78), row(54, 82), row(55, 90), row(56, 100)];
        const all = pickStripAges(rows, 10);
        expect(all.lead.age).toBe(51);
        expect(all.run.map(r => r.age)).toEqual([54, 55, 56]);
        // Not enough room: the current plan stays, then from the first age at 80 as far as it fits
        expect(pickStripAges(rows, 3).run.map(r => r.age)).toEqual([54, 55]);
        // Current plan already at 80: the run around it, earlier ages at 80 included
        const strong = [row(50, 60), row(51, 81), row(52, 85, true), row(53, 100)];
        const s2 = pickStripAges(strong, 10);
        expect(s2.lead).toBeNull();
        expect(s2.run.map(r => r.age)).toEqual([51, 52, 53]);
    });

    it('RetirementSummaryView: the AI age pill also shows the computed age and the age of a full score', async () => {
        const { default: RetirementSummaryView } = await import('../components/RetirementSummaryView');
        const aiInsightsData = {
            readinessScore: 90,
            retirementAgeRecommendation: { recommendedAge: 58 },
            codeReadiness: { score: 88, recommendedAge: 56, aiAgeCheck: { age: 58, score: 95 }, checked: [{ age: 55, score: 80 }, { age: 56, score: 90 }, { age: 57, score: 100 }] },
        };
        await renderSettled(<RetirementSummaryView inputs={inputs} results={results} language={language} t={t} aiInsightsData={aiInsightsData} />);
        const pill = screen.getByTestId('summary-ai-age');
        expect(pill.textContent).toContain('גיל מומלץ AI: 58 (ציון 95)');
        expect(pill.textContent).toContain('מחושב: 56');
        expect(pill.textContent).toContain('100 בגיל 57');
    }, 30000);

    it.each([
        ['ScenarioModal', () => import('../components/ScenarioModal'), (C) => <C isOpen onClose={noop} onSave={noop} onPreview={noop} onCancel={noop} inputs={inputs} language={language} t={t} />],
        ['CrashAnalysisModal', () => import('../components/CrashAnalysisModal'), (C) => <C isOpen onClose={noop} analysisInputs={inputs} language={language} />],
        ['TaxEfficiencyModal', () => import('../components/TaxEfficiencyModal'), (C) => <C isOpen onClose={noop} inputs={inputs} results={results} language={language} />],
        ['AgeHorizonModal', () => import('../components/AgeHorizonModal'), (C) => <C inputs={inputs} onClose={noop} t={t} language={language} />],
        ['SafeBucketAmountModal', () => import('../components/SafeBucketAmountModal'), (C) => <C isOpen onClose={noop} onCancel={noop} inputs={inputs} setInputs={noop} results={results} language={language} t={t} />],
        ['VariableRatesModal', () => import('../components/VariableRatesModal'), (C) => <C isOpen onClose={noop} onCancel={noop} inputs={inputs} setInputs={noop} results={results} language={language} t={t} />],
        ['LifeEventsTimelineModal', () => import('../components/LifeEventsTimelineModal'), (C) => <C isOpen onClose={noop} events={inputs.lifeEvents} onChange={noop} t={t} language={language} currentAge={50} retirementAge={55} retirementEndAge={85} />],
    ])('%s', async (_name, load, make) => {
        const mod = await load();
        await renderSettled(make(mod.default));
    });

    it.each([
        ['AdditionalIncomeModal', () => import('../components/AdditionalIncomeModal'), (m) => <m.AdditionalIncomeModal isOpen onClose={noop} inputs={inputs} setInputs={noop} t={t} language={language} currency="₪" />],
        ['IncomeScheduleModal', () => import('../components/IncomeScheduleModal'), (m) => <m.IncomeScheduleModal isOpen onClose={noop} inputs={inputs} setInputs={noop} language={language} currency="₪" startYear={thisYear} endYear={thisYear + 30} />],
        ['SmartAlertsPanel', () => import('../components/SmartAlertsPanel'), (m) => <m.SmartAlertsPanel isHe isLight={false} appState={{ inputs, results }} />],
    ])('%s', async (_name, load, make) => {
        const mod = await load();
        await renderSettled(make(mod));
    });
});
