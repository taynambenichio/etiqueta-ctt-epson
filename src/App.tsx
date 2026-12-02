import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { DragEvent } from 'react';
import { displayFileName } from './file-name.js';
import { exportLabels, inspectPdf, makeCalibrationPdf } from './pdf-engine.js';
import { moveToPosition, positionSheetCount, POSITIONS_PER_SHEET, resolvePositions } from './placement.js';
import { SheetPreview } from './SheetPreview.js';
import { DEFAULT_SETTINGS, type SheetSettings } from './types.js';
import { appendQueue, editQueue, EMPTY_QUEUE, MAX_QUEUE_LABELS, MAX_QUEUE_MIB, validOffset, type QueueAction } from './ui-state.js';

const STORAGE_KEY = 'folha-ctt.settings.v1';
const MAX_FILES = 100;
const MAX_FILE_MIB = 50;
const MEBIBYTE = 1024 * 1024;

type Activity = 'import' | 'export';
type ExportKind = 'download' | 'print' | 'calibration';
type OperationStatus = { message: string; fraction?: number; isError?: boolean };

function restoreSettings(): SheetSettings {
  try {
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null') as unknown;
    if (stored && typeof stored === 'object') {
      const { layout, startSlot, offsetXmm, offsetYmm } = stored as Partial<SheetSettings>;
      return {
        layout: layout === 'wide' ? 'wide' : DEFAULT_SETTINGS.layout,
        startSlot: startSlot === 1 || startSlot === 2 ? startSlot : DEFAULT_SETTINGS.startSlot,
        offsetXmm: validOffset(offsetXmm) ? offsetXmm : DEFAULT_SETTINGS.offsetXmm,
        offsetYmm: validOffset(offsetYmm) ? offsetYmm : DEFAULT_SETTINGS.offsetYmm,
      };
    }
  } catch {
    // O navegador pode restringir o armazenamento local.
  }
  return DEFAULT_SETTINGS;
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

function Status({ status, label }: { status?: OperationStatus; label: string }) {
  return <div className={`wrap-anywhere text-sm ${status?.isError ? 'text-[#8a3026]' : 'text-muted'}`}>
    {status?.fraction !== undefined && (
      <progress className="mt-3 mb-1 block h-2 w-full accent-teal" aria-label={label} max={1} value={status.fraction} />
    )}
    <p className={status?.message ? 'mt-2' : 'sr-only'} role="status" aria-live="polite" aria-atomic="true">{status?.message}</p>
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
      localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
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
    <header className="bg-[#102b38] text-white">
      <div className="shell flex min-h-[4.1rem] items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 text-lg font-bold tracking-tight">
          <span className="grid size-7 content-center justify-items-center gap-[3px] rounded-md bg-[#adedd5]" aria-hidden="true">
            {[0, 1, 2].map((line) => <i key={line} className="h-0.5 w-3.5 rounded-full bg-[#153c37]" />)}
          </span>
          Folha CTT
        </div>
        <span className="flex items-center gap-2 text-sm font-medium text-[#dcf4ea]"><span className="size-2 rounded-full bg-[#9ce8ca]" aria-hidden="true" />Processamento local</span>
      </div>
    </header>

    <main className="shell">
      <div className="pt-7 pb-5 sm:pt-10 sm:pb-7">
        <h1 className="text-[clamp(2.15rem,5vw,3.65rem)] leading-[1.06] font-extrabold tracking-[-.06em]">Etiquetas, prontas.</h1>
        <p className="mt-3 text-base text-muted sm:text-lg">Reúna os seus PDFs de Correio Registado e imprima até três etiquetas por folha A4.</p>
      </div>

      <div className="grid items-start gap-5 md:grid-cols-[minmax(0,.95fr)_minmax(0,1.05fr)]">
        <div className="grid min-w-0 gap-5">
          <section className="panel" aria-labelledby="queue-title">
            <div className="mb-4 flex min-h-7 items-center justify-between gap-3">
              <h2 id="queue-title">Fila de etiquetas</h2>
              <button type="button" className="text-action" onClick={clearQueue} disabled={Boolean(activity) || labels.length === 0}>Limpar fila</button>
            </div>
            <div className={`grid justify-items-center gap-1 rounded-xl border border-dashed p-4 text-center ${dragging ? 'border-teal bg-[#def1e7] outline-2 outline-offset-2 outline-[#11795f]' : 'border-[#7eaaa0] bg-[#f3f9f6]'}`}
              onDragEnter={onDragEnter} onDragLeave={onDragLeave} onDragOver={onDragOver} onDrop={onDrop}>
              <span className="mb-0.5 grid size-[2.1rem] place-items-center rounded-lg bg-[#ddf1e7] text-xl leading-none font-bold text-teal" aria-hidden="true">↑</span>
              <strong>Arraste os PDFs para aqui</strong>
              <p id="drop-help" className="text-sm text-muted">Correio Registado · Pago online</p>
              <button ref={addButton} type="button" className="control control-secondary mt-2" aria-describedby="drop-help" disabled={Boolean(activity)} onClick={() => fileInput.current?.click()}>Adicionar PDFs</button>
              <input ref={fileInput} type="file" accept=".pdf,application/pdf" multiple hidden disabled={Boolean(activity)} onChange={(event) => {
                const files = Array.from(event.currentTarget.files ?? []);
                event.currentTarget.value = '';
                void importFiles(files);
              }} />
            </div>
            <Status status={importStatus} label="Progresso da importação" />
            {warnings.length > 0 && <details ref={warningBox} className="notice mt-3" open>
              <summary className="font-semibold">Avisos da importação ({warnings.length})</summary>
              <ul className="mt-1 max-h-44 list-disc overflow-auto ps-5 wrap-anywhere">
                {warnings.map((warning, index) => <li key={index}>{warning}</li>)}
              </ul>
            </details>}
            {labels.length === 0 ? <p className="mt-3 text-sm text-muted">As etiquetas importadas aparecem aqui.</p> : (
              <ol ref={queueList} aria-label="Ordem da fila" className="-mx-1 mt-2 grid max-h-[22rem] gap-1.5 overflow-auto p-1">
                {labels.map((label, index) => <li key={label.trackingCode} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 rounded-lg border border-line bg-[#f8fbfa] py-1.5 pr-2 pl-2.5">
                  <div className="wrap-anywhere">
                    <p className="text-sm font-bold tabular-nums">{label.trackingCode}</p>
                    <p className="text-sm text-muted">Folha {Math.floor(positions[index] / POSITIONS_PER_SHEET) + 1} · Posição {positions[index] % POSITIONS_PER_SHEET + 1}</p>
                    <p className="text-sm text-muted">{displayFileName(label.fileName)} · p. {label.pageIndex + 1}</p>
                  </div>
                  <div className="flex items-center gap-1">
                    {([
                      ['up', '↑', 'Subir', index === 0],
                      ['down', '↓', 'Descer', index === labels.length - 1],
                      ['remove', '×', 'Remover', false],
                    ] as const).map(([action, symbol, name, atBoundary]) => (
                      <button key={action} type="button" data-action={action} aria-label={`${name} ${label.trackingCode}`} title={`${name} ${label.trackingCode}`}
                        className={`queue-action ${action === 'remove' ? 'text-[#8a3026] enabled:hover:bg-[#faeae7]' : ''}`}
                        disabled={Boolean(activity) || atBoundary} onClick={() => changeQueue(index, action)}>{symbol}</button>
                    ))}
                  </div>
                </li>)}
              </ol>
            )}
            <p className="mt-3 font-semibold text-[#25414b] tabular-nums" role="status" aria-live="polite" aria-atomic="true">
              {countText(labels.length, 'etiqueta', 'etiquetas')} · {countText(sheets, 'folha', 'folhas')}
            </p>
          </section>

          <section className="panel" aria-labelledby="settings-title">
            <h2 id="settings-title" className="mb-4">Configuração da folha</h2>
            <fieldset disabled={Boolean(activity)} onChange={() => setExportStatus(undefined)}>
              <legend className="sr-only">Configuração da folha</legend>
              <div className="grid grid-cols-1 gap-3 min-[26rem]:grid-cols-2">
                <label className="field">Formato da etiqueta
                  <select value={layout} onChange={(event) => setLayout(event.target.value === 'wide' ? 'wide' : 'original')}>
                    <option value="original">Original CTT</option>
                    <option value="wide">Largo — experimental</option>
                  </select>
                </label>
                <label className="field">Início da disposição automática
                  <select value={startSlot} onChange={(event) => arrangeQueue(event.target.value === '2' ? 2 : event.target.value === '1' ? 1 : 0)}>
                    <option value="0">1 · Em cima</option>
                    <option value="1">2 · Ao centro</option>
                    <option value="2">3 · Em baixo</option>
                  </select>
                </label>
                <label className="field">Ajuste horizontal (mm)
                  <input type="number" min="-2" max="2" step="0.1" defaultValue={initialSettings.offsetXmm} required inputMode="decimal" aria-describedby="offset-hint"
                    aria-invalid={!validOffset(offsetXmm)} onChange={(event) => setOffsetXmm(event.currentTarget.valueAsNumber)} />
                </label>
                <label className="field">Ajuste vertical (mm)
                  <input type="number" min="-2" max="2" step="0.1" defaultValue={initialSettings.offsetYmm} required inputMode="decimal" aria-describedby="offset-hint"
                    aria-invalid={!validOffset(offsetYmm)} onChange={(event) => setOffsetYmm(event.currentTarget.valueAsNumber)} />
                </label>
              </div>
              <p id="offset-hint" className="mt-2.5 text-sm text-muted">De −2 a +2 mm, em passos de 0,1. Valores positivos movem para a direita e para baixo.</p>
              {layout === 'wide' && <p className="notice mt-3">O código de barras e a marca de porte mantêm o tamanho original. As moradas do remetente e do destinatário mantêm o conteúdo e aparecem maiores, noutras posições. A aceitação do formato largo pelos CTT ainda precisa de confirmação.</p>}
            </fieldset>
          </section>
        </div>

        <section className="panel" aria-labelledby="preview-title">
          <div className="mb-4 flex flex-wrap items-start justify-between gap-2.5">
            <h2 id="preview-title">Pré-visualização</h2>
            <span className="rounded-md bg-[#edf3f3] px-2 py-1 text-sm whitespace-nowrap text-[#31535c]">A4 · 210 × 297 mm</span>
          </div>
          <SheetPreview queue={queue} settings={settings} pageIndex={pageIndex} sheetCount={sheets} selectedCode={selectedCode}
            importing={activity === 'import'} disabled={Boolean(activity)} onPageChange={setPageIndex} onPositionClick={choosePosition}
            onPositionDrop={moveLabel} onCancel={() => setSelectedCode(undefined)} onArrange={() => arrangeQueue(startSlot)} />
          <p className="mt-3 mb-2 text-sm text-muted">Imprima a partir do PDF exportado. O texto e o código de barras mantêm a qualidade do ficheiro original, sem conversão para JPEG.</p>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className="control flex-[1_1_12rem] border-transparent bg-teal text-white enabled:hover:bg-teal-dark" disabled={exportDisabled} onClick={() => void prepareExport('download')}>Descarregar PDF</button>
            <button type="button" className="control control-secondary flex-[1_1_12rem]" disabled={exportDisabled} onClick={() => void prepareExport('print')}>Abrir PDF para imprimir</button>
            <div className="flex w-full justify-center">
              <button type="button" className="text-action min-h-8" disabled={Boolean(activity) || !settings} onClick={() => void prepareExport('calibration')}>Folha de calibração</button>
            </div>
          </div>
          <Status status={exportStatus} label="Progresso da preparação do PDF" />
        </section>
      </div>

      <section className="panel mt-5 grid gap-2.5 md:grid-cols-[minmax(0,.73fr)_minmax(0,1.27fr)] md:gap-5" aria-labelledby="guide-title">
        <div><h2 id="guide-title">Antes de imprimir</h2><p className="mt-1.5 text-sm text-muted">Use a folha de calibração para acertar a posição na sua impressora.</p></div>
        <ol className="list-decimal space-y-1 ps-5 text-sm text-muted">
          <li>Selecione papel <strong>A4</strong> e <strong>Tamanho real (100%)</strong>.</li>
          <li>Desative o ajuste à página e a impressão sem margens.</li>
          <li>Imprima primeiro em papel normal e sobreponha-o à folha de etiquetas para confirmar o alinhamento.</li>
        </ol>
      </section>

      <footer className="space-y-1.5 pt-4 pb-7 text-sm text-muted">
        <p>Os PDFs e os dados de envio ficam neste dispositivo. A ferramenta funciona sem conta e sem enviar ficheiros.</p>
        <p>Use o PDF original de cada envio emitido pelos CTT em Correio Registado / Pago online. O porte é emitido pelos CTT.</p>
      </footer>
    </main>
  </>;
}
