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
import { asPrimaryChart, milkNumber, PRIMARY_POSITIONS, type Dentition } from './dentition';
import { G } from '../../theme/green';

interface DentalChartPanelProps {
  /** Saved chart JSON for this patient (from the database), or null for a new chart. */
  initialChart: any | null;
  /** Which dentition this panel shows; the parent keys the panel by it. */
  dentition?: Dentition;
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

/** The chart's own label rows, in the order the surface draws them. */
const UPPER_SLOTS = [18, 17, 16, 15, 14, 13, 12, 11, 21, 22, 23, 24, 25, 26, 27, 28];
const LOWER_SLOTS = [48, 47, 46, 45, 44, 43, 42, 41, 31, 32, 33, 34, 35, 36, 37, 38];

/**
 * The library always draws all 32 slots and labels them with permanent numbers, even when
 * a slot holds a milk tooth. In the child view the 12 slots that only ever hold permanent
 * teeth are hidden, and the 20 primary teeth are labelled 51-85 the way a child's chart is
 * written. The permanent view is left exactly as the library draws it.
 */
function applyPrimaryView(surface: ParentNode) {
  surface.querySelectorAll('.tooth-label-row').forEach((row, index) => {
    const slots = index === 0 ? UPPER_SLOTS : LOWER_SLOTS;
    const cells = Array.from(row.querySelectorAll('.tooth-label-cell'));
    if (cells.length !== slots.length) return;
    cells.forEach((cell, i) => {
      const slot = slots[i];
      const primary = PRIMARY_POSITIONS.has(slot);
      cell.textContent = primary ? String(milkNumber(slot)) : '';
      cell.classList.toggle('primary-hidden', !primary);
    });
  });

  const seen: Record<string, number> = {};
  surface.querySelectorAll('.tooth-tile').forEach((tile) => {
    const row = tile.classList.contains('upper-row') ? 'upper' : tile.classList.contains('lower-row') ? 'lower' : null;
    if (!row) return;
    const key = `${row}-${tile.classList.contains('occl-view') ? 'occl' : 'side'}`;
    const i = seen[key] ?? 0;
    seen[key] = i + 1;
    const slot = (row === 'upper' ? UPPER_SLOTS : LOWER_SLOTS)[i];
    if (slot === undefined) return;
    tile.classList.toggle('primary-hidden', !PRIMARY_POSITIONS.has(slot));
  });
}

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
  dentition = 'permanent',
  readOnly = false,
  onChange,
  onRecordTreatment,
}) => {
  const timer = useRef<number | undefined>(undefined);
  const surfaceRef = useRef<HTMLDivElement>(null);
  const [selection, setSelection] = useState<number[]>([]);

  useEffect(() => {
    if (initialChart) importStatus(initialChart);
    // A child with no chart yet: the library opens a full adult mouth, so start from the
    // 20 primary teeth instead. This happens before the baseline is taken, so opening a
    // child chart does not count as an edit.
    else if (dentition === 'primary') importStatus(asPrimaryChart(getStatusChart()));
    // The chart after loading is the baseline: only report real edits, not the load itself.
    // The library finishes building the arches (and normalises the chart) after mount, so a
    // baseline taken at mount would read as an edit and flag a fresh chart as unsaved.
    const paintPrimary = () => {
      if (dentition === 'primary' && surfaceRef.current) applyPrimaryView(surfaceRef.current);
    };
    paintPrimary();
    // The arches are built (and repainted) after mount, so the child view is reapplied a
    // few times rather than once.
    const repaints = [120, 320, 700, 1200].map((ms) => window.setTimeout(paintPrimary, ms));

    let baseline = JSON.stringify(getStatusChart());
    let settled = false;
    const settle = window.setTimeout(() => {
      baseline = JSON.stringify(getStatusChart());
      settled = true;
    }, 400);
    setSelection(getSelectedTeeth());
    const off = onStateChange(() => {
      paintPrimary();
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
      repaints.forEach((id) => window.clearTimeout(id));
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
      <div className="chart-surface" ref={surfaceRef}>
        <OdontogramChartSurface />
      </div>
      {!readOnly && selectedTooth !== null && (
        <div className="tooth-editor">
          <ToothEditor tooth={selectedTooth} dentition={dentition} onCreateTreatment={onRecordTreatment} />
        </div>
      )}
    </OdontogramProvider>
  );
};
