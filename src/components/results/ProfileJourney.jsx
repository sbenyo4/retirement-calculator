import React, { Suspense, useEffect, useMemo, useState } from 'react';
import { Users } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useBudgetTargetPct } from '../../utils/budgetTargetSetting';
import { applyResolvedWithdrawalTarget } from '../../utils/calculators/goalSeek';
import { compareProjections } from '../../utils/compareProjections';
import { getBudgetItems } from '../../utils/db';
import { useDisplayPref } from '../../utils/displayPrefs';
import { savedProjectionInputs } from '../../utils/projectionInputs';
import { budgetInflationRate } from '../../utils/retirementSummary';
import { canShowPurchasingPower, toPurchasingPower } from '../../utils/valueView';

const RetirementJourneyView = React.lazy(() => import('../RetirementJourneyView'));

/**
 * The retirement journey screen for a saved profile, with a profile picker above it. The picker has a row of its own,
 * so nothing that differs between profiles can move its buttons. The screen itself stays
 * mounted when the profile changes, so the selected year and the open table are kept and easy to compare.
 */
export default function ProfileJourney({ profiles, comparedIds = [], context, language, isLight, onBack }) {
    const isHe = language === 'he';
    const uid = useAuth().currentUser?.uid;
    // The compared profiles come first, in the order of the comparison
    const options = useMemo(() => {
        const compared = comparedIds.map((id) => profiles.find((p) => p.id === id)).filter(Boolean);
        return [...compared, ...profiles.filter((p) => !comparedIds.includes(p.id))];
    }, [profiles, comparedIds]);
    const [profileId, setProfileId] = useState(options[0]?.id);
    const profile = options.find((p) => p.id === profileId) || options[0];

    const [budgetData, setBudgetData] = useState(null);
    useEffect(() => {
        if (!uid) return undefined;
        let cancelled = false;
        getBudgetItems(uid).then((data) => { if (!cancelled) setBudgetData(data); }).catch(() => {});
        return () => { cancelled = true; };
    }, [uid]);
    const [budgetInflationOn] = useDisplayPref('budgetInflation');
    const [budgetTargetPct] = useBudgetTargetPct();
    const [valueView] = useDisplayPref('valueView');

    // The same calculation as the profile's column in the comparison table
    const plan = useMemo(() => {
        const saved = savedProjectionInputs(profile?.data, context);
        const [results] = compareProjections([saved]);
        return { inputs: applyResolvedWithdrawalTarget(saved, results?.goalSeekBaseWithdrawal), results };
    }, [profile?.data, context]);
    const purchasingPowerView = valueView === 'today' && canShowPurchasingPower(plan.inputs);
    const results = useMemo(
        () => (purchasingPowerView ? toPurchasingPower(plan.results, plan.inputs) : plan.results),
        [purchasingPowerView, plan]
    );

    const compared = options.filter((p) => comparedIds.includes(p.id));
    const picker = (
        <div className="mb-3 flex flex-wrap items-center gap-2">
        {compared.length > 1 && (
            <div role="group" aria-label={isHe ? 'הפרופילים שבהשוואה' : 'Compared profiles'} className="flex flex-wrap items-center gap-1.5">
                {compared.map((p) => {
                    const active = p.id === profile?.id;
                    return (
                        <button
                            key={p.id}
                            type="button"
                            aria-pressed={active}
                            onClick={() => setProfileId(p.id)}
                            className={`rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition-colors ${active
                                ? 'border-indigo-600 bg-indigo-600 text-white'
                                : isLight
                                    ? 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                                    : 'border-white/15 bg-white/5 text-slate-200 hover:bg-white/10'}`}
                        >
                            {p.name}
                        </button>
                    );
                })}
            </div>
        )}
        <label className={`inline-flex items-center gap-1.5 rounded-lg border px-2 py-1.5 text-xs font-semibold transition-colors ${isLight
            ? 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 focus-within:border-indigo-400'
            : 'border-white/15 bg-white/5 text-slate-200 hover:bg-white/10 focus-within:border-indigo-400'}`}>
            <Users size={13} className="shrink-0" />
            <select
                value={profile?.id ?? ''}
                onChange={(e) => {
                    setProfileId(e.target.value);
                    // Give the arrow keys back to the timeline
                    e.target.blur();
                }}
                aria-label={isHe ? 'בחירת פרופיל' : 'Choose profile'}
                data-testid="journey-profile-select"
                className="cursor-pointer border-0 bg-transparent p-0 text-xs font-semibold outline-none"
            >
                {options.map((p) => (
                    <option key={p.id} value={p.id} className={isLight ? 'bg-white text-slate-900' : 'bg-slate-800 text-white'}>{p.name}</option>
                ))}
            </select>
        </label>
        </div>
    );

    return (
        <div dir={isHe ? 'rtl' : 'ltr'}>
        {picker}
        <Suspense fallback={<div className="flex justify-center py-12"><div className="animate-spin rounded-full h-7 w-7 border-b-2 border-indigo-400" /></div>}>
            <RetirementJourneyView
                inputs={plan.inputs}
                results={results}
                budgetData={budgetData}
                fiscalParameters={plan.inputs.fiscalParameters}
                familyStatus={plan.inputs.familyStatus}
                purchasingPowerView={purchasingPowerView}
                budgetInflationRatePct={budgetInflationOn ? +(budgetInflationRate(plan.inputs, language) * 100).toFixed(1) : 0}
                budgetTargetRatio={budgetTargetPct / 100}
                language={language}
                isLight={isLight}
                keepValueViewToggle
                backLabel={isHe ? 'חזרה להשוואה' : 'Back to comparison'}
                onBack={onBack}
            />
        </Suspense>
        </div>
    );
}
