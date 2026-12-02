import { useParams, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ExamDTO, ExamItemDTO } from '../types/exam.types';
import { useToast } from './hooks/useToast';

export function ExamSession({ examId }: { examId: string }) {
  const { data: exam, isLoading } = useQuery<ExamDTO>(['exam', examId]);
  const navigate = useNavigate();
  const { show } = useToast();

  if (isLoading) return <div>Cargando examen...</div>;

  const handleRetake = () => {
    navigate(`/exams/${examId}/retake`);
  };

  return (
    <div className="max-w-2xl mx-auto p-6">
      <h2 className="text-2xl font-bold mb-6">
        {exam.mode === 'written' ? 'Examen Written' : 'Examen Test'}
      </h2>

      <div className="space-y-4">
        <p className="text-muted-600">
          <strong>Modo:</strong> {exam.mode === 'written' ? 'Written' : 'Test'}
        </p>
        <p className="text-muted-600">
          <strong>Ítems:</strong> {exam.itemCount} ({exam.skippedCount} skipeados)
        </p>
        <p className="text-muted-600">
          <strong>Creado:</strong> {new Date(exam.createdAt).toLocaleDateString()}
        </p>

        <div>
          <Link
            to={`/exams/${examId}/review`}
            className="btn-secondary"
          >
            Ver Revisión
          </Link>
          <Link
            to={`/exams/${examId}/retake`}
            className="btn-primary"
          >
            Reintentar
          </Link>
        </div>
      </div>
    </div>
  );
}