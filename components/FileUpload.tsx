import React, { useRef } from 'react';
import { Upload, Loader2, CheckCircle, AlertCircle } from 'lucide-react';
import { ProcessingStatus } from '../types';

interface FileUploadProps {
  title: string;
  accept: string;
  multiple?: boolean;
  status?: ProcessingStatus;
  errorMessage?: string;
  onFileSelect: (files: File[]) => void;
  icon?: React.ReactNode;
  description?: string;
}

export const FileUpload: React.FC<FileUploadProps> = ({ 
  title, 
  accept, 
  multiple = false,
  status = ProcessingStatus.IDLE,
  errorMessage,
  onFileSelect,
  icon,
  description
}) => {
  const inputRef = useRef<HTMLInputElement>(null);

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      const fileList = Array.from(e.dataTransfer.files);
      onFileSelect(fileList);
    }
  };

  const handleClick = () => {
    inputRef.current?.click();
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      const fileList = Array.from(e.target.files);
      onFileSelect(fileList);
    }
  };

  // Determine visual state based on generic status (mostly for SAP file single upload or loading states)
  let statusContent = null;
  let borderColor = "border-slate-300 hover:border-blue-400";
  let bgColor = "bg-white";

  switch (status) {
    case ProcessingStatus.READING_FILE:
    case ProcessingStatus.ANALYZING_AI:
      statusContent = (
        <div className="flex flex-col items-center text-blue-600">
          <Loader2 className="w-8 h-8 animate-spin mb-2" />
          <p className="text-sm font-medium">กำลังประมวลผล...</p>
        </div>
      );
      borderColor = "border-blue-400";
      bgColor = "bg-blue-50";
      break;
    case ProcessingStatus.COMPLETED:
      // For SAP file mainly
       statusContent = (
        <div className="flex flex-col items-center text-green-600">
          <CheckCircle className="w-10 h-10 mb-2" />
          <p className="text-sm font-semibold">อัปโหลดสำเร็จ</p>
        </div>
      );
      borderColor = "border-green-500";
      bgColor = "bg-green-50";
      break;
    case ProcessingStatus.ERROR:
      statusContent = (
        <div className="flex flex-col items-center text-red-500">
          <AlertCircle className="w-8 h-8 mb-2" />
          <p className="text-sm font-medium">เกิดข้อผิดพลาด</p>
          <p className="text-xs text-center mt-1 text-red-400 max-w-[200px] break-words">{errorMessage}</p>
        </div>
      );
      borderColor = "border-red-300";
      bgColor = "bg-red-50";
      break;
    default: // IDLE
      statusContent = (
        <div className="flex flex-col items-center text-slate-400">
          {icon || <Upload className="w-8 h-8 mb-2" />}
          <p className="text-sm font-medium text-slate-600">คลิก หรือ ลากไฟล์มาวาง</p>
          <p className="text-xs mt-1 text-slate-400 text-center px-4">
             {description || (multiple ? 'รองรับหลายไฟล์พร้อมกัน' : 'เลือกไฟล์')}
          </p>
        </div>
      );
      break;
  }

  return (
    <div className="flex flex-col w-full">
      <h3 className="text-lg font-semibold text-slate-700 mb-3 flex items-center gap-2">
        {title}
      </h3>
      <div 
        onClick={handleClick}
        onDragOver={handleDragOver}
        onDrop={handleDrop}
        className={`
          flex items-center justify-center p-6 border-2 border-dashed rounded-xl cursor-pointer transition-all duration-300 min-h-[180px]
          ${borderColor} ${bgColor}
        `}
      >
        <input 
          ref={inputRef}
          type="file" 
          accept={accept}
          multiple={multiple}
          className="hidden"
          onChange={handleChange}
        />
        {statusContent}
      </div>
    </div>
  );
};