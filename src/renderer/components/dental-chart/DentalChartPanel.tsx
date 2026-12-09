import React, { useEffect, useRef, useState } from 'react';
import {
  OdontogramProvider,
  OdontogramChartSurface,
  StatusesCard,
  CariesCard,
  FillingsCard,
  getStatusChart,
  importStatus,
  onStateChange,
  getSelectedTeeth,
  setOcclusalVisible,
  setShowBase,
} from 'react-advanced-odontogram';
import 'react-advanced-odontogram/style.css';

interface DentalChartPanelProps {
  /** Saved chart JSON for this patient (from the database), or null for a new chart. */
  initialChart: any | null;
  readOnly?: boolean;
  /** Called (debounced) with the current chart JSON whenever the dentist edits it. */
  onChange?: (chart: any) => void;
}

/** Palette handed to the library so its artwork matches the app (teal accent, soft greys). */
const CHART_THEME = {
  colors: {
    background: '#ffffff',
    panel: '#ffffff',
    card: '#ffffff',
    line: '#e6eaf0',
    text: '#0f172a',
    muted: '#64748b',
    accent: '#0f766e',
    accent2: '#14b8a6',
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
}) => {
  const timer = useRef<number | undefined>(undefined);
  const [selection, setSelection] = useState<number[]>([]);

  useEffect(() => {
    if (initialChart) importStatus(initialChart);
    // The chart after loading is the baseline: only report real edits, not the load itself.
    const baseline = JSON.stringify(getStatusChart());
    setSelection(getSelectedTeeth());
    const off = onStateChange(() => {
      setSelection(getSelectedTeeth());
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => {
        const current = getStatusChart();
        if (JSON.stringify(current) !== baseline) onChange?.(current);
      }, 400);
    });
    return () => {
      off();
      window.clearTimeout(timer.current);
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
          <div className="tooth-editor-head">
            <span className="num">{selectedTooth}</span>
            <div>
              <b>السن {selectedTooth}</b>
              <span>اختر حالة السن أو حدد الأسطح المصابة</span>
            </div>
          </div>
          <div className="tooth-editor-cards">
            <StatusesCard />
            <CariesCard />
            <FillingsCard />
          </div>
        </div>
      )}
    </OdontogramProvider>
  );
};
