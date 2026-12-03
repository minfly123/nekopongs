import axios from 'axios';

const DEFAULT_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36';

export default async function handler(req, res) {
  const rawUrl = String(req.query.url || '').trim();
  if (!rawUrl) {
    return res.status(400).json({ ok: false, error: 'Parameter url wajib diisi' });
  }

  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return res.status(400).json({ ok: false, error: 'Format URL gambar tidak valid' });
  }

  if (!/^https?:$/i.test(parsed.protocol)) {
    return res.status(400).json({ ok: false, error: 'Skema URL harus http atau https' });
  }

  const referer =
    String(req.query.referer || '').trim() ||
    process.env.NEKOPOI_BASE_URL ||
    'https://nekopoi.care/';

  try {
    const response = await axios.get(parsed.toString(), {
      responseType: 'arraybuffer',
      timeout: 15000,
      maxRedirects: 5,
      headers: {
        'User-Agent': DEFAULT_UA,
        Accept: 'image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8',
        'Accept-Language': 'id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7',
        Referer: referer,
      },
    });

    const contentType = response.headers['content-type'] || 'image/jpeg';
    if (!contentType.toLowerCase().startsWith('image/')) {
      return res.status(502).json({ ok: false, error: 'Respon bukan file gambar yang valid' });
    }

    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', 'public, max-age=86400, s-maxage=86400');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    return res.status(200).send(Buffer.from(response.data));
  } catch (err) {
    const status = err?.response?.status;
    if (status === 404) {
      return res.status(404).json({ ok: false, error: 'Gambar tidak ditemukan' });
    }
    return res.status(502).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Gagal mengambil gambar',
    });
  }
}
