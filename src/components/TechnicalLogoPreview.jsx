import { useEffect, useState } from 'react';

// Inspect a small temporary sample only to choose the presentation background.
// The displayed image remains the exact stored asset, including all alpha values.
export default function TechnicalLogoPreview({ src, alt }) {
  const [info, setInfo] = useState(null);
  useEffect(() => {
    let active = true;
    setInfo(null);
    if (!src) return undefined;
    const image = new Image();
    image.crossOrigin = 'anonymous';
    image.onload = () => {
      if (!active) return;
      try {
        const w = image.naturalWidth, h = image.naturalHeight;
        const scale = Math.min(1, 512 / Math.max(w, h));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(w * scale));
        canvas.height = Math.max(1, Math.round(h * scale));
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
        const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
        let white = 0, dark = 0, visible = 0;
        for (let i = 0; i < pixels.length; i += 4) {
          if (pixels[i+3] < 160) continue;
          visible++;
          const r = pixels[i], g = pixels[i+1], b = pixels[i+2];
          if (Math.min(r,g,b) > 190) white++;
          if (Math.max(r,g,b) < 85) dark++;
        }
        const tone = white / Math.max(1, visible) > .025
          ? (dark / Math.max(1, visible) > .08 ? 'mid' : 'dark')
          : 'light';
        setInfo({ tone, width: w, height: h });
      } catch {
        setInfo({ tone: 'mid', width: image.naturalWidth, height: image.naturalHeight });
      }
    };
    image.onerror = () => { if (active) setInfo({ tone: 'mid' }); };
    image.src = src;
    return () => { active = false; };
  }, [src]);

  return (
    <div className={`technical-logo-preview-frame tone-${info?.tone || 'mid'}`} data-logo-ready={info ? 'yes' : 'pending'}>
      <img className="technical-logo-original" src={src} alt={alt} decoding="async" loading="eager" />
      {info?.width > 0 && <small className="technical-logo-resolution no-print">{info.width} × {info.height} px</small>}
    </div>
  );
}
