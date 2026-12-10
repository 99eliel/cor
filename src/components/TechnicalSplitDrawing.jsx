import { useEffect, useState } from 'react';

const LABELS = {
  'split-2': ['Frente', 'Costas'],
  'split-vertical': ['Superior', 'Inferior'],
  'split-4': ['Frente', 'Costas', 'Lateral esquerda', 'Lateral direita'],
};

// Local, conservative luminance-only unsharp mask. Never invent logo or seam detail.
function enhanceCrop(canvas, level) {
  if (level === 'original') return canvas;
  const w = canvas.width, h = canvas.height;
  const target = level === 'maximum' ? 3200 : 2600;
  const factor = Math.max(1, Math.min(level === 'maximum' ? 3 : 2, target / Math.max(w,h), Math.sqrt(9000000 / (w*h))));
  const output = document.createElement('canvas');
  output.width = Math.round(w * factor);
  output.height = Math.round(h * factor);
  const ctx = output.getContext('2d', { willReadFrequently: true });
  if (!ctx) return canvas;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(canvas, 0, 0, output.width, output.height);
  // At high native resolution, avoid sharpening an already adequate asset in automatic mode.
  if (level === 'auto' && Math.max(w,h) >= 2400) return output;
  const width = output.width, height = output.height;
  const frame = ctx.getImageData(0,0,width,height);
  const pixels = frame.data;
  const luminance = new Uint8Array(width*height);
  for (let p=0, i=0; p<luminance.length; p++,i+=4) {
    luminance[p] = Math.round(.2126*pixels[i]+.7152*pixels[i+1]+.0722*pixels[i+2]);
  }
  const radius = Math.max(1, Math.round(factor));
  const amount = level === 'maximum' ? .72 : .48;
  const limit = level === 'maximum' ? 16 : 10;
  for (let y=radius;y<height-radius;y++) {
    for (let x=radius;x<width-radius;x++) {
      const p=y*width+x, i=p*4;
      if (pixels[i+3]!==255) continue;
      const center=luminance[p];
      const blur=(luminance[p-radius]+luminance[p+radius]+luminance[p-radius*width]+luminance[p+radius*width]+4*center)/8;
      const diff=center-blur;
      if (Math.abs(diff)<2) continue;
      const delta=Math.max(-limit,Math.min(limit,diff*amount));
      // Apply the same bounded delta to RGB, avoiding chromatic shifts and clipping.
      const lo=Math.min(pixels[i],pixels[i+1],pixels[i+2]);
      const hi=Math.max(pixels[i],pixels[i+1],pixels[i+2]);
      const safe=Math.max(-lo,Math.min(255-hi,delta));
      pixels[i]+=safe; pixels[i+1]+=safe; pixels[i+2]+=safe;
    }
  }
  ctx.putImageData(frame,0,0);
  return output;
}

const pending = new Map();
function splitDrawing(source, mode, singleIndex, enhancement) {
  const key = JSON.stringify([source, mode, singleIndex, enhancement]);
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
        const cuts = mode === 'original' ? [[0,0,w,h]] : mode === 'split-vertical'
          ? [[0,0,w,y],[0,y,w,h-y]]
          : mode === 'split-2'
            ? [[0,0,x,h],[x,0,w-x,h]]
            : [[0,0,x,y],[x,0,w-x,y],[0,y,x,h-y],[x,y,w-x,h-y]];
        const indices = Number.isInteger(singleIndex) ? [singleIndex] : cuts.map((_, i) => i);
        resolve(indices.map(index => {
          const [sx,sy,sw,sh] = cuts[index];
          // Crop at native resolution before optional non-destructive enhancement.
          const canvas = document.createElement('canvas');
          canvas.width = sw;
          canvas.height = sh;
          const ctx = canvas.getContext('2d');
          if (!ctx) throw new Error('Canvas indisponível.');
          ctx.drawImage(image,sx,sy,sw,sh,0,0,sw,sh);
          let improved = canvas;
          try { improved = enhanceCrop(canvas, enhancement); } catch { /* retain native crop if memory is insufficient */ }
          const url = improved.toDataURL('image/png');
          const width = improved.width, height = improved.height;
          if (improved !== canvas) { improved.width = 0; improved.height = 0; }
          canvas.width = 0;
          canvas.height = 0;
          return { url, index, width, height, sourceWidth: sw, sourceHeight: sh };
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

export default function TechnicalSplitDrawing({ src, mode = 'split-4', singleIndex = null, label, enhancement = 'auto', className = '' }) {
  const [result, setResult] = useState({ status: 'pending', parts: [] });
  const identity = JSON.stringify([src, mode, singleIndex, enhancement]);
  useEffect(() => {
    let active = true;
    setResult({ identity, status: 'pending', parts: [] });
    if (src) splitDrawing(src, mode, singleIndex, enhancement).then(parts => {
      if (active) setResult({ identity, status: 'ready', parts });
    }, () => {
      if (active) setResult({ identity, status: 'error', parts: [] });
    });
    else setResult({ identity, status: 'error', parts: [] });
    return () => { active = false; };
  }, [src, mode, singleIndex, enhancement, identity]);
  const status = result.identity === identity ? result.status : 'pending';
  const labels = LABELS[mode] || LABELS['split-4'];
  return (
    <div data-view-status={status} className={`technical-sheet-split-grid is-${mode} ${Number.isInteger(singleIndex) ? 'is-single-part' : ''} ${className}`.trim()}>
      {status === 'pending' && <span>Preparando vista para impressão…</span>}
      {status === 'error' && <span>Não foi possível recortar a vista. Confira a imagem cadastrada.</span>}
      {status === 'ready' && result.parts.map(part => (
        <figure key={part.index}>
          <img src={part.url} alt={label || labels[part.index]} loading="eager" decoding="async" />
          <figcaption>{label || labels[part.index]}</figcaption>
          <small className="technical-view-resolution no-print">{part.sourceWidth} × {part.sourceHeight} → {part.width} × {part.height} px</small>
        </figure>
      ))}
    </div>
  );
}
