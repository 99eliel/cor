import { useEffect, useState } from 'react';

const LABELS = {
  'split-2': ['Frente', 'Costas'],
  'split-vertical': ['Superior', 'Inferior'],
  'split-4': ['Frente', 'Costas', 'Lateral esquerda', 'Lateral direita'],
};

const pending = new Map();
function splitDrawing(source, mode, singleIndex) {
  const key = JSON.stringify([source, mode, singleIndex]);
  if (pending.has(key)) return pending.get(key);
  const task = new Promise((resolve, reject) => {
    const image = new Image();
    image.crossOrigin = 'anonymous';
    image.onerror = () => reject(new Error('Não foi possível carregar a arte.'));
    image.onload = () => {
      try {
        const w = image.naturalWidth, h = image.naturalHeight;
        if (w < 2 || h < 2) throw new Error('Imagem inválida.');
        const x = Math.floor(w/2), y = Math.floor(h/2);
        const cuts = mode === 'split-vertical'
          ? [[0,0,w,y],[0,y,w,h-y]]
          : mode === 'split-2'
            ? [[0,0,x,h],[x,0,w-x,h]]
            : [[0,0,x,y],[x,0,w-x,y],[0,y,x,h-y],[x,y,w-x,h-y]];
        const indices = Number.isInteger(singleIndex) ? [singleIndex] : cuts.map((_, i) => i);
        resolve(indices.map(index => {
          const [sx,sy,sw,sh] = cuts[index];
          // Preserve every source pixel. No second resize, JPEG compression or
          // artificial sharpening: small text and garment seams stay faithful.
          const canvas = document.createElement('canvas');
          canvas.width = sw;
          canvas.height = sh;
          const ctx = canvas.getContext('2d');
          if (!ctx) throw new Error('Canvas indisponível.');
          ctx.drawImage(image,sx,sy,sw,sh,0,0,sw,sh);
          const url = canvas.toDataURL('image/png');
          canvas.width = 0;
          canvas.height = 0;
          return { url, index, width: sw, height: sh };
        }));
      } catch (err) { reject(err); }
    };
    image.src = source;
  });
  pending.set(key, task);
  // Share in-flight work between the screen and print layout, not permanent storage.
  task.then(() => { if (pending.get(key) === task) pending.delete(key); }, () => { if (pending.get(key) === task) pending.delete(key); });
  return task;
}

export default function TechnicalSplitDrawing({ src, mode = 'split-4', singleIndex = null, label, className = '' }) {
  const [result, setResult] = useState({ status: 'pending', parts: [] });
  const identity = JSON.stringify([src, mode, singleIndex]);
  useEffect(() => {
    let active = true;
    setResult({ identity, status: 'pending', parts: [] });
    if (src) splitDrawing(src, mode, singleIndex).then(parts => {
      if (active) setResult({ identity, status: 'ready', parts });
    }, () => {
      if (active) setResult({ identity, status: 'error', parts: [] });
    });
    else setResult({ identity, status: 'error', parts: [] });
    return () => { active = false; };
  }, [src, mode, singleIndex, identity]);
  const status = result.identity === identity ? result.status : 'pending';
  const labels = LABELS[mode] || LABELS['split-4'];
  return (
    <div data-view-status={status} className={`technical-sheet-split-grid is-${mode} ${Number.isInteger(singleIndex) ? 'is-single-part' : ''} ${className}`.trim()}>
      {status === 'pending' && <span>Preparando vista em resolução original…</span>}
      {status === 'error' && <span>Não foi possível recortar a vista. Confira a imagem cadastrada.</span>}
      {status === 'ready' && result.parts.map(part => (
        <figure key={part.index}>
          <img src={part.url} alt={label || labels[part.index]} loading="eager" decoding="async" />
          <figcaption>{label || labels[part.index]}</figcaption>
        </figure>
      ))}
    </div>
  );
}
