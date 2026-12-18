import type { DirectoryBusinessDto, PublicBusinessDto } from '@bookeasy/shared';

/**
 * Server-side calls from Next.js to the API. The browser never uses these: they run in server
 * components and go straight to the API's internal address (ADR 0003).
 */
const API_URL = process.env.API_INTERNAL_URL ?? 'http://localhost:4000';

/** The public booking page's data, or null for an unknown slug. */
export async function getPublicBusiness(slug: string): Promise<PublicBusinessDto | null> {
  const res = await fetch(`${API_URL}/api/v1/public/b/${encodeURIComponent(slug)}`);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Loading booking page "${slug}" failed: ${res.status}`);
  return (await res.json()) as PublicBusinessDto;
}

/** Businesses customers can book with, for the home page; optionally filtered by `q`. */
export async function getDirectory(q?: string): Promise<DirectoryBusinessDto[]> {
  const query = q ? `?q=${encodeURIComponent(q)}` : '';
  const res = await fetch(`${API_URL}/api/v1/public/businesses${query}`);
  if (!res.ok) throw new Error(`Loading the business list failed: ${res.status}`);
  return (await res.json()) as DirectoryBusinessDto[];
}
