import { createServer } from 'node:http';

export async function startFixtureServer() {
  let baseUrl = '';
  const server = createServer((request, response) => {
    if (request.url === '/feed.xml' || request.url === '/feed-retry.xml') {
      const items = request.url === '/feed-retry.xml'
        ? [
          { title: 'Blocked fixture 0', link: `${baseUrl}/blocked-0` },
          { title: 'Blocked fixture 1', link: `${baseUrl}/blocked-1` },
          { title: 'Fixture climate policy article 0', link: `${baseUrl}/article-0` },
          { title: 'Fixture climate policy article 1', link: `${baseUrl}/article-1` },
        ]
        : Array.from({ length: 3 }, (_, index) => ({
          title: `Fixture climate policy article ${index}`,
          link: `${baseUrl}/article-${index}`,
        }));
      response.writeHead(200, { 'content-type': 'application/rss+xml' });
      response.end(`<?xml version="1.0" encoding="UTF-8"?>
        <rss version="2.0"><channel><title>Fixture</title>
        ${items.map((item) => `
          <item>
            <title>${item.title}</title>
            <link>${item.link}</link>
            <description>${item.title}</description>
          </item>`).join('')}
        </channel></rss>`);
      return;
    }

    if (request.url?.startsWith('/blocked-')) {
      response.writeHead(403, { 'content-type': 'text/plain' });
      response.end('blocked');
      return;
    }

    if (request.url === '/generic-missing') {
      response.writeHead(200, { 'content-type': 'text/html' });
      response.end('<html><head><title>News daily</title></head><body><main><h1>Page not found</h1><p>Try our home page.</p></main></body></html>');
      return;
    }

    if (request.url === '/missing' || request.url === '/soft-missing') {
      const soft = request.url === '/soft-missing';
      const title = soft ? '404 Not Found' : 'Unavailable story';
      response.writeHead(soft ? 200 : 404, { 'content-type': 'text/html' });
      response.end(`<html><head><title>${title}</title></head><body><article>
        <h1>${title}</h1><p>${'The requested article is unavailable. Try the site navigation. '.repeat(10)}</p>
        </article></body></html>`);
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
