import React, { useEffect, useRef } from 'react';
import { Box, Chip, Paper, Typography } from '@mui/material';
import {
  OdontogramProvider,
  OdontogramChartSurface,
  clearSelection,
  getStatusChart,
  importStatus,
  onStateChange,
  setOcclusalVisible,
  setShowBase,
} from 'react-advanced-odontogram';
import 'react-advanced-odontogram/style.css';
import { G } from '../../theme/green';

/**
 * Tooth picker for treatment planning, drawn with the same odontogram the patient file uses.
 *
 * The library keeps its own chart, so the picker only ever shows a clean permanent dentition:
 * the plan's own colours are painted onto the tiles (selected, planned, completed) instead of
 * being written into the chart, which keeps the saved plan shape untouched.
 *
 * Numbers here are FDI, the way the chart is written. The plan itself stores the universal
 * numbers it always stored; the parent converts at this boundary.
 */

/** The library's two arch rows, in the order it draws them. */
const UPPER_SLOTS = [18, 17, 16, 15, 14, 13, 12, 11, 21, 22, 23, 24, 25, 26, 27, 28];
const LOWER_SLOTS = [48, 47, 46, 45, 44, 43, 42, 41, 31, 32, 33, 34, 35, 36, 37, 38];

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

/** Tags every tooth tile with the FDI number of the slot it draws. */
function labelTiles(surface: HTMLElement) {
  const seen: Record<string, number> = {};
  surface.querySelectorAll<HTMLElement>('.tooth-tile').forEach((tile) => {
    const row = tile.classList.contains('upper-row')
      ? 'upper'
      : tile.classList.contains('lower-row')
        ? 'lower'
        : null;
    if (!row) return;
    const key = `${row}-${tile.classList.contains('occl-view') ? 'occl' : 'side'}`;
    const index = seen[key] ?? 0;
    seen[key] = index + 1;
    const slot = (row === 'upper' ? UPPER_SLOTS : LOWER_SLOTS)[index];
    if (slot !== undefined) tile.dataset.slot = String(slot);
  });
}

export interface OdontogramToothPickerProps {
  /** Teeth picked for this plan, FDI. */
  selected: number[];
  /** Teeth that already carry a planned treatment, FDI. */
  planned: number[];
  /** Teeth whose treatment is completed, FDI. */
  completed: number[];
  onToggle: (fdi: number) => void;
}

export const OdontogramToothPicker: React.FC<OdontogramToothPickerProps> = ({
  selected,
  planned,
  completed,
  onToggle,
}) => {
  const surfaceRef = useRef<HTMLDivElement>(null);
  const toggleRef = useRef(onToggle);
  toggleRef.current = onToggle;

  const paint = () => {
    const surface = surfaceRef.current;
    if (!surface) return;
    labelTiles(surface);
    const picked = new Set(selected);
    const isPlanned = new Set(planned);
    const isCompleted = new Set(completed);
    surface.querySelectorAll<HTMLElement>('.tooth-tile').forEach((tile) => {
      const slot = Number(tile.dataset.slot);
      tile.classList.toggle('tile-picked', picked.has(slot));
      tile.classList.toggle('tile-planned', isPlanned.has(slot));
      tile.classList.toggle('tile-completed', isCompleted.has(slot));
    });
  };

  // Mount: clean chart, both buccal arches only, and a click on a tooth picks it for the plan.
  useEffect(() => {
    setOcclusalVisible(false);
    setShowBase(false);
    importStatus(getStatusChart());
    clearSelection();
    const surface = surfaceRef.current;
    const onClick = (event: Event) => {
      const target = event.target as HTMLElement | null;
      const tile = target?.closest?.('.tooth-tile') as HTMLElement | null;
      if (!tile) return;
      event.preventDefault();
      event.stopPropagation();
      const slot = Number(tile.dataset.slot);
      if (slot) toggleRef.current(slot);
    };
    surface?.addEventListener('click', onClick, true);
    // The arches are built (and repainted) after mount, so the plan's colours are reapplied.
    const repaints = [120, 320, 700, 1200].map((ms) => window.setTimeout(paint, ms));
    const off = onStateChange(paint);
    return () => {
      surface?.removeEventListener('click', onClick, true);
      repaints.forEach((id) => window.clearTimeout(id));
      off();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The plan changed: recolour without rebuilding the chart.
  useEffect(() => {
    paint();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected, planned, completed]);

  return (
    <Paper className="tooth-picker-card" sx={{ p: 3 }}>
      <Typography variant="h6" gutterBottom>
        مخطط الأسنان
      </Typography>
      <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', mb: 2 }}>
        <Chip label="سليم" size="small" sx={{ bgcolor: '#ffffff', border: '1px solid #ccc' }} />
        <Chip label="تسوس" size="small" sx={{ bgcolor: '#ff9800', color: '#fff' }} />
        <Chip label="حشو" size="small" sx={{ bgcolor: '#9e9e9e', color: '#fff' }} />
        <Chip label="تاج" size="small" sx={{ bgcolor: '#ffd700' }} />
        <Chip label="مفقود" size="small" sx={{ bgcolor: '#f44336', color: '#fff' }} />
        <Chip label="علاج عصب" size="small" sx={{ bgcolor: '#e91e63', color: '#fff' }} />
        <Chip label="زرعة" size="small" sx={{ bgcolor: '#4caf50', color: '#fff' }} />
        <Chip label="محدد" size="small" sx={{ bgcolor: '#1976d2', color: '#fff' }} />
      </Box>
      <div className="chart-surface" ref={surfaceRef}>
        <OdontogramProvider language="ar" numberingSystem="FDI" enableNotes themeConfig={CHART_THEME}>
          <OdontogramChartSurface />
        </OdontogramProvider>
      </div>
      {selected.length > 0 && (
        <Box sx={{ mt: 3, p: 2, bgcolor: 'primary.light', borderRadius: 1 }}>
          <Typography variant="body2" fontWeight="bold">
            الأسنان المحددة: {[...selected].sort((a, b) => a - b).join(', ')}
          </Typography>
        </Box>
      )}
    </Paper>
  );
};
