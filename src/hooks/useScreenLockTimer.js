import { useCallback, useEffect, useRef } from 'react';

const ACTIVITY_EVENTS = ['mousemove', 'mousedown', 'keydown', 'scroll', 'touchstart', 'click', 'input'];
const ACTIVITY_THROTTLE_MS = 1000;

export function useScreenLockTimer({ timeoutMinutes = 2, enabled = true, onLock }) {
    const timerRef = useRef(null);
    const lastResetRef = useRef(0);

    const resetTimer = useCallback(() => {
        if (timerRef.current) clearTimeout(timerRef.current);
        if (!enabled) return;

        lastResetRef.current = Date.now();
        timerRef.current = setTimeout(() => {
            onLock?.();
        }, timeoutMinutes * 60 * 1000);
    }, [enabled, onLock, timeoutMinutes]);

    useEffect(() => {
        if (!enabled) {
            if (timerRef.current) clearTimeout(timerRef.current);
            return undefined;
        }

        const handleActivity = () => {
            const now = Date.now();
            if (now - lastResetRef.current < ACTIVITY_THROTTLE_MS) return;
            resetTimer();
        };

        ACTIVITY_EVENTS.forEach(event => window.addEventListener(event, handleActivity, { capture: true, passive: true }));
        resetTimer();

        return () => {
            ACTIVITY_EVENTS.forEach(event => window.removeEventListener(event, handleActivity, { capture: true }));
            if (timerRef.current) clearTimeout(timerRef.current);
        };
    }, [enabled, resetTimer]);

    return { resetTimer };
}
