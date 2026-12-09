const ENDPOINT = '/api/cutmatte/remove-background';
const CACHE_NAME = 'martinpel-cutmatte-v1-full';

async function readError(response) {
  try {
    const payload = await response.json();
    return payload?.error || 'Não foi possível remover o fundo com Cutmatte.';
  } catch {
    try {
      const text = await response.text();
      return text || 'Não foi possível remover o fundo com Cutmatte.';
    } catch {
      return 'Não foi possível remover o fundo com Cutmatte.';
    }
  }
}

async function shortHash(value) {
  if (!globalThis.crypto?.subtle) return encodeURIComponent(String(value)).slice(0, 120);
  const data = new TextEncoder().encode(String(value));
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}

async function cacheRequestFor(key) {
  const hash = await shortHash(key);
  return new Request(`${location.origin}/__cutmatte-cache__/${hash}`);
}

async function readCachedResult(key) {
  if (!('caches' in window) || !key) return null;
  try {
    const cache = await caches.open(CACHE_NAME);
    const request = await cacheRequestFor(key);
    const response = await cache.match(request);
    if (!response) return null;
    const blob = await response.blob();
    if (!blob?.size) return null;
    return {
      blob,
      creditsCharged: '0',
      detectedType: response.headers.get('x-removebg-type') || '',
      cached: true,
    };
  } catch {
    return null;
  }
}

async function cacheResult(key, blob, metadata = {}) {
  if (!('caches' in window) || !key || !blob?.size) return;
  try {
    const cache = await caches.open(CACHE_NAME);
    const request = await cacheRequestFor(key);
    const response = new Response(blob, {
      headers: {
        'Content-Type': 'image/png',
        'X-Removebg-Type': metadata.detectedType || '',
        'Cache-Control': 'public, max-age=2592000',
      },
    });
    await cache.put(request, response);
  } catch {
    // Cache é apenas uma otimização. Falhas não impedem a remoção.
  }
}

export async function removeBackgroundWithCutmatte(source, options = {}) {
  if (!source) throw new Error('Logo inválida.');


  const sourceResponse = await fetch(source, { cache: 'no-store' });
  if (!sourceResponse.ok) throw new Error('Não foi possível carregar a logo selecionada.');
  const inputBlob = await sourceResponse.blob();
  const digest = await crypto.subtle.digest('SHA-256', await inputBlob.arrayBuffer());
  const cacheKey = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
  const cached = await readCachedResult(cacheKey);
  if (cached) return cached;

  if (!['image/png', 'image/jpeg', 'image/webp'].includes(inputBlob.type)) {
    throw new Error('O Cutmatte aceita nesta tela apenas PNG, JPG ou WEBP.');
  }

  const response = await fetch(ENDPOINT, {
    method: 'POST',
    cache: 'no-store',
    headers: {
      'Content-Type': inputBlob.type,
      'X-Source-Name': 'martinpel-logo',
    },
    body: inputBlob,
  });

  if (response.headers.get('x-martinpel-api-version') !== 'cutmatte-v3') {
    throw new Error('A rota Cutmatte v3 não está publicada no Firebase. Atualize Functions e Hosting no projeto personalizamartinpel.');
  }
  if (!response.ok) {
    const message = await readError(response);
    const error = new Error(message);
    error.status = response.status;
    throw error;
  }

  const blob = await response.blob();
  if (!blob?.size) throw new Error('O Cutmatte retornou uma imagem vazia.');

  if (response.headers.get('x-martinpel-provider') !== 'cutmatte') {
    throw new Error('Atualize a função do Firebase para usar a Cutmatte.');
  }
  if (blob.type !== 'image/png') throw new Error('A Cutmatte não retornou um PNG válido.');
  // Use the provider's full-resolution RGBA directly; no mask enlargement or resampling.
  const bitmap = await createImageBitmap(blob);
  const dimensions = { width: bitmap.width, height: bitmap.height };
  bitmap.close();
  const highQualityBlob = blob;

  const result = {
    blob: highQualityBlob,
    dimensions,
    creditsRemaining: response.headers.get('x-cutmatte-credits-remaining') || '',
    creditsCharged: response.headers.get('x-removebg-credits-charged') || '',
    detectedType: response.headers.get('x-removebg-type') || '',
    cached: false,
  };

  await cacheResult(cacheKey, highQualityBlob, result);
  return result;
}
