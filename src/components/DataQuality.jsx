import { validateInputs } from '../utils/calculators/validators';

export function DataQuality({ inputs, language, t }) {
    const he = language === 'he';
    const errors = validateInputs(inputs, t);
    const notes = [];
    if (Number(inputs.taxExemptSavings) > Number(inputs.currentSavings) || Number(inputs.taxExemptSavings) < 0) {
        notes.push(he ? 'החיסכון הפטור ממס צריך להיות בין אפס לסך החיסכון הנוכחי. החישוב מגביל אותו לטווח הזה.'
            : 'Tax-exempt savings fall outside the range from zero to total savings. The calculation caps them at those limits.');
    }
    if (inputs.includePensionInProjection && !inputs.pensionIncomeSources?.length) {
        notes.push(he ? 'הכללת פנסיה פעילה, אך לא הוגדרו מקורות פנסיה. בדוק את מסך הפנסיה.'
            : 'Pension inclusion is on but no sources are listed. Check the pension screen.');
    }
    if (inputs.variableRatesEnabled && ![inputs.variableRates, ...(inputs.enableBuckets
        ? [inputs.safeVariableRates, inputs.surplusVariableRates] : [])].some(map => Object.keys(map ?? {}).length)) {
        notes.push(he ? 'תשואה משתנה פעילה ללא שיעורי תשואה לפי שנה. בדוק את טבלת התשואות.'
            : 'Variable returns are on without any yearly rates. Check the rates table.');
    }
    const count = errors.length + notes.length;
    return (
        <details className="my-2 rounded-xl border border-slate-400/30 text-xs">
            <summary className="cursor-pointer p-2.5 font-semibold">
                {he ? 'בדיקת איכות הנתונים' : 'Data quality'}
                <span className={`ms-2 rounded-md px-2 py-0.5 ${errors.length ? 'bg-red-500/20' : count ? 'bg-amber-500/20' : 'bg-emerald-500/15'}`}>
                    {count ? (he ? `${count} לבדיקה` : `${count} to review`) : (he ? 'תקין' : 'Passed')}
                </span>
            </summary>
            <div className="px-3 pb-3 leading-relaxed">
                {!count && (he ? 'לא נמצאו בעיות בבדיקות הקלט, החיסכון הפטור, מקורות הפנסיה והתשואות השנתיות.'
                    : 'No issues found in input validation, exempt savings, pension sources or yearly rates.')}
                {[errors, notes].map((items, index) => items.length > 0 && (
                    <div key={index} className="mt-1">
                        <strong>{index ? (he ? 'כדאי לבדוק' : 'Worth checking') : (he ? 'נדרש תיקון לחישוב' : 'Required for calculation')}</strong>
                        <ul className="list-disc ps-4">{items.map(item => <li key={item}>{item}</li>)}</ul>
                    </div>
                ))}
            </div>
        </details>
    );
}
