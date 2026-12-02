import { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { SubmitAttemptInput } from '../types/exam.types';
import { UPLOAD_CONFIG, MAX_EXAM_IMAGES } from '../lib/uploadConfig';
import { useToast } from './hooks/useToast';

export interface ExamGeneratorProps {
  initialImages?: Array<{ data: string; mimeType: string }>;
}

export function ExamGenerator({ initialImages }: ExamGeneratorProps) {
  const navigate = useNavigate();
  const [images, setImages] = useState<Array<{ data: string; mimeType: string }>>(
    initialImages || []
  );
  const [mode, setMode] = useState<'written' | 'test'>('written');
  const [name, setName] = useState<string>('');
  const [step, setStep] = useState<'idle' | 'select-mode' | 'upload' | 'generate'>('idle');
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<'idle' | 'uploading' | 'generating'>('idle');
  const imageInputRef = useRef<HTMLInputElement>(null);
  const { show } = useToast();

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files) return;

    const newImages = Array.from(files).map((file) => {
      return new Promise((resolve) => {
        const reader = new FileReader();
        reader.onload = (e: any) => resolve({ data: e.target.result, mimeType: file.type });
        reader.readAsDataURL(file);
      });
    });

    Promise.all(newImages).then((resolved) => {
      setImages((prev) => {
        // Prevent exceeding max images
        const total = prev.length + resolved.length;
        if (total > MAX_EXAM_IMAGES) {
          show({
            title: 'Demasiadas imágenes',
            description: `Un examen solo puede tener como máximo ${MAX_EXAM_IMAGES} imágenes.`,
            variant: 'destructive',
          });
          return prev;
        }
        return [...prev, ...resolved];
      });
    });
  };

  const handleModeChange = (newMode: 'written' | 'test') => {
    setMode(newMode);
    setStep('select-mode');
  };

  const handleGenerate = async () => {
    if (!name.trim()) {
      setError('El nombre del examen es requerido');
      return;
    }
    if (images.length === 0) {
      setError('Añade al menos una imagen');
      return;
    }
    if (images.length > MAX_EXAM_IMAGES) {
      setError(`Máximo ${MAX_EXAM_IMAGES} imágenes por examen`);
      return;
    }

    setStep('generating');
    setError(null);

    try {
      // Convert base64 images to form data for the API
      const formData = new FormData();
      images.forEach((img, i) => {
        formData.append('images', new Blob([base64ToBlob(img.data, img.mimeType)]), `image-${i}.${getExt(img.mimeType)}`);
      });
      formData.append('name', name);
      formData.append('mode', mode);

      const response = await fetch('/api/exams', {
        method: 'POST',
        body: formData,
      });

      if (!response.ok) {
        const errData = await response.json();
        throw new Error(errData.detail || 'Error al crear el examen');
      }

      const result = await response.json();
      show({
        title: 'Éxito',
        description: `Examen "${result.exam.name}" creado con ${result.exam.itemCount} ítems`,
      });
      navigate(`/exams/${result.exam.id}`);
    } catch (e: any) {
      setError(e.message || 'Error inesperado');
      setStep('idle');
    }
  };

  const getExt = (mimeType: string) => {
    if (mimeType.includes('jpeg') || mimeType.includes('jpg')) return 'jpg';
    if (mimeType.includes('png')) return 'png';
    if (mimeType.includes('webp')) return 'webp';
    return 'jpg';
  };

  const base64ToBlob = (base64: string, mimeType: string) => {
    const byteString = atob(base64.split(',')[1]);
    const ab = new ArrayBuffer(byteString.length);
    const ia = new Uint8Array(ab);
    for (let i = 0; i < byteString.length; i++) {
      ia[i] = byteString.charCodeAt(i);
    }
    return new Blob([ab], { type: mimeType });
  };

  return (
    <div className="max-w-2xl mx-auto p-6">
      <h2 className="text-2xl font-bold mb-6">Generador de Exámenes de Imagen</h2>

      <div className="space-y-4">
        {/* Step 1: Select Mode */}
        {step === 'select-mode' && (
          <div>
            <p className="mb-4">Selecciona el modo del examen:</p>
            <div className="space-y-2">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="radio"
                  value="written"
                  checked={mode === 'written'}
                  onChange={() => handleModeChange('written')}
                />
                <span>Modo Written (solo imagen + referencia)</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="radio"
                  value="test"
                  checked={mode === 'test'}
                  onChange={() => handleModeChange('test')}
                />
                <span>Modo Test (con preguntas y opciones)</span>
              </label>
            </div>
            <button
              className="mt-4 btn-primary"
              onClick={() => setStep('upload')}
            >
              Continuar
            </button>
          </div>
        )}

        {/* Step 2: Upload Images */}
        {step === 'upload' && (
          <div>
            <p className="mb-4">Sube entre 1 y {MAX_EXAM_IMAGES} imágenes:</p>
            <input
              type="file"
              ref={imageInputRef}
              multiple
              accept={UPLOAD_CONFIG.acceptedTypes.join(',')}
              onChange={handleFileChange}
              className="file-input"
            />
            <p className="text-sm text-muted-600 mt-2">
              Formatos: JPEG, PNG, WebP · Máximo {UPLOAD_CONFIG.maxFileSize /
                1024 / 1024}MB por imagen
            </p>
            <button
              className="mt-3 btn-secondary"
              onClick={() => imageInputRef.current?.click()}
            >
              Seleccionar archivos
            </button>
            {step !== 'idle' && (
              <p className="text-sm text-muted-600 mt-2">
                {progress === 'uploading' && 'Subiendo...' ||
                  progress === 'generating' && 'Generando examen...'}
              </p>
            )}
          </div>
        )}

        {/* Step 3: Generate Exam */}
        {step === 'generate' && (
          <div>
            <p className="mb-4">Generando examen...</p>
            <p>Modo: {mode === 'written' ? 'Written (imagen + referencia)' : 'Test (con preguntas y opciones)'}</p>
            <p>Imágenes: {images.length}/{MAX_EXAM_IMAGES}</p>
            <p>Nombre: "{name}"</p>
            <div className="progress progress-sm mt-4">
              <div class="progress-bar" role="progressbar" aria-valuenow={0} aria-valuemin={0} aria-valuemax={100} style={{ width: '50%' }}>
                <span className="visually-hidden">50% completado</span>
              </div>
            </div>
            <button
              className="mt-4 btn-primary w-full"
              onClick={handleGenerate}
              disabled={!name.trim() || images.length === 0}
            >
              Generar Examen
            </button>
            {error && (
              <p className="mt-3 text-error">{error}</p>
            )}
          </div>
        )}

        {/* Step 1 form (name + mode select) */}
        {step === 'idle' && (
          <div>
            <p className="mb-4">Crear nuevo examen:</p>
            <div className="space-y-3">
              <label>
                Nombre del examen
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                  className="input-field"
                />
              </label>
              <button
                className="btn-primary mt-3"
                onClick={() => setStep('select-mode')}
              >
                Empezar
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}