export function impactColors(light) {
    return {
        saved: light ? 'text-slate-600' : 'text-slate-300',
        proposed: light ? 'text-slate-900' : 'text-white',
        balance: light ? 'text-sky-800' : 'text-sky-200',
        metric: key => {
            if (['currentAge', 'retirementStartAge', 'retirementEndAge', 'savingYears', 'drawingYears', 'contributionYears'].includes(key))
                return light ? 'text-indigo-800' : 'text-indigo-200';
            if (['annualReturnRate', 'taxRate', 'inflationRate', 'bucketSafeRate', 'bucketSurplusRate', 'withdrawalPercentage', 'rates'].includes(key))
                return light ? 'text-teal-800' : 'text-teal-200';
            return light ? 'text-slate-900' : 'text-slate-100';
        },
        delta: value => value > 0
            ? (light ? 'text-emerald-700' : 'text-emerald-400')
            : value < 0
                ? (light ? 'text-rose-700' : 'text-rose-400')
                : (light ? 'text-slate-600' : 'text-slate-400'),
    };
}
