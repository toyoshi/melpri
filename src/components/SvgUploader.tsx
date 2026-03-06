import { useCallback } from 'react';
import { validateSvg, type ValidationResult } from '../lib/validation';
import { FileDropZone } from './FileDropZone';

interface SvgUploaderProps {
  disabled: boolean;
  onSvgLoaded: (svgText: string, validation: ValidationResult) => void;
}

export function SvgUploader({ disabled, onSvgLoaded }: SvgUploaderProps) {
  const handleFile = useCallback(
    (file: File) => {
      const reader = new FileReader();
      reader.onload = () => {
        const svgText = reader.result as string;
        const validation = validateSvg(svgText);
        onSvgLoaded(svgText, validation);
      };
      reader.readAsText(file);
    },
    [onSvgLoaded]
  );

  if (disabled) {
    return (
      <div
        style={{
          border: '2px dashed #ddd',
          borderRadius: '6px',
          padding: '12px',
          textAlign: 'center',
          fontSize: '12px',
          color: '#bbb',
          backgroundColor: '#f5f5f5',
        }}
      >
        Select a face first
      </div>
    );
  }

  return <FileDropZone accept=".svg" label="Drop SVG or click to browse" onFile={handleFile} />;
}
