// Odgovor AI-ja ne može ni da se pročita (npr. neispravan JSON); tretira se kao neispravan predlog
export class AiInvalidResponseError extends Error {}

// AI servis nije odgovorio (mreža, timeout, kvota/429, 5xx, pogrešan ključ) → 503 AI_UNAVAILABLE
export class AiUnavailableError extends Error {}
