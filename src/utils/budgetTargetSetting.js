import { useEffect } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { getUserSettings, setUserSettings } from './db';
import { clampBudgetTargetPct, getDisplayPref, setDisplayPref, useDisplayPref } from './displayPrefs';

// Users whose saved spending goal was already read this session
const hydrated = new Set();

/**
 * The spending goal (% of the monthly withdrawal) shared by the budget, the summary, the score and the AI.
 * Changes apply on every screen at once and are saved to the user's settings.
 * @returns {[number, (pct: number) => void]}
 */
export function useBudgetTargetPct() {
    const { currentUser } = useAuth() || {};
    const uid = currentUser?.uid;
    const [pct, setPref] = useDisplayPref('budgetTargetPct');
    useEffect(() => {
        if (!uid || hydrated.has(uid)) return;
        hydrated.add(uid);
        getUserSettings(uid)
            .then((settings) => {
                const saved = parseFloat(settings?.budgetTargetPct);
                if (Number.isFinite(saved) && saved > 0 && clampBudgetTargetPct(saved) !== getDisplayPref('budgetTargetPct')) {
                    setDisplayPref('budgetTargetPct', clampBudgetTargetPct(saved));
                }
            })
            .catch(() => { hydrated.delete(uid); });
    }, [uid]);
    const setPct = (value) => {
        const next = clampBudgetTargetPct(value);
        setPref(next);
        if (uid) setUserSettings(uid, { budgetTargetPct: next }).catch(() => {});
    };
    return [pct, setPct];
}
