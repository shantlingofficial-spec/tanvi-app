// TANVI OTA manifest/asset server (expo-updates protocol).
// Serves the signed manifest pointer for the requested channel/platform
// from R2, but only when the runtime version matches exactly.

const noUpdate = () =>
  new Response(null, {
    status: 404,
    headers: {'expo-protocol-version': '1'},
  });

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname.startsWith('/assets/')) {
      const name = url.pathname.slice('/assets/'.length);
      if (!name || name.includes('..')) {
        return new Response(null, {status: 400});
      }
      const obj = await env.OTA_BUCKET.get(`assets/${name}`);
      if (!obj) {
        return new Response(null, {status: 404});
      }
      return new Response(obj.body, {
        headers: {
          'content-type':
            obj.httpMetadata?.contentType || 'application/octet-stream',
          'cache-control': 'public, max-age=31536000, immutable',
        },
      });
    }

    const platform = request.headers.get('expo-platform') || 'android';
    const runtimeVersion = request.headers.get('expo-runtime-version') || '';
    let channel = 'stable';
    try {
      const extra = JSON.parse(
        request.headers.get('expo-extra-params') || '{}',
      );
      if (extra.channel === 'beta' || extra.channel === 'stable') {
        channel = extra.channel;
      }
    } catch {}

    const obj = await env.OTA_BUCKET.get(
      `channels/${channel}/pointer-${platform}.json`,
    );
    if (!obj) {
      return noUpdate();
    }

    const pointer = await obj.json();
    if (!pointer || typeof pointer.manifest !== 'string') {
      return noUpdate();
    }

    let manifest;
    try {
      manifest = JSON.parse(pointer.manifest);
    } catch {
      return noUpdate();
    }
    if (manifest.runtimeVersion !== runtimeVersion) {
      return noUpdate();
    }

    return new Response(pointer.manifest, {
      headers: {
        'content-type': 'application/expo+json',
        'expo-protocol-version': '1',
        'expo-signature': pointer.signature || '',
        'cache-control': 'public, max-age=60',
      },
    });
  },
};
