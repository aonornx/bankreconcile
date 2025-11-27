import React, { useState, useEffect } from 'react';
import { Database, ShieldCheck, AlertTriangle, RefreshCw, ArrowRight, FileSpreadsheet, CheckCircle2, Building2, FileText, Loader2, X, AlertCircle } from 'lucide-react';
import * as XLSX from 'xlsx';

import { FileUpload } from './components/FileUpload';
import { analyzeStatement, analyzeSapExport } from './services/geminiService';
import { FileState, SapFileState, ProcessingStatus, ComparisonResult, ExtractedData, ExtractedSapData } from './types';
import { formatCurrency } from './utils/formatters';

// --- Helpers ---

const normalizeAccount = (acc: string): string => {
  if (!acc) return '';
  // Keep only digits and letters, remove - or spaces
  return acc.replace(/[^a-zA-Z0-9]/g, '');
};

const readFileAsBase64 = (file: File): Promise<string> => {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result as string;
      const base64 = result.replace(/^data:.+;base64,/, '');
      resolve(base64);
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
};

const readExcelAsText = (file: File): Promise<string> => {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const data = new Uint8Array(e.target?.result as ArrayBuffer);
        const workbook = XLSX.read(data, { type: 'array' });
        const firstSheetName = workbook.SheetNames[0];
        const worksheet = workbook.Sheets[firstSheetName];
        const csv = XLSX.utils.sheet_to_csv(worksheet);
        resolve(csv);
      } catch (err) {
        reject(err);
      }
    };
    reader.onerror = reject;
    reader.readAsArrayBuffer(file);
  });
};

const generateId = () => Math.random().toString(36).substring(2, 9);

const initialSapState: SapFileState = {
  file: null,
  data: null,
  status: ProcessingStatus.IDLE
};

export default function App() {
  // State for multiple statement files
  const [statements, setStatements] = useState<FileState[]>([]);
  // State for single SAP file
  const [sapData, setSapData] = useState<SapFileState>(initialSapState);
  // Comparison results
  const [results, setResults] = useState<ComparisonResult[]>([]);

  // 1. Handle Multiple Statement Uploads
  const handleStatementUpload = async (files: File[]) => {
    // Add new files to state with LOADING status
    const newFiles: FileState[] = files.map(file => ({
      id: generateId(),
      file,
      data: null,
      status: ProcessingStatus.READING_FILE
    }));

    setStatements(prev => [...prev, ...newFiles]);

    // Process each file
    newFiles.forEach(async (fileState) => {
      try {
        if (!fileState.file) return;

        // Update to analyzing
        setStatements(prev => prev.map(f => f.id === fileState.id ? { ...f, status: ProcessingStatus.ANALYZING_AI } : f));

        const base64 = await readFileAsBase64(fileState.file);
        const extractedData = await analyzeStatement(base64, fileState.file.type, fileState.file.name);

        setStatements(prev => prev.map(f => f.id === fileState.id ? {
          ...f,
          data: extractedData,
          status: ProcessingStatus.COMPLETED
        } : f));

      } catch (error) {
        setStatements(prev => prev.map(f => f.id === fileState.id ? {
          ...f,
          status: ProcessingStatus.ERROR,
          errorMessage: error instanceof Error ? error.message : "Unknown error"
        } : f));
      }
    });
  };

  const removeStatement = (id: string) => {
    setStatements(prev => prev.filter(f => f.id !== id));
  };

  // 2. Handle SAP Upload
  const handleSapUpload = async (files: File[]) => {
    const file = files[0]; // Expect single SAP file
    if (!file) return;

    setSapData({ file, data: null, status: ProcessingStatus.READING_FILE });
    
    try {
      const csvContent = await readExcelAsText(file);
      setSapData(prev => ({ ...prev, status: ProcessingStatus.ANALYZING_AI }));
      
      const extractedSap = await analyzeSapExport(csvContent);
      
      setSapData({
        file,
        data: extractedSap,
        status: ProcessingStatus.COMPLETED
      });
    } catch (error) {
      setSapData({
        file,
        data: null,
        status: ProcessingStatus.ERROR,
        errorMessage: error instanceof Error ? error.message : "Unknown error"
      });
    }
  };

  // 3. Comparison Logic (Runs when statements or sapData changes)
  useEffect(() => {
    if (!sapData.data || !sapData.data.records) {
      setResults([]);
      return;
    }

    const sapRecords = sapData.data.records;
    
    const newResults: ComparisonResult[] = [];

    statements.forEach(stmt => {
      if (stmt.status !== ProcessingStatus.COMPLETED || !stmt.data) return;

      const stData = stmt.data;
      const cleanStAcc = normalizeAccount(stData.accountNumber);

      // Find best match in SAP Records
      let bestMatchRecord = null;
      let matchType: 'EXACT' | 'PARTIAL' | 'NONE' = 'NONE';

      // Try finding by account number
      for (const sapRec of sapRecords) {
        const cleanSapAcc = normalizeAccount(sapRec.accountNumber);
        
        // Skip empty or too short strings to avoid false positives
        if (cleanStAcc.length < 4) continue;

        // 1. Exact match (after normalization)
        if (cleanStAcc === cleanSapAcc) {
          bestMatchRecord = sapRec;
          matchType = 'EXACT';
          break; // Exact match found, stop searching
        }
        
        // 2. Partial match logic (contains)
        // If SAP returned "Text 123456 SCB", cleanSapAcc is "Text123456SCB". 
        // Statement is "123456". We check if SAP contains Statement.
        if (cleanSapAcc.includes(cleanStAcc)) {
          if (matchType === 'NONE') {
             bestMatchRecord = sapRec;
             matchType = 'PARTIAL';
          }
        }
        
        // 3. Reverse Partial: Statement has extra digits/text? (Rare but possible)
        if (cleanStAcc.includes(cleanSapAcc) && cleanSapAcc.length > 5) {
             if (matchType === 'NONE') {
                 bestMatchRecord = sapRec;
                 matchType = 'PARTIAL';
             }
        }
      }

      if (bestMatchRecord) {
        const diff = Math.abs(stData.endingBalance - bestMatchRecord.endingBalance);
        const balanceMatch = diff < 0.01;
        
        let matchStatus: ComparisonResult['matchStatus'] = 'EXACT_MATCH';
        if (!balanceMatch) matchStatus = 'VARIANCE';

        newResults.push({
          fileId: stmt.id,
          fileName: stmt.file?.name || 'Unknown',
          isMatch: balanceMatch,
          accountMatch: true,
          balanceMatch,
          difference: diff,
          statementBalance: stData.endingBalance,
          sapBalance: bestMatchRecord.endingBalance,
          statementAccount: stData.accountNumber,
          sapAccount: bestMatchRecord.accountNumber, // Show what we found in SAP
          statementBranch: stData.branch,
          sapBranch: bestMatchRecord.branch,
          matchStatus
        });
      } else {
        // Not found in SAP
        // NEW LOGIC: If Not found in SAP, but Statement Balance is 0.00, treat as Match
        const isZeroBalance = Math.abs(stData.endingBalance) < 0.01;

        newResults.push({
          fileId: stmt.id,
          fileName: stmt.file?.name || 'Unknown',
          isMatch: isZeroBalance, // TRUE if zero balance
          accountMatch: false,
          balanceMatch: isZeroBalance,
          difference: isZeroBalance ? 0 : stData.endingBalance, // Difference is full amount if not zero
          statementBalance: stData.endingBalance,
          sapBalance: 0,
          statementAccount: stData.accountNumber,
          sapAccount: 'Not Found',
          statementBranch: stData.branch,
          matchStatus: isZeroBalance ? 'ZERO_BALANCE_MATCH' : 'NOT_FOUND_IN_SAP'
        });
      }
    });

    setResults(newResults);

  }, [statements, sapData]);

  const handleReset = () => {
    setStatements([]);
    setSapData(initialSapState);
    setResults([]);
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col font-sans">
      {/* Header */}
      <header className="bg-white border-b border-slate-200 px-6 py-4 sticky top-0 z-20 shadow-sm">
        <div className="max-w-7xl mx-auto flex justify-between items-center">
          <div className="flex items-center gap-3">
            <div className="bg-blue-600 p-2 rounded-lg">
              <ShieldCheck className="text-white w-6 h-6" />
            </div>
            <div>
              <h1 className="text-xl font-bold text-slate-800 leading-tight">AutoReconcile AI</h1>
              <p className="text-xs text-slate-500">ระบบตรวจสอบยอดเงินและเลขที่บัญชีอัตโนมัติ (Batch Processing)</p>
            </div>
          </div>
          
          <button 
            onClick={handleReset}
            className="flex items-center gap-2 px-4 py-2 text-sm font-medium text-slate-600 hover:text-blue-600 hover:bg-slate-50 rounded-lg transition-colors"
          >
            <RefreshCw className="w-4 h-4" />
            เริ่มใหม่
          </button>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-7xl mx-auto w-full p-6 grid grid-cols-1 lg:grid-cols-12 gap-8">
        
        {/* Left Column: Uploads & File List */}
        <div className="lg:col-span-4 flex flex-col gap-6">
          
          {/* 1. Upload Statement */}
          <div className="bg-white rounded-xl shadow-sm border border-slate-100 p-4">
             <FileUpload 
               title="1. Bank Statements" 
               accept=".pdf, .doc, .docx"
               multiple={true}
               onFileSelect={handleStatementUpload}
               icon={<FileText className="w-8 h-8 mb-2 text-blue-500" />}
               description="เลือกได้หลายไฟล์ (PDF/Word)"
             />
             
             {/* Statement List */}
             {statements.length > 0 && (
               <div className="mt-4 space-y-2 max-h-[300px] overflow-y-auto custom-scrollbar">
                 <p className="text-xs font-semibold text-slate-500 uppercase">Uploaded Files ({statements.length})</p>
                 {statements.map(stmt => (
                   <div key={stmt.id} className="flex items-center justify-between p-3 bg-slate-50 rounded-lg border border-slate-200 text-sm">
                     <div className="flex items-center gap-2 overflow-hidden">
                       {stmt.status === ProcessingStatus.COMPLETED ? (
                         <CheckCircle2 className="w-4 h-4 text-green-500 shrink-0" />
                       ) : stmt.status === ProcessingStatus.ERROR ? (
                         <AlertTriangle className="w-4 h-4 text-red-500 shrink-0" />
                       ) : (
                         <Loader2 className="w-4 h-4 text-blue-500 animate-spin shrink-0" />
                       )}
                       <span className="truncate text-slate-700 font-medium" title={stmt.file?.name}>
                         {stmt.file?.name}
                       </span>
                     </div>
                     <button onClick={() => removeStatement(stmt.id)} className="text-slate-400 hover:text-red-500">
                       <X className="w-4 h-4" />
                     </button>
                   </div>
                 ))}
               </div>
             )}
          </div>

          {/* 2. Upload SAP */}
          <div className="bg-white rounded-xl shadow-sm border border-slate-100 p-4">
             <FileUpload 
               title="2. SAP Data (Excel)" 
               accept=".xlsx, .xls"
               multiple={false}
               status={sapData.status}
               errorMessage={sapData.errorMessage}
               onFileSelect={handleSapUpload}
               icon={<FileSpreadsheet className="w-8 h-8 mb-2 text-green-500" />}
               description="ไฟล์ Excel จาก SAP"
             />
             {sapData.status === ProcessingStatus.COMPLETED && sapData.data && (
               <div className="mt-3 p-3 bg-green-50 rounded-lg text-xs text-green-800 border border-green-200">
                 พบข้อมูล {sapData.data.records.length} บัญชีในระบบ SAP
               </div>
             )}
          </div>

        </div>

        {/* Right Column: Reconciliation Results */}
        <div className="lg:col-span-8">
          <div className="bg-white rounded-xl shadow-sm border border-slate-100 min-h-[500px] flex flex-col">
            <div className="p-5 border-b border-slate-100 flex justify-between items-center">
              <h2 className="text-lg font-bold text-slate-800 flex items-center gap-2">
                <Database className="w-5 h-5 text-blue-600" />
                ผลการกระทบยอด (Reconciliation Report)
              </h2>
              {results.length > 0 && (
                <span className="text-xs font-medium bg-slate-100 text-slate-600 px-2 py-1 rounded">
                   Matched: {results.filter(r => r.isMatch).length} / {results.length}
                </span>
              )}
            </div>
            
            <div className="p-5 flex-1 bg-slate-50/50">
              {results.length === 0 ? (
                 <div className="h-full flex flex-col items-center justify-center text-slate-400 opacity-60 min-h-[300px]">
                   <FileText className="w-16 h-16 mb-4 text-slate-300" />
                   <p className="text-lg font-medium">รอการประมวลผล</p>
                   <p className="text-sm">กรุณาอัปโหลดไฟล์ทั้ง 2 ฝั่งเพื่อเริ่มตรวจสอบ</p>
                 </div>
              ) : (
                <div className="space-y-4">
                  {results.map((res) => (
                    <div 
                      key={res.fileId} 
                      className={`
                        bg-white rounded-xl border-l-4 p-4 shadow-sm hover:shadow-md transition-shadow
                        ${res.isMatch ? 'border-l-green-500' : res.matchStatus === 'NOT_FOUND_IN_SAP' ? 'border-l-orange-400' : 'border-l-red-500'}
                      `}
                    >
                      {/* Header Row */}
                      <div className="flex justify-between items-start mb-3">
                         <div>
                           <div className="flex items-center gap-2">
                             <h3 className="font-bold text-slate-800 text-base">{res.fileName}</h3>
                             {res.statementBranch && (
                               <span className="text-xs bg-slate-100 text-slate-600 px-1.5 py-0.5 rounded flex items-center gap-1">
                                 <Building2 className="w-3 h-3"/> {res.statementBranch}
                               </span>
                             )}
                           </div>
                           <p className="text-xs text-slate-500 font-mono mt-1">Acc: {res.statementAccount}</p>
                         </div>
                         
                         <div className="text-right">
                            {res.isMatch ? (
                              res.matchStatus === 'ZERO_BALANCE_MATCH' ? (
                                <span className="inline-flex items-center gap-1 text-xs font-bold bg-green-100 text-green-700 px-2 py-1 rounded-full">
                                  <CheckCircle2 className="w-3 h-3" /> MATCHED (0.00)
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 text-xs font-bold bg-green-100 text-green-700 px-2 py-1 rounded-full">
                                  <CheckCircle2 className="w-3 h-3" /> MATCHED
                                </span>
                              )
                            ) : (
                              <span className={`
                                inline-flex items-center gap-1 text-xs font-bold px-2 py-1 rounded-full
                                ${res.matchStatus === 'NOT_FOUND_IN_SAP' ? 'bg-orange-100 text-orange-700' : 'bg-red-100 text-red-700'}
                              `}>
                                <AlertTriangle className="w-3 h-3" /> 
                                {res.matchStatus === 'NOT_FOUND_IN_SAP' ? 'NOT FOUND IN SAP' : res.matchStatus === 'VARIANCE' ? 'VARIANCE' : 'ERROR'}
                              </span>
                            )}
                         </div>
                      </div>

                      {/* Detail Grid */}
                      {res.matchStatus !== 'NOT_FOUND_IN_SAP' && res.matchStatus !== 'ZERO_BALANCE_MATCH' && (
                        <div className="grid grid-cols-2 gap-4 bg-slate-50 rounded-lg p-3 text-sm border border-slate-100">
                          
                          {/* Statement Side */}
                          <div>
                            <p className="text-xs text-slate-400 mb-1">Statement Balance</p>
                            <p className="font-semibold text-slate-700 text-lg">{formatCurrency(res.statementBalance)}</p>
                          </div>

                          {/* SAP Side */}
                          <div className="text-right border-l border-slate-200 pl-4">
                            <p className="text-xs text-slate-400 mb-1 flex justify-end gap-1">
                               SAP Balance 
                               <span className="font-mono text-slate-300">({res.sapAccount})</span>
                            </p>
                            <div className="flex items-center justify-end gap-2">
                               <p className={`font-semibold text-lg ${res.balanceMatch ? 'text-slate-700' : 'text-red-600'}`}>
                                 {formatCurrency(res.sapBalance)}
                               </p>
                            </div>
                            {res.sapBranch && (
                               <p className="text-[10px] text-slate-400 mt-1">BusA: {res.sapBranch}</p>
                            )}
                          </div>
                        </div>
                      )}

                      {/* Special Case: Zero Balance Match */}
                      {res.matchStatus === 'ZERO_BALANCE_MATCH' && (
                        <div className="bg-green-50 rounded-lg p-3 text-sm border border-green-200 flex items-start gap-2">
                          <CheckCircle2 className="w-4 h-4 text-green-600 mt-0.5 shrink-0" />
                          <div>
                            <p className="font-semibold text-green-800">ไม่พบข้อมูลใน SAP แต่ยอดเงิน Statement เป็น 0.00</p>
                            <p className="text-xs text-green-700 opacity-80 mt-1">
                              ระบบถือว่ายอดถูกต้อง (อาจเป็นบัญชีปิด หรือไม่มีรายการเคลื่อนไหวใน SAP)
                            </p>
                          </div>
                        </div>
                      )}

                      {/* Diff Row if mismatch */}
                      {(!res.isMatch && res.matchStatus !== 'NOT_FOUND_IN_SAP') && (
                        <div className="mt-3 flex justify-between items-center text-red-600 bg-red-50 px-3 py-2 rounded text-sm">
                          <span className="font-medium">ผลต่าง (Difference)</span>
                          <span className="font-bold">{formatCurrency(res.difference)}</span>
                        </div>
                      )}

                       {/* Not Found Message (Real Error) */}
                       {res.matchStatus === 'NOT_FOUND_IN_SAP' && (
                        <div className="mt-3 text-orange-600 bg-orange-50 px-3 py-2 rounded text-sm flex items-start gap-2">
                           <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                           <div>
                             <p className="font-semibold">ไม่พบเลขที่บัญชี {res.statementAccount} ในไฟล์ SAP</p>
                             <p className="text-xs opacity-80 mt-1">คำแนะนำ: ตรวจสอบคอลัมน์ "ข้อความสำหรับรายการ B/S P&L" ในไฟล์ Excel ว่ามีเลขที่บัญชีระบุถูกต้องหรือไม่</p>
                           </div>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>

      </main>
    </div>
  );
}