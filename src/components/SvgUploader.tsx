import { useCallback, useRef } from 'react';
import { validateSvg, type ValidationResult } from '../lib/validation';

interface SvgUploaderProps {
  disabled: boolean;
  onSvgLoaded: (svgText: string, validation: ValidationResult) => void;
}

export function SvgUploader({ disabled, onSvgLoaded }: SvgUploaderProps) {
  const inputRef = useRef<HTMLInputElement>(null);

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

  const handleChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (file) handleFile(file);
      // Reset input so same file can be re-uploaded
      e.target.value = '';
    },
    [handleFile]
  );

  const handleDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      const file = e.dataTransfer.files[0];
      if (file && file.name.endsWith('.svg')) {
        handleFile(file);
      }
    },
    [handleFile]
  );

  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
  }, []);

  return (
    <div>
      <input
        ref={inputRef}
        type="file"
        accept=".svg"
        onChange={handleChange}
        style={{ display: 'none' }}
      />
      <div
        onDrop={disabled ? undefined : handleDrop}
        onDragOver={disabled ? undefined : handleDragOver}
        onClick={disabled ? undefined : () => inputRef.current?.click()}
        style={{
          border: `2px dashed ${disabled ? '#ddd' : '#aaa'}`,
          borderRadius: '6px',
          padding: '16px',
          textAlign: 'center',
          cursor: disabled ? 'default' : 'pointer',
          backgroundColor: disabled ? '#f5f5f5' : '#fff',
          fontSize: '13px',
          color: disabled ? '#bbb' : '#666',
          transition: 'all 0.2s',
        }}
      >
        {disabled ? (
          'Select a face first'
        ) : (
          <>
            Drop SVG here
            <br />
            or click to browse
          </>
        )}
      </div>
    </div>
  );
}
