import React, { useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, Minus, Plus, RotateCcw } from 'lucide-react';
import { AppPillButton } from './AppPillButton';
import {
  AppPillSegmentedControl,
  type AppSegmentOption,
} from './AppPillSegmentedControl';
import { AppPillSwitch } from './AppPillSwitch';
import { AppSheet } from './AppSheet';
import { SurfaceTile } from './SurfaceTile';

export interface CustomizationStepperField {
  label?: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  onChange: (next: number) => void;
}

export interface CustomizationSectionItem {
  id: string;
  label: string;
  description?: string;
  visible: boolean;
  onToggleVisible: (visible: boolean) => void;
  stepper?: CustomizationStepperField;
}

export type CustomizationControlItem =
  | {
      kind: 'toggle';
      id: string;
      label: string;
      description?: string;
      checked: boolean;
      onChange: (checked: boolean) => void;
    }
  | {
      kind: 'stepper';
      id: string;
      label: string;
      description?: string;
      value: number;
      min: number;
      max: number;
      step?: number;
      unit?: string;
      onChange: (next: number) => void;
    }
  | {
      kind: 'segmented';
      id: string;
      label: string;
      description?: string;
      value: string;
      options: readonly AppSegmentOption<string>[];
      onChange: (value: string) => void;
    };

export interface AppCustomizationSheetProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  sections?: readonly CustomizationSectionItem[];
  onMoveSection?: (id: string, direction: 'up' | 'down') => void;
  extraControls?: readonly CustomizationControlItem[];
  onResetDefaults?: () => void;
  'data-testid'?: string;
}

function useIsDesktopDrawer(): boolean {
  const [isDesktop, setIsDesktop] = useState<boolean>(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(min-width: 768px)').matches
      : true,
  );

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const mq = window.matchMedia('(min-width: 768px)');
    const onChange = () => setIsDesktop(mq.matches);
    onChange();
    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', onChange);
      return () => mq.removeEventListener('change', onChange);
    }
    return undefined;
  }, []);

  return isDesktop;
}

const StepperControl: React.FC<{
  labelContext: string;
  stepper: CustomizationStepperField;
}> = ({ labelContext, stepper }) => {
  const step = stepper.step ?? 1;
  const atMin = stepper.value <= stepper.min;
  const atMax = stepper.value >= stepper.max;

  return (
    <div className="flex items-center justify-between gap-2 pt-2 border-t border-[var(--hairline-border)]">
      <span className="text-xs font-medium text-[var(--text-secondary)]">
        {stepper.label ?? 'Items shown'}
      </span>
      <div className="inline-flex items-center gap-1.5">
        <AppPillButton
          size="xs"
          shape="circle"
          variant="subtle"
          disabled={atMin}
          aria-label={`Decrease ${labelContext}`}
          onClick={() =>
            stepper.onChange(Math.max(stepper.min, stepper.value - step))
          }
        >
          <Minus className="h-3.5 w-3.5" aria-hidden="true" />
        </AppPillButton>
        <span className="min-w-[3.25rem] text-center font-mono text-xs font-semibold tabular-nums text-[var(--text-primary)]">
          {stepper.value}
          {stepper.unit ? ` ${stepper.unit}` : ''}
        </span>
        <AppPillButton
          size="xs"
          shape="circle"
          variant="subtle"
          disabled={atMax}
          aria-label={`Increase ${labelContext}`}
          onClick={() =>
            stepper.onChange(Math.min(stepper.max, stepper.value + step))
          }
        >
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
        </AppPillButton>
      </div>
    </div>
  );
};

/**
 * Reusable declarative customization sheet (`<AppCustomizationSheet>`).
 * Supports reorderable section visibility + inline counts plus standalone
 * toggles, steppers, and segmented preferences with immediate persistence.
 */
export const AppCustomizationSheet: React.FC<AppCustomizationSheetProps> = ({
  isOpen,
  onClose,
  title,
  subtitle = 'Choose what appears and how much detail to show.',
  sections = [],
  onMoveSection,
  extraControls = [],
  onResetDefaults,
  'data-testid': dataTestId = 'app-customization-sheet',
}) => {
  const isDesktop = useIsDesktopDrawer();

  return (
    <AppSheet
      isOpen={isOpen}
      onClose={onClose}
      placement={isDesktop ? 'right' : 'bottom'}
      size="md"
      title={title}
      subtitle={subtitle}
      footer={
        <div className="flex w-full items-center justify-between gap-3">
          {onResetDefaults ? (
            <AppPillButton
              variant="ghost"
              size="sm"
              leftIcon={<RotateCcw className="h-3.5 w-3.5" />}
              onClick={onResetDefaults}
              data-testid={`${dataTestId}-reset`}
            >
              Reset Defaults
            </AppPillButton>
          ) : (
            <span />
          )}
          <AppPillButton
            variant="primary"
            size="sm"
            onClick={onClose}
            data-testid={`${dataTestId}-done`}
          >
            Done
          </AppPillButton>
        </div>
      }
    >
      <div className="space-y-4" data-testid={dataTestId}>
        {sections.length > 0 && (
          <div className="space-y-2.5">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              Sections &amp; Order
            </h3>
            {sections.map((section, idx) => (
              <SurfaceTile
                key={section.id}
                padding="sm"
                className="space-y-2.5"
                data-testid={`customizer-section-${section.id}`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium text-[var(--text-primary)]">
                      {section.label}
                    </div>
                    {section.description && (
                      <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                        {section.description}
                      </p>
                    )}
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5">
                    {onMoveSection && (
                      <>
                        <AppPillButton
                          size="xs"
                          shape="circle"
                          variant="ghost"
                          disabled={idx === 0}
                          aria-label={`Move ${section.label} up`}
                          onClick={() => onMoveSection(section.id, 'up')}
                        >
                          <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
                        </AppPillButton>
                        <AppPillButton
                          size="xs"
                          shape="circle"
                          variant="ghost"
                          disabled={idx === sections.length - 1}
                          aria-label={`Move ${section.label} down`}
                          onClick={() => onMoveSection(section.id, 'down')}
                        >
                          <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
                        </AppPillButton>
                      </>
                    )}
                    <AppPillSwitch
                      variant="inline"
                      label={section.label}
                      checked={section.visible}
                      onChange={section.onToggleVisible}
                      className="[&>label]:sr-only"
                      data-testid={`customizer-toggle-${section.id}`}
                    />
                  </div>
                </div>

                {section.visible && section.stepper && (
                  <StepperControl
                    labelContext={section.label}
                    stepper={section.stepper}
                  />
                )}
              </SurfaceTile>
            ))}
          </div>
        )}

        {extraControls.length > 0 && (
          <div className="space-y-2.5">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              Preferences
            </h3>
            {extraControls.map((ctrl) => {
              if (ctrl.kind === 'toggle') {
                return (
                  <AppPillSwitch
                    key={ctrl.id}
                    variant="card"
                    label={ctrl.label}
                    description={ctrl.description}
                    checked={ctrl.checked}
                    onChange={ctrl.onChange}
                  />
                );
              }
              if (ctrl.kind === 'stepper') {
                return (
                  <SurfaceTile key={ctrl.id} padding="sm" className="space-y-2">
                    <div>
                      <div className="text-sm font-medium text-[var(--text-primary)]">
                        {ctrl.label}
                      </div>
                      {ctrl.description && (
                        <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                          {ctrl.description}
                        </p>
                      )}
                    </div>
                    <StepperControl
                      labelContext={ctrl.label}
                      stepper={{
                        value: ctrl.value,
                        min: ctrl.min,
                        max: ctrl.max,
                        step: ctrl.step,
                        unit: ctrl.unit,
                        onChange: ctrl.onChange,
                      }}
                    />
                  </SurfaceTile>
                );
              }
              return (
                <SurfaceTile key={ctrl.id} padding="sm" className="space-y-2.5">
                  <div>
                    <div className="text-sm font-medium text-[var(--text-primary)]">
                      {ctrl.label}
                    </div>
                    {ctrl.description && (
                      <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                        {ctrl.description}
                      </p>
                    )}
                  </div>
                  <AppPillSegmentedControl
                    size="sm"
                    fullWidth
                    ariaLabel={ctrl.label}
                    value={ctrl.value}
                    options={ctrl.options}
                    onChange={ctrl.onChange}
                  />
                </SurfaceTile>
              );
            })}
          </div>
        )}
      </div>
    </AppSheet>
  );
};

AppCustomizationSheet.displayName = 'AppCustomizationSheet';
