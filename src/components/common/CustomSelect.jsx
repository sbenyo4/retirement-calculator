import React, { useState, useRef, useEffect, useLayoutEffect } from 'react';
import { createPortal } from 'react-dom';
import { useTheme } from '../../contexts/ThemeContext';
import { ChevronDown } from 'lucide-react';

const GAP = 4;
const SCREEN_MARGIN = 8;

/** Where the list goes: under the field, or above it when the options fit better there, as tall as the screen allows. */
function placeList(field, listHeight) {
    const below = window.innerHeight - field.bottom - GAP - SCREEN_MARGIN;
    const above = field.top - GAP - SCREEN_MARGIN;
    const upward = listHeight > below && above > below;
    return {
        left: field.left,
        width: field.width,
        maxHeight: Math.max(0, upward ? above : below),
        ...(upward ? { bottom: window.innerHeight - field.top + GAP } : { top: field.bottom + GAP }),
    };
}

export function CustomSelect({ value, onChange, options, className = "", disabled = false, placeholder }) {
    const { theme } = useTheme();
    const isLight = theme === 'light';
    const [isOpen, setIsOpen] = useState(false);
    const [activeIndex, setActiveIndex] = useState(-1);
    const containerRef = useRef(null);
    const listRef = useRef(null);
    const popupRef = useRef(null);
    const [place, setPlace] = useState(null);

    // Close on click outside (only listen while dropdown is open)
    useEffect(() => {
        if (!isOpen) return;
        function handleClickOutside(event) {
            if (containerRef.current && !containerRef.current.contains(event.target) && !popupRef.current?.contains(event.target)) {
                setIsOpen(false);
            }
        }
        document.addEventListener("mousedown", handleClickOutside);
        return () => document.removeEventListener("mousedown", handleClickOutside);
    }, [isOpen]);

    useEffect(() => {
        setIsOpen(false);
    }, [value]);

    useEffect(() => {
        if (isOpen) {
            const idx = options.findIndex(opt => opt.value === value);
            setActiveIndex(idx >= 0 ? idx : 0);
        }
    }, [isOpen, options, value]);

    // The list is drawn over the whole page, so no panel can cover or cut it; it follows the field on scroll
    useLayoutEffect(() => {
        if (!isOpen) return undefined;
        const update = () => {
            if (!containerRef.current || !popupRef.current) return;
            setPlace({
                ...placeList(containerRef.current.getBoundingClientRect(), popupRef.current.scrollHeight + 2),
                direction: getComputedStyle(containerRef.current).direction,
            });
        };
        const onScroll = (event) => { if (!popupRef.current?.contains(event.target)) update(); };
        update();
        window.addEventListener('resize', update);
        window.addEventListener('scroll', onScroll, true);
        return () => {
            window.removeEventListener('resize', update);
            window.removeEventListener('scroll', onScroll, true);
            setPlace(null);
        };
    }, [isOpen, options.length]);

    const placed = place !== null;
    useLayoutEffect(() => {
        if (placed) listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest' });
    }, [placed]);

    const selectedOption = options.find(opt => opt.value === value);

    const selectOption = (optionValue, event) => {
        event?.preventDefault();
        event?.stopPropagation();
        onChange(optionValue);
        setIsOpen(false);
    };

    const handleTriggerKeyDown = (event) => {
        if (disabled || !options.length) return;
        if (event.key === 'Escape') {
            if (isOpen) {
                event.preventDefault();
                event.stopPropagation();
                setIsOpen(false);
            }
            return;
        }
        if (event.key === 'ArrowDown') {
            event.preventDefault();
            if (!isOpen) { setIsOpen(true); return; }
            setActiveIndex(i => {
                const next = (i + 1) % options.length;
                listRef.current?.children[next]?.scrollIntoView({ block: 'nearest' });
                return next;
            });
            return;
        }
        if (event.key === 'ArrowUp') {
            event.preventDefault();
            if (!isOpen) { setIsOpen(true); return; }
            setActiveIndex(i => {
                const next = (i - 1 + options.length) % options.length;
                listRef.current?.children[next]?.scrollIntoView({ block: 'nearest' });
                return next;
            });
            return;
        }
        if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            if (!isOpen) {
                setIsOpen(true);
            } else if (activeIndex >= 0 && options[activeIndex]) {
                selectOption(options[activeIndex].value, event);
            }
        }
    };

    const renderOptionContent = (option, textClass) => (
        <span className="flex min-w-0 items-center gap-2">
            {option?.icon && <span className="shrink-0">{option.icon}</span>}
            <span className={textClass}>{option ? option.label : (placeholder || "")}</span>
        </span>
    );

    // Theme styles
    // Dark mode: using bg-black/20 and border-white/50 to match standard inputs exactly as requested
    const bgColor = isLight ? 'bg-white' : 'bg-black/20';
    const borderColor = isLight ? 'border-slate-400' : 'border-white/50';
    const textColor = isLight ? 'text-gray-900' : 'text-white';

    // Dropdown List styles
    // User requested "Thin frame around options"
    const dropdownBg = isLight ? 'bg-white' : 'bg-slate-800';
    const dropdownBorder = isLight ? 'border border-slate-400' : 'border border-white/30';
    const hoverColor = isLight ? 'hover:bg-blue-50' : 'hover:bg-white/10';
    const selectedItemBg = isLight ? 'bg-blue-100' : 'bg-blue-900/40';

    return (
        <div className={`relative ${className}`} ref={containerRef}>
            {/* TRIGGER BUTTON */}
            <button
                type="button"
                aria-haspopup="listbox"
                aria-expanded={isOpen}
                onMouseDown={(event) => {
                    event.stopPropagation();
                }}
                onClick={(event) => {
                    event.stopPropagation();
                    if (!disabled) setIsOpen(!isOpen);
                }}
                onKeyDown={handleTriggerKeyDown}
                disabled={disabled}
                className={`w-full flex items-center justify-between rounded px-2 py-1.5 text-sm transition-all
                    ${bgColor} ${textColor} border ${borderColor}
                    ${disabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer hover:border-blue-400'}
                    focus:outline-none focus:ring-2 focus:ring-blue-500
                `}
            >
                {renderOptionContent(selectedOption, 'truncate')}
                <ChevronDown size={14} className={`opacity-70 flex-shrink-0 ms-1 ${isLight ? 'text-gray-500' : 'text-gray-400'}`} />
            </button>

            {/* DROPDOWN LIST */}
            {isOpen && createPortal(
                <div
                    ref={popupRef}
                    style={place || { top: 0, left: 0, visibility: 'hidden' }}
                    onMouseDown={(event) => event.stopPropagation()}
                    onClick={(event) => event.stopPropagation()}
                    className={`fixed z-[1000000] rounded-lg shadow-xl overflow-x-hidden overflow-y-auto custom-scrollbar scrollbar-right
                    ${dropdownBg} ${dropdownBorder} text-xs
                    [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-track]:bg-transparent
            ${isLight ? '[&::-webkit-scrollbar-thumb]:bg-gray-300 hover:[&::-webkit-scrollbar-thumb]:bg-gray-400' : '[&::-webkit-scrollbar-thumb]:bg-white/20 hover:[&::-webkit-scrollbar-thumb]:bg-white/30'}
                `}>
            <div className="py-1" role="listbox" ref={listRef}>
                {options.map((option, idx) => (
                    <div
                        key={option.value}
                        role="option"
                        aria-selected={option.value === value}
                        onMouseEnter={() => setActiveIndex(idx)}
                        onMouseDown={(event) => selectOption(option.value, event)}
                        onClick={(event) => {
                            event.preventDefault();
                            event.stopPropagation();
                        }}
                        className={`px-3 py-2 cursor-pointer transition-colors
                                    ${textColor} ${hoverColor}
                                    ${option.value === value ? selectedItemBg : (idx === activeIndex ? (isLight ? 'bg-blue-50' : 'bg-white/10') : '')}
                                `}
                    >
                        {renderOptionContent(option, 'min-w-0 break-words')}
                    </div>
                ))}
            </div>
        </div>,
        document.body
    )}
        </div>
    );
}
