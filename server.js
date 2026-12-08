const express = require('express');
const path = require('path');

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';

app.disable('x-powered-by');

// Block access to non-web directories and server/config files
app.use((req, res, next) => {
  const reqPath = req.path.toLowerCase();
  const blockedPrefixes = [
    '/.git',
    '/.github',
    '/node_modules',
    '/android',
    '/shell',
    '/supabase',
    '/server.js',
    '/package.json',
    '/package-lock.json',
    '/.env',
    '/metadata.json',
  ];
  if (blockedPrefixes.some((p) => reqPath === p || reqPath.startsWith(p + '/'))) {
    return res.status(404).send('Not found');
  }
  next();
});

app.use(
  express.static(__dirname, {
    index: 'index.html',
    extensions: ['html'],
  })
);

app.listen(PORT, HOST, () => {
  console.log(`Server listening on http://${HOST}:${PORT}`);
});
