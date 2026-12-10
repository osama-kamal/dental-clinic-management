import React, { useCallback, useEffect, useState } from 'react';
import { Box, Button, Typography } from '@mui/material';
import {
  clearSelection,
  getStatusChart,
  onStateChange,
  resetTooth,
  setCariesSurfaceForSelection,
  setCrownNeededForSelection,
  setFillingSimpleToggleForSelection,
  setMissingClosedForSelection,
  setRestorationForSelection,
} from 'react-advanced-odontogram';
import { G } from '../../theme/green';

/** The five surfaces of a tooth, in the notation dentists write on the chart. */
const SURFACES: Array<{ id: string; letter: string; label: string }> = [
  { id: 'distal', letter: 'D', label: 'وحشي' },
  { id: 'occlusal', letter: 'O', label: 'إطباقي' },
  { id: 'mesial', letter: 'M', label: 'إنسي' },
  { id: 'buccal', letter: 'B', label: 'دهليزي' },
  { id: 'lingual', letter: 'L', label: 'لساني' },
];

const POSITIONS = ['', 'قاطع مركزي', 'قاطع جانبي', 'ناب', 'ضاحك أول', 'ضاحك ثانٍ', 'ضرس أول', 'ضرس ثانٍ', 'ضرس العقل'];

/** Arabic name of an FDI tooth: position + jaw + side. */
export function toothName(fdi: number): string {
  const quadrant = Math.floor(fdi / 10);
  const position = POSITIONS[fdi % 10] || '';
  const jaw = quadrant === 1 || quadrant === 2 ? 'علوي' : 'سفلي';
  const side = quadrant === 1 || quadrant === 4 ? 'أيمن' : 'أيسر';
  return `${position} ${jaw} ${side}`.trim();
}

interface ToothState {
  caries: string[];
  fillingSurfaces: string[];
  missingClosed: boolean;
  crownNeeded: boolean;
  restorationType: string;
  substrate: string;
}

const EMPTY: ToothState = {
  caries: [],
  fillingSurfaces: [],
  missingClosed: false,
  crownNeeded: false,
  restorationType: 'none',
  substrate: 'natural',
};

function readTooth(tooth: number): ToothState {
  const chart: any = getStatusChart();
  const raw = chart?.teeth?.[String(tooth)];
  if (!raw) return EMPTY;
  return {
    caries: Array.isArray(raw.caries) ? raw.caries : [],
    fillingSurfaces: Array.isArray(raw.fillingSurfaces) ? raw.fillingSurfaces : [],
    missingClosed: !!raw.missingClosed,
    crownNeeded: !!raw.crownNeeded,
    restorationType: raw.restorationType || 'none',
    substrate: raw.toothSubstrate || 'natural',
  };
}

const Chip: React.FC<{
  active?: boolean;
  onClick: () => void;
  children: React.ReactNode;
  title?: string;
}> = ({ active = false, onClick, children, title }) => (
  <Box
    component="button"
    type="button"
    title={title}
    onClick={onClick}
    sx={{
      height: 28,
      px: 1.25,
      borderRadius: '8px',
      border: '1px solid',
      borderColor: active ? G.brand700 : G.border,
      bgcolor: active ? G.brand700 : '#fff',
      color: active ? '#fff' : G.text,
      fontSize: 11.5,
      fontWeight: 600,
      fontFamily: 'inherit',
      cursor: 'pointer',
      display: 'inline-flex',
      alignItems: 'center',
      gap: 0.5,
      whiteSpace: 'nowrap',
      '&:hover': { borderColor: active ? G.brand700 : G.borderStrong, bgcolor: active ? G.brand800 : G.pageAlt },
    }}
  >
    {children}
  </Box>
);

interface ToothEditorProps {
  tooth: number;
  /** Opens the "record a treatment for this tooth" dialog in the chart card. */
  onCreateTreatment?: (tooth: number) => void;
}

/**
 * Compact tooth editor docked under the arch (the approved mockup's editor).
 *
 * Every control here changes the chart immediately through the library's own setters, so
 * the arch behind it repaints as the dentist clicks; there is no deferred apply step and
 * therefore no cancel that could undo a click. "تم" just closes the editor.
 */
export const ToothEditor: React.FC<ToothEditorProps> = ({ tooth, onCreateTreatment }) => {
  const [state, setState] = useState<ToothState>(() => readTooth(tooth));

  const refresh = useCallback(() => setState(readTooth(tooth)), [tooth]);

  useEffect(() => {
    refresh();
    const off = onStateChange(() => refresh());
    return () => off();
  }, [refresh]);

  const apply = (fn: () => void) => {
    fn();
    // The library notifies listeners, but refresh right away so the chip flips without a frame of lag.
    window.setTimeout(refresh, 0);
  };

  const isImplant = state.restorationType === 'implant';
  const isCrown = state.crownNeeded || state.restorationType === 'crown';
  const isMissing = state.missingClosed;
  const hasFilling = state.fillingSurfaces.length > 0;
  const isHealthy = !isImplant && !isCrown && !isMissing && !hasFilling && state.caries.length === 0;

  return (
    <Box sx={{ display: 'flex', alignItems: 'flex-start', gap: 2, flexWrap: 'wrap' }}>
      {/* tooth identity */}
      <Box
        sx={{
          display: 'flex',
          alignItems: 'center',
          gap: 1.1,
          paddingInlineEnd: 2,
          borderInlineEnd: `1px solid ${G.border}`,
          minWidth: 210,
        }}
      >
        <Box
          sx={{
            width: 34,
            height: 34,
            borderRadius: '10px',
            bgcolor: G.brand50,
            color: G.brand700,
            display: 'grid',
            placeItems: 'center',
            fontSize: 13,
            fontWeight: 700,
            flex: '0 0 auto',
          }}
        >
          {tooth}
        </Box>
        <Box>
          <Typography sx={{ fontSize: 12.5, fontWeight: 700, lineHeight: 1.35 }}>{toothName(tooth)}</Typography>
          <Typography sx={{ fontSize: 11, color: G.textSecondary }}>
            سن دائم · {isHealthy ? 'بدون ترميم' : 'عليه تعديلات'}
          </Typography>
        </Box>
      </Box>

      {/* tooth state */}
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }}>
        <Typography sx={{ fontSize: 10.5, color: G.textSecondary, fontWeight: 600 }}>حالة السن</Typography>
        <Box sx={{ display: 'flex', gap: 0.6, flexWrap: 'wrap' }}>
          <Chip active={isHealthy} onClick={() => apply(() => resetTooth())}>
            سليم
          </Chip>
          <Chip active={isCrown} onClick={() => apply(() => setCrownNeededForSelection(true))}>
            تاج
          </Chip>
          <Chip active={hasFilling} onClick={() => apply(() => setFillingSimpleToggleForSelection(true))}>
            حشوة
          </Chip>
          <Chip active={isMissing} onClick={() => apply(() => setMissingClosedForSelection(true))}>
            غائب
          </Chip>
          <Chip active={isImplant} onClick={() => apply(() => setRestorationForSelection('implant'))}>
            زرعة
          </Chip>
        </Box>
      </Box>

      {/* surfaces */}
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }}>
        <Typography sx={{ fontSize: 10.5, color: G.textSecondary, fontWeight: 600 }}>الأسطح المصابة</Typography>
        <Box sx={{ display: 'flex', gap: 0.6 }}>
          {SURFACES.map((surface) => {
            const active = state.caries.includes(surface.id);
            return (
              <Chip
                key={surface.id}
                active={active}
                title={surface.label}
                onClick={() => apply(() => setCariesSurfaceForSelection(surface.id, !active))}
              >
                {surface.letter}
              </Chip>
            );
          })}
        </Box>
      </Box>

      <Box sx={{ display: 'flex', alignItems: 'flex-end', gap: 0.75, marginInlineStart: 'auto' }}>
        <Typography sx={{ fontSize: 11, color: G.textMuted, maxWidth: 200, lineHeight: 1.5 }}>
          التغييرات تُطبّق على المخطط فورًا، وتُحفظ بزر «حفظ المخطط».
        </Typography>
        {onCreateTreatment && (
          <Button
            variant="outlined"
            size="small"
            onClick={() => onCreateTreatment(tooth)}
            sx={{ height: 30, borderColor: G.border, color: G.text, '&:hover': { borderColor: G.borderStrong, bgcolor: G.pageAlt } }}
          >
            تسجيل علاج لهذا السن
          </Button>
        )}
        <Button
          variant="contained"
          size="small"
          onClick={() => clearSelection()}
          sx={{ height: 30, bgcolor: G.brand700, '&:hover': { bgcolor: G.brand800 }, px: 2 }}
        >
          تم
        </Button>
      </Box>
    </Box>
  );
};
