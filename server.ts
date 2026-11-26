import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  buildRobotsTxt,
  buildSitemapXml,
  handleApiRequest,
  type ApiEnv,
} from './src/lib/server/apiRouter.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function readEnv(): ApiEnv {
  return {
    TMDB_API_KEY: process.env.TMDB_API_KEY,
    TMDB_READ_ACCESS_TOKEN: process.env.TMDB_READ_ACCESS_TOKEN,
    NYAA_APPS_SCRIPT_URL: process.env.NYAA_APPS_SCRIPT_URL,
    PUBLIC_SITE_URL: process.env.PUBLIC_SITE_URL,
  };
}

async function startServer() {
  const app = express();
  const PORT = Number(process.env.PORT) || 3000;

  app.set('trust proxy', 1);

  app.get('/robots.txt', (req, res) => {
    const origin = `${req.protocol}://${req.get('host')}`;
    res.type('text/plain').send(buildRobotsTxt(origin, readEnv()));
  });

  app.get('/sitemap.xml', (req, res) => {
    const origin = `${req.protocol}://${req.get('host')}`;
    res.type('application/xml').send(buildSitemapXml(origin, readEnv()));
  });

  app.use('/api', async (req, res) => {
    try {
      const host = req.get('host') || `127.0.0.1:${PORT}`;
      const fullUrl = new URL(req.originalUrl, `${req.protocol}://${host}`);
      const webReq = new Request(fullUrl.toString(), { method: req.method });
      const webRes = await handleApiRequest(webReq, readEnv());

      res.status(webRes.status);
      webRes.headers.forEach((value, key) => {
        res.setHeader(key, value);
      });

      const body = Buffer.from(await webRes.arrayBuffer());
      res.send(body);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Internal API error',
      });
    }
  });

  const isProd = process.env.NODE_ENV === 'production';
  const distPath = path.resolve(__dirname, 'dist');

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, allowedHosts: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else if (fs.existsSync(distPath)) {
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`EnterXEra Anime server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
