import React, { useEffect, useRef, useState } from 'react';
import {
  OdontogramProvider,
  OdontogramChartSurface,
  getStatusChart,
  importStatus,
  onStateChange,
  getSelectedTeeth,
  setOcclusalVisible,
  setShowBase,
} from 'react-advanced-odontogram';
import 'react-advanced-odontogram/style.css';
import { ToothEditor } from './ToothEditor';
import { G } from '../../theme/green';

interface DentalChartPanelProps {
  /** Saved chart JSON for this patient (from the database), or null for a new chart. */
  initialChart: any | null;
  readOnly?: boolean;
  /** Called (debounced) with the current chart JSON whenever the dentist edits it. */
  onChange?: (chart: any) => void;
  /** Opens the "record a treatment" dialog for the selected tooth. */
  onRecordTreatment?: (tooth: number) => void;
}

/** Palette handed to the library so its artwork matches the app (green accent, soft greys). */
const CHART_THEME = {
  colors: {
    background: '#ffffff',
    panel: '#ffffff',
    card: '#ffffff',
    line: G.border,
    text: G.text,
    muted: G.textSecondary,
    accent: G.brand700,
    accent2: G.brand400,
  },
};

/**
 * Interactive dental chart (odontogram) for one patient.
 *
 * Only the library's arch surface is rendered: its own shell (brand banner, import/export
 * icon strip) is not used, because the app supplies the card header, the Save button and
 * the docked tooth editor. The library keeps one global chart, so this panel loads the
 * patient's saved chart on mount and must be keyed by patientId.
 */
/**
 * Applies the app's chart options once the library is mounted: the two buccal arches only
 * (the occlusal/lingual rows double the height and the dentist reads surfaces from the
 * docked editor), and no base plate behind the teeth.
 */
const ChartOptions: React.FC = () => {
  useEffect(() => {
    setOcclusalVisible(false);
    setShowBase(false);
  }, []);
  return null;
};

export const DentalChartPanel: React.FC<DentalChartPanelProps> = ({
  initialChart,
  readOnly = false,
  onChange,
  onRecordTreatment,
}) => {
  const timer = useRef<number | undefined>(undefined);
  const [selection, setSelection] = useState<number[]>([]);

  useEffect(() => {
    if (initialChart) importStatus(initialChart);
    // The chart after loading is the baseline: only report real edits, not the load itself.
    // The library finishes building the arches (and normalises the chart) after mount, so a
    // baseline taken at mount would read as an edit and flag a fresh chart as unsaved.
    let baseline = JSON.stringify(getStatusChart());
    let settled = false;
    const settle = window.setTimeout(() => {
      baseline = JSON.stringify(getStatusChart());
      settled = true;
    }, 400);
    setSelection(getSelectedTeeth());
    const off = onStateChange(() => {
      setSelection(getSelectedTeeth());
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => {
        const current = getStatusChart();
        if (!settled) {
          baseline = JSON.stringify(current);
          return;
        }
        if (JSON.stringify(current) !== baseline) onChange?.(current);
      }, 400);
    });
    return () => {
      off();
      window.clearTimeout(timer.current);
      window.clearTimeout(settle);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const selectedTooth = selection.length === 1 ? selection[0] : selection.length > 1 ? null : null;

  return (
    <OdontogramProvider
      language="ar"
      numberingSystem="FDI"
      readOnly={readOnly}
      enableNotes
      themeConfig={CHART_THEME}
    >
      <ChartOptions />
      <div className="chart-surface">
        <OdontogramChartSurface />
      </div>
      {!readOnly && selectedTooth !== null && (
        <div className="tooth-editor">
          <ToothEditor tooth={selectedTooth} onCreateTreatment={onRecordTreatment} />
        </div>
      )}
    </OdontogramProvider>
  );
};
