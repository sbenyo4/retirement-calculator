import React, { Suspense } from 'react';
import { render, screen, act, cleanup } from '@testing-library/react';
import { describe, it, expect, vi, afterEach } from 'vitest';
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
    }, 30_000);

    it('RetirementChecklist', async () => {
        const { default: RetirementChecklist } = await import('../components/RetirementChecklist');
        const { container } = await renderSettled(
            <RetirementChecklist inputs={inputs} results={results} language={language} t={t} />
        );
        expect(container.textContent.length).toBeGreaterThan(0);
    });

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

    it('PensionIncomeModal', async () => {
        const { PensionIncomeModal } = await import('../components/PensionIncomeModal');
        await renderSettled(
            <PensionIncomeModal inputs={inputs} results={results} onClose={noop} onSave={noop} onToggleIncludeInProjection={noop} t={t} language={language} familyStatus="single" />
        );
    });

    it('AIInsightsView', async () => {
        const { default: AIInsightsView } = await import('../components/AIInsightsView');
        await renderSettled(<AIInsightsView inputs={inputs} results={results} language={language} t={t} />);
    });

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
