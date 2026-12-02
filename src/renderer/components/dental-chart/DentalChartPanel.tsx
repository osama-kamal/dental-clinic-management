import React, { useEffect, useRef } from 'react';
import {
  OdontogramShell,
  getStatusChart,
  importStatus,
  onStateChange,
} from 'react-advanced-odontogram';
import 'react-advanced-odontogram/style.css';

interface DentalChartPanelProps {
  /** Saved chart JSON for this patient (from the database), or null for a new chart. */
  initialChart: any | null;
  readOnly?: boolean;
  /** Called (debounced) with the current chart JSON whenever the dentist edits it. */
  onChange?: (chart: any) => void;
}

/**
 * Interactive dental chart (odontogram) for one patient.
 * The library keeps one global chart, so this panel loads the patient's saved chart on mount
 * and must be keyed by patientId so it remounts when the patient changes.
 */
export const DentalChartPanel: React.FC<DentalChartPanelProps> = ({
  initialChart,
  readOnly = false,
  onChange,
}) => {
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => {
    if (initialChart) importStatus(initialChart);
    // The chart after loading is the baseline: only report real edits, not the load itself.
    const baseline = JSON.stringify(getStatusChart());
    const off = onStateChange(() => {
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

  return <OdontogramShell language="ar" numberingSystem="FDI" readOnly={readOnly} enableNotes />;
};
