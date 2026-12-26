import { createServer } from 'node:http';

export async function startFixtureServer() {
  let baseUrl = '';
  const server = createServer((request, response) => {
    if (request.url === '/feed.xml') {
      response.writeHead(200, { 'content-type': 'application/rss+xml' });
      response.end(`<?xml version="1.0" encoding="UTF-8"?>
        <rss version="2.0"><channel><title>Fixture</title>
        ${Array.from({ length: 3 }, (_, index) => `
          <item>
            <title>Fixture climate policy article ${index}</title>
            <link>${baseUrl}/article-${index}</link>
            <description>Fixture climate policy description ${index}</description>
          </item>`).join('')}
        </channel></rss>`);
      return;
    }

    if (request.url?.startsWith('/blocked-')) {
      response.writeHead(403, { 'content-type': 'text/plain' });
      response.end('blocked');
      return;
    }

    if (request.url?.startsWith('/article-')) {
      const index = request.url.split('-').at(-1);
      response.writeHead(200, { 'content-type': 'text/html' });
      response.end(`<!doctype html>
        <html><head><title>Fixture climate policy article ${index}</title></head>
        <body><main><article>
          <h1>Fixture climate policy article ${index}</h1>
          <p>This fixture climate policy article has enough static text for Cheerio
          extraction and asks whether fixture climate policy works.</p>
          <p>Additional paragraph content keeps the fixture realistic while all
          network traffic remains on the local test server.</p>
        </article></main></body></html>`);
      return;
    }

    response.writeHead(404);
    response.end('not found');
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  baseUrl = `http://127.0.0.1:${address.port}`;
  return {
    baseUrl,
    async close() {
      await new Promise((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
    },
  };
}
