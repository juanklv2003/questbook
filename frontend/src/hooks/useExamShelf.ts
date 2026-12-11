import * as React from 'react';
import type { Exam } from '../types';
import { SHELF_COUNT } from '../lib/shelfUtils';

export interface OrderedExam {
  exam: Exam;
  shelf: number;
  index: number;
  size: number;
}

function distribute(exams: Exam[]): Exam[][] {
  const shelves: Exam[][] = Array.from({ length: SHELF_COUNT }, () => []);
  if (exams.length === 0) return shelves;
  const perShelf = Math.ceil(exams.length / SHELF_COUNT);
  exams.forEach((exam, index) => {
    shelves[Math.min(SHELF_COUNT - 1, Math.floor(index / perShelf))].push(exam);
  });
  return shelves;
}

/**
 * Local shelf order for the exam library.
 *
 * Exams have no shelf columns or PATCH endpoint yet, so moves are optimistic
 * in memory and reset on the next fetch. This gives the bookshelf the same
 * drag-and-drop affordance as decks without touching persisted exam data.
 */
export function useExamShelf(exams: Exam[]) {
  const [shelves, setShelves] = React.useState<Exam[][]>(() => distribute(exams));

  React.useEffect(() => {
    setShelves(distribute(exams));
  }, [exams]);

  const ordered = React.useMemo<OrderedExam[]>(
    () =>
      shelves.flatMap((shelf, shelfIndex) =>
        shelf.map((exam, index) => ({ exam, shelf: shelfIndex, index, size: shelf.length }))
      ),
    [shelves]
  );

  const moveExam = React.useCallback((examId: string, toShelf: number, toIndex: number) => {
    setShelves((prev) => {
      const next = prev.map((shelf) => [...shelf]);
      const fromShelf = next.findIndex((shelf) => shelf.some((exam) => exam.id === examId));
      if (fromShelf === -1) return prev;
      const fromIndex = next[fromShelf].findIndex((exam) => exam.id === examId);
      const [moved] = next[fromShelf].splice(fromIndex, 1);
      const target = Math.min(Math.max(0, toShelf), SHELF_COUNT - 1);
      next[target].splice(Math.min(Math.max(0, toIndex), next[target].length), 0, moved);
      return next;
    });
  }, []);

  return { ordered, shelfCount: SHELF_COUNT, moveExam };
}
