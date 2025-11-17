/* ===== CONFIG ===== */
const FOLDER_ID = '1k68mzfXXnzbCG-ukFaa60fbwuX2iIUlP';       // Google Drive folder for PDFs
const SHEET_ID = '1vwqMovZW9Ka_5A6JdoKse6A6E_rNe86or_JpcXYj3PU';         // Google Sheet ID
const TARGET_SHEET_NAME = 'Sheet1';             // Sheet name with schema headers
const PROCESSED_SHEET_NAME = 'ProcessedFiles';  // Sheet for logging processed files
//const OPENAI_MODEL = 'gpt-4o-mini';             // Cost-effective, accurate model
/* ================== */

function onOpen() {
  SpreadsheetApp.getUi().createMenu('Medical Reports')
    .addItem('Setup', 'setup')
    .addItem('Process Now', 'processNewFiles')
    .addItem('Create Trigger (5 min)', 'createTimeDrivenTrigger')
    .addItem('Remove Triggers', 'deleteAllTriggers')
    .addToUi();
}

/* ---- Setup ---- */
function setup() {
  const ss = SpreadsheetApp.openById(SHEET_ID);
  let target = ss.getSheetByName(TARGET_SHEET_NAME);
  if (!target) target = ss.insertSheet(TARGET_SHEET_NAME);
  const headers = ['file_name','patient_name','age','gender','test_date','section','test_name','result','unit','ref_range'];
  target.getRange(1,1,1,headers.length).setValues([headers]);

  let proc = ss.getSheetByName(PROCESSED_SHEET_NAME);
  if (!proc) {
    proc = ss.insertSheet(PROCESSED_SHEET_NAME);
    proc.getRange(1,1,1,4).setValues([['fileId','fileName','processedAt','status']]);
  }
  SpreadsheetApp.getUi().alert('Setup complete.');
}

/* ---- Process all new PDFs in folder ---- */
function processNewFiles() {
  const folder = DriveApp.getFolderById(FOLDER_ID);
  const files = folder.getFiles();
  const ss = SpreadsheetApp.openById(SHEET_ID);

  while (files.hasNext()) {
    const file = files.next();
    const fileId = file.getId();
    const fileName = file.getName();

    if (isFileProcessed(fileId)) continue;
    if (!fileName.toLowerCase().endsWith('.pdf')) {
      logProcessed(fileId, fileName, 'skipped - not pdf');
      continue;
    }

    try {
      const rawText = extractTextFromPdf(fileId, fileName);
      const rows = parseWithGemini(rawText, fileName);
      if (rows && rows.length > 0) appendRows(rows);
      logProcessed(fileId, fileName, 'processed');
    } catch (e) {
      logProcessed(fileId, fileName, 'error: ' + e.toString());
    }
  }
}

/* ---- OCR Extraction ---- */
function extractTextFromPdf(fileId, fileName) {
  const resource = { title: 'OCR-' + fileName };
  const copied = Drive.Files.copy(resource, fileId, {ocr: true, ocrLanguage: 'en', convert: true});
  const docId = copied.id;
  Utilities.sleep(500);
  const text = DocumentApp.openById(docId).getBody().getText();
  try { Drive.Files.remove(docId); } catch(e) {}
  return text;
}

/* ---- Gemini Parsing ---- */
function parseWithGemini(text, fileName) {
  const key = PropertiesService.getScriptProperties().getProperty('GEMINI_API_KEY');
  if (!key) throw new Error('Missing GEMINI_API_KEY in Script Properties');

  const systemPrompt = 'Extract all medical lab test results into JSON. ' +
    'Return ONLY a JSON array of objects. Each object must have keys: ' +
    'file_name, patient_name, age, gender, test_date, section, test_name, result, unit, ref_range. ' +
    'If missing, leave empty string.';

  const userPrompt = 'File: ' + fileName + '\n\nReport text:\n' + text;

  const payload = {
    contents: [
      {
        role: 'user',
        parts: [{ text: systemPrompt + "\n\n" + userPrompt }]
      }
    ]
  };

  const url = 'https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash-latest:generateContent?key=' + key;

  const options = {
    method: 'post',
    contentType: 'application/json',
    payload: JSON.stringify(payload),
    muteHttpExceptions: true
  };

  const resp = UrlFetchApp.fetch(url, options);
  if (resp.getResponseCode() !== 200) {
    throw new Error('Gemini API error: ' + resp.getContentText());
  }

  const data = JSON.parse(resp.getContentText());
  const textResponse = data.candidates[0].content.parts[0].text;

  const jsonMatch = textResponse.match(/\[.*\]/s);
  if (!jsonMatch) throw new Error('No JSON returned by Gemini');
  const arr = JSON.parse(jsonMatch[0]);

  return arr.map(o => ({ file_name: fileName, ...o }));
}

/* ---- Append rows ---- */
function appendRows(parsedArray) {
  const ss = SpreadsheetApp.openById(SHEET_ID);
  const sheet = ss.getSheetByName(TARGET_SHEET_NAME);
  const rows = parsedArray.map(obj => [
    obj.file_name || '',
    obj.patient_name || '',
    obj.age || '',
    obj.gender || '',
    obj.test_date || '',
    obj.section || '',
    obj.test_name || '',
    obj.result || '',
    obj.unit || '',
    obj.ref_range || ''
  ]);
  sheet.getRange(sheet.getLastRow()+1, 1, rows.length, rows[0].length).setValues(rows);
}

/* ---- Processed files logging ---- */
function isFileProcessed(fileId) {
  const ss = SpreadsheetApp.openById(SHEET_ID);
  const proc = ss.getSheetByName(PROCESSED_SHEET_NAME);
  const lastRow = proc.getLastRow();
  if (lastRow < 2) {
    // no processed files yet
    return false;
  }
  const data = proc.getRange(2, 1, lastRow - 1, 1).getValues().flat();
  return data.includes(fileId);
}

function logProcessed(fileId, fileName, status) {
  const ss = SpreadsheetApp.openById(SHEET_ID);
  ss.getSheetByName(PROCESSED_SHEET_NAME).appendRow([fileId,fileName,new Date(),status]);
}

/* ---- Triggers ---- */
function createTimeDrivenTrigger() {
  ScriptApp.newTrigger('processNewFiles').timeBased().everyMinutes(5).create();
}
function deleteAllTriggers() {
  ScriptApp.getProjectTriggers().forEach(t => ScriptApp.deleteTrigger(t));
}
