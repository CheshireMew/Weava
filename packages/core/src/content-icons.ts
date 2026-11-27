const paths: Record<string, string> = {
  "arrow": "M5 12h14m-6-6 6 6-6 6",
  "up": "M7 17 17 7M7 7h10v10",
  "search": "M21 21l-5-5M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0",
  "book": "M12 6c-4-3-8-3-10-2v15c3-1 6-1 10 2 4-3 7-3 10-2V4c-3-1-6-1-10 2zm0 0v15",
  "play": "m9 5 11 7-11 7z",
  "image": "M3 3h18v18H3zM3 16l6-6 5 5 3-3 4 5M15 7h.01",
  "copy": "M9 9h12v12H9zM5 15H3V3h12v2",
  "check": "m4 12 5 5L20 6",
  "menu": "M4 6h16M4 12h16M4 18h16",
  "close": "m6 6 12 12M6 18 18 6",
  "shield": "m12 2 9 4v6c0 5-9 10-9 10S3 17 3 12V6zm-4 10 3 3 5-5",
  "wallet": "M3 5h18v15H3zM3 5l14-3v3m0 5h5v6h-5z",
  "chart": "M3 3v18h18M7 15l4-6 4 3 5-7",
  "compass": "M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0m-15 5 3-7 7-3-3 7z",
  "bot": "M5 8h14v13H5zM12 8V3m-2 0h4M8 12h.01M16 12h.01M8 17h8M2 11v6M22 11v6",
  "leaf": "M21 3C3 3 2 12 6 17s15 2 15-14M3 21 16 8",
  "layers": "m12 2 10 6-10 6L2 8zm-10 12 10 6 10-6M2 19l10 5 10-5",
  "settings": "M12 8a4 4 0 1 1 0 8 4 4 0 0 1 0-8M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M5 19l2-2M17 7l2-2",
  "globe": "M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0M2 12h20M12 2c-7 5-7 15 0 20 7-5 7-15 0-20",
  "clock": "M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0M12 6v6l4 2",
  "chevron": "m9 5 7 7-7 7",
  "refresh": "M20 7v5h-5M4 17v-5h5M6 7a7 7 0 0 1 11-2l3 3M4 16l3 3a7 7 0 0 0 11-2"
};

export function contentIcon(name: string) {
  const path = paths[name] ?? paths.book;
  return `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${path}"/></svg>`;
}

export function contentIconName(path?: string) {
  return Object.entries(paths).find(([, value]) => value === path)?.[0] ?? "";
}
