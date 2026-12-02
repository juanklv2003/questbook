export interface ExamDTO {
  id: string;
  userId: string;
  name: string;
  mode: 'written' | 'test';
  itemCount: number;
  skippedCount: number;
  createdAt: string;
}

export interface ExamItemDTO {
  ordinal: number;
  imagePublicId: string;
  imageFormat: string;
  prompt: string | null;
  options: string[] | null;
  correctIndex: number | null;
  reference: string | null;
  mode: 'written' | 'test';
}

export interface ExamAttemptDTO {
  id: string;
  examId: string;
  userId: string;
  status: 'in_progress' | 'submitted';
  answers: Array<{ selectedIndex: number | null; text: string | null }>;
  startedAt: string;
  finishedAt: string | null;
  perItemGraded: Array<{ score: number; feedback: string; nuance: string | null; improvements: string[] }>;
}

export interface SubmitAttemptInput {
  examId: string;
  userId: string;
  answers: Array<{ selectedIndex: number | null; text: string | null }>;
}

export interface CreateExamInput {
  userId: string;
  name: string;
  mode: 'written' | 'test';
  images: Array<{ data: string; mimeType: string }>; // base64 encoded
  skippedCount: number;
}