import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { DragEvent } from 'react';
import { displayFileName } from './file-name.js';
import { exportLabels, inspectPdf, makeCalibrationPdf } from './pdf-engine.js';
import { moveToPosition, positionSheetCount, POSITIONS_PER_SHEET, resolvePositions } from './placement.js';
import { restoreSettings, SETTINGS_KEY } from './settings.js';
import { SheetPreview } from './SheetPreview.js';
import type { SheetSettings } from './types.js';
import { appendQueue, editQueue, EMPTY_QUEUE, MAX_QUEUE_LABELS, MAX_QUEUE_MIB, validOffset, type QueueAction } from './ui-state.js';

const MAX_FILES = 100;
const MAX_FILE_MIB = 50;
const MEBIBYTE = 1024 * 1024;

type Activity = 'import' | 'export';
type ExportKind = 'download' | 'print' | 'calibration';
type OperationStatus = { message: string; fraction?: number; isError?: boolean };

const icons = {
  sheet: 'M6 3.5h8l4 4v13H6z M14 3.5v4h4 M9 11h6 M9 14h6 M9 17h6',
  plus: 'M12 5v14 M5 12h14',
  print: 'M7 8V4h10v4 M7 17H4V9h16v8h-3 M7 14h10v6H7z M16.5 11.5h.5',
  save: 'M12 3.5v11 M8 10.5l4 4 4-4 M5 15.5v4h14v-4',
  up: 'M12 19V5 M7 10l5-5 5 5',
  down: 'M12 5v14 M7 14l5 5 5-5',
  remove: 'M7 7l10 10 M17 7 7 17',
  chevron: 'm8 10 4 4 4-4',
};

function Icon({ name }: { name: keyof typeof icons }) {
  return <svg className="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={icons[name]} />
  </svg>;
}

function countText(count: number, singular: string, plural: string): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

function errorText(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

function progressFraction(current: number, total: number) {
  return total > 0 ? Math.min(1, Math.max(0, current / total)) : 0;
}

function Status({ status, label, visuallyHidden = false }: { status?: OperationStatus; label: string; visuallyHidden?: boolean }) {
  return <div className={`wrap-anywhere text-sm ${status?.isError ? 'text-[#8a3026]' : 'text-muted'}`}>
    {status?.fraction !== undefined && (
      <progress className="mt-3 mb-1 block h-2 w-full accent-teal" aria-label={label} max={1} value={status.fraction} />
    )}
    <p className={status?.message && !visuallyHidden ? 'mt-2' : 'sr-only'} role="status" aria-live="polite" aria-atomic="true">{status?.message}</p>
  </div>;
}

function isFileDrag(event: { dataTransfer: DataTransfer | null }) {
  return event.dataTransfer?.types.includes('Files') ?? false;
}

function offerDownload(url: string, name: string) {
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

function openViewer(popup: Window, url: string) {
  popup.location.replace(url);
  const checkClosed = window.setInterval(() => {
    if (!popup.closed) return;
    URL.revokeObjectURL(url);
    window.clearInterval(checkClosed);
  }, 30_000);
}

export function App() {
  const [initialSettings] = useState(restoreSettings);
  const [layout, setLayout] = useState(initialSettings.layout);
  const [startSlot, setStartSlot] = useState(initialSettings.startSlot);
  const [offsetXmm, setOffsetXmm] = useState(initialSettings.offsetXmm);
  const [offsetYmm, setOffsetYmm] = useState(initialSettings.offsetYmm);
  const [queue, setQueue] = useState(EMPTY_QUEUE);
  const [pageIndex, setPageIndex] = useState(0);
  const [selectedCode, setSelectedCode] = useState<string>();
  const [activity, setActivity] = useState<Activity>();
  const [warnings, setWarnings] = useState<string[]>([]);
  const [importStatus, setImportStatus] = useState<OperationStatus>();
  const [exportStatus, setExportStatus] = useState<OperationStatus>();
  const [dragging, setDragging] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const queueList = useRef<HTMLOListElement>(null);
  const warningBox = useRef<HTMLDetailsElement>(null);
  const activityLock = useRef<Activity>(undefined);
  const focusRequest = useRef<{ index: number; action: QueueAction }>(undefined);
  const dragDepth = useRef(0);

  const settings = useMemo<SheetSettings | undefined>(() => (
    validOffset(offsetXmm) && validOffset(offsetYmm) ? { layout, startSlot, offsetXmm, offsetYmm } : undefined
  ), [layout, startSlot, offsetXmm, offsetYmm]);
  const { labels, positions } = queue;
  const sheets = positionSheetCount(positions);
  const exportDisabled = Boolean(activity) || labels.length === 0 || !settings;

  useEffect(() => {
    if (!settings) return;
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    } catch {
      // As configurações continuam disponíveis nesta sessão.
    }
  }, [settings]);

  useEffect(() => {
    const guard = (event: globalThis.DragEvent) => {
      if (isFileDrag(event)) event.preventDefault();
    };
    document.addEventListener('dragover', guard);
    document.addEventListener('drop', guard);
    return () => {
      document.removeEventListener('dragover', guard);
      document.removeEventListener('drop', guard);
    };
  }, []);

  useLayoutEffect(() => {
    if (!focusRequest.current) return;
    const { index, action } = focusRequest.current;
    const row = queueList.current?.children[Math.min(index, labels.length - 1)];
    const sameAction = row?.querySelector<HTMLButtonElement>(`[data-action='${action}']:enabled`);
    const availableAction = row?.querySelector<HTMLButtonElement>('button:enabled');
    (sameAction ?? availableAction ?? addButton.current)?.focus();
    focusRequest.current = undefined;
  }, [labels]);

  function changeQueue(index: number, action: QueueAction) {
    if (activityLock.current) return;
    const next = editQueue(queue, index, action);
    if (next === queue) return;
    if (action === 'remove') {
      if (selectedCode === labels[index].trackingCode) setSelectedCode(undefined);
      setPageIndex(Math.min(pageIndex, Math.max(0, positionSheetCount(next.positions) - 1)));
    }
    focusRequest.current = { index: action === 'remove' ? index : index + (action === 'up' ? -1 : 1), action };
    setQueue(next);
    setExportStatus(undefined);
  }

  function clearQueue() {
    if (activityLock.current) return;
    focusRequest.current = { index: 0, action: 'remove' };
    setQueue(EMPTY_QUEUE);
    setSelectedCode(undefined);
    setPageIndex(0);
    setWarnings([]);
    setImportStatus(undefined);
    setExportStatus(undefined);
  }

  function arrangeQueue(firstSlot: SheetSettings['startSlot']) {
    if (activityLock.current) return;
    setStartSlot(firstSlot);
    setQueue({ labels, positions: resolvePositions(labels.length, firstSlot) });
    setSelectedCode(undefined);
    setPageIndex(0);
    setExportStatus(undefined);
  }

  function moveLabel(trackingCode: string, position: number) {
    if (activityLock.current) return;
    const sourceIndex = labels.findIndex((label) => label.trackingCode === trackingCode);
    if (sourceIndex < 0 || positions[sourceIndex] === position || Math.floor(position / POSITIONS_PER_SHEET) !== pageIndex) return;
    const next = moveToPosition(positions, sourceIndex, position);
    setQueue({ labels, positions: next });
    setPageIndex(Math.min(pageIndex, positionSheetCount(next) - 1));
    setSelectedCode(undefined);
    setExportStatus(undefined);
  }

  function choosePosition(position: number) {
    if (activityLock.current) return;
    const occupant = labels[positions.indexOf(position)];
    if (!selectedCode || selectedCode === occupant?.trackingCode) {
      setSelectedCode(selectedCode ? undefined : occupant?.trackingCode);
      return;
    }
    moveLabel(selectedCode, position);
  }

  async function importFiles(files: File[]) {
    if (activityLock.current || files.length === 0) return;
    activityLock.current = 'import';
    setActivity('import');
    setWarnings([]);
    setExportStatus(undefined);
    if (warningBox.current) warningBox.current.open = true;

    let added = 0;
    let duplicateCount = 0;
    let workingQueue = queue;
    const batch = files.slice(0, MAX_FILES);
    const warn = (notices: string[]) => {
      if (notices.length > 0) setWarnings((previous) => [...previous, ...notices]);
    };
    if (files.length > MAX_FILES) {
      const excess = files.length - MAX_FILES;
      warn([`Limite de ${MAX_FILES} ficheiros por lote. Ficaram de fora ${countText(excess, 'ficheiro', 'ficheiros')}.`]);
    }

    try {
      for (const [index, file] of batch.entries()) {
        const name = displayFileName(file.name);
        const source = `«${file.name}»`;
        const displayNotice = (message: string) => message.startsWith(source)
          ? `«${name}»${message.slice(source.length)}` : `${name} — ${message}`;
        const reading = `A ler ficheiro ${index + 1} de ${batch.length} · ${name}`;
        setImportStatus({ message: reading, fraction: index / batch.length });
        if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') {
          warn([`${name} — selecione um ficheiro PDF.`]);
          continue;
        }
        if (file.size > MAX_FILE_MIB * MEBIBYTE) {
          warn([`${name} — excede o limite de ${MAX_FILE_MIB} MiB por ficheiro.`]);
          continue;
        }

        try {
          const result = await inspectPdf(file, ({ current, total, message }) => {
            setImportStatus({
              message: message ? `${reading} · ${message}` : reading,
              fraction: (index + progressFraction(current, total)) / batch.length,
            });
          });
          const notices = result.warnings.map(displayNotice);
          const before = workingQueue.labels.length;
          const { queue: next, duplicates, limited } = appendQueue(workingQueue, result.labels, startSlot);
          if (next !== workingQueue) {
            workingQueue = next;
            added += next.labels.length - before;
            setQueue(next);
          }
          duplicateCount += duplicates.length;
          for (const label of duplicates) {
            notices.push(`${name} · p. ${label.pageIndex + 1} — o código ${label.trackingCode} já está na fila.`);
          }
          if (limited.length > 0) {
            const omitted = limited.length === 1 ? '1 etiqueta ficou de fora' : `${limited.length} etiquetas ficaram de fora`;
            notices.push(`${name} — ${omitted}. Limite de posições na folha, de ${MAX_QUEUE_LABELS} etiquetas ou de ${MAX_QUEUE_MIB} MiB em PDFs de origem.`);
          }
          warn(notices);
        } catch (error) {
          warn([displayNotice(errorText(error, 'Não foi possível ler este PDF.'))]);
        }
      }

      const summary = added === 0
        ? 'Nenhuma etiqueta adicionada.'
        : added === 1 ? '1 etiqueta adicionada.' : `${added} etiquetas adicionadas.`;
      const skipped = duplicateCount === 0 ? '' : duplicateCount === 1 ? ' 1 código repetido ignorado.' : ` ${duplicateCount} códigos repetidos ignorados.`;
      setImportStatus({ message: summary + skipped });
    } finally {
      activityLock.current = undefined;
      setActivity(undefined);
    }
  }

  async function prepareExport(kind: ExportKind) {
    if (activityLock.current || !settings || (kind !== 'calibration' && labels.length === 0)) return;
    const popup = kind === 'print' ? window.open('', '_blank') : null;
    if (kind === 'print' && !popup) {
      setExportStatus({ message: 'O navegador bloqueou o novo separador. Permita janelas pop-up ou descarregue o PDF e abra-o para imprimir.', isError: true });
      return;
    }

    activityLock.current = 'export';
    setActivity('export');
    setExportStatus({ message: 'A preparar o PDF…', fraction: 0 });
    let url: string | undefined;

    try {
      if (popup) {
        popup.opener = null;
        popup.document.title = 'A preparar o PDF — Folha CTT';
        popup.document.body.textContent = 'A preparar o PDF…';
      }
      const bytes = kind === 'calibration'
        ? await makeCalibrationPdf(settings)
        : await exportLabels(labels, settings, ({ current, total, message }) => {
          setExportStatus({ message: message || 'A preparar o PDF…', fraction: progressFraction(current, total) });
        }, positions);
      if (popup?.closed) {
        setExportStatus({ message: 'O separador foi fechado durante a preparação. Abra-o novamente ou descarregue o PDF.', isError: true });
        return;
      }

      url = URL.createObjectURL(new Blob([Uint8Array.from(bytes)], { type: 'application/pdf' }));
      if (popup) {
        openViewer(popup, url);
        setExportStatus({ message: 'Use o botão Imprimir do leitor de PDF. Selecione A4 e Tamanho real (100%).' });
      } else {
        offerDownload(url, kind === 'calibration' ? 'calibracao-folha-ctt.pdf' : 'etiquetas-ctt.pdf');
        setExportStatus({ message: 'Transferência preparada. Consulte os ficheiros descarregados no navegador.' });
      }
    } catch (error) {
      if (url) URL.revokeObjectURL(url);
      popup?.close();
      setExportStatus({ message: `Não foi possível preparar o PDF. ${errorText(error, 'Tente novamente.')}`, isError: true });
    } finally {
      activityLock.current = undefined;
      setActivity(undefined);
    }
  }

  function onDragEnter(event: DragEvent) {
    if (!isFileDrag(event)) return;
    event.preventDefault();
    dragDepth.current += 1;
    if (!activityLock.current) setDragging(true);
  }

  function onDragLeave() {
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (dragDepth.current === 0) setDragging(false);
  }

  function onDragOver(event: DragEvent) {
    if (!isFileDrag(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = activityLock.current ? 'none' : 'copy';
  }

  function onDrop(event: DragEvent) {
    dragDepth.current = 0;
    setDragging(false);
    if (!isFileDrag(event)) return;
    event.preventDefault();
    void importFiles(Array.from(event.dataTransfer.files));
  }

  return <>
    <header className="site-header">
      <div className="shell flex min-h-14 items-center">
        <div className="brand">
          <span className="brand-mark"><Icon name="sheet" /></span>
          Folha CTT
        </div>
      </div>
    </header>

    <main className="shell workspace">
      <section className="queue-panel" aria-labelledby="queue-title">
        <div className="queue-heading">
          <h2 id="queue-title">Etiquetas</h2>
          {labels.length > 0 && <button type="button" className="text-action" onClick={clearQueue} disabled={Boolean(activity)}>Limpar fila</button>}
        </div>
        <div className="file-drop" data-dragging={dragging || undefined}
          onDragEnter={onDragEnter} onDragLeave={onDragLeave} onDragOver={onDragOver} onDrop={onDrop}>
          <button ref={addButton} type="button" className="file-button" aria-label="Adicionar PDFs" aria-describedby="drop-help"
            disabled={Boolean(activity)} onClick={() => fileInput.current?.click()}>
            <span className="file-button-icon"><Icon name="plus" /></span>
            <span className="min-w-0">
              <strong className="block font-semibold">Adicionar PDFs</strong>
              <span id="drop-help" className="block text-xs text-muted">ou arraste os ficheiros aqui</span>
            </span>
          </button>
          <input ref={fileInput} type="file" accept=".pdf,application/pdf" multiple hidden disabled={Boolean(activity)} onChange={(event) => {
            const files = Array.from(event.currentTarget.files ?? []);
            event.currentTarget.value = '';
            void importFiles(files);
          }} />
        </div>
        <Status status={importStatus} visuallyHidden={Boolean(labels.length && !warnings.length && importStatus?.fraction === undefined)}
          label="Progresso da importação" />
        {warnings.length > 0 && <details ref={warningBox} className="notice mt-3" open>
          <summary className="font-semibold">Avisos da importação ({warnings.length})</summary>
          <ul className="mt-1 max-h-44 list-disc overflow-auto ps-5 wrap-anywhere">
            {warnings.map((warning, index) => <li key={index}>{warning}</li>)}
          </ul>
        </details>}
        {labels.length > 0 && <ol ref={queueList} aria-label="Ordem da fila" className="queue-list">
          {labels.map((label, index) => {
            const fileName = displayFileName(label.fileName);
            return <li key={label.trackingCode} className="queue-row">
              <div className="min-w-0">
                <p className="text-sm font-semibold tabular-nums">{label.trackingCode}</p>
                <p className="truncate text-xs text-muted" title={fileName}>{fileName} · p. {label.pageIndex + 1}</p>
                <p className="mt-0.5 text-xs text-muted">Folha {Math.floor(positions[index] / POSITIONS_PER_SHEET) + 1} · Posição {positions[index] % POSITIONS_PER_SHEET + 1}</p>
              </div>
              <div className="flex items-center gap-0.5">
                {([
                  ['up', 'Subir', index === 0],
                  ['down', 'Descer', index === labels.length - 1],
                  ['remove', 'Remover', false],
                ] as const).map(([action, name, atBoundary]) => (
                  <button key={action} type="button" data-action={action} aria-label={name + ' ' + label.trackingCode} title={name + ' ' + label.trackingCode}
                    className="queue-action" disabled={Boolean(activity) || atBoundary} onClick={() => changeQueue(index, action)}><Icon name={action} /></button>
                ))}
              </div>
            </li>;
          })}
        </ol>}
        <p className="queue-count" role="status" aria-live="polite" aria-atomic="true">
          {countText(labels.length, 'etiqueta', 'etiquetas')}{sheets > 0 && ' · ' + countText(sheets, 'folha', 'folhas')}
        </p>
      </section>

      <section className="preview-panel" aria-labelledby="preview-title">
        <div className="print-toolbar">
          <div>
            <h1 id="preview-title" className="text-xl leading-tight font-semibold tracking-tight sm:text-2xl">Folha de impressão</h1>
            <p className="mt-0.5 text-xs text-muted">A4 · Tamanho real (100%)</p>
          </div>
          <div className="print-actions">
            <button type="button" className="control control-secondary" disabled={exportDisabled} onClick={() => void prepareExport('download')}>
              <Icon name="save" />Guardar PDF
            </button>
            <button type="button" className="control control-primary" disabled={exportDisabled} onClick={() => void prepareExport('print')}>
              <Icon name="print" />Imprimir
            </button>
          </div>
        </div>
        <Status status={exportStatus} label="Progresso da preparação do PDF" />
        <SheetPreview queue={queue} settings={settings} pageIndex={pageIndex} sheetCount={sheets} selectedCode={selectedCode}
          importing={activity === 'import'} disabled={Boolean(activity)} onPageChange={setPageIndex} onPositionClick={choosePosition}
          onPositionDrop={moveLabel} onCancel={() => setSelectedCode(undefined)} />
      </section>

      <aside className="utility-panel" aria-label="Ajustes e ajuda">
        <details className="utility-disclosure">
          <summary>
            <span>Ajustes de impressão{!settings && <span className="ml-1.5 text-xs text-[#8a3026]">· Corrigir</span>}</span>
            <Icon name="chevron" />
          </summary>
          <fieldset className="utility-content" disabled={Boolean(activity)} onChange={() => setExportStatus(undefined)}>
            <legend className="sr-only">Ajustes de impressão</legend>
            <div className="grid gap-3">
              <label className="field">Formato da etiqueta
                <select value={layout} onChange={(event) => setLayout(event.target.value === 'original' ? 'original' : 'wide')}>
                  <option value="wide">Largo</option>
                  <option value="original">Original CTT</option>
                </select>
              </label>
              <label className="field">Início da disposição automática
                <select value={startSlot} onChange={(event) => arrangeQueue(event.target.value === '2' ? 2 : event.target.value === '1' ? 1 : 0)}>
                  <option value="0">1 · Em cima</option>
                  <option value="1">2 · Ao centro</option>
                  <option value="2">3 · Em baixo</option>
                </select>
              </label>
              <div className="grid grid-cols-2 gap-2">
                <label className="field">Horizontal (mm)
                  <input type="number" min="-2" max="2" step="0.1" defaultValue={initialSettings.offsetXmm} required inputMode="decimal" aria-describedby="offset-hint"
                    aria-invalid={!validOffset(offsetXmm)} onChange={(event) => setOffsetXmm(event.currentTarget.valueAsNumber)} />
                </label>
                <label className="field">Vertical (mm)
                  <input type="number" min="-2" max="2" step="0.1" defaultValue={initialSettings.offsetYmm} required inputMode="decimal" aria-describedby="offset-hint"
                    aria-invalid={!validOffset(offsetYmm)} onChange={(event) => setOffsetYmm(event.currentTarget.valueAsNumber)} />
                </label>
              </div>
            </div>
            <p id="offset-hint" className="mt-2 text-xs text-muted">De −2 a +2 mm, em passos de 0,1. Valores positivos movem para a direita e para baixo.</p>
            <div className="mt-2 grid justify-items-start">
              <button type="button" className="text-action" disabled={!settings || Boolean(activity)} onClick={() => void prepareExport('calibration')}>Folha de calibração</button>
              <button type="button" className="text-action" disabled={!labels.length || Boolean(activity)} onClick={() => arrangeQueue(startSlot)}>Dispor automaticamente</button>
            </div>
          </fieldset>
        </details>
        <details className="utility-disclosure">
          <summary><span>Como imprimir</span><Icon name="chevron" /></summary>
          <div className="utility-content space-y-3 text-sm text-muted">
            <ol className="list-decimal space-y-1.5 ps-4">
              <li>Selecione <strong>Imprimir</strong>. No leitor de PDF, escolha <strong>A4</strong> e <strong>Tamanho real (100%)</strong>.</li>
              <li>Desative o ajuste à página e a impressão sem margens.</li>
              <li>Teste o alinhamento em papel normal ou use a folha de calibração.</li>
            </ol>
            <p>Use PDFs de Correio Registado / Pago online emitidos pelos CTT. O PDF exportado preserva a qualidade original do texto e do código de barras.</p>
            <p>Os ficheiros e os dados de envio ficam neste dispositivo.</p>
          </div>
        </details>
      </aside>
    </main>
  </>;
}
