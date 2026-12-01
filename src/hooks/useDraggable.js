import { useState, useEffect, useRef, useCallback, useMemo } from 'react';

let topZ = 10000;
let nextInstanceId = 1;
const activeStack = [];

/**
 * Makes a modal draggable from its header.
 *
 * Usage:
 *   const { dragStyle, overlayStyle, onDragMouseDown, bringToFront } = useDraggable(isOpen);
 *   // Apply overlayStyle to the fixed overlay (provides z-index)
 *   // Apply dragStyle to the modal container (provides transform)
 *   // Apply onDragMouseDown + cursor-grab class to the header div
 *   // Call bringToFront() on overlay mousedown to promote this window
 *
 * Position resets to center whenever isOpen changes to true.
 * When nested modals are open, only the topmost non-floating modal can be dragged.
 */
export function useDraggable(isOpen, options = {}) {
    const isFloating = Boolean(options.floating);
    const instanceIdRef = useRef(null);
    if (instanceIdRef.current === null) {
        instanceIdRef.current = nextInstanceId++;
    }
    const [pos, setPos] = useState({ x: 0, y: 0 });
    const [zIndex, setZIndex] = useState(topZ);
    const posRef      = useRef({ x: 0, y: 0 });
    const dragging    = useRef(false);
    const origin      = useRef({ x: 0, y: 0 });
    const boundsRef   = useRef(null);
    const onEscapeRef = useRef(options.onEscape);
    onEscapeRef.current = options.onEscape;

    // Reset to center, claim top z-index, and track active modal stack
    useEffect(() => {
        if (!isOpen) return;
        const id = instanceIdRef.current;
        const zero = { x: 0, y: 0 };
        setPos(zero);
        posRef.current = zero;
        topZ += 1;
        setZIndex(topZ);
        if (!isFloating) {
            const existingIdx = activeStack.indexOf(id);
            if (existingIdx !== -1) activeStack.splice(existingIdx, 1);
            activeStack.push(id);
            const onKeyDown = (e) => {
                if (e.key !== 'Escape' || e.defaultPrevented) return;
                if (activeStack.length > 0 && activeStack[activeStack.length - 1] !== id) return;
                if (onEscapeRef.current) {
                    e.preventDefault();
                    e.stopPropagation();
                    onEscapeRef.current();
                }
            };
            window.addEventListener('keydown', onKeyDown);
            return () => {
                window.removeEventListener('keydown', onKeyDown);
                const idx = activeStack.indexOf(id);
                if (idx !== -1) activeStack.splice(idx, 1);
            };
        }
    }, [isOpen, isFloating]);

    const clampPos = useCallback((p) => {
        if (!options.constrainToViewport || !boundsRef.current) return p;
        const { width, height } = boundsRef.current;
        const margin = options.viewportMargin ?? 12;
        const maxX = Math.max(0, (window.innerWidth - width) / 2 - margin);
        const maxY = Math.max(0, (window.innerHeight - height) / 2 - margin);
        return {
            x: Math.min(maxX, Math.max(-maxX, p.x)),
            y: Math.min(maxY, Math.max(-maxY, p.y)),
        };
    }, [options.constrainToViewport, options.viewportMargin]);

    const dragCleanupRef = useRef(null);

    // Clean up any active drag listeners on unmount or when modal closes
    useEffect(() => {
        if (!isOpen) {
            dragCleanupRef.current?.();
        }
    }, [isOpen]);

    useEffect(() => () => {
        dragCleanupRef.current?.();
    }, []);

    const bringToFront = useCallback(() => {
        if (!isFloating && activeStack.length > 0 && activeStack[activeStack.length - 1] !== instanceIdRef.current) {
            return;
        }
        topZ += 1;
        setZIndex(topZ);
    }, [isFloating]);

    const onDragMouseDown = useCallback((e) => {
        // Don't allow dragging an underlying modal when another modal is open above it
        if (!isFloating && activeStack.length > 0 && activeStack[activeStack.length - 1] !== instanceIdRef.current) {
            return;
        }
        // Don't hijack clicks on interactive elements inside the header
        if (e.target.closest(
            'button, input, select, textarea, a, label, [role="switch"], [role="slider"]'
        )) return;
        e.preventDefault();
        e.stopPropagation();
        bringToFront();
        const modal = e.currentTarget.closest('[data-draggable-modal]');
        if (modal) {
            const rect = modal.getBoundingClientRect();
            boundsRef.current = { width: rect.width, height: rect.height };
        }
        dragCleanupRef.current?.();
        dragging.current = true;
        origin.current = {
            x: e.clientX - posRef.current.x,
            y: e.clientY - posRef.current.y,
        };

        let rafId = null;
        const onMove = (ev) => {
            if (!dragging.current) return;
            const p = {
                x: ev.clientX - origin.current.x,
                y: ev.clientY - origin.current.y,
            };
            posRef.current = clampPos(p);
            if (rafId) return;
            rafId = requestAnimationFrame(() => {
                rafId = null;
                setPos({ ...posRef.current });
            });
        };
        const cleanup = () => {
            dragging.current = false;
            document.removeEventListener('mousemove', onMove);
            document.removeEventListener('mouseup', cleanup);
            if (rafId) { cancelAnimationFrame(rafId); rafId = null; }
            dragCleanupRef.current = null;
        };
        dragCleanupRef.current = cleanup;
        document.addEventListener('mousemove', onMove);
        document.addEventListener('mouseup', cleanup);
    }, [bringToFront, isFloating, clampPos]);

    const dragStyle = useMemo(() => ({ transform: `translate(${pos.x}px, ${pos.y}px)` }), [pos.x, pos.y]);
    const overlayStyle = useMemo(() => ({ zIndex }), [zIndex]);

    return {
        dragStyle,
        overlayStyle,
        bringToFront,
        onDragMouseDown,
    };
}
