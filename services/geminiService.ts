/// <reference types="vite/client" />
import { GoogleGenAI, Type, Schema } from "@google/genai";
import { ExtractedData, ExtractedSapData } from "../types";

// Initialize Gemini Client
// VITE USAGE: Use import.meta.env.VITE_... instead of process.env
const apiKey = import.meta.env.VITE_GOOGLE_API_KEY || '';
const ai = new GoogleGenAI({ apiKey });

const modelName = "gemini-2.5-flash";

// Schema for Single Statement
const statementSchema: Schema = {
  type: Type.OBJECT,
  properties: {
    statementDate: { type: Type.STRING, description: "Statement ending date (YYYY-MM-DD)" },
    accountNumber: { type: Type.STRING, description: "Bank Account Number found in header" },
    branch: { type: Type.STRING, description: "Branch name from file header or filename" },
    endingBalance: { type: Type.NUMBER, description: "Ending balance value" },
    currency: { type: Type.STRING, description: "Currency code" },
    confidence: { type: Type.NUMBER, description: "Confidence score 0-1" },
  },
  required: ["endingBalance", "accountNumber"],
};

// Schema for SAP Export (List of accounts)
const sapSchema: Schema = {
  type: Type.OBJECT,
  properties: {
    records: {
      type: Type.ARRAY,
      description: "List of all bank accounts found in the SAP export.",
      items: {
        type: Type.OBJECT,
        properties: {
          accountNumber: { type: Type.STRING, description: "Extracted Account No (digits) from the text column" },
          branch: { type: Type.STRING, description: "Branch code from 'BusA' column" },
          endingBalance: { type: Type.NUMBER, description: "Balance from 'Tot.rpt.pr' column" },
          description: { type: Type.STRING, description: "Original text from 'ข้อความสำหรับรายการ B/S P&L'" }
        },
        required: ["accountNumber", "endingBalance"]
      }
    }
  },
};

/**
 * Extract data from a Bank Statement PDF/Word/Image
 */
export const analyzeStatement = async (base64Data: string, mimeType: string, fileName: string): Promise<ExtractedData> => {
  if (!apiKey) {
    throw new Error("API Key not found. Please check your .env file.");
  }

  try {
    const prompt = `
      คุณคือผู้ตรวจสอบบัญชีมืออาชีพ
      
      ข้อมูล Input:
      1. ชื่อไฟล์: "${fileName}" (อาจมีชื่อสาขาอยู่)
      2. เนื้อหาไฟล์: รูปภาพ/เอกสาร Bank Statement
      
      หน้าที่ของคุณ:
      1. **เลขที่บัญชี (Account Number)**: ค้นหาในส่วนหัวกระดาษ (Header)
      2. **สาขา (Branch)**: ดูจาก "ชื่อไฟล์" เป็นหลัก หรือดูจากหัวกระดาษ
      3. **ยอดคงเหลือสุทธิ (Ending Balance)**: ยอดเงินสุดท้าย ณ วันสิ้นเดือน (Closing Balance)
      4. **วันที่**: วันที่สิ้นงวด
      
      ระวัง: แยกแยะระหว่างยอด Opening Balance กับ Closing Balance ให้ดี ต้องใช้ Closing Balance เท่านั้น
    `;

    const response = await ai.models.generateContent({
      model: modelName,
      contents: {
        parts: [
          { inlineData: { mimeType, data: base64Data } },
          { text: prompt }
        ]
      },
      config: {
        responseMimeType: "application/json",
        responseSchema: statementSchema,
        temperature: 0.0,
      }
    });

    const json = JSON.parse(response.text || "{}");
    
    return {
      documentType: 'STATEMENT',
      fileName: fileName,
      statementDate: json.statementDate,
      accountNumber: json.accountNumber || 'Not Found',
      branch: json.branch || '',
      endingBalance: json.endingBalance || 0,
      currency: json.currency || 'THB',
      confidence: json.confidence || 0.5,
      rawText: JSON.stringify(json)
    };

  } catch (error) {
    console.error("Gemini Analysis Error:", error);
    throw new Error(`ไม่สามารถวิเคราะห์ข้อมูลไฟล์ ${fileName} ได้`);
  }
};

/**
 * Extract data from SAP Export (Returns multiple records)
 */
export const analyzeSapExport = async (csvContent: string): Promise<ExtractedSapData> => {
  if (!apiKey) {
    throw new Error("API Key not found. Please check your .env file.");
  }

  try {
    const prompt = `
      คุณคือผู้เชี่ยวชาญระบบ SAP และการกระทบยอดบัญชี
      
      ข้อมูลที่ให้คือไฟล์ CSV ที่ Export มาจากระบบ SAP
      
      **เป้าหมาย:** ดึงข้อมูลบัญชีธนาคารและยอดคงเหลือเพื่อนำไปเทียบกับ Bank Statement
      
      **คำแนะนำการค้นหาคอลัมน์ (Column Mapping):**
      1. **เลขที่บัญชี (Account Number)**: 
         - ให้ดูที่คอลัมน์ชื่อ **"ข้อความสำหรับรายการ B/S P&L"** (Text for item B/S P&L) หรือ **"Text"**
         - **สำคัญมาก**: เลขที่บัญชีมักจะ **แทรกปนอยู่ในข้อความ** (เช่น "เงินฝาก 123-456789-0 สาขา..." หรือ "TRF 987-654-3210")
         - ให้พยายาม **ดึงเฉพาะตัวเลขบัญชี** (10-15 หลัก) ออกมาจากข้อความนั้นให้ได้
         - ถ้าหาตัวเลขไม่เจอ ให้เอาข้อความมาทั้งประโยค
      
      2. **ยอดคงเหลือ (Ending Balance)**: 
         - ให้ดูที่คอลัมน์ **"Tot.rpt.pr"** หรือ **"Val.in rep.cur."**
         - ต้องเป็นยอดรวมสุทธิ (Total) บรรทัดสุดท้ายของบัญชีนั้นๆ
      
      3. **สาขา (Branch)**: 
         - ให้ดูที่คอลัมน์ **"BusA"** (Business Area)
      
      **คำสั่ง:**
      - สแกนข้อมูล CSV ทั้งหมด
      - ดึงข้อมูลออกมาเป็น JSON List ของบัญชีที่พบ
      - ตรวจสอบให้แน่ใจว่าได้ยอด Balance ที่ถูกต้อง
    `;

    // Increased limit to 500,000 chars to cover larger files (Gemini Flash can handle 1M tokens)
    const dataToSend = csvContent.substring(0, 500000); 

    const response = await ai.models.generateContent({
      model: modelName,
      contents: {
        parts: [
          { text: `SAP Data Content (CSV Sample):\n${dataToSend}` },
          { text: prompt }
        ]
      },
      config: {
        responseMimeType: "application/json",
        responseSchema: sapSchema,
        temperature: 0.0,
      }
    });

    const json = JSON.parse(response.text || "{}");

    return {
      documentType: 'SAP_EXPORT',
      fileName: 'SAP Export',
      records: json.records || []
    };

  } catch (error) {
    console.error("Gemini SAP Analysis Error:", error);
    throw new Error("ไม่สามารถวิเคราะห์ข้อมูลจากไฟล์ SAP ได้");
  }
};
