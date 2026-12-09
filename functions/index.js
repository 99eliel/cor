import { defineSecret } from 'firebase-functions/params';
import { onRequest } from 'firebase-functions/v2/https';

const CUTMATTE_API_KEY = defineSecret('CUTMATTE_API_KEY');
const MAX_INPUT_BYTES = 20 * 1024 * 1024;
const ALLOWED_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);

function sendJson(res, status, body) {
  res.status(status);
  res.set('Cache-Control', 'no-store');
  res.set('Content-Type', 'application/json; charset=utf-8');
  res.send(JSON.stringify(body));
}

function removeBgErrorMessage(payload, fallback) {
  const title = payload?.errors?.[0]?.title || payload?.message || payload?.error;
  if (typeof title === 'string') return title;
  return fallback || 'A Cutmatte não conseguiu processar esta imagem.';
}

export const removeBackgroundCutmatte = onRequest(
  {
    region: 'southamerica-east1',
    memory: '512MiB',
    timeoutSeconds: 120,
    secrets: [CUTMATTE_API_KEY],
  },
  async (req, res) => {
    res.set('X-Martinpel-Provider', 'cutmatte');
    res.set('X-Martinpel-Api-Version', 'cutmatte-v3');
    res.set('Cache-Control', 'no-store');
    if (req.method === 'GET') return sendJson(res, 200, { provider: 'cutmatte', version: 'cutmatte-v3', ready: Boolean(CUTMATTE_API_KEY.value()) });
    if (req.method !== 'POST') {
      res.set('Allow', 'POST');
      return sendJson(res, 405, { error: 'Use POST para remover o fundo.' });
    }

    const contentType = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
    if (!ALLOWED_TYPES.has(contentType)) {
      return sendJson(res, 415, { error: 'Envie uma imagem PNG, JPG ou WEBP.' });
    }

    const input = req.rawBody;
    if (!Buffer.isBuffer(input) || input.length === 0) {
      return sendJson(res, 400, { error: 'A imagem não foi recebida pelo servidor.' });
    }
    if (input.length > MAX_INPUT_BYTES) {
      return sendJson(res, 413, { error: 'A imagem deve ter no máximo 20 MB para a Cutmatte.' });
    }

    const apiKey = CUTMATTE_API_KEY.value().trim();
    if (!apiKey) {
      return sendJson(res, 503, {
        error: 'A chave da Cutmatte ainda não foi configurada no servidor.',
        code: 'CUTMATTE_KEY_MISSING',
      });
    }

    try {
      const form = new FormData();
      const extension = contentType === 'image/jpeg' ? 'jpg' : contentType.split('/')[1];
      form.append('image_file', new Blob([input], { type: contentType }), `logo.${extension}`);
      form.append('size', 'full');
      // Match the verified curl request: only image_file and size=full.

      const response = await fetch('https://api.cutmatte.com/v1.0/removebg', {
        method: 'POST',
        headers: {
          'X-Api-Key': apiKey,
        },
        body: form,
        redirect: 'error',
        signal: AbortSignal.timeout(100000),
      });

      if (!response.ok) {
        const raw = await response.text().catch(() => '');
        let payload = null;
        try { payload = JSON.parse(raw); } catch { /* plain text */ }
        const fallback = raw.slice(0, 500).replaceAll(apiKey, '[redacted]');

        return sendJson(res, response.status, {
          error: `Cutmatte (${response.status}): ${removeBgErrorMessage(payload, fallback).replaceAll(apiKey, '[redacted]')}`,
          requestId: response.headers.get('x-request-id') || '',
          code: 'CUTMATTE_UPSTREAM_ERROR',
        });
      }

      const output = Buffer.from(await response.arrayBuffer());
      if (output.length < 8 || !output.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) {
        return sendJson(res, 502, { error: 'A Cutmatte respondeu sem um PNG válido.', code: 'CUTMATTE_INVALID_PNG' });
      }
      const creditsCharged = response.headers.get('x-credits-charged') || '';
      const detectedType = response.headers.get('x-type') || '';

      res.status(200);
      res.set('Content-Type', 'image/png');
      res.set('X-Martinpel-Mask-Frame', 'original');
      res.set('X-Martinpel-Provider', 'cutmatte');
      const remaining = response.headers.get('x-credits-remaining');
      if (remaining) res.set('X-Cutmatte-Credits-Remaining', remaining);
      res.set('Cache-Control', 'no-store');
      if (creditsCharged) res.set('X-Removebg-Credits-Charged', creditsCharged);
      if (detectedType) res.set('X-Removebg-Type', detectedType);
      res.send(output);
    } catch (error) {
      console.error('Cutmatte request failed', error);
      return sendJson(res, 502, {
        error: 'Não foi possível conectar à Cutmatte agora. Tente novamente.',
        code: 'CUTMATTE_NETWORK_ERROR',
      });
    }
  },
);

// Compatibility for existing installations while their frontend updates.
export const removeBackground = removeBackgroundCutmatte;
