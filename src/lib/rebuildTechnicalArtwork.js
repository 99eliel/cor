import { renderGarment } from './renderGarment';
import { recolorLogoSource } from './logoAppearance';

function loadImage(src) {
  return new Promise((resolve,reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Arquivo original indisponível.'));
    img.src = src;
  });
}

function positionValid(item) {
  const p = item.position;
  return p && [p.x,p.y,p.scale].every(Number.isFinite) && p.scale > 0 && typeof p.view === 'string' && (p.rotation == null || Number.isFinite(p.rotation));
}

function logoSource(item) {
  return item.processedHighResUrl || item.processedUrl || item.printUrl || item.highResUrl || item.storageUrl || (item.sourceType !== 'pdf' ? item.sourceUrl : '');
}

function light(color) {
  const hex = /^#([0-9a-f]{6})$/i.exec(color || '');
  if (!hex) return false;
  const v = parseInt(hex[1],16);
  return (.299*(v>>16)+.587*((v>>8)&255)+.114*(v&255))/255 >= .67;
}

export async function rebuildTechnicalArtwork(order, garment, view) {
  const logos = order.logos || [], texts = order.texts || [];
  if (!garment?.images?.[view] || !logos.length || [...logos,...texts].some(item => !positionValid(item))) {
    throw new Error('Pedido sem dados completos para reconstrução.');
  }
  if ([...logos,...texts].some(item => !garment.images[item.position.view])) throw new Error('Vista original indisponível.');
  const image = await loadImage(garment.images[view]);
  if (!image.naturalWidth || !image.naturalHeight) throw new Error('Imagem original sem dimensões válidas.');
  const w = image.naturalWidth, h = image.naturalHeight;
  const factor = Math.min(8000/Math.max(w,h), Math.sqrt(24000000/(w*h)));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1,Math.floor(w*factor));
  canvas.height = Math.max(1,Math.floor(h*factor));
  const width = canvas.width, height = canvas.height;
  try {
    // Older orders do not retain the harmony sliders. Match the editor default
    // for string colors; preserve explicit stored color settings when available.
    const colorChoices = Object.fromEntries(Object.entries(order.colorChoices || {}).map(([id,choice]) => [
      id, typeof choice === 'string' ? {color:choice,opacity:82,saturation:88,brightness:96} : choice,
    ]));
    // Render the garment and color masks at a bounded intermediate size.
    // The high-resolution production canvas is reserved for logos and text.
    const base = document.createElement('canvas');
    const baseScale = Math.min(1, 3600 / Math.max(width,height), Math.sqrt(8000000 / (width*height)));
    base.width = Math.max(1, Math.round(width*baseScale));
    base.height = Math.max(1, Math.round(height*baseScale));
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    try {
      renderGarment({canvas:base,image,regions:garment.regions || [],view,colorChoices});
      ctx.drawImage(base,0,0,width,height);
    } finally { base.width=0; base.height=0; }
    for (const item of logos.filter(item => item.position.view === view)) {
      const source = logoSource(item);
      if (!source) throw new Error('Logo original indisponível.');
      let temporary;
      try {
        if (item.logoColorMode && item.logoColorMode !== 'original') {
          temporary = (await recolorLogoSource(source,{color:item.logoColor,mode:item.logoColorMode})).url;
        }
        const img = await loadImage(temporary || source);
        const p = item.position, dw = p.scale*width, dh = dw*img.naturalHeight/img.naturalWidth;
        ctx.save();
        ctx.globalAlpha = Number.isFinite(item.logoOpacity) ? Math.min(1,Math.max(0,item.logoOpacity/100)) : 1;
        ctx.translate(p.x*width,p.y*height);
        ctx.rotate((p.rotation || 0)*Math.PI/180);
        ctx.drawImage(img,-dw/2,-dh/2,dw,dh);
        ctx.restore();
      } finally { if (temporary) URL.revokeObjectURL(temporary); }
    }
    for (const item of texts.filter(item => item.position.view === view)) {
      const p = item.position, fontSize = Math.max(12,Number(item.fontSize)||56);
      ctx.save();
      ctx.translate(p.x*width,p.y*height);
      ctx.rotate((p.rotation||0)*Math.PI/180);
      ctx.textAlign='center'; ctx.textBaseline='middle';
      ctx.font = (item.fontStyle||'normal')+' '+(item.fontWeight||'700')+' '+fontSize+'px '+(item.fontFamily||'Arial');
      const measured=Math.max(1,ctx.measureText(item.text||'').width);
      const scale=Math.max(20,p.scale*width)/measured;
      const lw=measured+2*Math.max(12,fontSize*.3), lh=fontSize*1.16+2*Math.max(7,fontSize*.14);
      ctx.scale(scale,scale);
      if (item.backgroundEnabled !== false) {
        const bg=item.backgroundColor || (light(item.color)?'#111827':'#ffffff');
        ctx.fillStyle=bg; ctx.fillRect(-lw/2,-lh/2,lw,lh);
        ctx.strokeStyle=light(bg)?'rgba(15,23,42,.78)':'rgba(255,255,255,.85)';
        ctx.lineWidth=Math.max(1.5,fontSize*.035); ctx.strokeRect(-lw/2,-lh/2,lw,lh);
      }
      ctx.fillStyle=item.color||'#111827'; ctx.fillText(item.text||'',0,0); ctx.restore();
    }
    return await new Promise((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(new Error('Falha ao gerar PNG.')),'image/png'));
  } finally { canvas.width=0; canvas.height=0; }
}
