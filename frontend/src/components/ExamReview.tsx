import { useParams, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ExamAttemptDTO, ExamDTO } from '../types/exam.types';
import { useToast } from './hooks/useToast';

export function ExamReview({ examId }: { examId: string }) {
  const { data: attempt, isLoading } = useQuery<ExamAttemptDTO>(['attempt', examId]);
  const { show } = useToast();

  if (isLoading) return <div>Cargando revisión...</div>;

  if (!attempt) {
    return <div>No hay intentos para este examen.</div>;
  }

  return (
    <div className="max-w-2xl mx-auto p-6">
      <h2 className="text-2xl font-bold mb-6">
        Revisión del Intento {attempt.id}
      </h2>

      <p className="text-muted-600">
        <strong>Estado:</strong> {attempt.status === 'submitted' ? 'Submitted' : 'In Progress'}
      </p>

      <div className="grid grid-cols-2 gap-4 mb-6">
        {attempt.perItemGraded.map((item, i) => (
          <div key={i} className="p-4 rounded bg-muted/50">
            <p className="font-medium">Pregunta {item.ordinal + 1}:</p>
            <p>{item.feedback}</p>
            {item.nuance && <p className="text-sm text-muted-600">{item.nuance}</p>}
            {item.improvements?.length && (
              <ul className="list-disc list-inside mt-2 text-sm">
                {item.improvements.map((imp) => (
                  <li key="imp">{imp}</li>
                ))}
              </ul>
            )}
          </div>
        ))}
      </div>

      <div>
        <button
          onClick={() => show({
            title: 'Cerrar',
            description: 'Revisión completada',
          })}
          className="btn-tertiary mt-4"
        >
          Cerrar
        </button>
      </div>
    </div>
  );
}