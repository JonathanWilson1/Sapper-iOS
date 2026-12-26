// Serves ../web for the multiplayer tests, on SAPPER_PORT or any free port. Set SAPPER_URL to test another copy instead.
const http = require('http'), fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..', 'web');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png' };
module.exports = async function serve() {
  if (process.env.SAPPER_URL) return { url: process.env.SAPPER_URL, close() {} };
  const srv = http.createServer((req, res) => {
    const file = path.normalize(path.join(ROOT, decodeURIComponent(req.url.split('?')[0])));
    if (!file.startsWith(ROOT)) return res.writeHead(403).end();
    fs.readFile(file, (err, data) => {
      if (err) return res.writeHead(404).end();
      res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' }).end(data);
    });
  });
  await new Promise(r => srv.listen(+process.env.SAPPER_PORT || 0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${srv.address().port}/index.html`, close: () => srv.close() };
};
