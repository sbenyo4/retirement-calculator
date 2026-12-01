import React, { createContext, useContext, useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { auth, googleProvider } from '../firebase';
import { signInWithPopup, signOut, onAuthStateChanged, setPersistence, inMemoryPersistence, reauthenticateWithPopup } from 'firebase/auth';
import { migrateFromLocalStorage } from '../utils/db';
import { resetReminderSession } from '../hooks/useReminders';

const AuthContext = createContext();

export function useAuth() {
    return useContext(AuthContext);
}

export function AuthProvider({ children }) {
    const [currentUser, setCurrentUser] = useState(null);
    const [loading, setLoading] = useState(true);
    const lastAuthUidRef = useRef(undefined);
    const wasAuthenticatedRef = useRef(false);
    const unsubscribeRef = useRef(null);

    const login = useCallback(async () => {
        googleProvider.setCustomParameters({
            prompt: 'select_account'
        });
        // Every explicit login starts a fresh reminder-popup session before auth state updates.
        resetReminderSession();
        const result = await signInWithPopup(auth, googleProvider);

        return result;
    }, []);

    const logout = useCallback(() => {
        return signOut(auth);
    }, []);

    const reauthenticateWithGoogle = useCallback(async () => {
        if (!auth.currentUser) throw new Error('Not signed in');
        googleProvider.setCustomParameters({
            prompt: 'select_account',
            ...(auth.currentUser.email ? { login_hint: auth.currentUser.email } : {})
        });
        return reauthenticateWithPopup(auth.currentUser, googleProvider);
    }, []);

    useEffect(() => {
        let cancelled = false;

        // Force login on every page load — no persisted sessions survive a refresh.
        setPersistence(auth, inMemoryPersistence)
            .then(() => signOut(auth))
            .catch(() => {})
            .finally(() => {
                if (cancelled) return;

                const unsubscribe = onAuthStateChanged(auth, async (user) => {
                    if (cancelled) return;
                    const nextUid = user?.uid || null;
                    const becameAuthenticated = !wasAuthenticatedRef.current && !!user;
                    if (lastAuthUidRef.current !== nextUid || becameAuthenticated) {
                        // Reset reminder session when auth identity changes OR when a fresh login occurs.
                        resetReminderSession();
                        lastAuthUidRef.current = nextUid;
                    }
                    wasAuthenticatedRef.current = !!user;

                    if (user) {
                        setLoading(true);
                        try {
                            await migrateFromLocalStorage(user.uid);
                        } catch (err) {
                            console.error('Migration from localStorage failed:', err);
                        }
                        if (cancelled) return;
                    }

                    setCurrentUser(user);
                    setLoading(false);
                });

                // Store unsubscribe for cleanup — but since this is inside a promise
                // chain we can't return it directly, so attach to a ref.
                unsubscribeRef.current = unsubscribe;
            });

        return () => {
            cancelled = true;
            unsubscribeRef.current?.();
            unsubscribeRef.current = null;
        };
    }, []);

    const value = useMemo(() => ({
        currentUser,
        login,
        logout,
        reauthenticateWithGoogle
    }), [currentUser, login, logout, reauthenticateWithGoogle]);

    return (
        <AuthContext.Provider value={value}>
            {loading ? (
                <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-gray-900 to-blue-900 text-blue-100">
                    <div className="flex flex-col items-center gap-3">
                        <div className="h-9 w-9 rounded-full border-2 border-blue-400 border-r-transparent animate-spin" />
                    </div>
                </div>
            ) : children}
        </AuthContext.Provider>
    );
}
