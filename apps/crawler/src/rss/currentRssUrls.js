const urls = new Set();

export function resetCurrentRssUrls() {
  urls.clear();
}

export function recordCurrentRssUrl(url) {
  if (typeof url === 'string' && url.trim()) {
    urls.add(url.trim());
  }
}

export function currentRssUrls() {
  return [...urls];
}
