import { useCallback, useRef } from 'react';

interface FileDropZoneProps {
  accept: string;
  label: string;
  onFile: (file: File) => void;
}

export function FileDropZone({ accept, label, onFile }: FileDropZoneProps) {
  const inputRef = useRef<HTMLInputElement>(null);

  const handleChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (file) onFile(file);
      e.target.value = '';
    },
    [onFile]
  );

  const handleDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      const file = e.dataTransfer.files[0];
      if (file) onFile(file);
    },
    [onFile]
  );

  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
  }, []);

  return (
    <div>
      <input
        ref={inputRef}
        type="file"
        accept={accept}
        onChange={handleChange}
        style={{ display: 'none' }}
      />
      <div
        onDrop={handleDrop}
        onDragOver={handleDragOver}
        onClick={() => inputRef.current?.click()}
        style={{
          border: '2px dashed #aaa',
          borderRadius: '6px',
          padding: '12px',
          textAlign: 'center',
          cursor: 'pointer',
          backgroundColor: '#fff',
          fontSize: '12px',
          color: '#666',
          transition: 'all 0.2s',
        }}
      >
        {label}
      </div>
    </div>
  );
}
