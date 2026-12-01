const ART_URLS: Record<string, string> = import.meta.glob(
  "../../../../../assets/achievements/*.svg",
  { query: "?url", import: "default", eager: true },
);

export function achievementArtUrl(artName: string): string | null {
  for (const [path, url] of Object.entries(ART_URLS)) {
    if (path.endsWith(`/${artName}.svg`)) return url;
  }
  return null;
}
