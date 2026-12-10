import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import TechnicalLogoPreview from '../components/TechnicalLogoPreview';
import TechnicalSplitDrawing from '../components/TechnicalSplitDrawing';
import { rebuildTechnicalArtwork } from '../lib/rebuildTechnicalArtwork';
import TechnicalSheetLayoutEditor, { normalizeTechnicalSheetLayout } from '../components/TechnicalSheetLayoutEditor';
import { MARTINPEL_LOGO_DATA_URL } from '../lib/martinpelLogo';
import { getGarment } from '../lib/garmentRepo';
import { getOrderById, saveTechnicalSheet } from '../lib/orderRepo';
import { normalizeMeasurementGuide } from '../lib/measurementGuide';
import { getSizeScaleLabels } from '../lib/sizeScales';
import '../technical-sheet-page.css';

const EMPTY_FIELDS = {
  description: '',
  reference: '',
  fabric: '',
  customer: '',
  color: '',
  print: '',
  weight: '',
  printColor: '',
  notes: '',
};

const REFERENCE_COLUMNS = ['TOL', 'PP', 'P', 'M', 'G', 'GG', 'G1', 'G2', 'G3', 'G4', 'G5', 'G6', 'G7', 'G8'];
const REFERENCE_ROWS = [
  { id: 'torax', label: 'TORAX', values: { TOL: '1' } },
  { id: 'barra', label: 'BARRA', values: { TOL: '1' } },
  { id: 'comp-cp', label: 'COMP CP', values: { TOL: '1' } },
  { id: 'comp-mg', label: 'COMP MG', values: { TOL: '1' } },
];

const VIEW_LABELS = { front: 'Frente', back: 'Costas', combined: 'Vista adicional', final: 'Arte final' };

const DRAWING_LAYOUTS = ['original', 'split-2', 'split-4', 'split-4-columns', 'split-4-rows'];
const FOUR_LABELS = ['Frente', 'Costas', 'Lateral esquerda', 'Lateral direita'];

function buildPrintViews(drawings, layout) {
  if (drawings.length === 1 && ['split-2', 'split-4'].includes(layout)) {
    return (layout === 'split-4' ? FOUR_LABELS : FOUR_LABELS.slice(0, 2)).map((label, index) => ({
      key: 'part-' + index, label, src: drawings[0][1], mode: layout, index,
    }));
  }
  if (drawings.length === 2 && ['split-4', 'split-4-columns', 'split-4-rows'].includes(layout)) {
    const columns = layout !== 'split-4-rows';
    return FOUR_LABELS.map((label, index) => {
      const sourceIndex = columns ? index % 2 : Math.floor(index / 2);
      const partIndex = columns ? Math.floor(index / 2) : index % 2;
      return { key: 'legacy-' + index, label, src: drawings[sourceIndex][1], mode: columns ? 'split-vertical' : 'split-2', index: partIndex };
    });
  }
  return drawings.map(([view, src]) => ({ key: view, label: VIEW_LABELS[view] || view, src }));
}

function PrintDrawing({ view, enhancement }) {
  if (!view) return <div className="technical-sheet-empty-art">Arte final do pedido não encontrada.</div>;
  if (view.mode || enhancement !== 'original') return <TechnicalSplitDrawing src={view.src} mode={view.mode || 'original'} singleIndex={view.index ?? 0} label={view.label} enhancement={enhancement} />;
  return <figure><img src={view.src} alt={view.label} loading="eager" decoding="async" /></figure>;
}

function safeImageSource(logo) {
  return logo?.processedHighResUrl
    || logo?.processedUrl
    || logo?.printUrl
    || logo?.highResUrl
    || logo?.storageUrl
    || (logo?.sourceType === 'image' ? logo?.sourceUrl : '');
}

async function downloadProductionLogo(logo) {
  const response = await fetch(logo.preview);
  if (!response.ok) throw new Error('Não foi possível baixar o arquivo da logo.');
  const blob = await response.blob();
  const extension = blob.type === 'image/png' ? 'png' : blob.type === 'image/jpeg' ? 'jpg' : blob.type === 'image/webp' ? 'webp' : '';
  if (!extension) throw new Error('Formato de imagem não reconhecido.');
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = (logo.sourceName || 'logo').replace(/\.[^.]+$/, '') + (logo.backgroundRemoved ? '-sem-fundo' : '') + '.' + extension;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

function normalizedGuide(garment, order) {
  const sizeLabels = getSizeScaleLabels(garment?.sizeScale || order?.sizeScale);
  const guide = normalizeMeasurementGuide(garment?.measurementGuide, sizeLabels);
  const hasStructuredRows = guide.rows.length > 0;
  const columns = guide.columns.length ? guide.columns : REFERENCE_COLUMNS;
  const rows = hasStructuredRows
    ? guide.rows
    : REFERENCE_ROWS.map((row) => ({
      ...row,
      values: Object.fromEntries(columns.map((column) => [column, row.values?.[column] || ''])),
    }));
  return { ...guide, columns, rows, hasStructuredRows };
}

export default function TechnicalSheetPage({ isAdmin = false, logout }) {
  const { orderId } = useParams();
  const [order, setOrder] = useState(null);
  const [garment, setGarment] = useState(null);
  const [fields, setFields] = useState(EMPTY_FIELDS);
  const [drawingLayout, setDrawingLayout] = useState('original');
  const [enhancement, setEnhancement] = useState('auto');
  const [rebuild, setRebuild] = useState(false);
  const [rebuildBusy, setRebuildBusy] = useState(false);
  const [rebuiltImages, setRebuiltImages] = useState(null);
  const [layoutConfig, setLayoutConfig] = useState(() => normalizeTechnicalSheetLayout(null));
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    setRebuild(false);
    setRebuiltImages(null);

    getOrderById(orderId)
      .then(async (orderData) => {
        if (!orderData) throw new Error('Pedido não encontrado.');
        const garmentData = await getGarment(orderData.garmentId, { includeArchived: true });
        if (!active) return;
        setOrder(orderData);
        setGarment(garmentData);
        setFields({
          ...EMPTY_FIELDS,
          ...(orderData.technicalSheet?.fields || {}),
        });
        const savedLayout = orderData.technicalSheet?.drawingLayout;
        const garmentLayout = garmentData?.viewLayout;
        const normalizedLayout = savedLayout === 'split-2x2' ? 'split-4' : savedLayout;
        setDrawingLayout(DRAWING_LAYOUTS.includes(normalizedLayout) && normalizedLayout !== 'original'
          ? normalizedLayout
          : (DRAWING_LAYOUTS.includes(garmentLayout) ? garmentLayout : 'original'));
        setEnhancement(['original','auto','maximum'].includes(orderData.technicalSheet?.enhancement) ? orderData.technicalSheet.enhancement : 'auto');
        setLayoutConfig(normalizeTechnicalSheetLayout(orderData.technicalSheet?.layoutConfig));
      })
      .catch((err) => active && setError(err.message || 'Não foi possível abrir a ficha técnica.'))
      .finally(() => active && setLoading(false));

    return () => { active = false; };
  }, [orderId]);

  const guide = useMemo(() => normalizedGuide(garment, order), [garment, order]);
  const drawings = useMemo(() => {
    if (!order) return [];
    const entries = Object.entries(order.finalImages || {}).filter(([, url]) => Boolean(url));
    if (!entries.length && order.finalImageUrl) entries.push(['final', order.finalImageUrl]);
    const rank = { front: 0, back: 1, combined: 2, final: 3 };
    return entries.sort(([a], [b]) => (rank[a] ?? 9) - (rank[b] ?? 9));
  }, [order?.finalImages, order?.finalImageUrl]);
  useEffect(() => {
    if (!rebuild || !order || !garment || !drawings.length) {
      setRebuiltImages(null);
      setRebuildBusy(false);
      return undefined;
    }
    let active = true;
    const urls = [];
    setRebuildBusy(true);
    setRebuiltImages(null);
    (async () => {
      try {
        await document.fonts?.ready;
        const result = {};
        for (const [view] of drawings) {
          const blob = await rebuildTechnicalArtwork(order, garment, view);
          if (!active) return;
          const url = URL.createObjectURL(blob);
          urls.push(url);
          result[view] = url;
        }
        if (active) setRebuiltImages(result);
      } catch (err) {
        if (active) {
          setError('Reconstrução não disponível: ' + (err.message || 'arquivo original indisponível') + ' A arte salva foi mantida.');
          setRebuild(false);
        }
      } finally {
        if (active) setRebuildBusy(false);
      }
    })();
    return () => { active = false; urls.forEach(url => URL.revokeObjectURL(url)); };
  }, [rebuild, order?.id, order?.designVersion, garment, drawings]);
  const printViews = useMemo(() => buildPrintViews(drawings.map(([view, src]) => [view, (rebuild && rebuiltImages?.[view]) || src]), drawingLayout), [drawings, drawingLayout, rebuild, rebuiltImages]);
  // Never sharpen or resample the fresh logo layer after reconstruction.
  const effectiveEnhancement = rebuild && rebuiltImages ? 'original' : enhancement;

  const logoPreviews = useMemo(
    () => (order?.logos || []).map((logo) => ({ ...logo, preview: safeImageSource(logo) })).filter((logo) => logo.preview),
    [order],
  );

  function updateField(key, value) {
    setFields((current) => ({ ...current, [key]: value }));
    setMessage('');
  }

  async function save({ silent = false } = {}) {
    if (!orderId) return false;
    setSaving(true);
    setError('');
    try {
      await saveTechnicalSheet(orderId, { fields, drawingLayout, layoutConfig, enhancement });
      setOrder((current) => current ? {
        ...current,
        technicalSheet: { fields: { ...fields }, drawingLayout, layoutConfig, enhancement, savedAt: new Date().toISOString() },
      } : current);
      if (!silent) setMessage('Ficha técnica salva no pedido.');
      return true;
    } catch (err) {
      setError(err.message || 'Não foi possível salvar a ficha técnica.');
      return false;
    } finally {
      setSaving(false);
    }
  }

  async function printSheet() {
    if (rebuildBusy || (rebuild && !rebuiltImages)) return;
    const saved = await save({ silent: true });
    if (!saved) return;
    setMessage('Ficha salva. Abrindo impressão…');
    try {
      await document.fonts?.ready;
      const deadlineViews = Date.now() + 20000;
      while (document.querySelector('.technical-sheet-print-document [data-view-status="pending"]') && Date.now() < deadlineViews) {
        await new Promise(resolve => setTimeout(resolve, 80));
      }
      if (document.querySelector('.technical-sheet-print-document [data-view-status="pending"], .technical-sheet-print-document [data-view-status="error"]')) throw new Error('Não foi possível preparar todas as vistas.');
      const images = [...document.querySelectorAll('.technical-sheet-print-document img')];
      await Promise.all(images.map(image => image.decode()));
      const deadline = Date.now() + 10000;
      while (document.querySelector('.technical-sheet-print-document [data-logo-ready="pending"]') && Date.now() < deadline) {
        await new Promise(resolve => setTimeout(resolve, 60));
      }
      if (document.querySelector('.technical-sheet-print-document [data-logo-ready="pending"]')) throw new Error('Prévia da logo ainda não carregada.');
      window.print();
    } catch {
      setError('Uma imagem da ficha não carregou. Aguarde e tente imprimir novamente.');
    }
  }

  if (loading) return <main className="technical-sheet-loading">Carregando ficha técnica…</main>;
  if (!order) {
    return (
      <main className="technical-sheet-loading">
        <div>
          <strong>Ficha técnica indisponível</strong>
          <p>{error || 'Pedido não encontrado.'}</p>
          <Link to={isAdmin ? '/admin' : '/meus-pedidos'}>Voltar aos pedidos</Link>
        </div>
      </main>
    );
  }

  return (
    <main className="technical-sheet-screen">
      <div className="technical-sheet-toolbar no-print">
        <div>
          <span>Pedido {order.displayCode || order.id}</span>
          <strong>Ficha Técnica</strong>
          <small>Preencha o cabeçalho, confira a arte e salve antes de imprimir.</small>
        </div>
        <div className="technical-sheet-toolbar-actions">
          <div className="technical-sheet-layout-toggle">
            <span>Formato do desenho</span>
            <button
              type="button"
              className={drawingLayout === 'original' ? 'active' : ''}
              onClick={() => setDrawingLayout('original')}
            >
              Original
            </button>
            <button
              type="button"
              className={drawingLayout === 'split-2' ? 'active' : ''}
              onClick={() => setDrawingLayout('split-2')}
              disabled={drawings.length !== 1}
              title={drawings.length === 1 ? 'Divide a prancha atual em Frente e Costas.' : 'Disponível quando existe uma única imagem de desenho técnico.'}
            >
              2 vistas
            </button>
            <button
              type="button"
              className={drawingLayout === 'split-4' ? 'active' : ''}
              onClick={() => setDrawingLayout('split-4')}
              disabled={drawings.length !== 1}
              title={drawings.length === 1 ? 'Divide a prancha atual em Frente, Costas e laterais.' : 'Disponível quando existe uma única imagem de desenho técnico.'}
            >
              4 vistas
            </button>
            {drawings.length === 2 && <>
              <button type="button" className={['split-4','split-4-columns'].includes(drawingLayout) ? 'active' : ''} onClick={() => setDrawingLayout('split-4-columns')} title="Cada arquivo contém duas vistas empilhadas: frente/lateral e costas/lateral.">4 vistas · empilhadas</button>
              <button type="button" className={drawingLayout === 'split-4-rows' ? 'active' : ''} onClick={() => setDrawingLayout('split-4-rows')} title="Cada arquivo contém duas vistas lado a lado.">4 vistas · lado a lado</button>
            </>}
            <small>{printViews.length} vista(s) · uma por folha</small>
            <label className="technical-enhancement-control" title="Reconstrói a peça com os arquivos originais do catálogo. Confira cores e posições com a arte aprovada antes de imprimir.">
              <input type="checkbox" checked={rebuild} disabled={rebuildBusy} onChange={event => { setError(''); setRebuild(event.target.checked); setMessage(''); }} />
              Reconstruir logos em alta resolução (prioridade de qualidade)
            </label>
            {rebuildBusy && <small>Reconstruindo personalização…</small>}
            {rebuild && rebuiltImages && <small>Reconstrução pronta: logos originais reaplicadas, sem filtro de nitidez. Compare cores e posições com a arte aprovada antes de imprimir.</small>}
            <label className="technical-enhancement-control">Qualidade das vistas
              <select value={enhancement} disabled={rebuild} onChange={event => setEnhancement(event.target.value)}>
                <option value="original">Original · sem tratamento</option>
                <option value="auto">Recuperação automática (recomendado)</option>
                <option value="maximum">Nitidez reforçada · até 3×</option>
              </select>
            </label>
          </div>
          <Link className="button button-secondary" to={isAdmin ? '/admin' : '/meus-pedidos'}>← Voltar</Link>
          <button className="button button-secondary" type="button" onClick={() => save()} disabled={saving}>
            {saving ? 'Salvando…' : 'Salvar ficha'}
          </button>
          <button className="button button-primary" type="button" onClick={printSheet} disabled={saving || rebuildBusy || (rebuild && !rebuiltImages)}>
            Imprimir / Salvar PDF
          </button>
          {logout && <button className="button admin-logout-button" type="button" onClick={logout}>Sair</button>}
        </div>
      </div>

      {(message || error) && (
        <div className={error ? 'notice notice-error no-print' : 'notice notice-success no-print'}>
          {error || message}
        </div>
      )}

      <TechnicalSheetLayoutEditor
        value={layoutConfig}
        onChange={setLayoutConfig}
        hasLogos={logoPreviews.length > 0}
      />

      <article className="technical-sheet-paper technical-sheet-configurable-paper no-print">
        {layoutConfig.blocks.map((block) => {
          if (!block.visible) return null;
          if (block.id === 'logos' && logoPreviews.length === 0) return null;

          const className = [
            'technical-sheet-layout-section',
            `technical-sheet-layout-${block.id}`,
            `technical-sheet-size-${block.size}`,
            block.breakBefore ? 'technical-sheet-break-before' : '',
          ].filter(Boolean).join(' ');

          if (block.id === 'header') {
            return (
              <section className={className} key={block.id}>
                <div className="technical-sheet-titlebar">FICHA TÉCNICA</div>
                <section className="technical-sheet-header-grid">
                  <div className="technical-sheet-logo">
                    <img src={MARTINPEL_LOGO_DATA_URL} alt="Martinpel Uniformes e EPI's" />
                  </div>

                  <table className="technical-sheet-meta-table">
                    <tbody>
                      <tr>
                        <th>DESCRIÇÃO</th>
                        <td colSpan="3">
                          <input
                            value={fields.description}
                            onChange={(event) => updateField('description', event.target.value)}
                            placeholder={order.garmentName || 'Preencher'}
                          />
                        </td>
                      </tr>
                      <tr>
                        <th>REFERÊNCIA</th>
                        <td><input value={fields.reference} onChange={(event) => updateField('reference', event.target.value)} /></td>
                        <th>TECIDO</th>
                        <td><input value={fields.fabric} onChange={(event) => updateField('fabric', event.target.value)} /></td>
                      </tr>
                      <tr>
                        <th>CLIENTE</th>
                        <td><input value={fields.customer} onChange={(event) => updateField('customer', event.target.value)} placeholder={order.customerName || ''} /></td>
                        <th>COR</th>
                        <td><input value={fields.color} onChange={(event) => updateField('color', event.target.value)} /></td>
                      </tr>
                      <tr>
                        <th>ESTAMPA</th>
                        <td><input value={fields.print} onChange={(event) => updateField('print', event.target.value)} /></td>
                        <th>GRAMATURA</th>
                        <td><input value={fields.weight} onChange={(event) => updateField('weight', event.target.value)} /></td>
                      </tr>
                      <tr>
                        <th>COR ESTAMPA</th>
                        <td><input value={fields.printColor} onChange={(event) => updateField('printColor', event.target.value)} /></td>
                        <th>OBS</th>
                        <td><input value={fields.notes} onChange={(event) => updateField('notes', event.target.value)} /></td>
                      </tr>
                    </tbody>
                  </table>
                </section>
              </section>
            );
          }

          if (block.id === 'drawing') {
            return (
              <section className={className} key={block.id}>
                <div className="technical-sheet-titlebar">DESENHO TÉCNICO</div>
                <section className="technical-sheet-drawing technical-sheet-drawing-main">
                  {printViews.length ? (
                    <div className="technical-sheet-garments technical-sheet-view-review">
                      {printViews.map(view => (
                        <div className="technical-view-review-item" key={view.key}>
                          <PrintDrawing view={view} enhancement={rebuiltImages ? 'original' : enhancement} />
                          <strong>{view.label}</strong>
                        </div>
                      ))}
                    </div>
                  ) : <div className="technical-sheet-empty-art">Arte final do pedido não encontrada.</div>}
                </section>
              </section>
            );
          }

          if (block.id === 'logos') {
            return (
              <section className={className} key={block.id}>
                <div className="technical-sheet-titlebar">LOGOS E DETALHES DE PERSONALIZAÇÃO</div>
                <div className="technical-sheet-logo-detail-grid">
                  {logoPreviews.map((logo, index) => (
                    <figure key={logo.id || `${logo.sourceName}-${index}`}>
                      <div className="technical-sheet-logo-detail-image">
                        <TechnicalLogoPreview src={logo.preview} alt={logo.sourceName || `Logo ${index + 1}`} />
                      </div>
                      <figcaption>
                        <strong>{logo.sourceName || `Logo ${index + 1}`}</strong>
                        <span>{logo.backgroundRemoved ? 'Arquivo sem fundo em resolução integral' : 'Imagem utilizada no pedido'}</span>
                        <button type="button" className="button button-secondary no-print" onClick={() => downloadProductionLogo(logo).catch(err => setError(err.message))}>Baixar logo {logo.backgroundRemoved ? 'sem fundo' : 'original'}</button>
                        {logo.sourceType === 'pdf' && logo.originalUrl && <a className="no-print" href={logo.originalUrl} target="_blank" rel="noreferrer">Abrir PDF original</a>}
                      </figcaption>
                    </figure>
                  ))}
                </div>
              </section>
            );
          }

          if (block.id === 'measurements') {
            return (
              <section className={className} key={block.id}>
                <div className="technical-sheet-titlebar">TABELA DE MEDIDAS</div>
                <section className="technical-sheet-measurements">
                  {guide.imageUrl && !guide.hasStructuredRows ? (
                    <img className="technical-sheet-measurement-image" src={guide.imageUrl} alt={guide.title || 'Tabela de medidas'} />
                  ) : (
                    <div className="technical-sheet-table-scroll">
                      <table>
                        <thead>
                          <tr>
                            <th>NOME</th>
                            {guide.columns.map((column) => <th key={column}>{column}</th>)}
                          </tr>
                        </thead>
                        <tbody>
                          {guide.rows.map((row) => (
                            <tr key={row.id}>
                              <th>{row.label || '—'}</th>
                              {guide.columns.map((column) => <td key={column}>{row.values?.[column] || ''}</td>)}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </section>
              </section>
            );
          }

          return null;
        })}

        <footer className="technical-sheet-footer">
          <span>Pedido: {order.displayCode || order.id}</span>
          <span>Quantidade: {Number(order.quantity) || 0}</span>
          <span>Versão: V{Number(order.designVersion) || 1}</span>
        </footer>
      </article>

      <article className="technical-sheet-print-document print-only">
        <section className="technical-print-page technical-print-page-first">
          <div className="technical-sheet-titlebar">FICHA TÉCNICA</div>

          <section className="technical-print-header-grid">
            <div className="technical-sheet-logo">
              <img src={MARTINPEL_LOGO_DATA_URL} alt="Martinpel Uniformes e EPI's" />
            </div>

            <table className="technical-print-meta-table">
              <tbody>
                <tr>
                  <th>DESCRIÇÃO</th>
                  <td colSpan="3">{fields.description || order.garmentName || '—'}</td>
                </tr>
                <tr>
                  <th>REFERÊNCIA</th>
                  <td>{fields.reference || '—'}</td>
                  <th>TECIDO</th>
                  <td>{fields.fabric || '—'}</td>
                </tr>
                <tr>
                  <th>CLIENTE</th>
                  <td>{fields.customer || order.customerName || '—'}</td>
                  <th>COR</th>
                  <td>{fields.color || '—'}</td>
                </tr>
                <tr>
                  <th>ESTAMPA</th>
                  <td>{fields.print || '—'}</td>
                  <th>GRAMATURA</th>
                  <td>{fields.weight || '—'}</td>
                </tr>
                <tr>
                  <th>COR ESTAMPA</th>
                  <td>{fields.printColor || '—'}</td>
                  <th>OBS</th>
                  <td>{fields.notes || '—'}</td>
                </tr>
              </tbody>
            </table>
          </section>

          <div className="technical-sheet-titlebar">
            {printViews[0]?.label || 'DESENHO TÉCNICO'}
          </div>

          <section className="technical-print-view-stage technical-print-view-stage-first">
            <PrintDrawing view={printViews[0]} enhancement={rebuiltImages ? 'original' : enhancement} />
          </section>

          <footer className="technical-sheet-footer">
            <span>Pedido: {order.displayCode || order.id}</span>
            <span>Quantidade: {Number(order.quantity) || 0}</span>
            <span>Versão: V{Number(order.designVersion) || 1}</span>
          </footer>
        </section>

        {printViews.slice(1).map(view => (
          <section className="technical-print-page technical-print-page-view" key={view.key}>
            <div className="technical-sheet-titlebar">{view.label}</div>
            <section className="technical-print-view-stage"><PrintDrawing view={view} enhancement={rebuiltImages ? 'original' : enhancement} /></section>
            <footer className="technical-sheet-footer">
              <span>Pedido: {order.displayCode || order.id}</span>
              <span>{view.label}</span>
              <span>Versão: V{Number(order.designVersion) || 1}</span>
            </footer>
          </section>
        ))}

        <section className="technical-print-page technical-print-page-final">
          {logoPreviews.length > 0 && (
            <>
              <div className="technical-sheet-titlebar">LOGOS E DETALHES</div>
              <div className={`technical-print-logo-grid count-${Math.min(logoPreviews.length, 6)}`}>
                {logoPreviews.map((logo, index) => (
                  <figure key={logo.id || `${logo.sourceName}-print-${index}`}>
                    <div className="technical-print-logo-image">
                      <img className="technical-logo-original" src={logo.preview} alt={logo.sourceName || `Logo ${index + 1}`} loading="eager" decoding="async" />
                    </div>
                    <figcaption>{logo.sourceName || `Logo ${index + 1}`}</figcaption>
                  </figure>
                ))}
              </div>
            </>
          )}

          <div className="technical-sheet-titlebar technical-print-measure-title">TABELA DE MEDIDAS</div>
          <section className="technical-print-measurements">
            {guide.imageUrl && !guide.hasStructuredRows ? (
              <img className="technical-sheet-measurement-image" src={guide.imageUrl} alt={guide.title || 'Tabela de medidas'} />
            ) : (
              <table>
                <thead>
                  <tr>
                    <th>NOME</th>
                    {guide.columns.map((column) => <th key={column}>{column}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {guide.rows.map((row) => (
                    <tr key={row.id}>
                      <th>{row.label || '—'}</th>
                      {guide.columns.map((column) => <td key={column}>{row.values?.[column] || ''}</td>)}
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>

          <footer className="technical-sheet-footer">
            <span>Pedido: {order.displayCode || order.id}</span>
            <span>Quantidade: {Number(order.quantity) || 0}</span>
            <span>Versão: V{Number(order.designVersion) || 1}</span>
          </footer>
        </section>
      </article>
    </main>
  );
}
