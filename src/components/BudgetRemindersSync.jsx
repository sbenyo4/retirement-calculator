import { useEffect, useRef } from 'react';
import { onBudgetItemsSnapshot } from '../utils/db';
import { syncComponentReminders } from '../hooks/useReminders';
import { isBudgetItemPaused, toMonthly } from '../utils/budgetMonthly';

export function BudgetRemindersSync({ uid, onMonthlyBudget }) {
    const bootstrappedRef = useRef(false);

    useEffect(() => {
        if (!uid) {
            bootstrappedRef.current = false;
            return;
        }

        const unsubscribe = onBudgetItemsSnapshot(uid, async (budgetSnap) => {
            try {
                const items = Array.isArray(budgetSnap?.items) ? budgetSnap.items : [];
                onMonthlyBudget?.(items.reduce((total, item) =>
                    !item || isBudgetItemPaused(item) ? total : total + toMonthly(item), 0));
                const budgetReminders = items
                    .filter(i => i?.enabled !== false && i?.reminder?.date)
                    .map(i => ({
                        id: String(i.id),
                        label: i.label || i.title || i.id,
                        reminder: {
                            date: i.reminder.date,
                            text: i.reminder.text || '',
                            ...(i.reminder.recurring ? {
                                recurring: true,
                                recurringType: i.reminder.recurringType,
                                ...(i.reminder.recurringDay !== undefined ? { recurringDay: i.reminder.recurringDay } : {}),
                                ...(i.reminder.recurringInterval !== undefined ? { recurringInterval: i.reminder.recurringInterval } : {}),
                            } : {}),
                        },
                    }));

                syncComponentReminders('budget', budgetReminders, bootstrappedRef.current);
                bootstrappedRef.current = true;
            } catch (err) {
                console.error('[BudgetRemindersSync] Failed:', err);
            }
        });

        return () => unsubscribe?.();
    }, [uid, onMonthlyBudget]);

    return null;
}
