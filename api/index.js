import express from 'express';
import cors from 'cors';
import NekopoiClient, { ValidationError, UpstreamError } from '../scraper.js';

const app = express();
app.use(cors());
app.use(express.json());

// Gunakan cache 5 menit agar request berulang lebih cepat dan hemat limit
const client = new NekopoiClient({
  cacheTtlMs: 5 * 60 * 1000,
  retries: 1,
  timeout: 15000,
});

function handleError(res, err) {
  if (err instanceof ValidationError) {
    return res.status(400).json({ ok: false, error: err.message });
  }
  if (err instanceof UpstreamError) {
    return res.status(err.status || 502).json({ ok: false, error: err.message });
  }
  return res.status(500).json({
    ok: false,
    error: err instanceof Error ? err.message : 'Terjadi kesalahan internal',
  });
}

app.get('/api/home', async (req, res) => {
  try {
    const data = await client.getHome(req.query.page || 1);
    res.json({ ok: true, data });
  } catch (err) {
    handleError(res, err);
  }
});

app.get('/api/latest', async (req, res) => {
  try {
    const data = await client.getLatest(req.query.page || 1);
    res.json({ ok: true, data });
  } catch (err) {
    handleError(res, err);
  }
});

app.get('/api/search', async (req, res) => {
  try {
    const data = await client.search(req.query.q || '', req.query.page || 1);
    res.json({ ok: true, data });
  } catch (err) {
    handleError(res, err);
  }
});

app.get('/api/categories', (req, res) => {
  res.json({ ok: true, data: client.getCategories() });
});

app.get('/api/category/:slug', async (req, res) => {
  try {
    const data = await client.getCategory(req.params.slug, req.query.page || 1);
    res.json({ ok: true, data });
  } catch (err) {
    handleError(res, err);
  }
});

app.get('/api/genres', async (req, res) => {
  try {
    const data = await client.getGenres(req.query.filter || '');
    res.json({ ok: true, data });
  } catch (err) {
    handleError(res, err);
  }
});

app.get('/api/genre/:slug', async (req, res) => {
  try {
    const data = await client.getByGenre(req.params.slug, req.query.page || 1);
    res.json({ ok: true, data });
  } catch (err) {
    handleError(res, err);
  }
});

app.get('/api/directory/:kind', async (req, res) => {
  try {
    const data = await client.getDirectory(req.params.kind, {
      letter: req.query.letter || '',
      q: req.query.q || '',
    });
    res.json({ ok: true, data });
  } catch (err) {
    handleError(res, err);
  }
});

app.get('/api/schedule', async (req, res) => {
  try {
    const data = await client.getSchedule({
      producer: req.query.producer || '',
      status: req.query.status || 'all',
    });
    res.json({ ok: true, data });
  } catch (err) {
    handleError(res, err);
  }
});

app.get('/api/detail', async (req, res) => {
  try {
    const target = req.query.url || req.query.slug || '';
    const data = await client.getDetail(target);
    res.json({ ok: true, data });
  } catch (err) {
    handleError(res, err);
  }
});

app.get('/api/random', async (req, res) => {
  try {
    const data = await client.getRandom();
    res.json({ ok: true, data });
  } catch (err) {
    handleError(res, err);
  }
});

// Untuk dijalankan langsung sebagai server lokal (node api/index.js)
const port = process.env.PORT || 3000;
if (!process.env.VERCEL) {
  app.use(express.static('public'));
  app.listen(port, () => {
    console.log(`Server berjalan di http://localhost:${port}`);
  });
}

export default app;
