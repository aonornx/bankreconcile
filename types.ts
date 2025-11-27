export interface ExtractedData {
  documentType: 'STATEMENT' | 'SAP_EXPORT';
  fileName: string;
  statementDate?: string;
  accountNumber: string;
  branch?: string;
  endingBalance: number;
  currency: string;
  confidence: number;
  rawText?: string;
}

// For SAP, we extract a list of records
export interface SapRecord {
  accountNumber: string;
  branch: string;
  endingBalance: number;
  description?: string;
}

export interface ExtractedSapData {
  documentType: 'SAP_EXPORT';
  fileName: string;
  records: SapRecord[]; // Array of accounts found in Excel
}

export interface ComparisonResult {
  fileId: string; // Link back to the statement file
  fileName: string;
  isMatch: boolean;
  accountMatch: boolean;
  balanceMatch: boolean;
  difference: number;
  statementBalance: number;
  sapBalance: number;
  statementAccount: string;
  sapAccount: string;
  statementBranch?: string;
  sapBranch?: string;
  matchStatus: 'EXACT_MATCH' | 'VARIANCE' | 'ACCOUNT_MISMATCH' | 'NOT_FOUND_IN_SAP' | 'ZERO_BALANCE_MATCH';
}

export enum ProcessingStatus {
  IDLE = 'IDLE',
  READING_FILE = 'READING_FILE',
  ANALYZING_AI = 'ANALYZING_AI',
  COMPLETED = 'COMPLETED',
  ERROR = 'ERROR'
}

export interface FileState {
  id: string; // Unique ID for list rendering
  file: File | null;
  data: ExtractedData | null;
  status: ProcessingStatus;
  errorMessage?: string;
}

export interface SapFileState {
  file: File | null;
  data: ExtractedSapData | null;
  status: ProcessingStatus;
  errorMessage?: string;
}