import { useState, useCallback, useEffect, useRef, useMemo, lazy, Suspense } from 'react';
import { ChevronDown, ChevronUp, Plus, Trash2, Target, RotateCcw, BrainCircuit, Loader2, Search, X, History, Clock, ToggleLeft, ToggleRight, MessageSquare, Bell, Save, Send, BarChart3, Calculator, RefreshCw, Copy, Undo2, Redo2, TrendingUp, Lock, Unlock, Globe, AlertTriangle, Sparkles, Check } from 'lucide-react';
import { MaintenanceCalcPanel } from './MaintenanceCalcPanel';
import { syncComponentReminders } from '../hooks/useReminders';
import { InsightRenderer } from './budget/InsightRenderer';
import { CategorySection } from './budget/CategorySection';
const BudgetStatsModal = lazy(() => import('./budget/BudgetStatsModal').then(m => ({ default: m.BudgetStatsModal })));
const FixedVarModal = lazy(() => import('./budget/FixedVarModal').then(m => ({ default: m.FixedVarModal })));
const LocationSuggestModal = lazy(() => import('./budget/LocationSuggestModal').then(m => ({ default: m.LocationSuggestModal })));
import { retirementAdditionMonthly, retirementIncreaseMonthly, effectiveIsFixed } from './budget/budgetUtils';
import { EVENT_TYPES } from '../constants';
import { useAuth } from '../contexts/AuthContext';
import { getBudgetItems, setBudgetItems, getBudgetAiInsight, setBudgetAiInsight, getUserSettings, setUserSettings } from '../utils/db';
import { getChatResponse } from '../utils/ai-chat';
import { useDraggable } from '../hooks/useDraggable';
import { useDelayedFlag } from '../hooks/useDelayedFlag';
import { getProjectedAgeDate, getProjectedYear } from '../utils/dateUtils';
import { budgetBreakEvenInflation, getRetirementMonthsByYear, summarizeBudgetData } from '../utils/retirementSummary';
import { applyResolvedWithdrawalTarget } from '../utils/calculators/goalSeek.js';
import { useDisplayPref } from '../utils/displayPrefs';
import { useBudgetTargetPct } from '../utils/budgetTargetSetting';

const SAVE_DEBOUNCE_MS = 1000;

// ─── Category metadata ────────────────────────────────────────────────────────
const CATEGORIES = [
    { id: 'housing',       icon: '🏠', labelHe: 'דיור',     labelEn: 'Housing'       },
    { id: 'food',          icon: '🛒', labelHe: 'מזון',     labelEn: 'Food'          },
    { id: 'health',        icon: '🏥', labelHe: 'בריאות',   labelEn: 'Health'        },
    { id: 'transport',     icon: '🚗', labelHe: 'תחבורה',   labelEn: 'Transport'     },
    { id: 'entertainment', icon: '🎭', labelHe: 'בילויים',  labelEn: 'Entertainment' },
    { id: 'personal',      icon: '👤', labelHe: 'אישי',     labelEn: 'Personal'      },
    { id: 'family',        icon: '👨‍👩‍👧', labelHe: 'משפחה',   labelEn: 'Family'        },
    { id: 'misc',          icon: '🔧', labelHe: 'שונות',    labelEn: 'Misc'          },
];

const DEFAULT_ITEMS = [
    { id: 'h-arnona',      categoryId: 'housing',       label: 'ארנונה',               amount: 0, frequency: 'monthly', enabled: true },
    { id: 'h-vaad',        categoryId: 'housing',       label: 'ועד בית',              amount: 0, frequency: 'monthly', enabled: true },
    { id: 'h-electricity', categoryId: 'housing',       label: 'חשמל',                 amount: 0, frequency: 'monthly', enabled: true },
    { id: 'h-water',       categoryId: 'housing',       label: 'מים',                  amount: 0, frequency: 'monthly', enabled: true },
    { id: 'h-gas',         categoryId: 'housing',       label: 'גז',                   amount: 0, frequency: 'monthly', enabled: true },
    { id: 'h-internet',    categoryId: 'housing',       label: 'אינטרנט + סלולר',      amount: 0, frequency: 'monthly', enabled: true },
    { id: 'h-insurance',   categoryId: 'housing',       label: 'ביטוח דירה',           amount: 0, frequency: 'annual',  enabled: true },
    { id: 'h-maintenance', categoryId: 'housing',       label: 'תחזוקת דירה',          amount: 0, frequency: 'annual',  enabled: true, type: 'maintenance-calc' },
    { id: 'f-grocery',     categoryId: 'food',          label: 'קניות וסופר',          amount: 0, frequency: 'monthly', enabled: true },
    { id: 'f-restaurants', categoryId: 'food',          label: 'מסעדות ובתי קפה',      amount: 0, frequency: 'monthly', enabled: true },
    { id: 'hlth-ins',      categoryId: 'health',        label: 'ביטוח בריאות משלים',   amount: 0, frequency: 'monthly', enabled: true },
    { id: 'hlth-doctors',  categoryId: 'health',        label: 'רופאים ותרופות',       amount: 0, frequency: 'monthly', enabled: true },
    { id: 'hlth-dental',   categoryId: 'health',        label: 'שיניים',               amount: 0, frequency: 'annual',  enabled: true },
    { id: 'hlth-optics',   categoryId: 'health',        label: 'אופטיקה',              amount: 0, frequency: 'annual',  enabled: true },
    { id: 't-car-ins',     categoryId: 'transport',     label: 'ביטוח + רישוי רכב',    amount: 0, frequency: 'annual',  enabled: true },
    { id: 't-fuel',        categoryId: 'transport',     label: 'דלק / טעינה',          amount: 0, frequency: 'monthly', enabled: true },
    { id: 't-public',      categoryId: 'transport',     label: 'תחבורה ציבורית',       amount: 0, frequency: 'monthly', enabled: true },
    { id: 'e-sport',       categoryId: 'entertainment', label: 'ספורט וכושר',          amount: 0, frequency: 'monthly', enabled: true },
    { id: 'e-culture',     categoryId: 'entertainment', label: 'תרבות ובידור',         amount: 0, frequency: 'monthly', enabled: true },
    { id: 'e-travel',      categoryId: 'entertainment', label: 'חופשות ונסיעות',       amount: 0, frequency: 'annual',  enabled: true },
    { id: 'p-clothing',    categoryId: 'personal',      label: 'ביגוד והנעלה',         amount: 0, frequency: 'annual',  enabled: true },
    { id: 'p-grooming',    categoryId: 'personal',      label: 'טיפוח ויופי',          amount: 0, frequency: 'monthly', enabled: true },
    { id: 'fam-gifts',     categoryId: 'family',        label: 'מתנות',                amount: 0, frequency: 'monthly', enabled: true },
    { id: 'fam-support',   categoryId: 'family',        label: 'תמיכה בילדים / נכדים', amount: 0, frequency: 'monthly', enabled: true },
    { id: 'm-home',        categoryId: 'misc',          label: 'כלי בית וציוד',        amount: 0, frequency: 'annual',  enabled: true },
    { id: 'm-other',       categoryId: 'misc',          label: 'שונות',                amount: 0, frequency: 'monthly', enabled: true },
];


const getNowYM = () => { const d = new Date(); return d.getFullYear() * 12 + d.getMonth(); };

// ─── Retirement-adjustment helpers ───────────────────────────────────────────
const RET_JSON_START = '---RETIREMENT_JSON_START---';
const RET_JSON_END   = '---RETIREMENT_JSON_END---';

function parseRetirementAdj(text) {
    if (!text) return null;
    const s = text.indexOf(RET_JSON_START);
    const e = text.indexOf(RET_JSON_END);
    if (s === -1 || e === -1) return null;
    try {
        const adj = JSON.parse(text.slice(s + RET_JSON_START.length, e).trim());
        if (!adj || (!adj.additions && !adj.increases)) return null;
        adj.additions = Array.isArray(adj.additions) ? adj.additions : [];
        adj.increases = Array.isArray(adj.increases) ? adj.increases : [];
        return adj;
    } catch { return null; }
}

function stripRetirementJson(text) {
    if (!text) return text;
    const s = text.indexOf(RET_JSON_START);
    if (s === -1) return text;
    const e = text.indexOf(RET_JSON_END);
    if (e === -1) return text;
    return (text.slice(0, s) + text.slice(e + RET_JSON_END.length)).trim();
}

function matchIncrease(itemLabel, incLabel) {
    const a = itemLabel.toLowerCase().trim();
    const b = incLabel.toLowerCase().trim();
    return a === b || a.includes(b) || b.includes(a);
}

// Colors aligned with CATEGORIES order
const CAT_COLORS = ['#3b82f6','#22c55e','#ef4444','#f59e0b','#8b5cf6','#ec4899','#14b8a6','#6b7280'];

// ─── Backup display helper ────────────────────────────────────────────────────
const MAX_BACKUP_SLOTS = 3;

function backupAge(savedAt, isHe) {
    const mins = Math.round((Date.now() - savedAt) / 60000);
    if (mins < 1) return isHe ? 'עכשיו' : 'just now';
    if (mins < 60) return isHe ? `לפני ${mins} דק׳` : `${mins}m ago`;
    const h = Math.floor(mins / 60);
    if (h < 24) return isHe ? `לפני ${h} שע׳` : `${h}h ago`;
    return isHe ? `לפני ${Math.floor(h / 24)} ימים` : `${Math.floor(h / 24)}d ago`;
}

const trackActive = (track) => {
    if (!track.endDate) return true;
    const [y, m] = track.endDate.split('-').map(Number);
    return y * 12 + (m - 1) >= getNowYM();
};

const toMonthly = (item) => {
    if (item.type === 'loan') {
        return (item.tracks || []).filter(trackActive).reduce((s, tr) => s + (tr.amount || 0), 0);
    }
    return item.frequency === 'annual' ? (item.amount || 0) / 12 : (item.amount || 0);
};

const isBudgetItemPaused = (item) => item?.status === 'paused' || item?.enabled === false;

function normalizeBudgetItem(item) {
    if (!item) return item;
    const paused = isBudgetItemPaused(item);
    return {
        ...item,
        status: paused ? 'paused' : 'active',
        enabled: !paused
    };
}

function withReminderPausedState(item, enabled) {
    if (!item) return item;
    const nextEnabled = enabled !== false;
    if (!nextEnabled) {
        if (item.reminder?.date) {
            return {
                ...item,
                status: 'paused',
                enabled: false,
                pausedReminder: { ...item.reminder },
                reminder: undefined
            };
        }
        return { ...item, status: 'paused', enabled: false };
    }

    if (!item.reminder?.date && item.pausedReminder?.date) {
        const { pausedReminder, ...rest } = item;
        return { ...rest, status: 'active', enabled: true, reminder: { ...pausedReminder } };
    }

    const { pausedReminder: _pausedReminder, ...rest } = item;
    return { ...rest, status: 'active', enabled: true };
}

function mergeBudgetItemUpdate(currentItem, updatedItem) {
    if (!currentItem) return normalizeBudgetItem(updatedItem);
    if (!updatedItem) return normalizeBudgetItem(currentItem);

    const currentPaused = isBudgetItemPaused(currentItem);
    const {
        status: _nextStatus,
        enabled: _nextEnabled,
        pausedReminder: _nextPausedReminder,
        ...restUpdated
    } = updatedItem;

    if (currentPaused) {
        return normalizeBudgetItem({
            ...currentItem,
            ...restUpdated,
            reminder: currentItem.reminder,
            pausedReminder: currentItem.pausedReminder,
            status: currentItem.status,
            enabled: currentItem.enabled,
        });
    }

    return normalizeBudgetItem({
        ...currentItem,
        ...restUpdated,
        status: currentItem.status,
        enabled: currentItem.enabled,
        pausedReminder: currentItem.pausedReminder,
    });
}

const trackActiveInFuture = (track, projYears) => {
    if (!track.endDate) return true;
    const [y, m] = track.endDate.split('-').map(Number);
    return y * 12 + (m - 1) >= getNowYM() + Math.round(projYears * 12);
};

const trackActiveInYear = (track, year) => {
    if (!track.endDate) return true;
    return parseInt(track.endDate.split('-')[0]) >= year;
};

// Projected monthly cost accounting for loan end dates and per-track inflation flag
const toProjectedMonthly = (item, projFactor, projYears) => {
    if (item.enabled === false) return 0;
    if (item.type === 'loan') {
        return (item.tracks || [])
            .filter(tr => trackActive(tr) && trackActiveInFuture(tr, projYears))
            .reduce((s, tr) => s + (tr.amount || 0) * (tr.inflationAffected ? projFactor : 1), 0);
    }
    return toMonthly(item) * projFactor;
};

function genId() {
    return `b-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}


// Budget is stored globally in Firestore per user — not per-profile.
// setInputs is only called when the user explicitly clicks "adopt as income target".
export default function BudgetPlanner({ inputs, setInputs, results, t, language, isLight, aiProvider, aiModel, apiKeyOverride }) {
    const isHe = language === 'he';
    const currency = isHe ? '₪' : '$';
    // Use actual calculated net withdrawal if available (reflects withdrawal strategy), else use the manual input
    const baseTarget = Math.round(results?.initialNetWithdrawal ?? parseFloat(inputs.monthlyNetIncomeDesired) ?? 0);
    const { currentUser } = useAuth();
    const uid = currentUser?.uid;

    const [items, setItems] = useState(() => DEFAULT_ITEMS.map(normalizeBudgetItem));
    const [householdSize, setHouseholdSize] = useState(2);
    // Shared + saved: also grows the budget by inflation in the summary screen
    const [showInflationPref, setShowInflation] = useDisplayPref('budgetInflation');
    // Spending goal (% of the withdrawal), global: the summary, the score and the AI use the same value
    const [budgetTargetPct, setBudgetTargetPct] = useBudgetTargetPct();
    const [budgetTargetDraft, setBudgetTargetDraft] = useState(null);
    const budgetTargetRatio = budgetTargetPct / 100;
    const commitBudgetTarget = () => {
        if (budgetTargetDraft !== null && budgetTargetDraft !== '') setBudgetTargetPct(budgetTargetDraft);
        setBudgetTargetDraft(null);
    };

    // Effective annual inflation rate: use inputs if set, else country default
    // Only the inflation rate set in the parameters; with no inflation there is nothing to project
    const inflationRate = parseFloat(inputs.inflationRate) > 0 ? parseFloat(inputs.inflationRate) / 100 : 0;
    const inflationAvailable = inflationRate > 0;
    const showInflation = showInflationPref && inflationAvailable;
    const currentYear = new Date().getFullYear();
    const [loaded, setLoaded] = useState(false);
    const saveAllowedRef = useRef(false); // only true after successful Firestore load
    const saveTimerRef = useRef(null);
    const confirmedRef = useRef(null);   // last successfully saved snapshot
    const latestStateRef = useRef({ items, householdSize }); // always-current ref for closures
    const backupSlotsRef = useRef([]);   // in-memory mirror of Firestore backupSlots
    const pauseStateFingerprintRef = useRef(null);
    const retirementModeFingerprintRef = useRef(null);
    const [backups, setBackups] = useState([]);
    const [showRestore, setShowRestore] = useState(false);
    const [pendingConfirm, setPendingConfirm] = useState(null); // { type: 'restore'|'reset', backup? }
    const [openCategoryId, setOpenCategoryId] = useState(null);
    const [aiInsight, setAiInsight] = useState(null);
    const [aiInsightStale, setAiInsightStale] = useState(false);
    const [aiModalOpen, setAiModalOpen] = useState(false);
    const [aiLoading, setAiLoading] = useState(false);
    const showAiLoadingSpinner = useDelayedFlag(aiLoading);
    const [aiError, setAiError] = useState(null);
    const [aiSuggestedInsight, setAiSuggestedInsight] = useState(null);
    const [editingRetirementAdj, setEditingRetirementAdj] = useState(false);
    const [retirementAdjDraft, setRetirementAdjDraft] = useState('');
    const [retirementAdjDraftError, setRetirementAdjDraftError] = useState(null);
    const [retirementModeByYear, setRetirementModeByYear] = useState({});
    const aiInsightRef = useRef(null);      // cached insight text (survives modal close)
    const aiInsightStaleRef = useRef(false); // mirror of aiInsightStale for use inside callbacks
    const aiStaleInitRef = useRef(false);   // true after the first post-load render
    const { dragStyle: aiDragStyle, onDragMouseDown: onAiDragMouseDown } = useDraggable(aiModalOpen);

    useEffect(() => {
        if (aiModalOpen) {
            document.body.style.overflow = 'hidden';
            return () => { document.body.style.overflow = ''; };
        }
    }, [aiModalOpen]);

    const [searchQuery, setSearchQuery] = useState('');
    const [showStats, setShowStats] = useState(false);
    const [showFixedVar, setShowFixedVar] = useState(false);
    const [showDirectLocations, setShowDirectLocations] = useState(false);
    const [sliderConsumed, setSliderConsumed] = useState(0);
    const [includeRetirementEntertainment, setIncludeRetirementEntertainment] = useState(false);
    const retirementStartDate = useMemo(
        () => getProjectedAgeDate(inputs.retirementStartAge, inputs.currentAge, inputs.birthdate, inputs.manualAge),
        [inputs.retirementStartAge, inputs.currentAge, inputs.birthdate, inputs.manualAge]
    );
    const retirementEndYear = getProjectedYear(inputs.retirementEndAge, inputs.currentAge, inputs.birthdate, inputs.manualAge)
        ?? (currentYear + Math.max(0, Math.round(
            parseFloat(inputs.retirementEndAge || 90) - parseFloat(inputs.currentAge || 40)
        )));
    const defaultRetirementModeStartYear = useMemo(() => {
        if (!retirementStartDate) return retirementEndYear + 1;
        const monthsInStartYear = 12 - retirementStartDate.getMonth();
        return monthsInStartYear > 6 ? retirementStartDate.getFullYear() : retirementStartDate.getFullYear() + 1;
    }, [retirementStartDate, retirementEndYear]);
    const [selectedYear, setSelectedYear] = useState(currentYear);
    const projYears = Math.max(0, selectedYear - currentYear);
    const projFactor = Math.pow(1 + inflationRate, projYears);
    // Per-year income target: use yearlyIncomeOverrides for the selected year if set, else fall back to baseTarget
    const yearIncomeOverride = parseFloat(inputs.yearlyIncomeOverrides?.[selectedYear]);
    const target = (!isNaN(yearIncomeOverride) && yearIncomeOverride > 0) ? Math.round(yearIncomeOverride) : baseTarget;
    const ageInSelectedYear = useMemo(() => {
        const baseAge = parseFloat(inputs.currentAge);
        if (!Number.isFinite(baseAge)) return null;
        return Math.max(0, Math.round(baseAge + (selectedYear - currentYear)));
    }, [inputs.currentAge, selectedYear, currentYear]);
    const [yearAmounts, setYearAmounts] = useState({});
    const yearAmountsRef = useRef({});
    const retirementModeByYearRef = useRef({});
    const retirementYearTotalsRef = useRef(undefined); // latest per-year retirement totals, saved with the budget
    const retirementTotalsFingerprintRef = useRef(null);
    // Undo / redo
    const [canUndo, setCanUndo] = useState(false);
    const [canRedo, setCanRedo] = useState(false);
    const historyRef = useRef({ past: [], future: [] });
    const beforeChangeRef = useRef(null);
    const historyDebounceRef = useRef(null);
    // Copy-from dropdown
    const [copyDropdownOpen, setCopyDropdownOpen] = useState(false);
    const copyDropdownRef = useRef(null);
    const [copiedStateByYear, setCopiedStateByYear] = useState({});

    // Close copy dropdown on outside click
    useEffect(() => {
        if (!copyDropdownOpen) return;
        const handler = (e) => {
            if (copyDropdownRef.current && !copyDropdownRef.current.contains(e.target)) {
                setCopyDropdownOpen(false);
            }
        };
        document.addEventListener('mousedown', handler);
        return () => document.removeEventListener('mousedown', handler);
    }, [copyDropdownOpen]);

    // Keyboard navigation for years
    useEffect(() => {
        const handleKeyDown = (e) => {
            const target = e.target;
            if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable) return;
            
            if (e.key === 'ArrowRight') {
                e.preventDefault();
                setSelectedYear(y => isHe
                    ? (y <= currentYear ? retirementEndYear : y - 1)
                    : (y >= retirementEndYear ? currentYear : y + 1));
            } else if (e.key === 'ArrowLeft') {
                e.preventDefault();
                setSelectedYear(y => isHe
                    ? (y >= retirementEndYear ? currentYear : y + 1)
                    : (y <= currentYear ? retirementEndYear : y - 1));
            }
        };
        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, [isHe, currentYear, retirementEndYear]);

    const budgetPrefsLoadedRef = useRef(false);
    const budgetPrefsSkipNextSaveRef = useRef(false);

    // Load slider value from Firestore on login
    useEffect(() => {
        if (!uid) {
            budgetPrefsLoadedRef.current = false;
            return;
        }
        let cancelled = false;
        budgetPrefsLoadedRef.current = false;
        getUserSettings(uid).then(s => {
            if (cancelled) return;
            budgetPrefsSkipNextSaveRef.current = true;
            if (s?.budgetSliderConsumed != null) setSliderConsumed(s.budgetSliderConsumed);
            if (s?.includeRetirementEntertainmentVersion >= 3 && typeof s?.includeRetirementEntertainment === 'boolean') {
                setIncludeRetirementEntertainment(s.includeRetirementEntertainment);
            } else {
                setIncludeRetirementEntertainment(false);
            }
            budgetPrefsLoadedRef.current = true;
        }).catch(() => {
            if (!cancelled) budgetPrefsLoadedRef.current = true;
        });
        return () => { cancelled = true; };
    }, [uid]);

    // Debounced save of budget display preferences to Firestore (only after hydration)
    useEffect(() => {
        if (!uid || !budgetPrefsLoadedRef.current) return;
        if (budgetPrefsSkipNextSaveRef.current) {
            budgetPrefsSkipNextSaveRef.current = false;
            return;
        }
        const t = setTimeout(() => {
            setUserSettings(uid, {
                budgetSliderConsumed: sliderConsumed,
                includeRetirementEntertainment,
                includeRetirementEntertainmentVersion: 3,
            }).catch(() => {});
        }, 800);
        return () => clearTimeout(t);
    }, [uid, sliderConsumed, includeRetirementEntertainment]);

    useEffect(() => {
        const handler = (e) => {
            if (e.detail === 'open:budgetAI')        setAiModalOpen(true);
            if (e.detail === 'open:budgetStats')     setShowStats(true);
            if (e.detail === 'open:budgetFixedVar')  setShowFixedVar(true);
            if (e.detail === 'open:budgetLocations') setShowDirectLocations(true);
        };
        window.addEventListener('app:command', handler);
        window.addEventListener('app:budgetCommand', handler);
        return () => {
            window.removeEventListener('app:command', handler);
            window.removeEventListener('app:budgetCommand', handler);
        };
    }, []);

    // Always-current refs so closures always see latest state
    latestStateRef.current = { items, householdSize, yearAmounts, retirementModeByYear };
    yearAmountsRef.current = yearAmounts;
    retirementModeByYearRef.current = retirementModeByYear;
    aiInsightStaleRef.current = aiInsightStale;

    // Derive clean display text and structured retirement adjustments from raw AI insight
    const insightText    = useMemo(() => stripRetirementJson(aiInsight), [aiInsight]);
    const retirementAdj  = useMemo(() => parseRetirementAdj(aiInsight),  [aiInsight]);
    const saveRetirementAdjEdit = useCallback(() => {
        try {
            const parsed = JSON.parse(retirementAdjDraft);
            const normalized = {
                ...parsed,
                additions: Array.isArray(parsed.additions) ? parsed.additions : [],
                increases: Array.isArray(parsed.increases) ? parsed.increases : [],
            };
            const baseText = stripRetirementJson(aiInsight || insightText || '').trim();
            const nextInsight = `${baseText}\n\n${RET_JSON_START}\n${JSON.stringify(normalized, null, 2)}\n${RET_JSON_END}`.trim();
            aiInsightRef.current = nextInsight;
            setAiInsight(nextInsight);
            setAiInsightStale(false);
            setEditingRetirementAdj(false);
            setRetirementAdjDraftError(null);
            if (uid) setBudgetAiInsight(uid, nextInsight).catch(err => console.error('[Budget AI insight save error]', err));
        } catch (err) {
            setRetirementAdjDraftError(err.message || (isHe ? 'JSON לא תקין' : 'Invalid JSON'));
        }
    }, [aiInsight, insightText, retirementAdjDraft, uid, isHe]);
    const restoreAiRetirementAdj = useCallback(() => {
        if (!aiSuggestedInsight) return;
        aiInsightRef.current = aiSuggestedInsight;
        setAiInsight(aiSuggestedInsight);
        setAiInsightStale(false);
        setEditingRetirementAdj(false);
        setRetirementAdjDraftError(null);
        if (uid) setBudgetAiInsight(uid, aiSuggestedInsight).catch(err => console.error('[Budget AI insight save error]', err));
    }, [aiSuggestedInsight, uid]);
    const defaultShowRetirementMode = selectedYear >= defaultRetirementModeStartYear && selectedYear <= retirementEndYear;
    const setShowRetirementMode = useCallback((updater) => {
        setRetirementModeByYear(prev => {
            if (prev[selectedYear] === undefined) return prev;
            const current = prev[selectedYear];
            const next = typeof updater === 'function' ? updater(current) : updater;
            return {
                ...prev,
                [selectedYear]: !!next
            };
        });
    }, [selectedYear]);

    const handleToggleManualOverride = useCallback(() => {
        setRetirementModeByYear(prev => {
            const next = { ...prev };
            if (next[selectedYear] !== undefined) {
                delete next[selectedYear];
            } else {
                next[selectedYear] = defaultShowRetirementMode;
            }
            return next;
        });
    }, [selectedYear, defaultShowRetirementMode]);

    const updateItems = useCallback((updater) => {
        setItems(prev => {
            const next = typeof updater === 'function' ? updater(prev) : updater;
            if (!Array.isArray(next)) return next;
            return next.map(normalizeBudgetItem);
        });
    }, []);

    // History helpers — capture state before changes for undo/redo
    const prepareHistoryCapture = useCallback(() => {
        if (!beforeChangeRef.current) {
            beforeChangeRef.current = {
                items: latestStateRef.current.items,
                yearAmounts: { ...yearAmountsRef.current },
            };
        }
        clearTimeout(historyDebounceRef.current);
        historyDebounceRef.current = setTimeout(() => {
            if (beforeChangeRef.current) {
                historyRef.current.past.push(beforeChangeRef.current);
                if (historyRef.current.past.length > 50) historyRef.current.past.shift();
                historyRef.current.future = [];
                beforeChangeRef.current = null;
                setCanUndo(true);
                setCanRedo(false);
            }
        }, 1200);
    }, []);

    useEffect(() => {
        return () => {
            clearTimeout(historyDebounceRef.current);
        };
    }, []);

    const pushHistoryNow = useCallback(() => {
        clearTimeout(historyDebounceRef.current);
        beforeChangeRef.current = null;
        historyRef.current.past.push({
            items: latestStateRef.current.items,
            yearAmounts: { ...yearAmountsRef.current },
        });
        if (historyRef.current.past.length > 50) historyRef.current.past.shift();
        historyRef.current.future = [];
        setCanUndo(true);
        setCanRedo(false);
    }, []);

    const handleUndo = useCallback(() => {
        clearTimeout(historyDebounceRef.current);
        beforeChangeRef.current = null;
        const { past, future } = historyRef.current;
        if (!past.length) return;
        future.push({ items: latestStateRef.current.items, yearAmounts: { ...yearAmountsRef.current } });
        const prev = past.pop();
        setItems(prev.items.map(normalizeBudgetItem));
        setYearAmounts(prev.yearAmounts || {});
        setCanUndo(past.length > 0);
        setCanRedo(true);
    }, []);

    const handleRedo = useCallback(() => {
        clearTimeout(historyDebounceRef.current);
        beforeChangeRef.current = null;
        const { past, future } = historyRef.current;
        if (!future.length) return;
        past.push({ items: latestStateRef.current.items, yearAmounts: { ...yearAmountsRef.current } });
        const next = future.pop();
        setItems(next.items.map(normalizeBudgetItem));
        setYearAmounts(next.yearAmounts || {});
        setCanUndo(true);
        setCanRedo(future.length > 0);
    }, []);

    const persistBudgetSnapshot = useCallback((withBackup = true) => {
        if (!uid || !loaded || !saveAllowedRef.current) return;

        const {
            items: latestItems,
            householdSize: latestHouseholdSize,
            yearAmounts: latestYearAmounts,
            retirementModeByYear: latestRetirementModeByYear,
        } = latestStateRef.current;
        const normalizedItems = Array.isArray(latestItems) ? latestItems.map(normalizeBudgetItem) : latestItems;
        const prev = confirmedRef.current;
        let newSlots = backupSlotsRef.current;

        if (withBackup && prev?.items?.some(i => i.enabled !== false && toMonthly(i) > 0)) {
            const isDup = newSlots[0] && JSON.stringify(newSlots[0].items) === JSON.stringify(prev.items);
            if (!isDup) {
                newSlots = [
                    {
                        items: prev.items,
                        householdSize: prev.householdSize,
                        totalMonthly: prev.items.filter(i => i.enabled !== false).reduce((s, i) => s + toMonthly(i), 0),
                        savedAt: prev.savedAt
                    },
                    ...newSlots,
                ].slice(0, MAX_BACKUP_SLOTS);
            }
        }

        const snap = { items: normalizedItems, householdSize: latestHouseholdSize, savedAt: Date.now() };
        setBudgetItems(uid, normalizedItems, latestHouseholdSize, withBackup ? newSlots : undefined, latestYearAmounts || {}, latestRetirementModeByYear || {}, retirementYearTotalsRef.current ?? null)
            .then(() => {
                confirmedRef.current = snap;
                if (withBackup) {
                    backupSlotsRef.current = newSlots;
                    setBackups(newSlots);
                }
            })
            .catch(err => console.error('[Budget save]', err));
    }, [uid, loaded]);

    // Listen for confirmed reminders and remove them from items
    useEffect(() => {
        const handler = (e) => {
            const { id } = e.detail;
            window.__rc_handling_reminder_confirm = id;
            updateItems(prev => prev.map(i => i.id === id ? { ...i, reminder: undefined } : i));
            setTimeout(() => {
                if (window.__rc_handling_reminder_confirm === id) {
                    window.__rc_handling_reminder_confirm = null;
                }
            }, 1000);
        };
        window.addEventListener('rc-reminder-confirmed', handler);
        return () => window.removeEventListener('rc-reminder-confirmed', handler);
    }, [updateItems]);

    // Handle incoming navigation to a specific budget item
    useEffect(() => {
        const handleScroll = (e) => {
            const { id } = e.detail;
            const state = latestStateRef.current;
            const item = state.items.find(i => i.id === id || (i.tracks && i.tracks.some(tr => tr.id === id)));
            if (item) {
                // Ensure the category is open
                setOpenCategoryId(item.categoryId);
                
                // Allow time for the category to render and expand if it was closed
                setTimeout(() => {
                    const el = document.getElementById(`budget-item-${item.id}`);
                    if (el) {
                        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
                        const oldBg = el.style.backgroundColor;
                        const oldTransition = el.style.transition;
                        el.style.transition = 'background-color 0.5s';
                        el.style.backgroundColor = 'rgba(234, 179, 8, 0.3)'; // Highlight with yellow for 2s
                        setTimeout(() => {
                            el.style.backgroundColor = oldBg;
                            setTimeout(() => { el.style.transition = oldTransition; }, 500);
                        }, 2000);
                    }
                }, 100);
            }
        };
        window.addEventListener('rc-scroll-to-budget-item', handleScroll);
        return () => window.removeEventListener('rc-scroll-to-budget-item', handleScroll);
    }, []);



    const pauseStateFingerprint = useMemo(
        () => items
            .map(i => `${i.id}:${i.enabled === false ? '0' : '1'}:${i.reminder?.date || ''}:${i.pausedReminder?.date || ''}`)
            .join('|'),
        [items]
    );

    // Helper to calculate continuous item values dynamically from currentYear to targetYear
    const getResolvedItemsForYear = useCallback((targetYear) => {
        let result = [];
        if (targetYear <= currentYear) {
            const yearData = yearAmounts[targetYear] || {};
            result = items.map(item => {
                if (item.type === 'loan') {
                    const filteredTracks = (item.tracks || []).filter(tr => trackActiveInYear(tr, targetYear));
                    return { ...item, tracks: filteredTracks };
                }
                const override = yearData[item.id];
                if (override) return { ...item, ...override };
                return item;
            });
        } else {
            let prevYearItems = items.map(item => {
                if (item.type === 'loan') {
                    const filteredTracks = (item.tracks || []).filter(tr => trackActiveInYear(tr, currentYear));
                    return { ...item, tracks: filteredTracks };
                }
                const override = yearAmounts[currentYear]?.[item.id];
                return override ? { ...item, ...override } : item;
            });

            for (let y = currentYear + 1; y <= targetYear; y++) {
                const categoryTotals = {};
                prevYearItems.forEach(item => {
                    if (item.enabled !== false && item.type !== 'loan') {
                        categoryTotals[item.categoryId] = (categoryTotals[item.categoryId] || 0) + (item.frequency === 'annual' ? item.amount / 12 : item.amount);
                    }
                });

                const currentYearItems = prevYearItems.map((prevItem, idx) => {
                    const baseItem = items[idx];
                    if (baseItem.type === 'loan') {
                        const filteredTracks = (baseItem.tracks || []).filter(tr => trackActiveInYear(tr, y));
                        return { ...baseItem, tracks: filteredTracks };
                    }

                    let nextItem = { ...prevItem };
                    
                    if (baseItem.isContinuous) {
                        if (baseItem.endYear && y > baseItem.endYear) {
                            nextItem.amount = 0;
                        } else {
                            let growth = 0;
                            if (baseItem.growthType === 'fixed') {
                                growth = baseItem.growthValue || 0;
                            } else if (baseItem.growthType === 'percent') {
                                growth = prevItem.amount * ((baseItem.growthValue || 0) / 100);
                            } else if (baseItem.growthType === 'categoryPercent') {
                                const catTotalMonthly = categoryTotals[baseItem.categoryId] || 0;
                                const catTotalForFreq = nextItem.frequency === 'annual' ? catTotalMonthly * 12 : catTotalMonthly;
                                growth = catTotalForFreq * ((baseItem.growthValue || 0) / 100);
                            }
                            nextItem.amount = Math.round(prevItem.amount + growth);
                        }
                    }

                    const override = yearAmounts[y]?.[baseItem.id];
                    if (override) {
                        if (baseItem.isContinuous) {
                            const { amount: _amount, frequency: _frequency, ...restOverride } = override;
                            nextItem = { ...nextItem, ...restOverride };
                        } else {
                            nextItem = { ...nextItem, ...override };
                        }
                    }

                    return nextItem;
                });
                prevYearItems = currentYearItems;
            }
            result = prevYearItems;
        }

        return result.filter(item => {
            const baseItem = items.find(i => i.id === item.id);
            if (!baseItem) return true;
            if (baseItem.type === 'loan' && (baseItem.tracks || []).length > 0 && (item.tracks || []).length === 0) return false;
            if (baseItem.isContinuous && baseItem.endYear && targetYear > baseItem.endYear) return false;
            return true;
        });
    }, [items, yearAmounts, currentYear]);

    // Per-year display items: base items with yearAmounts[selectedYear] overrides and loan tracks filtered by year
    const displayItems = useMemo(() => getResolvedItemsForYear(selectedYear), [selectedYear, getResolvedItemsForYear]);

    const suggestedRetirementAdj = useMemo(() => {
        const base = retirementAdj || { additions: [], increases: [] };
        const additions = Array.isArray(base.additions) ? [...base.additions] : [];
        const policyForIncrease = (increase, matchedItems = []) => {
            const label = String(increase?.itemLabel || matchedItems[0]?.label || '').toLowerCase();
            const categoryId = increase?.categoryId;
            const matchedBase = matchedItems.reduce((sum, item) => sum + toMonthly(item), 0);

            if (categoryId === 'transport' && /דלק|טעינה|fuel|charging/.test(label)) {
                return {
                    increasePercent: Math.max(parseFloat(increase.increasePercent) || 0, 100),
                    minIncreaseAmount: Math.max(300, matchedBase),
                    note: isHe ? 'יותר נסיעות אישיות ודלק במימון מלא אחרי פרישה' : 'More personal driving and fully self-funded fuel after retirement',
                };
            }
            if (categoryId === 'housing' && /חשמל|electric/.test(label)) {
                return {
                    increasePercent: Math.max(parseFloat(increase.increasePercent) || 0, 25),
                    minIncreaseAmount: 150,
                    note: isHe ? 'יותר שעות בבית: מיזוג/חימום, תאורה ומכשירים' : 'More hours at home: cooling/heating, lighting and appliances',
                };
            }
            if (categoryId === 'food' && /סופר|קניות|מזון|grocery|food/.test(label)) {
                return {
                    increasePercent: Math.max(parseFloat(increase.increasePercent) || 0, 25),
                    minIncreaseAmount: 500,
                    note: isHe ? 'יותר ארוחות בבית, אירוח ואובדן הטבות מזון בעבודה' : 'More meals at home, hosting and loss of workplace food perks',
                };
            }
            if (categoryId === 'health') {
                return {
                    increasePercent: Math.max(parseFloat(increase.increasePercent) || 0, 20),
                    minIncreaseAmount: 250,
                    annualGrowthPercent: Math.max(parseFloat(increase.annualGrowthPercent) || 0, 2),
                    note: isHe ? 'התייקרות גיל, תרופות וטיפולים מחוץ לסל' : 'Age-related premiums, medicine and out-of-pocket care',
                };
            }
            return null;
        };
        const resolveIncreaseAmount = (increase, matchedItems = []) => {
            const fixedAmount = parseFloat(increase?.increaseAmount) || 0;
            const percent = parseFloat(increase?.increasePercent) || 0;
            const matchedBase = matchedItems.reduce((sum, item) => sum + toMonthly(item), 0);
            return fixedAmount > 0 ? fixedAmount : matchedBase * (percent / 100);
        };
        const increases = Array.isArray(base.increases) ? base.increases.map(increase => {
            let normalizedIncrease = { ...increase };
            const label = String(normalizedIncrease.itemLabel || '').toLowerCase();
            if (normalizedIncrease.categoryId === 'transport' && !/דלק|טעינה|fuel|charging/.test(label)) {
                const fuelItem = displayItems.find(item => (
                    item.enabled !== false &&
                    item.categoryId === 'transport' &&
                    /דלק|טעינה|fuel|charging/.test(String(item.label || '').toLowerCase()) &&
                    toMonthly(item) > 0
                ));
                const currentAmount = resolveIncreaseAmount(normalizedIncrease, displayItems.filter(item => item.enabled !== false && item.categoryId === normalizedIncrease.categoryId && matchIncrease(item.label, normalizedIncrease.itemLabel || '')));
                if (fuelItem && (normalizedIncrease.source === 'suggested' || currentAmount < 300)) {
                    normalizedIncrease = {
                        ...normalizedIncrease,
                        itemLabel: fuelItem.label,
                        source: normalizedIncrease.source || 'retargeted',
                    };
                }
            }
            const matchedItems = displayItems.filter(item => item.enabled !== false && item.categoryId === normalizedIncrease.categoryId && matchIncrease(item.label, normalizedIncrease.itemLabel || ''));
            const policy = policyForIncrease(normalizedIncrease, matchedItems);
            if (!policy) return normalizedIncrease;

            const next = {
                ...normalizedIncrease,
                increasePercent: policy.increasePercent ?? normalizedIncrease.increasePercent,
                annualGrowthPercent: policy.annualGrowthPercent ?? normalizedIncrease.annualGrowthPercent,
                note: policy.note || normalizedIncrease.note,
            };
            const computedAmount = resolveIncreaseAmount(next, matchedItems);
            if ((policy.minIncreaseAmount || 0) > computedAmount) {
                next.increaseAmount = policy.minIncreaseAmount;
            }
            return next;
        }) : [];
        const hasIncreaseFor = (categoryId, itemLabel) =>
            increases.some(inc => inc.categoryId === categoryId && matchIncrease(itemLabel, inc.itemLabel || ''));
        const addSuggestedIncrease = ({ categoryId, patterns, increasePercent, minIncreaseAmount, annualGrowthPercent = 0, note }) => {
            const categoryItems = displayItems.filter(item => item.categoryId === categoryId && item.enabled !== false && toMonthly(item) > 0);
            const matched = patterns
                .map(pattern => categoryItems.find(item => String(item.label || '').toLowerCase().includes(pattern)))
                .find(Boolean);
            if (!matched || hasIncreaseFor(categoryId, matched.label)) return;
            increases.push({
                categoryId,
                itemLabel: matched.label,
                increasePercent,
                increaseAmount: minIncreaseAmount && minIncreaseAmount > toMonthly(matched) * (increasePercent / 100)
                    ? minIncreaseAmount
                    : undefined,
                annualGrowthPercent,
                note,
                source: 'suggested',
            });
        };

        addSuggestedIncrease({
            categoryId: 'housing',
            patterns: ['חשמל', 'electric', 'מים', 'גז', 'water', 'gas'],
            increasePercent: 25,
            minIncreaseAmount: 150,
            note: isHe ? 'יותר שהייה בבית: מיזוג, חימום, תאורה ומכשירים' : 'More time at home: cooling, heating, lighting and appliances',
        });
        addSuggestedIncrease({
            categoryId: 'food',
            patterns: ['מזון', 'סופר', 'קניות', 'מסעד', 'food', 'grocery', 'restaurant'],
            increasePercent: 25,
            minIncreaseAmount: 500,
            note: isHe ? 'יותר ארוחות בבית ואובדן הטבות/סבסוד עבודה' : 'More meals at home and loss of workplace benefits',
        });
        addSuggestedIncrease({
            categoryId: 'misc',
            patterns: ['טלפון', 'סלולר', 'אינטרנט', 'תקשורת', 'phone', 'mobile', 'internet', 'communication'],
            increasePercent: 20,
            note: isHe ? 'טלפון/אינטרנט/ציוד שכבר לא ממומנים על ידי מעסיק' : 'Phone/internet/equipment no longer employer-funded',
        });
        addSuggestedIncrease({
            categoryId: 'transport',
            patterns: ['דלק', 'טעינה', 'fuel', 'charging', 'חניה', 'parking', 'תחבורה', 'transport'],
            increasePercent: 100,
            minIncreaseAmount: 300,
            note: isHe ? 'יותר נסיעות אישיות ודלק במימון מלא אחרי פרישה' : 'More personal driving and fully self-funded fuel after retirement',
        });
        addSuggestedIncrease({
            categoryId: 'health',
            patterns: ['בריאות', 'ביטוח', 'רופא', 'תרופות', 'health', 'insurance', 'doctor', 'medicine'],
            increasePercent: 20,
            minIncreaseAmount: 250,
            annualGrowthPercent: 2,
            note: isHe ? 'עלייה עם גיל וביטוחים/טיפולים מחוץ לסל' : 'Age-related increase in insurance and out-of-pocket care',
        });

        return { ...base, additions, increases };
    }, [retirementAdj, displayItems, isHe]);

    const effectiveRetirementAdj = useMemo(() => {
        if (!suggestedRetirementAdj || includeRetirementEntertainment) return suggestedRetirementAdj;
        return {
            ...suggestedRetirementAdj,
            mutedCategoryIds: ['entertainment'],
            mutedAdditions: (suggestedRetirementAdj.additions || []).filter(a => a.categoryId === 'entertainment'),
            mutedIncreases: (suggestedRetirementAdj.increases || []).filter(inc => inc.categoryId === 'entertainment'),
            additions: (suggestedRetirementAdj.additions || []).filter(a => a.categoryId !== 'entertainment'),
            increases: (suggestedRetirementAdj.increases || []).filter(inc => inc.categoryId !== 'entertainment'),
        };
    }, [suggestedRetirementAdj, includeRetirementEntertainment]);

    const showRetirementMode = suggestedRetirementAdj
        ? (retirementModeByYear[selectedYear] ?? defaultShowRetirementMode)
        : false;
    const yearsSinceRetirement = Math.max(0, selectedYear - defaultRetirementModeStartYear);
    const categoryLabelById = useMemo(
        () => Object.fromEntries(CATEGORIES.map(cat => [cat.id, isHe ? cat.labelHe : cat.labelEn])),
        [isHe]
    );
    const retirementExpenseSummary = useMemo(() => {
        if (!showRetirementMode || !effectiveRetirementAdj) return [];

        const additions = (effectiveRetirementAdj.additions || []).map(addition => ({
            type: 'addition',
            categoryId: addition.categoryId || 'other',
            categoryLabel: categoryLabelById[addition.categoryId] || addition.categoryId || (isHe ? 'אחר' : 'Other'),
            label: addition.label || (isHe ? 'תוספת פרישה' : 'Retirement addition'),
            note: addition.note || '',
            amount: retirementAdditionMonthly(addition, yearsSinceRetirement),
        }));

        const increases = (effectiveRetirementAdj.increases || []).map(increase => {
            const matchedItems = displayItems.filter(item => item.enabled !== false && matchIncrease(item.label, increase.itemLabel));
            const matchedLabels = matchedItems.map(item => item.label).filter(Boolean);
            return {
                type: 'increase',
                categoryId: increase.categoryId || 'other',
                categoryLabel: categoryLabelById[increase.categoryId] || increase.categoryId || (isHe ? 'אחר' : 'Other'),
                label: increase.itemLabel || matchedLabels[0] || (isHe ? 'גידול בסעיף קיים' : 'Existing item increase'),
                note: increase.note || '',
                amount: retirementIncreaseMonthly(increase, matchedItems, yearsSinceRetirement),
                matchedLabels,
                increasePercent: increase.increasePercent,
            };
        });

        return [...additions, ...increases]
            .filter(item => item.amount > 0)
            .sort((a, b) => b.amount - a.amount);
    }, [showRetirementMode, effectiveRetirementAdj, displayItems, yearsSinceRetirement, categoryLabelById, isHe]);
    const retirementDeltaTotal = useMemo(
        () => retirementExpenseSummary.reduce((sum, item) => sum + item.amount, 0),
        [retirementExpenseSummary]
    );

    // Monthly budget for every calendar year of the retirement period, exactly as this screen
    // shows each year (per-year amounts, items that start/end, loans, retirement adjustments),
    // and its month-weighted average. This is the planned spending used by "adopt as target",
    // the summary screen and the AI.
    const retirementBudgetPlan = useMemo(() => {
        const monthsByYear = getRetirementMonthsByYear(inputs);
        if (monthsByYear.size === 0) return null;
        const totals = {};
        let weighted = 0;
        let months = 0;
        for (const [year, yearMonths] of monthsByYear) {
            const resolved = getResolvedItemsForYear(year).filter(i => i.enabled !== false);
            let total = resolved.reduce((s, i) => s + toMonthly(i), 0);
            const showRet = suggestedRetirementAdj
                ? (retirementModeByYear[year] ?? (year >= defaultRetirementModeStartYear && year <= retirementEndYear))
                : false;
            if (showRet && effectiveRetirementAdj) {
                const yearsSince = Math.max(0, year - defaultRetirementModeStartYear);
                for (const a of effectiveRetirementAdj.additions || []) {
                    total += Math.max(0, retirementAdditionMonthly(a, yearsSince));
                }
                for (const inc of effectiveRetirementAdj.increases || []) {
                    const matched = resolved.filter(item => matchIncrease(item.label, inc.itemLabel));
                    total += Math.max(0, retirementIncreaseMonthly(inc, matched, yearsSince));
                }
            }
            totals[year] = Math.round(total);
            weighted += total * yearMonths;
            months += yearMonths;
        }
        const values = Object.values(totals);
        const years = Object.keys(totals).map(Number);
        return {
            totals,
            avg: Math.round(months > 0 ? weighted / months : 0),
            min: Math.min(...values),
            max: Math.max(...values),
            yearsCount: values.length,
            startYear: Math.min(...years),
            endYear: Math.max(...years),
        };
    }, [inputs, getResolvedItemsForYear, suggestedRetirementAdj, effectiveRetirementAdj, retirementModeByYear, defaultRetirementModeStartYear, retirementEndYear]);
    retirementYearTotalsRef.current = retirementBudgetPlan?.totals;

    // Does the inflation in the parameters push retirement spending above the target (the withdrawal, fixed)?
    // Same calculation as the summary's "budget vs target by year" card.
    const inflationCheck = useMemo(() => {
        if (!inflationAvailable || !retirementBudgetPlan) return null;
        const data = { items, yearAmounts, retirementYearTotals: retirementBudgetPlan.totals };
        const effInputs = applyResolvedWithdrawalTarget(inputs, results?.goalSeekBaseWithdrawal);
        const atRate = summarizeBudgetData(data, effInputs, undefined, undefined, { inflationRate });
        if (!atRate.hasData) return null;
        const firstDeficit = atRate.yearlyComparison.find(r => r.diff < 0);
        return {
            deficitYears: atRate.deficitYearsCount,
            firstDeficitYear: firstDeficit?.year ?? null,
            breakEven: budgetBreakEvenInflation(data, effInputs),
        };
    }, [inflationAvailable, retirementBudgetPlan, items, yearAmounts, inputs, results?.goalSeekBaseWithdrawal, inflationRate]);
    // Overall (all retirement years) — shown in the tooltip; the colour follows the selected year only
    const inflationCheckOverall = (() => {
        if (!inflationCheck) return null;
        const be = inflationCheck.breakEven;
        const beRate = be?.firstYearRate > 0 ? `${(Math.ceil(be.firstYearRate * 1000 - 1e-9) / 10).toFixed(1)}%` : null;
        if (inflationCheck.deficitYears > 0) {
            return isHe
                ? `בכל שנות הפרישה: חריגה ב-${inflationCheck.deficitYears} שנים (החל מ-${inflationCheck.firstDeficitYear})`
                : `Over all retirement years: above the target in ${inflationCheck.deficitYears} years (from ${inflationCheck.firstDeficitYear})`;
        }
        return isHe
            ? `בכל שנות הפרישה: אין חריגה${beRate ? `. חריגה תתחיל מ-${beRate} לשנה (ב-${be.firstYear})` : ''}`
            : `Over all retirement years: within the target${beRate ? `. It exceeds it from ${beRate} yearly (in ${be.firstYear})` : ''}`;
    })();

    const startRetirementAdjEdit = useCallback(() => {
        const adj = suggestedRetirementAdj || { additions: [], increases: [] };
        setRetirementAdjDraft(JSON.stringify(adj, null, 2));
        setRetirementAdjDraftError(null);
        setEditingRetirementAdj(true);
    }, [suggestedRetirementAdj]);

    const draftRetirementAdj = useMemo(() => {
        if (!editingRetirementAdj) return null;
        try {
            const parsed = JSON.parse(retirementAdjDraft || '{}');
            return {
                additions: Array.isArray(parsed.additions) ? parsed.additions : [],
                increases: Array.isArray(parsed.increases) ? parsed.increases : [],
            };
        } catch {
            return null;
        }
    }, [editingRetirementAdj, retirementAdjDraft]);

    const updateRetirementAdjDraft = useCallback((section, idx, field, value) => {
        setRetirementAdjDraft(prev => {
            const parsed = JSON.parse(prev || '{}');
            const list = Array.isArray(parsed[section]) ? [...parsed[section]] : [];
            list[idx] = { ...list[idx], [field]: value };
            return JSON.stringify({ ...parsed, [section]: list }, null, 2);
        });
        setRetirementAdjDraftError(null);
    }, []);

    const searchResults = useMemo(() => {
        const q = searchQuery.trim().toLowerCase();
        if (!q) return null;
        return displayItems.filter(item => {
            const hay = [
                item.label,
                ...(item.tracks || []).map(tr => tr.label),
            ].filter(Boolean).join(' ').toLowerCase();
            return hay.includes(q);
        });
    }, [searchQuery, displayItems]);

    useEffect(() => {
        pauseStateFingerprintRef.current = null;
        retirementModeFingerprintRef.current = null;
    }, [uid]);

    // Load from Firestore on mount
    useEffect(() => {
        if (!uid) return;
        let cancelled = false;
        getBudgetItems(uid).then(saved => {
            if (cancelled) return;
            let loadedItems = null;
            let loadedHouseholdSize = 2;
            let loadedYearAmounts = null;
            let loadedRetirementModeByYear = null;
            if (saved) {
                if (Array.isArray(saved)) { loadedItems = saved; } // legacy format
                else {
                    if (Array.isArray(saved.items)) loadedItems = saved.items;
                    if (saved.householdSize) loadedHouseholdSize = saved.householdSize;
                    if (saved.yearAmounts && typeof saved.yearAmounts === 'object') loadedYearAmounts = saved.yearAmounts;
                    if (saved.retirementModeByYear && typeof saved.retirementModeByYear === 'object') loadedRetirementModeByYear = saved.retirementModeByYear;
                }
            }
            if (loadedItems) {
                let normalizedLoadedItems = loadedItems.map(normalizeBudgetItem);
                const slots = Array.isArray(saved?.backupSlots) ? saved.backupSlots : [];

                // Inject any DEFAULT_ITEMS missing from saved data (e.g. newly added defaults).
                // Each missing item is inserted after the last existing item of the same category.
                const loadedIds = new Set(normalizedLoadedItems.map(i => i.id));
                const missingDefaults = DEFAULT_ITEMS
                    .filter(d => !loadedIds.has(d.id))
                    .map(normalizeBudgetItem);
                if (missingDefaults.length > 0) {
                    const merged = [...normalizedLoadedItems];
                    missingDefaults.forEach(missing => {
                        let insertAt = merged.length;
                        for (let i = merged.length - 1; i >= 0; i--) {
                            if (merged[i].categoryId === missing.categoryId) { insertAt = i + 1; break; }
                        }
                        merged.splice(insertAt, 0, missing);
                    });
                    normalizedLoadedItems = merged;
                    setBudgetItems(uid, normalizedLoadedItems, loadedHouseholdSize, slots)
                        .catch(err => console.error('[Budget defaults injection]', err));
                } else if (JSON.stringify(normalizedLoadedItems) !== JSON.stringify(loadedItems)) {
                    setBudgetItems(uid, normalizedLoadedItems, loadedHouseholdSize, slots)
                        .catch(err => console.error('[Budget status migration]', err));
                }

                setItems(normalizedLoadedItems);
                setHouseholdSize(loadedHouseholdSize);
                if (loadedYearAmounts) {
                    setYearAmounts(loadedYearAmounts);
                    yearAmountsRef.current = loadedYearAmounts;
                }
                if (loadedRetirementModeByYear) {
                    setRetirementModeByYear(loadedRetirementModeByYear);
                    retirementModeByYearRef.current = loadedRetirementModeByYear;
                }
                confirmedRef.current = { items: normalizedLoadedItems, householdSize: loadedHouseholdSize, savedAt: Date.now() };
                backupSlotsRef.current = slots;
                setBackups(slots);
            }
            saveAllowedRef.current = true;
            setLoaded(true);
        }).catch(err => {
            if (cancelled) return;
            console.error('[Budget load error]', err);
            // Do NOT allow saves if load failed — prevents overwriting Firestore with DEFAULT_ITEMS
            setLoaded(true);
        });
        return () => { cancelled = true; };
    }, [uid]);

    // Load AI insight from its own dedicated Firestore document — completely isolated from budget items
    useEffect(() => {
        if (!uid) return;
        aiStaleInitRef.current = false; // reset so the stale effect skips the first post-load fire
        getBudgetAiInsight(uid).then(saved => {
            if (saved?.insight) {
                aiInsightRef.current = saved.insight;
                setAiSuggestedInsight(saved.insight);
                setAiInsight(saved.insight);
                setAiInsightStale(false);
            }
        }).catch(err => console.error('[Budget AI insight load error]', err));
    }, [uid]);

    // Persist pause/unpause state immediately so it survives quick logout/login cycles.
    useEffect(() => {
        if (!uid || !loaded || !saveAllowedRef.current) return;
        if (pauseStateFingerprintRef.current === null) {
            pauseStateFingerprintRef.current = pauseStateFingerprint;
            return;
        }
        if (pauseStateFingerprintRef.current === pauseStateFingerprint) return;

        pauseStateFingerprintRef.current = pauseStateFingerprint;
        clearTimeout(saveTimerRef.current);
        persistBudgetSnapshot(false);
    }, [uid, loaded, pauseStateFingerprint, persistBudgetSnapshot]);

    // Persist per-year retirement view settings without creating budget backups.
    useEffect(() => {
        if (!uid || !loaded || !saveAllowedRef.current) return;
        const fingerprint = JSON.stringify(retirementModeByYear);
        if (retirementModeFingerprintRef.current === null) {
            retirementModeFingerprintRef.current = fingerprint;
            return;
        }
        if (retirementModeFingerprintRef.current === fingerprint) return;

        retirementModeFingerprintRef.current = fingerprint;
        clearTimeout(saveTimerRef.current);
        persistBudgetSnapshot(false);
    }, [uid, loaded, retirementModeByYear, persistBudgetSnapshot]);

    // Save the per-year retirement totals when they change (e.g. new retirement adjustments,
    // changed retirement ages) so the summary and AI see the same numbers as this screen.
    // Also runs once after load so budgets saved before this field existed get it.
    useEffect(() => {
        if (!uid || !loaded || !saveAllowedRef.current) return;
        const fingerprint = JSON.stringify(retirementBudgetPlan?.totals ?? null);
        if (retirementTotalsFingerprintRef.current === fingerprint) return;
        const timer = setTimeout(() => {
            retirementTotalsFingerprintRef.current = fingerprint;
            persistBudgetSnapshot(false);
        }, 1500);
        return () => clearTimeout(timer);
    }, [uid, loaded, retirementBudgetPlan, persistBudgetSnapshot]);

    // Debounced save to Firestore whenever items or yearAmounts change (after initial load)
    useEffect(() => {
        if (!uid || !loaded || !saveAllowedRef.current) return;
        clearTimeout(saveTimerRef.current);
        saveTimerRef.current = setTimeout(() => {
            persistBudgetSnapshot(true);
        }, SAVE_DEBOUNCE_MS);
        return () => clearTimeout(saveTimerRef.current);
    }, [uid, items, householdSize, yearAmounts, loaded, persistBudgetSnapshot]);

    // Mark AI insight as stale when items, householdSize, or the calculator profile changes after initial load
    useEffect(() => {
        if (!loaded) return;
        if (!aiStaleInitRef.current) { aiStaleInitRef.current = true; return; } // skip the load-triggered fire
        if (aiInsightRef.current) setAiInsightStale(true);
    }, [items, householdSize, results, loaded]);

    // Keep sessionStorage in sync so AI chat and AI insights can read the budget
    useEffect(() => {
        if (!loaded) return;
        try {
            const monthlyBase = displayItems.filter(i => i.enabled !== false).reduce((s, i) => s + toMonthly(i), 0);
            const retDelta = retirementDeltaTotal;
            const monthly = monthlyBase + retDelta;
            const incomeBaseTarget = Math.round(results?.initialNetWithdrawal ?? parseFloat(inputs.monthlyNetIncomeDesired) ?? 0);
            const incomeYearOverride = parseFloat(inputs.yearlyIncomeOverrides?.[selectedYear]);
            const incomeTarget = (!isNaN(incomeYearOverride) && incomeYearOverride > 0) ? Math.round(incomeYearOverride) : incomeBaseTarget;
            const perPerson = householdSize > 0 ? Math.round(monthly / householdSize) : 0;

            const SCALABLE_CATS = new Set(['food', 'health', 'personal', 'family', 'entertainment']);
            const categories = CATEGORIES.map(cat => {
                const catItems = displayItems.filter(i => i.categoryId === cat.id && i.enabled !== false && toMonthly(i) > 0);
                const catTotal = Math.round(catItems.reduce((s, i) => s + toMonthly(i), 0));
                return {
                    labelHe: cat.labelHe,
                    labelEn: cat.labelEn,
                    total: catTotal,
                    perPerson: householdSize > 0 ? Math.round(catTotal / householdSize) : null,
                    scalesWithPeople: SCALABLE_CATS.has(cat.id),
                    empty: catItems.length === 0,
                    items: catItems.map(i => ({
                        label: i.label,
                        amount: Math.round(toMonthly(i)),
                        ...(i.type === 'maintenance-calc' && i.calcInputs ? { note: 'חושב ממחשבון תחזוקה', calcInputs: i.calcInputs } : {}),
                    })),
                };
            });

            const loanTracks = displayItems.filter(i => i.type === 'loan' && i.enabled !== false)
                .flatMap(i => (i.tracks || []).filter(tr => tr.endDate && tr.amount > 0).map(tr => {
                    const [y, m] = tr.endDate.split('-').map(Number);
                    const ml = y * 12 + (m - 1) - getNowYM();
                    return { loan: i.label, track: tr.label, amount: tr.amount, endDate: tr.endDate, monthsLeft: ml, active: ml >= 0 };
                }));

            const projectedMonthly = displayItems.filter(i => i.enabled !== false).reduce((s, i) => s + toProjectedMonthly(i, projFactor, projYears), 0)
                + (showRetirementMode ? retDelta * projFactor : 0);

            sessionStorage.setItem('rc-budget-summary', JSON.stringify({
                totalMonthly: Math.round(monthly),
                totalAnnual: Math.round(monthly * 12),
                incomeTarget,
                gap: Math.round(incomeTarget - monthly),
                householdSize,
                perPerson,
                selectedYear,
                categories,
                retirementExpenses: retirementExpenseSummary.length ? retirementExpenseSummary.map(item => ({
                    type: item.type,
                    categoryId: item.categoryId,
                    categoryLabel: item.categoryLabel,
                    label: item.label,
                    amount: Math.round(item.amount),
                    note: item.note || undefined,
                    matchedLabels: item.matchedLabels?.length ? item.matchedLabels : undefined,
                    increasePercent: item.increasePercent || undefined,
                })) : undefined,
                loanTracks: loanTracks.length ? loanTracks : undefined,
                retirementAverage: retirementBudgetPlan?.avg > 0 ? {
                    avgMonthly: retirementBudgetPlan.avg,
                    minMonthly: retirementBudgetPlan.min,
                    maxMonthly: retirementBudgetPlan.max,
                    startYear: retirementBudgetPlan.startYear,
                    endYear: retirementBudgetPlan.endYear,
                    yearsCount: retirementBudgetPlan.yearsCount,
                } : undefined,
                inflation: showInflation ? {
                    rate: inflationRate,
                    years: projYears,
                    projectedMonthly: Math.round(projectedMonthly),
                    projectedAnnual: Math.round(projectedMonthly * 12),
                } : undefined,
            }));
            window.dispatchEvent(new Event('rc-budget-updated'));
        } catch {}
    }, [displayItems, loaded, inputs.monthlyNetIncomeDesired, inputs.yearlyIncomeOverrides, results, householdSize, showInflation, inflationRate, projFactor, projYears, showRetirementMode, retirementDeltaTotal, retirementExpenseSummary, selectedYear, retirementBudgetPlan]);

    // Keep budget reminders in sync immediately from local state (before DB debounce/save).
    useEffect(() => {
        if (!loaded) return;
        const budgetReminders = items
            .filter(i => i?.enabled !== false && i?.reminder?.date)
            .map(i => ({
                id: String(i.id),
                label: i.label || i.title || i.id,
                reminder: { date: i.reminder.date, text: i.reminder.text || '' }
            }));
        syncComponentReminders('budget', budgetReminders, true);
    }, [items, loaded]);

    // totalMonthly must be declared before any callbacks that reference it
    const totalMonthlyBase = useMemo(
        () => displayItems.filter(i => i.enabled !== false).reduce((s, i) => s + toMonthly(i), 0),
        [displayItems]
    );
    const totalMonthly = showRetirementMode ? totalMonthlyBase + retirementDeltaTotal : totalMonthlyBase;
    const directVariableMonthly = useMemo(
        () => displayItems.filter(i => i.enabled !== false && !effectiveIsFixed(i)).reduce((s, i) => s + toMonthly(i), 0),
        [displayItems]
    );
    const directSpare = Math.max(0, (target || 0) - totalMonthly);
    const handleAddTripToRetirementPlan = useCallback((trip, tripTotal, targetYear) => {
        if (!setInputs || !trip || !(tripTotal > 0)) return;
        const now = new Date();
        const eventYear = Number.isFinite(targetYear) && targetYear >= now.getFullYear()
            ? targetYear
            : now.getFullYear();
        const eventMonth = eventYear === now.getFullYear() ? (now.getMonth() + 1) : 6;
        const newEvent = {
            id: `trip_${Date.now()}`,
            type: EVENT_TYPES.ONE_TIME_EXPENSE,
            description: trip.title || (isHe ? 'חופשה מתוכננת' : 'Planned trip'),
            amount: Math.round(tripTotal),
            startDate: { year: eventYear, month: eventMonth },
            enabled: true,
        };
        setInputs(prev => ({
            ...prev,
            lifeEvents: [...(prev.lifeEvents || []), newEvent],
        }));
    }, [setInputs, isHe]);
    const fullMonthly = useMemo(
        () => displayItems.reduce((s, i) => s + toMonthly(i), 0),
        [displayItems]
    );
    const pausedMonthly = fullMonthly - totalMonthly;
    const totalProjectedMonthly = useMemo(
        () => displayItems.filter(i => i.enabled !== false).reduce((s, i) => s + toProjectedMonthly(i, projFactor, projYears), 0)
            + (showRetirementMode ? retirementDeltaTotal * projFactor : 0),
        [displayItems, projFactor, projYears, showRetirementMode, retirementDeltaTotal]
    );


    const visibleCategories = useMemo(() => {
        const allCategoryIds = CATEGORIES.map(c => c.id);
        const customCategoryIds = [...new Set(
            items.filter(i => !allCategoryIds.includes(i.categoryId)).map(i => i.categoryId)
        )];
        const all = [
            ...CATEGORIES,
            ...customCategoryIds.map(id => ({ id, icon: '📋', labelHe: id, labelEn: id })),
        ];
        // Fully-disabled categories sink to the bottom; within each group sort by enabled monthly cost desc
        return all.sort((a, b) => {
            const catItemsA = displayItems.filter(i => i.categoryId === a.id);
            const catItemsB = displayItems.filter(i => i.categoryId === b.id);
            const allOffA = catItemsA.length > 0 && catItemsA.every(i => i.enabled === false);
            const allOffB = catItemsB.length > 0 && catItemsB.every(i => i.enabled === false);
            if (allOffA !== allOffB) return allOffA ? 1 : -1;
            const totalA = catItemsA.filter(i => i.enabled !== false).reduce((s, i) => s + toMonthly(i), 0);
            const totalB = catItemsB.filter(i => i.enabled !== false).reduce((s, i) => s + toMonthly(i), 0);
            return totalB - totalA;
        });
    }, [items, displayItems]);

    const applyStatusItemsWithImmediateSave = useCallback((nextItems) => {
        const normalizedNextItems = Array.isArray(nextItems) ? nextItems.map(normalizeBudgetItem) : [];
        setItems(normalizedNextItems);
        const {
            householdSize: nextHouseholdSize,
            yearAmounts: nextYearAmounts,
            retirementModeByYear: nextRetirementModeByYear,
        } = latestStateRef.current;
        latestStateRef.current = {
            items: normalizedNextItems,
            householdSize: nextHouseholdSize,
            yearAmounts: nextYearAmounts,
            retirementModeByYear: nextRetirementModeByYear,
        };

        if (!uid || !loaded || !saveAllowedRef.current) return;
        clearTimeout(saveTimerRef.current);
        setBudgetItems(uid, normalizedNextItems, nextHouseholdSize, undefined, nextYearAmounts || {}, nextRetirementModeByYear || {})
            .then(() => {
                confirmedRef.current = { items: normalizedNextItems, householdSize: nextHouseholdSize, savedAt: Date.now() };
            })
            .catch(err => console.error('[Budget status immediate save]', err));
    }, [uid, loaded]);

    const handleChangeItem = useCallback((updated) => {
        const isLoan = updated.type === 'loan';
        const hasAmountOrFreq = 'amount' in updated || 'frequency' in updated;
        const baseItem = latestStateRef.current.items.find(i => i.id === updated.id);

        if (!isLoan && hasAmountOrFreq && !baseItem?.isContinuous) {
            // Store amount/frequency as a per-year override
            const currentOverride = yearAmountsRef.current[selectedYear]?.[updated.id] || {};
            prepareHistoryCapture();
            setYearAmounts(prev => ({
                ...prev,
                [selectedYear]: {
                    ...(prev[selectedYear] || {}),
                    [updated.id]: {
                        amount: 'amount' in updated ? (updated.amount ?? 0) : (currentOverride.amount ?? baseItem?.amount ?? 0),
                        frequency: 'frequency' in updated ? (updated.frequency ?? 'monthly') : (currentOverride.frequency ?? baseItem?.frequency ?? 'monthly'),
                    }
                }
            }));
            // Update structural fields only (strip amount/frequency so items stays as template)
            const { amount: _a, frequency: _f, ...withoutAmounts } = updated;
            if (Object.keys(withoutAmounts).length > 1) { // more than just 'id'
                updateItems(prev => prev.map(i => i.id === updated.id ? mergeBudgetItemUpdate(i, withoutAmounts) : i));
            }
        } else {
            // Loan items or pure structural changes → update items directly
            prepareHistoryCapture();
            updateItems(prev => prev.map(i => i.id === updated.id ? mergeBudgetItemUpdate(i, updated) : i));
        }
    }, [updateItems, selectedYear, prepareHistoryCapture]);

    const handleToggleItemEnabled = useCallback((itemId, nextEnabled) => {
        const currentItems = Array.isArray(latestStateRef.current.items) ? latestStateRef.current.items : [];
        const nextItems = currentItems.map(i => String(i.id) === String(itemId) ? withReminderPausedState(i, nextEnabled) : i);
        applyStatusItemsWithImmediateSave(nextItems);
    }, [applyStatusItemsWithImmediateSave]);

    const handleDeleteItem = useCallback((id) => {
        pushHistoryNow();
        updateItems(prev => prev.filter(i => i.id !== id));
        setYearAmounts(prev => {
            const next = {};
            for (const [yr, amounts] of Object.entries(prev)) {
                const { [id]: _removed, ...rest } = amounts;
                next[yr] = rest;
            }
            return next;
        });
    }, [updateItems, pushHistoryNow]);

    const handleAddItem = useCallback((categoryId) => {
        pushHistoryNow();
        const newItem = { id: genId(), categoryId, label: t('budgetNewItem'), amount: 0, frequency: 'monthly', enabled: true };
        updateItems(prev => [...prev, newItem]);
    }, [updateItems, t, pushHistoryNow]);

    const handleAddLoanItem = useCallback((categoryId) => {
        pushHistoryNow();
        const firstTrack = { id: genId(), label: t('budgetTrack'), amount: 0, endDate: '', payoffBalance: 0 };
        const newItem = { id: genId(), categoryId, label: t('budgetAddLoan'), type: 'loan', tracks: [firstTrack], enabled: true };
        updateItems(prev => [...prev, newItem]);
        setOpenCategoryId(categoryId);
    }, [updateItems, t, pushHistoryNow]);

    const handleAddMaintenanceItem = useCallback((categoryId) => {
        pushHistoryNow();
        const newItem = { id: genId(), categoryId, label: isHe ? 'תחזוקת דירה' : 'Home Maintenance', type: 'maintenance-calc', amount: 0, frequency: 'annual', enabled: true };
        updateItems(prev => [...prev, newItem]);
        setOpenCategoryId(categoryId);
    }, [updateItems, isHe, pushHistoryNow]);

    const handleRestore = useCallback((backup) => {
        setPendingConfirm({ type: 'restore', backup });
    }, []);

    const handleConfirmAction = useCallback(() => {
        if (!pendingConfirm) return;
        pushHistoryNow();
        if (pendingConfirm.type === 'restore') {
            const { backup } = pendingConfirm;
            if (Array.isArray(backup.items)) setItems(backup.items.map(normalizeBudgetItem));
            if (backup.householdSize) setHouseholdSize(backup.householdSize);
            setShowRestore(false);
        } else if (pendingConfirm.type === 'reset') {
            updateItems(DEFAULT_ITEMS);
            setAiInsight(null);
            aiInsightRef.current = null;
            setAiInsightStale(false);
            if (uid) setBudgetAiInsight(uid, null).catch(err => console.error('[Budget AI insight reset error]', err));
        }
        setPendingConfirm(null);
    }, [pendingConfirm, updateItems, uid, pushHistoryNow]);

    const handleAddCategory = useCallback(() => {
        const name = prompt(t('budgetCategoryName'));
        if (!name?.trim()) return;
        const catId = name.trim().toLowerCase().replace(/\s+/g, '-');
        const newItem = { id: genId(), categoryId: catId, label: t('budgetNewItem'), amount: 0, frequency: 'monthly', enabled: true };
        updateItems(prev => [...prev, newItem]);
    }, [updateItems, t]);

    // Adopt the budget's average over the retirement years (falls back to the shown year's total)
    const adoptableMonthly = retirementBudgetPlan?.avg > 0 ? retirementBudgetPlan.avg : totalMonthly;
    const handleAdoptAsTarget = useCallback(() => {
        setInputs(prev => ({ ...prev, monthlyNetIncomeDesired: Math.round(adoptableMonthly) }));
    }, [setInputs, adoptableMonthly]);

    const handleToggleCategory = useCallback((catId) => {
        setOpenCategoryId(prev => prev === catId ? null : catId);
    }, []);

    const itemsByCategory = useMemo(() => {
        const map = new Map();
        for (const item of displayItems) {
            let list = map.get(item.categoryId);
            if (!list) {
                list = [];
                map.set(item.categoryId, list);
            }
            list.push(item);
        }
        return map;
    }, [displayItems]);

    const handleToggleCategoryItems = useCallback((categoryId) => {
        const currentItems = Array.isArray(latestStateRef.current.items) ? latestStateRef.current.items : [];
            const catItems = currentItems.filter(i => i.categoryId === categoryId);
            const allEnabled = catItems.every(i => i.enabled !== false);
            // If all enabled → disable all; otherwise → enable all
            const nextItems = currentItems.map(i => i.categoryId === categoryId ? withReminderPausedState(i, !allEnabled) : i);
            applyStatusItemsWithImmediateSave(nextItems);
    }, [applyStatusItemsWithImmediateSave]);

    const handleReset = useCallback(() => {
        setPendingConfirm({ type: 'reset' });
    }, []);

    const handleAiInsight = useCallback(async () => {
        if (!aiProvider || !aiModel) return;

        setAiModalOpen(true);
        if (aiInsightRef.current && !aiInsightStaleRef.current) return; // cached and data unchanged — show as-is

        setAiLoading(true);
        setAiError(null);
        try {
            const cur = isHe ? '₪' : '$';
            // Categories whose total scales with number of people
            const SCALABLE_CATS = new Set(['food', 'health', 'personal', 'family', 'entertainment']);
            const catLabels = Object.fromEntries(CATEGORIES.map(c => [c.id, isHe ? c.labelHe : c.labelEn]));

            const emptyCatNames = [];
            const lines = CATEGORIES.map(cat => {
                const catItems = displayItems.filter(i => i.categoryId === cat.id && i.enabled !== false);
                const activeItems = catItems.filter(i => {
                    if (i.type === 'loan') return (i.tracks || []).some(tr => !tr.endDate || parseInt(tr.endDate.split('-')[0]) >= selectedYear);
                    return i.amount > 0;
                });
                if (!activeItems.length) {
                    emptyCatNames.push(catLabels[cat.id] || cat.id);
                    return null;
                }
                const catTotal = activeItems.reduce((s, i) => s + toMonthly(i), 0);
                const catPerPerson = householdSize > 0 ? Math.round(catTotal / householdSize) : 0;
                const scaleTag = SCALABLE_CATS.has(cat.id)
                    ? (isHe ? ` | ${cur}${catPerPerson}/נפש [משתנה לפי נפשות]` : ` | ${cur}${catPerPerson}/person [scales with people]`)
                    : (isHe ? ` [קבועה — לא תלויה בנפשות]` : ` [fixed — doesn't scale]`);
                const itemLines = activeItems.map(i => {
                    if (i.type === 'loan') {
                        const allTracks = (i.tracks || []);
                        const trackLines = allTracks.map(tr => {
                            const active = trackActive(tr);
                            const ml = tr.endDate ? (() => { const [y, m] = tr.endDate.split('-').map(Number); return y * 12 + (m - 1) - getNowYM(); })() : null;
                            const status = !tr.endDate ? (isHe ? 'ללא תאריך סיום' : 'no end date')
                                : active ? (isHe ? `נגמר בעוד ${ml} חודשים (${tr.endDate})` : `ends in ${ml}mo (${tr.endDate})`)
                                : (isHe ? `הסתיים (${tr.endDate})` : `expired (${tr.endDate})`);
                            return `    · ${tr.label}: ${cur}${tr.amount}/mo — ${status}`;
                        }).join('\n');
                        return `  - ${i.label} (loan) ${cur}${Math.round(toMonthly(i))}/mo:\n${trackLines}`;
                    }
                    const suffix = i.type === 'maintenance-calc' && i.calcInputs
                        ? (isHe ? ' [חושב ממחשבון תחזוקה]' : ' [from maintenance calculator]')
                        : '';
                    return `  - ${i.label}: ${cur}${Math.round(toMonthly(i))}/mo${suffix}`;
                }).join('\n');
                return `${catLabels[cat.id] || cat.id} (${cur}${Math.round(catTotal)}/mo${scaleTag}):\n${itemLines}`;
            }).filter(Boolean).join('\n');

            const missingSection = emptyCatNames.length
                ? (isHe
                    ? `\nקטגוריות ריקות (₪0 — ייתכן שחסרות הוצאות): ${emptyCatNames.join(', ')}`
                    : `\nEmpty categories (₪0 — possibly missing expenses): ${emptyCatNames.join(', ')}`)
                : '';

            // Build a summary of future savings from expiring loan tracks (from all years, not filtered)
            const futureSavings = items.filter(i => i.type === 'loan' && i.enabled !== false)
                .flatMap(i => (i.tracks || []).filter(tr => tr.endDate && trackActive(tr) && tr.amount > 0)
                    .map(tr => {
                        const [y, m] = tr.endDate.split('-').map(Number);
                        const ml = y * 12 + (m - 1) - getNowYM();
                        return isHe
                            ? `- "${tr.label}" של "${i.label}": ${cur}${tr.amount}/חודש יסתיים בעוד ${ml} חודשים (${tr.endDate})`
                            : `- "${tr.label}" of "${i.label}": ${cur}${tr.amount}/mo ends in ${ml} months (${tr.endDate})`;
                    })
                );

            const futureSavingsSection = futureSavings.length
                ? (isHe
                    ? `\nשינויים עתידיים בהוצאות (מסלולי הלוואה שייגמרו):\n${futureSavings.join('\n')}`
                    : `\nFuture expense reductions (loan tracks ending):\n${futureSavings.join('\n')}`)
                : '';
            const retirementExpenseSection = retirementExpenseSummary.length
                ? (isHe
                    ? `\nהוצאות שנוספו בגיל פרישה (כלולות בסה"כ):\n${retirementExpenseSummary.map(item => `- ${item.categoryLabel} · ${item.label}: ${cur}${Math.round(item.amount).toLocaleString()}/חודש`).join('\n')}`
                    : `\nRetirement expense additions (included in total):\n${retirementExpenseSummary.map(item => `- ${item.categoryLabel} · ${item.label}: ${cur}${Math.round(item.amount).toLocaleString()}/mo`).join('\n')}`)
                : '';

            const perPerson = householdSize > 0 ? Math.round(totalMonthly / householdSize) : 0;

            const retirementAge = parseFloat(inputs.retirementStartAge) || 67;
            const retirementEndAge = parseFloat(inputs.retirementEndAge) || 90;
            const currentAge    = parseFloat(inputs.currentAge) || 0;
            const isPreRetirement = currentAge < retirementAge;
            const NI_PENSION_AGE = 67;
            const isRetirementBeforeNI = retirementAge < NI_PENSION_AGE;

            const systemPrompt = isHe
                ? `אתה יועץ פיננסי בכיר המתמחה בתכנון פרישה בישראל. נתח את תקציב ההוצאות החודשי. המשתמש הזין ${householdSize} נפש/ות. הוצאה לנפש: ${cur}${perPerson.toLocaleString()}/חודש.

**מבנה התשובה הנדרש (עד 400 מילה):**

⚠️ התראות לפי נפשות:
עבור כל קטגוריה המסומנת [משתנה לפי נפשות] — בדוק אם הסכום לנפש הגיוני. ציין במפורש: גבוה מדי / נמוך מדי / סביר, עם הסבר קצר. עבור קטגוריות [קבועות] — בדוק אם הסכום הכולל הגיוני ללא תלות בנפשות.

➕ הוצאות חסרות:
סקור את הקטגוריות הריקות שצוינו. ציין אילו מהן כנראה חסרות הוצאות אמיתיות (לפי גיל פרישה ומשפחה ישראלית), ואת ההוצאה הצפויה הממוצעת. גם הצע הוצאות שאינן ברשימה כלל אך חשובות לגיל זה.
${isPreRetirement ? `
🔮 שינויים בהוצאות בפרישה:
התקציב הנוכחי הוא לפני גיל פרישה (${retirementAge}). המשתמש מתכוון להפסיק לעבוד בגיל ${retirementAge} ולחיות מחסכונות עד גיל ${retirementEndAge}.
${isRetirementBeforeNI ? `
⚠️ שים לב: גיל הפרישה (${retirementAge}) הוא לפני גיל הזכאות לפנסיה/ביטוח לאומי (67). לכן יש להבחין בין שתי תקופות:

תקופה א' — מגיל ${retirementAge} עד גיל 67 (לפני גמלאות):
המשתמש מוגדר כ"מי שאינו עובד שכיר ואינו עובד עצמאי". בתקופה זו משלמים דמי ביטוח לאומי ודמי ביטוח בריאות כ"מי שאינו עובד" — לפי שיעורים מינימליים על בסיס 25% מהשכר הממוצע במשק (כ-₪185–220/חודש נכון ל-2024, כולל ביטוח בריאות). אין "דמי בריאות לגמלאי" בתקופה זו. יש לציין את הסכום הנכון לתקופה זו בלבד.

תקופה ב' — מגיל 67 ואילך (גמלאי):
מגיל 67 חלים כללים שונים לביטוח לאומי — הזכאות לגמלת הזקנה מתחילה ודמי הביטוח הלאומי עשויים לרדת או להשתנות בהתאם להכנסה מפנסיה.
` : ''}
חלק לשני תתי-סעיפים:

א) הוצאות חדשות שיתווספו בתקופת הפרישה${isRetirementBeforeNI ? ` (גיל ${retirementAge}–67)` : ''}: ${isRetirementBeforeNI ? 'דמי ביטוח לאומי ובריאות כ"מי שאינו עובד" (לא דמי בריאות לגמלאי),' : 'ביטוח לאומי (דמי בריאות לגמלאי),'} שינוי בביטוח רפואי פרטי (בפרט אובדן הטבות מעסיק/פוליסה קבוצתית והתייקרות גיל), תרופות וטיפולים רפואיים נוספים, פנאי ותחביבים, נסיעות גדולות יותר, עזרה בבית, ועוד — עם סכום חודשי משוער.

ב) הוצאות קיימות שיגדלו: בפרישה נמצאים הרבה יותר זמן בבית ואינך נמצא בעבודה רוב היום. כמו כן, אתה מממן הכל בעצמך ללא השתתפות מעסיק. לכן, נתח מה צפוי לגדול:
- חשמל, מים וגז (מיזוג אוויר לאורך כל היום, שימוש מוגבר במכשירים ותאורה).
- מזון, סופר ואירוח (יותר ארוחות וקפה בבית, אירוח משפחה/נכדים במקום ארוחות מסובסדות בעבודה).
- תקשורת, טלוויזיה ואינטרנט (צריכת מדינה, טלוויזיה וסטרימינג מוגברת בבית).
- תחזוקת בית ובלאי (עקב שהייה ממושכת בבית ושימוש מוגבר במתקנים).
- תחבורה, דלק וטלפון נייד (במידה והיו מסובסדים או ממומנים על ידי המעסיק בעבר וכעת הם במימון מלא שלך).
ציין את אחוז הגידול הצפוי לכל סעיף ואת התוספת החודשית המשוערת. הסכומים חייבים להיות ריאליים במחירי היום, לפני אינפלציה כללית. אם סעיף צפוי לגדול בכל שנה מעבר לאינפלציה (למשל בריאות/ביטוחים עם גיל), הוסף annualGrowthPercent. אם הגידול הוא רק קפיצה חד-פעמית בפרישה, השאר annualGrowthPercent כ-0 או אל תכלול אותו. אל תכפיל: אם נתת increaseAmount, הוא התוספת החודשית; increasePercent הוא הסבר. אם אין לך סכום מדויק, אפשר לתת increasePercent בלבד והמערכת תחשב אותו מתוך הסעיף הקיים.

בסוף תשובתך (אחרי הסיכום) הוסף בלוק JSON בפורמט המדויק הזה ואל תשנה את המבנה. categoryId חייב להיות אחד מ: housing, food, health, transport, entertainment, personal, family, misc. itemLabel חייב להיות זהה לשם הפריט בתקציב שהוזן. ${isRetirementBeforeNI ? 'השתמש בסכום המתאים לתקופה לפני גיל 67 (דמי ביטוח לאומי כ"מי שאינו עובד"), לא לגמלאי.' : ''}

---RETIREMENT_JSON_START---
{"additions":[{"categoryId":"health","label":"ביטוח לאומי ובריאות (לא עובד)","monthlyAmount":210,"annualGrowthPercent":0,"note":"דמי ביטוח לאומי ובריאות כמי שאינו עובד, לפני גיל 67"}],"increases":[{"categoryId":"food","itemLabel":"קניות וסופר","increaseAmount":500,"increasePercent":20,"annualGrowthPercent":0,"note":"יותר ארוחות בבית"},{"categoryId":"health","itemLabel":"ביטוח בריאות משלים","increasePercent":15,"annualGrowthPercent":2,"note":"התייקרות גיל מעבר לאינפלציה"}]}
---RETIREMENT_JSON_END---` : ''}

📊 סיכום:
פער מהיעד ומה אפשר לייעל.`
                : `You are a senior financial advisor specializing in retirement planning. The user has ${householdSize} person${householdSize !== 1 ? 's' : ''} in the household. Per-person spending: ${cur}${perPerson.toLocaleString()}/mo.

**Required response structure (under 400 words):**

⚠️ Per-person anomalies:
For each category tagged [scales with people] — check if the per-person amount is reasonable. State explicitly: too high / too low / reasonable, with a brief reason. For [fixed] categories — check if the total amount makes sense regardless of household size.

➕ Missing expenses:
Review the empty categories listed. State which ones likely have real expenses missing (for a retired household), with expected typical amounts. Also suggest important expenses not in the list at all for this life stage.
${isPreRetirement ? `
🔮 Retirement budget changes:
This budget is pre-retirement (retirement age: ${retirementAge}). The user plans to stop working at age ${retirementAge} and live off savings until age ${retirementEndAge}.
${isRetirementBeforeNI ? `
⚠️ Important: retirement age (${retirementAge}) is before the NI pension eligibility age (67). Distinguish between two periods:

Period 1 — age ${retirementAge} to 67 (pre-pension):
The user is classified as a "non-employed, non-self-employed person". They pay National Insurance and health insurance as a "non-worker" at minimum rates based on 25% of the average wage (approx. ₪185–220/month in 2024, inclusive of health insurance). Do NOT suggest "pensioner health contributions" for this period. Use the correct non-worker rate.

Period 2 — age 67+ (pensioner):
From age 67, different NI rules apply — pension-age entitlements begin and NI contributions may decrease or change based on pension income.
` : ''}
Split into two sub-sections:

a) New expenses added during retirement${isRetirementBeforeNI ? ` (age ${retirementAge}–67)` : ''}: ${isRetirementBeforeNI ? 'NI and health insurance as a non-worker (NOT pensioner rates),' : 'national insurance (pensioner health contributions),'} changes in private medical insurance (especially losing employer group rates and aging premiums), additional medications and treatments, leisure/hobbies, more travel, home help, etc. — with estimated monthly amounts.

b) Existing expenses that will increase: being home all day instead of working, and funding everything out-of-pocket without employer subsidies/workplace perks, means certain costs rise. Analyze the existing categories and flag which ones will grow:
- Utilities: electricity, water, gas (increased air conditioning/heating, lighting, and appliance usage throughout the day).
- Food & groceries: more meals, coffee, and hosting at home instead of subsidized workplace dining or corporate catering.
- Communication, TV & internet: increased media/streaming consumption at home.
- Home maintenance & wear-and-tear (due to much higher utilization of the home).
- Transportation & mobile: if previously subsidized or provided by an employer (like a company car/phone) and now self-funded.
Estimate the percentage increase and additional monthly cost for each. Amounts must be real, in today's prices, before general inflation. If a line is expected to grow every year beyond inflation (for example health/insurance with age), add annualGrowthPercent. If the change is only a one-time retirement step-up, set annualGrowthPercent to 0 or omit it. Do not double count: if increaseAmount is present, it is the monthly addition; increasePercent is explanatory. If the amount is uncertain, you may provide only increasePercent and the app will calculate it from the existing item.

At the end of your response (after the summary) include a JSON block in exactly this format. categoryId must be one of: housing, food, health, transport, entertainment, personal, family, misc. itemLabel must match the budget item name exactly as entered. ${isRetirementBeforeNI ? 'Use the amount applicable to a non-worker before age 67, not the pensioner rate.' : ''}

---RETIREMENT_JSON_START---
{"additions":[{"categoryId":"health","label":"NI & Health (non-worker)","monthlyAmount":210,"annualGrowthPercent":0,"note":"NI and health insurance as non-worker, before age 67"}],"increases":[{"categoryId":"food","itemLabel":"קניות וסופר","increaseAmount":500,"increasePercent":20,"annualGrowthPercent":0,"note":"more meals at home"},{"categoryId":"health","itemLabel":"ביטוח בריאות משלים","increasePercent":15,"annualGrowthPercent":2,"note":"age-related increase beyond inflation"}]}
---RETIREMENT_JSON_END---` : ''}

📊 Summary:
Gap vs target and what can be optimized.`;

            const householdLine = isHe
                ? `נפשות בבית: ${householdSize} | הוצאה לנפש: ${cur}${perPerson.toLocaleString()}/חודש`
                : `Household: ${householdSize} person${householdSize !== 1 ? 's' : ''} | Per-person: ${cur}${perPerson.toLocaleString()}/mo`;
            const ageContext = currentAge > 0
                ? (isHe
                    ? `\nגיל נוכחי: ${currentAge} | גיל פרישה: ${retirementAge} | גיל סיום תכנון: ${retirementEndAge}${isRetirementBeforeNI ? ` | גיל ביטוח לאומי/פנסיה: 67 (${Math.round(NI_PENSION_AGE - retirementAge)} שנים לאחר הפרישה)` : ''}${isPreRetirement ? ` | שנים לפרישה: ${Math.round(retirementAge - currentAge)}` : ' | כבר בפרישה'}`
                    : `\nCurrent age: ${currentAge} | Retirement age: ${retirementAge} | Planning end age: ${retirementEndAge}${isRetirementBeforeNI ? ` | NI/pension age: 67 (${Math.round(NI_PENSION_AGE - retirementAge)} years after retirement)` : ''}${isPreRetirement ? ` | Years to retirement: ${Math.round(retirementAge - currentAge)}` : ' | Already retired'}`)
                : '';

            // Retirement portfolio context from calculator results
            const balAtRet  = results?.balanceAtRetirement ?? null;
            const balAtEnd  = results?.balanceAtEnd ?? null;
            const netWd     = results?.initialNetWithdrawal ?? null;
            const reqCap    = results?.requiredCapitalAtRetirement ?? null;
            const surplusAmt = results?.surplus ?? null;
            const ranOut    = results?.ranOutAtAge ?? null;
            const wdRate    = (balAtRet && netWd) ? (netWd * 12) / balAtRet : null;

            const retAvgLine = retirementBudgetPlan?.avg > 0
                ? (isHe
                    ? `\nממוצע הוצאות חודשי לתקופת הפרישה (${retirementBudgetPlan.startYear}–${retirementBudgetPlan.endYear}, מחושב שנה-שנה כולל שינויים עם הגיל): ${cur}${retirementBudgetPlan.avg.toLocaleString()} (טווח ${cur}${retirementBudgetPlan.min.toLocaleString()}–${cur}${retirementBudgetPlan.max.toLocaleString()})`
                    : `\nRetirement-period average monthly spending (${retirementBudgetPlan.startYear}–${retirementBudgetPlan.endYear}, computed year by year incl. age-related changes): ${cur}${retirementBudgetPlan.avg.toLocaleString()} (range ${cur}${retirementBudgetPlan.min.toLocaleString()}–${cur}${retirementBudgetPlan.max.toLocaleString()})`)
                : '';
            const calcContext = isHe
                ? (() => {
                    const lines2 = [];
                    if (balAtRet != null) lines2.push(`יתרה צבורה בגיל פרישה: ${cur}${Math.round(balAtRet).toLocaleString()}`);
                    if (reqCap  != null) lines2.push(`הון נדרש לפרישה: ${cur}${Math.round(reqCap).toLocaleString()}`);
                    if (surplusAmt != null) lines2.push(`עודף / גירעון: ${surplusAmt >= 0 ? '+' : ''}${cur}${Math.round(surplusAmt).toLocaleString()}`);
                    if (wdRate   != null) lines2.push(`אחוז משיכה מהתיק: ${(wdRate * 100).toFixed(1)}% לשנה`);
                    if (balAtEnd != null) lines2.push(`יתרה בסוף תקופת הפרישה: ${cur}${Math.round(balAtEnd).toLocaleString()}`);
                    if (ranOut   != null) lines2.push(`⚠️ הכסף נגמר בגיל: ${ranOut.toFixed(1)}`);
                    return lines2.length ? `\nנתוני חישוב פרישה:\n${lines2.join('\n')}` : '';
                })()
                : (() => {
                    const lines2 = [];
                    if (balAtRet != null) lines2.push(`Portfolio at retirement: ${cur}${Math.round(balAtRet).toLocaleString()}`);
                    if (reqCap  != null) lines2.push(`Required capital: ${cur}${Math.round(reqCap).toLocaleString()}`);
                    if (surplusAmt != null) lines2.push(`Surplus / deficit: ${surplusAmt >= 0 ? '+' : ''}${cur}${Math.round(surplusAmt).toLocaleString()}`);
                    if (wdRate   != null) lines2.push(`Withdrawal rate: ${(wdRate * 100).toFixed(1)}%/yr`);
                    if (balAtEnd != null) lines2.push(`Balance at end of retirement: ${cur}${Math.round(balAtEnd).toLocaleString()}`);
                    if (ranOut   != null) lines2.push(`⚠️ Funds run out at age: ${ranOut.toFixed(1)}`);
                    return lines2.length ? `\nRetirement calculation data:\n${lines2.join('\n')}` : '';
                })();

            const userMsg = isHe
                ? `${householdLine}${ageContext}${calcContext}\nיעד הכנסה חודשית: ${cur}${Math.round(target)}\nסה"כ הוצאות: ${cur}${Math.round(totalMonthly)}\nפער: ${cur}${Math.round(target - totalMonthly)}${retAvgLine}\n\nפירוט:\n${lines || 'אין הוצאות מוזנות'}${retirementExpenseSection}${missingSection}${futureSavingsSection}`
                : `${householdLine}${ageContext}${calcContext}\nMonthly income target: ${cur}${Math.round(target)}\nTotal expenses: ${cur}${Math.round(totalMonthly)}\nGap: ${cur}${Math.round(target - totalMonthly)}${retAvgLine}\n\nBreakdown:\n${lines || 'No expenses entered'}${retirementExpenseSection}${missingSection}${futureSavingsSection}`;

            const reply = await getChatResponse(
                [{ role: 'user', content: userMsg }],
                systemPrompt,
                aiProvider, aiModel, apiKeyOverride
            );
            aiInsightRef.current = reply;
            setAiSuggestedInsight(reply);
            setAiInsight(reply);
            setAiInsightStale(false);
            if (uid) setBudgetAiInsight(uid, reply).catch(err => console.error('[Budget AI insight save error]', err));
        } catch (err) {
            if (err.name !== 'AbortError') setAiError(err.message || 'Error');
        } finally {
            setAiLoading(false);
        }
    }, [
        aiProvider,
        aiModel,
        apiKeyOverride,
        items,
        displayItems,
        target,
        totalMonthly,
        retirementBudgetPlan,
        householdSize,
        isHe,
        uid,
        selectedYear,
        retirementExpenseSummary,
        inputs.currentAge,
        inputs.retirementStartAge,
        inputs.retirementEndAge,
        results?.balanceAtRetirement,
        results?.balanceAtEnd,
        results?.initialNetWithdrawal,
        results?.requiredCapitalAtRetirement,
        results?.surplus,
        results?.ranOutAtAge,
    ]);

    const pct = target > 0 ? Math.min(totalMonthly / target, 1.5) : 0;
    // Selected year: expenses grown by the parameters' inflation to this year vs this year's (fixed) target
    const yearInflationDeficit = inflationAvailable && totalProjectedMonthly > target;
    const inflationStatusTitle = inflationAvailable ? [
        isHe
            ? `${selectedYear} באינפלציה של ${(inflationRate * 100).toFixed(1)}%: הוצאות ${currency}${Math.round(totalProjectedMonthly).toLocaleString()} מול יעד ${currency}${target.toLocaleString()} (${yearInflationDeficit ? 'חריגה' : 'מרווח'} ${currency}${Math.abs(Math.round(target - totalProjectedMonthly)).toLocaleString()})`
            : `${selectedYear} at ${(inflationRate * 100).toFixed(1)}% inflation: expenses ${currency}${Math.round(totalProjectedMonthly).toLocaleString()} vs target ${currency}${target.toLocaleString()} (${yearInflationDeficit ? 'over by' : 'buffer'} ${currency}${Math.abs(Math.round(target - totalProjectedMonthly)).toLocaleString()})`,
        ...(inflationCheckOverall ? [inflationCheckOverall] : []),
    ].join('\n') : undefined;
    // The target (withdrawal) is fixed in shekels; only expenses grow with inflation
    const projectedTarget = target;
    const projectedPct = projectedTarget > 0 ? Math.min(totalProjectedMonthly / projectedTarget, 1.5) : 0;
    const gap = target - totalMonthly;
    const projectedGap = projectedTarget - totalProjectedMonthly;
    // Colours follow the spending goal: green up to the goal, amber above it, red above the whole withdrawal
    const statusColor = pct > 1 ? 'text-red-500' : pct > budgetTargetRatio ? 'text-amber-500' : 'text-emerald-500';
    const barColor   = pct > 1 ? 'bg-red-500'   : pct > budgetTargetRatio ? 'bg-amber-500'   : 'bg-emerald-500';
    const pctColor   = pct > 1 ? 'text-red-500' : pct > budgetTargetRatio ? 'text-amber-400' : 'text-emerald-500';
    const retirementModeLabel = suggestedRetirementAdj
        ? (showRetirementMode
            ? (isHe
                ? `תצוגת פרישה +${currency}${Math.round(retirementDeltaTotal).toLocaleString()}/חודש`
                : `Retirement view +${currency}${Math.round(retirementDeltaTotal).toLocaleString()}/mo`)
            : (isHe ? 'תצוגת פרישה כבויה' : 'Retirement view off'))
        : null;

    return (
        <>
        <div className="space-y-3" dir={isHe ? 'rtl' : 'ltr'}>

            {/* ── Retirement mode banner ── */}
            {false && showRetirementMode && suggestedRetirementAdj && (() => {
                const totalDelta = (suggestedRetirementAdj.additions || []).reduce((s, a) => s + (a.monthlyAmount || 0), 0)
                    + (suggestedRetirementAdj.increases || []).reduce((s, inc) => s + (inc.increaseAmount || 0), 0);
                return (
                    <div className={`flex items-center justify-between gap-3 px-3 py-2 rounded-xl text-xs font-medium border mb-1 ${isLight ? 'bg-amber-50 border-amber-300 text-amber-800' : 'bg-amber-500/10 border-amber-500/40 text-amber-300'}`} dir={isHe ? 'rtl' : 'ltr'}>
                        <span className="flex items-center gap-1.5">
                            <span>🔮</span>
                            <span>{isHe ? 'תצוגת תקציב פרישה' : 'Retirement budget view'}</span>
                        </span>
                        <span dir="ltr" className="font-bold">
                            {isHe ? 'תוספת צפויה:' : 'Expected addition:'} +{currency}{Math.round(totalDelta).toLocaleString()}{isHe ? '/חודש' : '/mo'}
                        </span>
                    </div>
                );
            })()}

            {/* ── Summary banner — sticky ── */}
            <div className={`sticky top-0 z-20 rounded-xl p-3 border backdrop-blur-md ${isLight ? 'bg-white border-slate-200' : 'bg-white/10 border-white/20'}`}>
                {/* Year navigation — integrated into summary header */}
                <div className={`relative flex items-center pt-1 pb-3 mb-2 border-b ${isLight ? 'border-slate-100' : 'border-white/10'}`} dir="ltr">
                    {/* Left arrow: decrease in LTR, increase in Hebrew — wraps around */}
                    {false && retirementModeLabel && (
                        <span
                            title={isHe ? 'תצוגת תקציב פרישה' : 'Retirement budget view'}
                            className={`absolute top-[calc(50%-4px)] -translate-y-1/2 min-w-0 max-w-[16rem] truncate text-[10px] px-1.5 rounded-full border leading-none tracking-wide py-0.5 ${isHe ? 'left-12' : 'right-12'} ${showRetirementMode
                                ? (isLight ? 'bg-amber-50 text-amber-700 border-amber-300' : 'bg-amber-500/10 text-amber-300 border-amber-500/40')
                                : (isLight ? 'bg-slate-50 text-slate-400 border-slate-200' : 'bg-white/5 text-gray-500 border-white/20')}`}
                            dir={isHe ? 'rtl' : 'ltr'}
                        >
                            <span className="align-middle">🔮</span>
                            <span className="align-middle ms-1">{retirementModeLabel}</span>
                        </span>
                    )}
                    <button
                        onClick={() => setSelectedYear(y => isHe
                            ? (y >= retirementEndYear ? currentYear : y + 1)
                            : (y <= currentYear ? retirementEndYear : y - 1))}
                        className={`w-7 h-7 flex items-center justify-center shrink-0 rounded transition-colors focus:outline-none focus:ring-0 ${isLight ? 'hover:bg-slate-100 text-slate-500' : 'hover:bg-white/10 text-gray-400'}`}
                    >
                        <ChevronDown size={14} className="rotate-90" />
                    </button>
                    {/* Center: year + copy dropdown icon */}
                    <div className={`flex-1 flex items-center justify-center gap-2 ${isHe ? 'flex-row-reverse' : 'flex-row'}`}>
                        <div className="contents">
                        <div className="flex items-center justify-center gap-1.5" dir={isHe ? 'rtl' : 'ltr'}>
                            <span className={`text-xl font-bold leading-none tabular-nums ${selectedYear === currentYear ? (isLight ? 'text-slate-700' : 'text-gray-200') : (isLight ? 'text-indigo-700' : 'text-indigo-300')}`}>
                                {selectedYear}
                            </span>
                            {false && retirementModeLabel && (
                                <span
                                    title={isHe ? 'תצוגת תקציב פרישה' : 'Retirement budget view'}
                                    className={`text-[10px] px-1.5 rounded-full border leading-none tracking-wide py-0.5 ${showRetirementMode
                                        ? (isLight ? 'bg-amber-50 text-amber-700 border-amber-300' : 'bg-amber-500/10 text-amber-300 border-amber-500/40')
                                        : (isLight ? 'bg-slate-50 text-slate-400 border-slate-200' : 'bg-white/5 text-gray-500 border-white/20')}`}
                                    dir={isHe ? 'rtl' : 'ltr'}
                                >
                                    <span className="align-middle">🔮</span>
                                    <span className="align-middle ms-1">{retirementModeLabel}</span>
                                </span>
                            )}
                            {(() => {
                                const st = copiedStateByYear[selectedYear];
                                const hasEdits = Object.keys(yearAmounts[selectedYear] || {}).length > 0;
                                if (st && JSON.stringify(yearAmounts[selectedYear] || {}) === st.amountsStr) {
                                    return (
                                        <span className={`text-[10px] px-1.5 rounded-full border leading-none tracking-wide py-0.5 ${isLight ? 'bg-indigo-50 text-indigo-600 border-indigo-200' : 'bg-indigo-900/30 text-indigo-300 border-indigo-700/50'}`}>
                                            {isHe ? `העתק מ-${st.sourceYear}` : `Copied from ${st.sourceYear}`}
                                        </span>
                                    );
                                } else if (selectedYear !== currentYear && !hasEdits) {
                                    return (
                                        <span className={`text-[10px] px-1.5 rounded-full border leading-none tracking-wide py-0.5 ${isLight ? 'bg-indigo-50 text-indigo-600 border-indigo-200' : 'bg-indigo-900/30 text-indigo-300 border-indigo-700/50'}`}>
                                            {isHe ? 'העתק משנה נוכחית' : 'Copied from current year'}
                                        </span>
                                    );
                                }
                                return null;
                            })()}
                        </div>
                        {selectedYear === currentYear ? (
                            <span className={`text-[10px] leading-none ${isLight ? 'text-slate-400' : 'text-gray-500'}`}>
                                {isHe ? 'שנה נוכחית' : 'current year'}
                            </span>
                        ) : (
                            <div className="relative" ref={copyDropdownRef}>
                                <button
                                    onClick={() => setCopyDropdownOpen(o => !o)}
                                    title={isHe ? 'העתק מ...' : 'Copy from year...'}
                                    className={`w-7 h-7 flex items-center justify-center shrink-0 rounded transition-colors focus:outline-none focus:ring-0 ${isLight ? 'text-indigo-500 hover:bg-indigo-50' : 'text-indigo-400 hover:bg-indigo-900/20'} ${copyDropdownOpen ? (isLight ? 'bg-indigo-50' : 'bg-indigo-900/20') : ''}`}
                                >
                                    <Copy size={12} />
                                </button>
                                {copyDropdownOpen && (
                                    <div className={`absolute top-full mt-1 z-50 rounded-lg shadow-lg border overflow-hidden ${isLight ? 'bg-white border-slate-200' : 'bg-slate-800 border-white/20'}`}
                                        style={{ [isHe ? 'right' : 'left']: 0, minWidth: '7rem' }}
                                    >
                                        <div className={`px-2 py-1 text-[10px] font-semibold uppercase tracking-wide border-b ${isLight ? 'text-slate-400 border-slate-100' : 'text-gray-500 border-white/10'}`}>
                                            {isHe ? 'העתק מ-' : 'Copy from'}
                                        </div>
                                        <div className="max-h-40 overflow-y-auto custom-scrollbar scrollbar-right">
                                            {Array.from({ length: retirementEndYear - currentYear + 1 }, (_, i) => currentYear + i)
                                                .filter(y => y !== selectedYear)
                                                .map(y => (
                                                    <button
                                                        key={y}
                                                        onClick={() => {
                                                            pushHistoryNow();
                                                            const srcAmounts = yearAmountsRef.current[y] || {};
                                                            const newAmountsForSelectedYear = { ...(yearAmountsRef.current[selectedYear] || {}), ...srcAmounts };
                                                            setYearAmounts(prev => ({
                                                                ...prev,
                                                                [selectedYear]: newAmountsForSelectedYear
                                                            }));
                                                            setCopiedStateByYear(prev => ({
                                                                ...prev,
                                                                [selectedYear]: { sourceYear: y, amountsStr: JSON.stringify(newAmountsForSelectedYear) }
                                                            }));
                                                            setCopyDropdownOpen(false);
                                                        }}
                                                        className={`w-full text-left px-3 py-1.5 text-xs transition-colors ${isLight ? 'text-slate-700 hover:bg-indigo-50 hover:text-indigo-700' : 'text-gray-300 hover:bg-indigo-900/30 hover:text-indigo-300'}`}
                                                    >
                                                        {y}{y === currentYear ? (isHe ? ' (נוכחית)' : ' (current)') : ''}
                                                    </button>
                                                ))
                                            }
                                        </div>
                                    </div>
                                )}
                            </div>
                        )}
                    </div>
                    {/* Right arrow: increase in LTR, decrease in Hebrew — wraps around */}
                    </div>
                    {retirementModeLabel && (
                        <div
                            className={`absolute top-[calc(50%-4px)] -translate-y-1/2 flex items-center gap-1.5 ${isHe ? 'left-12' : 'right-12'}`}
                            dir={isHe ? 'rtl' : 'ltr'}
                        >
                            <button
                                onClick={handleToggleManualOverride}
                                title={retirementModeByYear[selectedYear] !== undefined
                                    ? (isHe ? 'מצב ידני (נעול) - לחץ למעבר למצב מחושב' : 'Manual mode (locked) - click to switch to calculated')
                                    : (isHe ? 'מצב מחושב (אוטומטי) - לחץ למעבר למצב ידני' : 'Calculated mode (auto) - click to switch to manual')
                                }
                                className={`w-5 h-5 flex items-center justify-center rounded-full border transition-colors shrink-0 ${
                                    retirementModeByYear[selectedYear] !== undefined
                                        ? (isLight ? 'bg-indigo-50 border-indigo-200 text-indigo-600 hover:bg-indigo-100' : 'bg-indigo-500/20 border-indigo-500/40 text-indigo-400 hover:bg-indigo-500/30')
                                        : (isLight ? 'bg-slate-50 border-slate-200 text-slate-400 hover:bg-slate-100' : 'bg-white/5 border-white/10 text-gray-500 hover:bg-white/10')
                                }`}
                            >
                                {retirementModeByYear[selectedYear] !== undefined ? <Lock size={10} /> : <Calculator size={10} />}
                            </button>
                            <span
                                onClick={() => {
                                    if (retirementModeByYear[selectedYear] !== undefined) {
                                        setShowRetirementMode(v => !v);
                                    }
                                }}
                                title={retirementModeByYear[selectedYear] !== undefined
                                    ? (isHe ? 'לחץ לשינוי מצב תצוגת פרישה' : 'Click to toggle retirement view state')
                                    : (isHe ? 'מצב חישוב אוטומטי (לא ניתן לשינוי ידני)' : 'Automatic calculation mode (cannot be toggled)')
                                }
                                className={`min-w-0 max-w-[16rem] truncate text-[10px] px-1.5 rounded-full border leading-none tracking-wide py-0.5 select-none transition-all ${
                                    retirementModeByYear[selectedYear] !== undefined
                                        ? 'cursor-pointer hover:scale-[1.02] active:scale-[0.98]'
                                        : 'cursor-default'
                                } ${showRetirementMode
                                    ? (isLight ? 'bg-amber-50 text-amber-700 border-amber-300' : 'bg-amber-500/10 text-amber-300 border-amber-500/40')
                                    : (isLight ? 'bg-slate-50 text-slate-400 border-slate-200' : 'bg-white/5 text-gray-500 border-white/20')}`}
                            >
                                <span className="align-middle">🔮</span>
                                <span className="align-middle ms-1">{retirementModeLabel}</span>
                            </span>
                        </div>
                    )}
                    {ageInSelectedYear !== null && (
                        <span
                            title={isHe ? 'גיל בשנה הנבחרת' : 'Age in selected year'}
                            className={`absolute top-[calc(50%-4px)] -translate-y-1/2 text-[13px] font-semibold px-2.5 rounded-full border leading-none tracking-wide py-1 ${isHe ? 'right-12' : 'left-12'} ${isLight ? 'bg-cyan-50 text-cyan-700 border-cyan-200' : 'bg-cyan-500/10 text-cyan-300 border-cyan-500/30'}`}
                            dir={isHe ? 'rtl' : 'ltr'}
                        >
                            {isHe ? `גיל ${ageInSelectedYear}` : `Age ${ageInSelectedYear}`}
                        </span>
                    )}
                    <button
                        onClick={() => setSelectedYear(y => isHe
                            ? (y <= currentYear ? retirementEndYear : y - 1)
                            : (y >= retirementEndYear ? currentYear : y + 1))}
                        className={`w-7 h-7 flex items-center justify-center shrink-0 rounded transition-colors focus:outline-none focus:ring-0 ${isLight ? 'hover:bg-slate-100 text-slate-500' : 'hover:bg-white/10 text-gray-400'}`}
                    >
                        <ChevronDown size={14} className="-rotate-90" />
                    </button>
                </div>
                <div className="flex items-end justify-between mb-2 gap-4">
                    <div className="text-right">
                        <div className={`text-sm font-medium mb-0.5 ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                            {t('budgetIncomeTarget')}
                        </div>
                        <div className={`text-lg font-semibold ${isLight ? 'text-slate-700' : 'text-gray-200'}`}>
                            {currency}{target.toLocaleString()}
                        </div>
                        <div className={`text-xs mt-0.5 ${isLight ? 'text-slate-400' : 'text-gray-500'}`}>
                            {currency}{(target * 12).toLocaleString()} {isHe ? '/ שנה' : '/ yr'}
                        </div>
                    </div>
                    <div className="text-right">
                        <div className={`text-sm font-medium mb-0.5 ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                            {t('budgetTotalExpenses')}
                        </div>
                        <div className="flex items-baseline justify-end gap-2" dir="ltr">
                            {pausedMonthly > 0 && (
                                <span className={`text-xs ${isLight ? 'text-slate-400' : 'text-gray-500'}`}>
                                    (+{currency}{Math.round(pausedMonthly).toLocaleString()})
                                </span>
                            )}
                            <span className={`text-lg font-semibold ${statusColor}`}>
                                {currency}{Math.round(totalMonthly).toLocaleString()}
                            </span>
                            {showInflation && (
                                <span className={`text-xs ${isLight ? 'text-amber-600' : 'text-amber-400'}`}>
                                    → {currency}{Math.round(totalProjectedMonthly).toLocaleString()}
                                </span>
                            )}
                        </div>
                        <div className="flex items-baseline justify-end gap-1.5 mt-0.5" dir="ltr">
                            <span className={`text-xs ${isLight ? 'text-slate-400' : 'text-gray-500'}`}>
                                {currency}{Math.round(totalMonthly * 12).toLocaleString()} {isHe ? '/ שנה' : '/ yr'}
                            </span>
                            {showInflation && (
                                <span className={`text-xs ${isLight ? 'text-amber-600' : 'text-amber-400'}`}>
                                    → {currency}{Math.round(totalProjectedMonthly * 12).toLocaleString()}
                                </span>
                            )}
                        </div>
                    </div>
                    <div className="text-right">
                        <div className={`text-sm font-medium mb-0.5 ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                            {t('budgetGap')}
                        </div>
                        <div className="flex items-baseline justify-end gap-2" dir="ltr">
                            <span className={`text-lg font-semibold ${gap >= 0 ? 'text-emerald-500' : 'text-red-500'}`}>
                                {gap >= 0 ? '+' : '-'}{currency}{Math.abs(Math.round(gap)).toLocaleString()}
                            </span>
                            {showInflation && (
                                <span className={`text-xs ${isLight ? 'text-amber-600' : 'text-amber-400'}`}>
                                    → {`${projectedGap >= 0 ? '+' : '-'}${currency}${Math.abs(Math.round(projectedGap)).toLocaleString()}`}
                                </span>
                            )}
                        </div>
                        <div className="flex items-baseline justify-end gap-1.5 mt-0.5" dir="ltr">
                            <span className={`text-xs ${isLight ? 'text-slate-400' : 'text-gray-500'}`}>
                                {gap >= 0 ? '+' : '-'}{currency}{Math.round(Math.abs(gap * 12)).toLocaleString()} {isHe ? '/ שנה' : '/ yr'}
                            </span>
                            {showInflation && (
                                <span className={`text-xs ${isLight ? 'text-amber-600' : 'text-amber-400'}`}>
                                    → {projectedGap >= 0 ? '+' : '-'}{currency}{Math.round(Math.abs(projectedGap * 12)).toLocaleString()}
                                </span>
                            )}
                        </div>
                    </div>
                </div>
                {showRetirementMode && retirementExpenseSummary.length > 0 && (
                    <div className={`mb-2 rounded-lg border px-3 py-2 ${isLight ? 'bg-amber-50/80 border-amber-200 text-amber-800' : 'bg-amber-500/10 border-amber-500/30 text-amber-200'}`} dir={isHe ? 'rtl' : 'ltr'}>
                        <div className="flex items-center justify-between gap-3 text-xs font-semibold mb-1.5">
                            <span>{isHe ? 'סיכום הוצאות שנוספו בגיל פרישה' : 'Retirement expense additions'}</span>
                            <span dir="ltr">+{currency}{Math.round(retirementDeltaTotal).toLocaleString()}{isHe ? '/חודש' : '/mo'}</span>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1">
                            {retirementExpenseSummary.slice(0, 6).map((item, idx) => (
                                <div key={`${item.type}-${item.categoryId}-${item.label}-${idx}`} className="flex items-center justify-between gap-2 text-[11px]">
                                    <span className="min-w-0 truncate">
                                        <span className="opacity-70">{item.categoryLabel}</span>
                                        <span className="mx-1 opacity-50">·</span>
                                        <span>{item.label}</span>
                                    </span>
                                    <span className="font-bold shrink-0" dir="ltr">+{currency}{Math.round(item.amount).toLocaleString()}</span>
                                </div>
                            ))}
                        </div>
                        {retirementExpenseSummary.length > 6 && (
                            <div className={`mt-1 text-[10px] ${isLight ? 'text-amber-700/75' : 'text-amber-200/70'}`}>
                                {isHe
                                    ? `ועוד ${retirementExpenseSummary.length - 6} סעיפים מוצגים בתוך הקטגוריות`
                                    : `Plus ${retirementExpenseSummary.length - 6} more shown inside categories`}
                            </div>
                        )}
                    </div>
                )}
                {/* Household size + inflation controls */}
                <div className={`flex items-center gap-3 mb-2 text-xs ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                    <span>👥</span>
                    <span>{isHe ? 'נפשות:' : 'Household:'}</span>
                    <div className="flex items-center gap-1">
                        <button onClick={() => setHouseholdSize(s => Math.max(1, s - 1))} className={`w-5 h-5 rounded flex items-center justify-center font-bold transition-colors ${isLight ? 'bg-slate-100 hover:bg-slate-200 text-slate-600' : 'bg-white/10 hover:bg-white/20 text-gray-300'}`}>−</button>
                        <span className={`w-5 text-center font-semibold ${isLight ? 'text-slate-700' : 'text-white'}`}>{householdSize}</span>
                        <button onClick={() => setHouseholdSize(s => Math.min(10, s + 1))} className={`w-5 h-5 rounded flex items-center justify-center font-bold transition-colors ${isLight ? 'bg-slate-100 hover:bg-slate-200 text-slate-600' : 'bg-white/10 hover:bg-white/20 text-gray-300'}`}>+</button>
                    </div>
                    <div className="flex-1" />
                    {suggestedRetirementAdj && (
                        <button
                            onClick={() => setIncludeRetirementEntertainment(v => !v)}
                            className={`shrink-0 flex items-center gap-1 px-1.5 py-0.5 rounded-lg border transition-colors ${
                                showRetirementMode
                                    ? (includeRetirementEntertainment
                                        ? (isLight ? 'bg-amber-50 border-amber-200 text-amber-700' : 'bg-amber-500/10 border-amber-500/30 text-amber-300')
                                        : (isLight ? 'bg-slate-50 border-slate-200 text-slate-500' : 'bg-white/5 border-white/20 text-gray-400'))
                                    : 'invisible pointer-events-none'
                            }`}
                            title={isHe
                                ? (includeRetirementEntertainment ? 'בילויים גדלים בתקציב הפרישה' : 'בילויים נשארים בפער לחלוקה ידנית')
                                : (includeRetirementEntertainment ? 'Entertainment grows in retirement budget' : 'Entertainment stays in the gap for manual allocation')}
                            dir={isHe ? 'rtl' : 'ltr'}
                        >
                            {includeRetirementEntertainment
                                ? <ToggleRight size={18} className="text-amber-500" />
                                : <ToggleLeft size={18} className={isLight ? 'text-slate-400' : 'text-gray-400'} />}
                            <span className="shrink-0">
                                {isHe
                                    ? (includeRetirementEntertainment ? 'בילויים גדלים' : 'בילויים לפער')
                                    : (includeRetirementEntertainment ? 'Entertainment grows' : 'Entertainment to gap')}
                            </span>
                        </button>
                    )}
                    {/* Inflation projection controls — always visible, no layout shift */}
                    <button
                        onClick={() => { if (inflationAvailable) setShowInflation(v => !v); }}
                        disabled={!inflationAvailable}
                        data-testid="budget-inflation-toggle"
                        className={`shrink-0 p-0.5 transition-colors ${inflationAvailable ? '' : 'opacity-40 cursor-not-allowed'}`}
                        title={!inflationAvailable
                            ? (isHe ? 'אין אינפלציה בפרמטרים. הגדר שיעור אינפלציה כדי להפעיל' : 'No inflation in the parameters. Set an inflation rate to enable')
                            : isHe ? (showInflation ? 'הסתר הקרנת אינפלציה' : 'הצג הקרנת אינפלציה') : (showInflation ? 'Hide inflation projection' : 'Show inflation projection')}
                    >
                        {showInflation
                            ? <ToggleRight size={18} className="text-blue-500" />
                            : <ToggleLeft size={18} className={isLight ? 'text-slate-400' : 'text-gray-400'} />}
                    </button>
                    <span
                        data-testid="budget-inflation-status"
                        title={inflationStatusTitle}
                        className={`shrink-0 inline-flex items-center gap-1 ${!inflationAvailable ? `opacity-50 ${isLight ? 'text-slate-400' : 'text-gray-500'}`
                            : yearInflationDeficit ? (isLight ? 'text-rose-600 font-semibold' : 'text-rose-400 font-semibold')
                            : (isLight ? 'text-emerald-600' : 'text-emerald-400')}`}
                    >
                        📈 {isHe ? 'אינפלציה' : 'Inflation'} {(inflationRate * 100).toFixed(1)}%
                        {showInflation && projYears > 0 ? ` · +${projYears}${isHe ? 'ש' : 'y'}` : ''}
                        {inflationAvailable && (yearInflationDeficit
                            ? <AlertTriangle size={12} aria-label={isHe ? 'חריגה מהיעד בשנה זו' : 'Above target this year'} />
                            : <Check size={12} aria-label={isHe ? 'ללא חריגה בשנה זו' : 'Within target this year'} />)}
                    </span>
                </div>

                <div className="flex items-center gap-2">
                    <div className={`relative flex-1 h-2 rounded-full overflow-hidden ${isLight ? 'bg-slate-100' : 'bg-white/10'}`}>
                        <div className={`h-full rounded-full transition-all duration-300 ${barColor}`} style={{ width: `${Math.min(pct * 100, 100)}%` }} />
                        {/* Spending-goal mark */}
                        <div
                            data-testid="budget-target-mark"
                            className={`absolute top-0 h-full w-0.5 ${isLight ? 'bg-slate-500' : 'bg-white/70'}`}
                            style={{ insetInlineStart: `${Math.min(budgetTargetRatio * 100, 100)}%` }}
                        />
                    </div>
                    {target > 0 && (
                        <div className="flex items-center gap-1.5 shrink-0" dir="ltr">
                            <label
                                className={`inline-flex items-center gap-0.5 text-xs ${isLight ? 'text-slate-500' : 'text-gray-400'}`}
                                title={isHe
                                    ? `יעד הוצאות: עד ${budgetTargetPct}% מהמשיכה (${currency}${Math.round(target * budgetTargetRatio).toLocaleString()}). הגדרה כללית — גם הסיכום, הציון וה-AI משתמשים בה`
                                    : `Spending goal: up to ${budgetTargetPct}% of the withdrawal (${currency}${Math.round(target * budgetTargetRatio).toLocaleString()}). Global — the summary, score and AI use it too`}
                            >
                                <span>{isHe ? 'יעד' : 'Goal'}</span>
                                <input
                                    type="number"
                                    min={1}
                                    max={100}
                                    step={1}
                                    data-testid="budget-target-pct"
                                    value={budgetTargetDraft ?? budgetTargetPct}
                                    onChange={(e) => setBudgetTargetDraft(e.target.value)}
                                    onBlur={commitBudgetTarget}
                                    onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
                                    className={`w-10 h-4 px-0.5 py-0 leading-none rounded border text-center text-[11px] tabular-nums ${isLight ? 'bg-white border-slate-300 text-slate-700' : 'bg-white/5 border-white/15 text-gray-200'}`}
                                />
                                <span>%</span>
                                <span className="opacity-40 px-0.5">·</span>
                            </label>
                            <span className={`text-xs font-medium ${pctColor}`}>
                                {Math.round(pct * 100)}% {t('budgetOfTarget')}
                            </span>
                            {showInflation && (
                                <span className={`text-xs font-medium ${isLight ? 'text-amber-600' : 'text-amber-400'}`}>
                                    → {Math.round(projectedPct * 100)}%
                                </span>
                            )}
                        </div>
                    )}
                </div>

            </div>

            {/* ── Search + Stats ── */}
            <div className="flex items-center gap-2">
                <div className={`flex-1 flex items-center gap-2 px-3 py-2 rounded-xl border ${isLight ? 'bg-white border-slate-200' : 'bg-white/10 border-white/20'}`}>
                    <Search size={13} className={isLight ? 'text-slate-400 shrink-0' : 'text-gray-500 shrink-0'} />
                    <input
                        type="text"
                        value={searchQuery}
                        onChange={e => setSearchQuery(e.target.value)}
                        placeholder={isHe ? 'חפש פריט… (למשל: סיעוד, ביטוח)' : 'Search item… (e.g. insurance, mortgage)'}
                        className={`flex-1 bg-transparent text-xs outline-none placeholder:text-gray-400 ${isLight ? 'text-slate-800' : 'text-white'}`}
                        dir={isHe ? 'rtl' : 'ltr'}
                    />
                    {searchQuery && (
                        <button onClick={() => setSearchQuery('')} className={isLight ? 'text-slate-400 hover:text-slate-600' : 'text-gray-500 hover:text-gray-300'}>
                            <X size={13} />
                        </button>
                    )}
                </div>
                <div className="flex items-center gap-1 shrink-0" dir="ltr">
                    <button
                        onClick={handleUndo}
                        disabled={!canUndo}
                        title={isHe ? 'בטל' : 'Undo'}
                        className={`p-2 rounded-xl border transition-colors disabled:opacity-30 ${isLight ? 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50' : 'bg-white/10 border-white/20 text-gray-400 hover:bg-white/20'}`}
                    >
                        <Undo2 size={14} />
                    </button>
                    <button
                        onClick={handleRedo}
                        disabled={!canRedo}
                        title={isHe ? 'חזור' : 'Redo'}
                        className={`p-2 rounded-xl border transition-colors disabled:opacity-30 ${isLight ? 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50' : 'bg-white/10 border-white/20 text-gray-400 hover:bg-white/20'}`}
                    >
                        <Redo2 size={14} />
                    </button>
                </div>
                <button
                    onClick={() => setShowStats(true)}
                    title={isHe ? 'סטטיסטיקות' : 'Statistics'}
                    className={`shrink-0 p-2 rounded-xl border transition-colors ${isLight ? 'bg-blue-50 border-blue-200 text-blue-600 hover:bg-blue-100 hover:border-blue-300' : 'bg-blue-500/20 border-blue-500/40 text-blue-400 hover:bg-blue-500/30'}`}
                >
                    <BarChart3 size={14} />
                </button>
                <button
                    onClick={() => setShowFixedVar(true)}
                    title={isHe ? 'קבוע מול משתנה' : 'Fixed vs Variable'}
                    className={`shrink-0 p-2 rounded-xl border transition-colors ${isLight ? 'bg-orange-50 border-orange-200 text-orange-600 hover:bg-orange-100 hover:border-orange-300' : 'bg-orange-500/20 border-orange-500/40 text-orange-400 hover:bg-orange-500/30'}`}
                >
                    <Lock size={14} />
                </button>
                <button
                    onClick={() => setShowDirectLocations(true)}
                    title={isHe ? 'תכנון טיולים ויעדים לפי התקציב' : 'Trip planner & destinations'}
                    className={`shrink-0 p-2 rounded-xl border transition-colors ${isLight ? 'bg-indigo-50 border-indigo-200 text-indigo-600 hover:bg-indigo-100 hover:border-indigo-300' : 'bg-indigo-500/20 border-indigo-500/40 text-indigo-300 hover:bg-indigo-500/30'}`}
                >
                    <Globe size={14} />
                </button>
            </div>

            {/* ── Search results ── */}
            {searchResults && (
                <div className={`rounded-xl border ${isLight ? 'border-slate-200 bg-white' : 'border-white/20 bg-white/10'}`}>
                    <div className={`px-3 py-2 text-xs font-medium border-b ${isLight ? 'text-slate-500 border-slate-100' : 'text-gray-400 border-white/10'}`} dir={isHe ? 'rtl' : 'ltr'}>
                        {searchResults.length > 0
                            ? (isHe ? `${searchResults.length} תוצאות` : `${searchResults.length} result${searchResults.length !== 1 ? 's' : ''}`)
                            : (isHe ? 'אין תוצאות' : 'No results')}
                    </div>
                    {searchResults.map(item => {
                        const cat = visibleCategories.find(c => c.id === item.categoryId);
                        const monthly = toMonthly(item);
                        return (
                            <div key={item.id} className={`flex items-center gap-2 px-3 py-2 border-b last:border-0 text-sm ${item.enabled !== false ? '' : 'opacity-40'} ${isLight ? 'border-slate-100' : 'border-white/5'}`} dir={isHe ? 'rtl' : 'ltr'}>
                                <span className="text-base shrink-0">{cat?.icon ?? '📋'}</span>
                                <div className="flex-1 min-w-0">
                                    <div className={`font-medium truncate ${isLight ? 'text-slate-800' : 'text-white'}`}>{item.label}</div>
                                    <div className={`text-xs ${isLight ? 'text-slate-400' : 'text-gray-500'}`}>{isHe ? (cat?.labelHe ?? item.categoryId) : (cat?.labelEn ?? item.categoryId)}</div>
                                </div>
                                {monthly > 0 && (
                                    <span className={`text-xs font-semibold shrink-0 ${isLight ? 'text-slate-600' : 'text-gray-300'}`}>
                                        {currency}{Math.round(monthly).toLocaleString()}/{isHe ? 'חודש' : 'mo'}
                                    </span>
                                )}
                            </div>
                        );
                    })}
                </div>
            )}

            {/* ── Categories ── */}
            {visibleCategories.map(cat => {
                const catItems = itemsByCategory.get(cat.id) || [];
                if (catItems.length === 0 && !CATEGORIES.find(c => c.id === cat.id)) return null;
                return (
                    <CategorySection
                        key={cat.id}
                        category={cat}
                        items={catItems}
                        isHe={isHe}
                        isLight={isLight}
                        currency={currency}
                        t={t}
                        open={openCategoryId === cat.id}
                        onToggle={handleToggleCategory}
                        onChangeItem={handleChangeItem}
                        onDeleteItem={handleDeleteItem}
                        onToggleItemEnabled={handleToggleItemEnabled}
                        onAddItem={handleAddItem}
                        onAddLoanItem={handleAddLoanItem}
                        onAddMaintenanceItem={handleAddMaintenanceItem}
                        onToggleAll={handleToggleCategoryItems}
                        projFactor={projFactor}
                        projYears={projYears}
                        showInflation={showInflation}
                        totalMonthly={totalMonthly}
                        currentSavings={parseFloat(inputs.currentSavings) || 0}
                        inputs={inputs}
                        results={results}
                        householdSize={householdSize}
                        aiProvider={aiProvider}
                        aiModel={aiModel}
                        apiKeyOverride={apiKeyOverride}
                        retirementOverlay={showRetirementMode ? effectiveRetirementAdj : null}
                        currentAge={parseFloat(inputs.currentAge) || 30}
                        retirementEndAge={parseFloat(inputs.retirementEndAge) || 90}
                        yearsSinceRetirement={yearsSinceRetirement}
                    />
                );
            })}

            {/* ── Restore panel ── */}
            {showRestore && (
                <div className={`rounded-xl border p-3 space-y-2 ${isLight ? 'bg-amber-50 border-amber-200' : 'bg-amber-900/20 border-amber-500/30'}`}>
                    <div className={`text-xs font-semibold flex items-center gap-1.5 ${isLight ? 'text-amber-800' : 'text-amber-300'}`}>
                        <History size={13} />
                        {isHe ? 'שחזור מגיבוי' : 'Restore from backup'}
                    </div>
                    {backups.length === 0 ? (
                        <p className={`text-xs ${isLight ? 'text-amber-700' : 'text-amber-400'}`}>{isHe ? 'אין גיבויים זמינים' : 'No backups available'}</p>
                    ) : backups.map((bk, i) => (
                        <div key={i} className={`flex items-center justify-between gap-3 py-1.5 px-2 rounded-lg ${isLight ? 'bg-white border border-amber-100' : 'bg-white/5 border border-white/10'}`}>
                            <div className="flex items-center gap-2 min-w-0">
                                <Clock size={11} className={isLight ? 'text-amber-500 shrink-0' : 'text-amber-400 shrink-0'} />
                                <div>
                                    <div className={`text-xs font-medium ${isLight ? 'text-slate-700' : 'text-gray-200'}`}>{backupAge(bk.savedAt, isHe)}</div>
                                    <div className={`text-[10px] ${isLight ? 'text-slate-400' : 'text-gray-500'}`}>
                                        {isHe ? `סה"כ ${currency}${Math.round(bk.totalMonthly).toLocaleString()}/חודש` : `Total ${currency}${Math.round(bk.totalMonthly).toLocaleString()}/mo`}
                                    </div>
                                </div>
                            </div>
                            <button
                                onClick={() => handleRestore(bk)}
                                className={`shrink-0 px-2 py-1 rounded text-[10px] font-bold transition-colors ${isLight ? 'bg-amber-600 text-white hover:bg-amber-700' : 'bg-amber-500 text-white hover:bg-amber-400'}`}
                            >
                                {isHe ? 'שחזר' : 'Restore'}
                            </button>
                        </div>
                    ))}
                    <button onClick={() => setShowRestore(false)} className={`text-[10px] ${isLight ? 'text-slate-400 hover:text-slate-600' : 'text-gray-500 hover:text-gray-300'}`}>
                        {isHe ? 'סגור' : 'Close'}
                    </button>
                </div>
            )}

            {/* ── Inline confirmation banner ── */}
            {pendingConfirm && (
                <div className={`rounded-xl border px-3 py-2.5 flex items-center justify-between gap-3 ${isLight ? 'bg-red-50 border-red-200' : 'bg-red-900/20 border-red-500/30'}`}>
                    <span className={`text-xs font-medium ${isLight ? 'text-red-800' : 'text-red-300'}`}>
                        {pendingConfirm.type === 'reset'
                            ? (isHe ? 'לאפס את כל הנתונים?' : 'Reset all budget data?')
                            : (isHe ? `לשחזר גיבוי מ-${backupAge(pendingConfirm.backup.savedAt, isHe)}?` : `Restore backup from ${backupAge(pendingConfirm.backup.savedAt, isHe)}?`)}
                    </span>
                    <div className="flex items-center gap-2 shrink-0">
                        <button
                            onClick={() => setPendingConfirm(null)}
                            className={`px-2.5 py-1 rounded-lg text-xs font-medium transition-colors ${isLight ? 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50' : 'bg-white/10 border border-white/20 text-gray-300 hover:bg-white/20'}`}
                        >
                            {isHe ? 'ביטול' : 'Cancel'}
                        </button>
                        <button
                            onClick={handleConfirmAction}
                            className="px-2.5 py-1 rounded-lg text-xs font-bold bg-red-600 text-white hover:bg-red-700 transition-colors"
                        >
                            {isHe ? 'כן, המשך' : 'Yes, proceed'}
                        </button>
                    </div>
                </div>
            )}

            {/* ── Bottom actions — Reset pinned to left, rest on right ── */}
            <div className="flex items-center justify-between gap-2 pt-1" dir="ltr">
                <div className="flex items-center gap-1.5">
                    <button
                        onClick={handleReset}
                        className={`flex items-center gap-1.5 px-3 py-1.5 text-xs rounded-lg border transition-colors ${isLight ? 'border-slate-200 text-slate-500 hover:bg-slate-50' : 'border-white/20 text-gray-400 hover:bg-white/10'}`}
                    >
                        <RotateCcw size={13} />
                        {t('budgetReset')}
                    </button>
                    <button
                        onClick={() => setShowRestore(v => !v)}
                        title={isHe ? 'שחזור מגיבוי' : 'Restore from backup'}
                        className={`flex items-center gap-1 px-2 py-1.5 text-xs rounded-lg border transition-colors ${showRestore ? (isLight ? 'border-amber-400 bg-amber-50 text-amber-700' : 'border-amber-500/50 bg-amber-900/20 text-amber-400') : (isLight ? 'border-slate-200 text-slate-400 hover:bg-slate-50' : 'border-white/20 text-gray-500 hover:bg-white/10')}`}
                    >
                        <History size={13} />
                    </button>
                </div>
                <div className="flex items-center gap-2 flex-wrap justify-end" dir={isHe ? 'rtl' : 'ltr'}>
                    <button
                        onClick={handleAddCategory}
                        className={`flex items-center gap-1.5 px-3 py-1.5 text-xs rounded-lg border transition-colors ${isLight ? 'border-slate-200 text-slate-600 hover:bg-slate-50' : 'border-white/20 text-gray-400 hover:bg-white/10'}`}
                    >
                        <Plus size={13} />
                        {t('budgetAddCategory')}
                    </button>
                    <button
                        onClick={handleAdoptAsTarget}
                        disabled={adoptableMonthly === 0}
                        title={retirementBudgetPlan?.avg > 0
                            ? (isHe
                                ? `ממוצע חודשי לתקופת הפרישה (${retirementBudgetPlan.startYear}–${retirementBudgetPlan.endYear}): ${currency}${retirementBudgetPlan.avg.toLocaleString()}`
                                : `Monthly average over retirement (${retirementBudgetPlan.startYear}–${retirementBudgetPlan.endYear}): ${currency}${retirementBudgetPlan.avg.toLocaleString()}`)
                            : undefined}
                        className="flex items-center gap-1.5 px-3 py-1.5 text-xs rounded-lg bg-blue-600 text-white hover:bg-blue-700 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                        <Target size={13} />
                        {t('budgetAdoptTarget')}
                    </button>
                    {aiProvider && aiModel && (
                        <button
                            onClick={handleAiInsight}
                            disabled={aiLoading || totalMonthly === 0}
                            className="flex items-center gap-1.5 px-3 py-1.5 text-xs rounded-lg bg-purple-600 text-white hover:bg-purple-700 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                        >
                            {aiLoading ? <Loader2 size={13} className="animate-spin" /> : <BrainCircuit size={13} />}
                            {isHe ? 'תובנות AI' : 'AI Insights'}
                        </button>
                    )}
                </div>
            </div>

            {/* ── AI Insight modal ── */}
            {aiModalOpen && (
                <div
                    className={`fixed z-[9999] w-[480px] max-w-[calc(100vw-2rem)] rounded-2xl shadow-2xl border overflow-hidden ${isLight ? 'bg-white border-slate-200' : 'bg-slate-900 border-white/20'}`}
                    style={{ top: 72, right: 16, ...aiDragStyle }}
                >
                    {/* Header — draggable */}
                    <div
                        className={`flex items-center justify-between px-4 py-3 border-b cursor-grab active:cursor-grabbing select-none ${isLight ? 'border-slate-100' : 'border-white/10'}`}
                        onMouseDown={onAiDragMouseDown}
                    >
                        <div className="flex items-center gap-2">
                            <BrainCircuit size={15} className="text-purple-400" />
                            <span className={`font-semibold text-sm ${isLight ? 'text-slate-700' : 'text-gray-200'}`}>
                                {isHe ? 'תובנות AI על התקציב' : 'AI Budget Insights'}
                            </span>
                        </div>
                        <div className="flex items-center gap-2">
                            {aiInsightStale && !aiLoading && (
                                <span className={`text-[10px] px-1.5 py-0.5 rounded-full font-medium ${isLight ? 'bg-amber-100 text-amber-600' : 'bg-amber-500/20 text-amber-400'}`}>
                                    {isHe ? 'לא עדכני' : 'stale'}
                                </span>
                            )}
                            {aiInsight && !aiLoading && (
                                <button
                                    onClick={() => { aiInsightRef.current = null; setAiInsight(null); setAiInsightStale(false); handleAiInsight(); }}
                                    title={isHe ? 'רענן ניתוח' : 'Refresh analysis'}
                                    className={`p-1 rounded transition-colors ${isLight ? 'text-purple-400 hover:text-purple-700 hover:bg-purple-100' : 'text-purple-500 hover:text-purple-300 hover:bg-purple-500/20'}`}
                                >
                                    <RotateCcw size={13} />
                                </button>
                            )}
                            <button
                                onClick={() => setAiModalOpen(false)}
                                className={`text-lg leading-none opacity-40 hover:opacity-80 transition-opacity ${isLight ? 'text-slate-600' : 'text-gray-300'}`}
                            >✕</button>
                        </div>
                    </div>
                    {/* Body */}
                    <div className="px-4 py-4 max-h-[80vh] overflow-y-auto custom-scrollbar scrollbar-right" dir="ltr">
                        <div dir={isHe ? 'rtl' : 'ltr'}>
                        {showAiLoadingSpinner && (
                            <div className="flex flex-col items-center justify-center py-10 space-y-4">
                                <div className="relative">
                                    <div className="w-16 h-16 border-4 border-purple-200 border-t-purple-600 rounded-full animate-spin" />
                                    <div className="absolute inset-0 flex items-center justify-center">
                                        <BrainCircuit size={24} className="text-purple-600 animate-pulse" />
                                    </div>
                                </div>
                                <p className={`text-sm animate-pulse ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                                    {isHe ? 'מנתח נתוני תקציב...' : 'Analyzing budget data...'}
                                </p>
                            </div>
                        )}
                        {aiError && !aiLoading && (
                            <div className="p-4 bg-red-500/10 border border-red-500/30 rounded-xl">
                                <div className="flex items-start gap-3">
                                    <div className="p-2 bg-red-500/20 rounded-full shrink-0">
                                        <AlertTriangle size={20} className="text-red-500" />
                                    </div>
                                    <div className="flex-1">
                                        <h3 className={`font-bold text-sm mb-1 ${isLight ? 'text-red-800' : 'text-red-200'}`}>
                                            {isHe ? 'שגיאה בניתוח' : 'Analysis Error'}
                                        </h3>
                                        <details className="text-xs opacity-70 cursor-pointer">
                                            <summary className="hover:opacity-100 transition-opacity">
                                                {isHe ? 'פרטים' : 'Details'}
                                            </summary>
                                            <pre className="mt-1 p-2 bg-black/20 rounded overflow-x-auto whitespace-pre-wrap">{aiError}</pre>
                                        </details>
                                    </div>
                                </div>
                            </div>
                        )}
                        {insightText && !aiLoading && (
                            <>
                                <InsightRenderer text={insightText} isLight={isLight} />
                                {suggestedRetirementAdj && (
                                    <div className={`mt-4 rounded-xl border p-3 ${isLight ? 'bg-slate-50 border-slate-200' : 'bg-white/5 border-white/10'}`}>
                                        <div className="flex items-center justify-between gap-2 mb-2">
                                            <div>
                                                <div className={`text-xs font-semibold ${isLight ? 'text-slate-700' : 'text-gray-200'}`}>
                                                    {isHe ? 'התאמות פרישה שה-AI ממלא' : 'AI retirement adjustments'}
                                                </div>
                                                <div className={`text-[10px] ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                                                    {isHe ? 'סכומים ריאליים במחירי היום. אינפלציה מוצגת בנפרד לפי שנה.' : 'Real amounts in today prices. Inflation is shown separately by year.'}
                                                </div>
                                            </div>
                                            <div className="flex items-center gap-1 shrink-0">
                                                {aiSuggestedInsight && aiSuggestedInsight !== aiInsight && (
                                                    <button
                                                        onClick={restoreAiRetirementAdj}
                                                        className={`px-2 py-1 rounded-md text-[10px] font-semibold border ${isLight ? 'border-purple-200 text-purple-700 hover:bg-purple-50' : 'border-purple-500/30 text-purple-300 hover:bg-purple-500/10'}`}
                                                    >
                                                        {isHe ? 'החזר AI' : 'Restore AI'}
                                                    </button>
                                                )}
                                                <button
                                                    onClick={editingRetirementAdj ? () => setEditingRetirementAdj(false) : startRetirementAdjEdit}
                                                    className={`px-2 py-1 rounded-md text-[10px] font-semibold border ${isLight ? 'border-slate-200 text-slate-600 hover:bg-white' : 'border-white/20 text-gray-300 hover:bg-white/10'}`}
                                                >
                                                    {editingRetirementAdj ? (isHe ? 'סגור' : 'Close') : (isHe ? 'ערוך ידנית' : 'Edit')}
                                                </button>
                                            </div>
                                        </div>
                                        {editingRetirementAdj && draftRetirementAdj && (
                                            <div className="space-y-3">
                                                {draftRetirementAdj.additions.length > 0 && (
                                                    <div>
                                                        <div className={`text-[11px] font-semibold mb-1 ${isLight ? 'text-slate-600' : 'text-gray-300'}`}>
                                                            {isHe ? 'הוצאות חדשות בפרישה' : 'New retirement expenses'}
                                                        </div>
                                                        <div className="space-y-2">
                                                            {draftRetirementAdj.additions.map((addition, idx) => (
                                                                <div key={`add-${idx}`} className={`rounded-lg border p-2 ${isLight ? 'bg-white border-slate-200' : 'bg-black/10 border-white/10'}`}>
                                                                    <div className={`text-xs font-semibold mb-2 ${isLight ? 'text-slate-700' : 'text-gray-200'}`}>
                                                                        {addition.label || (isHe ? 'תוספת פרישה' : 'Retirement addition')}
                                                                    </div>
                                                                    <div className="grid grid-cols-2 gap-2">
                                                                        <label className="block">
                                                                            <span className={`block text-[10px] mb-0.5 ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>{isHe ? 'סכום חודשי' : 'Monthly amount'}</span>
                                                                            <input
                                                                                type="number"
                                                                                value={addition.monthlyAmount ?? 0}
                                                                                onChange={e => updateRetirementAdjDraft('additions', idx, 'monthlyAmount', Number(e.target.value))}
                                                                                className={`w-full rounded-md border px-2 py-1 text-xs text-right ${isLight ? 'bg-white border-slate-200 text-slate-800' : 'bg-black/20 border-white/15 text-gray-100'}`}
                                                                            />
                                                                        </label>
                                                                        <label className="block">
                                                                            <span className={`block text-[10px] mb-0.5 ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>{isHe ? 'גידול שנתי מעבר לאינפלציה' : 'Annual growth beyond inflation'}</span>
                                                                            <input
                                                                                type="number"
                                                                                value={addition.annualGrowthPercent ?? 0}
                                                                                onChange={e => updateRetirementAdjDraft('additions', idx, 'annualGrowthPercent', Number(e.target.value))}
                                                                                className={`w-full rounded-md border px-2 py-1 text-xs text-right ${isLight ? 'bg-white border-slate-200 text-slate-800' : 'bg-black/20 border-white/15 text-gray-100'}`}
                                                                            />
                                                                        </label>
                                                                    </div>
                                                                    {addition.note && <div className={`text-[10px] mt-1.5 ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>{addition.note}</div>}
                                                                </div>
                                                            ))}
                                                        </div>
                                                    </div>
                                                )}

                                                {draftRetirementAdj.increases.length > 0 && (
                                                    <div>
                                                        <div className={`text-[11px] font-semibold mb-1 ${isLight ? 'text-slate-600' : 'text-gray-300'}`}>
                                                            {isHe ? 'הגדלות של סעיפים קיימים' : 'Existing expense increases'}
                                                        </div>
                                                        <div className="space-y-2">
                                                            {draftRetirementAdj.increases.map((increase, idx) => (
                                                                <div key={`inc-${idx}`} className={`rounded-lg border p-2 ${increase.source === 'suggested'
                                                                    ? (isLight ? 'bg-amber-50 border-amber-200' : 'bg-amber-500/10 border-amber-500/25')
                                                                    : (isLight ? 'bg-white border-slate-200' : 'bg-black/10 border-white/10')
                                                                }`}>
                                                                    <div className="flex items-center justify-between gap-2 mb-2">
                                                                        <div className={`text-xs font-semibold ${isLight ? 'text-slate-700' : 'text-gray-200'}`}>
                                                                            {increase.itemLabel || (isHe ? 'סעיף קיים' : 'Existing item')}
                                                                        </div>
                                                                        {increase.source === 'suggested' && (
                                                                            <span className={`text-[9px] px-1.5 py-0.5 rounded-full ${isLight ? 'bg-amber-100 text-amber-700' : 'bg-amber-500/20 text-amber-300'}`}>
                                                                                {isHe ? 'השלמה מומלצת' : 'Suggested'}
                                                                            </span>
                                                                        )}
                                                                    </div>
                                                                    <div className="grid grid-cols-3 gap-2">
                                                                        <label className="block">
                                                                            <span className={`block text-[10px] mb-0.5 ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>{isHe ? 'תוספת ₪' : 'Amount'}</span>
                                                                            <input
                                                                                type="number"
                                                                                value={increase.increaseAmount ?? ''}
                                                                                placeholder="0"
                                                                                onChange={e => updateRetirementAdjDraft('increases', idx, 'increaseAmount', e.target.value === '' ? undefined : Number(e.target.value))}
                                                                                className={`w-full rounded-md border px-2 py-1 text-xs text-right ${isLight ? 'bg-white border-slate-200 text-slate-800' : 'bg-black/20 border-white/15 text-gray-100'}`}
                                                                            />
                                                                        </label>
                                                                        <label className="block">
                                                                            <span className={`block text-[10px] mb-0.5 ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>{isHe ? 'אחוז מהסעיף' : 'Percent'}</span>
                                                                            <input
                                                                                type="number"
                                                                                value={increase.increasePercent ?? 0}
                                                                                onChange={e => updateRetirementAdjDraft('increases', idx, 'increasePercent', Number(e.target.value))}
                                                                                className={`w-full rounded-md border px-2 py-1 text-xs text-right ${isLight ? 'bg-white border-slate-200 text-slate-800' : 'bg-black/20 border-white/15 text-gray-100'}`}
                                                                            />
                                                                        </label>
                                                                        <label className="block">
                                                                            <span className={`block text-[10px] mb-0.5 ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>{isHe ? 'גידול שנתי' : 'Annual growth'}</span>
                                                                            <input
                                                                                type="number"
                                                                                value={increase.annualGrowthPercent ?? 0}
                                                                                onChange={e => updateRetirementAdjDraft('increases', idx, 'annualGrowthPercent', Number(e.target.value))}
                                                                                className={`w-full rounded-md border px-2 py-1 text-xs text-right ${isLight ? 'bg-white border-slate-200 text-slate-800' : 'bg-black/20 border-white/15 text-gray-100'}`}
                                                                            />
                                                                        </label>
                                                                    </div>
                                                                    {increase.note && <div className={`text-[10px] mt-1.5 ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>{increase.note}</div>}
                                                                </div>
                                                            ))}
                                                        </div>
                                                    </div>
                                                )}

                                                {retirementAdjDraftError && (
                                                    <div className="text-[10px] text-red-400">{retirementAdjDraftError}</div>
                                                )}
                                                <div className="flex items-center justify-between gap-2">
                                                    <div className={`text-[10px] ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                                                        {isHe ? 'אם יש תוספת ₪ היא קובעת. אם היא ריקה, האחוז יחושב מהסעיף.' : 'Amount wins. If empty, percent is calculated from the item.'}
                                                    </div>
                                                    <button
                                                        onClick={saveRetirementAdjEdit}
                                                        className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-purple-600 text-white hover:bg-purple-700"
                                                    >
                                                        {isHe ? 'שמור התאמות' : 'Save'}
                                                    </button>
                                                </div>
                                            </div>
                                        )}
                                    </div>
                                )}
                            </>
                        )}
                        {!aiLoading && !aiError && !aiInsight && (
                            <div className="flex flex-col items-center justify-center py-10 text-center space-y-4">
                                <div className={`p-4 rounded-full ${isLight ? 'bg-purple-100' : 'bg-purple-900/30'}`}>
                                    <BrainCircuit size={40} className="text-purple-500" />
                                </div>
                                <div>
                                    <h3 className={`text-base font-semibold mb-1 ${isLight ? 'text-slate-800' : 'text-white'}`}>
                                        {isHe ? 'ניתוח AI לתקציב' : 'AI Budget Analysis'}
                                    </h3>
                                    <p className={`text-sm max-w-xs mx-auto ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                                        {isHe ? 'קבל תובנות מותאמות אישית על התקציב שלך והמלצות לחיסכון.' : 'Get personalized insights on your budget and savings recommendations.'}
                                    </p>
                                </div>
                                <button
                                    onClick={handleAiInsight}
                                    disabled={totalMonthly === 0}
                                    className="flex items-center gap-2 px-6 py-2 bg-gradient-to-r from-purple-600 to-blue-600 hover:from-purple-500 hover:to-blue-500 text-white rounded-full font-medium shadow-lg transition-all disabled:opacity-40"
                                >
                                    <Sparkles size={16} />
                                    {isHe ? 'נתח עכשיו' : 'Analyze Now'}
                                </button>
                            </div>
                        )}
                        </div>
                    </div>
                </div>
            )}
        </div>

        {showStats && (
            <Suspense fallback={null}>
                <BudgetStatsModal
                    isOpen={true}
                    onClose={() => setShowStats(false)}
                    items={items}
                    inputs={inputs}
                    results={results}
                    inflationRate={inflationRate}
                    showInflation={showInflation}
                    isLight={isLight}
                    isHe={isHe}
                    currency={currency}
                    t={t}
                    sliderConsumed={sliderConsumed}
                    setSliderConsumed={setSliderConsumed}
                    retirementAdj={effectiveRetirementAdj}
                    showRetirementMode={showRetirementMode}
                    setShowRetirementMode={setShowRetirementMode}
                    isRetirementModeManual={retirementModeByYear[selectedYear] !== undefined}
                    getResolvedItemsForYear={getResolvedItemsForYear}
                    retirementModeByYear={retirementModeByYear}
                    defaultRetirementModeStartYear={defaultRetirementModeStartYear}
                    retirementEndYear={retirementEndYear}
                />
            </Suspense>
        )}
        {showFixedVar && (
            <Suspense fallback={null}>
                <FixedVarModal
                    isOpen={true}
                    onClose={() => setShowFixedVar(false)}
                    items={items}
                    isHe={isHe}
                    isLight={isLight}
                    currency={currency}
                    maxYear={retirementEndYear}
                    initialYear={selectedYear}
                    aiProvider={aiProvider}
                    aiModel={aiModel}
                    apiKeyOverride={apiKeyOverride}
                    LocationSuggestModal={LocationSuggestModal}
                    results={results}
                    inputs={inputs}
                    retirementAdj={effectiveRetirementAdj}
                    retirementModeByYear={retirementModeByYear}
                    defaultRetirementModeStartYear={defaultRetirementModeStartYear}
                    retirementEndYear={retirementEndYear}
                    getResolvedItemsForYear={getResolvedItemsForYear}
                    onAddToRetirementPlan={handleAddTripToRetirementPlan}
                />
            </Suspense>
        )}
        {showDirectLocations && (
            <Suspense fallback={null}>
                <LocationSuggestModal
                    isOpen={true}
                    onClose={() => setShowDirectLocations(false)}
                    availableAmount={Math.max(0, directSpare + directVariableMonthly)}
                    userMonthlyCost={totalMonthly}
                    monthlySavingsAmount={directSpare}
                    withdrawalMonthlyAmount={target || 0}
                    year={selectedYear}
                    currency={currency}
                    isHe={isHe}
                    isLight={isLight}
                    aiProvider={aiProvider}
                    aiModel={aiModel}
                    apiKeyOverride={apiKeyOverride}
                    onAddToRetirementPlan={handleAddTripToRetirementPlan}
                />
            </Suspense>
        )}
        </>
    );
}
