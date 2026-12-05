import { AlertTriangle, CheckCircle2 } from 'lucide-react';

export function RetirementStatusBadge({ status, isLight, title, icon, children }) {
    const Icon = icon ?? (status === 'pass' ? CheckCircle2 : AlertTriangle);
    const tone = status === 'pass'
        ? (isLight ? 'bg-emerald-50 border-emerald-200 text-emerald-700' : 'bg-emerald-500/15 border-emerald-400/30 text-emerald-300')
        : status === 'partial'
            ? (isLight ? 'bg-amber-50 border-amber-200 text-amber-800' : 'bg-amber-500/15 border-amber-400/30 text-amber-200')
            : (isLight ? 'bg-rose-50 border-rose-200 text-rose-700' : 'bg-rose-500/15 border-rose-400/30 text-rose-300');
    return (
        <span title={title} className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold border ${tone}`}>
            <Icon size={14} className="shrink-0" />
            {children}
        </span>
    );
}

export function RetirementIncomeCoverageStatus({ coverage, isHe, isLight, formatCurrency, showBadge = false }) {
    if (!coverage || !(coverage.totalMonths > 0)) return null;

    const { shortfallMonths, totalMonths, totalShortfall } = coverage;
    const covered = shortfallMonths === 0;
    const status = covered ? 'pass' : shortfallMonths < totalMonths ? 'partial' : 'fail';
    const title = covered ? undefined : (isHe
        ? `פער מצטבר מול יעד ההכנסה: ${formatCurrency(totalShortfall)}`
        : `Total gap against the income target: ${formatCurrency(totalShortfall)}`);
    const label = covered
        ? (isHe ? 'יעד ההכנסה מכוסה בכל חודשי הפרישה' : 'Income target covered each retirement month')
        : (isHe
            ? `יעד ההכנסה אינו מכוסה ב־${shortfallMonths} מתוך ${totalMonths} חודשים`
            : `Income target missed in ${shortfallMonths} of ${totalMonths} months`);

    if (showBadge) {
        return (
            <RetirementStatusBadge status={status} isLight={isLight} title={title}>
                {label}
            </RetirementStatusBadge>
        );
    }

    const tone = covered
        ? (isLight ? 'text-emerald-700' : 'text-emerald-300')
        : (isLight ? 'text-amber-800' : 'text-amber-200');
    return (
        <span className={`text-xs font-medium ${tone}`} title={title}>
            {label}
        </span>
    );
}
