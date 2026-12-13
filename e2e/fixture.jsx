import React from 'react';
import { createRoot } from 'react-dom/client';
import { DEFAULT_INPUTS, WITHDRAWAL_STRATEGIES } from '../src/constants';
import { calculateRetirementProjection } from '../src/utils/calculator';
import { RetirementOdds } from '../src/components/RetirementOdds';
import ReportPreview from '../src/components/results/ReportPreview';
import StrategyComparison from '../src/components/results/StrategyComparison';
import '../src/index.css';

// Run production components and workers with synthetic data, without starting Firebase.
const inputs = { ...DEFAULT_INPUTS, currentAge: 53, retirementStartAge: 55, retirementEndAge: 63,
    currentSavings: 305000, monthlyNetIncomeDesired: 10000, annualReturnRate: 0, taxRate: 0 };
const root = createRoot(document.getElementById('root'));
const onClose = () => root.unmount();
const params = new URLSearchParams(location.search);
const light = !params.has('dark');
document.body.className = light ? 'bg-white' : 'bg-slate-800 text-white';
if (params.has('report')) {
    root.render(<ReportPreview language="he" light={light} onClose={onClose} inputs={inputs}
        results={calculateRetirementProjection(inputs)} profileName="דוגמה" strategy="לפי היעד" analytics={{}} />);
} else if (params.has('strategies')) {
    const strategies = Object.values(WITHDRAWAL_STRATEGIES).map(key => ({ key, label: key, color: '#2563eb' }));
    root.render(<StrategyComparison language="he" light={light} onClose={onClose} inputs={inputs}
        strategies={strategies} formatCurrency={String} />);
} else {
    root.render(<RetirementOdds inputs={inputs} light={light} he />);
}
