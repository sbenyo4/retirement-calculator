import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { computeSummaryAnalytics } from '../utils/retirementSummary';
import RetirementSummaryView from './RetirementSummaryView';

vi.mock('../contexts/ThemeContext', () => ({ useTheme: () => ({ theme: 'light' }) }));
vi.mock('../contexts/AuthContext', () => ({ useAuth: () => ({ currentUser: null }) }));
vi.mock('../utils/db', () => ({
    getBudgetItems: vi.fn(),
    getChecklistState: vi.fn(),
    getProfileHistory: vi.fn(),
}));
vi.mock('../utils/retirementSummary', async (importOriginal) => ({
    ...(await importOriginal()),
    // Heavy analyses run asynchronously (worker; sync fallback in jsdom) via computeSummaryAnalytics
    computeSummaryAnalytics: vi.fn(),
}));

const mockCrashSummary = (crashSummary) => computeSummaryAnalytics.mockReturnValue({
    crashSummary, oneMoreYear: null, monteCarlo: null,
});

const inputs = {
    currentAge: 60,
    retirementStartAge: 60,
    retirementEndAge: 61,
    currentSavings: 12000,
    monthlyContribution: 0,
    monthlyNetIncomeDesired: 1000,
    annualReturnRate: 0,
    taxRate: 0,
};
const results = { balanceAtEnd: 0, balanceAtRetirement: 12000, ranOutAtAge: null };

describe('retirement summary header', () => {
    it.each([
        { survived: 5, missed: 0, score: 90, color: 'border-emerald-200' },
        { survived: 2, missed: 4, score: 60, color: 'border-amber-200' },
        { survived: 0, missed: 12, score: 0, color: 'border-rose-200' },
    ])('shows the crash, income and AI statuses together for $survived/5 successful crashes', async ({ survived, missed, score, color }) => {
        mockCrashSummary({ survivedCount: survived, totalCount: 5, crashes: [] });
        render(
            <RetirementSummaryView
                inputs={inputs}
                results={{
                    ...results,
                    ranOutAtAge: survived === 0 ? 60.5 : null,
                    retirementIncomeCoverage: { totalMonths: 12, shortfallMonths: missed, totalShortfall: missed * 1000 },
                }}
                aiInsightsData={{ readinessScore: score }}
            />
        );

        if (survived === 0) {
            expect(screen.getByText('גירעון בגיל 60.50')).toHaveClass('border-rose-200');
        } else {
            expect(screen.getByText('המשיכות לפי האסטרטגיה מכוסות')).toHaveClass('border-emerald-200');
        }
        // Crash badge appears once the async analyses finish
        expect((await screen.findByText('עמידה במשברים')).parentElement).toHaveClass(color);
        expect(screen.getByText(/יעד ההכנסה (מכוסה|אינו מכוסה)/)).toHaveClass(color);
        expect(screen.getByText('ציון AI:').parentElement).toHaveClass(color);
        expect(screen.getByText(`${score}/100`)).toBeInTheDocument();
    });

    it('leaves unavailable statuses out of the header', () => {
        mockCrashSummary({ survivedCount: 0, totalCount: 0, crashes: [] });
        render(<RetirementSummaryView inputs={inputs} results={results} />);

        expect(screen.queryByText('עמידה במשברים')).not.toBeInTheDocument();
        expect(screen.queryByText(/יעד ההכנסה (מכוסה|אינו מכוסה)/)).not.toBeInTheDocument();
        expect(screen.queryByText('ציון AI:')).not.toBeInTheDocument();
        expect(screen.queryByText('משיכה ממוצעת מול 4%')).not.toBeInTheDocument();
    });

    it('shows the Rule of 300 on the existing FIRE capital row', () => {
        mockCrashSummary({ survivedCount: 5, totalCount: 5, crashes: [] });
        render(<RetirementSummaryView inputs={inputs} results={results} />);
        const capitalTarget = screen.getByText('יעד הון לפי כלל ה־300:');
        expect(capitalTarget).toHaveTextContent('300,000');
        expect(capitalTarget.getAttribute('title')).toContain('1,000');
    });

    it.each([
        { averageGrossWithdrawal: 40, rate: '4.00%', color: 'border-emerald-200' },
        { averageGrossWithdrawal: 50, rate: '5.00%', color: 'border-amber-200' },
    ])('uses the same average rate of $rate in the header and the detailed card', ({ averageGrossWithdrawal, rate, color }) => {
        mockCrashSummary({ survivedCount: 5, totalCount: 5, crashes: [] });
        render(<RetirementSummaryView inputs={inputs} results={{ ...results, averageGrossWithdrawal, initialGrossWithdrawal: 100 }} />);
        const badge = screen.getByText('משיכה ממוצעת מול 4%').parentElement;
        expect(badge).toHaveClass(color);
        expect(badge).toHaveTextContent(rate);
        expect(screen.getAllByText(rate)).toHaveLength(2);
    });
});
