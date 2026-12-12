import { useMemo } from 'react';
import { deepEqual } from '../../hooks/useDeepCompare';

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
    ['includePensionInProjection', 'הכללת פנסיה', 'Include pension'],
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
        case 'contributionYears': return plan.includePensionInProjection ? plan.contributionYears : null;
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

function display(v, key, values, he, t) {
    if (v == null) return '—';
    if (typeof v === 'boolean') return v ? (he ? 'כן' : 'Yes') : (he ? 'לא' : 'No');
    if (typeof v === 'number') return v.toLocaleString(he ? 'he-IL' : 'en-US', { maximumFractionDigits: 8 });
    if (typeof v === 'object') {
        const group = values.findIndex(other => deepEqual(v, other)) + 1;
        return he ? `קבוצה ${group}` : `Group ${group}`;
    }
    if (key === 'inflationModel') return v === 'real' ? (he ? 'ריאלי' : 'Real') : (he ? 'נומינלי' : 'Nominal');
    if (key === 'withdrawalStrategy') return t('withdrawal' + v.charAt(0).toUpperCase() + v.slice(1));
    return v;
}

export function ProfileDifferences({ columns, inputs, language, t }) {
    const he = language === 'he';
    const { plans, rows } = useMemo(() => {
        const plans = columns.filter(c => c.type === 'math' || (c.type === 'profile' && c.profileData));
        const rows = plans.length < 2 ? [] : fields.flatMap(([key, hebrew, english]) => {
            const values = plans.map(c => value(c.profileData ?? inputs, key));
            return values.every(v => deepEqual(v, values[0])) ? [] : [{ key, hebrew, english, values }];
        });
        return { plans, rows };
    }, [columns, inputs]);
    if (plans.length < 2) return null;
    return (
        <details className="mb-3 rounded-xl border border-slate-400/30 p-3 text-xs">
            <summary className="cursor-pointer font-semibold">
                {he ? 'מה שונה בין התוכניות?' : 'What differs between plans?'} ({rows.length})
            </summary>
            {rows.length === 0 ? <p className="mt-2">{he ? 'לא נמצאו הבדלים בשדות שנבדקו.' : 'No differences in the fields checked.'}</p> : <>
                <p className="my-2">{he
                    ? 'מוצגות הנחות שונות בחישוב המתמטי. בהגדרות מורכבות, מספר קבוצה זהה באותה שורה מציין הגדרות זהות.'
                    : 'Different assumptions in the mathematical projections. Matching group numbers within a row mean identical settings.'}</p>
                <div className="overflow-x-auto">
                    <table className="w-full text-start">
                        <thead><tr><th className="p-2 text-start">{he ? 'נתון' : 'Input'}</th>
                            {plans.map(c => <th className="p-2" key={c.id ?? c.type}>{c.name}</th>)}
                        </tr></thead>
                        <tbody>{rows.map(({ key, hebrew, english, values }) => (
                            <tr key={key} className="border-t border-slate-400/25">
                                <th className="p-2 text-start">{english ? (he ? hebrew : english) : t(key)}</th>
                                {values.map((v, i) => <td key={plans[i].id ?? plans[i].type}
                                    className={`p-2 text-center tabular-nums ${deepEqual(v, values[0]) ? '' : 'bg-sky-500/10 font-semibold'}`}>
                                    <bdi>{display(v, key, values, he, t)}</bdi>
                                </td>)}
                            </tr>
                        ))}</tbody>
                    </table>
                </div>
            </>}
        </details>
    );
}
