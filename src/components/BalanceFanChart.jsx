import React, { useMemo } from 'react';
import { Line } from 'react-chartjs-2';

export function BalanceFanLegend({ isLight, language }) {
    return (
        <div className={`flex items-center gap-3 text-xs ${isLight ? 'text-slate-700' : 'text-slate-200'}`}>
            <span className="flex items-center gap-1"><i className="w-3 h-3 rounded-sm bg-blue-500/20" /><bdi dir="ltr">P10–90</bdi></span>
            <span className="flex items-center gap-1"><i className="w-3 h-3 rounded-sm bg-blue-500/50" /><bdi dir="ltr">P25–75</bdi></span>
            <span className="flex items-center gap-1"><i className={`w-4 h-0.5 ${isLight ? 'bg-blue-800' : 'bg-sky-200'}`} />{language === 'he' ? 'חציון' : 'Median'}</span>
        </div>
    );
}

export function BalanceFanChart({ rows, isLight, language, formatCurrency }) {
    const { data, options } = useMemo(() => {
        const he = language === 'he';
        const ink = isLight ? '#475569' : '#cbd5e1';
        const grid = isLight ? '#e2e8f0' : 'rgba(255,255,255,.10)';
        const ageLabel = age => Number(age.toFixed(2));
        const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
        const datasets = [90, 75, 50, 25, 10].map((p, index) => ({
            label: p === 50 ? (he ? 'חציון' : 'Median') : `P${p}`,
            data: rows.map(row => ({ x: row.age, y: row[`p${p}`] })),
            pointRadius: 0, pointHoverRadius: 3,
            borderWidth: p === 50 ? 2.5 : 1,
            borderColor: p === 50 ? (isLight ? '#1e40af' : '#bae6fd') : (isLight ? '#5288cb' : '#79b5ee'),
            backgroundColor: index === 2 || index === 3 ? 'rgba(59,130,246,.46)' : 'rgba(59,130,246,.18)',
            fill: index === 0 ? false : index - 1
        }));
        return {
            data: { datasets },
            options: {
                responsive: true, maintainAspectRatio: false, animation: false,
                interaction: { mode: 'index', axis: 'x', intersect: false },
                scales: {
                    x: { type: 'linear', min: rows[0].age, max: rows.at(-1).age, grid: { display: false },
                        ticks: { color: ink, maxTicksLimit: 10, maxRotation: 0, callback: ageLabel } },
                    y: { beginAtZero: true, grid: { color: grid },
                        ticks: { color: ink, maxTicksLimit: 6, callback: value => compact.format(value) } }
                },
                plugins: {
                    legend: { display: false },
                    tooltip: {
                        rtl: he, textDirection: he ? 'rtl' : 'ltr', displayColors: false,
                        bodyAlign: he ? 'right' : 'left', padding: 10, bodySpacing: 4,
                        titleFont: { size: 14, weight: '600' }, footerFont: { weight: '500' },
                        backgroundColor: isLight ? '#fff' : '#0f172a', borderColor: grid, borderWidth: 1,
                        titleColor: isLight ? '#0f172a' : '#fff', bodyColor: ink,
                        footerColor: isLight ? '#1e40af' : '#bae6fd',
                        callbacks: {
                            title: ([item]) => `${he ? 'גיל' : 'Age'} ${ageLabel(item.parsed.x)}`,
                            label: item => `${item.dataset.label}   ${formatCurrency(item.parsed.y)}`,
                            footer: ([item]) => {
                                const pct = rows[item.dataIndex].depletedPct;
                                return he ? `הגיעו לאפס בפרישה עד גיל זה: ${pct}%` : `Hit zero since retirement by this age: ${pct}%`;
                            }
                        }
                    }
                }
            }
        };
    }, [rows, isLight, language, formatCurrency]);
    return <Line data={data} options={options} aria-label={language === 'he' ? 'אחוזוני יתרה לפי גיל בפרישה' : 'Retirement balance percentiles by age'} />;
}
