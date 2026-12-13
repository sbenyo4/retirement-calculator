import React from 'react';
import { formatCurrency } from '../../utils/formatters';
import { isPlanFunded } from '../../utils/calculators/helpers';

const age = n => Number.isFinite(Number(n)) ? Number(Number(n).toFixed(2)) : '—';
const rate = n => n != null && Number.isFinite(Number(n)) ? Number(n) + '%' : '—';

function BalancePlot({ history, boundary, he, money }) {
    const max = Math.max(1, ...history.map(point => point.balance));
    const end = Math.max(1, history.at(-1).month);
    const x = month => 108 + month / end * 512;
    const y = balance => 144 - balance / max * 126;
    const path = history.map(({ month, balance }, index) => `${index ? 'L' : 'M'}${x(month)},${y(balance)}`).join(' ');
    const ticks = [history[0], history[Math.floor(history.length / 2)], history.at(-1)];
    return (
        <svg viewBox="0 0 644 175" role="img" aria-label={he ? 'יתרת התיק לפי גיל' : 'Balance by age'} direction="ltr">
            {[0, 0.5, 1].map(f => <g key={f}>
                <line x1="108" x2="620" y1={y(max * f)} y2={y(max * f)} stroke="#dae3eb" />
                <text x="100" y={y(max * f) + 4} textAnchor="end">{money(max * f)}</text>
            </g>)}
            <path d={`${path} L620,144 L108,144 Z`} fill="#e2f1ff" opacity=".75" />
            <path d={path} stroke="#205d9d" strokeWidth="2.6" fill="none" />
            <line x1={x(boundary)} x2={x(boundary)} y1="10" y2="145" stroke="#c35a0a" strokeWidth="2" strokeDasharray="5 3" />
            {ticks.map((point, i) => i === 1 && (point.month / end < .15 || point.month / end > .85) ? null :
                <text key={i} x={x(point.month)} y="165" textAnchor="middle">{age(point.age)}</text>)}
        </svg>
    );
}

function Metrics({ items }) {
    return <div className="metrics">{items.map(([label, value]) =>
        <div key={label}><span>{label}</span><strong><bdi>{value}</bdi></strong></div>
    )}</div>;
}

export function RetirementReport({ inputs, results, analytics, strategy, score, profileName, language }) {
    const he = language === 'he';
    const t = (a, b) => he ? a : b;
    const money = value => Number.isFinite(value) ? formatCurrency(value, language) : '—';
    const history = results.history;
    const retirement = history.filter(row => row.phase === 'decumulation');
    const boundary = results._accumResult?.lastMonthIndex ?? history.filter(row => row.phase === 'accumulation').at(-1)?.month ?? 0;
    const { monteCarlo: mc, historicalBacktest: backtest, crashSummary: crashes } = analytics;
    const today = results.valueView === 'today';
    const unit = today || inputs.inflationModel === 'real' ? t('כוח הקנייה של היום', 'Today’s purchasing power') : t('סכומים נומינליים', 'Nominal amounts');
    const endFactor = today ? Math.pow(1 + Number(inputs.inflationRate) / 100, -history.at(-1).month / 12) : 1;
    const target = results.retirementIncomeCoverage;
    const funded = isPlanFunded(results);
    const pages = Math.ceil(retirement.length / 22);
    const perPage = pages ? Math.ceil(retirement.length / pages) : 0;
    const date = new Intl.DateTimeFormat(he ? 'he-IL' : 'en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date());
    const header = <header>
        <strong>{t('תכנון פרישה', 'RETIREMENT PLAN')}</strong>
        <span className="profile"><bdi>{profileName || t('נתונים נוכחיים', 'Current inputs')}</bdi></span>
        <bdi>{date}</bdi>
    </header>;
    const footer = page => <footer>
        <span>{t('תחזית לפי נתוני החישוב הנוכחי · התוצאות אינן מובטחות', 'Current projection · Actual outcomes may differ')}</span>
        <bdi dir="ltr">{page} / {pages + 1}</bdi>
    </footer>;
    const assumptions = [
        [t('גיל נוכחי', 'Current age'), age(inputs.currentAge)],
        [t('חיסכון נוכחי', 'Current savings'), money(Number(inputs.currentSavings))],
        [t('הפקדה חודשית', 'Monthly savings'), money(Number(inputs.monthlyContribution))],
        [t('תשואת בסיס שנתית', 'Base annual return'), rate(inputs.annualReturnRate)],
        [t('אינפלציה שנתית', 'Annual inflation'), rate(inputs.inflationRate || 0)],
        [t('מס רווחי הון', 'Capital gains tax'), rate(inputs.taxRate)],
        [t('שיטת משיכה', 'Withdrawal method'), strategy],
        [t('יעד חודשי בסיסי', 'Base monthly target'), money(Number(inputs.monthlyNetIncomeDesired))],
        [t('פנסיה בתחזית', 'Pension in projection'), inputs.includePensionInProjection ? t('כלולה', 'Included') : t('לא כלולה', 'Excluded')],
    ];
    const features = [
        inputs.enableBuckets && t('חלוקה לדליים', 'Buckets'),
        inputs.variableRatesEnabled && t('תשואות משתנות', 'Variable returns'),
        inputs.scenarioEnabled && t('תרחיש שוק', 'Market scenario'),
        Object.keys(inputs.yearlyIncomeOverrides || {}).length > 0 && t('יעדים לפי שנה', 'Annual income targets'),
        results.goalSeekBaseWithdrawal != null && t('יעד יתרה בסיום', 'End balance target'),
    ].filter(Boolean);
    return <main className="report" dir={he ? 'rtl' : 'ltr'}>
        <article>
            {header}
            <div className="headline">
                <div><h1>{t('תוכנית הפרישה', 'Retirement outlook')}</h1>
                    <p>{t('גיל פרישה', 'Retirement age')} {age(inputs.retirementStartAge)} · {t('גיל סיום', 'End age')} {age(inputs.retirementEndAge)} · {unit}</p>
                </div>
                {Number.isFinite(score) && <div className="score">{t('ציון מוכנות מחושב', 'Readiness score')} <strong dir="ltr">{score}/100</strong></div>}
            </div>
            <Metrics items={[
                [t('הון בפרישה', 'At retirement'), money(results.balanceAtRetirement)],
                [t('משיכה חודשית ממוצעת נטו', 'Average monthly net draw'), money(results.averageNetWithdrawal)],
                [t('יתרה בסיום', 'Closing balance'), money(results.balanceAtEnd)],
            ]} />
            <p className={funded && !target?.shortfallMonths ? 'status' : 'status warn'}>
                {funded ? t('התחזית מכסה את המשיכות המתוכננות.', 'Projected withdrawals are funded.') :
                    t('התחזית מצביעה על חוסר במימון.', 'The projection shows a funding shortfall.')}
                {results.ranOutAtAge != null && t(` חוסר ראשון בגיל ${age(results.ranOutAtAge)}.`, ` First shortfall at age ${age(results.ranOutAtAge)}.`)}
                {target && t(` יעד ההכנסה הושג ב-${target.totalMonths - target.shortfallMonths} מתוך ${target.totalMonths} חודשים.`,
                    ` Income target met in ${target.totalMonths - target.shortfallMonths} of ${target.totalMonths} months.`)}
            </p>
            {Number.isFinite(results.requiredCapitalAtRetirement) && Number.isFinite(results.surplus) &&
                <p>{t('הון נדרש למימון יעד ההכנסה בפרישה', 'Capital needed at retirement for the income target')} <bdi>{money(results.requiredCapitalAtRetirement)}</bdi>
                    {' · '}{results.surplus < 0 ? t('פער למימון', 'Funding gap') : t('עודף הון', 'Capital surplus')} <bdi>{money(Math.abs(results.surplus))}</bdi>
                </p>}
            <h2>{t('יתרת התיק לפי גיל', 'Portfolio balance by age')}<small>{t('הקו הכתום מסמן את תחילת הפרישה', 'Orange line marks retirement')}</small></h2>
            <BalancePlot history={history} boundary={boundary} he={he} money={money} />
            <h2>{t('עמידות בתרחישי שוק', 'Market stress tests')}<small>{mc && t(`${mc.iterations} הרצות מונטה קרלו`, `${mc.iterations} Monte Carlo runs`)}</small></h2>
            <Metrics items={[
                [t('מימון המשיכות', 'Withdrawals funded'), rate(mc?.successRatePct)],
                [t('יעד הכנסה בכל חודש', 'Income target every month'), rate(mc?.incomeTargetCoverageRatePct)],
                [t('משברים שעברו ללא חוסר', 'Crashes survived'), crashes?.totalCount ? `${crashes.survivedCount} / ${crashes.totalCount}` : '—'],
            ]} />
            <p>{mc ? t(`יתרה חציונית בסיום בסימולציות ${money(mc.medianBalance * endFactor)} · אחוזון 10 בסיום ${money(mc.p10Balance * endFactor)}.`,
                `Simulated final balance · Median ${money(mc.medianBalance * endFactor)} · 10th percentile ${money(mc.p10Balance * endFactor)}.`) :
                t('נתוני מונטה קרלו אינם זמינים.', 'Monte Carlo results unavailable.')}</p>
            <p>{backtest && t(`בבדיקה היסטורית בתמהיל 80/20 מומנו המשיכות ב-${backtest.survivedCount} מתוך ${backtest.totalCohorts} תקופות.`,
                `The 80/20 historical test funded withdrawals in ${backtest.survivedCount} of ${backtest.totalCohorts} periods.`)}</p>
            <p>{t('שיעור המימון בודק אם התיק הספיק למשיכות שקבעה האסטרטגיה. עמידה ביעד דורשת גם שההכנסה תספיק בכל חודש, כולל הכנסות נוספות.',
                'Funding measures whether the portfolio covered scheduled draws. Target coverage also checks monthly income needs, including other income sources.')}</p>
            <h2>{t('נתוני בסיס והנחות', 'Inputs and assumptions')}<small>{t('ערכי הקלט כפי שהוזנו', 'As configured')}</small></h2>
            <dl>{assumptions.map(([label, value]) => <div key={label}><dt>{label}</dt><dd><bdi>{value}</bdi></dd></div>)}</dl>
            {features.length > 0 && <p>{features.join(' · ')}</p>}
            {footer(1)}
        </article>
        {Array.from({ length: pages }, (_, index) => <article key={index}>
            {header}
            <h1>{t('תזרים הפרישה', 'Retirement cash flow')}</h1>
            <p>{strategy} · {unit} · {t('תחזית מתמטית', 'Deterministic projection')}</p>
            <table>
                <thead><tr>{[t('גיל בסיום', 'End age'), t('חודשים', 'Months'), t('משיכה ברוטו', 'Gross draw'), t('מס משיכה', 'Draw tax'), t('משיכה נטו', 'Net draw'), t('יתרת התיק', 'Balance')].map(label => <th key={label}>{label}</th>)}</tr></thead>
                <tbody>{retirement.slice(index * perPage, index * perPage + perPage).map((row, i) => {
                    const prev = retirement[index * perPage + i - 1];
                    return <tr key={row.month}>{[age(row.age), row.month - (prev?.month ?? boundary), money(row.yearlyGrossWithdrawal),
                        money(row.yearlyGrossWithdrawal - row.yearlyNetWithdrawal), money(row.yearlyNetWithdrawal), money(row.balance)].map((value, j) =>
                        <td key={j}><bdi>{value}</bdi></td>)}</tr>;
                })}</tbody>
            </table>
            <p>{t('כל שורה מסכמת את התקופה מהשורה הקודמת או מתחילת הפרישה. הסכומים הם משיכות מהתיק בלבד. הכנסות חיצוניות אינן כלולות בסכומי המשיכה.',
                'Each row covers the months since retirement or the preceding row. Portfolio withdrawals exclude income from other sources.')}</p>
            {today && <p>{t('המשיכות והמס מוצגים בקירוב לפי כוח הקנייה בסוף כל תקופה.', 'Flows are approximated using purchasing power at each period end.')}</p>}
            {footer(index + 2)}
        </article>)}
    </main>;
}
