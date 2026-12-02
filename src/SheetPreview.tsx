import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { MouseEvent, PointerEvent } from 'react';
import { renderPreview } from './pdf-engine.js';
import { POSITIONS_PER_SHEET } from './placement.js';
import { exceedsDragThreshold, positionAtPointer } from './sheet-drag.js';
import type { SheetSettings } from './types.js';
import type { LabelQueue } from './ui-state.js';

type PreviewResult = { token: symbol } & ({ url: string } | { error: string });
const slots = Array.from({ length: POSITIONS_PER_SHEET }, (_, index) => index);

interface DragGesture {
  pointerId: number;
  trackingCode: string;
  sourcePosition: number;
  pageIndex: number;
  queue: LabelQueue;
  startX: number;
  startY: number;
  dragged: boolean;
  cancelled: boolean;
}

interface DragPreview {
  gesture: DragGesture;
  deltaX: number;
  deltaY: number;
  targetPosition?: number;
}

interface SheetPreviewProps {
  queue: LabelQueue;
  settings?: SheetSettings;
  pageIndex: number;
  sheetCount: number;
  selectedCode?: string;
  importing: boolean;
  disabled: boolean;
  onPageChange: (pageIndex: number) => void;
  onPositionClick: (position: number) => void;
  onPositionDrop: (trackingCode: string, targetPosition: number) => void;
  onCancel: () => void;
  onArrange: () => void;
}

export function SheetPreview({
  queue, settings, pageIndex, sheetCount, selectedCode, importing, disabled,
  onPageChange, onPositionClick, onPositionDrop, onCancel, onArrange,
}: SheetPreviewProps) {
  const [result, setResult] = useState<PreviewResult>();
  const paper = useRef<HTMLDivElement>(null);
  const arrangeButton = useRef<HTMLButtonElement>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  const pointerGesture = useRef<DragGesture>(undefined);
  const suppressPointerClick = useRef(false);
  const [dragPreview, setDragPreview] = useState<DragPreview>();
  const { labels, positions } = queue;
  const dragging = !disabled && dragPreview?.gesture.queue === queue && dragPreview.gesture.pageIndex === pageIndex
    ? dragPreview : undefined;
  const request = useMemo(() => ({ token: Symbol(), labels, positions, settings, pageIndex, importing }),
    [labels, positions, settings, pageIndex, importing]);
  const freshResult = result?.token === request.token ? result : undefined;
  const url = freshResult && 'url' in freshResult ? freshResult.url : undefined;
  const dragBackground = useMemo(() => url ? `url(${url})` : undefined, [url]);
  const error = freshResult && 'error' in freshResult ? freshResult.error : undefined;
  const isRendering = Boolean(settings && !importing && labels.length > 0 && !freshResult);

  useEffect(() => {
    setResult(undefined);
    const { token, labels, positions, settings, pageIndex, importing } = request;
    if (!settings || importing || labels.length === 0) return;
    let active = true;
    const timer = window.setTimeout(async () => {
      try {
        const previewUrl = await renderPreview(labels, settings, { slotIndices: positions, pageIndex, pixelWidth: 1600 });
        if (!active) return;
        const image = new Image();
        image.src = previewUrl;
        await image.decode();
        if (active) setResult({ token, url: previewUrl });
      } catch (previewError) {
        if (active) {
          const error = previewError instanceof Error && previewError.message ? previewError.message : 'Pode tentar descarregar o PDF.';
          setResult({ token, error });
        }
      }
    }, 140);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [request]);

  useEffect(() => {
    const gesture = pointerGesture.current;
    if (gesture && (disabled || gesture.queue !== queue || gesture.pageIndex !== pageIndex)) {
      gesture.cancelled = true;
      suppressPointerClick.current = true;
      setDragPreview(undefined);
    }
  }, [disabled, queue, pageIndex]);

  const cancelSelection = useCallback(() => {
    const focused = document.activeElement;
    const focusedDestination = focused instanceof HTMLButtonElement && paper.current?.contains(focused)
      && !focused.hasAttribute('aria-pressed');
    if (focused === cancelButton.current || focusedDestination) {
      const control = paper.current?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')
        ?? paper.current?.querySelector<HTMLButtonElement>('button[aria-pressed]')
        ?? arrangeButton.current;
      control?.focus();
    }
    onCancel();
  }, [onCancel]);

  useEffect(() => {
    if (disabled) return;
    function cancelOnEscape(event: KeyboardEvent) {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      const gesture = pointerGesture.current;
      if (gesture) {
        gesture.cancelled = true;
        suppressPointerClick.current = true;
        setDragPreview(undefined);
      } else if (selectedCode) {
        cancelSelection();
      }
    }
    document.addEventListener('keydown', cancelOnEscape);
    return () => document.removeEventListener('keydown', cancelOnEscape);
  }, [selectedCode, disabled, cancelSelection]);

  function startDrag(event: PointerEvent<HTMLButtonElement>, trackingCode: string, sourcePosition: number) {
    if (disabled || !event.isPrimary || event.button !== 0 || pointerGesture.current) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    pointerGesture.current = {
      pointerId: event.pointerId, trackingCode, sourcePosition, pageIndex, queue,
      startX: event.clientX, startY: event.clientY, dragged: false, cancelled: false,
    };
  }

  function gestureMatchesSheet(gesture: DragGesture) {
    return !disabled && !gesture.cancelled && gesture.queue === queue && gesture.pageIndex === pageIndex;
  }

  function updateDrag(event: PointerEvent<HTMLDivElement>) {
    const gesture = pointerGesture.current;
    if (!gesture || gesture.pointerId !== event.pointerId || !gestureMatchesSheet(gesture)) return;
    const deltaX = event.clientX - gesture.startX;
    const deltaY = event.clientY - gesture.startY;
    if (!gesture.dragged && !exceedsDragThreshold(deltaX, deltaY)) return;
    gesture.dragged = true;
    suppressPointerClick.current = true;
    const bounds = event.currentTarget.getBoundingClientRect();
    setDragPreview({ gesture, deltaX, deltaY, targetPosition: positionAtPointer(bounds, event.clientX, event.clientY, pageIndex) });
  }

  function endDrag(event: PointerEvent<HTMLDivElement>, drop: boolean) {
    const gesture = pointerGesture.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    pointerGesture.current = undefined;
    setDragPreview(undefined);
    if (!drop || !gesture.dragged || !gestureMatchesSheet(gesture)) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    const target = positionAtPointer(bounds, event.clientX, event.clientY, pageIndex);
    if (target !== undefined && target !== gesture.sourcePosition) onPositionDrop(gesture.trackingCode, target);
  }

  function handleClickCapture(event: MouseEvent<HTMLDivElement>) {
    // Clicks from Enter, Space and assistive technology remain usable after a drag.
    if (event.detail === 0 || !suppressPointerClick.current) return;
    event.preventDefault();
    event.stopPropagation();
  }

  let previewMessage = '';
  if (importing) previewMessage = 'A pré-visualização será atualizada no fim da importação.';
  else if (!settings) previewMessage = 'Introduza ajustes válidos de −2 a +2 mm em passos de 0,1.';
  else if (isRendering) previewMessage = 'A preparar a pré-visualização…';
  else if (error) previewMessage = `Não foi possível preparar a pré-visualização. ${error}`;

  const placementMessage = selectedCode
    ? `${selectedCode} selecionada. Escolha um espaço livre para mover ou outra etiqueta para trocar.`
    : sheetCount > 0
      ? 'Arraste uma etiqueta para outra posição. Também pode selecionar a etiqueta e depois o destino.'
      : 'Adicione um PDF para ver a disposição das etiquetas.';
  const dragSourceSlot = dragging ? dragging.gesture.sourcePosition % POSITIONS_PER_SHEET : 0;

  return <>
    <p id="placement-help" className="text-sm text-muted" role="status" aria-live="polite" aria-atomic="true">{placementMessage}</p>
    {sheetCount > 0 && <div className="mt-1 mb-2 flex flex-wrap items-center gap-x-3">
      <button ref={arrangeButton} type="button" className="text-action min-h-9" disabled={disabled} onClick={onArrange}>Dispor automaticamente</button>
      {selectedCode && <button ref={cancelButton} type="button" className="text-action min-h-9" disabled={disabled} aria-keyshortcuts="Escape" onClick={cancelSelection}>Cancelar seleção</button>}
    </div>}
    <div className="mt-2 grid place-items-center rounded-xl border border-[#d3e2e1] bg-[#eaf1f1] p-3.5">
      {sheetCount > 1 && <nav aria-label="Folhas da pré-visualização" className="mb-3 flex w-full max-w-[25rem] items-center justify-between gap-2">
        <button type="button" aria-label="Folha anterior" title="Folha anterior" className="control control-secondary min-w-11" disabled={disabled || pageIndex === 0}
          onClick={() => onPageChange(pageIndex - 1)}>‹</button>
        <span className="text-sm font-semibold text-[#25414b] tabular-nums" aria-live="polite">Folha {pageIndex + 1} de {sheetCount}</span>
        <button type="button" aria-label="Folha seguinte" title="Folha seguinte" className="control control-secondary min-w-11" disabled={disabled || pageIndex >= sheetCount - 1}
          onClick={() => onPageChange(pageIndex + 1)}>›</button>
      </nav>}
      <div ref={paper} className="preview-sheet" role="group" aria-label={`Posições da folha ${pageIndex + 1}`} aria-describedby="placement-help"
        data-dragging={Boolean(dragging) || undefined}
        onPointerDownCapture={(event) => { if (event.isPrimary && !pointerGesture.current) suppressPointerClick.current = false; }}
        onPointerMove={updateDrag} onPointerUp={(event) => endDrag(event, true)} onPointerCancel={(event) => endDrag(event, false)}
        onLostPointerCapture={(event) => endDrag(event, false)} onClickCapture={handleClickCapture}>
        {url && <img src={url} alt="" draggable={false} className="pointer-events-none absolute inset-0 size-full select-none" />}
        {slots.map((slot) => {
          const position = pageIndex * POSITIONS_PER_SHEET + slot;
          const label = labels[positions.indexOf(position)];
          const isSelected = Boolean(label && label.trackingCode === selectedCode);
          const action = isSelected ? 'Cancelar seleção' : label ? selectedCode ? 'Trocar etiquetas' : 'Selecionar etiqueta' : 'Mover para esta posição';
          const description = `Posição ${slot + 1} · ${label ? label.trackingCode : 'Livre'}`;
          return <button key={slot} type="button" className="preview-slot" disabled={disabled || (!label && !selectedCode)}
            data-occupied={Boolean(label) || undefined} data-drag-source={dragging?.gesture.sourcePosition === position || undefined}
            data-drop-target={dragging?.targetPosition === position && dragging.gesture.sourcePosition !== position || undefined}
            aria-pressed={label ? isSelected : undefined} aria-label={`${description} — ${action}`} title={`${description} — ${action}`}
            onPointerDown={label ? (event) => startDrag(event, label.trackingCode, position) : undefined}
            onClick={() => onPositionClick(position)}>
            {(!label || !url) && <span className="preview-slot-caption" aria-hidden="true">{description}</span>}
          </button>;
        })}
        {dragging && <div className="preview-drag-layer" aria-hidden="true">
          <div className="preview-drag-ghost" style={{
            top: `${dragSourceSlot * 100 / POSITIONS_PER_SHEET}%`,
            height: `${100 / POSITIONS_PER_SHEET}%`,
            transform: `translate(${dragging.deltaX}px, ${dragging.deltaY}px)`,
            backgroundImage: dragBackground,
            backgroundSize: `100% ${POSITIONS_PER_SHEET * 100}%`,
            backgroundPosition: `center ${dragSourceSlot * 100 / (POSITIONS_PER_SHEET - 1)}%`,
          }}>
            {!url && <span className="preview-slot-caption">{dragging.gesture.trackingCode}</span>}
          </div>
        </div>}
      </div>
    </div>
    <p className={previewMessage ? `mt-2 text-sm ${error || !settings ? 'text-[#8a3026]' : 'text-muted'}` : 'sr-only'} role="status" aria-live="polite" aria-atomic="true">{previewMessage}</p>
  </>;
}
