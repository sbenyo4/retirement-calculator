import { useState, useMemo, useEffect, useRef } from 'react';
import { projectCurrentPensionSource } from '../../utils/pensionCalculator';
import { getCurrentAssetLabel, getTodayDateString, getCurrentAssetEditKey, buildCalculatedSourceDraft } from './pensionSourceUtils';

export function useCurrentAssetEditor({
    language, effectiveOfficialRetirementAge, inputs, pensionInterestRate, setIncomeSourcesTracked,
}) {
    const createCurrentAssetDraft = (kind = 'pension') => {
        const isPension = kind === 'pension';
        return {
            id: `current_asset_${Date.now()}`,
            type: isPension ? 'pension' : 'capital',
            name: getCurrentAssetLabel(kind, language),
            nameEn: getCurrentAssetLabel(kind, 'en'),
            amount: 0,
            startAge: effectiveOfficialRetirementAge,
            endAge: isPension ? Math.max(effectiveOfficialRetirementAge + 20, 87) : null,
            isTaxable: isPension,
            isLumpSum: !isPension,
            enabled: true,
            isEditable: true,
            autoCalculated: true,
            currentAsset: {
                kind,
                balance: 0,
                coefficient: '',
                targetAnnuity: '',
                returnRate: '',
                asOfDate: getTodayDateString(),
                ageAtDate: inputs.currentAge ?? ''
            }
        };
    };
    const [currentAssetDraft, setCurrentAssetDraft] = useState(null);
    const [currentAssetEditBaseline, setCurrentAssetEditBaseline] = useState(null);
    const currentAssetFormRef = useRef(null);
    const shouldScrollToCurrentAssetFormRef = useRef(false);
    const currentAssetPreview = useMemo(() => currentAssetDraft
        ? projectCurrentPensionSource(currentAssetDraft, inputs.currentAge, effectiveOfficialRetirementAge, pensionInterestRate)
        : null,
    [currentAssetDraft, inputs.currentAge, effectiveOfficialRetirementAge, pensionInterestRate]);
    const currentAssetCanSave = useMemo(() => !currentAssetDraft || currentAssetDraft.id.startsWith('current_asset_') ||
        getCurrentAssetEditKey(currentAssetDraft) !== getCurrentAssetEditKey(currentAssetEditBaseline),
    [currentAssetDraft, currentAssetEditBaseline]);
    const openCurrentAssetForm = (kind) => {
        setCurrentAssetEditBaseline(null);
        setCurrentAssetDraft(createCurrentAssetDraft(kind));
    };
    const editCurrentAssetSource = (source) => {
        const draft = buildCalculatedSourceDraft(source, pensionInterestRate, inputs.currentAge);
        shouldScrollToCurrentAssetFormRef.current = true;
        setCurrentAssetEditBaseline(draft);
        setCurrentAssetDraft(draft);
    };
    useEffect(() => {
        if (!currentAssetDraft || !shouldScrollToCurrentAssetFormRef.current) return;

        shouldScrollToCurrentAssetFormRef.current = false;
        requestAnimationFrame(() => {
            currentAssetFormRef.current?.scrollIntoView({
                behavior: 'smooth',
                block: 'nearest'
            });
        });
    }, [currentAssetDraft]);
    const addCalculatedCurrentAsset = () => {
        if (!currentAssetPreview?.amount && !currentAssetPreview?.providentAnnuityAmount) return;
        const {
            projectedBalance: _projectedBalance,
            appliedCoefficient: _appliedCoefficient,
            appliedReturnRate: _appliedReturnRate,
            coefficientCalculated: _coefficientCalculated,
            autoCalculated: _autoCalculated,
            ...source
        } = currentAssetPreview;
        const calculatedSource = {
            ...source,
            calculated: true,
            ...(source.type === 'pension' && currentAssetPreview.appliedCoefficient
                ? { pensionCoefficient: currentAssetPreview.appliedCoefficient }
                : {}),
            id: source.id.startsWith('current_asset_') ? `income_${Date.now()}` : source.id
        };
        setIncomeSourcesTracked(prev => source.id.startsWith('current_asset_')
            ? [...prev, calculatedSource]
            : prev.map(existing => existing.id === source.id ? calculatedSource : existing));
        setCurrentAssetDraft(null);
        setCurrentAssetEditBaseline(null);
    };

    return {
        editCurrentAssetSource, openCurrentAssetForm, currentAssetDraft, currentAssetPreview,
        currentAssetFormRef, currentAssetCanSave, setCurrentAssetDraft, addCalculatedCurrentAsset,
        setCurrentAssetEditBaseline,
    };
}
