import { useId, useMemo, useState } from 'react';
import { ChevronDown, Sparkles } from 'lucide-react';
import { deepEqual } from '../../hooks/useDeepCompare';
import { GapAnalysis } from './GapAnalysis';
import { impactColors } from './impactColors';
import { differingIncomeYears } from '../../utils/compareIncomeYears';

// Compare the inputs used by the projection, excluding dormant configuration.
const fields = [
    ['currentSavings'], ['taxExemptSavings', 'חיסכון פטור ממס', 'Tax-exempt savings'],
    ['monthlyContribution'], ['currentAge'], ['retirementStartAge', 'גיל פרישה', 'Retirement age'],
    ['retirementEndAge', 'גיל סיום', 'End age'],
    ['savingYears', 'שנות חיסכון עד הפרישה', 'Years to save before retirement'],
    ['drawingYears', 'שנים למימון בפרישה', 'Years to fund in retirement'],
    ['monthlyNetIncomeDesired'], ['targetEndBalance'],
    ['annualReturnRate'], ['inflationRate'], ['inflationModel', 'מודל אינפלציה', 'Inflation model'],
    ['taxRate'], ['withdrawalStrategy'], ['withdrawalPercentage', 'אחוז משיכה', 'Withdrawal rate (%)'],
    ['contributionYears', 'שנות ביטוח לאומי', 'National Insurance years'],
    ['enableBuckets'], ['bucketSafeAmount', 'סכום בדלי הבטוח', 'Safe bucket amount'],
    ['bucketSafeRate', 'תשואת הדלי הבטוח (%)', 'Safe bucket return (%)'],
    ['bucketSurplusRate', 'תשואת דלי העודפים (%)', 'Surplus bucket return (%)'],
    ['buckets', 'כללי משיכה, מילוי ומס בדליים', 'Bucket withdrawal, refill and tax settings'],
    ['variableRatesEnabled', 'תשואה משתנה', 'Variable returns'],
    ['rates', 'תשואות לפי שנה', 'Yearly rates'],
    ['lifeEvents', 'אירועי חיים', 'Life events'], ['additionalYearlyIncome', 'הכנסות נוספות', 'Additional income'],
    ['yearlyIncomeOverrides', 'יעדי הכנסה לפי שנה', 'Yearly income targets'],
    ['scenarioEnabled', 'תרחיש משבר', 'Crash scenario'], ['scenario', 'פרטי המשבר', 'Crash settings'],
];

function value(plan, key) {
    if (key.startsWith('bucket') && !plan.enableBuckets) return null;
    switch (key) {
        case 'savingYears':
        case 'drawingYears': {
            const years = key === 'savingYears' ? plan.retirementStartAge - plan.currentAge
                : plan.retirementEndAge - plan.retirementStartAge;
            return Number.isFinite(years) ? Number(years.toFixed(2)) : null;
        }
        case 'inflationModel': return plan.inflationModel ?? 'nominal';
        case 'withdrawalPercentage': return plan.withdrawalStrategy === 'percentage' ? Number(plan[key] ?? 4) : null;
        case 'buckets': return Object.fromEntries(
            Object.entries(plan).filter(([k]) => k.startsWith('bucket') && !['bucketSafeAmount', 'bucketSafeRate', 'bucketSurplusRate'].includes(k)));
        case 'rates': return plan.variableRatesEnabled ? [plan.variableRates,
            ...(plan.enableBuckets ? [plan.safeVariableRates, plan.surplusVariableRates] : [])] : null;
        case 'scenario': return plan.scenarioEnabled ? plan.scenario : null;
        default: {
            const v = plan[key];
            if (v == null || v === '') return null;
            return typeof v === 'string' && Number.isFinite(Number(v)) ? Number(v) : v;
        }
    }
}

const terms = {
    bucketSafeTaxRate: ['שיעור מס (%)', 'Tax (%)'], bucketSafeTaxMode: ['בסיס המס', 'Tax basis'],
    bucketSafeDrawMode: ['סדר משיכה', 'Draw order'], bucketSafeWeakOrder: ['סדר תקופות חלשות', 'Weak periods'],
    bucketSafeRefill: ['מילוי מחדש', 'Refill'], bucketSafeRefillTaxable: ['מס במילוי', 'Refill tax'],
    startYear: ['שנת התחלה', 'Start year'], crashDepth: ['עומק (%)', 'Depth (%)'],
    recoveryYears: ['שנות התאוששות', 'Recovery years'], recoveryShape: ['צורת התאוששות', 'Recovery curve'],
    recoveryMode: ['מצב התאוששות', 'Recovery mode'], targetAvgRate: ['תשואת יעד (%)', 'Target return (%)'],
    affectsSafeBucket: ['כולל דלי בטוח', 'Includes safe bucket'], historicalRates: ['תשואות עבר (%)', 'Historical returns (%)'],
    weak: ['תקופות חלשות', 'Weak periods'], negative: ['תשואה שלילית', 'Negative returns'],
    drawdown: ['ירידה מהשיא', 'Drawdown'], first: ['בטוח תחילה', 'Safe first'],
    chronological: ['לפי זמן', 'Chronological'], weakest: ['החלשות תחילה', 'Weakest first'],
    real: ['ריאלי', 'Real'], nominal: ['נומינלי', 'Nominal'], linear: ['קווית', 'Linear'],
    value: ['שווי', 'Value'], rate: ['תשואה', 'Rate'],
};

function details(v, key, he, t) {
    const number = n => Number(n ?? 0).toLocaleString(he ? 'he-IL' : 'en-US', { maximumFractionDigits: 6 });
    const term = name => terms[name]?.[he ? 0 : 1] ?? name;
    const date = d => d ? d.month + '/' + d.year : '';
    const lines = [];
    if (key === 'lifeEvents' || key === 'additionalYearlyIncome') {
        for (const e of v) {
            const range = key === 'lifeEvents' ? [date(e.startDate), date(e.endDate)] : [e.startYear, e.endYear];
            const amount = e.monthlyAmount ?? e.monthlyChange ?? e.amount;
            lines.push([e.description, e.type && t(e.type), range.filter(Boolean).join('–'), number(amount),
                e.enabled === false && (he ? 'כבוי' : 'Off'), e.taxable === false && (he ? 'פטור' : 'Exempt')].filter(Boolean).join(' · '));
        }
    } else if (key === 'rates') {
        const names = he ? ['כללי', 'בטוח', 'עודפים'] : ['Main', 'Safe', 'Surplus'];
        v.forEach((map, i) => Object.entries(map ?? {}).forEach(([year, rate]) =>
            lines.push(names[i] + ' · ' + year + ' · ' + number(rate) + '%')));
    } else if (key === 'yearlyIncomeOverrides') {
        for (const [year, amount] of Object.entries(v)) lines.push(year + ' · ' + number(amount));
    } else {
        for (const [name, item] of Object.entries(v)) {
            if (!Object.hasOwn(terms, name) || item == null) continue;
            const text = Array.isArray(item) ? item.join(', ') : typeof item === 'boolean'
                ? display(item, name, he, t) : term(item);
            lines.push(term(name) + ' · ' + text);
        }
    }
    return lines.length ? <span className="block max-h-36 overflow-auto min-w-32">
        {lines.map((line, i) => <span key={i} className="block py-0.5">{line}</span>)}
    </span> : '—';
}

function display(v, key, he, t) {
    if (v == null) return '—';
    if (typeof v === 'boolean') return v ? (he ? 'כן' : 'Yes') : (he ? 'לא' : 'No');
    if (typeof v === 'number') return v.toLocaleString(he ? 'he-IL' : 'en-US', { maximumFractionDigits: 8 });
    if (typeof v === 'object') return details(v, key, he, t);
    if (key === 'inflationModel') return v === 'real' ? (he ? 'ריאלי' : 'Real') : (he ? 'נומינלי' : 'Nominal');
    if (key === 'withdrawalStrategy') return t('withdrawal' + v.charAt(0).toUpperCase() + v.slice(1));
    return v;
}

export function ProfileDifferences({ columns, inputs, language, t, light, onCompareJourneys }) {
    const [expanded, setExpanded] = useState(false);
    const panelId = useId();
    const colors = impactColors(light);
    const [pair, setPair] = useState([]);
    const he = language === 'he';
    const { plans, rows } = useMemo(() => {
        const plans = columns.filter(c => c.type === 'math' || (c.type === 'profile' && c.profileData));
        const sources = plans.map(c => c.profileData ?? inputs);
        const rows = plans.length < 2 ? [] : fields.flatMap(([key, hebrew, english]) => {
            const values = key === 'yearlyIncomeOverrides' ? differingIncomeYears(sources) : sources.map(plan => value(plan, key));
            return values.every(v => deepEqual(v, values[0])) ? [] : [{ key, hebrew, english, values }];
        });
        return { plans, rows };
    }, [columns, inputs]);
    if (plans.length < 2) return null;
    const id = plan => plan.type === 'math' ? 'math' : 'profile-' + plan.id;
    const from = plans.find(p => id(p) === pair[0]) ?? plans[0];
    const to = plans.find(p => id(p) === pair[1] && p !== from) ?? plans.find(p => p !== from);
    const baselineIndex = plans.indexOf(from);
    return (
        <section className="mb-3 rounded-xl border border-slate-400/30 px-3 py-2 text-xs">
            <div className="flex items-center justify-between gap-2">
                <button type="button" className="flex min-w-0 flex-1 items-center gap-1.5 py-1 text-start font-medium"
                    aria-expanded={expanded} aria-controls={panelId} onClick={() => setExpanded(!expanded)}>
                    <ChevronDown size={14} className={`shrink-0 transition-transform ${expanded ? '' : he ? 'rotate-90' : '-rotate-90'}`} />
                    <span className="truncate">{he ? 'מה שונה בין התוכניות?' : 'What differs between plans?'}</span>
                    <span className={colors.saved}>({rows.length})</span>
                </button>
                {rows.length > 0 && <GapAnalysis plans={plans} inputs={inputs} he={he} t={t} colors={colors} from={from} to={to} setPair={setPair} light={light} />}
                {onCompareJourneys && (
                    <button type="button" onClick={onCompareJourneys} data-testid="compare-journeys-btn"
                        className={`inline-flex h-6 shrink-0 items-center gap-1.5 rounded-md px-1.5 font-normal ${light ? 'hover:bg-slate-100 text-indigo-700' : 'hover:bg-white/5 text-indigo-200'}`}>
                        <Sparkles size={14} />{he ? 'השוואת מסע' : 'Compare journeys'}
                    </button>
                )}
            </div>
            <div hidden={!expanded} id={panelId} className="pt-2">
            {rows.length === 0 ? <p>{he ? 'לא נמצאו הבדלים בשדות שנבדקו.' : 'No differences in the fields checked.'}</p> :
                <div className="overflow-x-auto">
                    <table className={`w-full text-start text-sm ${colors.proposed}`}>
                        <thead className={`[&_th]:font-medium ${light ? 'bg-slate-50' : 'bg-white/5'}`}><tr><th className="p-2 text-start">{he ? 'נתון' : 'Input'}</th>
                            {plans.map(c => <th className="p-2 text-center" key={c.id ?? c.type}>
                                <span className="inline-block h-2 w-2 rounded-full me-1.5" style={{ backgroundColor: c.color }} />{c.name}
                            </th>)}
                        </tr></thead>
                        <tbody>{rows.map(({ key, hebrew, english, values }) => (
                            <tr key={key} className="border-t border-slate-400/15 hover:bg-slate-400/5">
                                <th className={`p-2 text-start font-normal ${colors.saved}`}>{english ? (he ? hebrew : english) : t(key)}</th>
                                {values.map((v, i) => <td key={plans[i].id ?? plans[i].type}
                                    className={`p-2 text-center tabular-nums ${deepEqual(v, values[baselineIndex]) ? colors.saved : colors.metric(key)}`}>
                                    <bdi>{display(v, key, he, t)}</bdi>
                                </td>)}
                            </tr>
                        ))}</tbody>
                    </table>
                </div>}
            </div>
        </section>
    );
}
