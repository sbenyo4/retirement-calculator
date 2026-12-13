// Depletion adds a path-specific mid-year sample. Join by elapsed month,
// keeping a gap in the tooltip for strategies not sampled in that month.
export function strategyChart(series, language) {
    const ages = new Map();
    const lines = series.map(({ label, color, history }) => {
        const balances = new Map();
        for (const { month, age, balance } of history) {
            ages.set(month, age);
            balances.set(month, balance);
        }
        return { label, color, balances };
    });
    const months = [...ages.keys()].sort((a, b) => a - b);
    return {
        labels: months.map(month => `${language === 'he' ? 'גיל' : 'Age'} ${Number(ages.get(month).toFixed(2))}`),
        datasets: lines.map(({ label, color, balances }) => ({
            label, data: months.map(month => balances.get(month) ?? null),
            borderColor: color, backgroundColor: 'transparent', spanGaps: true,
            fill: false, tension: 0, pointRadius: 0, pointHitRadius: 10, borderWidth: 2
        }))
    };
}
