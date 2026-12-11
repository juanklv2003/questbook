import { Router } from 'express';
import { catchAsync } from '../../../core/middlewares/catchAsync';
import { examGenerateLimiter, examGradeLimiter } from '../../../core/middlewares/rateLimits';
import { GenerateExamUseCase } from '../useCases/GenerateExamUseCase';
import { ExamUseCases } from '../useCases/ExamUseCases';
import { PostgresExamRepository } from '../infra/PostgresExamRepository';
import { PostgresExamAttemptRepository } from '../infra/PostgresExamAttemptRepository';
import { CloudinaryExamImageStorage } from '../infra/CloudinaryExamImageStorage';
import { PdfImageExtractor } from '../infra/PdfImageExtractor';
import { GeminiExamGenerator } from '../infra/GeminiExamGenerator';
import { GeminiExamImageFilter } from '../infra/GeminiExamImageFilter';
import { GeminiExamGrader } from '../infra/GeminiExamGrader';
import { GeminiFailover } from '../../../core/ai/GeminiFailover';
import { JwtTokenService } from '../../auth/infra/JwtTokenService';
import { env } from '../../../config/env';
import { ExamController } from './ExamController';
import { examUpload } from './examUpload';

// 1. Adapters
const examRepo = new PostgresExamRepository();
const attemptRepo = new PostgresExamAttemptRepository();
const imageStorage = new CloudinaryExamImageStorage();
const pdfExtractor = new PdfImageExtractor();
const gemini = new GeminiFailover();
const examGenerator = new GeminiExamGenerator(gemini);
const examImageFilter = new GeminiExamImageFilter(gemini);
const examGrader = new GeminiExamGrader();
const tokenService = new JwtTokenService(env.JWT_SECRET);

// 2. Use cases
const generateExamUseCase = new GenerateExamUseCase(
  examRepo,
  imageStorage,
  examGenerator,
  examImageFilter
);
const examUseCases = new ExamUseCases(examRepo, examGrader, attemptRepo, imageStorage);

// 3. Controller
const examController = new ExamController(
  generateExamUseCase,
  examUseCases,
  imageStorage,
  pdfExtractor,
  tokenService
);

// 4. Router — auth is mounted by app.ts on /api/v1/exams.
const examRouter = Router();

// Must precede `/:examId`, otherwise it would be read as an exam id.
examRouter.post('/direct-upload-token', catchAsync(examController.createDirectUploadToken));
examRouter.post('/', examGenerateLimiter, examUpload, catchAsync(examController.create));
examRouter.get('/', catchAsync(examController.list));
examRouter.get('/:examId', catchAsync(examController.getOne));
examRouter.delete('/:examId', catchAsync(examController.deleteExam));
examRouter.get('/:examId/items/:itemId/image', catchAsync(examController.streamImage));

examRouter.post('/:examId/attempts', catchAsync(examController.startAttempt));
examRouter.get('/:examId/attempts', catchAsync(examController.listAttempts));
examRouter.get('/:examId/attempts/:attemptId', catchAsync(examController.getAttempt));
examRouter.post(
  '/:examId/attempts/:attemptId/submit',
  examGradeLimiter,
  catchAsync(examController.submitAttempt)
);
examRouter.post('/:examId/attempts/:attemptId/retake', catchAsync(examController.retakeAttempt));

export { examRouter };
