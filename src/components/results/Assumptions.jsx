import { useState } from 'react';
import { BookOpen, Info } from 'lucide-react';
import { DraggableWindow } from '../common/DraggableWindow';
import { translations } from '../../utils/translations';
import { getMonthsBetweenAges } from '../../utils/dateUtils';

const methods = {
    balanceAtEnd: ['היתרה לאחר חודש הפרישה האחרון, כולל תשואות, משיכות, מס ואירועים. גם יתרה אפסית עשויה להספיק בדיוק לתקופה.',
        'Balance after the final month, including returns, withdrawals, tax and events. A zero balance can still fund the last month.'],
    balanceAtRetirement: ['ההון הנוכחי נצבר עד הפרישה בחישוב חודשי עם הפקדות, תשואה ואירועים פעילים.',
        'Current savings grow monthly until retirement with contributions, returns and active events.'],
    requiredCapital: ['אומדן ההון הדרוש בתחילת הפרישה למימון המשיכות עד גיל הסיום, בהתחשב בהכנסות, בתשואה ובמס.',
        'Estimated starting capital to fund withdrawals through the end age, accounting for income, returns and tax.'],
    surplus: ['מההון החזוי בגיל הפרישה מפחיתים את ההון הדרוש. תוצאה שלילית מוצגת כחוסר.',
        'Projected retirement savings minus required capital. Negative amounts are shown as a shortfall.'],
    capitalPreservation: ['יעד ההכנסה החודשי מחולק בתשואה החודשית נטו. בתשואה שאינה חיובית אין סכום סופי שמספיק לפי נוסחה זו.',
        'Monthly income target divided by net monthly yield. A nonpositive yield gives no finite amount under this formula.'],
    estGrossWithdrawal: ['ממוצע המשיכות החודשיות מהתיק לפני ניכוי מס. אם הממוצע חסר מוצגת המשיכה הראשונה.',
        'Average monthly portfolio withdrawal before tax, falling back to the initial amount when unavailable.'],
    timeHorizon: ['המרחק מהגיל הנוכחי לפרישה ומהפרישה לגיל הסיום מוצג בשנים. המנוע מחשב לפי חודשים שלמים.',
        'Years from current age to retirement and from retirement to end age. The projection uses whole months.'],
    funding: ['נבדק אם התיק מממן את המשיכות לפי השיטה שנבחרה. עמידה ביעד ההכנסה נבדקת בנפרד, כי שיטה גמישה יכולה להקטין משיכות.',
        'Tests whether the portfolio funds the selected strategy. Income coverage is separate because flexible strategies can reduce payments.'],
};

export function Assumptions({ inputs, result, language, light, name, metric = 'balanceAtEnd', ai, today, fiscalUpdatedAt, className = '' }) {
    const [open, setOpen] = useState(false);
    const he = language === 'he';
    const title = he ? 'איך חושב הנתון?' : 'How was this calculated?';
    if (!result || !inputs) return null;
    return <>
        <button type="button" title={title} aria-label={name ? `${title} · ${name}` : title} aria-haspopup="dialog"
            onClick={() => setOpen(true)}
            className={`inline-flex shrink-0 items-center rounded-md p-0.5 print:hidden ${light ? 'text-slate-500 hover:text-sky-800' : 'text-slate-400 hover:text-sky-200'} ${className}`}>
            <Info size={14} />
        </button>
        {open && <AssumptionsWindow {...{ inputs, result, he, light, name, metric, ai, today, fiscalUpdatedAt, title }} onClose={() => setOpen(false)} />}
    </>;
}

function AssumptionsWindow({ inputs, result, he, light, name, metric, ai, today, fiscalUpdatedAt, title, onClose }) {
    const [selected, setSelected] = useState(metric);
    const dict = he ? translations.he : translations.en;
    const text = (a, b) => he ? a : b;
    const fmt = v => Number.isFinite(Number(v)) ? Number(v).toLocaleString(he ? 'he-IL' : 'en-US', { maximumFractionDigits: 3 }) : '—';
    const money = v => (he ? '₪' : '$') + fmt(v);
    const sim = result.simulationAssumptions;
    const resolved = result.goalSeekBaseWithdrawal ?? sim?.resolvedTarget;
    const strategy = resolved != null ? 'fixed' : inputs.withdrawalStrategy || 'fixed';
    const rate = Number(sim?.annualReturnRate ?? inputs.annualReturnRate);
    const inflation = Number(inputs.inflationRate || 0);
    const real = inputs.inflationModel === 'real';
    const mode = ai ? 'AI' : result.isMonteCarlo ? 'Monte Carlo' : sim?.type === 'optimistic'
        ? text('אופטימי', 'Optimistic') : sim?.type === 'conservative' ? text('שמרני', 'Conservative') : dict.mathematical;
    const count = list => (list ?? []).filter(i => i?.enabled !== false).length;
    const yesNo = v => v ? text('כן', 'Yes') : text('לא', 'No');
    const rows = [
        [dict.calculationMode, mode],
        [text('גיל נוכחי / פרישה / סיום', 'Current / retirement / end age'), [inputs.currentAge, inputs.retirementStartAge, inputs.retirementEndAge].map(fmt).join(' / ')],
        [text('חודשי צבירה / משיכה', 'Saving / withdrawal months'), getMonthsBetweenAges(inputs.currentAge, inputs.retirementStartAge) + ' / ' + getMonthsBetweenAges(inputs.retirementStartAge, inputs.retirementEndAge)],
        [dict.currentSavings, money(inputs.currentSavings)],
        [text('מתוכם פטורים ממס', 'Tax-exempt portion'), money(Math.min(inputs.currentSavings, Math.max(0, inputs.taxExemptSavings || 0)))],
        [dict.monthlyContribution, money(inputs.monthlyContribution)],
        [dict.monthlyNetIncomeDesired, money(resolved ?? inputs.monthlyNetIncomeDesired)],
        parseFloat(inputs.targetEndBalance) >= 0 && [dict.targetEndBalance, money(inputs.targetEndBalance)],
        [dict.withdrawalStrategy, dict['withdrawal' + strategy[0].toUpperCase() + strategy.slice(1)] || strategy],
        strategy === 'percentage' && [dict.withdrawalPercentageRate, fmt(inputs.withdrawalPercentage ?? 4) + '%'],
        strategy === 'fourPercent' && [text('בסיס כלל 4%', '4% basis'), inputs.fourPercentMode === 'gross' ? text('ברוטו', 'Gross') : text('נטו', 'Net')],
        strategy === 'cape' && ['CAPE', fmt(inputs.capeRatio ?? 33.5)],
        [text('תשואת בסיס שנתית', 'Base annual return'), fmt(rate) + '%'],
        [dict.inflationRate, fmt(inflation) + '%'],
        [text('מודל החישוב', 'Model'), real ? text('ריאלי', 'Real') : text('נומינלי', 'Nominal')],
        real && [text('תשואת בסיס לאחר אינפלציה', 'Inflation-adjusted base return'), fmt(((1 + rate / 100) / (1 + inflation / 100) - 1) * 100) + '%'],
        [dict.taxRate, fmt(inputs.taxRate) + '%'],
        [text('פנסיה כלולה', 'Pension included'), yesNo(inputs.includePensionInProjection)],
        inputs.includePensionInProjection && [text('מקורות פעילים', 'Active sources'), count(inputs.pensionIncomeSources)],
        inputs.includePensionInProjection && [text('עדכון פרמטרים פיסקליים', 'Fiscal parameters updated'), fiscalUpdatedAt ? new Date(fiscalUpdatedAt).toLocaleDateString(he ? 'he-IL' : 'en-US') : text('אין תאריך', 'Undated')],
        [text('אירועים פעילים / הכנסות נוספות', 'Enabled events / other income entries'), count(inputs.lifeEvents) + ' / ' + count(inputs.additionalYearlyIncome)],
        [text('יעדי הכנסה שנתיים שהוגדרו', 'Yearly target overrides'), resolved != null ? 0 : Object.keys(inputs.yearlyIncomeOverrides ?? {}).length],
        [text('תשואות לפי שנה', 'Yearly rates'), result.isMonteCarlo ? text('הגרלה שנתית', 'Annual sampling') : yesNo(inputs.variableRatesEnabled)],
        [text('תרחיש משבר', 'Crash scenario'), yesNo(inputs.scenarioEnabled)],
        [dict.enableBuckets, yesNo(inputs.enableBuckets)],
        inputs.enableBuckets && [text('תשואה בטוחה / עודפים', 'Safe / surplus return'), fmt(sim?.bucketSafeRate ?? inputs.bucketSafeRate) + '% / ' + fmt(sim?.bucketSurplusRate ?? inputs.bucketSurplusRate) + '%'],
    ].filter(Boolean);
    const muted = light ? 'text-slate-600' : 'text-slate-300';
    return <DraggableWindow title={title} subtitle={name} icon={BookOpen} isLight={light} dir={he ? 'rtl' : 'ltr'}
        maxWidthClass="max-w-xl" closeLabel={text('סגור', 'Close')} onClose={onClose}>
        <div className="space-y-3 text-sm font-normal">
            {!ai && <>
                <select value={selected} aria-label={text('נתון', 'Metric')} onChange={e => setSelected(e.target.value)}
                    className={`w-full rounded-lg border p-2 ${light ? 'border-slate-300 bg-white' : 'border-white/30 bg-slate-800 [color-scheme:dark]'}`}>
                    {Object.keys(methods).map(id => <option key={id} value={id}>{id === 'funding' ? text('כיסוי המשיכות', 'Funding') : id === 'surplus' ? dict.surplus + ' / ' + dict.deficit : dict[id]}</option>)}
                </select>
                <p>{methods[selected][he ? 0 : 1]}</p>
            </>}
            <div className={`space-y-1 text-xs leading-relaxed ${muted}`}>
                {ai && <p>{text('אלה נתוני הקלט של התוכנית. אין דרך לאמת את שלבי החישוב הפנימיים של מודל ה־AI.', 'These are plan inputs. The AI model’s internal calculations cannot be verified.')}</p>}
                {today && <p>{text('התוצאות מוצגות באומדן כוח הקנייה של היום. נתוני הקלט מוצגים כפי שהוזנו.', 'Results are shown in estimated present purchasing power. Inputs are shown as entered.')}</p>}
                {result.isMonteCarlo && <p>{text(`מתוך ${sim?.iterations ?? ''} מסלולים נבחר מסלול לפי חציון היתרה הסופית. שיעורי ההצלחה מחושבים על כלל המסלולים ואינם הבטחה.`,
                    `One path is selected by median ending balance from ${sim?.iterations ?? ''} trials. Success rates use all paths and are not guarantees.`)}</p>}
                {resolved != null && <p>{text('המנוע חיפש משיכה חודשית אחידה להשגת יעד היתרה. יעדי ההכנסה לפי שנה אינם פעילים בחישוב זה.', 'The end target was solved with a fixed monthly withdrawal. Yearly overrides are inactive.')}</p>}
                {result.goalSeekUnreachableTarget != null && <p>{text('יעד היתרה לא הושג. מוצגת תחזית לפי הקלט המקורי.', 'End target unreachable. The projection uses the original inputs.')}</p>}
                <p>{text('התחזית תלויה בהנחות. שינויים בשוק, במס ובהכנסות עשויים לשנות את התוצאה.', 'Market returns, tax and income can differ from these assumptions.')}</p>
            </div>
            <dl className="divide-y divide-slate-400/20">{rows.map(([label, value]) =>
                <div key={label} className="flex items-baseline justify-between gap-3 py-1.5">
                    <dt className={muted}>{label}</dt><dd className={`text-end tabular-nums ${String(value).includes('%') ? (light ? 'text-teal-800' : 'text-teal-200') : /^[₪$]/.test(value) ? (light ? 'text-sky-800' : 'text-sky-200') : ''}`}><bdi>{value}</bdi></dd>
                </div>)}</dl>
        </div>
    </DraggableWindow>;
}
