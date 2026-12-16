import { parseDeckColor } from '../../decks/domain/deckColor';

/** Exams share the deck palette so books look consistent across both shelves. */
export function parseExamColor(raw: unknown): string {
  return parseDeckColor(raw);
}
